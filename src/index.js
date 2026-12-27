process.env.TZ = 'America/Mexico_City'
require('dotenv').config()

// Render no preserva node_modules/.prisma entre build y runtime.
// Prisma 7 necesita DATABASE_URL para generate (prisma.config.ts), aunque no conecta a la DB.
// SKIP_PRISMA_BOOTSTRAP=1 lo salta (scripts/test-bot-flow.js, que no toca Postgres).
if (process.env.SKIP_PRISMA_BOOTSTRAP !== '1' && !require('./telegramBootstrap').ready()) {
  const { execSync } = require('child_process')
  const realDbUrl = process.env.DATABASE_URL
  process.env.DATABASE_URL = realDbUrl || 'postgresql://x:x@localhost:0/x'
  // Un generate fallido mata el arranque, y en Render eso es un crash loop:
  // el webhook deja de existir y el bot se queda mudo sin mandar nada al chat.
  // Un reintento cubre el fallo transitorio (red, disco lento en cold start).
  let generated = false
  for (let attempt = 1; attempt <= 2 && !generated; attempt++) {
    try {
      execSync('node_modules/.bin/prisma generate', { stdio: 'inherit' })
      generated = true
    } catch (e) {
      console.error(`prisma generate failed (attempt ${attempt}/2):`, e.message)
    }
  }
  if (!generated) process.exit(1)
  process.env.DATABASE_URL = realDbUrl
  if (realDbUrl) {
    // 20261026120000_views_sql fallo en produccion el 2026-10-26 (creaba dos
    // vistas sobre columnas que ya no existian) y con eso Prisma bloqueo todas
    // las migraciones posteriores (P3009). El archivo ya esta corregido; aqui
    // se marca como rolled-back para que migrate deploy la vuelva a aplicar.
    // Una vez reaplicada es un no-op: Prisma solo vuelve a marcar la fila vieja
    // del intento fallido (ya rolled-back) y no toca la aplicada; probado con
    // `migrate status` contra Postgres real. Si no hay fila fallida, el resolve
    // falla y se ignora. Mismo patron que el `start` de dashboard/package.json.
    try {
      execSync('node_modules/.bin/prisma migrate resolve --rolled-back 20261026120000_views_sql', { stdio: 'pipe' })
    } catch {
      // Nunca fallo en esta base: no hay nada que marcar.
    }
    try {
      execSync('node_modules/.bin/prisma migrate deploy', { stdio: 'inherit' })
    } catch (e) {
      console.error('prisma migrate deploy failed:', e.message)
    }
  } else {
    console.warn('DATABASE_URL not set — skipping prisma migrate deploy')
  }
}

const express = require('express')
const { appendRow, messageExists: sheetsMessageExists } = require('./sheets')
const { parseMessage, formatConfirmation, cleanDescription, isShorthandExpense } = require('./parser')
const { sendWhatsAppMessage, extractPhoneNumber, markAsRead, react, checkWhatsApp, whatsappStatus } = require('./whatsapp')
const { handleQuestion, detectIntent } = require('./analytics')
const { getCurrentQuincena, ensureFreshQuincenas } = require('./quincenas')
const todoist = require('./todoist')
const db = require('./database')
const prisma = require('./lib/prisma')
const { resolverTipoYDireccion } = require('./tipoAhorro')
const { CLASIFICACION_POR_CATEGORIA } = require('./clasificacion')
const telegram = require('./telegram')
const aiRouter = require('./aiRouter')
const clasificador = require('./clasificador')
const entrenamiento = require('./entrenamiento')
const entrenamientoPalabras = require('./entrenamientoPalabras')
const resumenDiario = require('./resumenDiario')
const reporteMatutino = require('./reporteMatutino')
const { lineasPara } = require('./sugerenciaLinea')
const cuentaGasto = require('./cuentaGasto')
const cuentas = cuentaGasto.crear(prisma)
const financeAgent = require('./financeAgent')
const miloAcciones = require('./miloAcciones')
const miloPlanes = require('./miloPlanes')
const dashboardApi = require('./dashboardApi')
const iniciativaMilo = require('./iniciativaMilo')
const agenteWeb = require('./agenteWeb')
const claude = require('./claude')
const { clasificarMensaje } = require('./telegramRouting')
const memoriaMilo = require('./memoriaMilo')
const grupoWhatsapp = require('./grupoWhatsapp')

// Un gasto registrado tambien es parte de la platica: sin esto, "cambia ese a
// 250" justo despues de "200 super" no sabia de que movimiento se hablaba.
function recordarGasto(message, tx) {
  if (!tx) return
  const texto = `Registré el movimiento #${tx.id}: ${tx.descripcion ?? ''} — $${Number(tx.monto).toFixed(2)}.`
  memoriaMilo.guardarTurno(message.chatId, message.text, texto, Date.now(), { autor: message.telegramUserId })
}
const {
  TIPOS_CON_LINEA,
  resolveBudgetLineByName,
  getBudgetCandidates,
  getBudgetLineStatus,
  formatBudgetStatus,
} = require('./budgetTracker')
const {
  assignLine,
  alignTransactionCategory,
  correctTransactionCategory,
  createBudgetLineForTransaction,
  unlinkTransaction,
  assignAccount,
  findTransactionsByReference,
  describeRechazo,
} = require('./budgetActions')
const { detectReassign } = require('./reassignIntent')

// A donde mandar a la gente cuando hay que cubrir un excedido: el traspaso entre
// lineas es una operacion auditada que vive en el dashboard, no en el bot.
// El dashboard real es gastos-dashboard-tfxp.onrender.com: el nombre sin
// sufijo lo tenia alguien mas en Render (igual que gastos-bot).
const DASHBOARD_URL = (process.env.DASHBOARD_URL || 'https://gastos-dashboard-tfxp.onrender.com').replace(/\/$/, '')

const app = express()
app.use(express.json())

const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN
const SHEETS_ENABLED = process.env.GOOGLE_SHEETS_ENABLED !== 'false'

// Previene race condition cuando Meta envía el mismo webhook dos veces en rápida sucesión
const processingMessages = new Set()
// Updates de Telegram ya vistos (update_id -> cuando). NO se borran al
// terminar: si Telegram no recibe el 200 a tiempo (el plan gratis de Render
// tarda en despertar: "Read timeout expired" en los logs) reenvia el MISMO
// update, y procesarlo dos veces registraria dos veces el gasto.
const updatesVistos = new Map()
const UPDATE_VISTO_MS = 15 * 60 * 1000

function yaVistoUpdate(updateId) {
  if (updateId == null) return false
  const ahora = Date.now()
  for (const [id, t] of updatesVistos) {
    if (ahora - t <= UPDATE_VISTO_MS) break
    updatesVistos.delete(id)
  }
  if (updatesVistos.has(updateId)) return true
  updatesVistos.set(updateId, ahora)
  return false
}

async function assuredSend(to, message, context) {
  const result = await sendWhatsAppMessage(to, message)
  if (!result.ok) {
    console.error(`MESSAGE_NOT_DELIVERED to=${to} context=${context} error=`, JSON.stringify(result.error))
  }
  return result
}


// ---- Telegram ----

function normalizeSimpleText(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¡!¿?.,]+/g, '')
    .replace(/\s+/g, ' ')
}

function getSimpleConversationReply(text) {
  const normalized = normalizeSimpleText(text)

  if (/^(hola+|holi+|hi+|hey+|buenas+|buenos dias+|buenas tardes+|buenas noches+|que onda)$/.test(normalized)) {
    return '¡Hola! Soy Milo 👋\n\nPuedo registrar gastos y contestar preguntas de tu dinero. Prueba: “200 super” o “¿cuánto me queda?”.'
  }

  if (/^(gracias+|muchas gracias+|thanks+)$/.test(normalized)) {
    return '¡De nada! 🙌 Aquí estoy para ayudarte con tus gastos y presupuesto.'
  }

  if (/^(ayuda|help|\/help|que puedes hacer)$/.test(normalized)) {
    return [
      'Para registrar, empieza con el monto:',
      '• “200 super” o “$150, uber”',
      '',
      'Y pregúntame lo que quieras, por ejemplo:',
      '• “¿cuánto me queda?”',
      '• “¿me alcanza para 5000 de la tarjeta?”',
      '• “¿cuánto puedo gastar al día?”',
      '• “¿qué pagos vienen?”',
      '• “¿cómo voy contra la quincena pasada?”',
      '• “¿en qué gasté más?”',
    ].join('\n')
  }

  if (/^(\/start|start)$/.test(normalized)) {
    return '¡Hola! Soy Milo. Puedo registrar movimientos y responder preguntas sobre tus finanzas. Prueba: “200 super” o “¿cuánto me queda?”.'
  }

  return null
}

const NO_PUDE_CONTESTAR = 'No pude contestar eso ahora, ¿lo intentas otra vez?'
const SOLO_TEXTO = 'Por ahora solo entiendo texto: escribe el gasto, por ejemplo "200 super".'
const NO_SE_SI_ES_GASTO = 'No supe si es un gasto o una pregunta. Si es un gasto, escríbelo empezando con el monto, por ejemplo: “200 super”.'

// Una linea de log por mensaje de Telegram: que ruta tomo, que herramientas
// uso el agente, con que proveedor y cuanto tardo, mas el principio de la
// pregunta y de la respuesta. Antes las preguntas no dejaban rastro y era
// imposible saber que fallo. No agrega datos sensibles: el texto ya viaja a la
// IA, y se corta a 200 caracteres.
function logTelegramQA({ chatId, ruta, inicio, pregunta, respuesta = null, herramientas = [], proveedor = null }) {
  const corto = t => (t == null ? null : String(t).replace(/\s+/g, ' ').slice(0, 200))
  console.log(`TELEGRAM_QA ${JSON.stringify({
    chat: chatId,
    route: ruta,
    tools: herramientas,
    provider: proveedor,
    ms: Date.now() - inicio,
    q: corto(pregunta),
    a: corto(respuesta),
  })}`)
}

// "Escribiendo..." desde que entra el update hasta que se contesta. Telegram
// borra la senal a los ~5 s, asi que se repite; y se manda una vez de
// inmediato, antes de la base (lenta al despertar el plan gratis) y de
// cualquier llamada a la IA (classify o el agente). Devuelve con que apagarla.
function empezarEscribiendo(chatId) {
  const enviar = () => { telegram.sendChatAction(chatId).catch(() => {}) }
  enviar()
  const intervalo = setInterval(enviar, 4500)
  return () => clearInterval(intervalo)
}

// Avance visible en un turno largo del agente (hasta 150 s cuando arma un
// plan). "Escribiendo..." sigue todo el rato; pasados unos segundos aparece
// UNA linea de avance que se va editando, y al final se convierte en la
// respuesta. Una pregunta normal termina antes y nunca la ve.
const AVANCE_ESPERA_MS = Number(process.env.MILO_AVANCE_MS) || 20000
const AVANCE_CADA_MS = 8000
function crearAvance(chatId) {
  const inicio = Date.now()
  let messageId = null
  let ultimo = 0
  let enVuelo = Promise.resolve()
  let cerrado = false
  return {
    avisar(texto) {
      const ahora = Date.now()
      if (cerrado || ahora - inicio < AVANCE_ESPERA_MS || ahora - ultimo < AVANCE_CADA_MS) return
      ultimo = ahora
      enVuelo = enVuelo.then(async () => {
        if (cerrado) return
        if (messageId) {
          await telegram.editMessageText(chatId, messageId, `⏳ ${texto}`, { plain: true })
        } else {
          const r = await telegram.sendTelegramMessage(chatId, `⏳ ${texto}`, null, { plain: true })
          messageId = r?.data?.result?.message_id ?? null
        }
      }).catch(() => {})
    },
    // Convierte la linea de avance en la respuesta. false = no habia linea.
    async terminar(textoFinal) {
      cerrado = true
      await enVuelo
      if (!messageId) return false
      const r = await telegram.editMessageText(chatId, messageId, textoFinal, { plain: true })
      return Boolean(r?.ok)
    },
  }
}

// Manda lo que el agente contesto y lo que dejo para confirmar: un plan (un
// mensaje, un boton para todo) o propuestas sueltas (cada una con sus botones).
// Lo que se confirma es exactamente lo que se ve: el texto sale de lo guardado.
async function enviarRespuestaDelAgente(chatId, agentResult, { replyTo = null, avance = null } = {}) {
  const editado = avance ? await avance.terminar(agentResult.reply) : false
  if (!editado) {
    // Texto plano: la respuesta la redacto la IA y un "*" suelto no es formato.
    await telegram.sendTelegramMessage(chatId, agentResult.reply, replyTo, { plain: true })
  }
  if (agentResult.plan?.id) {
    const plan = await miloPlanes.detalle(agentResult.plan.id, chatId)
    if (plan) {
      await telegram.sendTelegramMessage(chatId, plan.texto, null, {
        plain: true,
        buttons: miloPlanes.botonesDePlan(plan.id, plan.acciones.length),
      })
    }
  }
  for (const accionId of agentResult.acciones || []) {
    const resumen = await miloAcciones.resumenDe(accionId)
    if (!resumen) continue
    await telegram.sendTelegramMessage(chatId, resumen, null, {
      plain: true,
      buttons: miloAcciones.botonesDeAccion(accionId),
    })
  }
}

function formatTelegramDate(date) {
  return date.toLocaleDateString('es-MX', { timeZone: 'UTC' })
}

function formatTelegramConfirmation(parsed) {
  return [
    `✅ *${parsed.tipo} registrado*`,
    '',
    `📅 ${formatTelegramDate(parsed.fecha)}`,
    `👤 ${telegram.escapeMarkdown(parsed.usuario)}`,
    `$${parsed.monto}`,
    `📝 ${telegram.escapeMarkdown(parsed.descripcion)}`,
    `🏷️ ${parsed.categoria}`,
    // Sin el "Efectivo" por omision: el metodo solo se muestra si alguien lo
    // dijo. De donde salio el dinero lo dice el bloque de cuenta.
    ...(parsed.formaPagoDeclarada ? [`💳 ${parsed.formaPagoDeclarada}`] : []),
    `📊 ${parsed.quincena} - ${parsed.clasificacion || ''}`,
    `✅ ${parsed.estatus}`,
  ].join('\n')
}

// Texto de "de donde salio" para un destino ya escrito (cuenta o tarjeta).
function textoDestino(destino, origen, tipo = 'Gasto') {
  const nombre = telegram.escapeMarkdown(destino.nombre)
  if (tipo === 'Ingreso') return `🏦 Llegó a *${nombre}*${origen === 'habitual' ? ' _(tu cuenta habitual)_' : ''}`
  if (destino.tipo === 'credito') {
    return `💳 Va a *${nombre}*${origen === 'habitual' ? ' _(tu habitual)_' : ''}. No descuenta de tus cuentas hasta que la pagues.`
  }
  return `🏦 Salió de *${nombre}*${origen === 'habitual' ? ' _(tu cuenta habitual)_' : ''}`
}

function aplicarDestino(txId, destino) {
  return assignAccount(destino.tipo === 'credito'
    ? { transaccionId: txId, creditoId: destino.id }
    : { transaccionId: txId, cuentaId: destino.id })
}

// Menu de cuentas de un movimiento. Con `editarMessageId` reusa el mensaje del
// menu (viene de `cm:<tx>:1`); si no, manda uno nuevo para no pisar el mensaje
// del gasto, que trae los botones de linea.
async function mandarMenuCuentas(chatId, tx, { editarMessageId = null } = {}) {
  const ops = await cuentas.opciones(tx.tipo)
  const pregunta = tx.tipo === 'Ingreso' ? '¿A qué cuenta llegó' : '¿De qué cuenta salió'
  const texto = `❓ ${pregunta} *${telegram.escapeMarkdown(tx.descripcion)}* ($${Number(tx.monto)})?`
  const buttons = cuentaGasto.botones(tx.id, ops)
  if (editarMessageId) return telegram.editMessageText(chatId, editarMessageId, texto, { buttons })
  return telegram.sendTelegramMessage(chatId, texto, null, { buttons })
}

// Despues de editar un gasto (mover de linea, cambio confirmado del agente): si
// sigue sin cuenta ni tarjeta, se pregunta en un mensaje aparte, igual que al
// registrarlo. Nunca tumba la edicion: si algo falla aqui, solo se loguea.
async function preguntarCuentaSiFalta(chatId, txId) {
  try {
    const id = Number(txId)
    if (!Number.isInteger(id) || id <= 0) return false
    const tx = await prisma.transaccion.findUnique({ where: { id } })
    if (!tx || !['Gasto', 'Ingreso'].includes(tx.tipo) || tx.cuentaId != null || tx.creditoId != null) return false
    const ops = await cuentas.opciones(tx.tipo)
    if (ops.cuentas.length + ops.creditos.length === 0) return false
    await mandarMenuCuentas(chatId, tx)
    console.log(`TELEGRAM_CUENTA: tx=${id}; origen=pregunta-al-editar`)
    return true
  } catch (error) {
    console.error(`TELEGRAM_CUENTA_ERROR: tx=${txId}: ${error.message}`)
    return false
  }
}

// Botones `cu:` (cuenta), `ck:` (tarjeta) y `cm:` (abrir el menu). Entrada no
// confiable: assignAccount valida todo contra la base.
async function handleCuentaCallback(callback, accion, txId, arg) {
  if (accion === 'cm') {
    const id = Number(txId)
    const tx = Number.isInteger(id) ? await prisma.transaccion.findUnique({ where: { id } }) : null
    if (!tx) {
      await telegram.sendTelegramMessage(callback.chatId, describeRechazo('TX_NO_EXISTE'))
      return
    }
    await mandarMenuCuentas(callback.chatId, tx, { editarMessageId: arg === '1' ? callback.messageId : null })
    return
  }
  const r = await assignAccount(accion === 'ck'
    ? { transaccionId: txId, creditoId: arg }
    : { transaccionId: txId, cuentaId: arg })
  if (!r.ok) {
    await telegram.editMessageText(callback.chatId, callback.messageId, describeRechazo(r.reason))
    return
  }
  const cambiar = [[{ text: '✏️ Cambiar cuenta', callback_data: `cm:${Number(txId)}:1` }]]
  let texto
  if (r.credito) texto = textoDestino({ tipo: 'credito', nombre: r.credito.nombre })
  else if (r.cuenta) texto = textoDestino({ tipo: 'cuenta', nombre: r.cuenta.nombre }, null, r.tipo)
  else texto = 'Quedó sin cuenta.'
  if (r.yaEstaba) texto = `Ya estaba así. ${texto}`
  await telegram.editMessageText(callback.chatId, callback.messageId, texto, { buttons: cambiar })
  console.log(`TELEGRAM_CUENTA: tx=${txId}; cuenta=${r.cuenta?.id ?? '-'}; credito=${r.credito?.id ?? '-'}; yaEstaba=${r.yaEstaba}`)
}

// Etiqueta de un boton de linea. Vive aparte para que los tests puedan fijarla
// y para que el formato no se reinvente en cada lugar que dibuja botones.
//
// La CATEGORIA es parte de la etiqueta, no decoracion: ahora se ofrecen lineas
// de todas las categorias de la quincena, asi que sin ella el usuario estaria
// eligiendo a ciegas entre partidas que pueden llamarse parecido en categorias
// distintas. La descripcion se trunca porque Telegram corta los botones largos
// por el unico lado que importa: el final.
const LARGO_DESC_BOTON = 20

function etiquetaLinea(c) {
  const desc = c.descripcion.length > LARGO_DESC_BOTON
    ? `${c.descripcion.slice(0, LARGO_DESC_BOTON - 1)}…`
    : c.descripcion
  const categoria = c.categoriaNombre ? ` · ${c.categoriaNombre}` : ''
  return `${desc}${categoria} — $${c.presupuesto.toFixed(2)}`
}

// callback_data tiene un limite de 64 bytes, de ahi los prefijos de dos letras.
// Todos caben de sobra (`pl:1234567:1234567` son 18 bytes); la restriccion real
// es el ancho del boton en un telefono, no los bytes.
//
//   pl:<tx>:<linea>   enlazar
//   pn:<tx>           dejar sin asignar
//   ps:<tx>           elegir cual movimiento (reasignacion ambigua)
//   pp:<tx>:<pagina>  paginar la lista de lineas
//   pc:<tx>:<cat>     categorias; cat 0 = el menu, cat real = sus lineas
//   pk:<tx>:<linea>   confirmar el cambio de categoria (ok)
//   pm:<tx>:<linea>   mantener mi categoria
//   pd:<tx>:<cat>     crear linea; cat 0 = elegir categoria, cat real = crearla
//
// `0` funciona como centinela en `pc:` porque ninguna categoria tiene id 0.
const PAGE_SIZE = 6
const MAX_LINEAS_POR_CATEGORIA = 10

// Una pagina de lineas mas sus filas de navegacion.
//
// La paginacion NO GUARDA ESTADO: `pp:<tx>:<pagina>` vuelve a pedir las
// candidatas y corta otra vez. Eso funciona solo porque getBudgetCandidates
// ordena de forma total y determinista (ver su comentario); con un orden que
// pudiera variar entre dos llamadas habria lineas que no salen en ninguna
// pagina.
function budgetButtons(transaccionId, candidates, { pagina = 0, sugeridaId = null } = {}) {
  const totalPaginas = Math.max(1, Math.ceil(candidates.length / PAGE_SIZE))
  const p = Math.min(Math.max(0, Number(pagina) || 0), totalPaginas - 1)

  const rows = candidates.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE).map(c => [{
    // La sugerida se marca en vez de aplicarse sola. El bot puede opinar; el
    // que decide es el usuario, y para eso tiene que poder ver que hay opcion.
    text: c.id === sugeridaId ? `⭐ ${etiquetaLinea(c)}` : etiquetaLinea(c),
    callback_data: `pl:${transaccionId}:${c.id}`,
  }])

  if (totalPaginas > 1) {
    const nav = []
    if (p > 0) nav.push({ text: '« Anterior', callback_data: `pp:${transaccionId}:${p - 1}` })
    if (p < totalPaginas - 1) nav.push({ text: `Ver más » (${p + 1}/${totalPaginas})`, callback_data: `pp:${transaccionId}:${p + 1}` })
    rows.push(nav)
  }

  // Atajo por categoria: con muchas lineas, saltar al grupo es mejor que
  // recorrer paginas. Solo aparece si de verdad hay mas de una categoria.
  if (new Set(candidates.map(c => c.categoriaId)).size > 1) {
    rows.push([{ text: '📂 Buscar por categoría', callback_data: `pc:${transaccionId}:0` }])
  }

  rows.push([{ text: '➕ Crear línea nueva', callback_data: `pd:${transaccionId}:0` }])
  rows.push([{ text: 'Dejar sin asignar', callback_data: `pn:${transaccionId}` }])
  return rows
}

// El texto que acompaña a los botones de linea.
//
// Dice cuantas lineas hay EN TOTAL, no cuantas caben en la pantalla. Sin ese
// numero, ver seis botones se lee como "estas son las que hay" y la salida
// ("Ver más", "Buscar por categoría") parece decoracion en vez de la forma de
// llegar a las otras veinte.
// Un modelo estadistico nunca esta "100 % seguro"; redondear 0.997 a 100
// suena a certeza que no hay. Tope de 99.
function porcentajeSeguro(confianza) {
  return Math.min(99, Math.round(confianza * 100))
}

function budgetPrompt(candidates, sugeridaId = null, confianza = null) {
  const sugerida = sugeridaId ? candidates.find(c => c.id === sugeridaId) : null
  const cabeTodo = candidates.length <= PAGE_SIZE
  // La confianza solo existe cuando la ⭐ la puso el modelo de lineas.
  const seguro = confianza == null ? '' : ` _(${porcentajeSeguro(confianza)} % seguro)_`

  const pregunta = sugerida
    ? `¿Lo mando a *${telegram.escapeMarkdown(sugerida.descripcion)}*?${seguro} Toca la que corresponda:`
    : '¿A cuál línea lo mando?'

  if (cabeTodo) return pregunta
  return `${pregunta}\n\n_Hay ${candidates.length} líneas en esta quincena; si no ves la tuya, usa «Ver más» o «Buscar por categoría»._`
}

// Las categorias en las que se puede crear la linea. Filtradas al tipo del
// movimiento: para un Gasto son 7, y para un Ingreso o un Ahorro es una sola,
// o sea que el "menu" se vuelve un confirmar de un toque.
function newLineCategoryButtons(transaccionId, categorias) {
  const rows = []
  for (let i = 0; i < categorias.length; i += 3) {
    rows.push(categorias.slice(i, i + 3).map(c => ({
      text: c.nombre,
      callback_data: `pd:${transaccionId}:${c.id}`,
    })))
  }
  rows.push([{ text: '◀ Volver a las líneas', callback_data: `pp:${transaccionId}:0` }])
  return rows
}

// El menu de categorias, con cuantas lineas tiene cada una.
function categoryMenuButtons(transaccionId, candidates) {
  const porCategoria = new Map()
  for (const c of candidates) {
    const actual = porCategoria.get(c.categoriaId)
    if (actual) actual.n += 1
    else porCategoria.set(c.categoriaId, { nombre: c.categoriaNombre || `#${c.categoriaId}`, n: 1 })
  }

  const rows = [...porCategoria]
    .sort((a, b) => a[1].nombre.localeCompare(b[1].nombre))
    .map(([id, { nombre, n }]) => [{ text: `${nombre} (${n})`, callback_data: `pc:${transaccionId}:${id}` }])

  rows.push([{ text: '◀ Volver a las sugeridas', callback_data: `pp:${transaccionId}:0` }])
  rows.push([{ text: 'Dejar sin asignar', callback_data: `pn:${transaccionId}` }])
  return rows
}

// Las lineas de UNA categoria. Sin paginar: un tope basta, y quien tenga mas
// lineas que eso en una sola categoria las sigue alcanzando por la lista
// principal, que si pagina.
function categoryLinesButtons(transaccionId, candidates, categoriaId) {
  const rows = candidates
    .filter(c => c.categoriaId === categoriaId)
    .slice(0, MAX_LINEAS_POR_CATEGORIA)
    .map(c => [{ text: etiquetaLinea(c), callback_data: `pl:${transaccionId}:${c.id}` }])

  rows.push([{ text: '◀ Volver a las categorías', callback_data: `pc:${transaccionId}:0` }])
  return rows
}


// --- Correccion de categoria desde el chat (solo mensajes viejos) ---
//
// Desde el 2026-11-02 la categoria sigue a la linea (ver assignLine) y el
// flujo normal ya no dibuja botones de categoria. Estos se siguen atendiendo
// para los mensajes que todavia los tienen:
//   kn:<tx>         menu de categorias del mismo tipo
//   kc:<tx>:<cat>   cambia la categoria, feedback `corregida`
//   kb:<tx>         volver a las lineas
//   ka:<tx>         "Si" de la pregunta de la Fase A
function categoriasCorreccionButtons(transaccionId, categorias, actualId) {
  const opciones = categorias.filter(c => c.id !== actualId)
  const rows = []
  for (let i = 0; i < opciones.length; i += 2) {
    rows.push(opciones.slice(i, i + 2).map(c => ({ text: c.nombre, callback_data: `kc:${transaccionId}:${c.id}` })))
  }
  rows.push([{ text: '◀ Volver', callback_data: `kb:${transaccionId}` }])
  return rows
}

// Boton que lleva al dashboard a cubrir el excedido. Es un boton `url`, no un
// callback: no ejecuta nada en el bot.
function dashboardButton(texto = 'Abrir presupuesto en el dashboard') {
  return [[{ text: texto, url: `${DASHBOARD_URL}/presupuesto` }]]
}

// Un gasto que rebasa su linea se avisa en el momento, no en el cierre de
// quincena. formatBudgetStatus ya redacta el "Excedido: $X"; aqui solo se decide
// si ademas hay que ofrecer el camino para resolverlo.
function budgetStatusBlock(status) {
  const texto = formatBudgetStatus(status)
  if (!texto) return { texto: null, buttons: null }
  if (!status?.excedido) return { texto, buttons: null }

  return {
    texto: `${texto}\n\n⚠️ Este gasto rebasó la línea. Puedes cubrirlo con un traspaso desde otra línea.`,
    buttons: dashboardButton('Cubrir el excedido en el dashboard'),
  }
}

function telegramUserMap() {
  try {
    return JSON.parse(process.env.TELEGRAM_USER_MAP || '{}')
  } catch {
    console.error('TELEGRAM_USER_MAP is not valid JSON')
    return {}
  }
}

async function resolveMiloUser(message) {
  const mappedName = telegramUserMap()[message.telegramUserId]
  if (mappedName) {
    const mapped = await db.findUserByName(mappedName)
    if (mapped) return mapped
  }

  const candidates = [message.senderName, message.senderName.split(' ')[0], message.username].filter(Boolean)
  for (const candidate of candidates) {
    const user = await db.findUserByName(candidate)
    if (user) return user
  }

  return null
}

// Sin parametro de presupuesto a proposito: una transaccion de Telegram nace
// SIEMPRE sin linea, y el enlace lo escribe despues el boton `pl:` (o sea
// linkTransactionToBudget). Tener aqui una via alterna para escribir
// `presupuestoId` era justo lo que permitia asignar sin preguntar.
async function saveTelegramTransaction(parsed, user, categoria, metodoPago, quincena) {
  const { tipo, direccion } = resolverTipoYDireccion(categoria.tipo, parsed.tipo, parsed.direccion ?? null)

  const creada = await prisma.transaccion.create({
    data: {
      fecha: parsed.fecha,
      quincenaId: quincena.id,
      quincenaConsumoId: quincena.id,
      userId: user?.id || null,
      descripcion: parsed.descripcion,
      categoriaId: categoria.id,
      clasificacion: parsed.clasificacion,
      tipo,
      direccion,
      monto: parsed.monto,
      metodoPagoId: metodoPago?.id || null,
      presupuestoId: null,
      estatus: parsed.estatus,
      notas: null,
      source: 'telegram',
    },
  })
  if (!Number.isInteger(creada?.id)) throw new Error('Telegram: falta ID del movimiento')
  const guardada = await prisma.transaccion.findUnique({ where: { id: creada.id } })
  if (!guardada || guardada.id !== creada.id || guardada.source !== 'telegram' ||
      Number(guardada.monto) !== Number(creada.monto) || guardada.quincenaId !== quincena.id ||
      guardada.userId !== creada.userId || guardada.descripcion !== creada.descripcion) {
    throw new Error('Telegram: no se pudo verificar el movimiento creado')
  }
  return guardada
}

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode']
  const token = req.query['hub.verify_token']
  const challenge = req.query['hub.challenge']

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('Webhook verified successfully')
    res.status(200).send(challenge)
  } else {
    console.log('Webhook verification failed')
    res.sendStatus(403)
  }
})

app.post('/webhook', async (req, res) => {
  res.sendStatus(200)

  try {
    const body = req.body

    if (body.object !== 'whatsapp_business_account') return

    const entry = body.entry?.[0]
    if (!entry) return

    const changes = entry.changes?.[0]
    if (!changes) return

    const messages = changes.value?.messages
    if (!messages || messages.length === 0) return

    for (const message of messages) {
      let text = null
      let mediaMeta = null
      // Se declara antes del try para que el catch de mas abajo sepa a quien
      // avisarle: sin esto, un fallo de la base se comia el error y el usuario
      // se quedaba sin ninguna señal.
      let senderPhone = null

      if (message.type === 'text') {
        text = message.text?.body?.trim()
      } else if (message.type === 'audio') {
        mediaMeta = { type: 'audio', id: message.audio?.id, mimeType: message.audio?.mime_type }
      } else if (message.type === 'image') {
        mediaMeta = { type: 'image', id: message.image?.id, mimeType: message.image?.mime_type }
      } else if (message.type === 'document') {
        mediaMeta = { type: 'document', id: message.document?.id, mimeType: message.document?.mime_type, filename: message.document?.filename }
      } else {
        continue
      }

      if (!text && !mediaMeta) continue

      if (processingMessages.has(message.id)) continue
      processingMessages.add(message.id)

      try {
        senderPhone = extractPhoneNumber(message.from)
        const senderName = changes.value.contacts?.[0]?.profile?.name || 'Rene'
        const user = await db.findUserByPhone(senderPhone) || await db.findUserByName(senderName)
        await ensureFreshQuincenas()

        // Fotos, audios y documentos: solo los entendia Gemini, que se retiro el
        // 2026-11-04 (DeepSeek, el unico modelo, solo entiende texto). Se dice
        // claro en vez de quedarse callado.
        if (mediaMeta) {
          console.log(`Media from ${senderName} (${senderPhone}): ${mediaMeta.type} ${mediaMeta.id} (no soportado: solo texto)`)
          await markAsRead(message.id)
          await db.saveMessage({
            waMessageId: message.id,
            fromNumber: senderPhone,
            fromName: senderName,
            userId: user?.id || null,
            body: `[${mediaMeta.type}] no soportado`,
            tipo: 'media',
            procesado: false,
            error: 'media no soportado: solo texto',
            fechaMensaje: new Date(),
          })
          await assuredSend(senderPhone, SOLO_TEXTO, 'media:solo_texto')
          await react(senderPhone, message.id, '❓')
          continue
        }

        console.log(`Message from ${senderName} (${senderPhone}): ${text}`)

        await markAsRead(message.id)

        const existsInDb = await db.messageExists(message.id)
        const existsInSheets = SHEETS_ENABLED ? await sheetsMessageExists(message.id) : false

        if (existsInDb || existsInSheets) {
          console.log(`Mensaje duplicado detectado: ${message.id}. Ignorando.`)
          await react(senderPhone, message.id, '✅')
          continue
        }

        // 1. Analytics con regex (rápido, sin costo de API)
        const intent = detectIntent(text)
        if (intent) {
          try {
            const answer = await handleQuestion(text, senderName)
            if (answer) {
              await assuredSend(senderPhone, answer, `analytics:${intent}`)
              await react(senderPhone, message.id, '✅')
              await db.saveMessage({
                waMessageId: message.id,
                fromNumber: senderPhone,
                fromName: senderName,
                userId: user?.id || null,
                body: text,
                tipo: 'analytics',
                procesado: true,
                fechaMensaje: new Date(),
              })
              console.log('Analytics answer sent for intent:', intent)
              continue
            }
          } catch (error) {
            console.error('Analytics error:', error)
          }
        }

        // 2. DeepSeek clasifica el mensaje (expense / question / chat / task).
        // Excepto el atajo "<monto>, <codigo>" (ej. "930, 3B"): siempre es un
        // registro de gasto y va directo al parser determinista. Las preguntas
        // y la platica las contesta el mismo agente de Telegram
        // (src/financeAgent.js), con herramientas de solo lectura.
        let aiData = null
        if (!isShorthandExpense(text) && aiRouter.isEnabled()) {
          try {
            aiData = await aiRouter.classify(text, null)

            if (aiData?.type === 'question' || aiData?.type === 'chat') {
              let respuesta = null
              try {
                respuesta = (await financeAgent.answer(text, { senderName, chatId: `wa:${senderPhone}` }))?.reply || null
              } catch (error) {
                console.error('WhatsApp finance agent error:', error)
              }
              await assuredSend(senderPhone, respuesta || NO_PUDE_CONTESTAR, respuesta ? 'agente:question' : 'agente:fallo')
              await react(senderPhone, message.id, respuesta ? '✅' : '❓')
              await db.saveMessage({
                waMessageId: message.id,
                fromNumber: senderPhone,
                fromName: senderName,
                userId: user?.id || null,
                body: text,
                tipo: aiData.type === 'chat' ? 'chat' : 'analytics',
                procesado: Boolean(respuesta),
                fechaMensaje: new Date(),
              })
              continue
            }

            if (aiData?.type === 'task' && todoist.isEnabled()) {
              const task = await todoist.createTask({
                content: aiData.content || text,
                due_string: aiData.due_string || null,
                priority: aiData.priority || 1,
              })
              if (task) {
                const dueText = task.due?.string ? ` para el ${task.due.string}` : ''
                await assuredSend(senderPhone, `✅ Tarea agregada en Todoist: "${task.content}"${dueText}`, 'todoist:task_created')
                await react(senderPhone, message.id, '✅')
                await db.saveMessage({
                  waMessageId: message.id,
                  fromNumber: senderPhone,
                  fromName: senderName,
                  userId: user?.id || null,
                  body: text,
                  tipo: 'chat',
                  procesado: true,
                  fechaMensaje: new Date(),
                })
                console.log('Todoist task created for message:', text)
                continue
              }
            }
          } catch (error) {
            console.error('AI classify error:', error)
          }
        }

        // Si se clasificó como tarea pero Todoist falló, no procesar como gasto
        if (aiData?.type === 'task') {
          await react(senderPhone, message.id, '❌')
          await assuredSend(senderPhone, '❌ No pude crear la tarea en Todoist. Intenta de nuevo.', 'todoist:error')
          continue
        }

        // Si la IA no lo clasificó como gasto y tampoco hay número en el texto,
        // es un mensaje que no entendemos — responder y no procesar como gasto
        const hasNumber = /\d/.test(text)
        if (!hasNumber && aiData?.type !== 'expense') {
          await react(senderPhone, message.id, '❓')
          await assuredSend(senderPhone, '🤖 No entendí ese mensaje. Puedes registrar un gasto (ej: "gasté 150 en uber") o hacerme una pregunta sobre tus finanzas.', 'fallback:no_recognize')
          await db.saveMessage({
            waMessageId: message.id,
            fromNumber: senderPhone,
            fromName: senderName,
            userId: user?.id || null,
            body: text,
            tipo: 'error',
            procesado: false,
            error: 'mensaje no reconocido',
            fechaMensaje: new Date(),
          })
          continue
        }

        try {
          await react(senderPhone, message.id, '⏳')

          // aiData mejora el parseo si la IA detectó un registro
          const parsed = parseMessage(text, senderName || 'Rene', senderPhone, message.id, aiData?.type === 'expense' ? aiData : null)

          const categoria = await db.findCategoria(parsed.categoria)
          const metodoPago = await db.findMetodoPago(parsed.formaPago)
          const quincena = await db.findQuincenaByCodigo(parsed.quincena)

          if (!categoria || !quincena) {
            console.error(`No se encontro categoria (${parsed.categoria}) o quincena (${parsed.quincena})`)
            await react(senderPhone, message.id, '❌')
            await assuredSend(senderPhone, '❌ Error: categoria o quincena no encontrada.', 'error:categoria_quincena')
            await db.saveMessage({
              waMessageId: message.id,
              fromNumber: senderPhone,
              fromName: senderName,
              userId: user?.id || null,
              body: text,
              tipo: 'error',
              procesado: false,
              error: `Categoria: ${parsed.categoria}, Quincena: ${parsed.quincena}`,
              fechaMensaje: new Date(),
            })
            continue
          }

          const tx = await db.saveTransaccion({
            fecha: parsed.fecha,
            quincenaId: quincena.id,
            userId: user?.id || null,
            descripcion: parsed.descripcion,
            categoriaId: categoria.id,
            clasificacion: parsed.clasificacion,
            tipo: parsed.tipo,
            direccion: parsed.direccion,
            monto: parsed.monto,
            metodoPagoId: metodoPago?.id || null,
            estatus: parsed.estatus,
            notas: null,
            source: 'whatsapp',
          })

          await db.saveMessage({
            waMessageId: message.id,
            fromNumber: senderPhone,
            fromName: senderName,
            userId: user?.id || null,
            body: text,
            tipo: parsed.tipo.toLowerCase(),
            procesado: true,
            transaccionId: tx.id,
            fechaMensaje: new Date(),
          })

          if (SHEETS_ENABLED) {
            try {
              const row = [
                parsed.timestamp.toLocaleString('es-MX'),
                parsed.usuario,
                parsed.monto,
                parsed.descripcion,
                parsed.categoria,
                parsed.formaPago,
                parsed.tipo,
                parsed.clasificacion,
                parsed.quincena,
                parsed.estatus,
                parsed.fecha.toISOString().slice(0, 10),
                parsed.phone || '',
                parsed.messageId || '',
              ]
              await appendRow(row)
            } catch (sheetsError) {
              console.error('Sheets backup error:', sheetsError)
            }
          }

          const confirmation = formatConfirmation(parsed)
          await assuredSend(senderPhone, confirmation, 'tx:success')
          await react(senderPhone, message.id, '✅')
          console.log('Transaccion guardada en DB:', tx.id)
        } catch (error) {
          console.error('Error processing message:', error)
          await react(senderPhone, message.id, '❌')
          await assuredSend(senderPhone, '❌ Error al procesar tu mensaje. Intenta de nuevo.', 'error:tx_process')
          await db.saveMessage({
            waMessageId: message.id,
            fromNumber: senderPhone,
            fromName: senderName,
            userId: null,
            body: text,
            tipo: 'error',
            procesado: false,
            error: error.message,
            fechaMensaje: new Date(),
          })
        }
      } catch (error) {
        // Esto solo atrapa lo que revienta ANTES del bloque de procesamiento
        // (que tiene su propio catch, mas abajo, con el mensaje "Error al
        // procesar tu mensaje"). Lo que llega aqui es, sobre todo, la primera
        // consulta a la base: db.findUserByPhone().
        //
        // Antes este error subia hasta el catch externo, que solo logueaba, y
        // el usuario se quedaba con el mensaje en "no leido", sin reaccion y
        // sin confirmacion: silencio total. Con la base caida, el bot no
        // guardaba nada y nadie se enteraba. Ahora al menos se avisa.
        console.error('WEBHOOK_MESSAGE_FAILED:', error.message)
        if (senderPhone) {
          try {
            await react(senderPhone, message.id, '❌')
            await assuredSend(
              senderPhone,
              'No pude registrar tu gasto porque el sistema no responde a la base de datos. Tu mensaje NO quedo guardado. No lo reintentes todavia para no duplicarlo: avisame y lo registro yo.',
              'webhook:db_error',
            )
          } catch (notifyError) {
            console.error('WEBHOOK_NOTIFY_FAILED:', notifyError.message)
          }
        }
      } finally {
        processingMessages.delete(message.id)
      }
    }
  } catch (error) {
    console.error('Webhook error:', error)
  }
})

// Pagos escritos en un grupo de WhatsApp. Los manda lector-whatsapp/, no Meta.
// Sin GRUPO_WHATSAPP_TOKEN la ruta contesta 403 a todo.
app.post('/grupo/mensaje', grupoWhatsapp.crear({
  prisma,
  db,
  quincenas: require('./quincenas'),
  aiRouter,
  financeAgent,
  clasificador,
  cuentas,
  lineasPara,
  assignLine,
  assignAccount,
  tiposConLinea: TIPOS_CON_LINEA,
}).ruta)

// "el gasto de suerox mandalo a diversion": encuentra el movimiento real y
// PROPONE el cambio con un boton. Nunca escribe: la escritura vive en el
// callback, detras de un toque humano.
//
// Devuelve true si atendio el mensaje, false si no era una reasignacion y el
// flujo normal debe seguir.
async function handleReassign(message, { referencia, destino }) {
  const quincena = await db.findQuincenaByCodigo(getCurrentQuincena())
  if (!quincena) return false

  const candidatos = await findTransactionsByReference({ referencia, quincenaId: quincena.id })
  console.log(`TELEGRAM_REASSIGN: ref=${JSON.stringify(referencia)} destino=${JSON.stringify(destino)} encontrados=${candidatos.length}`)

  if (candidatos.length === 0) {
    await telegram.sendTelegramMessage(
      message.chatId,
      `No encontré ningún gasto de esta quincena que diga “${telegram.escapeMarkdown(referencia)}”.`,
      message.messageId,
    )
    return true
  }

  // Con varios candidatos no se adivina: primero se elige cual.
  if (candidatos.length > 1) {
    const buttons = candidatos.map(tx => [{
      text: `$${Number(tx.monto).toFixed(2)} — ${tx.descripcion}`,
      callback_data: `ps:${tx.id}`,
    }])
    await telegram.sendTelegramMessage(
      message.chatId,
      `Encontré ${candidatos.length} gastos que dicen “${telegram.escapeMarkdown(referencia)}”. ¿Cuál quieres mover?`,
      message.messageId,
      { buttons },
    )
    return true
  }

  const tx = candidatos[0]
  const lookup = { quincenaId: quincena.id, categoriaId: tx.categoriaId, descripcion: destino, tipo: tx.tipo }
  // Por NOMBRE y en toda la quincena: aqui el usuario escribio el destino, no
  // lo estamos adivinando, y el resultado se confirma con un boton antes de
  // escribir nada. Ver resolveBudgetLineByName en src/budgetTracker.js.
  const linea = await resolveBudgetLineByName({ quincenaId: quincena.id, destino, tipo: tx.tipo })

  const resumen = `💡 *$${Number(tx.monto).toFixed(2)} — ${telegram.escapeMarkdown(tx.descripcion)}*`

  if (linea) {
    // El boton usa el MISMO callback_data del flujo de botones: la validacion y
    // la escritura son exactamente las mismas, ya probadas.
    await telegram.sendTelegramMessage(
      message.chatId,
      `${resumen}\n\n¿Lo mando a *${telegram.escapeMarkdown(linea.descripcion)}*?`,
      message.messageId,
      { buttons: [[{ text: `Sí, mandarlo a ${linea.descripcion}`, callback_data: `pl:${tx.id}:${linea.id}` }]] },
    )
    return true
  }

  // No se pudo resolver el destino con seguridad: se cae en los mismos botones
  // de linea del flujo normal en vez de adivinar.
  const candidatasLinea = await getBudgetCandidates(lookup)
  if (candidatasLinea.length === 0) {
    await telegram.sendTelegramMessage(
      message.chatId,
      `${resumen}\n\nNo encontré ninguna línea de esta quincena que se parezca a “${telegram.escapeMarkdown(destino)}”.`,
      message.messageId,
    )
    return true
  }

  await telegram.sendTelegramMessage(
    message.chatId,
    `${resumen}\n\nNo identifiqué “${telegram.escapeMarkdown(destino)}” con seguridad. ¿A cuál línea lo mando?`,
    message.messageId,
    { buttons: budgetButtons(tx.id, candidatasLinea) },
  )
  return true
}

// Lo que necesitan los botones que solo NAVEGAN (paginar, agrupar por
// categoria, elegir movimiento): la transaccion y sus candidatas.
//
// Se recalcula en cada toque en vez de guardarse: el bot no tiene estado
// conversacional y no queremos inventarselo. El costo es una consulta por
// toque; el beneficio es que no hay nada que expirar ni que sincronizar.
async function budgetPickerContext(txId) {
  const tx = await prisma.transaccion.findUnique({ where: { id: Number(txId) } })
  if (!tx) return null
  // La ⭐ y el orden se deciden en src/sugerenciaLinea.js, compartido con la
  // sesion de entrenamiento.
  return { tx, ...(await lineasPara(tx)) }
}

// Redibuja el mensaje con las lineas de presupuesto del movimiento, debajo de
// `encabezado`, con el boton "✏️ Categoría". Es lo que se ve despues de
// corregir la categoria: el siguiente paso natural es elegir la linea.
async function mostrarLineas(callback, txId, encabezado) {
  const contexto = await budgetPickerContext(txId)
  if (!contexto) {
    await telegram.editMessageText(callback.chatId, callback.messageId, describeRechazo('TX_NO_EXISTE'))
    return
  }
  const { tx, candidatas, sugeridaId, sugeridaConfianza } = contexto

  let texto = encabezado
  let buttons = []
  if (!TIPOS_CON_LINEA.has(tx.tipo) || tx.presupuestoId != null) {
    // Ya tiene linea (o no lleva): no hay nada mas que elegir.
  } else if (candidatas.length > 0) {
    texto += `\n\n${budgetPrompt(candidatas, sugeridaId, sugeridaConfianza)}`
    buttons = budgetButtons(tx.id, candidatas, { sugeridaId })
  } else {
    texto += '\n\n⚠️ No hay líneas de presupuesto de este tipo en la quincena.'
    buttons = [[{ text: '➕ Crear línea nueva', callback_data: `pd:${tx.id}:0` }]]
  }

  await telegram.editMessageText(callback.chatId, callback.messageId, texto, { buttons: buttons.length ? buttons : null })
}

// Los botones de la pregunta "¿Es correcta la categoria?". Igual que los de
// presupuesto, callback_data no es confiable: correctTransactionCategory
// revalida todo contra la base.
async function handleCategoriaCallback(callback, accion, txId, arg) {
  const tx = await prisma.transaccion.findUnique({ where: { id: Number(txId) }, include: { categoria: true } })
  if (!tx) {
    await telegram.editMessageText(callback.chatId, callback.messageId, describeRechazo('TX_NO_EXISTE'))
    return
  }
  const resumen = `💡 *$${Number(tx.monto).toFixed(2)} — ${telegram.escapeMarkdown(tx.descripcion)}*`
  const nombreActual = telegram.escapeMarkdown(tx.categoria?.nombre || '')

  if (accion === 'ka') {
    await clasificador.resolver({ transaccionId: tx.id, categoriaFinalId: tx.categoriaId })
    await mostrarLineas(callback, tx.id, `${resumen}\n\n👍 Categoría confirmada: *${nombreActual}*.`)
    return
  }

  if (accion === 'kb') {
    await mostrarLineas(callback, tx.id, resumen)
    return
  }

  if (accion === 'kn') {
    if (tx.presupuestoId != null) {
      await telegram.editMessageText(callback.chatId, callback.messageId, `⚠️ ${describeRechazo('YA_ENLAZADA')}`)
      return
    }
    const categorias = await prisma.categoria.findMany({
      where: { activo: true, tipo: tx.tipo },
      orderBy: { nombre: 'asc' },
    })
    await telegram.editMessageText(
      callback.chatId,
      callback.messageId,
      `${resumen}\n\nAhora está en *${nombreActual}*. ¿Cuál es la correcta?`,
      { buttons: categoriasCorreccionButtons(tx.id, categorias, tx.categoriaId) },
    )
    return
  }

  // 'kc'
  const result = await correctTransactionCategory({ transaccionId: tx.id, categoriaId: arg })
  if (!result.ok) {
    await telegram.editMessageText(callback.chatId, callback.messageId, `⚠️ ${describeRechazo(result.reason)}`)
    return
  }
  await clasificador.resolver({ transaccionId: tx.id, categoriaFinalId: result.categoriaNueva.id })
  const nueva = telegram.escapeMarkdown(result.categoriaNueva.nombre)
  await mostrarLineas(callback, tx.id, `${resumen}\n\n✏️ Lo cambié a *${nueva}*. Gracias, ya lo aprendí.`)
  console.log(`TELEGRAM_CATEGORIA_CORREGIDA: tx=${tx.id}; de=${result.categoriaAnterior?.nombre}; a=${result.categoriaNueva.nombre}`)
}

// Resuelve el toque de un boton de presupuesto.
//
// `callback.data` es entrada NO CONFIABLE: viajo por el cliente del usuario y un
// cliente modificado puede mandar cualquier par de ids. Por eso aqui solo se
// parsea la forma, y quien valida contra la base es budgetActions.
// ax:<id> confirma y ac:<id> cancela una propuesta del agente. Todas las
// validaciones (mismo chat, pendiente, vigente, un solo toque) viven en
// miloAcciones; aqui solo se edita el mensaje.
async function handleAccionCallback(callback, accion, accionId) {
  const resumen = await miloAcciones.resumenDe(accionId).catch(() => null)
  const encabezado = resumen ? `${resumen}

` : ''

  // En un grupo solo quien pidio el cambio (o un administrador, MILO_ADMINS)
  // puede confirmarlo o cancelarlo. Se revisa ANTES de tocar el mensaje: si no
  // le toca, los botones se quedan para quien si.
  const user = await resolveMiloUser(callback).catch(() => null)
  const quien = { telegramUserId: callback.telegramUserId, esAdmin: miloAcciones.esAdministrador(user?.nombre) }
  const motivo = await miloAcciones.motivoParaNoConfirmar(accionId, callback.chatId, quien).catch(() => null)
  if (motivo) {
    await telegram.sendTelegramMessage(callback.chatId, motivo, callback.messageId, { plain: true })
    return
  }

  if (accion === miloAcciones.PREFIJO_CANCELAR) {
    const r = await miloAcciones.cancelar({ accionId, chatId: callback.chatId, quien })
    await telegram.editMessageText(callback.chatId, callback.messageId, `${encabezado}${r.texto}`, { plain: true })
    return
  }

  await aplicarAccion(callback, accionId, { user, quien, encabezado })
}

// Confirma una accion suelta y deja el resultado en su mensaje. `trasDespertar`
// = es el reintento automatico despues de esperar al dashboard.
async function aplicarAccion(callback, accionId, { user, quien, encabezado, trasDespertar = false }) {
  // Que se vea que algo esta pasando y que el boton ya no se puede volver a tocar.
  await telegram.editMessageText(callback.chatId, callback.messageId, `${encabezado}⏳ Aplicando…`, { plain: true })
  const r = await miloAcciones.confirmar({
    accionId,
    chatId: callback.chatId,
    userId: user?.id ?? null,
    actor: user?.nombre || callback.senderName || 'telegram',
    canal: 'telegram',
    quien,
  })
  const botones = miloAcciones.botonesDeAccion(accionId)

  if (r.dormido) {
    await avisarDashboardDormido(callback, {
      clave: `accion:${accionId}`,
      texto: `${encabezado}${r.texto}`,
      botones,
      trasDespertar,
      reintentar: () => aplicarAccion(callback, accionId, { user, quien, encabezado, trasDespertar: true }),
    })
    return
  }

  // El resultado queda en la memoria de la platica: "¿ya quedo?" o "ahora
  // cambia el monto" se entienden sin volver a buscar.
  memoriaMilo.guardarTurno(callback.chatId, `(tocó ${r.ok ? 'Confirmar' : 'Confirmar, sin éxito'} en la propuesta #${accionId})`, r.texto, Date.now(), { autor: callback.telegramUserId })
  await telegram.editMessageText(
    callback.chatId,
    callback.messageId,
    `${encabezado}${r.texto}`,
    // Si fallo (rechazo del dashboard), el mismo boton sirve para reintentar.
    { plain: true, ...(r.reintentable ? { buttons: botones } : {}) },
  )
  // Un gasto registrado o editado por el agente que quedo sin cuenta: se pregunta.
  if (r.ok && ['transaccion.registrar', 'transaccion.editar'].includes(r.tipo) && r.resultado?.transaccionId) {
    await preguntarCuentaSiFalta(callback.chatId, r.resultado.transaccionId)
  }
}

// ---- El dashboard dormido ---------------------------------------------------------
//
// El dashboard (plan free de Render) se duerme a los 15 minutos, y dormido le
// contesta 429 al bot SIN despertar; un navegador si lo despierta (la
// evidencia esta en src/dashboardApi.js). El 2026-11-30 eso hizo fallar
// "Iniciar Q40" con un "HTTP 429" que no decia nada.
//
// Lo que se hace: el mensaje dice que esta dormido y trae un boton `url` que
// lo abre en el navegador del usuario. Mientras, el bot sondea hasta 3 minutos
// y, en cuanto despierta, aplica solo lo que el usuario YA confirmo. No aplica
// nada que no se haya confirmado, y el UPDATE condicional de la accion (o del
// plan) sigue garantizando una sola ejecucion aunque ademas toquen Confirmar.
const esperandoDashboard = new Set()
const pausa = ms => new Promise(resolve => setTimeout(resolve, ms))

function botonesConDespertar(botones) {
  const url = dashboardApi.urlParaDespertar()
  return url ? [[{ text: '☀️ Despertar el dashboard', url }], ...botones] : botones
}

async function avisarDashboardDormido(callback, { clave, texto, botones, trasDespertar, reintentar }) {
  const conBoton = { plain: true, buttons: botonesConDespertar(botones) }
  if (trasDespertar) {
    // Ya se espero una vez y se volvio a dormir: no se entra en un ciclo.
    await telegram.editMessageText(callback.chatId, callback.messageId, `${texto}\n\nSe volvió a dormir. Ábrelo con el botón y toca Confirmar.`, conBoton)
    return
  }
  await telegram.editMessageText(callback.chatId, callback.messageId, texto, conBoton)
  // Un segundo toque mientras se espera no lanza otra espera.
  if (esperandoDashboard.has(clave)) return
  esperandoDashboard.add(clave)
  const limite = Date.now() + (Number(process.env.MILO_DESPERTAR_MS) || 180000)
  const cada = Number(process.env.MILO_DESPERTAR_CADA_MS) || 5000
  // No se espera aqui: el webhook ya contesto y el usuario puede seguir escribiendo.
  ;(async () => {
    try {
      while (Date.now() < limite) {
        await pausa(cada)
        if (await dashboardApi.estaDespierto()) {
          console.log(`MILO_DASHBOARD_DESPERTO: ${clave}; se aplica lo confirmado`)
          esperandoDashboard.delete(clave)
          await reintentar()
          return
        }
      }
      console.error(`MILO_DASHBOARD_SIGUE_DORMIDO: ${clave}; se dejo de esperar`)
      await telegram.editMessageText(callback.chatId, callback.messageId, `${texto}\n\nSigue dormido y dejé de esperar. Ábrelo con el botón y toca Confirmar.`, conBoton)
    } catch (error) {
      console.error(`MILO_DESPERTAR_ERROR: ${clave}: ${error.message}`)
    } finally {
      esperandoDashboard.delete(clave)
    }
  })()
}

// px:<id> confirma TODO el plan, pr:<id> lo separa para revisar cambio por
// cambio y pz:<id> lo cancela (src/miloPlanes.js). Como en las acciones
// sueltas, aqui solo se edita el mensaje: mismo chat, vigente, un toque y quien
// puede confirmar se validan contra la base.
async function handlePlanCallback(callback, accion, planId) {
  const plan = await miloPlanes.detalle(planId, callback.chatId).catch(() => null)
  const encabezado = plan ? `${plan.texto}\n\n` : ''

  const user = await resolveMiloUser(callback).catch(() => null)
  const quien = { telegramUserId: callback.telegramUserId, esAdmin: miloAcciones.esAdministrador(user?.nombre) }
  const motivo = await miloPlanes.motivoParaNoConfirmar(planId, callback.chatId, quien).catch(() => null)
  if (motivo) {
    await telegram.sendTelegramMessage(callback.chatId, motivo, callback.messageId, { plain: true })
    return
  }

  if (accion === miloPlanes.PREFIJO_CANCELAR_PLAN) {
    const r = await miloPlanes.cancelar({ planId, chatId: callback.chatId, quien })
    if (r.ok) memoriaMilo.guardarTurno(callback.chatId, `(tocó Cancelar en el plan #${planId})`, r.texto, Date.now(), { autor: callback.telegramUserId })
    await telegram.editMessageText(callback.chatId, callback.messageId, `${encabezado}${r.texto}`, { plain: true })
    return
  }

  if (accion === miloPlanes.PREFIJO_REVISAR_PLAN) {
    const r = await miloPlanes.desglosar({ planId, chatId: callback.chatId, quien })
    await telegram.editMessageText(callback.chatId, callback.messageId, r.ok ? r.texto : `${encabezado}${r.texto}`, { plain: true })
    for (const a of r.acciones || []) {
      await telegram.sendTelegramMessage(callback.chatId, a.resumen, null, { plain: true, buttons: miloAcciones.botonesDeAccion(a.id) })
    }
    return
  }

  await aplicarPlan(callback, planId, { user, quien, plan, encabezado })
}

// Confirma un plan completo y deja el resultado en su mensaje. Son varias
// llamadas al dashboard: el mensaje va diciendo por cual va.
async function aplicarPlan(callback, planId, { user, quien, plan, encabezado, trasDespertar = false }) {
  const titulo = plan ? `Plan: ${plan.meta}` : 'Plan'
  await telegram.editMessageText(callback.chatId, callback.messageId, `${titulo}\n\n⏳ Aplicando…`, { plain: true })
  let ultimoAviso = 0
  const r = await miloPlanes.confirmar({
    planId,
    chatId: callback.chatId,
    userId: user?.id ?? null,
    actor: user?.nombre || callback.senderName || 'telegram',
    canal: 'telegram',
    quien,
    onAvance: async (hechas, total) => {
      // Telegram limita las ediciones seguidas del mismo mensaje.
      if (Date.now() - ultimoAviso < 2500 || hechas === total) return
      ultimoAviso = Date.now()
      await telegram.editMessageText(callback.chatId, callback.messageId, `${titulo}\n\n⏳ Aplicando ${hechas} de ${total}…`, { plain: true })
    },
  })

  if (r.dormido) {
    await avisarDashboardDormido(callback, {
      clave: `plan:${planId}`,
      // Si no se aplico nada, el plan sigue a la vista; a medias, lo que ya quedo.
      texto: r.parcial ? r.texto : `${encabezado}${r.texto}`,
      botones: miloPlanes.botonesDePlan(planId),
      trasDespertar,
      reintentar: () => aplicarPlan(callback, planId, { user, quien, plan, encabezado, trasDespertar: true }),
    })
    return
  }

  memoriaMilo.guardarTurno(callback.chatId, `(tocó Confirmar todo en el plan #${planId})`, r.texto, Date.now(), { autor: callback.telegramUserId })
  await telegram.editMessageText(
    callback.chatId,
    callback.messageId,
    // Aplicado: el resultado ya enumera cada cambio. Si no se pudo, se deja el
    // plan a la vista con lo que paso.
    r.ok || r.parcial ? r.texto : `${encabezado}${r.texto}`,
    // Parcial o fallido: el mismo boton reintenta desde el paso que fallo.
    { plain: true, ...(r.reintentable ? { buttons: miloPlanes.botonesDePlan(planId) } : {}) },
  )

  if (miloPlanes.puedeContinuar(r)) await continuarDespuesDelPlan(callback, r, user)
}

// Lo que hace que un plan no sea el final de la platica: ya aplicado, el
// agente VERIFICA leyendo de nuevo, reporta y, si dejo una etapa anotada
// (crear las lineas de un periodo que acaba de existir), la propone. Sin esto
// Milo proponia y se desentendia del resultado.
async function continuarDespuesDelPlan(callback, r, user) {
  const inicio = Date.now()
  const dejarDeEscribir = empezarEscribiendo(callback.chatId)
  const avance = crearAvance(callback.chatId)
  const evento = miloPlanes.eventoDeContinuacion(r)
  try {
    const senderName = user?.nombre || callback.senderName
    const resultado = await financeAgent.answer(evento, {
      senderName,
      chatId: callback.chatId,
      autor: callback.telegramUserId,
      canal: 'telegram',
      // Sin registrarGasto: aqui no hay un mensaje del usuario que registrar.
      acciones: { chatId: callback.chatId, userId: user?.id ?? null, solicitante: senderName, autor: callback.telegramUserId },
      continuacionDe: r.plan,
      onProgreso: texto => avance.avisar(texto),
    })
    if (resultado?.reply) await enviarRespuestaDelAgente(callback.chatId, resultado, { avance })
    else await avance.terminar('Quedó aplicado. No pude verificarlo ahora; pregúntame "¿cómo quedó?" en un momento.')
    logTelegramQA({
      chatId: callback.chatId, ruta: resultado?.reply ? 'agente-continuacion' : 'agente-continuacion-fallo', inicio,
      pregunta: `(plan #${r.plan.id} aplicado)`, respuesta: resultado?.reply,
      herramientas: (resultado?.trace || []).map(t => t.tool), proveedor: resultado?.provider,
    })
  } catch (error) {
    // El plan YA se aplico: que falle la verificacion no debe verse como error del plan.
    console.error(`MILO_PLAN_CONTINUACION_ERROR: plan=${r.plan.id}: ${error.message}`)
  } finally {
    dejarDeEscribir()
  }
}

async function handleBudgetCallback(callback) {
  // Acusar recibo primero: Telegram deja el boton en "cargando" ~10s si no se
  // contesta, aunque la accion ya haya corrido.
  await telegram.answerCallbackQuery(callback.callbackId)

  // Split posicional: cada rama lee las posiciones que le tocan. El tercer
  // campo significa cosas distintas segun el prefijo (linea, pagina o
  // categoria), de ahi el nombre generico.
  const [accion, txId, arg] = callback.data.split(':')
  console.log(`TELEGRAM_CALLBACK: accion=${accion} tx=${txId} arg=${arg ?? '-'} chat=${callback.chatId}`)

  try {
    if (entrenamiento.ACCIONES.has(accion)) {
      await entrenamiento.handleCallback(callback)
      return
    }
    if (entrenamientoPalabras.ACCIONES.has(accion)) {
      await entrenamientoPalabras.handleCallback(callback)
      return
    }

    // Confirmar todo / revisar / cancelar un plan del agente (src/miloPlanes.js).
    if (miloPlanes.PLANES_CALLBACK.has(accion)) {
      await handlePlanCallback(callback, accion, txId)
      return
    }

    // Confirmar / cancelar una propuesta del agente (src/miloAcciones.js).
    if (miloAcciones.ACCIONES_CALLBACK.has(accion)) {
      await handleAccionCallback(callback, accion, txId)
      return
    }

    if (accion === 'ka' || accion === 'kn' || accion === 'kc' || accion === 'kb') {
      await handleCategoriaCallback(callback, accion, txId, arg)
      return
    }

    if (cuentaGasto.ACCIONES.has(accion)) {
      await handleCuentaCallback(callback, accion, txId, arg)
      return
    }

    if (accion === 'pn') {
      const result = await unlinkTransaction({ transaccionId: txId })
      if (!result.ok) {
        await telegram.editMessageText(callback.chatId, callback.messageId, describeRechazo(result.reason))
        return
      }
      await telegram.editMessageText(
        callback.chatId,
        callback.messageId,
        '✅ Gasto registrado, sin línea de presupuesto.\n\nPuedes asignarlo después desde el dashboard.',
        { buttons: dashboardButton('Abrir el dashboard') },
      )
      return
    }

    // 'ps' = elegir cual movimiento, 'pp' = paginar, 'pc' = categorias. Las
    // tres solo cambian que botones se ven; ninguna escribe nada.
    if (accion === 'ps' || accion === 'pp' || accion === 'pc') {
      const contexto = await budgetPickerContext(txId)
      if (!contexto) {
        await telegram.editMessageText(callback.chatId, callback.messageId, describeRechazo('TX_NO_EXISTE'))
        return
      }
      const { tx, candidatas, sugeridaId, sugeridaConfianza } = contexto
      const resumen = `💡 *$${Number(tx.monto).toFixed(2)} — ${telegram.escapeMarkdown(tx.descripcion)}*`

      if (candidatas.length === 0) {
        await telegram.editMessageText(callback.chatId, callback.messageId, `${resumen}\n\nNo hay líneas de presupuesto en esta quincena.`)
        return
      }

      if (accion === 'pc' && Number(arg) > 0) {
        const nombre = candidatas.find(c => c.categoriaId === Number(arg))?.categoriaNombre || 'esa categoría'
        await telegram.editMessageText(
          callback.chatId,
          callback.messageId,
          `${resumen}\n\nLíneas de *${telegram.escapeMarkdown(nombre)}*:`,
          { buttons: categoryLinesButtons(tx.id, candidatas, Number(arg)) },
        )
        return
      }

      if (accion === 'pc') {
        await telegram.editMessageText(
          callback.chatId,
          callback.messageId,
          `${resumen}\n\n¿De qué categoría es la línea?`,
          { buttons: categoryMenuButtons(tx.id, candidatas) },
        )
        return
      }

      await telegram.editMessageText(
        callback.chatId,
        callback.messageId,
        // Ya enlazado (lo mando el bot o se eligio antes): "Cambiar línea".
        tx.presupuestoId != null
          ? `${resumen}\n\nEstá en *${telegram.escapeMarkdown(candidatas.find(c => c.id === tx.presupuestoId)?.descripcion || 'una línea')}*. ¿A cuál la cambio?`
          : `${resumen}\n\n${budgetPrompt(candidatas, sugeridaId, sugeridaConfianza)}`,
        { buttons: budgetButtons(tx.id, candidatas, { pagina: accion === 'pp' ? arg : 0, sugeridaId }) },
      )
      return
    }

    // 'pd' = crear una linea a la medida del movimiento. arg 0 = elegir
    // categoria; arg real = crear y enlazar.
    if (accion === 'pd') {
      const tx = await prisma.transaccion.findUnique({ where: { id: Number(txId) } })
      if (!tx) {
        await telegram.editMessageText(callback.chatId, callback.messageId, describeRechazo('TX_NO_EXISTE'))
        return
      }
      const resumen = `💡 *$${Number(tx.monto).toFixed(2)} — ${telegram.escapeMarkdown(tx.descripcion)}*`

      if (Number(arg) === 0) {
        const categorias = await prisma.categoria.findMany({
          where: { activo: true, tipo: tx.tipo },
          orderBy: { nombre: 'asc' },
        })
        if (categorias.length === 0) {
          await telegram.editMessageText(callback.chatId, callback.messageId, `${resumen}\n\nNo hay categorías disponibles para este tipo de movimiento.`)
          return
        }
        await telegram.editMessageText(
          callback.chatId,
          callback.messageId,
          `${resumen}\n\nLa línea nueva quedará con este monto y este nombre. ¿En qué categoría la creo?`,
          { buttons: newLineCategoryButtons(tx.id, categorias) },
        )
        return
      }

      const creada = await createBudgetLineForTransaction({
        transaccionId: txId,
        categoriaId: arg,
        actor: callback.senderName || 'telegram',
      })
      if (!creada.ok) {
        await telegram.editMessageText(callback.chatId, callback.messageId, `⚠️ ${describeRechazo(creada.reason)}`)
        return
      }
      clasificador.aprenderLinea(tx.descripcion, creada.linea.descripcion)
      await clasificador.resolver({ transaccionId: tx.id, categoriaFinalId: creada.linea.categoriaId })
      const bloqueNueva = budgetStatusBlock(creada.status)
      let encabezadoNueva = `✅ Creé la línea *${telegram.escapeMarkdown(creada.linea.descripcion)}* en ${telegram.escapeMarkdown(creada.linea.categoria?.nombre || '')} y le asigné el movimiento.`
      if (creada.categoriaMovida) {
        encabezadoNueva += `\n_Categoría: ${telegram.escapeMarkdown(creada.categoriaMovida.de?.nombre || '')} → ${telegram.escapeMarkdown(creada.categoriaMovida.a?.nombre || '')}_`
      }
      await telegram.editMessageText(
        callback.chatId,
        callback.messageId,
        bloqueNueva.texto ? `${encabezadoNueva}\n\n${bloqueNueva.texto}` : encabezadoNueva,
        { buttons: bloqueNueva.buttons || dashboardButton('Ajustar el monto en el dashboard') },
      )
      console.log(`TELEGRAM_LINEA_CREADA: tx=${txId}; linea=${creada.linea.id}; categoria=${arg}`)
      return
    }

    // 'pk' = confirmar que la categoria se mueve a la de la linea. Es la SEGUNDA
    // escritura del flujo, separada del enlace a proposito.
    if (accion === 'pk') {
      const result = await alignTransactionCategory({ transaccionId: txId, presupuestoId: arg })
      if (!result.ok) {
        await telegram.editMessageText(callback.chatId, callback.messageId, `⚠️ ${describeRechazo(result.reason)}`)
        return
      }
      // Mover la categoria a la de la linea = la propuesta estaba mal.
      if (result.categoriaNueva?.id != null) {
        await clasificador.resolver({ transaccionId: txId, categoriaFinalId: result.categoriaNueva.id })
      }
      const status = await getBudgetLineStatus(Number(arg))
      const bloque = budgetStatusBlock(status)
      const encabezado = `✅ Movido a *${telegram.escapeMarkdown(result.categoriaNueva?.nombre || 'la categoría de la línea')}*`
      await telegram.editMessageText(
        callback.chatId,
        callback.messageId,
        bloque.texto ? `${encabezado}\n\n${bloque.texto}` : encabezado,
        { buttons: bloque.buttons },
      )
      console.log(`TELEGRAM_CATEGORIA_ALINEADA: tx=${txId}; linea=${arg}; de=${result.categoriaAnterior?.nombre}; a=${result.categoriaNueva?.nombre}`)
      return
    }

    // 'pm' = mantener mi categoria. No escribe: solo cierra el mensaje dejando
    // por escrito que el cruce fue una decision, no un descuido.
    if (accion === 'pm') {
      const tx = await prisma.transaccion.findUnique({ where: { id: Number(txId) } })
      if (!tx) {
        await telegram.editMessageText(callback.chatId, callback.messageId, describeRechazo('TX_NO_EXISTE'))
        return
      }
      // "Dejarlo en su categoria" = la propuesta era correcta.
      await clasificador.resolver({ transaccionId: tx.id, categoriaFinalId: tx.categoriaId })
      const status = await getBudgetLineStatus(Number(arg))
      const bloque = budgetStatusBlock(status)
      const encabezado = `✅ Asignado a *${telegram.escapeMarkdown(status?.descripcion || 'la línea')}*, y lo dejé en su categoría.`
      await telegram.editMessageText(
        callback.chatId,
        callback.messageId,
        bloque.texto ? `${encabezado}\n\n${bloque.texto}` : encabezado,
        { buttons: bloque.buttons },
      )
      console.log(`TELEGRAM_CRUCE_MANTENIDO: tx=${txId}; linea=${arg}`)
      return
    }

    if (accion !== 'pl') return

    // La categoria sigue a la linea, sin preguntar (decision del 2026-11-02,
    // ver assignLine en src/budgetActions.js). Los botones viejos de la
    // pregunta de cruce (`pk`/`pm`) se siguen atendiendo arriba.
    const result = await assignLine({ transaccionId: txId, presupuestoId: arg })
    if (!result.ok) {
      // Se edita el mensaje (y con eso se quitan los botones) para que no quede
      // invitando a repetir algo que no va a funcionar.
      await telegram.editMessageText(callback.chatId, callback.messageId, `⚠️ ${describeRechazo(result.reason)}`)
      return
    }

    // El toque de linea es el ejemplo de los dos modelos: la linea, y la
    // categoria (la de la linea) para la propuesta que se hizo al registrar.
    if (!result.yaEstaba && result.tx?.descripcion && result.linea?.descripcion) {
      clasificador.aprenderLinea(result.tx.descripcion, result.linea.descripcion)
    }
    if (result.linea?.categoriaId != null) {
      await clasificador.resolver({ transaccionId: result.tx.id, categoriaFinalId: result.linea.categoriaId })
    }

    const bloque = budgetStatusBlock(result.status)
    let encabezado = result.yaEstaba
      ? `✅ Ya estaba asignado a *${telegram.escapeMarkdown(result.linea.descripcion)}*`
      : `✅ Asignado a *${telegram.escapeMarkdown(result.linea.descripcion)}*`
    if (result.categoriaMovida) {
      encabezado += `\n_Categoría: ${telegram.escapeMarkdown(result.categoriaMovida.de?.nombre || '')} → ${telegram.escapeMarkdown(result.categoriaMovida.a?.nombre || '')}_`
    }

    await telegram.editMessageText(
      callback.chatId,
      callback.messageId,
      bloque.texto ? `${encabezado}\n\n${bloque.texto}` : encabezado,
      { buttons: bloque.buttons },
    )
    // `cruzado` mide en produccion algo que no se puede saber de otro modo: con
    // que frecuencia la linea que la gente elige es de otra categoria que la
    // que el parser adivino. Si sale alto, el parser es el que esta mal.
    if (!result.yaEstaba) await preguntarCuentaSiFalta(callback.chatId, result.tx.id)
    console.log(`TELEGRAM_BUDGET_LINKED: tx=${txId}; linea=${arg}; cruzado=${result.cruzado}; categoria_movida=${Boolean(result.categoriaMovida)}; excedido=${result.status?.excedido || 0}`)
  } catch (error) {
    console.error('TELEGRAM_CALLBACK_ERROR:', error)
    try {
      await telegram.editMessageText(callback.chatId, callback.messageId, '❌ Ocurrió un error al asignar el gasto.')
    } catch {}
  }
}

// Registra un movimiento de Telegram y contesta con la confirmacion y los
// botones de linea. Solo la llaman las rutas de gasto (formato claro o
// clasificado como expense por la IA): una pregunta nunca llega aqui.
async function registrarGastoTelegram(message, user, senderName, expenseData) {
  const parsed = parseMessage(
    message.text,
    senderName,
    null,
    `tg:${message.chatId}:${message.messageId}`,
    expenseData,
  )

  if (!parsed.monto || parsed.monto <= 0) {
    await telegram.sendTelegramMessage(message.chatId, 'No encontré un monto válido. Escríbelo empezando con el monto, por ejemplo: “200 super”.', message.messageId)
    return null
  }

  let categoria = await db.findCategoria(parsed.categoria)
  // Solo el metodo que el texto DECLARA: en Telegram ya no se anota
  // "Efectivo" por omision (ver src/cuentaGasto.js).
  const metodoPago = parsed.formaPagoDeclarada ? await db.findMetodoPago(parsed.formaPagoDeclarada) : null
  const quincena = await db.findQuincenaByCodigo(parsed.quincena)

  // El clasificador solo opina entre categorias de GASTO, y solo si las reglas
  // ya dijeron que esto es un gasto: la categoria arrastra el tipo (ver
  // resolverTipoYDireccion), y el modelo no puede convertir un ingreso en
  // gasto. Si no esta seguro devuelve null y se queda lo de las reglas.
  let propuesta = null
  if (categoria?.tipo === 'Gasto') {
    propuesta = await clasificador.proponer(parsed.descripcion)
    if (propuesta && propuesta.categoriaId !== categoria.id) {
      const delModelo = await db.findCategoria(propuesta.nombre)
      if (delModelo?.tipo === 'Gasto') {
        console.log(`CLASIFICADOR_DIFIERE: reglas=${categoria.nombre}; modelo=${delModelo.nombre}; confianza=${propuesta.confianza.toFixed(2)}`)
        categoria = delModelo
        parsed.categoria = delModelo.nombre
        parsed.clasificacion = CLASIFICACION_POR_CATEGORIA[delModelo.nombre] || 'Variable'
      } else {
        propuesta = null
      }
    }
  }

  if (!categoria || !quincena) {
    await telegram.sendTelegramMessage(message.chatId, 'No pude identificar la categoría o el periodo presupuestal.', message.messageId)
    return null
  }

  // El movimiento se guarda sin linea; si hay sugerida, se le asigna justo
  // despues (ver "CON SUGERIDA, SE MANDA DIRECTO" mas abajo) y el mensaje
  // ofrece cambiarla. Sin sugerida, los botones de linea de siempre.
  const tx = await saveTelegramTransaction(parsed, user, categoria, metodoPago, quincena)

  // El gasto ya quedo guardado con la categoria propuesta. Si nunca se elige
  // linea, su feedback sigue `pendiente` y queda fuera del entrenamiento.
  // SIN PREGUNTA en el chat (decisiones del usuario del 2026-11-01 y 02: en el
  // bot lo util es la linea). La propuesta se registra igual, y la resuelve el
  // toque de linea (`pl`): la categoria sigue a la linea, asi que queda
  // `aceptada` si la linea es de la misma categoria y `corregida` si no.
  if (tx.tipo === 'Gasto') {
    await clasificador.registrarPropuesta({
      transaccionId: tx.id,
      texto: parsed.descripcion,
      categoriaPropuestaId: categoria.id,
      fuente: propuesta ? 'modelo' : 'reglas',
      confianza: propuesta?.confianza ?? null,
    })
  }

  let buttons = null
  let sugeridaId = null
  let lineaTexto = null
  let enlazada = false

  if (TIPOS_CON_LINEA.has(parsed.tipo)) {
    const contexto = await budgetPickerContext(tx.id)
    const candidatas = contexto?.candidatas ?? []
    sugeridaId = contexto?.sugeridaId ?? null
    const sugerida = sugeridaId == null ? null : candidatas.find(c => c.id === sugeridaId)

    // CON SUGERIDA, SE MANDA DIRECTO (decision del usuario, 2026-11-02: "no
    // que me pregunte si lo mando a Super; que lo mande, y si quiero cambiar,
    // ese sea el boton"). Reemplaza la regla anterior "nada se asigna sin un
    // toque humano". La escritura es la de siempre (assignLine: valida tipo,
    // quincena y linea cancelada; la categoria sigue a la linea), y el mensaje
    // dice a donde fue con un boton para cambiarlo. Medido con los datos
    // reales, la sugerida acierta ~75 % de las veces que aparece.
    //
    // No se le ensena al modelo en este momento: es su propia adivinanza. Si
    // el usuario la cambia, ese toque (`pl`) si se aprende; si no la cambia,
    // el gasto entra al reentreno como cualquier gasto con linea.
    let r = null
    if (sugerida) {
      r = await assignLine({ transaccionId: tx.id, presupuestoId: sugerida.id })
      if (!r.ok) console.warn(`TELEGRAM_AUTOASIGNACION_RECHAZADA: tx=${tx.id}; linea=${sugerida.id}; motivo=${r.reason}`)
    }

    if (r?.ok) {
      enlazada = true
      if (r.categoriaMovida?.a?.nombre) {
        parsed.categoria = r.categoriaMovida.a.nombre
        parsed.clasificacion = CLASIFICACION_POR_CATEGORIA[r.categoriaMovida.a.nombre] ?? parsed.clasificacion
      }
      const confianza = contexto?.sugeridaConfianza
      const seguro = confianza == null ? '' : ` _(${porcentajeSeguro(confianza)} % seguro)_`
      const bloque = budgetStatusBlock(r.status)
      lineaTexto = `📂 Lo mandé a *${telegram.escapeMarkdown(sugerida.descripcion)}*${seguro}`
      if (bloque.texto) lineaTexto += `\n\n${bloque.texto}`
      buttons = [
        [
          { text: '✏️ Cambiar línea', callback_data: `pp:${tx.id}:0` },
          { text: 'Quitar línea', callback_data: `pn:${tx.id}` },
        ],
        ...(bloque.buttons || []),
      ]
    } else if (candidatas.length > 0) {
      lineaTexto = budgetPrompt(candidatas, sugeridaId, contexto?.sugeridaConfianza ?? null)
      buttons = budgetButtons(tx.id, candidatas, { sugeridaId })
    } else {
      lineaTexto = '⚠️ No hay líneas de presupuesto de este tipo en la quincena.'
      buttons = [[{ text: '➕ Crear línea nueva', callback_data: `pd:${tx.id}:0` }]]
    }
  }

  // DE QUE CUENTA SALIO (decision de Rene, 2026-12-15). Solo gastos. Si el
  // mensaje la declara o la persona tiene una habitual, se escribe, se DICE
  // cual quedo y hay boton para cambiarla. Si no, se pregunta en un mensaje
  // aparte (para no pisar los botones de linea de este). El gasto ya esta
  // guardado: si nadie contesta, queda sin cuenta. Un fallo aqui nunca tumba
  // el registro del gasto.
  let cuentaTexto = null
  let preguntarCuenta = false
  if (tx.tipo === 'Gasto' || tx.tipo === 'Ingreso') {
    try {
      const { destino, origen, opciones } = await cuentas.resolver({ texto: message.text, userId: user?.id ?? null, tipo: tx.tipo })
      const r = destino ? await aplicarDestino(tx.id, destino) : null
      if (r?.ok) {
        cuentaTexto = textoDestino(destino, origen, tx.tipo)
        buttons = [...(buttons || []), [{ text: '✏️ Cambiar cuenta', callback_data: `cm:${tx.id}:0` }]]
        console.log(`TELEGRAM_CUENTA: tx=${tx.id}; origen=${origen}; ${destino.tipo}=${destino.id}`)
      } else {
        // Sin cuentas ni tarjetas dadas de alta no hay nada que ofrecer.
        preguntarCuenta = opciones.cuentas.length + opciones.creditos.length > 0
      }
    } catch (error) {
      console.error(`TELEGRAM_CUENTA_ERROR: tx=${tx.id}: ${error.message}`)
    }
  }

  let confirmation = formatTelegramConfirmation(parsed)
  if (lineaTexto) confirmation += `\n\n${lineaTexto}`
  if (cuentaTexto) confirmation += `\n\n${cuentaTexto}`

  await telegram.sendTelegramMessage(message.chatId, confirmation, message.messageId, { buttons })
  if (preguntarCuenta) {
    try {
      await mandarMenuCuentas(message.chatId, tx)
    } catch (error) {
      console.error(`TELEGRAM_CUENTA_ERROR: tx=${tx.id}: ${error.message}`)
    }
  }
  console.log(`Telegram transaction saved: ${tx.id}; chat=${message.chatId}; budget=${enlazada ? sugeridaId : 'none'}; sugerida=${sugeridaId ?? '-'}`)
  return tx
}

app.post('/telegram/webhook', async (req, res) => {
  // Traza de entrada ANTES de cualquier puerta. Sin esto, un update rechazado
  // por el secreto o por la lista blanca no deja ni una linea en los logs: el
  // bot se ve "arriba y sano" mientras descarta todos los mensajes.
  const inboundChat = req.body?.message?.chat || req.body?.edited_message?.chat
  console.log(
    `TELEGRAM_UPDATE_IN: update=${req.body?.update_id ?? 'n/a'} chat=${inboundChat?.id ?? 'n/a'} ` +
      `type=${inboundChat?.type ?? 'n/a'} keys=${Object.keys(req.body || {}).join(',') || 'none'}`,
  )

  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (expectedSecret && req.get('X-Telegram-Bot-Api-Secret-Token') !== expectedSecret) {
    // Telegram manda el secreto que se le dio en setWebhook. Si no coincide,
    // el registro del webhook quedo desfasado del env (tipico: se cambio
    // TELEGRAM_WEBHOOK_SECRET y el setWebhook del arranque fallo). Todos los
    // mensajes mueren aqui, asi que tiene que ser ruidoso.
    console.error(
      `TELEGRAM_SECRET_MISMATCH: update rechazado con 403. Telegram ${req.get('X-Telegram-Bot-Api-Secret-Token') ? 'mando otro secreto' : 'no mando secreto'} ` +
        'y el app espera TELEGRAM_WEBHOOK_SECRET. Vuelve a correr setWebhook (reinicia el servicio o corre scripts/diagnose-telegram.js --fix-webhook).',
    )
    return res.sendStatus(403)
  }

  res.sendStatus(200)

  const sentAt = req.body?.message?.date
  if (Number.isSafeInteger(sentAt)) {
    console.log(`TELEGRAM_DELIVERY_DELAY: update=${req.body.update_id} seconds=${Math.max(0, Math.floor(Date.now()/1000) - sentAt)}`)
  }

  // Tocar un boton NO puede ser una puerta trasera a la lista blanca: el
  // callback pasa por las mismas puertas que un mensaje (el secreto del webhook
  // ya se valido arriba, y aqui se valida el chat).
  const callback = telegram.extractCallbackQuery(req.body)
  if (callback) {
    if (!telegram.isAllowedChat(callback.chatId)) {
      console.warn(
        `TELEGRAM_UNAUTHORIZED_CHAT: chat=${callback.chatId} type=${callback.chatType} ` +
          `title=${JSON.stringify(callback.chatTitle)} rejected (callback) (allowedChatIds=${telegram.getAllowedChatIds().size})`,
      )
      return
    }
    // Un toque reenviado por Telegram no se procesa dos veces.
    if (yaVistoUpdate(callback.updateId)) return
    await handleBudgetCallback(callback)
    return
  }

  const migration = telegram.extractChatMigration(req.body)
  if (migration) {
    console.error(
      `TELEGRAM_CHAT_MIGRATED: el grupo ${migration.fromChatId} ahora es supergrupo ${migration.toChatId}. ` +
        `Actualiza TELEGRAM_ALLOWED_CHAT_IDS con ${migration.toChatId} o el bot dejara de responder en ese chat.`,
    )
  }

  const message = telegram.extractTelegramMessage(req.body)
  if (!message?.text) return

  // Lista blanca de chats autorizados: sin TELEGRAM_ALLOWED_CHAT_IDS configurada
  // (o si el chat no esta en ella), el mensaje se ignora en silencio. No se le
  // confirma a un desconocido que el bot existe o funciona.
  if (!telegram.isAllowedChat(message.chatId)) {
    // El id va en el log porque es el dato exacto que hay que pegar en
    // TELEGRAM_ALLOWED_CHAT_IDS; los grupos lo cambian al volverse supergrupo.
    console.warn(
      `TELEGRAM_UNAUTHORIZED_CHAT: chat=${message.chatId} type=${message.chatType} ` +
        `title=${JSON.stringify(message.chatTitle)} rejected (allowedChatIds=${telegram.getAllowedChatIds().size})`,
    )
    return
  }

  if (yaVistoUpdate(message.updateId)) {
    console.warn(`TELEGRAM_UPDATE_REPETIDO: update=${message.updateId} ignorado (Telegram lo reenvio)`)
    return
  }

  // "Escribiendo..." ANTES de cualquier llamada a la IA o a la base, y se
  // repite hasta contestar. En el plan gratis de Render el primer mensaje al
  // despertar tarda, y sin esta senal parece que Milo lo ignoro. No se espera:
  // es cosmetica.
  const dejarDeEscribir = empezarEscribiendo(message.chatId)
  try {
    const inicio = Date.now()
    if (/^(?:\/reporte|(?:milo,? )?(?:dame |manda |envíame )?(?:el |un )?reporte (?:quincenal|en imagen))$/i.test(message.text.trim())) {
      try {
        await reporteMatutino.enviar(message.chatId)
      } catch {
        await telegram.sendTelegramMessage(message.chatId, 'No pude entregar el reporte. Revisa la quincena activa e intenta otra vez.')
      }
      return
    }

    // "vamos a entrenar": la sesion de entrenamiento del clasificador
    // (src/entrenamiento.js). Va antes que todo: no es un gasto ni una pregunta.
    if (entrenamiento.esPedidoDeEntrenar(message.text)) {
      await entrenamiento.iniciar(message)
      logTelegramQA({ chatId: message.chatId, ruta: 'entrenamiento', inicio, pregunta: message.text })
      return
    }

    // Modo "Yo te escribo palabras" activo en este chat: una palabra suelta se
    // atiende ahi. Un monto o una pregunta siguen el flujo normal (devuelve
    // false), asi que un gasto nunca se pierde por estar entrenando.
    if (await entrenamientoPalabras.manejarMensaje(message)) {
      logTelegramQA({ chatId: message.chatId, ruta: 'entrenamiento-palabras', inicio, pregunta: message.text })
      return
    }

    const simpleReply = getSimpleConversationReply(message.text)
    if (simpleReply) {
      await telegram.sendTelegramMessage(message.chatId, simpleReply, message.messageId)
      logTelegramQA({ chatId: message.chatId, ruta: 'saludo', inicio, pregunta: message.text, respuesta: simpleReply })
      return
    }

    await ensureFreshQuincenas()
    const user = await resolveMiloUser(message)
    const senderName = user?.nombre || message.senderName

    // TODO pasa por Milo (decision del dueño, 2026-11-15). Antes un parser con
    // regex registraba los mensajes con monto ANTES de que el agente los viera,
    // sin la platica a la vista: en pleno corte de liquidez, "En Banamex tengo
    // 12,623" se guardo como un GASTO de $12,623 (2026-11-14, #649). Ahora el
    // agente decide: un gasto nuevo y claro lo registra al momento con
    // registrar_gasto (mismo flujo de siempre: reglas, clasificador y botones
    // de linea); lo demas lo contesta o lo propone con boton.
    await memoriaMilo.cargar(message.chatId)

    const esperaRespuesta = memoriaMilo.preguntaPendiente(message.chatId, { autor: message.telegramUserId })
    const { ruta } = clasificarMensaje(message.text)
    const gastoBreve = ruta === 'gasto' && !esperaRespuesta &&
      /^\s*\$?\d+(?:[.,]\d+)*[ ,]+\p{L}[\p{L} .'-]*$/u.test(message.text) &&
      !/\b(?:saldo|tengo|quedan?|corte|presupuesto|debo|disponible|cuenta|transferencia|ahorro|ingreso|propuesta|límite|limite|meta|banamex|bbva|efectivo|traspaso)\b/i.test(message.text)
    let registrado = null
    let intentoRegistro = false
    let rechazoExplicado = false
    const registrarGasto = async texto => {
      // Un mensaje, a lo mas un registro directo: si el modelo repite la
      // herramienta no se duplica el gasto.
      if (registrado) return { ok: false, error: `Ya registré el movimiento #${registrado.id} con este mensaje.` }
      if (intentoRegistro) return { ok: false, error: 'Ya se intentó registrar este mensaje. No repitas la operación.' }
      intentoRegistro = true
      if (gastoBreve) texto = message.text
      let aiData = null
      if (aiRouter.isEnabled()) {
        try {
          aiData = await aiRouter.classify(texto, null)
        } catch (error) {
          console.error('Telegram AI classify error:', error.message)
        }
      }
      const tx = await registrarGastoTelegram({ ...message, text: texto }, user, senderName, aiData?.type === 'expense' ? aiData : null)
      if (!tx) {
        rechazoExplicado = true
        return { ok: false, error: 'No se registró; el bot ya le dijo al usuario por qué.' }
      }
      registrado = tx
      return { ok: true, movimiento: { id: tx.id, descripcion: tx.descripcion, monto: Number(tx.monto) } }
    }

    let reasignado = false
    const reasignarGasto = async (referencia, destino) => {
      if (reasignado) return true
      reasignado = await handleReassign(message, { referencia, destino })
      return reasignado
    }

    const avance = crearAvance(message.chatId)
    let agentResult = null
    try {
      agentResult = await financeAgent.answer(message.text, {
        senderName,
        chatId: message.chatId,
        // Quien pregunta: en un grupo, solo su siguiente mensaje cuenta como
        // respuesta a lo que Milo le pregunte, y solo esa persona confirma
        // las propuestas que salgan de aqui.
        autor: message.telegramUserId,
        canal: 'telegram',
        registrarGasto,
        gastoBreve,
        reasignarGasto,
        acciones: { chatId: message.chatId, userId: user?.id ?? null, solicitante: senderName, autor: message.telegramUserId },
        onProgreso: texto => avance.avisar(texto),
      })
    } catch (error) {
      console.error('Telegram finance agent error:', error)
    }

    const avisarSinVerificar = async () => {
      const aviso = 'No pude verificar el registro. Revisa Transacciones antes de reenviarlo para evitar duplicados.'
      if (!(await avance.terminar(aviso))) await telegram.sendTelegramMessage(message.chatId, aviso, message.messageId)
      logTelegramQA({ chatId: message.chatId, ruta: 'registro-sin-verificar', inicio, pregunta: message.text, respuesta: aviso })
    }
    if (intentoRegistro && !registrado) {
      if (rechazoExplicado) await avance.terminar('No se registró el movimiento.')
      else await avisarSinVerificar()
      return
    }
    if (registrado && !agentResult?.acciones?.length && !agentResult?.plan) {
      const respuesta = `Movimiento #${registrado.id} registrado.`
      await avance.terminar(respuesta)
      if (!agentResult) recordarGasto(message, registrado)
      logTelegramQA({ chatId: message.chatId, ruta: 'gasto-agente', inicio, pregunta: message.text, respuesta,
        herramientas: (agentResult?.trace || []).map(t => t.tool), proveedor: agentResult?.provider })
      return
    }
    if (agentResult?.registroSinVerificar) {
      // Solo recuperar el formato breve del usuario, nunca un monto inventado
      // por el modelo ni un saldo que responde a una pregunta anterior.
      if (!gastoBreve || !agentResult.recuperable || reasignado || agentResult.trace.length) {
        await avisarSinVerificar()
        return
      }
      agentResult = null
    }

    // Sin IA (Claude y DeepSeek caidos o sin llave) quedan los caminos
    // deterministas de antes, para que lo basico no dependa de un proveedor
    // externo: un gasto en formato claro se registra con el parser, "el gasto
    // de X mandalo a Y" propone con boton, y un numero ambiguo pide el
    // formato. Nunca si Milo esta esperando una respuesta de esta persona.
    if (!agentResult && !registrado && !reasignado) {
      if (esperaRespuesta && (ruta === 'gasto' || ruta === 'ambiguo')) {
        console.log(`TELEGRAM_RESPUESTA_A_MILO: chat=${message.chatId} ruta=${ruta}: Milo esperaba respuesta; sin IA no se registra`)
      }
      if (ruta === 'reasignar' && await handleReassign(message, detectReassign(message.text))) {
        console.error(`TELEGRAM_SIN_IA: el agente no contesto; reasignacion por el camino determinista chat=${message.chatId}`)
        logTelegramQA({ chatId: message.chatId, ruta: 'reasignar', inicio, pregunta: message.text })
        return
      }
      if (ruta === 'gasto' && !esperaRespuesta) {
        console.error(`TELEGRAM_SIN_IA: el agente no contesto; se registra con el parser chat=${message.chatId}`)
        let tx
        try {
          tx = await registrarGastoTelegram(message, user, senderName, null)
        } catch (error) {
          console.error('TELEGRAM_REGISTRO_NO_VERIFICADO', error.message)
          await avisarSinVerificar()
          return
        }
        await avance.terminar(tx ? `Movimiento #${tx.id} registrado.` : 'No se registró el movimiento.')
        recordarGasto(message, tx)
        logTelegramQA({ chatId: message.chatId, ruta: 'gasto', inicio, pregunta: message.text, respuesta: tx ? `registrado #${tx.id}` : 'sin registrar' })
        return
      }
      if (ruta === 'ambiguo' && !esperaRespuesta) {
        await telegram.sendTelegramMessage(message.chatId, NO_SE_SI_ES_GASTO, message.messageId)
        logTelegramQA({ chatId: message.chatId, ruta: 'ambiguo-sin-ia', inicio, pregunta: message.text, respuesta: NO_SE_SI_ES_GASTO })
        return
      }
    }

    // El selector de línea ya se envió. Elegir una opción sigue pendiente.
    if (reasignado && agentResult && !(agentResult.acciones || []).length && !agentResult.plan && String(agentResult.reply || '').length < 60) {
      // Si alcanzo a salir una linea de avance, no se queda en "⏳".
      await avance.terminar('Elige la línea de presupuesto.')
      logTelegramQA({
        chatId: message.chatId, ruta: 'reasignar-agente', inicio, pregunta: message.text, respuesta: 'opciones de linea',
        herramientas: (agentResult.trace || []).map(t => t.tool), proveedor: agentResult.provider,
      })
      return
    }

    if (agentResult?.reply) {
      await enviarRespuestaDelAgente(message.chatId, agentResult, { replyTo: message.messageId, avance })
      logTelegramQA({
        // 'agente-plantilla': la IA trajo los datos pero no redacto; se
        // contesto con src/plantillasMilo.js. Cuenta como respuesta, no fallo.
        chatId: message.chatId, ruta: agentResult.provider === 'plantilla' ? 'agente-plantilla' : 'agente', inicio, pregunta: message.text, respuesta: agentResult.reply,
        herramientas: (agentResult.trace || []).map(t => t.tool), proveedor: agentResult.provider,
      })
      return
    }

    if (!(await avance.terminar(NO_PUDE_CONTESTAR))) {
      await telegram.sendTelegramMessage(message.chatId, NO_PUDE_CONTESTAR, message.messageId)
    }
    logTelegramQA({ chatId: message.chatId, ruta: 'agente-fallo', inicio, pregunta: message.text, respuesta: NO_PUDE_CONTESTAR })
  } catch (error) {
    console.error('Telegram webhook error:', error)
    try {
      await telegram.sendTelegramMessage(message.chatId, '❌ Ocurrió un error al procesar el mensaje.', message.messageId)
    } catch {}
  } finally {
    dejarDeEscribir()
  }
})

app.get('/', async (req, res) => {
  const ai = aiRouter.status()
  res.json({
    status: 'ok',
    service: 'gastos-bot',
    version: '2.0',
    telegramEnabled: telegram.isEnabled(),
    whatsapp: whatsappStatus(),
    aiEnabled: aiRouter.isEnabled(),
    ...ai,
    // El agente corre con cualquiera de los dos proveedores, no solo DeepSeek.
    financeAgentEnabled: claude.isEnabled() || ai.deepseekEnabled,
    claudeEnabled: claude.isEnabled(),
    telegramWebhookUrl: telegram.getWebhookUrl(),
    database: await db.checkDatabase(),
    timestamp: new Date().toISOString(),
  })
})

// Health check de Render. SIEMPRE responde 200: si devolviera 503 con la base
// caida, Render reiniciaria el servicio en bucle sin arreglar nada, porque el
// problema no es del proceso sino de la base. La verdad va en el cuerpo, y el
// watchdog la lee para avisar. Un health check que no consulta la base no
// puede ver caer la base: por eso antes decia "ok" con todo roto.
// Resumen diario por Telegram (src/resumenDiario.js). Lo llama
// .github/workflows/resumen-diario.yml a las 8 pm de Mexico. Autenticado con
// X-Cron-Token = sha256("cron:" + TELEGRAM_BOT_TOKEN): sin el, 403 y no se
// arma nada. `?dry=1` devuelve el texto sin mandarlo; `?forzar=1` lo manda
// aunque ya se haya mandado. Antes de mediodia de Mexico resume el dia
// anterior: el cron de GitHub llega a veces horas tarde.
// Milo en el dashboard web (chat flotante): el dashboard reenvia aqui con
// MILO_SERVICE_TOKEN. Ver src/agenteWeb.js.
agenteWeb.montar(app, {
  financeAgent,
  miloAcciones,
  miloPlanes,
  findUserByName: nombre => db.findUserByName(nombre),
  logQA: logTelegramQA,
  memoriaMilo,
})

// MCP es opt-in y valida permisos por herramienta. No modifica el canal web ni los webhooks.
if (process.env.MILO_MCP_ENABLED === 'true') {
  require('./miloMcp').mount(app, { financeAgent, executeReadTool: require('./miloTools').executeTool })
}

// Milo por iniciativa propia: arma el plan con el agente y lo manda al chat
// del resumen. Sin autor: lo confirma cualquiera de ese chat (ya esta en la
// lista blanca). Sin registrarGasto: no hay mensaje del usuario que registrar.
function revisarIniciativa() {
  const chatId = resumenDiario.chatDestino()
  return iniciativaMilo.revisar({
    chatId,
    responder: (pregunta, { clave, meta }) => financeAgent.answer(pregunta, {
      senderName: 'la familia',
      chatId,
      canal: 'telegram',
      acciones: { chatId, userId: null, solicitante: 'Milo' },
      iniciativa: { clave, meta },
    }),
    enviar: (chat, resultado) => enviarRespuestaDelAgente(chat, resultado),
  })
}

app.post('/cron/reporte-matutino', async (req, res) => {
  if (!resumenDiario.autorizado(req.get('X-Cron-Token'))) return res.sendStatus(403)
  try {
    return res.json(await reporteMatutino.enviar(resumenDiario.chatDestino(), true))
  } catch {
    console.error('REPORTE_MATUTINO_ERROR')
    return res.sendStatus(503)
  }
})

app.post('/cron/resumen-diario', async (req, res) => {
  if (!resumenDiario.autorizado(req.get('X-Cron-Token'))) {
    console.warn('RESUMEN_DIARIO_RECHAZADO: X-Cron-Token ausente o incorrecto')
    return res.sendStatus(403)
  }
  try {
    const r = await resumenDiario.enviar({ dry: req.query.dry === '1', forzar: req.query.forzar === '1' })
    // Con el mismo disparador, Milo revisa si tiene algo que proponer por su
    // cuenta (src/iniciativaMilo.js). Despues de contestar: el agente puede
    // tardar mas de lo que el workflow espera, y su candado evita repetir.
    if (req.query.dry !== '1') revisarIniciativa().catch(error => console.error('MILO_INICIATIVA_ERROR:', error.message))
    return res.status(r.ok ? 200 : 500).json(r)
  } catch (error) {
    console.error('RESUMEN_DIARIO_ERROR:', error)
    return res.status(500).json({ ok: false, error: error.message })
  }
})

app.get('/health', async (req, res) => {
  const ai = aiRouter.status()
  // En paralelo: el ping a DeepSeek (cacheado 10 min) no debe sumar al de la base.
  const [database, salud] = await Promise.all([db.checkDatabase(), aiRouter.verificar()])
  res.json({
    status: database.ok ? 'ok' : 'degraded',
    telegramEnabled: telegram.isEnabled(),
    // WhatsApp caido no degrada el status (Telegram y el dashboard siguen
    // sirviendo); el watchdog y quien lea /health ven el motivo aqui.
    whatsapp: whatsappStatus(),
    aiEnabled: aiRouter.isEnabled(),
    ...ai,
    financeAgentEnabled: claude.isEnabled() || ai.deepseekEnabled,
    claudeEnabled: claude.isEnabled(),
    // DeepSeek es el unico modelo: si se cae, Milo solo contesta con plantillas.
    // El watchdog lo lee y avisa con AI_PROVIDER_DOWN.
    ai: salud,
    database,
    timestamp: new Date().toISOString(),
  })
})

app.get('/telegram/status', async (req, res) => {
  const info = await telegram.getWebhookInfo()
  if (!info.ok) return res.status(500).json(info)

  const result = info.data?.result || {}
  const ai = aiRouter.status()
  const expectedUrl = telegram.getWebhookUrl()
  return res.json({
    ok: true,
    url: result.url || null,
    expectedUrl,
    // Con urlMatchesExpected=false Telegram esta entregando a otro lado.
    urlMatchesExpected: !!result.url && result.url === expectedUrl,
    pendingUpdateCount: result.pending_update_count || 0,
    lastErrorDate: result.last_error_date ? new Date(result.last_error_date * 1000).toISOString() : null,
    lastErrorMessage: result.last_error_message || null,
    // Las dos puertas que descartan mensajes en silencio. Solo banderas y
    // cuentas: los ids de chat autorizados no se exponen por HTTP.
    ...telegram.describeAccess(),
    // El agente corre con cualquiera de los dos proveedores, no solo DeepSeek.
    financeAgentEnabled: claude.isEnabled() || ai.deepseekEnabled,
    claudeEnabled: claude.isEnabled(),
    ...ai,
  })
})

const PORT = process.env.PORT || 3000
app.listen(PORT, async () => {
  console.log(`Bot de Gastos running on port ${PORT}`)
  console.log(`Webhook URL: http://localhost:${PORT}/webhook`)

  const wa = await checkWhatsApp()
  if (wa.ok) console.log(`WhatsApp OK: ${wa.phone || process.env.META_PHONE_NUMBER_ID}`)
  else console.error(`WHATSAPP_NOT_READY: ${wa.error}${wa.hint ? ` -- ${wa.hint}` : ''}`)

  const ai = aiRouter.status()
  // El agente usa Claude si hay ANTHROPIC_API_KEY y DeepSeek de respaldo; el
  // clasificador de mensajes es siempre DeepSeek. Sin esta linea no habia forma
  // de saber desde el log si la llave de Claude habia quedado puesta.
  const claudeActivo = require('./claude').isEnabled()
  console.log(`AI: agente=${claudeActivo ? `claude (${require('./claude').CLAUDE_MODEL})${ai.deepseekEnabled ? ' con respaldo deepseek' : ''}` : ai.deepseekEnabled ? `deepseek (${process.env.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY invalida, ver CLAUDE_LLAVE_INVALIDA' : 'sin ANTHROPIC_API_KEY'})` : 'APAGADO'} clasificador=${ai.deepseekEnabled ? 'deepseek' : 'apagado'}`)

  if (telegram.isEnabled()) {
    // Deja claro en el arranque cual de los dos servicios (gastos-bot /
    // milo-telegram-bot) es el dueno del webhook. Sin esta linea, dos
    // instancias con el mismo token se lo roban en cada reinicio y el sintoma
    // es "el bot funciona a veces".
    console.log(`Telegram role: ${telegram.shouldRegisterWebhook() ? 'DUENO del webhook (lo reapunta a esta instancia)' : 'solo responde (TELEGRAM_REGISTER_WEBHOOK=false)'}`)
    console.log(`Telegram webhook URL: ${telegram.getWebhookUrl()}`)
    if (telegram.getAllowedChatIds().size === 0) {
      console.warn('TELEGRAM_ALLOWED_CHAT_IDS is empty — all incoming Telegram messages will be rejected until this is set.')
    }
    const result = await telegram.registerWebhook()
    if (!result.ok && !result.skipped) {
      console.error('Telegram webhook registration failed during startup')
    }

    // Se revisa al final: si el modo privacidad esta prendido, los mensajes
    // sueltos del grupo no llegan nunca y el bot se ve mudo aunque todo lo
    // demas (token, webhook, lista blanca) este bien.
    await telegram.checkGroupPrivacyMode()
  }

  // Enlace bot -> dashboard (lo usan las confirmaciones de Milo). No bloquea
  // el arranque: el dashboard del plan free puede tardar en despertar.
  const { verificarEnlace } = require('./dashboardApi')
  if (typeof verificarEnlace === 'function') verificarEnlace().then(r => {
    // 'dormido' no es una falla: el plan free duerme al dashboard y el bot no
    // puede despertarlo. Las confirmaciones lo manejan (boton Despertar).
    const log = r.ok || r.estado === 'dormido' ? console.log : console.error
    log(`DASHBOARD_ENLACE: ${r.estado} host=${r.host}${r.detalle ? ` (${r.detalle})` : ''}`)
  }).catch(() => {})
})
