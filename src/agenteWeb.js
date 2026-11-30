// Milo en el dashboard web: el chat flotante del dashboard llama aqui.
//
// El agente y las acciones viven SOLO en el bot (src/financeAgent.js,
// src/miloAcciones.js). El dashboard no tiene una copia: su ruta
// /api/milo/* exige la sesion del usuario y reenvia a estas rutas con
// MILO_SERVICE_TOKEN. Dos agentes (uno en el bot y otro en el dashboard) se
// desfasarian, igual que dos implementaciones de un traspaso.
//
//   POST /agente/web                 { pregunta, chatId, usuario }
//   POST /agente/web/acciones/:id    { accion: 'confirmar'|'cancelar', chatId, usuario }
//   POST /agente/web/planes/:id      { accion: 'confirmar'|'cancelar'|'revisar'|'continuar', chatId, usuario }
//
// Reglas:
//   - Sin MILO_SERVICE_TOKEN en el bot: 503. Token incorrecto: 401.
//   - El chatId del canal web SIEMPRE empieza con "web:". Asi una propuesta
//     hecha en Telegram no se puede confirmar desde la web ni al reves
//     (miloAcciones.confirmar ya compara el chatId de la fila).
//   - Las mismas reglas de las acciones que en Telegram: la IA propone, el
//     toque aplica, un toque una ejecucion (ver miloAcciones).

const crypto = require('crypto')

const MAX_PREGUNTA = 1000
const CHAT_ID_WEB = /^web:[A-Za-z0-9_-]{6,36}$/
// El dashboard espera al bot 90 s (dashboard/src/lib/milo-bot.ts): el agente
// tiene que terminar antes. En Telegram no hay ese limite (150 s) porque el
// webhook contesta 200 de inmediato; por eso en la web un plan muy largo sale
// en etapas.
const TOPE_WEB_MS = Number(process.env.MILO_WEB_DEADLINE_MS) || 75000

function digest(valor) {
  return crypto.createHash('sha256').update(String(valor)).digest()
}

// Compara en tiempo constante; hashear primero iguala las longitudes.
function tokenValido(header, esperado = process.env.MILO_SERVICE_TOKEN) {
  if (!esperado || !header) return false
  const m = /^Bearer\s+(.+)$/i.exec(String(header).trim())
  if (!m) return false
  return crypto.timingSafeEqual(digest(m[1].trim()), digest(esperado))
}

function montar(app, { financeAgent, miloAcciones, miloPlanes = null, findUserByName, logQA = () => {}, memoriaMilo = null }) {
  function autorizar(req, res) {
    if (!process.env.MILO_SERVICE_TOKEN) {
      res.status(503).json({ error: 'El bot no tiene MILO_SERVICE_TOKEN configurado.' })
      return false
    }
    if (!tokenValido(req.get('Authorization'))) {
      console.warn('AGENTE_WEB_RECHAZADO: token ausente o incorrecto')
      res.status(401).json({ error: 'No autorizado' })
      return false
    }
    return true
  }

  function chatIdValido(chatId) {
    return typeof chatId === 'string' && CHAT_ID_WEB.test(chatId)
  }

  async function resolverUsuario(nombre) {
    if (!nombre || typeof nombre !== 'string') return null
    try {
      return await findUserByName(nombre.trim().slice(0, 50))
    } catch {
      return null
    }
  }

  // El dashboard la llama al arrancar para saber si el enlace sirve (URL y
  // token). No toca la IA ni la base.
  app.get('/agente/web/ping', (req, res) => {
    if (!autorizar(req, res)) return
    res.json({ ok: true })
  })

  app.post('/agente/web', async (req, res) => {
    // Traza de entrada ANTES de cualquier puerta (como TELEGRAM_UPDATE_IN):
    // sin ella no se distingue "no llego" de "llego y fallo". Sin el texto.
    console.log(`AGENTE_WEB_IN: chat=${typeof req.body?.chatId === 'string' ? req.body.chatId.slice(0, 40) : 'n/a'} largo=${typeof req.body?.pregunta === 'string' ? req.body.pregunta.length : 0}`)
    if (!autorizar(req, res)) return
    const inicio = Date.now()
    const { pregunta, chatId, usuario } = req.body || {}
    const texto = typeof pregunta === 'string' ? pregunta.trim() : ''
    if (!texto || texto.length > MAX_PREGUNTA) {
      return res.status(400).json({ error: `La pregunta va de 1 a ${MAX_PREGUNTA} caracteres.` })
    }
    if (!chatIdValido(chatId)) return res.status(400).json({ error: 'chatId invalido: debe empezar con "web:".' })

    const user = await resolverUsuario(usuario)
    const senderName = user?.nombre || 'usuario'
    let resultado = null
    try {
      resultado = await financeAgent.answer(texto, {
        senderName,
        chatId,
        canal: 'web',
        deadlineMs: TOPE_WEB_MS,
        acciones: { chatId, userId: user?.id ?? null, solicitante: senderName },
      })
    } catch (error) {
      console.error('AGENTE_WEB_ERROR:', error.message)
    }

    if (!resultado?.reply) {
      logQA({ chatId, ruta: 'web-fallo', inicio, pregunta: texto })
      return res.json({ reply: null, acciones: [], error: 'No pude contestar eso ahora. Intenta de nuevo en un momento.' })
    }

    logQA({
      chatId, ruta: 'web', inicio, pregunta: texto, respuesta: resultado.reply,
      herramientas: (resultado.trace || []).map(t => t.tool), proveedor: resultado.provider,
    })
    return res.json(await paraElChat(resultado, chatId))
  })

  // Lo que el chat necesita para pintar la respuesta: el texto, las propuestas
  // sueltas (cada una con sus botones) y, si las hay, el plan (un boton para
  // todo). Los resumenes salen de lo guardado, no de lo que la IA redacto.
  async function paraElChat(resultado, chatId) {
    const acciones = []
    for (const id of resultado.acciones || []) {
      const resumen = await miloAcciones.resumenDe(id)
      if (resumen) acciones.push({ id, resumen })
    }
    let plan = null
    if (resultado.plan?.id && miloPlanes) {
      const d = await miloPlanes.detalle(resultado.plan.id, chatId)
      if (d) plan = { id: d.id, meta: d.meta, acciones: d.acciones.map(a => ({ id: a.id, resumen: a.resumen })) }
    }
    return { reply: resultado.reply, provider: resultado.provider, acciones, plan }
  }

  // Un plan: confirmar todo, cancelar, revisar uno por uno, o continuar (que el
  // agente verifique un plan ya aplicado y proponga la etapa siguiente). La
  // continuacion va en su propia peticion porque la del navegador tiene tope.
  app.post('/agente/web/planes/:id', async (req, res) => {
    if (!autorizar(req, res)) return
    if (!miloPlanes) return res.status(503).json({ error: 'Los planes no están disponibles.' })
    const { accion, chatId, usuario } = req.body || {}
    if (!chatIdValido(chatId)) return res.status(400).json({ error: 'chatId invalido: debe empezar con "web:".' })
    if (!['confirmar', 'cancelar', 'revisar', 'continuar'].includes(accion)) {
      return res.status(400).json({ error: 'accion debe ser confirmar, cancelar, revisar o continuar.' })
    }
    const planId = req.params.id

    if (accion === 'cancelar') return res.json(await miloPlanes.cancelar({ planId, chatId }))
    if (accion === 'revisar') return res.json(await miloPlanes.desglosar({ planId, chatId }))

    const user = await resolverUsuario(usuario)
    const senderName = user?.nombre || 'usuario'

    if (accion === 'confirmar') {
      const r = await miloPlanes.confirmar({ planId, chatId, userId: user?.id ?? null, actor: user?.nombre || 'web', canal: 'web' })
      if (memoriaMilo) memoriaMilo.guardarTurno(chatId, `(tocó Confirmar todo en el plan #${planId})`, r.texto, Date.now())
      return res.json({ ok: r.ok, texto: r.texto, reintentable: Boolean(r.reintentable), parcial: Boolean(r.parcial), continuar: miloPlanes.puedeContinuar(r) })
    }

    // continuar
    const inicio = Date.now()
    const r = await miloPlanes.reclamarContinuacion({ planId, chatId })
    if (!miloPlanes.puedeContinuar(r)) return res.json({ reply: null, acciones: [], plan: null })
    let resultado = null
    try {
      resultado = await financeAgent.answer(miloPlanes.eventoDeContinuacion(r), {
        senderName,
        chatId,
        canal: 'web',
        deadlineMs: TOPE_WEB_MS,
        acciones: { chatId, userId: user?.id ?? null, solicitante: senderName },
        continuacionDe: r.plan,
      })
    } catch (error) {
      console.error('AGENTE_WEB_CONTINUACION_ERROR:', error.message)
    }
    logQA({
      chatId, ruta: resultado?.reply ? 'web-continuacion' : 'web-continuacion-fallo', inicio, pregunta: `(plan #${planId} aplicado)`, respuesta: resultado?.reply,
      herramientas: (resultado?.trace || []).map(t => t.tool), proveedor: resultado?.provider,
    })
    if (!resultado?.reply) return res.json({ reply: null, acciones: [], plan: null })
    return res.json(await paraElChat(resultado, chatId))
  })

  app.post('/agente/web/acciones/:id', async (req, res) => {
    if (!autorizar(req, res)) return
    const { accion, chatId, usuario } = req.body || {}
    if (!chatIdValido(chatId)) return res.status(400).json({ error: 'chatId invalido: debe empezar con "web:".' })
    if (accion !== 'confirmar' && accion !== 'cancelar') {
      return res.status(400).json({ error: 'accion debe ser confirmar o cancelar.' })
    }

    if (accion === 'cancelar') {
      return res.json(await miloAcciones.cancelar({ accionId: req.params.id, chatId }))
    }
    const user = await resolverUsuario(usuario)
    const r = await miloAcciones.confirmar({
      accionId: req.params.id,
      chatId,
      userId: user?.id ?? null,
      actor: user?.nombre || 'web',
      canal: 'web',
    })
    // El resultado queda en la platica: "¿ya quedo?" se entiende sin buscar.
    if (r && memoriaMilo) memoriaMilo.guardarTurno(chatId, `(tocó Confirmar en la propuesta #${req.params.id})`, r.texto, Date.now())
    return res.json(r)
  })
}

module.exports = { montar, _interno: { tokenValido, CHAT_ID_WEB, MAX_PREGUNTA, TOPE_WEB_MS } }
