// Pagos escritos en un grupo de WhatsApp.
//
// La API oficial de Meta (POST /webhook) no entra a un grupo normal, asi que
// el grupo lo lee un programa aparte, `lector-whatsapp/`, vinculado a un numero
// propio. Ese programa no conoce la base ni las reglas: manda cada texto a
// POST /grupo/mensaje y publica en el grupo lo que aqui se conteste.
//
// Reglas del canal:
//   - Un grupo tambien es platica. Lo que no es un pago se ignora en silencio
//     y NO se guarda. Solo se contesta un pago registrado, un fallo, o un
//     mensaje que empieza con "Milo".
//   - Solo registran las personas dadas de alta en `users`, por su telefono.
//   - El movimiento y su mensaje se escriben en UNA transaccion, y
//     whatsapp_messages.wa_message_id es unico: si el lector reintenta, el
//     gasto no se duplica.
//   - Sin botones (WhatsApp no los da aqui): la linea sugerida y la cuenta
//     habitual se aplican igual que en Telegram, se dicen, y se corrigen en
//     Milo.
const crypto = require('crypto')
const { parseMessage } = require('./parser')
const { clasificarMensaje, sinAcentos } = require('./telegramRouting')
const { CLASIFICACION_POR_CATEGORIA } = require('./clasificacion')

const MAX_TEXTO = 1000
const LLAMADA_A_MILO = /^\s*@?milo\b[\s,:;.!¡¿-]*/i

// "5 minutos y llego", "10 am", "2 veces": empiezan con numero y en un grupo
// son platica, no un gasto de $5.
const NO_ES_DINERO = /^\$?\s?\d[\d.,:]*\s?(?:min|mins|minutos?|h|hr|hrs|horas?|am|pm|a\.? ?m\.?|p\.? ?m\.?|km|kms|kilometros?|grados|(?:dias?|semanas?|mes|meses|anos?|kg|kilos?)(?! de )|personas?|veces|vez|%|de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre))(?=$|[\s,.;!])/

// "nos vemos a las 8", "salimos el 24": hora, dia o direccion al final.
const TERMINA_EN_DATO = /\b(?:a las?|las|los|el|dia|somos|numero|num|calle|depto|casa|piso|salon) \d[\d:.]*$/

function tokenValido(recibido, esperado = process.env.GRUPO_WHATSAPP_TOKEN) {
  if (!esperado || !recibido) return false
  const a = crypto.createHash('sha256').update(String(recibido)).digest()
  const b = crypto.createHash('sha256').update(String(esperado)).digest()
  return crypto.timingSafeEqual(a, b)
}

// Mexico aparece como 52XXXXXXXXXX y como 521XXXXXXXXXX: se comparan los
// ultimos 10 digitos.
function ultimos10(telefono) {
  const digitos = String(telefono || '').replace(/\D/g, '')
  return digitos.length >= 10 ? digitos.slice(-10) : null
}

function fechaLocal(date) {
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return new Date(`${iso}T00:00:00.000Z`)
}

function pesos(monto) {
  return `$${Number(monto).toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

function crear({ prisma, db, quincenas, aiRouter, financeAgent, clasificador, cuentas, lineasPara, assignLine, assignAccount, tiposConLinea }) {
  async function buscarUsuario(telefono) {
    const buscado = ultimos10(telefono)
    if (!buscado) return null
    const usuarios = await prisma.user.findMany({ where: { activo: true } })
    return usuarios.find(u => ultimos10(u.phoneWhatsapp) === buscado) || null
  }

  // Decide si el texto es un pago. Con IA, la IA confirma (en un grupo hay
  // frases con numeros que no son dinero); sin IA, solo el formato claro.
  async function interpretar(texto) {
    const n = sinAcentos(texto)
    if (!/\d/.test(n) || NO_ES_DINERO.test(n) || TERMINA_EN_DATO.test(n)) return null
    const { ruta } = clasificarMensaje(texto)
    if (ruta !== 'gasto' && ruta !== 'ambiguo') return null
    let ai = null
    if (aiRouter.isEnabled()) {
      try {
        ai = await aiRouter.classify(texto, null)
      } catch (error) {
        console.error('GRUPO_CLASIFICAR_ERROR:', error.message)
      }
    }
    if (ai) return ai.type === 'expense' ? { ai } : null
    return ruta === 'gasto' ? { ai: null } : null
  }

  async function registrar({ id, texto, usuario, telefono, fechaMensaje, ai }) {
    await quincenas.ensureFreshQuincenas()
    const parsed = parseMessage(texto, usuario.nombre, telefono, id, ai)
    // Un mensaje que llego tarde (servicio dormido, sin red) conserva su dia.
    parsed.fecha = fechaLocal(fechaMensaje)
    parsed.quincena = quincenas.getQuincenaForDate(fechaMensaje)
    if (!(parsed.monto > 0)) return { accion: 'ignorado', motivo: 'sin-monto' }

    let categoria = await db.findCategoria(parsed.categoria)
    let propuesta = null
    if (categoria?.tipo === 'Gasto') {
      propuesta = await clasificador.proponer(parsed.descripcion)
      if (propuesta && propuesta.categoriaId !== categoria.id) {
        const delModelo = await db.findCategoria(propuesta.nombre)
        if (delModelo?.tipo === 'Gasto') {
          categoria = delModelo
          parsed.clasificacion = CLASIFICACION_POR_CATEGORIA[delModelo.nombre] || 'Variable'
        } else {
          propuesta = null
        }
      }
    }
    const quincena = await db.findQuincenaByCodigo(parsed.quincena)
    if (!categoria || !quincena) {
      return {
        accion: 'error',
        motivo: 'categoria-o-quincena',
        respuesta: `❌ No registré "${parsed.descripcion}" (${pesos(parsed.monto)}): ${quincena ? 'no encontré la categoría' : 'esa fecha no está en ninguna quincena'}. Captúralo en Milo.`,
      }
    }
    // Solo el metodo que el texto declara, igual que en Telegram.
    const metodoPago = parsed.formaPagoDeclarada ? await db.findMetodoPago(parsed.formaPagoDeclarada) : null

    let tx
    try {
      tx = await prisma.$transaction(async t => {
        const creada = await db.saveTransaccion({
          fecha: parsed.fecha,
          quincenaId: quincena.id,
          userId: usuario.id,
          descripcion: parsed.descripcion,
          categoriaId: categoria.id,
          clasificacion: parsed.clasificacion,
          tipo: parsed.tipo,
          direccion: parsed.direccion,
          monto: parsed.monto,
          metodoPagoId: metodoPago?.id || null,
          estatus: ai?.estatus || parsed.estatus,
          notas: null,
          source: 'whatsapp_grupo',
        }, t)
        await db.saveMessage({
          waMessageId: id,
          fromNumber: String(telefono).replace(/\D/g, '').slice(0, 20),
          fromName: usuario.nombre,
          userId: usuario.id,
          body: texto,
          tipo: String(creada.tipo).toLowerCase(),
          procesado: true,
          transaccionId: creada.id,
          fechaMensaje,
        }, t)
        return creada
      })
    } catch (error) {
      // Otro intento del mismo mensaje gano la carrera: ya esta registrado.
      if (error?.code === 'P2002') return { accion: 'duplicado' }
      throw error
    }

    // Desde aqui el pago YA esta guardado: nada de lo que sigue puede tumbarlo.
    const detalles = []
    try {
      if (tx.tipo === 'Gasto') {
        await clasificador.registrarPropuesta({
          transaccionId: tx.id,
          texto: parsed.descripcion,
          categoriaPropuestaId: categoria.id,
          fuente: propuesta ? 'modelo' : 'reglas',
          confianza: propuesta?.confianza ?? null,
        })
      }
      if (tiposConLinea.has(tx.tipo)) {
        const { candidatas = [], sugeridaId = null } = await lineasPara(tx) || {}
        const sugerida = candidatas.find(c => c.id === sugeridaId)
        const r = sugerida ? await assignLine({ transaccionId: tx.id, presupuestoId: sugerida.id }) : null
        detalles.push(r?.ok ? `📂 ${sugerida.descripcion}` : '📂 Sin línea de presupuesto')
      }
    } catch (error) {
      console.error(`GRUPO_LINEA_ERROR: tx=${tx.id}: ${error.message}`)
    }
    try {
      if (tx.tipo === 'Gasto' || tx.tipo === 'Ingreso') {
        const { destino } = await cuentas.resolver({ texto, userId: usuario.id, tipo: tx.tipo })
        const r = destino
          ? await assignAccount(destino.tipo === 'credito'
            ? { transaccionId: tx.id, creditoId: destino.id }
            : { transaccionId: tx.id, cuentaId: destino.id })
          : null
        detalles.push(r?.ok ? `${destino.tipo === 'credito' ? '💳' : '🏦'} ${destino.nombre}` : '🏦 Sin cuenta')
      }
    } catch (error) {
      console.error(`GRUPO_CUENTA_ERROR: tx=${tx.id}: ${error.message}`)
    }

    console.log(`GRUPO_REGISTRADO: tx=${tx.id}; user=${usuario.id}`)
    return {
      accion: 'registrado',
      transaccionId: tx.id,
      respuesta: [`✅ ${tx.tipo}: ${pesos(tx.monto)}, ${tx.descripcion}`, ...detalles].join('\n'),
    }
  }

  /**
   * @returns {Promise<{accion:'registrado'|'duplicado'|'ignorado'|'respondido'|'error', respuesta?:string, motivo?:string, conocido?:boolean}>}
   * Lanza si la base falla: el lector reintenta el mismo id sin riesgo.
   */
  async function procesar({ id, texto, telefono, fecha }) {
    const usuario = await buscarUsuario(telefono)
    if (!usuario) return { accion: 'ignorado', motivo: 'remitente-desconocido', conocido: false }
    const conocido = true
    if (await db.messageExists(id)) return { accion: 'duplicado', conocido }

    const llamado = LLAMADA_A_MILO.test(texto)
    const contenido = texto.replace(LLAMADA_A_MILO, '').trim()
    if (!contenido) return { accion: 'ignorado', motivo: 'vacio', conocido }

    const pago = await interpretar(contenido)
    if (pago) {
      return { ...await registrar({ id, texto: contenido, usuario, telefono, fechaMensaje: new Date(fecha), ai: pago.ai }), conocido }
    }
    if (!llamado) return { accion: 'ignorado', motivo: 'no-es-pago', conocido }

    // Consultas de solo lectura, como en el chat directo de WhatsApp.
    await quincenas.ensureFreshQuincenas()
    let respuesta = null
    try {
      respuesta = (await financeAgent.answer(contenido, { senderName: usuario.nombre, chatId: 'wa-grupo', autor: String(usuario.id), canal: 'whatsapp' }))?.reply || null
    } catch (error) {
      console.error('GRUPO_AGENTE_ERROR:', error.message)
    }
    return {
      accion: 'respondido',
      conocido,
      respuesta: respuesta || 'No pude contestar eso ahora. Para registrar un pago, escribe el monto primero, por ejemplo: "200 super".',
    }
  }

  async function ruta(req, res) {
    if (!tokenValido(req.get('X-Grupo-Token'))) return res.sendStatus(403)
    const { id, texto, telefono, fecha } = req.body || {}
    const cuando = Number(fecha)
    if (typeof id !== 'string' || !id || id.length > 100 || typeof texto !== 'string' || !texto.trim() ||
        !ultimos10(telefono) || !Number.isFinite(cuando) || Number.isNaN(new Date(cuando).getTime())) {
      return res.status(400).json({ accion: 'error', motivo: 'datos-invalidos' })
    }
    try {
      return res.json(await procesar({ id, texto: texto.trim().slice(0, MAX_TEXTO), telefono, fecha: cuando }))
    } catch (error) {
      console.error('GRUPO_MENSAJE_ERROR:', error.message)
      return res.status(503).json({ accion: 'error', motivo: 'temporal' })
    }
  }

  return { ruta, procesar }
}

module.exports = { crear, tokenValido, ultimos10, NO_ES_DINERO }
