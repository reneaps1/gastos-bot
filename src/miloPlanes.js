// Planes del agente de Milo: varias acciones propuestas para una misma meta,
// que se aplican EN ORDEN con un solo toque de "Confirmar todo".
//
// Por que existen (2026-11-30): a "¿Puedes iniciar la Q40?" Milo contesto con
// un menu de opciones. Aunque hubiera querido actuar, cada cambio era una fila
// suelta de milo_acciones con su propio boton y el prompt lo limitaba a 3 por
// turno; dejar lista una quincena son 10 o 15 cambios. Decision de Rene: un
// plan se confirma con UN boton.
//
// Flujo:
//   1. En un turno el agente llama varias proponer_* (src/miloTools.js). Cada
//      una deja su fila pendiente en milo_acciones, como siempre.
//   2. financeAgent junta las del turno con crear(): una fila en milo_planes y
//      cada accion con plan_id y orden.
//   3. El chat recibe UN mensaje con el plan numerado y tres botones:
//      px:<plan> Confirmar todo, pr:<plan> Revisar uno por uno, pz:<plan>
//      Cancelar.
//   4. confirmar() reclama el plan con un UPDATE condicional (un toque, una
//      ejecucion) y llama miloAcciones.confirmar por accion, en orden. Si una
//      falla se detiene: el plan queda `parcial`, el mensaje dice cual fallo y
//      el mismo boton reintenta desde ahi (las ya aplicadas se saltan).
//
// Reglas que no se relajan (las mismas de src/miloAcciones.js):
//   - La IA solo deja filas pendientes. El cambio lo aplica un toque humano y
//     lo aplica la API del dashboard, accion por accion, con su huella.
//   - callback_data es entrada no confiable: el plan tiene que ser del mismo
//     chat, estar pendiente y vigente, y en un grupo solo lo confirma quien lo
//     pidio o un administrador.
//   - Se ejecuta lo que se vio: el mensaje se arma con el `resumen` guardado
//     de cada accion.

const prisma = require('./lib/prisma')
const miloAcciones = require('./miloAcciones')

const PREFIJO_CONFIRMAR_PLAN = 'px'
const PREFIJO_REVISAR_PLAN = 'pr'
const PREFIJO_CANCELAR_PLAN = 'pz'
const PLANES_CALLBACK = new Set([PREFIJO_CONFIRMAR_PLAN, PREFIJO_REVISAR_PLAN, PREFIJO_CANCELAR_PLAN])

// Un plan pedido en la platica dura lo mismo que una accion suelta. Uno que
// Milo manda por iniciativa llega de noche y se confirma a la manana
// siguiente; lo que protege de ejecutar algo viejo no es el reloj sino la
// huella de cada accion y las validaciones del dashboard.
const TTL_MS = 30 * 60 * 1000
const TTL_INICIATIVA_MS = 18 * 60 * 60 * 1000
const MAX_ACCIONES = 30
const MAX_CONTINUACIONES = 3
// Un plan que lleva mas que esto en 'ejecutando' sin avanzar quedo a medias
// (el bot se reinicio). Cada accion tarda a lo mas 90 s (timeout del dashboard).
const ATORADO_MS = 4 * 60 * 1000
// Tope de Telegram: 4096 caracteres por mensaje.
const MAX_TEXTO = 3600

function parseId(value) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

function primeraLinea(texto) {
  return String(texto || '').split('\n')[0].trim()
}

async function accionesDe(planId) {
  return prisma.miloAccion.findMany({ where: { planId }, orderBy: { orden: 'asc' } })
}

// ---- Crear -------------------------------------------------------------------------

// Junta acciones YA propuestas en un plan. Solo entran las del mismo chat que
// siguen pendientes y sin plan: un id inventado o de otro chat se ignora.
async function crear({ chatId, userId = null, solicitante = null, autor = null, meta, notas = null, accionIds = [], origen = 'usuario', clave = null, continuaciones = 0 }) {
  if (chatId == null) return null
  const ids = [...new Set((accionIds || []).map(parseId).filter(Boolean))].slice(0, MAX_ACCIONES)
  if (!ids.length) return null

  const filas = await prisma.miloAccion.findMany({ where: { id: { in: ids } } })
  const validas = ids
    .map(id => filas.find(f => f.id === id))
    .filter(f => f && f.chatId === String(chatId) && f.estado === 'pendiente' && f.planId == null)
  if (!validas.length) return null

  const expiraEn = new Date(Date.now() + (origen === 'iniciativa' ? TTL_INICIATIVA_MS : TTL_MS))
  const datos = {
    chatId: String(chatId),
    userId,
    solicitante: solicitante ? String(solicitante).slice(0, 60) : null,
    autor: autor != null ? String(autor).slice(0, 40) : null,
    meta: String(meta || 'Plan de cambios').replace(/\s+/g, ' ').trim().slice(0, 200),
    notas: notas ? String(notas).slice(0, 1500) : null,
    origen,
    estado: 'pendiente',
    continuaciones,
    expiraEn,
  }
  // Con `clave` el plan ya existe: lo aparto reservar() como candado.
  const plan = clave
    ? await prisma.miloPlan.update({ where: { clave }, data: datos })
    : await prisma.miloPlan.create({ data: datos })

  // Cada accion vence con su plan: si no, una iniciativa de 18 horas tendria
  // acciones de 30 minutos.
  for (const [i, fila] of validas.entries()) {
    await prisma.miloAccion.update({ where: { id: fila.id }, data: { planId: plan.id, orden: i + 1, expiraEn } })
  }
  console.log(`MILO_PLAN_PROPUESTO: id=${plan.id} acciones=${validas.length} origen=${origen} chat=${chatId}`)
  return { id: plan.id, meta: plan.meta, total: validas.length }
}

// Candado de la iniciativa: aparta la clave ANTES de llamar a la IA. Devuelve
// false si ya existia (otro disparo del cron ya se encargo).
async function reservar({ clave, chatId, meta }) {
  try {
    await prisma.miloPlan.create({
      data: { clave, chatId: String(chatId), meta: String(meta).slice(0, 200), origen: 'iniciativa', estado: 'sin_cambios', expiraEn: new Date() },
    })
    return true
  } catch (error) {
    // P2002 = la clave ya existe. Cualquier otro error se propaga.
    if (error?.code === 'P2002') return false
    throw error
  }
}

async function liberar(clave) {
  await prisma.miloPlan.deleteMany({ where: { clave, estado: 'sin_cambios' } }).catch(() => {})
}

// ---- Mostrar -----------------------------------------------------------------------

// El mensaje del plan. Sale de lo guardado, no de lo que la IA redacte: lo que
// se confirma es exactamente lo que se ve.
function textoDelPlan(plan, acciones) {
  const titulo = `Plan: ${plan.meta} (${acciones.length} cambio${acciones.length === 1 ? '' : 's'})`
  const completo = acciones.map((a, i) => `${i + 1}. ${String(a.resumen || '').trim().replace(/\n/g, '\n   ')}`)
  let texto = [titulo, '', ...completo].join('\n')
  // Si no cabe, cada cambio en una linea; el detalle completo sale con
  // "Revisar uno por uno".
  if (texto.length > MAX_TEXTO) {
    texto = [titulo, '', ...acciones.map((a, i) => `${i + 1}. ${primeraLinea(a.resumen).slice(0, 100)}`)].join('\n')
  }
  if (texto.length > MAX_TEXTO) texto = `${texto.slice(0, MAX_TEXTO - 1).trimEnd()}…`
  return texto
}

// Con `chatId`, solo si el plan es de ese chat (el id viene de un boton).
async function detalle(planId, chatId = null) {
  const id = parseId(planId)
  if (!id) return null
  const plan = await prisma.miloPlan.findUnique({ where: { id } })
  if (!plan) return null
  if (chatId != null && plan.chatId !== String(chatId)) return null
  const acciones = await accionesDe(id)
  return {
    id,
    meta: plan.meta,
    estado: plan.estado,
    notas: plan.notas,
    origen: plan.origen,
    continuaciones: plan.continuaciones,
    texto: textoDelPlan(plan, acciones),
    acciones: acciones.map(a => ({ id: a.id, resumen: a.resumen, estado: a.estado })),
  }
}

function botonesDePlan(planId, total = null) {
  return [
    [{ text: `✅ Confirmar todo${total ? ` (${total})` : ''}`, callback_data: `${PREFIJO_CONFIRMAR_PLAN}:${planId}` }],
    [
      { text: '🔍 Revisar uno por uno', callback_data: `${PREFIJO_REVISAR_PLAN}:${planId}` },
      { text: '✖️ Cancelar', callback_data: `${PREFIJO_CANCELAR_PLAN}:${planId}` },
    ],
  ]
}

// ---- Permisos y estados ----------------------------------------------------------------

// En un grupo, solo quien lo pidio o un administrador. Sin autor (web o
// iniciativa de Milo) no se restringe: el chat ya esta en la lista blanca.
function puedeConfirmar(plan, quien = {}) {
  if (!plan.autor || !quien.telegramUserId) return true
  if (String(quien.telegramUserId) === String(plan.autor)) return true
  return Boolean(quien.esAdmin)
}

async function cargar(planId, chatId) {
  const id = parseId(planId)
  if (!id) return null
  const plan = await prisma.miloPlan.findUnique({ where: { id } })
  if (!plan || plan.chatId !== String(chatId)) return null
  return plan
}

async function motivoParaNoConfirmar(planId, chatId, quien = {}) {
  const plan = await cargar(planId, chatId)
  if (!plan || puedeConfirmar(plan, quien)) return null
  return `Solo ${plan.solicitante || 'quien lo pidió'} puede confirmar o cancelar este plan.`
}

function avanceEn(plan) {
  const t = plan?.resultado && typeof plan.resultado === 'object' ? Date.parse(plan.resultado.avanceEn) : NaN
  return Number.isFinite(t) ? t : plan.createdAt.getTime()
}

async function recuperarSiAtorado(plan) {
  if (plan.estado !== 'ejecutando' || Date.now() - avanceEn(plan) < ATORADO_MS) return plan
  const r = await prisma.miloPlan.updateMany({
    where: { id: plan.id, estado: 'ejecutando' },
    data: { estado: 'parcial', resultado: { error: 'Quedó a medias (el bot se reinició o no respondió).' } },
  })
  if (r.count === 1) console.error(`MILO_PLAN_RECUPERADO: id=${plan.id} estaba atorado en ejecutando`)
  return prisma.miloPlan.findUnique({ where: { id: plan.id } })
}

async function porQueNoSePuede(plan) {
  if (plan.estado === 'ejecutado' || plan.estado === 'verificado') return 'Ese plan ya se había aplicado.'
  if (plan.estado === 'ejecutando') return 'Ese plan se está aplicando.'
  if (plan.estado === 'cancelado') return 'Ese plan se canceló.'
  if (plan.estado === 'desglosado') return 'Ese plan se separó: confirma cada cambio en su mensaje.'
  if (plan.estado === 'expirado' || plan.expiraEn <= new Date()) {
    if (plan.estado !== 'expirado') {
      await prisma.miloPlan.updateMany({ where: { id: plan.id, estado: { in: ['pendiente', 'parcial'] } }, data: { estado: 'expirado' } })
    }
    return 'Ese plan ya venció. Pídemelo otra vez.'
  }
  return 'No pude aplicar ese plan.'
}

// ---- Confirmar / cancelar / desglosar -----------------------------------------------------

// Devuelve { ok, texto, reintentable, completo, plan } para editar el mensaje.
// `onAvance(hechas, total)` avisa despues de cada accion aplicada.
async function confirmar({ planId, chatId, userId = null, actor = 'telegram', canal = 'telegram', quien = {}, onAvance = null }) {
  let plan = await cargar(planId, chatId)
  if (!plan) return { ok: false, texto: 'Ese plan no existe.' }
  if (!puedeConfirmar(plan, quien)) {
    return { ok: false, texto: `Solo ${plan.solicitante || 'quien lo pidió'} puede confirmar este plan.`, reintentable: true, soloAutor: true }
  }
  plan = await recuperarSiAtorado(plan)

  // Dashboard dormido: no se reclama ni se intenta nada; el plan se queda
  // como esta y quien llama ofrece despertarlo (ver src/dashboardApi.js).
  const dashboardApi = require('./dashboardApi')
  const aplicable = ['pendiente', 'parcial'].includes(plan.estado) && plan.expiraEn > new Date()
  if (aplicable && typeof dashboardApi.estaDespierto === 'function' && !(await dashboardApi.estaDespierto())) {
    console.error(`MILO_DASHBOARD_DORMIDO: plan=${plan.id}: no se intento`)
    return { ok: false, texto: `😴 ${miloAcciones.TEXTO_DORMIDO}`, reintentable: true, dormido: true }
  }

  // Solo UNO de varios toques simultaneos pasa a 'ejecutando'.
  const reclamo = await prisma.miloPlan.updateMany({
    where: { id: plan.id, chatId: String(chatId), estado: { in: ['pendiente', 'parcial'] }, expiraEn: { gt: new Date() } },
    data: { estado: 'ejecutando', resultado: { avanceEn: new Date().toISOString() } },
  })
  if (reclamo.count !== 1) return { ok: false, texto: await porQueNoSePuede(plan) }

  const acciones = await accionesDe(plan.id)
  const vigentes = acciones.filter(a => a.estado !== 'cancelada')
  const hechos = []
  let fallo = null

  for (const [i, accion] of vigentes.entries()) {
    if (accion.estado === 'ejecutada') {
      hechos.push({ id: accion.id, texto: `ya estaba: ${primeraLinea(accion.resumen)}` })
      continue
    }
    const r = await miloAcciones.confirmar({ accionId: accion.id, chatId, userId, actor, canal, quien })
    if (!r.ok) {
      fallo = { paso: i + 1, id: accion.id, resumen: primeraLinea(accion.resumen), error: String(r.texto || '').replace(/^❌\s*/, ''), dormido: Boolean(r.dormido) }
      break
    }
    hechos.push({ id: accion.id, texto: String(r.texto || '').replace(/^✅\s*/, '') })
    await prisma.miloPlan.updateMany({ where: { id: plan.id, estado: 'ejecutando' }, data: { resultado: { avanceEn: new Date().toISOString(), hechas: hechos.length } } }).catch(() => {})
    if (onAvance) await Promise.resolve(onAvance(hechos.length, vigentes.length)).catch(() => {})
  }

  const total = vigentes.length
  const lista = hechos.map(h => `• ${h.texto}`)
  if (fallo) {
    await prisma.miloPlan.update({
      where: { id: plan.id },
      data: { estado: 'parcial', resultado: { hechas: hechos.length, total, fallo } },
    })
    console.error(`MILO_PLAN_PARCIAL: id=${plan.id} hechas=${hechos.length}/${total} fallo=#${fallo.id}: ${fallo.error}`)
    // Se durmio a medio plan: lo aplicado se dice, y lo demas se reintenta
    // solo cuando despierte.
    if (fallo.dormido) {
      const texto = [
        hechos.length ? `😴 Apliqué ${hechos.length} de ${total} y el dashboard se durmió. Lo que faltó NO se aplicó.` : `😴 ${miloAcciones.TEXTO_DORMIDO}`,
        ...lista,
        hechos.length ? 'Toca "Despertar el dashboard" y regresa: en cuanto despierte sigo desde ese paso.' : null,
      ].filter(Boolean).join('\n')
      return { ok: false, texto: recortar(texto), reintentable: true, parcial: hechos.length > 0, dormido: true, hechas: hechos.length, total, plan: { id: plan.id, meta: plan.meta } }
    }
    const texto = [
      `⚠️ Apliqué ${hechos.length} de ${total}. Me detuve en el paso ${fallo.paso} (${fallo.resumen}): ${fallo.error}`,
      ...lista,
      '',
      'Lo que faltó NO se aplicó. Toca Confirmar para reintentar desde ese paso.',
    ].join('\n')
    return { ok: false, texto: recortar(texto), reintentable: true, parcial: true, hechas: hechos.length, total, plan: { id: plan.id, meta: plan.meta } }
  }

  await prisma.miloPlan.update({
    where: { id: plan.id },
    data: { estado: 'ejecutado', ejecutadoEn: new Date(), resultado: { hechas: hechos.length, total, confirmadoPor: actor } },
  })
  console.log(`MILO_PLAN_EJECUTADO: id=${plan.id} acciones=${total} por=${actor}`)
  const texto = [`✅ Plan aplicado: ${plan.meta} (${hechos.length} de ${total})`, ...lista].join('\n')
  return {
    ok: true,
    texto: recortar(texto),
    completo: true,
    hechas: hechos.length,
    total,
    plan: { id: plan.id, meta: plan.meta, notas: plan.notas, continuaciones: plan.continuaciones, origen: plan.origen },
    resultados: hechos.map(h => h.texto),
  }
}

function recortar(texto) {
  return texto.length > MAX_TEXTO ? `${texto.slice(0, MAX_TEXTO - 1).trimEnd()}…` : texto
}

async function cancelar({ planId, chatId, quien = {} }) {
  const plan = await cargar(planId, chatId)
  if (!plan) return { ok: false, texto: 'Ese plan no existe.' }
  if (!puedeConfirmar(plan, quien)) {
    return { ok: false, texto: `Solo ${plan.solicitante || 'quien lo pidió'} puede cancelar este plan.`, reintentable: true, soloAutor: true }
  }
  const r = await prisma.miloPlan.updateMany({
    where: { id: plan.id, chatId: String(chatId), estado: { in: ['pendiente', 'parcial'] } },
    data: { estado: 'cancelado' },
  })
  if (r.count !== 1) return { ok: false, texto: await porQueNoSePuede(plan) }
  // Lo que ya se aplico (plan parcial) se queda aplicado; lo demas se cancela.
  const c = await prisma.miloAccion.updateMany({
    where: { planId: plan.id, estado: { in: ['pendiente', 'fallida'] } },
    data: { estado: 'cancelada' },
  })
  const yaHechas = plan.estado === 'parcial'
  return { ok: true, texto: yaHechas ? `Cancelado: lo que faltaba (${c.count}) ya no se aplica. Lo que ya se había aplicado se queda.` : 'Cancelado. No cambié nada.' }
}

// "Revisar uno por uno": el plan deja de confirmarse en bloque y cada accion
// pendiente vuelve a su mensaje con sus botones de siempre (ax:/ac:).
async function desglosar({ planId, chatId, quien = {} }) {
  const plan = await cargar(planId, chatId)
  if (!plan) return { ok: false, texto: 'Ese plan no existe.' }
  if (!puedeConfirmar(plan, quien)) {
    return { ok: false, texto: `Solo ${plan.solicitante || 'quien lo pidió'} puede revisar este plan.`, reintentable: true, soloAutor: true }
  }
  const r = await prisma.miloPlan.updateMany({
    where: { id: plan.id, chatId: String(chatId), estado: { in: ['pendiente', 'parcial'] }, expiraEn: { gt: new Date() } },
    data: { estado: 'desglosado' },
  })
  if (r.count !== 1) return { ok: false, texto: await porQueNoSePuede(plan) }
  const acciones = (await accionesDe(plan.id)).filter(a => ['pendiente', 'fallida'].includes(a.estado))
  return {
    ok: true,
    texto: `Plan: ${plan.meta}\nVa uno por uno: confirma o cancela cada cambio (${acciones.length}).`,
    acciones: acciones.map(a => ({ id: a.id, resumen: a.resumen })),
  }
}

// ---- Continuacion ----------------------------------------------------------------------

// Lo que el agente recibe despues de que un plan se aplico: con esto verifica
// (leyendo de nuevo) y, si la meta tiene otra etapa, propone el plan siguiente.
function eventoDeContinuacion(r) {
  const p = r.plan || {}
  return [
    `(EVENTO DEL SISTEMA: el usuario tocó "Confirmar todo" y el plan #${p.id} "${p.meta}" ya se aplicó: ${r.hechas} de ${r.total} cambios.)`,
    ...(r.resultados || []).slice(0, MAX_ACCIONES).map(t => `- ${String(t).slice(0, 160)}`),
    p.notas ? `Dejaste anotado para después de este plan: ${p.notas}` : null,
    'Verifica con una herramienta de lectura que quedó como se esperaba y contesta en 2 a 4 líneas qué quedó hecho. Si anotaste una etapa siguiente o la meta todavía no está completa, propón ahora los cambios que falten; si ya no falta nada, dilo y termina.',
  ].filter(Boolean).join('\n')
}

// La web confirma y continua en dos peticiones (la del navegador tiene tope de
// tiempo): esta reclama la continuacion de un plan YA aplicado, una sola vez,
// y arma lo mismo que confirmar() devolvio.
async function reclamarContinuacion({ planId, chatId }) {
  const plan = await cargar(planId, chatId)
  if (!plan) return { ok: false, texto: 'Ese plan no existe.' }
  const r = await prisma.miloPlan.updateMany({
    where: { id: plan.id, chatId: String(chatId), estado: 'ejecutado' },
    data: { estado: 'verificado' },
  })
  if (r.count !== 1) return { ok: false, texto: 'Ese plan no está por verificar.' }
  const acciones = (await accionesDe(plan.id)).filter(a => a.estado === 'ejecutada')
  return {
    ok: true,
    completo: true,
    hechas: acciones.length,
    total: acciones.length,
    plan: { id: plan.id, meta: plan.meta, notas: plan.notas, continuaciones: plan.continuaciones, origen: plan.origen },
    resultados: acciones.map(a => primeraLinea(a.resumen)),
  }
}

function puedeContinuar(r) {
  return Boolean(r?.ok && r.completo && r.plan && (r.plan.continuaciones || 0) < MAX_CONTINUACIONES)
}

module.exports = {
  crear,
  reservar,
  liberar,
  detalle,
  botonesDePlan,
  confirmar,
  cancelar,
  desglosar,
  motivoParaNoConfirmar,
  eventoDeContinuacion,
  puedeContinuar,
  reclamarContinuacion,
  PLANES_CALLBACK,
  PREFIJO_CONFIRMAR_PLAN,
  PREFIJO_REVISAR_PLAN,
  PREFIJO_CANCELAR_PLAN,
  MAX_ACCIONES,
  MAX_CONTINUACIONES,
  _interno: { textoDelPlan, puedeConfirmar, TTL_MS, TTL_INICIATIVA_MS, ATORADO_MS },
}
