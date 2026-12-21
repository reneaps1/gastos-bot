// Watchdog del bot de Telegram: detecta que Milo dejo de responder y avisa POR
// TELEGRAM, sin que nadie tenga que abrir Render.
//
// POR QUE EXISTE: el 2026-09-12 el bot estuvo caido 7 horas y nadie se entero
// hasta que un humano noto que no contestaba. El servicio estaba en crash loop
// (`Missing script: "start:telegram"`), Telegram acumulaba updates sin entregar,
// y no habia una sola señal fuera del dashboard de Render.
//
// Vigila tambien el DASHBOARD (si DASHBOARD_SERVICE_URL esta configurada): el
// 2026-12-18 lo que se cayo dos veces fue el dashboard, que es lo que Rene abre,
// y el watchdog ni lo miraba.
//
// Y distingue "se cayo Render" de "se cayo mi codigo". Ese dia los tres
// servicios contestaron `x-render-routing: hibernate-wake-error` durante horas
// mientras el watchdog daba verde, porque su propio ping alcanzaba a despertar
// el servicio justo en ese minuto. Un aviso que acusa al deploy equivocado es
// casi tan malo como no avisar. Desde el 2026-12-19 hay una segunda firma,
// `hibernate-rate-limited` (429): Render limita los arranques del plan gratuito.
//
// Corre en GitHub Actions cada 30 min (.github/workflows/telegram-watchdog.yml).
// SIN DEPENDENCIAS: usa `fetch` nativo (Node 18+) para que el workflow no tenga
// que hacer `npm install`. La logica de "que cuenta como roto" vive en
// src/telegramHealth.js, compartida con scripts/diagnose-telegram.js.
//
// NOTA sobre el ruido: mientras dure un incidente de Render el aviso se repite
// cada media hora. Es a proposito y no se debe "arreglar" callandolo por tiempo:
// GitHub atrasa los crons de este repo HORAS (ver AGENTS.md), asi que cualquier
// ventana de silencio puede tragarse el unico aviso que iba a salir.
//
// Uso local (con las variables en .env o exportadas):
//   node scripts/watchdog-telegram.js
//   node scripts/watchdog-telegram.js --dry-run   (no re-registra ni avisa)
//
// Salida: 0 si todo bien o si lo pudo reparar solo; 1 si queda algo roto (asi
// GitHub tambien manda su correo de "workflow failed" como segunda red).

const { evaluate, hasErrors, formatAlert, noPudoDespertar, STATUS_PAGE_URL } = require('../src/telegramHealth')

const DRY_RUN = process.argv.includes('--dry-run')

const TOKEN = process.env.TELEGRAM_BOT_TOKEN
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET
const ALERT_CHAT_ID = process.env.TELEGRAM_ALERT_CHAT_ID
const EXPECTED_URL = process.env.TELEGRAM_EXPECTED_WEBHOOK_URL || null
const SERVICE_URL = (process.env.TELEGRAM_SERVICE_URL || '').replace(/\/$/, '') || null
const SERVICE_NAME = process.env.TELEGRAM_SERVICE_NAME || 'milo-telegram-bot'
// El dashboard es lo que Rene abre, y es lo que se le cayo las dos veces del
// 2026-12-18. Se vigila solo si esta configurado: sin esta variable el watchdog
// hace exactamente lo de siempre.
const DASHBOARD_URL = (process.env.DASHBOARD_SERVICE_URL || '').replace(/\/$/, '') || null

// El plan free de Render tarda hasta ~50s en despertar un servicio dormido (lo
// dice el propio aviso del dashboard). Con menos timeout confundiriamos
// "dormido" con "caido" y alertariamos en falso cada media hora.
const SERVICE_TIMEOUT_MS = 90000
const TELEGRAM_TIMEOUT_MS = 15000

// El dashboard tarda mas que el bot en despertar: su `npm start` corre
// `prisma generate` y tres pasos de migracion antes de levantar Next.
const DASHBOARD_TIMEOUT_MS = 120000

// El status page de Render no es parte del diagnostico: es la confirmacion. Si
// tarda, el watchdog avisa igual sin el enlace, nunca se queda esperandolo.
const STATUS_TIMEOUT_MS = 10000

// Un 503 de "no pude despertar" vuelve en menos de un segundo, asi que un solo
// intento no distingue un tropiezo de una caida sostenida. Se reintenta una vez
// antes de acusar a nadie: en el plan gratuito, dormirse es lo normal.
const REINTENTO_MS = 20000

const dormir = ms => new Promise(resolve => setTimeout(resolve, ms))

function log(...args) {
  console.log(...args)
}

async function httpJson(url, { method = 'GET', body = null, timeout = TELEGRAM_TIMEOUT_MS } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const response = await fetch(url, {
      method,
      signal: controller.signal,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    let data = null
    try {
      data = await response.json()
    } catch {
      data = null
    }
    return {
      ok: response.ok,
      status: response.status,
      data,
      // La unica evidencia de que el 503 lo contesto el borde de Render y no la
      // app. Sin ella no hay forma de distinguirlo de un deploy roto: la
      // peticion nunca llega al servicio, asi que no deja un solo log.
      renderRouting: response.headers.get('x-render-routing'),
    }
  } catch (error) {
    return { ok: false, status: error.name === 'AbortError' ? 'timeout' : 'network', error: error.message, renderRouting: null }
  } finally {
    clearTimeout(timer)
  }
}

async function telegram(method, body = null) {
  const result = await httpJson(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: body ? 'POST' : 'GET',
    body,
  })
  return { ok: result.ok, status: result.status, result: result.data?.result, error: result.error }
}

// Una lectura de un servicio, con UN reintento. En el plan gratuito dormirse es
// lo normal, asi que un fallo aislado no es una caida: puede ser el arranque en
// frio en curso (timeout mientras levanta) o un tropiezo al despertar. Lo que si
// es una caida es que falle dos veces seguidas.
async function probe(label, url, timeout) {
  let intento = await httpJson(url, { timeout })
  log(`GET ${label} -> ${intento.status}${intento.renderRouting ? ` (${intento.renderRouting})` : ''}`)

  if (!intento.ok) {
    log(`  no contesto; reintento unico en ${REINTENTO_MS / 1000}s`)
    await dormir(REINTENTO_MS)
    intento = await httpJson(url, { timeout })
    log(`GET ${label} (2o intento) -> ${intento.status}${intento.renderRouting ? ` (${intento.renderRouting})` : ''}`)
  }

  return intento
}

// Confirmacion, no diagnostico: solo se llama cuando ya vimos la firma de Render
// y sirve para poder decirle a Rene "hay un incidente abierto" en vez de "creo
// que es de Render". Si falla, el aviso sale igual sin el enlace.
async function incidenteDeRender() {
  const r = await httpJson(`${STATUS_PAGE_URL}/api/v2/incidents/unresolved.json`, { timeout: STATUS_TIMEOUT_MS })
  if (!r.ok || !r.data || !Array.isArray(r.data.incidents) || r.data.incidents.length === 0) return null

  const incidentes = r.data.incidents
  // Preferimos el que menciona el plan gratuito; si no, el mas reciente sirve
  // igual como pista.
  const delPlanGratuito = incidentes.find(i =>
    (i.components || []).some(c => /free/i.test(c.name || '') && c.status !== 'operational'))
  const elegido = delPlanGratuito || incidentes[0]
  return {
    name: String(elegido.name || 'incidente sin titulo'),
    url: String(elegido.shortlink || STATUS_PAGE_URL),
    since: elegido.created_at || null,
  }
}

// La alerta va en texto plano: trae URLs y mensajes de error de terceros que
// rompen el parser de Markdown de Telegram.
async function sendAlert(text) {
  if (!ALERT_CHAT_ID) {
    log('SIN TELEGRAM_ALERT_CHAT_ID: no hay a donde avisar. La alerta era:\n' + text)
    return false
  }
  if (DRY_RUN) {
    log('[dry-run] Habria mandado esta alerta:\n' + text)
    return true
  }
  const sent = await telegram('sendMessage', { chat_id: ALERT_CHAT_ID, text })
  if (!sent.ok) log(`No se pudo mandar la alerta (${sent.status})`)
  return sent.ok
}

async function main() {
  if (!TOKEN) {
    console.error('Falta TELEGRAM_BOT_TOKEN. Sin token el watchdog no puede consultar nada.')
    process.exit(1)
  }

  log(`Watchdog de ${SERVICE_NAME} — ${new Date().toISOString()}`)
  log(`URL esperada del webhook: ${EXPECTED_URL || '(no configurada)'}`)

  const me = await telegram('getMe')
  let webhook = await telegram('getWebhookInfo')
  const initialPending = Number(webhook.result?.pending_update_count || 0)
  const checkedAt = Date.now()

  // El servicio solo se consulta si sabemos donde vive. Sin TELEGRAM_SERVICE_URL
  // el watchdog sigue sirviendo: el estado del webhook en Telegram ya delata una
  // caida (last_error_message y pending_update_count).
  let health = null
  let status = null
  if (SERVICE_URL) {
    const healthResponse = await probe('/health', `${SERVICE_URL}/health`, SERVICE_TIMEOUT_MS)
    // El cuerpo se pasa completo: /health reporta el estado de la base de
    // datos. Sin el, el watchdog solo ve "el servicio responde" y no puede
    // distinguir un bot sano de un bot que no puede guardar nada.
    health = {
      ok: healthResponse.ok,
      status: healthResponse.status,
      error: healthResponse.error,
      data: healthResponse.data,
      renderRouting: healthResponse.renderRouting,
    }

    if (healthResponse.ok) {
      const statusResponse = await httpJson(`${SERVICE_URL}/telegram/status`, { timeout: SERVICE_TIMEOUT_MS })
      if (statusResponse.ok) status = statusResponse.data
      log(`GET /telegram/status -> ${statusResponse.status}`)
    }
  }

  // El dashboard se mide con una ruta publica que no toca la base (/login): aqui
  // solo interesa si el servicio contesta, no si Postgres esta sano.
  let dashboard = null
  if (DASHBOARD_URL) {
    const r = await probe('dashboard /login', `${DASHBOARD_URL}/login`, DASHBOARD_TIMEOUT_MS)
    dashboard = { ok: r.ok, status: r.status, error: r.error, renderRouting: r.renderRouting }
  } else {
    log('Sin DASHBOARD_SERVICE_URL: no se vigila el dashboard.')
  }

  // Solo se consulta el status page si ya vimos la firma de Render. En el camino
  // feliz el watchdog no sale a ningun lado extra.
  let platformIncident = null
  if (noPudoDespertar(health) || noPudoDespertar(dashboard)) {
    platformIncident = await incidenteDeRender()
    log(platformIncident
      ? `Incidente abierto en Render: ${platformIncident.name} (${platformIncident.url})`
      : 'Render no reporta ningun incidente abierto (o su status page no contesto).')
  }

  // /health puede despertar al bot. Volver a mirar la cola antes de alertar.
  let persistentQueue = false
  if (initialPending > 0) {
    await dormir(Math.max(0, REINTENTO_MS - (Date.now() - checkedAt)))
    const latest = await telegram('getWebhookInfo')
    if (latest.ok && latest.result) {
      webhook = latest
      persistentQueue = latest.result.pending_update_count >= initialPending
      log(`Cola Telegram: ${initialPending} -> ${latest.result.pending_update_count}`)
    }
  }
  const verdict = evaluate({
    persistentQueue,
    webhookInfo: webhook.ok ? webhook.result : null,
    expectedUrl: EXPECTED_URL,
    health,
    status,
    me,
    dashboard,
    platformIncident,
    // Si el servicio exige secreto y aqui no lo tenemos, evaluate() anula la
    // reparacion: un setWebhook sin secret_token lo borraria y dejaria al bot
    // contestando 403 a todo.
    watchdogHasSecret: !!SECRET,
  })

  if (verdict.ok) {
    log('Todo en orden. Sin alerta.')
    process.exit(0)
  }

  for (const p of verdict.problems) log(`[${p.severity}] ${p.code}: ${p.message}`)

  // Auto-sanacion: si el webhook apunta a otro lado (o no existe), lo reapunta.
  // Es la unica falla que el watchdog puede arreglar solo; las demas necesitan
  // manos en Render.
  let healed = null
  if (verdict.heal) {
    if (DRY_RUN) {
      log(`[dry-run] Habria re-registrado el webhook en ${verdict.heal.url}`)
      healed = verdict.heal
    } else {
      const payload = { url: verdict.heal.url }
      if (SECRET) payload.secret_token = SECRET
      const fixed = await telegram('setWebhook', payload)
      if (fixed.ok) {
        log(`Webhook re-registrado en ${verdict.heal.url}`)
        healed = verdict.heal
      } else {
        log(`No se pudo re-registrar el webhook (${fixed.status})`)
      }
    }
  }

  await sendAlert(formatAlert({ problems: verdict.problems, healed, serviceName: SERVICE_NAME }))

  // Si lo unico roto era el webhook y ya se reapunto, el run es verde: no hay
  // nada pendiente que un humano tenga que hacer.
  const soloEraElWebhook = healed && verdict.problems.every(p => p.code === 'WEBHOOK_MISSING' || p.code === 'WEBHOOK_URL_MISMATCH')
  if (soloEraElWebhook) {
    log('Reparado por el watchdog.')
    process.exit(0)
  }

  process.exit(hasErrors(verdict.problems) ? 1 : 0)
}

main().catch(error => {
  console.error('El watchdog truono:', error.message)
  process.exit(1)
})
