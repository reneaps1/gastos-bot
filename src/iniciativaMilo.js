// Milo toma la iniciativa: no espera a que le pregunten.
//
// Decision de Rene (2026-11-30). Hasta ahora lo unico que Milo mandaba por su
// cuenta era el resumen diario. Un agente de verdad avisa cuando hay algo que
// hacer Y deja el plan listo: "Mañana empieza la Q40, le faltan 8 líneas; te
// dejo el plan" con su boton.
//
// Corre con el mismo disparador del resumen diario (POST /cron/resumen-diario).
// Tres revisiones, DETERMINISTAS (la IA no decide si se habla; solo arma el
// plan cuando ya se decidio que si):
//
//   inicio:<Q>     una quincena empieza mañana (o empezo hoy o ayer: GitHub
//                  atrasa los crons horas) y le faltan lineas o referencias.
//   cierre:<Q>     una quincena ya termino y tiene lineas por resolver.
//   periodos:<Q>   quedan menos de 2 periodos cargados despues de hoy. Sin
//                  periodos el bot no puede registrar gastos ("Sin quincena").
//
// Reglas:
//   - Nada se aplica solo: lo que sale de aqui es un plan pendiente, igual que
//     cuando lo pide una persona. Lo confirma cualquiera del chat autorizado.
//   - Una vez por motivo y quincena: la clave se aparta en milo_planes ANTES
//     de llamar a la IA (UNIQUE), asi que un cron atrasado o repetido no manda
//     dos veces lo mismo. Si la IA falla, la clave se libera para reintentar.
//   - MILO_INICIATIVA=false lo apaga.

const prisma = require('./lib/prisma')
const miloPlanes = require('./miloPlanes')
const preparacion = require('./preparacionQuincena')
const { fechaMexico, dbDate } = require('./financeUtils')

// Tope por corrida: cada motivo es un turno completo del agente.
const MAX_POR_CORRIDA = 2

function activa() {
  return String(process.env.MILO_INICIATIVA ?? 'true').toLowerCase() !== 'false'
}

const iso = d => new Date(d).toISOString().slice(0, 10)

function sumarDias(fechaISO, dias) {
  const d = dbDate(fechaISO)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

// Los motivos que hoy ameritan hablar, sin tocar la IA.
async function motivos({ hoy = fechaMexico() } = {}) {
  const lista = []

  // ---- Una quincena que arranca --------------------------------------------
  const entrante = await prisma.quincena.findFirst({
    where: { fechaInicio: { gte: dbDate(sumarDias(hoy, -1)), lte: dbDate(sumarDias(hoy, 1)) } },
    orderBy: { fechaInicio: 'asc' },
  })
  if (entrante) {
    const anterior = await prisma.quincena.findFirst({ where: { fechaInicio: { lt: entrante.fechaInicio } }, orderBy: { fechaInicio: 'desc' } })
    const d = await preparacion.diagnostico(prisma, entrante, anterior, { hoy })
    if (d.needsSetup) {
      const cuando = iso(entrante.fechaInicio) > hoy ? 'empieza mañana' : iso(entrante.fechaInicio) === hoy ? 'empieza hoy' : 'empezó ayer'
      lista.push({
        clave: `inicio:${entrante.codigo}`,
        tipo: 'inicio',
        periodo: entrante.codigo,
        meta: `Dejar lista la ${entrante.codigo}`,
        pregunta: `(INICIATIVA DE MILO: nadie lo pidió. La ${entrante.codigo} ${cuando} y no está lista: ${d.missing.join(' ')} Déjala lista: consulta get_period_readiness {"period":"${entrante.codigo}"} y propón todo lo que le falte. Empieza tu respuesta diciendo que la ${entrante.codigo} ${cuando} y qué le dejaste preparado.)`,
      })
    }
  }

  // ---- Una quincena que termino y sigue abierta ---------------------------------
  const pendientes = await require('./miloAccionesCierre').pendientesDeCierre(prisma, hoy)
  const porCerrar = pendientes[pendientes.length - 1]
  if (porCerrar) {
    lista.push({
      clave: `cierre:${porCerrar.period}`,
      tipo: 'cierre',
      periodo: porCerrar.period,
      meta: `Cerrar la ${porCerrar.period}`,
      pregunta: `(INICIATIVA DE MILO: nadie lo pidió. La ${porCerrar.period} terminó el ${porCerrar.ended} y tiene ${porCerrar.lines.length} línea(s) por resolver. Consulta get_closing_status, propón lo que tenga una salida evidente y pregunta en una sola lista por lo demás. Empieza tu respuesta diciendo que la ${porCerrar.period} ya terminó y qué falta para cerrarla.)`,
    })
  }

  // ---- Se acaban los periodos cargados ----------------------------------------
  const [adelante, ultimo] = await Promise.all([
    prisma.quincena.count({ where: { fechaInicio: { gt: dbDate(hoy) } } }),
    prisma.quincena.findFirst({ orderBy: { fechaFin: 'desc' } }),
  ])
  if (ultimo && adelante < preparacion.MIN_PERIODOS_ADELANTE) {
    lista.push({
      clave: `periodos:${ultimo.codigo}`,
      tipo: 'periodos',
      periodo: ultimo.codigo,
      meta: `Agregar el periodo que sigue a ${ultimo.codigo}`,
      pregunta: `(INICIATIVA DE MILO: nadie lo pidió. Después de hoy solo ${adelante === 1 ? 'queda 1 periodo cargado' : `quedan ${adelante} periodos cargados`}; el último es ${ultimo.codigo} y termina el ${iso(ultimo.fechaFin)}. Sin periodos no se pueden registrar gastos. Propón agregar el siguiente con proponer_crear_periodo y di que las fechas son proyectadas. Empieza tu respuesta diciendo por qué escribes.)`,
    })
  }

  return lista
}

// `responder(pregunta, { clave })` corre el agente; `enviar(chatId, resultado)`
// manda su respuesta con los botones. Los dos los pasa index.js.
async function revisar({ chatId, responder, enviar, hoy = fechaMexico() } = {}) {
  if (!activa()) return { ok: true, apagada: true, enviados: [] }
  if (!chatId) return { ok: false, error: 'No hay chat destino para la iniciativa.', enviados: [] }

  const enviados = []
  const omitidos = []
  for (const motivo of await motivos({ hoy })) {
    if (enviados.length >= MAX_POR_CORRIDA) break
    const apartada = await miloPlanes.reservar({ clave: motivo.clave, chatId, meta: motivo.meta })
    if (!apartada) { omitidos.push(motivo.clave); continue }
    let resultado = null
    try {
      resultado = await responder(motivo.pregunta, { clave: motivo.clave, meta: motivo.meta })
    } catch (error) {
      console.error(`MILO_INICIATIVA_ERROR: ${motivo.clave}: ${error.message}`)
    }
    if (!resultado?.reply) {
      // La IA no contesto: se libera para que el siguiente disparo lo intente.
      await miloPlanes.liberar(motivo.clave)
      console.error(`MILO_INICIATIVA_SIN_RESPUESTA: ${motivo.clave}`)
      continue
    }
    await enviar(chatId, resultado)
    enviados.push(motivo.clave)
    console.log(`MILO_INICIATIVA_ENVIADA: ${motivo.clave} chat=${chatId} plan=${resultado.plan?.id ?? '-'}`)
  }
  return { ok: true, enviados, omitidos }
}

module.exports = { revisar, motivos, activa, MAX_POR_CORRIDA }
