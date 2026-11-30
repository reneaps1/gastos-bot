// Planes de Milo (src/miloPlanes.js) y el bucle de agente que los arma
// (src/financeAgent.js). Sin red ni Postgres.
//
// Por que existen: el 2026-11-30, a "¿Puedes iniciar la Q40?" Milo contesto
// con un menu de opciones. Tenia las herramientas pero no podia armar un plan:
// 8 pasos, una herramienta por paso, a lo mas 3 propuestas y un boton por cada
// una. Ahora las propuestas de un turno se juntan en un plan que se aplica con
// UN toque.
//
// Que se fija y por que:
//   A. Un plan de N cambios se aplica en orden con un toque; el segundo toque
//      no ejecuta nada.
//   B. Si un cambio falla, el plan se DETIENE (parcial) y el mismo boton
//      reintenta desde ahi sin repetir lo ya aplicado.
//   C. callback_data no es confiable: otro chat, otra persona del grupo, un
//      plan vencido o cancelado no ejecutan.
//   D. "Revisar uno por uno" separa el plan: ya no se confirma en bloque, pero
//      cada cambio sigue confirmandose solo.
//   E. Un plan no adopta acciones de otro chat ni de otro plan.
//   F. El agente: varias propuestas en un turno = un plan; una sola = su boton
//      de siempre; las lecturas de un paso corren en paralelo; una propuesta
//      repetida no duplica el cambio.
//   G. Aplicado el plan, el agente continua: verifica y propone la etapa que
//      dejo anotada, con un tope de vueltas.
//   H. Alta de periodos: solo despues del ultimo cargado, con fechas proyectadas.

process.env.TZ = 'America/Mexico_City'
delete process.env.ANTHROPIC_API_KEY
process.env.DATABASE_URL = 'postgresql://x:x@localhost:0/x'
process.env.SKIP_PRISMA_BOOTSTRAP = '1'

const path = require('path')
const SRC = path.join(__dirname, '..', 'src')

let pass = 0, fail = 0
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  OK    ${label}`) }
  else { fail++; console.log(`  FALLA ${label}${extra !== undefined ? '  ->  ' + extra : ''}`) }
}

// ---- Dobles ---------------------------------------------------------------------

const acciones = []
const planes = []
let nextAccion = 1
let nextPlan = 1
const metodos = [{ id: 1, nombre: 'Efectivo' }]
let quincenas = []

const coincideEstado = (fila, estado) =>
  estado == null ? true : typeof estado === 'string' ? fila.estado === estado : estado.in ? estado.in.includes(fila.estado) : true

const fakePrisma = {
  miloAccion: {
    create: async ({ data }) => { const f = { id: nextAccion++, estado: 'pendiente', resultado: null, planId: null, orden: null, createdAt: new Date(), ...data }; acciones.push(f); return f },
    findUnique: async ({ where }) => acciones.find(a => a.id === where.id) || null,
    findMany: async ({ where = {}, orderBy } = {}) => {
      let r = acciones.filter(a =>
        (where.id?.in ? where.id.in.includes(a.id) : true) &&
        (where.planId == null || a.planId === where.planId))
      if (orderBy?.orden) r = [...r].sort((x, y) => x.orden - y.orden)
      return r
    },
    update: async ({ where, data }) => Object.assign(acciones.find(a => a.id === where.id), data),
    updateMany: async ({ where, data }) => {
      const filas = acciones.filter(a =>
        (where.id == null || a.id === where.id) &&
        (where.planId == null || a.planId === where.planId) &&
        (!where.chatId || a.chatId === where.chatId) &&
        coincideEstado(a, where.estado) &&
        (!where.expiraEn?.gt || a.expiraEn > where.expiraEn.gt))
      for (const f of filas) Object.assign(f, data)
      return { count: filas.length }
    },
  },
  miloPlan: {
    create: async ({ data }) => {
      if (data.clave && planes.some(p => p.clave === data.clave)) { const e = new Error('Unique constraint'); e.code = 'P2002'; throw e }
      const f = { id: nextPlan++, estado: 'pendiente', resultado: null, notas: null, clave: null, continuaciones: 0, origen: 'usuario', createdAt: new Date(), ...data }
      planes.push(f)
      return f
    },
    findUnique: async ({ where }) => planes.find(p => p.id === where.id) || null,
    update: async ({ where, data }) => Object.assign(planes.find(p => (where.id != null ? p.id === where.id : p.clave === where.clave)), data),
    updateMany: async ({ where, data }) => {
      const filas = planes.filter(p =>
        p.id === where.id &&
        (!where.chatId || p.chatId === where.chatId) &&
        coincideEstado(p, where.estado) &&
        (!where.expiraEn?.gt || p.expiraEn > where.expiraEn.gt))
      for (const f of filas) Object.assign(f, data)
      return { count: filas.length }
    },
    deleteMany: async ({ where }) => {
      const antes = planes.length
      for (let i = planes.length - 1; i >= 0; i--) if (planes[i].clave === where.clave && coincideEstado(planes[i], where.estado)) planes.splice(i, 1)
      return { count: antes - planes.length }
    },
  },
  metodoPago: {
    findMany: async () => metodos,
    findFirst: async ({ where }) => metodos.find(m => m.nombre === where.nombre) || null,
  },
  quincena: {
    findFirst: async ({ where = {}, orderBy } = {}) => {
      if (where.codigo) return quincenas.find(q => q.codigo === (where.codigo.equals || where.codigo)) || null
      if (orderBy?.fechaFin === 'desc') return [...quincenas].sort((a, b) => b.fechaFin - a.fechaFin)[0] || null
      return quincenas[0] || null
    },
  },
  miloConversacion: { findMany: async () => [], create: async () => ({}), deleteMany: async () => ({ count: 0 }) },
}

const llamadas = []
let fallarEn = null // nombre de la forma de pago cuya alta falla
const fakeDashboardApi = {
  isEnabled: () => true,
  DashboardApiError: Error,
  llamar: async (metodo, ruta, opts = {}) => {
    if (fallarEn && opts.body?.nombre === fallarEn) throw new Error('El dashboard no respondió')
    llamadas.push({ metodo, ruta, body: opts.body, actor: opts.actor })
    if (ruta === '/api/metodos-pago') metodos.push({ id: 100 + metodos.length, nombre: opts.body.nombre })
    return { id: 99 }
  },
}

// El agente ve un miloTools de mentira: las proponer_* llaman al miloAcciones
// REAL (lo que se prueba es que sus filas terminen en un plan).
let miloAcciones = null
const corridas = []
const espera = ms => new Promise(r => setTimeout(r, ms))
const fakeMiloTools = {
  resolvePeriod: async () => null,
  esHerramientaDePropuesta: name => /^proponer_/.test(name),
  getToolDefinitions: () => [{ name: 'get_period_readiness' }, { name: 'proponer_crear_forma_pago' }],
  executeTool: async (name, args = {}, ctx = {}) => {
    if (name === 'get_current_period') return { ok: true, period: { code: 'Q39', start: '2026-11-13', end: '2026-11-30', daysLeft: 1, isCurrent: true } }
    const inicio = Date.now()
    try {
      if (name === 'get_period_readiness' || name === 'list_budget_lines') {
        await espera(60)
        return { ok: true, period: { code: 'Q40' }, missingFromPrevious: [{ name: 'Renta' }, { name: 'Super' }] }
      }
      if (name === 'proponer_crear_forma_pago') {
        if (!ctx.acciones) return { ok: false, error: `Herramienta no permitida: ${name}` }
        return miloAcciones.proponer('metodo_pago.crear', args, ctx.acciones)
      }
      return { ok: false, error: `Herramienta no permitida: ${name}` }
    } finally {
      corridas.push({ name, inicio, fin: Date.now() })
    }
  },
}

let guionActual = []
let vistos = []
const fakeDeepseek = {
  isEnabled: () => true,
  completeDetallado: async (messages, opts) => {
    vistos.push({ ultimo: messages[messages.length - 1].content, system: messages[0].content, opts })
    const paso = guionActual[Math.min(vistos.length - 1, guionActual.length - 1)]
    return { content: JSON.stringify(typeof paso === 'function' ? paso(messages) : paso), finishReason: 'stop' }
  },
}
function guion(pasos) { guionActual = pasos; vistos = []; corridas.length = 0 }

for (const [rel, exports] of [['lib/prisma.js', fakePrisma], ['dashboardApi.js', fakeDashboardApi], ['miloTools.js', fakeMiloTools], ['deepseek.js', fakeDeepseek]]) {
  const p = require.resolve(path.join(SRC, rel))
  require.cache[p] = { id: p, filename: p, loaded: true, exports }
}

miloAcciones = require(path.join(SRC, 'miloAcciones.js'))
const miloPlanes = require(path.join(SRC, 'miloPlanes.js'))
const financeAgent = require(path.join(SRC, 'financeAgent.js'))
const { sugerirSiguientePeriodo } = require(path.join(SRC, 'preparacionQuincena.js'))

const CHAT = '-1001234567890'
const CTX = { chatId: CHAT, userId: 1, solicitante: 'Rene', autor: '111' }
const RENE = { telegramUserId: '111', esAdmin: true }
const MARIANA = { telegramUserId: '222', esAdmin: false }

async function proponerFormas(nombres, ctx = CTX) {
  const ids = []
  for (const name of nombres) {
    const r = await miloAcciones.proponer('metodo_pago.crear', { name }, ctx)
    if (!r.ok) throw new Error(r.error)
    ids.push(r.accionId)
  }
  return ids
}
const nuevoPlan = async (nombres, extra = {}) => miloPlanes.crear({ ...CTX, meta: 'Formas de pago nuevas', accionIds: await proponerFormas(nombres), ...extra })
const confirmar = (planId, quien = RENE, chatId = CHAT) => miloPlanes.confirmar({ planId, chatId, actor: 'Rene', quien })

async function main() {
  console.log('\n=== A: un plan de 3 cambios se aplica en orden con un toque ===')
  {
    llamadas.length = 0
    const plan = await nuevoPlan(['Vales', 'Transferencia', 'Cheque'])
    check('el plan agrupa los 3 cambios', plan?.total === 3, JSON.stringify(plan))
    check('proponer no escribe nada', llamadas.length === 0)
    const d = await miloPlanes.detalle(plan.id, CHAT)
    check('el mensaje enumera los cambios guardados', /Plan: Formas de pago nuevas \(3 cambios\)/.test(d.texto) && /1\. Crear forma de pago: Vales/.test(d.texto) && /3\. Crear forma de pago: Cheque/.test(d.texto), d.texto)
    const botones = miloPlanes.botonesDePlan(plan.id, 3).flat().map(b => b.callback_data)
    check('tres botones: confirmar todo, revisar, cancelar', JSON.stringify(botones) === JSON.stringify([`px:${plan.id}`, `pr:${plan.id}`, `pz:${plan.id}`]), JSON.stringify(botones))
    check('callback_data cabe en 64 bytes', botones.every(b => Buffer.byteLength(b) <= 64))

    const avances = []
    const r = await miloPlanes.confirmar({ planId: plan.id, chatId: CHAT, actor: 'Rene', quien: RENE, onAvance: (h, t) => { avances.push(`${h}/${t}`) } })
    check('un toque aplica todo', r.ok && r.completo && r.hechas === 3, JSON.stringify(r))
    check('en el orden propuesto', llamadas.map(l => l.body.nombre).join(',') === 'Vales,Transferencia,Cheque', JSON.stringify(llamadas))
    check('por la API del dashboard, con el actor', llamadas.every(l => l.metodo === 'POST' && l.ruta === '/api/metodos-pago' && l.actor === 'Rene'))
    check('avisa el avance', avances.join(' ') === '1/3 2/3 3/3', avances.join(' '))
    check('el resultado enumera lo aplicado', /Plan aplicado/.test(r.texto) && (r.texto.match(/•/g) || []).length === 3, r.texto)

    const otra = await confirmar(plan.id)
    check('segundo toque: no ejecuta nada', !otra.ok && /ya se había aplicado/.test(otra.texto) && llamadas.length === 3, JSON.stringify(otra))
  }

  console.log('\n=== B: si un cambio falla, se detiene y el reintento sigue desde ahi ===')
  {
    llamadas.length = 0
    const plan = await nuevoPlan(['Uno', 'Dos', 'Tres'])
    fallarEn = 'Dos'
    const r = await confirmar(plan.id)
    check('queda parcial y reintentable', !r.ok && r.parcial && r.reintentable && r.hechas === 1, JSON.stringify(r))
    check('dice en que paso se detuvo y que lo demas NO se aplico', /Apliqué 1 de 3/.test(r.texto) && /paso 2/.test(r.texto) && /NO se aplicó/.test(r.texto), r.texto)
    check('el tercero ni se intento', llamadas.map(l => l.body.nombre).join(',') === 'Uno')
    check('un plan parcial no continua', !miloPlanes.puedeContinuar(r))

    fallarEn = null
    const r2 = await confirmar(plan.id)
    check('el reintento termina el plan', r2.ok && r2.completo, JSON.stringify(r2))
    check('sin repetir lo ya aplicado', llamadas.map(l => l.body.nombre).join(',') === 'Uno,Dos,Tres', JSON.stringify(llamadas.map(l => l.body.nombre)))
  }

  console.log('\n=== C: callback_data no es confiable ===')
  {
    llamadas.length = 0
    const plan = await nuevoPlan(['Cripto', 'Monedero'])
    const otroChat = await confirmar(plan.id, RENE, '999')
    check('otro chat: no existe', !otroChat.ok && /no existe/.test(otroChat.texto))
    const ajena = await confirmar(plan.id, MARIANA)
    check('otra persona del grupo no lo confirma', !ajena.ok && ajena.soloAutor && /Solo Rene/.test(ajena.texto), JSON.stringify(ajena))
    check('...y se le avisa antes de tocar el mensaje', /Solo Rene/.test(await miloPlanes.motivoParaNoConfirmar(plan.id, CHAT, MARIANA) || ''))
    check('un id que no es numero no truena', !(await confirmar('abc')).ok && (await miloPlanes.detalle('x', CHAT)) === null)
    check('nada se ejecuto', llamadas.length === 0)

    planes.find(p => p.id === plan.id).expiraEn = new Date(Date.now() - 1000)
    const vencido = await confirmar(plan.id)
    check('vencido: no ejecuta', !vencido.ok && /venció/.test(vencido.texto) && llamadas.length === 0, JSON.stringify(vencido))

    const plan2 = await nuevoPlan(['PayPal', 'Mercado Pago'])
    const c = await miloPlanes.cancelar({ planId: plan2.id, chatId: CHAT, quien: RENE })
    check('cancelar no cambia nada', c.ok && /No cambié nada/.test(c.texto))
    const tras = await confirmar(plan2.id)
    check('cancelado: no ejecuta', !tras.ok && /canceló/.test(tras.texto) && llamadas.length === 0, JSON.stringify(tras))
    check('sus acciones quedan canceladas', acciones.filter(a => a.planId === plan2.id).every(a => a.estado === 'cancelada'))

    // Sin autor (web o iniciativa de Milo) lo confirma cualquiera del chat.
    const libre = await miloPlanes.crear({ chatId: CHAT, meta: 'Iniciativa', accionIds: await proponerFormas(['Puntos', 'Millas'], { chatId: CHAT }), origen: 'iniciativa' })
    const rLibre = await confirmar(libre.id, MARIANA)
    check('un plan sin autor lo confirma cualquiera del chat', rLibre.ok, JSON.stringify(rLibre))
    const fila = planes.find(p => p.id === libre.id)
    check('un plan de iniciativa dura 18 horas, y sus acciones tambien', fila.expiraEn - fila.createdAt > 17 * 3600 * 1000 && acciones.filter(a => a.planId === libre.id).every(a => a.expiraEn.getTime() === fila.expiraEn.getTime()))
  }

  console.log('\n=== D: revisar uno por uno ===')
  {
    llamadas.length = 0
    const plan = await nuevoPlan(['Apple Pay', 'Google Pay'])
    const d = await miloPlanes.desglosar({ planId: plan.id, chatId: CHAT, quien: RENE })
    check('entrega cada cambio para su propio mensaje', d.ok && d.acciones.length === 2 && /Apple Pay/.test(d.acciones[0].resumen), JSON.stringify(d))
    const enBloque = await confirmar(plan.id)
    check('ya no se confirma en bloque', !enBloque.ok && /se separó/.test(enBloque.texto) && llamadas.length === 0, JSON.stringify(enBloque))
    const uno = await miloAcciones.confirmar({ accionId: d.acciones[0].id, chatId: CHAT, actor: 'Rene', quien: RENE })
    check('cada cambio se confirma solo, con su boton de siempre', uno.ok && llamadas.length === 1 && llamadas[0].body.nombre === 'Apple Pay', JSON.stringify(uno))
  }

  console.log('\n=== E: un plan no adopta acciones ajenas ===')
  {
    const [ajena] = await proponerFormas(['Ajena'], { chatId: '555', userId: 2, solicitante: 'Otro' })
    const [mia] = await proponerFormas(['Mia'])
    const plan = await miloPlanes.crear({ ...CTX, meta: 'Mezcla', accionIds: [ajena, mia, 99999, mia] })
    check('solo entra la accion del mismo chat, una vez', plan.total === 1 && acciones.find(a => a.id === ajena).planId == null, JSON.stringify(plan))
    const otro = await miloPlanes.crear({ ...CTX, meta: 'Robar', accionIds: [mia] })
    check('una accion que ya esta en un plan no se muda a otro', otro === null)
    check('sin acciones validas no hay plan', (await miloPlanes.crear({ ...CTX, meta: 'Nada', accionIds: [] })) === null)
  }

  console.log('\n=== F: el agente arma el plan en un turno ===')
  {
    const prompt = financeAgent._interno.buildSystemPrompt('ctx', { acciones: true, canal: 'telegram', registroDirecto: true })
    check('el prompt ya no topa en 3 propuestas ni manda a preguntar por cada una', !/hasta 3\)/.test(prompt) && !/pregunta qué hacer con cada una/.test(prompt))
    check('el prompt prohibe el menu de opciones y traduce "iniciar la Q40"', /NUNCA contestes "no puedo"/.test(prompt) && /get_period_readiness/.test(prompt) && /dejarla lista/.test(prompt))
    check('el prompt ofrece varias herramientas por paso', /"action":"tools"/.test(prompt))
    check('sin acciones (WhatsApp) no hay reglas de agente', !/CÓMO TRABAJAS/.test(financeAgent._interno.buildSystemPrompt('ctx', { acciones: false })))

    guion([
      { action: 'tools', calls: [{ tool: 'get_period_readiness', args: { period: 'Q40' } }, { tool: 'list_budget_lines', args: { period: 'Q40' } }] },
      { action: 'tools', calls: [
        { tool: 'proponer_crear_forma_pago', args: { name: 'Linea Renta' } },
        { tool: 'proponer_crear_forma_pago', args: { name: 'Linea Super' } },
        { tool: 'proponer_crear_forma_pago', args: { name: 'Linea Renta' } }, // repetida
        { tool: 'proponer_crear_forma_pago', args: { name: 'Linea Gas' } },
      ] },
      { action: 'answer', answer: 'La Q40 empieza mañana. Te dejo el plan.', plan: 'Dejar lista la Q40' },
    ])
    const avisos = []
    const r = await financeAgent.answer('Puedes iniciar la Q40?', { senderName: 'Rene', chatId: CHAT, autor: '111', acciones: CTX, onProgreso: t => avisos.push(t) })
    check('"Puedes iniciar la Q40?" termina en un plan, no en un menu', r?.plan?.total === 3 && r.reply === 'La Q40 empieza mañana. Te dejo el plan.', JSON.stringify(r?.plan))
    check('el titulo del plan lo pone el agente', r.plan.meta === 'Dejar lista la Q40', r.plan.meta)
    check('las propuestas van en el plan, no sueltas', Array.isArray(r.acciones) && r.acciones.length === 0)
    check('tres pasos del modelo para investigar y proponer todo', vistos.length === 3, vistos.length)
    const lecturas = corridas.filter(c => /readiness|budget/.test(c.name))
    check('las dos lecturas corrieron en paralelo', lecturas.length === 2 && Math.abs(lecturas[0].inicio - lecturas[1].inicio) < 40, JSON.stringify(lecturas))
    const filasPlan = acciones.filter(a => a.planId === r.plan.id).sort((a, b) => a.orden - b.orden)
    check('una propuesta repetida no duplica el cambio', filasPlan.length === 3 && /No repetí/.test(vistos[2].ultimo), vistos[2].ultimo.slice(-200))
    check('el plan conserva el orden en que se propuso', filasPlan.map(a => a.payload.nombre).join(',') === 'Linea Renta,Linea Super,Linea Gas', filasPlan.map(a => a.payload.nombre).join(','))
    check('el plan es de quien lo pidio', planes.find(p => p.id === r.plan.id).autor === '111')
    check('avisa el avance mientras trabaja', avisos.length === 2 && /Armando el plan/.test(avisos[1]), JSON.stringify(avisos))
    check('pide razonamiento medio para planear', vistos.every(v => v.opts.effort === financeAgent._interno.ESFUERZO) && financeAgent._interno.ESFUERZO === 'medium')
    check('proponer no escribe nada', llamadas.every(l => !/Linea/.test(l.body?.nombre || '')))

    guion([
      { action: 'tool', tool: 'proponer_crear_forma_pago', args: { name: 'Solita' } },
      { action: 'answer', answer: 'Te dejo el cambio para confirmar.' },
    ])
    const una = await financeAgent.answer('agrega la forma de pago Solita', { senderName: 'Rene', chatId: CHAT, autor: '111', acciones: CTX })
    check('una sola propuesta sigue con su boton de siempre (sin plan)', una.plan === null && una.acciones.length === 1, JSON.stringify({ plan: una.plan, acciones: una.acciones }))

    guion([{ action: 'tool', tool: 'proponer_crear_forma_pago', args: { name: 'Prohibida' } }, { action: 'answer', answer: 'No puedo desde aquí.' }])
    const wa = await financeAgent.answer('agrega la forma de pago Prohibida', { senderName: 'Rene', chatId: 'wa-1' })
    check('sin `acciones` (WhatsApp) no se propone ni se arma plan', !wa.plan && !(wa.acciones || []).length && !acciones.some(a => a.payload?.nombre === 'Prohibida'))

    // Si el modelo se queda sin pasos con propuestas hechas, el plan sale igual.
    let n = 0
    guion([() => ({ action: 'tool', tool: 'proponer_crear_forma_pago', args: { name: `Sinfin ${++n}` } })])
    const sinFin = await financeAgent.answer('crea muchas', { senderName: 'Rene', chatId: CHAT, autor: '111', acciones: CTX })
    check('sin respuesta final, el plan se entrega con lo propuesto', sinFin.provider === 'propuesta' && sinFin.plan?.total === financeAgent._interno.MAX_STEPS, JSON.stringify(sinFin.plan))
    check('MAX_STEPS es 24', financeAgent._interno.MAX_STEPS === 24)
  }

  console.log('\n=== G: aplicado el plan, el agente continua ===')
  {
    guion([
      { action: 'tools', calls: [
        { tool: 'proponer_crear_forma_pago', args: { name: 'Etapa1' } },
        { tool: 'anotar_pendiente_del_plan', args: { note: 'Crear en Q43 las líneas de Q42' } },
      ] },
      { action: 'answer', answer: 'Primero el periodo; luego sus líneas.', plan: 'Abrir Q43' },
    ])
    const r = await financeAgent.answer('abre la Q43 con las lineas de siempre', { senderName: 'Rene', chatId: CHAT, autor: '111', acciones: CTX })
    check('una propuesta con etapa siguiente anotada tambien es un plan', r.plan?.total === 1 && planes.find(p => p.id === r.plan.id).notas === 'Crear en Q43 las líneas de Q42', JSON.stringify(r.plan))

    const aplicado = await confirmar(r.plan.id)
    check('aplicado y con vueltas disponibles: continua', aplicado.ok && miloPlanes.puedeContinuar(aplicado))
    const evento = miloPlanes.eventoDeContinuacion(aplicado)
    check('el evento trae lo aplicado y la nota', /EVENTO DEL SISTEMA/.test(evento) && /Abrir Q43/.test(evento) && /Crear en Q43 las líneas de Q42/.test(evento) && /Verifica/.test(evento), evento)

    guion([
      { action: 'tool', tool: 'get_period_readiness', args: { period: 'Q43' } },
      { action: 'tools', calls: [{ tool: 'proponer_crear_forma_pago', args: { name: 'Etapa2a' } }, { tool: 'proponer_crear_forma_pago', args: { name: 'Etapa2b' } }] },
      { action: 'answer', answer: 'Q43 quedó creada. Te dejo sus líneas.' },
    ])
    const sig = await financeAgent.answer(evento, { senderName: 'Rene', chatId: CHAT, autor: '111', acciones: CTX, continuacionDe: aplicado.plan })
    const filaSig = planes.find(p => p.id === sig.plan?.id)
    check('la continuacion verifica (lee) antes de proponer', corridas[0]?.name === 'get_period_readiness')
    check('y propone la etapa siguiente como otro plan de la misma meta', sig.plan?.total === 2 && filaSig.meta === 'Abrir Q43' && filaSig.continuaciones === 1, JSON.stringify(filaSig))
    check('sin registro directo en la continuacion: no hay mensaje del usuario que registrar', !/registrar_gasto con el texto TAL CUAL/.test(vistos[0].system))

    check('tope de vueltas: a la tercera ya no continua', !miloPlanes.puedeContinuar({ ok: true, completo: true, plan: { continuaciones: miloPlanes.MAX_CONTINUACIONES } }))

    const web = await miloPlanes.reclamarContinuacion({ planId: r.plan.id, chatId: CHAT })
    const web2 = await miloPlanes.reclamarContinuacion({ planId: r.plan.id, chatId: CHAT })
    check('la web reclama la continuacion una sola vez', web.ok && web.plan.notas === 'Crear en Q43 las líneas de Q42' && !web2.ok, JSON.stringify(web2))

    // Candado de la iniciativa.
    check('la clave de una iniciativa se aparta una sola vez', (await miloPlanes.reservar({ clave: 'inicio:Q40', chatId: CHAT, meta: 'Dejar lista la Q40' })) === true && (await miloPlanes.reservar({ clave: 'inicio:Q40', chatId: CHAT, meta: 'x' })) === false)
    const deIniciativa = await miloPlanes.crear({ chatId: CHAT, meta: 'Dejar lista la Q40', accionIds: await proponerFormas(['Ini'], { chatId: CHAT }), origen: 'iniciativa', clave: 'inicio:Q40' })
    check('el plan de la iniciativa usa la fila apartada', planes.filter(p => p.clave === 'inicio:Q40').length === 1 && planes.find(p => p.clave === 'inicio:Q40').id === deIniciativa.id && planes.find(p => p.clave === 'inicio:Q40').estado === 'pendiente')
    await miloPlanes.reservar({ clave: 'cierre:Q39', chatId: CHAT, meta: 'Cerrar la Q39' })
    await miloPlanes.liberar('cierre:Q39')
    check('si la IA falla la clave se libera para reintentar', !planes.some(p => p.clave === 'cierre:Q39'))
    await miloPlanes.liberar('inicio:Q40')
    check('...pero un plan ya mandado no se libera', planes.some(p => p.clave === 'inicio:Q40'))
  }

  console.log('\n=== H: alta de periodos ===')
  {
    const q = (codigo, ini, fin) => ({ id: Number(codigo.slice(1)), codigo, fechaInicio: new Date(`${ini}T00:00:00Z`), fechaFin: new Date(`${fin}T00:00:00Z`) })
    const sug = fin => sugerirSiguientePeriodo(q('Q42', '2027-01-01', fin))
    check('despues del 14: del 15 al ultimo dia habil del mes', JSON.stringify(sug('2027-01-14')) === JSON.stringify({ code: 'Q43', start: '2027-01-15', end: '2027-01-29', projected: true }), JSON.stringify(sug('2027-01-14')))
    check('despues de fin de mes: del 1 al 14', sug('2026-11-30').start === '2026-12-01' && sug('2026-11-30').end === '2026-12-14')
    check('si empieza despues del ultimo dia habil: cierra el 14 siguiente', sug('2026-10-30').start === '2026-10-31' && sug('2026-10-30').end === '2026-11-14', JSON.stringify(sug('2026-10-30')))

    quincenas = [q('Q41', '2026-12-15', '2026-12-31'), q('Q42', '2027-01-01', '2027-01-14')]
    llamadas.length = 0
    const p = await miloAcciones.proponer('quincena.crear', {}, CTX)
    check('sin argumentos propone el periodo que sigue', p.ok && /Crear periodo Q43: del 2027-01-15 al 2027-01-29/.test(p.resumen) && /proyectadas/.test(p.resumen), JSON.stringify(p))
    check('proponer no escribe', llamadas.length === 0)
    const encima = await miloAcciones.proponer('quincena.crear', { code: 'Q43', start: '2027-01-10', end: '2027-01-20' }, CTX)
    check('no inserta periodos entre los que ya existen', !encima.ok && /después del último/.test(encima.error), JSON.stringify(encima))
    const repetido = await miloAcciones.proponer('quincena.crear', { code: 'Q42', start: '2027-01-15', end: '2027-01-29' }, CTX)
    check('no repite un codigo', !repetido.ok && /Ya existe/.test(repetido.error))
    const largo = await miloAcciones.proponer('quincena.crear', { start: '2027-01-15', end: '2027-06-30' }, CTX)
    check('frena un periodo absurdo', !largo.ok && /días/.test(largo.error))
    const c = await miloAcciones.confirmar({ accionId: p.accionId, chatId: CHAT, actor: 'Rene', quien: RENE })
    check('confirmar lo crea por la ruta del dashboard', c.ok && llamadas.length === 1 && llamadas[0].ruta === '/api/quincenas' && JSON.stringify(llamadas[0].body) === JSON.stringify({ codigo: 'Q43', fechaInicio: '2027-01-15', fechaFin: '2027-01-29', tipo: 'QUINCENAL' }), JSON.stringify(llamadas))
  }

  console.log(`\n${pass} pasaron, ${fail} fallaron`)
  process.exit(fail ? 1 : 0)
}

main().catch(error => { console.error(error); process.exit(1) })
