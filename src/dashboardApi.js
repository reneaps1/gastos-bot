// Cliente de la API del dashboard para ejecutar las acciones que el usuario
// CONFIRMO en Telegram (src/miloAcciones.js).
//
// Por que el bot llama al dashboard en vez de escribir directo: cada operacion
// financiera tiene UNA sola implementacion, la de dashboard/src/app/api/**,
// con sus validaciones y su bitacora (audit_log, presupuesto_cambios). Una
// copia en el bot terminaria desfasandose, como advierte AGENTS.md sobre los
// traspasos.
//
// Autenticacion: MILO_SERVICE_TOKEN (el mismo valor en el bot y en el
// dashboard, ver dashboard/src/lib/service-auth.ts). El actor viaja en
// x-milo-actor y el id del usuario en x-milo-user-id, para la bitacora.

// SIN default a proposito: el token de servicio solo viaja a una URL que
// alguien configuro. El dashboard real vive en gastos-dashboard-tfxp.onrender.com;
// gastos-dashboard.onrender.com (sin sufijo) NO es nuestro, y un default
// equivocado mandaria el token a un host ajeno (ver AGENTS.md).
const DASHBOARD_URL = () => (process.env.DASHBOARD_URL || '').trim().replace(/\/$/, '')

// El plan free de Render tarda hasta ~50 s en despertar el dashboard.
const TIMEOUT_MS = Number(process.env.DASHBOARD_API_TIMEOUT_MS) || 90000

function isEnabled() {
  return Boolean(process.env.MILO_SERVICE_TOKEN)
}

class DashboardApiError extends Error {
  constructor(message, { status = null, cuerpo = null, dormido = false } = {}) {
    super(message)
    this.name = 'DashboardApiError'
    this.status = status
    this.cuerpo = cuerpo
    // El dashboard no contesto porque esta dormido (ver esDormido).
    this.dormido = dormido
  }
}

// EL DASHBOARD DORMIDO CONTESTA 429 AL BOT (2026-11-30).
//
// El dashboard corre en el plan free de Render y se duerme a los 15 minutos
// sin trafico. Cuando el bot lo llama dormido, el borde de Render contesta
// 429 en menos de medio segundo y NO lo despierta (un navegador si). En los
// logs de la semana del 23 al 30 de noviembre: mas de 30 `DASHBOARD_ENLACE ...
// HTTP 429` y solo 4 `ok`, todos justo despues de un deploy del dashboard; y
// ni un solo MILO_ACCION_EJECUTADA. El dia 30 Rene confirmo "Iniciar Q40" y
// recibio "El dashboard rechazó el cambio: HTTP 429": la peticion nunca llego.
//
// Nuestra API nunca emite 429 (ni 502/503): si llega uno sin el JSON de error
// de nuestras rutas, lo contesto Render, no el dashboard.
const STATUS_DORMIDO = new Set([429, 502, 503])
function esDormido(status, cuerpo) {
  if (!STATUS_DORMIDO.has(status)) return false
  return !(cuerpo && typeof cuerpo === 'object' && cuerpo.error)
}

const MENSAJE_DORMIDO = 'El dashboard está dormido y no recibió el cambio.'

async function llamar(metodo, ruta, { body, actor, userId } = {}) {
  const token = process.env.MILO_SERVICE_TOKEN
  if (!token) {
    throw new DashboardApiError('Falta MILO_SERVICE_TOKEN en el servicio del bot: no puedo aplicar cambios en el dashboard.')
  }
  if (!/^https:\/\//.test(DASHBOARD_URL()) && !/^http:\/\/localhost(:\d+)?$/.test(DASHBOARD_URL())) {
    throw new DashboardApiError('Falta DASHBOARD_URL (https) en el servicio del bot: no mando el token a una dirección que nadie configuró.')
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    'x-milo-actor': String(actor || 'bot').slice(0, 40),
  }
  if (userId) headers['x-milo-user-id'] = String(userId)
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let res
  try {
    res = await fetch(`${DASHBOARD_URL()}${ruta}`, {
      method: metodo,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
  } catch (error) {
    const motivo = error.name === 'AbortError' ? `no contestó en ${Math.round(TIMEOUT_MS / 1000)} s` : error.message
    throw new DashboardApiError(`El dashboard ${motivo}.`)
  } finally {
    clearTimeout(timer)
  }

  let cuerpo = null
  const texto = await res.text()
  try { cuerpo = texto ? JSON.parse(texto) : null } catch { cuerpo = texto }

  if (!res.ok) {
    if (esDormido(res.status, cuerpo)) {
      console.error(`MILO_DASHBOARD_DORMIDO: ${metodo} ${ruta} -> HTTP ${res.status}`)
      throw new DashboardApiError(MENSAJE_DORMIDO, { status: res.status, dormido: true })
    }
    const detalle = cuerpo && typeof cuerpo === 'object' && cuerpo.error ? cuerpo.error : `HTTP ${res.status}`
    throw new DashboardApiError(`El dashboard rechazó el cambio: ${detalle}`, { status: res.status, cuerpo })
  }
  return cuerpo
}

// Autoverificacion al arrancar: una lectura autenticada al dashboard. Dice en
// el log si el enlace sirve, SIN imprimir el token: si DASHBOARD_URL o
// MILO_SERVICE_TOKEN estan mal, las confirmaciones de Milo (Telegram y web)
// fallan, y antes eso solo se descubria al tocar Confirmar.
async function verificarEnlace() {
  const url = DASHBOARD_URL()
  let host = '(vacia)'
  try { host = url ? new URL(url).host : host } catch { host = '(invalida)' }
  if (!process.env.MILO_SERVICE_TOKEN) return { ok: false, estado: 'sin-token', host }
  try {
    await llamar('GET', '/api/categorias', { actor: 'verificacion' })
    return { ok: true, estado: 'ok', host }
  } catch (error) {
    if (error.status === 401) return { ok: false, estado: 'token-no-coincide', host }
    // No es una falla de configuracion: se sabra si el enlace sirve cuando
    // alguien lo abra. Las confirmaciones de Milo lo manejan (boton Despertar).
    if (error.dormido) return { ok: false, estado: 'dormido', host, detalle: `HTTP ${error.status}: el bot no puede despertarlo; despierta al abrirlo en un navegador` }
    return { ok: false, estado: 'sin-respuesta', host, detalle: String(error.message).slice(0, 160) }
  }
}

// ¿Esta despierto? Una lectura corta y autenticada. Se usa ANTES de aplicar un
// cambio (para no dejar a medias una accion de varios pasos) y para esperar a
// que despierte despues de que el usuario lo abre.
//   true  = contesto nuestra API (aunque sea con un error: 401, 500...); el
//           error de verdad lo dara la llamada real.
//   false = dormido, despertando (todavia no contesta) o inalcanzable.
async function estaDespierto({ timeoutMs = 8000 } = {}) {
  const token = process.env.MILO_SERVICE_TOKEN
  const url = DASHBOARD_URL()
  // Sin token o sin URL no hay como saber: que lo diga la llamada real.
  if (!token || (!/^https:\/\//.test(url) && !/^http:\/\/localhost(:\d+)?$/.test(url))) return true
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${url}/api/categorias`, {
      headers: { Authorization: `Bearer ${token}`, 'x-milo-actor': 'verificacion' },
      signal: controller.signal,
    })
    if (res.ok) return true
    let cuerpo = null
    try { cuerpo = JSON.parse(await res.text()) } catch { cuerpo = null }
    return !esDormido(res.status, cuerpo)
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

// La pagina que el USUARIO abre para despertarlo. Publica y sin token: la
// carga su navegador, no el bot. null si no hay una URL https configurada.
function urlParaDespertar() {
  const url = DASHBOARD_URL()
  return /^https:\/\//.test(url) ? `${url}/login` : null
}

module.exports = {
  isEnabled,
  llamar,
  verificarEnlace,
  estaDespierto,
  urlParaDespertar,
  DashboardApiError,
  MENSAJE_DORMIDO,
  _interno: { DASHBOARD_URL, TIMEOUT_MS, esDormido },
}
