// Una sola fuente de verdad sobre "que cuenta como roto" en el bot de Telegram.
//
// SIN DEPENDENCIAS a proposito: lo consumen dos cosas muy distintas.
//   - scripts/watchdog-telegram.js, que corre en GitHub Actions con `fetch`
//     nativo y sin `npm install` (por eso nada de axios aqui).
//   - scripts/diagnose-telegram.js, el diagnostico manual.
// Si la interpretacion viviera duplicada en los dos, el diagnostico automatico
// y el manual podrian contradecirse justo cuando mas importa.
//
// Todo aqui es funcion pura: recibe los datos ya obtenidos y decide. Eso lo
// hace testeable sin red ni Postgres (scripts/test-watchdog.js).

// Un error de entrega mas viejo que esto ya no dice nada del estado actual:
// Telegram conserva last_error_message hasta que una entrega funciona, asi que
// sin ventana estariamos alertando por una caida que ya se resolvio.
const ERROR_WINDOW_MS = 60 * 60 * 1000

// Telegram encola lo que no puede entregar. Unos pocos son normales durante un
// arranque en frio del plan free; una pila sostenida significa que el webhook
// no esta aceptando nada.
const PENDING_THRESHOLD = 5

// La firma de "Render no logro despertar la instancia". La pone el borde de
// Render en la respuesta; el 503 NUNCA llega a la app, asi que no hay un solo
// log del servicio que lo explique. Visto el 2026-12-18, con los tres servicios
// contestando esto a la vez mientras el status page reportaba
// "Free services not spinning up".
const HIBERNATE_HEADER = 'hibernate-wake-error'

// La otra firma del borde (vista desde el 2026-12-19, siempre con un 429): Render
// ni siquiera intenta despertar el servicio porque esta limitando los arranques.
// No es un incidente ni un deploy roto. No hay documentacion publica de esta
// cabecera, asi que no se afirma cual es el limite.
const RATE_LIMIT_HEADER = 'hibernate-rate-limited'

// Fallos de entrega que se resuelven solos cuando el servicio despierta.
const TRANSITORIO = /429|50[0234]|Gateway|timeout|timed out/i

const STATUS_PAGE_URL = 'https://status.render.com'

// Una respuesta que el borde de Render contesto por no poder despertar el
// servicio. No es lo mismo que "el servicio esta roto": el plan gratuito lo
// duerme a los 15 min, asi que cada visita es un intento de despertarlo, y
// cuando Render falla en eso el codigo del repo no tiene nada que ver.
function noPudoDespertar(probe) {
  return fallaConCabecera(probe, HIBERNATE_HEADER) || limitadoPorRender(probe)
}

function limitadoPorRender(probe) {
  return fallaConCabecera(probe, RATE_LIMIT_HEADER)
}

function fallaConCabecera(probe, cabecera) {
  return !!probe && probe.ok === false && String(probe.renderRouting || '').includes(cabecera)
}

function problem(code, severity, message, hint) {
  return { code, severity, message, hint }
}

function describeDeliveryError(message) {
  if (/403/.test(message)) {
    return 'El app esta respondiendo 403: el secreto que Telegram guarda no coincide con TELEGRAM_WEBHOOK_SECRET del servicio. Re-registra el webhook.'
  }
  if (/40[14]/.test(message)) {
    return 'La URL del webhook ya no existe en ese servicio. Verifica que el servicio este desplegando el codigo correcto.'
  }
  if (/429/.test(message)) {
    return 'Render rechazo la entrega sin despertar el servicio (limita los arranques del plan gratuito). Telegram reintenta solo. La salida de fondo es un plan de pago, que no duerme.'
  }
  if (TRANSITORIO.test(message)) {
    return 'El servicio no contesto: esta caido, en crash loop, o tardo demasiado en despertar (plan free de Render).'
  }
  if (/resolve|DNS|SSL|certificate/i.test(message)) {
    return 'Telegram no pudo ni conectarse al host. Revisa que la URL registrada sea la real del servicio.'
  }
  return 'Revisa los logs del servicio que atiende el webhook.'
}

/**
 * @param {object} input
 * @param {object|null} input.webhookInfo  `result` de getWebhookInfo, o null si no se pudo consultar
 * @param {string|null} input.expectedUrl  URL que DEBE tener registrada el webhook
 * @param {{ok: boolean, status?: number, error?: string, data?: object, renderRouting?: string|null}|null} input.health  resultado de GET /health (incluye el cuerpo, para ver el estado de la base, y la cabecera x-render-routing)
 * @param {object|null} input.status  payload de GET /telegram/status
 * @param {{ok: boolean, status?: number|string}|null} input.me  resultado de getMe
 * @param {{ok: boolean, status?: number|string, error?: string, renderRouting?: string|null}|null} input.dashboard  lectura de una ruta publica del dashboard, o null si no se vigila
 * @param {{name: string, url: string, since?: string|null}|null} input.platformIncident  incidente abierto en status.render.com, si se pudo confirmar
 * @param {boolean} input.watchdogHasSecret  si quien llama tiene TELEGRAM_WEBHOOK_SECRET
 * @param {number} input.now  epoch ms (inyectable para pruebas)
 * @returns {{ok: boolean, problems: Array, heal: {url: string}|null}}
 */
function evaluate({ webhookInfo = null, expectedUrl = null, health = null, status = null, me = null, dashboard = null, platformIncident = null, watchdogHasSecret = true, persistentQueue = false, now = Date.now() } = {}) {
  const problems = []
  let heal = null

  // 0. Es Render o somos nosotros? Se decide ANTES que nada porque cambia la
  //    lectura de todo lo demas: con la plataforma caida, el error de entrega de
  //    Telegram y el /health que no responde son CONSECUENCIAS, no pistas.
  //    Mandarlas igual haria que el aviso contradiga su propio titulo y que Rene
  //    se vaya a buscar un deploy fallido que no existe.
  const servicioNoDespierta = noPudoDespertar(health)
  const dashboardNoDespierta = noPudoDespertar(dashboard)
  const servicioLimitado = limitadoPorRender(health)
  const dashboardLimitado = limitadoPorRender(dashboard)

  if (servicioLimitado || dashboardLimitado) {
    const afectados = []
    if (servicioLimitado) afectados.push('el bot')
    if (dashboardLimitado) afectados.push('el dashboard')
    problems.push(problem(
      'PLATFORM_RATE_LIMITED',
      'ERROR',
      `Render esta limitando los arranques del plan gratuito y no despierta ${afectados.join(' ni ')}. NO ES EL CODIGO: el 429 lo contesta Render y la peticion ni siquiera llega a la app`,
      'Suele pasar solo en minutos y Telegram reintenta los mensajes. Si se repite, la salida de fondo es un plan de pago, que no duerme el servicio.',
    ))
  }

  const servicioCaidoPorRender = servicioNoDespierta && !servicioLimitado
  const dashboardCaidoPorRender = dashboardNoDespierta && !dashboardLimitado

  if (servicioCaidoPorRender || dashboardCaidoPorRender) {
    const afectados = []
    if (servicioCaidoPorRender) afectados.push('el bot')
    if (dashboardCaidoPorRender) afectados.push('el dashboard')
    // Un solo aviso aunque sean los dos: es una sola causa.
    problems.push(problem(
      'PLATFORM_OUTAGE',
      'ERROR',
      `Render no logra despertar ${afectados.join(' y ')} (plan gratuito). NO ES EL CODIGO: el 503 lo contesta Render y la peticion ni siquiera llega a la app`
        + (platformIncident ? `. Incidente abierto en Render: ${platformIncident.name}` : ''),
      platformIncident
        ? `Confirmado en ${platformIncident.url}. No hay nada que arreglar en el repo: vuelve solo cuando Render lo resuelva.`
        : `Revisa ${STATUS_PAGE_URL}. Si varios servicios gratuitos contestan lo mismo, es de plataforma y no hay nada que arreglar en el repo. La salida de fondo es un plan de pago, que no duerme el servicio.`,
    ))
  }

  // 1. Token. Solo 401/404 los contesta Telegram; cualquier otro fallo es de
  //    red del que corre el chequeo y no acusa al token.
  if (me && !me.ok) {
    if (me.status === 401 || me.status === 404) {
      problems.push(problem(
        'TOKEN_INVALID',
        'ERROR',
        `Telegram rechaza el token (${me.status})`,
        'El token fue revocado o cambiado. Genera uno nuevo en @BotFather y actualizalo en Render.',
      ))
    } else {
      problems.push(problem(
        'TELEGRAM_UNREACHABLE',
        'WARN',
        `No se pudo consultar la API de Telegram (${me.status})`,
        'Problema de red del watchdog, no necesariamente del bot. Si se repite, revisa api.telegram.org.',
      ))
    }
  }

  // 2. Webhook registrado.
  if (webhookInfo) {
    if (!webhookInfo.url) {
      problems.push(problem(
        'WEBHOOK_MISSING',
        'ERROR',
        'Telegram no tiene ningun webhook registrado: no hay a donde entregar los mensajes',
        'Se re-registra solo si hay una URL esperada configurada.',
      ))
      if (expectedUrl) heal = { url: expectedUrl }
    } else if (expectedUrl && webhookInfo.url !== expectedUrl) {
      problems.push(problem(
        'WEBHOOK_URL_MISMATCH',
        'ERROR',
        `El webhook apunta a ${webhookInfo.url} en vez de ${expectedUrl}`,
        'Otra instancia se lo llevo, o alguien corrio setWebhook a mano. Se reapunta solo.',
      ))
      heal = { url: expectedUrl }
    }

    const lastError = String(webhookInfo.last_error_message || '')
    const pendientes = Number(webhookInfo.pending_update_count || 0)
    if (lastError) {
      const errorAt = webhookInfo.last_error_date ? webhookInfo.last_error_date * 1000 : null
      const reciente = errorAt === null || now - errorAt < ERROR_WINDOW_MS
      // Arranque en frio del plan free (visto el 2026-11-01/02): Render duerme
      // el servicio a los 15 min sin trafico; el primer intento de Telegram se
      // corta ("Read timeout expired") mientras despierta, Telegram reintenta
      // y el mensaje SI llega. Ese error transitorio, con la cola vacia (ya se
      // entrego todo) y el servicio respondiendo ahora, no es una caida: antes
      // mandaba una alarma falsa al chat cada vez que el bot dormia. Un 403/404
      // (configuracion), una cola atorada o el servicio caido siguen alertando.
      const transitorio = TRANSITORIO.test(lastError)
      const yaSeRecupero = transitorio && pendientes === 0 && health != null && health.ok === true
      // Con la plataforma caida este error ya quedo explicado arriba, y su
      // pista ("deploy fallido, crash loop") mandaria a buscar donde no es.
      // La cola de mensajes SI se sigue reportando: dice cuantos esperan.
      // Se ata a `servicioNoDespierta`, no al dashboard: este error habla
      // del BOT. Si el que Render no despierta es solo el dashboard, un 502 de
      // entrega del bot sigue siendo una pista legitima y se reporta.
      const esConsecuenciaDeLaPlataforma = servicioNoDespierta && transitorio
      if (reciente && !yaSeRecupero && !esConsecuenciaDeLaPlataforma) {
        problems.push(problem(
          'WEBHOOK_DELIVERY_ERROR',
          'ERROR',
          `Telegram no pudo entregar: ${lastError}`,
          describeDeliveryError(lastError),
        ))
      }
    }

    const pending = pendientes
    if (pending > PENDING_THRESHOLD || (persistentQueue && pending > 0)) {
      problems.push(problem(
        'WEBHOOK_PENDING_BACKLOG',
        persistentQueue ? 'ERROR' : 'WARN',
        `Mensajes pendientes de entrega: ${pending}`,
        'Se entregan solos en cuanto el webhook vuelva a responder 200.',
      ))
    }
  }

  // 3. El servicio responde. Si Render no pudo despertarlo, ya se dijo arriba
  //    con el nombre correcto del culpable; repetirlo como SERVICE_DOWN seria
  //    acusar al deploy.
  if (health && !health.ok && !servicioNoDespierta) {
    problems.push(problem(
      'SERVICE_DOWN',
      'ERROR',
      `El servicio no responde en /health (${health.status || health.error || 'sin respuesta'})`,
      'Deploy fallido, crash loop, o servicio suspendido. Revisa Render: Events y Logs.',
    ))
  }

  // 3b. El servicio responde pero su base de datos no.
  //
  // El caso del 2026-10-26: /health decia "ok" con Postgres caido, el watchdog
  // daba verde y el bot se comia los mensajes de WhatsApp en silencio. El
  // servicio estaba vivo y no podia guardar nada: /health no consultaba la
  // base, asi que nadie miraba donde estaba el problema.
  if (health && health.ok && health.data && health.data.database) {
    if (health.data.database.ok === false) {
      problems.push(problem(
        'DATABASE_UNREACHABLE',
        'ERROR',
        `El servicio responde pero no puede leer la base de datos: ${health.data.database.error || 'sin detalle'}`,
        'El bot guarda todo en Postgres: sin base no registra nada y el usuario se queda sin confirmacion. Revisa el DATABASE_URL de cada servicio y el estado de gastos-db en Render.',
      ))
    }
  }

  // 3c. El servicio responde pero DeepSeek no. Es el unico modelo desde el
  //     2026-11-04: sin el, Milo solo contesta lo que tenga plantilla y el
  //     resto es "No pude contestar". Se avisa para no repetir el caso de
  //     Gemini, que fallo con 404 durante dias sin que nadie lo viera.
  if (health && health.ok && health.data && health.data.ai && health.data.ai.ok === false) {
    problems.push(problem(
      'AI_PROVIDER_DOWN',
      'ERROR',
      `DeepSeek no responde: ${health.data.ai.error || 'sin detalle'}`,
      'Revisa DEEPSEEK_API_KEY y DEEPSEEK_MODEL en el Environment del servicio, y el saldo de la cuenta de DeepSeek. Los gastos se siguen registrando; las preguntas a Milo fallan.',
    ))
  }

  // 3d. El dashboard. El watchdog nacio vigilando solo el bot, pero las dos
  //     veces que Rene vio el sistema caido el 2026-12-18 lo que se le cayo fue
  //     el dashboard: es lo que abre. Se vigila solo si hay una URL configurada,
  //     asi que sin el secret el watchdog se comporta igual que antes.
  if (dashboard && !dashboard.ok && !dashboardNoDespierta) {
    problems.push(problem(
      'DASHBOARD_DOWN',
      'ERROR',
      `El dashboard no responde (${dashboard.status || dashboard.error || 'sin respuesta'})`,
      'Los gastos por Telegram se siguen registrando (el bot escribe directo en Postgres), pero el boton Confirmar de Milo falla y la web no abre. Revisa Render: Events y Logs de gastos-dashboard.',
    ))
  }

  // 4. El servicio responde pero esta mal configurado. Este bloque cubre el
  //    caso mas traicionero: todo "verde" y aun asi el bot ignora todo.
  if (status) {
    if (status.allowedChatIdCount === 0) {
      problems.push(problem(
        'SERVICE_MISCONFIGURED',
        'ERROR',
        'TELEGRAM_ALLOWED_CHAT_IDS esta vacia en el servicio: la lista blanca es fail-closed y descarta TODOS los mensajes en silencio',
        'Pon el id del grupo (negativo) en el Environment del servicio.',
      ))
    }
    if (status.tokenConfigured === false) {
      problems.push(problem(
        'SERVICE_MISCONFIGURED',
        'ERROR',
        'El servicio no tiene TELEGRAM_BOT_TOKEN: nunca registra el webhook ni puede responder',
        'Configura TELEGRAM_BOT_TOKEN en el Environment del servicio.',
      ))
    }
    if (status.registersWebhook === false) {
      problems.push(problem(
        'SERVICE_NOT_OWNER',
        'WARN',
        'El servicio tiene TELEGRAM_REGISTER_WEBHOOK=false: no reclama el webhook',
        'Correcto si este NO es el servicio de Telegram. Si si lo es, quita esa variable.',
      ))
    }

    // Reparar no debe poder dejar al bot PEOR de como estaba.
    //
    // El watchdog repara llamando setWebhook. Si el servicio exige un secreto y
    // quien repara no lo tiene, ese setWebhook iria sin `secret_token`, lo que
    // BORRA el secreto guardado en Telegram. El app lo seguiria exigiendo y
    // contestaria 403 a todos los updates: el bot se queda mudo, y por una
    // "reparacion". Mejor dejar el webhook mal apuntado y avisar.
    if (status.secretConfigured === true && !watchdogHasSecret) {
      problems.push(problem(
        'WATCHDOG_SECRET_MISSING',
        'WARN',
        'El servicio exige TELEGRAM_WEBHOOK_SECRET pero quien vigila no lo tiene',
        'Agrega TELEGRAM_WEBHOOK_SECRET (el mismo valor que tiene el servicio) a los secrets de Actions en GitHub. Mientras falte, el webhook no se repara solo: hacerlo borraria el secreto en Telegram y dejaria al bot mudo.',
      ))
      heal = null
    }
  }

  return { ok: problems.length === 0, problems, heal }
}

function hasErrors(problems) {
  return problems.some(p => p.severity === 'ERROR')
}

// Mensaje corto para mandar al chat de Telegram. Sin Markdown a proposito: el
// texto trae URLs y mensajes de error de terceros que rompen el parser.
function formatAlert({ problems, healed = null, serviceName = 'el bot' }) {
  // El titulo importa tanto como el detalle. "Milo no esta respondiendo" ante una
  // caida de Render manda a Rene a revisar su propio codigo; lo primero que
  // necesita saber es que no es suyo.
  const esPlataforma = problems.some(p => p.code === 'PLATFORM_OUTAGE')
  const esLimite = problems.some(p => p.code === 'PLATFORM_RATE_LIMITED')
  const titulo = esPlataforma
    ? 'Caida de Render, no de tu sistema'
    : esLimite ? 'Render no esta despertando tus servicios'
    : `Milo no esta respondiendo (${serviceName})`
  const lines = [titulo, '']

  for (const p of problems) {
    lines.push(`- ${p.message}`)
    if (p.hint) lines.push(`  ${p.hint}`)
  }

  if (healed) {
    lines.push('', `Ya reapunte el webhook a ${healed.url}. Si el servicio esta vivo, deberia volver solo.`)
  }

  return lines.join('\n')
}

module.exports = { evaluate, hasErrors, formatAlert, describeDeliveryError, noPudoDespertar, limitadoPorRender, ERROR_WINDOW_MS, PENDING_THRESHOLD, HIBERNATE_HEADER, STATUS_PAGE_URL }
