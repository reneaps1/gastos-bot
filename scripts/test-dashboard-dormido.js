// El dashboard dormido contesta 429 al bot (src/dashboardApi.js). Sin red.
//
// El 2026-11-30 Rene confirmo "Iniciar Q40" y Milo contesto "El dashboard
// rechazó el cambio: HTTP 429". No lo rechazo nadie: el dashboard (plan free
// de Render) estaba dormido y Render le contesta 429 al bot SIN despertarlo.
// Paso mas de 30 veces en una semana y nadie lo vio, porque el mensaje decia
// "rechazó".
//
// Que se fija:
//   1. Un 429/502/503 que NO trae el JSON de error de nuestra API es "dormido",
//      no un rechazo. Uno que si lo trae es un rechazo de verdad.
//   2. estaDespierto() distingue dormido de despierto-con-error: un 401 o un
//      500 significan que el dashboard SI contesto.
//   3. La autoverificacion del arranque dice "dormido", no "sin-respuesta".
//   4. El boton de despertar es una URL publica, sin el token.

process.env.TZ = 'America/Mexico_City'
process.env.MILO_SERVICE_TOKEN = 'token-de-prueba'
process.env.DASHBOARD_URL = 'https://dashboard.ejemplo.com/'

const path = require('path')
const api = require(path.join(__dirname, '..', 'src', 'dashboardApi.js'))

let pass = 0, fail = 0
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  OK    ${label}`) }
  else { fail++; console.log(`  FALLA ${label}${extra !== undefined ? '  ->  ' + extra : ''}`) }
}

// El doble de fetch: contesta lo que diga `respuesta` y anota cada llamada.
const pedidos = []
let respuesta = { status: 200, body: '{}' }
global.fetch = async (url, opts = {}) => {
  pedidos.push({ url, headers: opts.headers || {} })
  if (respuesta.lanza) { const e = new Error(respuesta.lanza); e.name = respuesta.lanza; throw e }
  return { ok: respuesta.status >= 200 && respuesta.status < 300, status: respuesta.status, text: async () => respuesta.body }
}
const silencio = async fn => { const e = console.error; console.error = () => {}; try { return await fn() } finally { console.error = e } }
const intentar = () => silencio(() => api.llamar('PUT', '/api/quincenas/40', { body: { fechaInicio: '2026-11-30' }, actor: 'Rene' }).then(() => null, error => error))

async function main() {
  console.log('\n=== 1: un 429 de Render es "dormido", no un rechazo ===')
  respuesta = { status: 429, body: '' }
  let e = await intentar()
  check('429 sin cuerpo -> dormido', e?.dormido === true && e.status === 429, JSON.stringify({ dormido: e?.dormido, status: e?.status }))
  check('el mensaje ya no dice "rechazó el cambio: HTTP 429"', !/rechazó/.test(e.message) && /dormido/.test(e.message), e.message)
  respuesta = { status: 429, body: '<html><title>Just a moment...</title></html>' }
  check('429 con una pagina HTML -> dormido', (await intentar())?.dormido === true)
  respuesta = { status: 503, body: 'Service Unavailable' }
  check('503 del arranque en frio -> dormido', (await intentar())?.dormido === true)
  respuesta = { status: 502, body: '' }
  check('502 -> dormido', (await intentar())?.dormido === true)

  respuesta = { status: 409, body: '{"error":"Se traslapa con Q39"}' }
  e = await intentar()
  check('un rechazo de NUESTRA api sigue siendo un rechazo, con su motivo', e?.dormido === false && /rechazó el cambio: Se traslapa con Q39/.test(e.message), e?.message)
  respuesta = { status: 503, body: '{"error":"La base no responde"}' }
  e = await intentar()
  check('un 503 con el JSON de nuestra api NO es "dormido"', e?.dormido === false && /La base no responde/.test(e.message), e?.message)
  respuesta = { status: 500, body: '' }
  check('un 500 no es "dormido"', (await intentar())?.dormido === false)
  respuesta = { status: 200, body: '{"id":40}' }
  check('y lo normal sigue igual', (await api.llamar('PUT', '/api/quincenas/40', { body: {} }))?.id === 40)

  console.log('\n=== 2: estaDespierto() ===')
  const despierto = async r => { respuesta = r; return api.estaDespierto({ timeoutMs: 200 }) }
  check('200 -> despierto', (await despierto({ status: 200, body: '[]' })) === true)
  check('429 -> dormido', (await despierto({ status: 429, body: '' })) === false)
  check('503 sin JSON -> dormido', (await despierto({ status: 503, body: 'x' })) === false)
  check('401 -> despierto (contesto nuestra api; el error lo dara la llamada real)', (await despierto({ status: 401, body: '{"error":"No autenticado"}' })) === true)
  check('500 -> despierto', (await despierto({ status: 500, body: '' })) === true)
  check('no contesta a tiempo (todavia despertando) -> dormido', (await despierto({ lanza: 'AbortError' })) === false)
  const ultimo = pedidos.at(-1)
  check('pregunta con una lectura autenticada', ultimo.url === 'https://dashboard.ejemplo.com/api/categorias' && ultimo.headers.Authorization === 'Bearer token-de-prueba', JSON.stringify(ultimo))

  const antes = pedidos.length
  delete process.env.MILO_SERVICE_TOKEN
  check('sin token no adivina: deja que la llamada real lo diga', (await api.estaDespierto()) === true && pedidos.length === antes)
  process.env.MILO_SERVICE_TOKEN = 'token-de-prueba'

  console.log('\n=== 3: la autoverificacion del arranque ===')
  respuesta = { status: 429, body: '' }
  const v = await silencio(() => api.verificarEnlace())
  check('dormido se reporta como "dormido", no como "sin-respuesta"', v.ok === false && v.estado === 'dormido' && v.host === 'dashboard.ejemplo.com' && /navegador/.test(v.detalle), JSON.stringify(v))
  respuesta = { status: 401, body: '{"error":"No autenticado"}' }
  check('un token que no coincide sigue saliendo como tal', (await api.verificarEnlace()).estado === 'token-no-coincide')
  respuesta = { status: 200, body: '[]' }
  check('y despierto: ok', (await api.verificarEnlace()).estado === 'ok')

  console.log('\n=== 4: el boton de despertar ===')
  check('es la pagina publica de login, sin token', api.urlParaDespertar() === 'https://dashboard.ejemplo.com/login')
  process.env.DASHBOARD_URL = 'http://dashboard.ejemplo.com'
  check('sin https no hay boton', api.urlParaDespertar() === null)
  delete process.env.DASHBOARD_URL
  check('sin URL no hay boton', api.urlParaDespertar() === null)

  console.log(`\n${pass} pasaron, ${fail} fallaron`)
  process.exit(fail ? 1 : 0)
}

main().catch(error => { console.error(error); process.exit(1) })
