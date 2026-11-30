// Pruebas de las rutas del chat web de Milo (src/agenteWeb.js), sin red ni
// base: un Express de verdad con el agente y las acciones como dobles.
//
// Que se fija y por que:
//   1. La puerta: sin MILO_SERVICE_TOKEN en el bot, 503; sin token o con uno
//      malo, 401. Estas rutas ejecutan cambios financieros confirmados.
//   2. El chatId del canal web SIEMPRE empieza con "web:". Sin eso, desde la
//      web se podria confirmar una propuesta hecha en un chat de Telegram.
//   3. La pregunta llega al agente CON `acciones` (puede proponer) y con la
//      persona resuelta; la respuesta trae cada propuesta con su resumen.
//   4. Confirmar y cancelar pasan chatId, persona y actor a miloAcciones, que
//      es donde vive la validacion de verdad (mismo chat, vigente, un toque).

const express = require('express')
const path = require('path')
const { montar, _interno } = require(path.join(__dirname, '..', 'src', 'agenteWeb.js'))

let pass = 0, fail = 0
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  OK    ${label}`) }
  else { fail++; console.log(`  FALLA ${label}${extra !== undefined ? '  ->  ' + extra : ''}`) }
}

const TOKEN = 'token-de-prueba-web'
const CHAT = 'web:abcdefghijklmnopqrstuvwx'

const llamadasAgente = []
let respuestaAgente = { reply: 'Te quedan $1,000.00.', provider: 'claude-agent', trace: [{ tool: 'get_money_status' }], acciones: [] }
const llamadasAcciones = []
const fakeAcciones = {
  resumenDe: async id => (id === 7 ? 'Borrar #12: Uber — $85.00' : null),
  confirmar: async args => { llamadasAcciones.push({ tipo: 'confirmar', ...args }); return { ok: true, texto: '✅ Listo: borré Uber por $85.00.' } },
  cancelar: async args => { llamadasAcciones.push({ tipo: 'cancelar', ...args }); return { ok: true, texto: 'Cancelado. No cambié nada.' } },
}
// Planes (src/miloPlanes.js): el doble anota que se le pidio.
const llamadasPlanes = []
let resultadoPlan = { ok: true, completo: true, hechas: 2, total: 2, texto: '✅ Plan aplicado: Dejar lista la Q40 (2 de 2)', plan: { id: 5, meta: 'Dejar lista la Q40', notas: null, continuaciones: 0 }, resultados: ['Listo: creé Super.', 'Listo: creé Gas.'] }
const fakePlanes = {
  detalle: async (id, chatId) => (id === 5 ? { id: 5, meta: 'Dejar lista la Q40', chatId, acciones: [{ id: 21, resumen: 'Crear línea: Super', estado: 'pendiente' }, { id: 22, resumen: 'Crear línea: Gas', estado: 'pendiente' }] } : null),
  confirmar: async args => { llamadasPlanes.push({ tipo: 'confirmar', ...args }); return resultadoPlan },
  cancelar: async args => { llamadasPlanes.push({ tipo: 'cancelar', ...args }); return { ok: true, texto: 'Cancelado. No cambié nada.' } },
  desglosar: async args => { llamadasPlanes.push({ tipo: 'revisar', ...args }); return { ok: true, texto: 'Va uno por uno.', acciones: [{ id: 21, resumen: 'Crear línea: Super' }] } },
  reclamarContinuacion: async args => { llamadasPlanes.push({ tipo: 'continuar', ...args }); return resultadoPlan },
  puedeContinuar: r => Boolean(r?.ok && r.completo && r.plan && (r.plan.continuaciones || 0) < 3),
  eventoDeContinuacion: r => `(EVENTO DEL SISTEMA: plan #${r.plan.id} aplicado)`,
}
const logs = []

const app = express()
app.use(express.json())
montar(app, {
  financeAgent: { answer: async (pregunta, opts) => { llamadasAgente.push({ pregunta, ...opts }); return respuestaAgente } },
  miloAcciones: fakeAcciones,
  miloPlanes: fakePlanes,
  findUserByName: async nombre => (nombre === 'Rene' ? { id: 1, nombre: 'Rene' } : null),
  logQA: entrada => logs.push(entrada),
})

let base
async function post(ruta, body, { token = TOKEN } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (token !== null) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${base}${ruta}`, { method: 'POST', headers, body: JSON.stringify(body) })
  return { status: res.status, body: await res.json().catch(() => null) }
}

async function main() {
  const server = app.listen(0)
  await new Promise(r => server.once('listening', r))
  base = `http://localhost:${server.address().port}`

  console.log('=== A: la puerta ===')
  delete process.env.MILO_SERVICE_TOKEN
  check('sin MILO_SERVICE_TOKEN en el bot -> 503', (await post('/agente/web', { pregunta: 'hola', chatId: CHAT })).status === 503)
  process.env.MILO_SERVICE_TOKEN = TOKEN
  check('sin Authorization -> 401', (await post('/agente/web', { pregunta: 'hola', chatId: CHAT }, { token: null })).status === 401)
  check('token incorrecto -> 401', (await post('/agente/web', { pregunta: 'hola', chatId: CHAT }, { token: 'otro' })).status === 401)
  check('las acciones tambien exigen token', (await post('/agente/web/acciones/7', { accion: 'confirmar', chatId: CHAT }, { token: 'otro' })).status === 401)
  check('y no llamo al agente ni a las acciones', llamadasAgente.length === 0 && llamadasAcciones.length === 0)

  console.log('\n=== B: el chatId web siempre empieza con "web:" ===')
  check('un chat de Telegram -> 400', (await post('/agente/web', { pregunta: 'hola', chatId: '-1001111111111' })).status === 400)
  check('confirmar con chatId de Telegram -> 400', (await post('/agente/web/acciones/7', { accion: 'confirmar', chatId: '-1001111111111' })).status === 400)
  check('"web:" con caracteres raros -> 400', (await post('/agente/web', { pregunta: 'hola', chatId: 'web:../x' })).status === 400)
  check('y nada llego al agente ni a las acciones', llamadasAgente.length === 0 && llamadasAcciones.length === 0)

  console.log('\n=== C: validacion del cuerpo ===')
  check('pregunta vacia -> 400', (await post('/agente/web', { pregunta: '   ', chatId: CHAT })).status === 400)
  check('pregunta de mas de 1000 -> 400', (await post('/agente/web', { pregunta: 'x'.repeat(1001), chatId: CHAT })).status === 400)
  check('accion desconocida -> 400', (await post('/agente/web/acciones/7', { accion: 'borrar', chatId: CHAT })).status === 400)

  console.log('\n=== D: una pregunta llega al agente con acciones y persona ===')
  const r1 = await post('/agente/web', { pregunta: '¿cuánto me queda?', chatId: CHAT, usuario: 'Rene' })
  const a1 = llamadasAgente.at(-1)
  check('200 con la respuesta', r1.status === 200 && r1.body.reply === 'Te quedan $1,000.00.', JSON.stringify(r1.body))
  check('el agente recibe el chatId web', a1?.chatId === CHAT)
  check('y `acciones` (puede proponer) con la persona', a1?.acciones?.chatId === CHAT && a1.acciones.userId === 1 && a1.acciones.solicitante === 'Rene', JSON.stringify(a1?.acciones))
  check('deja el log de calidad con ruta web', logs.at(-1)?.ruta === 'web')

  const r2 = await post('/agente/web', { pregunta: 'hola', chatId: CHAT, usuario: 'Desconocido' })
  check('persona desconocida: sigue, sin userId', r2.status === 200 && llamadasAgente.at(-1).acciones.userId === null)

  respuestaAgente = { reply: 'Te dejo el borrado para confirmar.', provider: 'claude-agent', trace: [], acciones: [7, 99] }
  const r3 = await post('/agente/web', { pregunta: 'borra el uber', chatId: CHAT, usuario: 'Rene' })
  check('trae cada propuesta con su resumen', JSON.stringify(r3.body.acciones) === JSON.stringify([{ id: 7, resumen: 'Borrar #12: Uber — $85.00' }]), JSON.stringify(r3.body.acciones))

  respuestaAgente = null
  const r4 = await post('/agente/web', { pregunta: 'hola', chatId: CHAT })
  check('si el agente no contesta: 200 con error legible, no silencio', r4.status === 200 && r4.body.reply === null && /No pude contestar/.test(r4.body.error), JSON.stringify(r4.body))

  console.log('\n=== E: confirmar y cancelar pasan por miloAcciones ===')
  const c1 = await post('/agente/web/acciones/7', { accion: 'confirmar', chatId: CHAT, usuario: 'Rene' })
  const l1 = llamadasAcciones.at(-1)
  check('confirmar -> el texto de miloAcciones', c1.status === 200 && c1.body.ok && /Listo/.test(c1.body.texto), JSON.stringify(c1.body))
  check('con el chatId web, la persona y el actor', l1.tipo === 'confirmar' && l1.chatId === CHAT && String(l1.accionId) === '7' && l1.userId === 1 && l1.actor === 'Rene', JSON.stringify(l1))
  await post('/agente/web/acciones/7', { accion: 'confirmar', chatId: CHAT })
  check('sin persona el actor es "web"', llamadasAcciones.at(-1).actor === 'web')
  const c2 = await post('/agente/web/acciones/7', { accion: 'cancelar', chatId: CHAT })
  check('cancelar -> miloAcciones.cancelar con el chatId', c2.body.ok && llamadasAcciones.at(-1).tipo === 'cancelar' && llamadasAcciones.at(-1).chatId === CHAT)

  console.log('\n=== E2: planes: un boton para varios cambios ===')
  respuestaAgente = { reply: 'Te dejo el plan.', provider: 'claude-agent', trace: [], acciones: [], plan: { id: 5, meta: 'Dejar lista la Q40', total: 2 } }
  const p1 = await post('/agente/web', { pregunta: 'inicia la Q40', chatId: CHAT, usuario: 'Rene' })
  check('la respuesta trae el plan con sus cambios guardados', p1.body.plan?.id === 5 && p1.body.plan.meta === 'Dejar lista la Q40' && p1.body.plan.acciones.length === 2 && p1.body.acciones.length === 0, JSON.stringify(p1.body))
  check('el agente web tiene tope propio, menor a los 90 s que espera el dashboard', llamadasAgente.at(-1).deadlineMs === _interno.TOPE_WEB_MS && _interno.TOPE_WEB_MS < 90000, llamadasAgente.at(-1).deadlineMs)

  check('planes sin token -> 401', (await post('/agente/web/planes/5', { accion: 'confirmar', chatId: CHAT }, { token: 'otro' })).status === 401)
  check('planes con chatId de Telegram -> 400', (await post('/agente/web/planes/5', { accion: 'confirmar', chatId: '-1001111111111' })).status === 400)
  check('accion desconocida -> 400', (await post('/agente/web/planes/5', { accion: 'borrar', chatId: CHAT })).status === 400)
  check('y nada llego a los planes', llamadasPlanes.length === 0)

  const p2 = await post('/agente/web/planes/5', { accion: 'confirmar', chatId: CHAT, usuario: 'Rene' })
  const lp = llamadasPlanes.at(-1)
  check('confirmar todo -> miloPlanes.confirmar con el chat, la persona y el actor', p2.body.ok && lp.tipo === 'confirmar' && lp.chatId === CHAT && String(lp.planId) === '5' && lp.userId === 1 && lp.actor === 'Rene' && lp.canal === 'web', JSON.stringify(lp))
  check('avisa que hay continuacion', p2.body.continuar === true && /Plan aplicado/.test(p2.body.texto), JSON.stringify(p2.body))

  const agenteAntes = llamadasAgente.length
  respuestaAgente = { reply: 'Quedaron las 2 líneas en la Q40.', provider: 'claude-agent', trace: [{ tool: 'list_budget_lines' }], acciones: [], plan: null }
  const p3 = await post('/agente/web/planes/5', { accion: 'continuar', chatId: CHAT, usuario: 'Rene' })
  const ac = llamadasAgente.at(-1)
  check('continuar -> el agente verifica y contesta', p3.body.reply === 'Quedaron las 2 líneas en la Q40.' && llamadasAgente.length === agenteAntes + 1, JSON.stringify(p3.body))
  check('con el evento del plan aplicado y como continuacion de ese plan', /EVENTO DEL SISTEMA: plan #5/.test(ac.pregunta) && ac.continuacionDe?.id === 5 && ac.acciones?.chatId === CHAT, JSON.stringify({ pregunta: ac.pregunta, continuacionDe: ac.continuacionDe }))
  check('deja el log con ruta web-continuacion', logs.at(-1)?.ruta === 'web-continuacion')

  resultadoPlan = { ok: false, texto: 'Ese plan no está por verificar.' }
  const p4 = await post('/agente/web/planes/5', { accion: 'continuar', chatId: CHAT })
  check('un plan que no esta por verificar no llama al agente', p4.body.reply === null && llamadasAgente.length === agenteAntes + 1)

  resultadoPlan = { ok: false, parcial: true, reintentable: true, texto: '⚠️ Apliqué 1 de 2.' }
  const p5 = await post('/agente/web/planes/5', { accion: 'confirmar', chatId: CHAT })
  check('un plan parcial: reintentable y sin continuacion', p5.body.ok === false && p5.body.parcial === true && p5.body.reintentable === true && p5.body.continuar === false, JSON.stringify(p5.body))

  check('revisar -> cada cambio para su tarjeta', (await post('/agente/web/planes/5', { accion: 'revisar', chatId: CHAT })).body.acciones?.[0]?.id === 21 && llamadasPlanes.at(-1).tipo === 'revisar')
  check('cancelar -> miloPlanes.cancelar', (await post('/agente/web/planes/5', { accion: 'cancelar', chatId: CHAT })).body.ok && llamadasPlanes.at(-1).tipo === 'cancelar')

  console.log('\n=== F: el proxy del dashboard exige sesion de USUARIO ===')
  // Las rutas reales de dashboard/src/app/api/milo, cargadas con el mismo
  // cargador de las pruebas de finanzas. getSession es el doble de ese
  // cargador; aqui se cambia su respuesta por caso.
  const Module = require('module')
  const { requireDashboard } = require(path.join(__dirname, 'dashboard-ts.js'))
  const auth = Module._load('@/lib/auth')
  const rutaChat = requireDashboard('app/api/milo/chat/route.ts')
  const rutaAccion = requireDashboard('app/api/milo/acciones/[id]/route.ts')
  const pedir = (body) => new Request('http://x/api/milo/chat', { method: 'POST', body: JSON.stringify(body) })
  const params = { params: Promise.resolve({ id: '7' }) }

  auth.getSession = async () => null
  check('sin sesion -> 401', (await rutaChat.POST(pedir({ pregunta: 'hola', chatId: CHAT }))).status === 401)
  check('acciones sin sesion -> 401', (await rutaAccion.POST(pedir({ accion: 'confirmar', chatId: CHAT }), params)).status === 401)
  auth.getSession = async () => ({ username: 'milo:Rene', servicio: true })
  check('el token de servicio NO puede usar el chat -> 401', (await rutaChat.POST(pedir({ pregunta: 'hola', chatId: CHAT }))).status === 401)
  check('ni confirmar acciones -> 401', (await rutaAccion.POST(pedir({ accion: 'confirmar', chatId: CHAT }), params)).status === 401)
  const rutaPlan = requireDashboard('app/api/milo/planes/[id]/route.ts')
  const paramsPlan = { params: Promise.resolve({ id: '5' }) }
  check('ni confirmar planes -> 401', (await rutaPlan.POST(pedir({ accion: 'confirmar', chatId: CHAT }), paramsPlan)).status === 401)
  auth.getSession = async () => null
  check('planes sin sesion -> 401', (await rutaPlan.POST(pedir({ accion: 'confirmar', chatId: CHAT }), paramsPlan)).status === 401)
  auth.getSession = async () => ({ username: 'rene' })
  check('planes: accion invalida -> 400', (await rutaPlan.POST(pedir({ accion: 'borrar', chatId: CHAT }), paramsPlan)).status === 400)
  check('planes: id que no es numero -> 400', (await rutaPlan.POST(pedir({ accion: 'confirmar', chatId: CHAT }), { params: Promise.resolve({ id: '5;drop' }) })).status === 400)
  check('con sesion, chatId de Telegram -> 400', (await rutaChat.POST(pedir({ pregunta: 'hola', chatId: '-100111' }))).status === 400)
  delete process.env.MILO_BOT_URL
  check('con sesion y sin MILO_BOT_URL -> 503 (no hay default)', (await rutaChat.POST(pedir({ pregunta: 'hola', chatId: CHAT }))).status === 503)
  process.env.MILO_BOT_URL = 'http://gastos-bot.ejemplo.com'
  check('MILO_BOT_URL sin https -> 503 (el token no viaja en claro)', (await rutaChat.POST(pedir({ pregunta: 'hola', chatId: CHAT }))).status === 503)

  // De punta a punta: el proxy del dashboard contra este mismo bot de prueba.
  process.env.MILO_BOT_URL = base
  respuestaAgente = { reply: 'Hola desde el bot.', provider: 'claude-agent', trace: [], acciones: [7] }
  const extremo = await rutaChat.POST(pedir({ pregunta: 'hola', chatId: CHAT, usuario: 'Rene' }))
  check('dashboard -> bot -> respuesta con su propuesta', extremo.status === 200 && extremo.body.reply === 'Hola desde el bot.' && extremo.body.acciones?.[0]?.id === 7, JSON.stringify(extremo.body))
  const conf = await rutaAccion.POST(pedir({ accion: 'confirmar', chatId: CHAT, usuario: 'Rene' }), params)
  check('dashboard -> bot -> confirmar', conf.status === 200 && conf.body.ok === true, JSON.stringify(conf.body))

  resultadoPlan = { ok: true, completo: true, hechas: 2, total: 2, texto: '✅ Plan aplicado', plan: { id: 5, meta: 'Dejar lista la Q40', continuaciones: 0 }, resultados: [] }
  const confPlan = await rutaPlan.POST(pedir({ accion: 'confirmar', chatId: CHAT, usuario: 'Rene' }), paramsPlan)
  check('dashboard -> bot -> confirmar todo el plan', confPlan.status === 200 && confPlan.body.ok === true && confPlan.body.continuar === true, JSON.stringify(confPlan.body))

  console.log('\n=== G: ping de autoverificacion (dashboard al arrancar) ===')
  const ping = async token => {
    const headers = token ? { Authorization: `Bearer ${token}` } : {}
    const res = await fetch(`${base}/agente/web/ping`, { headers })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
  const pingOk = await ping(TOKEN)
  check('ping con el token -> 200 ok', pingOk.status === 200 && pingOk.body?.ok === true, JSON.stringify(pingOk))
  check('ping con otro token -> 401 (el dashboard lo reporta como token-no-coincide)', (await ping('otro-token')).status === 401)
  check('ping sin token -> 401', (await ping(null)).status === 401)

  server.close()
  console.log(`\n${pass} pasaron, ${fail} fallaron`)
  process.exit(fail > 0 ? 1 : 0)
}

main().catch(e => { console.error('El harness truono:', e); process.exit(1) })
