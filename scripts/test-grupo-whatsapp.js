// Pruebas de src/grupoWhatsapp.js: que mensajes de un grupo de WhatsApp se
// registran como pago. Sin red ni Postgres. Corre con `npm test`.
process.env.TZ = 'America/Mexico_City'
process.env.DATABASE_URL = 'postgresql://x:x@localhost:0/x'
delete process.env.ANTHROPIC_API_KEY
delete process.env.DEEPSEEK_API_KEY

const path = require('path')
const { crear, tokenValido } = require(path.join(__dirname, '..', 'src', 'grupoWhatsapp.js'))
const quincenasReal = require('../src/quincenas')
const db0 = require('../src/database')

let pass = 0
let fail = 0
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  OK    ${label}`) } else { fail++; console.log(`  FALLA ${label}${extra !== undefined ? `  ->  ${JSON.stringify(extra)}` : ''}`) }
}

const categorias = ['Hogar', 'Salud', 'Familia', 'Transporte', 'Suscripciones', 'Deudas', 'Personal']
  .map((nombre, i) => ({ id: i + 1, nombre, tipo: 'Gasto' }))
  .concat([{ id: 8, nombre: 'Ingresos', tipo: 'Ingreso' }, { id: 9, nombre: 'Ahorro', tipo: 'Ahorro' }])

function montar({ ia = null, falla = {} } = {}) {
  const txs = []
  const msgs = []
  const preguntas = []
  const usuarios = [
    { id: 1, nombre: 'Rene', activo: true, phoneWhatsapp: '5215511112222' },
    { id: 2, nombre: 'Mariana', activo: true, phoneWhatsapp: '+52 55 3333 4444' },
  ]
  const cliente = (t, m) => ({
    categoria: { findUnique: async ({ where }) => categorias.find(c => c.id === where.id) },
    transaccion: { create: async ({ data }) => { const f = { id: 900 + txs.length + t.length, ...data }; t.push(f); return f } },
    whatsappMessage: {
      create: async ({ data }) => {
        if (falla.mensaje) throw new Error('base caida')
        if ([...msgs, ...m].some(x => x.waMessageId === data.waMessageId)) throw Object.assign(new Error('unique'), { code: 'P2002' })
        m.push(data)
        return data
      },
    },
  })
  const prisma = {
    user: { findMany: async () => { if (falla.base) throw new Error('base caida'); return usuarios } },
    // Como Postgres: si algo lanza, no queda nada escrito.
    $transaction: async fn => { const t = []; const m = []; const r = await fn(cliente(t, m)); txs.push(...t); msgs.push(...m); return r },
  }
  const api = crear({
    prisma,
    db: {
      messageExists: async id => falla.carrera ? false : msgs.some(m => m.waMessageId === id),
      findCategoria: async n => categorias.find(c => c.nombre.toLowerCase() === String(n).toLowerCase()) || null,
      findMetodoPago: async n => ({ id: 77, nombre: n }),
      findQuincenaByCodigo: async c => (c === 'Q1' ? { id: 10, codigo: c } : c === 'Q2' ? { id: 20, codigo: c } : null),
      // Las escrituras REALES de src/database.js, para probar que respetan la transaccion.
      saveTransaccion: db0.saveTransaccion,
      saveMessage: db0.saveMessage,
    },
    quincenas: {
      ensureFreshQuincenas: async () => {},
      getQuincenaForDate: d => (d.getFullYear() !== 2026 ? quincenasReal.SIN_QUINCENA : d.getDate() <= 15 ? 'Q1' : 'Q2'),
    },
    aiRouter: { isEnabled: () => ia !== null, classify: async t => { if (ia === 'caida') throw new Error('sin red'); return ia(t) } },
    financeAgent: { answer: async (q, o) => { preguntas.push([q, o]); return { reply: 'Te quedan $500.' } } },
    clasificador: { proponer: async () => null, registrarPropuesta: async () => {} },
    cuentas: { resolver: async ({ texto }) => ({ destino: /bbva/i.test(texto) ? { tipo: 'cuenta', id: 1, nombre: 'BBVA' } : null }) },
    lineasPara: async () => { if (falla.linea) throw new Error('linea'); return { candidatas: [{ id: 5, descripcion: 'Super' }], sugeridaId: 5 } },
    assignLine: async () => ({ ok: true }),
    assignAccount: async () => ({ ok: true }),
    tiposConLinea: new Set(['Gasto', 'Ingreso', 'Ahorro']),
  })
  let n = 0
  const decir = (texto, extra = {}) => api.procesar({ id: `m${++n}`, texto, telefono: '525511112222', fecha: Date.UTC(2026, 11, 20, 18), ...extra })
  return { api, decir, txs, msgs, preguntas, usuarios }
}

async function main() {
  console.log('\n=== Registra pagos ===')
  {
    const g = montar()
    const r = await g.decir('200 super bbva')
    check('"200 super bbva" se registra', r.accion === 'registrado' && g.txs.length === 1, r)
    check('monto, persona, origen y quincena', Number(g.txs[0]?.monto) === 200 && g.txs[0]?.userId === 1 && g.txs[0]?.source === 'whatsapp_grupo' && g.txs[0]?.quincenaId === 20, g.txs[0])
    check('la respuesta dice monto, linea y cuenta', /\$200/.test(r.respuesta) && /Super/.test(r.respuesta) && /BBVA/.test(r.respuesta), r.respuesta)
    check('no inventa metodo de pago', g.txs[0]?.metodoPagoId === null, g.txs[0]?.metodoPagoId)
    await g.decir('pagué 350 de gasolina', { telefono: '5215533334444' })
    check('521 y 52 son la misma persona (Mariana)', g.txs[1]?.userId === 2, g.txs[1])
    await g.decir('$1,250.50 renta')
    check('miles y centavos', Number(g.txs[2]?.monto) === 1250.5, g.txs[2]?.monto)
    await g.decir('Milo, 90 tacos')
    check('"Milo, 90 tacos" tambien registra', Number(g.txs[3]?.monto) === 90 && !/milo/i.test(g.txs[3]?.descripcion), g.txs[3])
  }

  {
    const g = montar()
    for (const t of ['uber 150', 'gasolina corolla 500', '930, 3B', '85 oxxo efectivo', '200 kilo de carne', '450 mes de internet']) {
      const r = await g.decir(t)
      check(`"${t}" se registra`, r.accion === 'registrado', r)
    }
  }

  console.log('\n=== La platica se ignora y no se guarda ===')
  {
    const g = montar()
    for (const t of ['hola a todos', '5 minutos y llego', '10 am en la escuela', '3 personas confirmadas', '2 veces te marqué', '24 de diciembre cenamos', 'nos vemos a las 8', 'salimos el 24', 'es la casa 12', '¿me alcanza para 5000?', '15% de descuento', 'jajaja', '20 min']) {
      const r = await g.decir(t)
      check(`"${t}" se ignora sin responder`, r.accion === 'ignorado' && !r.respuesta, r)
    }
    check('no escribio nada', g.txs.length === 0 && g.msgs.length === 0, [g.txs.length, g.msgs.length])
  }

  console.log('\n=== Con IA ===')
  {
    const si = montar({ ia: () => ({ type: 'expense', monto: 200, descripcion: 'super', categoria: 'Familia', tipo: 'Gasto', estatus: 'Pagado' }) })
    check('"super 200 ayer" (ambiguo) lo decide la IA', (await si.decir('super 200 ayer')).accion === 'registrado')
    const no = montar({ ia: () => ({ type: 'chat' }) })
    check('la IA puede descartar "4 boletos para el sabado"', (await no.decir('4 boletos para el sabado')).accion === 'ignorado' && no.txs.length === 0)
    const caida = montar({ ia: 'caida' })
    check('IA caida: el formato claro se registra', (await caida.decir('200 super')).accion === 'registrado')
    check('IA caida: lo ambiguo no se adivina', (await caida.decir('super 200 ayer')).accion === 'ignorado')
  }

  console.log('\n=== No duplica ===')
  {
    const g = montar()
    await g.decir('200 super', { id: 'X' })
    check('el mismo mensaje dos veces', (await g.decir('200 super', { id: 'X' })).accion === 'duplicado' && g.txs.length === 1)
    const c = montar({ falla: { carrera: true } })
    await c.decir('200 super', { id: 'X' })
    check('dos intentos a la vez: el segundo no escribe', (await c.decir('200 super', { id: 'X' })).accion === 'duplicado' && c.txs.length === 1, c.txs.length)
    const f = montar({ falla: { mensaje: true } })
    let lanzo = false
    try { await f.decir('200 super') } catch { lanzo = true }
    check('si la base falla a la mitad no queda un gasto suelto', lanzo && f.txs.length === 0, f.txs.length)
    const l = montar({ falla: { linea: true } })
    check('un fallo al asignar linea no tumba el registro', (await l.decir('200 super')).accion === 'registrado' && l.txs.length === 1)
  }

  console.log('\n=== Fecha del mensaje, no la de llegada ===')
  {
    const g = montar()
    // 05:30 UTC del 16 = 23:30 del 15 en Mexico
    await g.decir('200 super', { fecha: Date.UTC(2026, 11, 16, 5, 30) })
    check('dia y quincena de Mexico', g.txs[0]?.fecha.toISOString().startsWith('2026-12-15') && g.txs[0]?.quincenaId === 10, g.txs[0]?.fecha)
    const r = await g.decir('200 super', { fecha: Date.UTC(2025, 0, 1) })
    check('sin quincena: avisa y no registra', r.accion === 'error' && /No registré/.test(r.respuesta) && g.txs.length === 1, r)
  }

  console.log('\n=== Quien puede ===')
  {
    const g = montar()
    const r = await g.decir('200 super', { telefono: '525599998888' })
    check('un numero que no es de Milo se ignora', r.accion === 'ignorado' && r.conocido === false && g.txs.length === 0, r)
    const q = await g.decir('Milo, ¿cuánto me queda?')
    check('"Milo, ..." contesta', q.accion === 'respondido' && q.respuesta === 'Te quedan $500.', q)
    check('la consulta va sin permiso para proponer cambios', !g.preguntas[0][1].acciones && !g.preguntas[0][1].registrarGasto)
  }

  console.log('\n=== Puerta HTTP ===')
  {
    check('sin token configurado, cerrado', !tokenValido('x', '') && !tokenValido('', ''))
    check('token incorrecto', !tokenValido('x', 'y'))
    check('token correcto', tokenValido('y', 'y'))
    process.env.GRUPO_WHATSAPP_TOKEN = 'secreto'
    const llamar = async (g, body, token = 'secreto') => {
      const res = { code: 200, sendStatus(c) { this.code = c; return this }, status(c) { this.code = c; return this }, json(b) { this.body = b; return this } }
      await g.api.ruta({ get: () => token, body }, res)
      return res
    }
    const ok = { id: 'h1', texto: '200 super', telefono: '525511112222', fecha: Date.UTC(2026, 11, 20, 18) }
    const g = montar()
    check('403 con token malo', (await llamar(g, ok, 'otro')).code === 403 && g.txs.length === 0)
    check('400 sin fecha', (await llamar(g, { ...ok, fecha: undefined })).code === 400)
    check('200 y registra', (await llamar(g, ok)).body?.accion === 'registrado')
    check('503 si la base no responde', (await llamar(montar({ falla: { base: true } }), ok)).code === 503)
  }

  console.log(`\n${pass} pruebas OK, ${fail} fallas`)
  process.exit(fail ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
