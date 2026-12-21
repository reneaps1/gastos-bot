// Pruebas de la logica del watchdog (src/telegramHealth.js), sin red.
//
// evaluate() es la que decide si Milo esta caido, si se puede reparar solo y
// que decirle a Rene. Un falso negativo aqui son horas de silencio como las del
// 2026-09-12; un falso positivo es una alerta cada 30 minutos sin razon. Por eso
// cada codigo tiene su caso, y tambien lo tienen los casos que NO deben alertar.

const { evaluate, hasErrors, formatAlert } = require('../src/telegramHealth')

let pass = 0, fail = 0
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  OK    ${label}`) }
  else { fail++; console.log(`  FALLA ${label}${extra !== undefined ? '  ->  ' + extra : ''}`) }
}

const URL_OK = 'https://milo.onrender.com/telegram/webhook'
const AHORA = Date.parse('2026-09-12T21:00:00Z')
const haceMinutos = m => Math.floor((AHORA - m * 60000) / 1000)

function codigos(veredicto) {
  return veredicto.problems.map(p => p.code).sort()
}

// Un servicio sano, para usarlo de base y variar una cosa a la vez.
const SANO = {
  webhookInfo: { url: URL_OK, pending_update_count: 0 },
  expectedUrl: URL_OK,
  health: { ok: true, status: 200 },
  status: { allowedChatIdCount: 1, tokenConfigured: true, secretConfigured: true, registersWebhook: true, urlMatchesExpected: true },
  me: { ok: true },
  now: AHORA,
}

console.log('\n=== A: todo sano no alerta ===')
const a = evaluate(SANO)
check('ok = true', a.ok === true, JSON.stringify(codigos(a)))
check('sin problemas', a.problems.length === 0, JSON.stringify(a.problems))
check('sin reparacion pendiente', a.heal === null, JSON.stringify(a.heal))
const one = { ...SANO, webhookInfo: { url: URL_OK, pending_update_count: 1 } }
check('una entrega en curso no alarma', evaluate(one).ok)
check('una cola pequeña sostenida alerta', hasErrors(evaluate({ ...one, persistentQueue:true }).problems))
check('la cola vacía queda sana', evaluate({ ...SANO, persistentQueue:true }).ok)

const { current } = require('../src/telegramBootstrap')
const done = { migration_name:'uno', finished_at:new Date(), rolled_back_at:null }
check('arranque rápido solo con migraciones completas', current(['uno'], [done]))
check('migración pendiente requiere CLI', !current(['uno','dos'], [done]))
check('fallo sin resolver requiere CLI', !current(['uno'], [done,{...done,finished_at:null}]))

console.log('\n=== B: webhook apuntando a otro lado se detecta y se repara ===')
const b = evaluate({ ...SANO, webhookInfo: { url: 'https://otro.onrender.com/telegram/webhook', pending_update_count: 0 } })
check('detecta WEBHOOK_URL_MISMATCH', codigos(b).includes('WEBHOOK_URL_MISMATCH'), JSON.stringify(codigos(b)))
check('propone reapuntar a la URL correcta', b.heal?.url === URL_OK, JSON.stringify(b.heal))
check('es ERROR', hasErrors(b.problems) === true)

console.log('\n=== C: sin webhook registrado ===')
const c = evaluate({ ...SANO, webhookInfo: { url: '', pending_update_count: 0 } })
check('detecta WEBHOOK_MISSING', codigos(c).includes('WEBHOOK_MISSING'), JSON.stringify(codigos(c)))
check('propone registrarlo', c.heal?.url === URL_OK, JSON.stringify(c.heal))

console.log('\n=== D: el servicio no responde (el caso del 2026-09-12) ===')
const d = evaluate({
  ...SANO,
  health: { ok: false, status: 'timeout' },
  status: null,
  webhookInfo: {
    url: URL_OK,
    pending_update_count: 14,
    last_error_message: 'Wrong response from the webhook: 502 Bad Gateway',
    last_error_date: haceMinutos(5),
  },
})
check('detecta SERVICE_DOWN', codigos(d).includes('SERVICE_DOWN'), JSON.stringify(codigos(d)))
check('detecta WEBHOOK_DELIVERY_ERROR', codigos(d).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(d)))
check('detecta la cola de mensajes', codigos(d).includes('WEBHOOK_PENDING_BACKLOG'), JSON.stringify(codigos(d)))
check('NO intenta repararlo solo', d.heal === null, JSON.stringify(d.heal))
const pistaD = d.problems.find(p => p.code === 'WEBHOOK_DELIVERY_ERROR')?.hint || ''
check('la pista habla de servicio caido', /caido|crash loop|despertar/i.test(pistaD), pistaD)

console.log('\n=== E: 403 apunta al secreto del webhook, no al servicio ===')
const e = evaluate({
  ...SANO,
  webhookInfo: {
    url: URL_OK,
    pending_update_count: 0,
    last_error_message: 'Wrong response from the webhook: 403 Forbidden',
    last_error_date: haceMinutos(2),
  },
})
const pistaE = e.problems.find(p => p.code === 'WEBHOOK_DELIVERY_ERROR')?.hint || ''
check('la pista menciona el secreto', /secreto|SECRET/i.test(pistaE), pistaE)

console.log('\n=== F: un error viejo ya no alerta ===')
// Telegram conserva last_error_message hasta que una entrega funciona. Sin
// ventana de tiempo, una caida resuelta ayer alertaria para siempre.
const f = evaluate({
  ...SANO,
  webhookInfo: {
    url: URL_OK,
    pending_update_count: 0,
    last_error_message: 'Wrong response from the webhook: 502 Bad Gateway',
    last_error_date: haceMinutos(180),
  },
})
check('ok = true con error de hace 3 horas', f.ok === true, JSON.stringify(codigos(f)))

console.log('\n=== F2: timeout del arranque en frio ya recuperado NO alerta ===')
// El caso real del 2026-11-01/02: Render durmio el servicio, el primer intento
// de Telegram se corto con "Read timeout expired", Telegram reintento y el
// mensaje llego. Cola vacia y /health en 200: nada que avisar.
const f2 = evaluate({
  ...SANO,
  webhookInfo: { url: URL_OK, pending_update_count: 0, last_error_message: 'Read timeout expired', last_error_date: haceMinutos(10) },
})
check('ok = true', f2.ok === true, JSON.stringify(codigos(f2)))
const f3 = evaluate({
  ...SANO,
  webhookInfo: { url: URL_OK, pending_update_count: 0, last_error_message: 'Wrong response from the webhook: 502 Bad Gateway', last_error_date: haceMinutos(10) },
})
check('un 502 del arranque, ya recuperado, tampoco', f3.ok === true, JSON.stringify(codigos(f3)))
const f4 = evaluate({
  ...SANO,
  webhookInfo: { url: URL_OK, pending_update_count: 3, last_error_message: 'Read timeout expired', last_error_date: haceMinutos(10) },
})
check('pero si quedan mensajes encolados, SI alerta', codigos(f4).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(f4)))
const f5 = evaluate({
  ...SANO,
  health: { ok: false, status: 503 },
  webhookInfo: { url: URL_OK, pending_update_count: 0, last_error_message: 'Read timeout expired', last_error_date: haceMinutos(10) },
})
check('y si el servicio no responde ahora, SI alerta', codigos(f5).includes('WEBHOOK_DELIVERY_ERROR') && hasErrors(f5.problems), JSON.stringify(codigos(f5)))
const f6 = evaluate({
  ...SANO,
  webhookInfo: { url: URL_OK, pending_update_count: 0, last_error_message: 'Wrong response from the webhook: 403 Forbidden', last_error_date: haceMinutos(10) },
})
check('un 403 (configuracion) SIEMPRE alerta, aunque la cola este vacia', codigos(f6).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(f6)))

console.log('\n=== G: servicio arriba pero con la lista blanca vacia ===')
// El caso traicionero: /health responde 200 y aun asi el bot ignora todo.
const g = evaluate({ ...SANO, status: { ...SANO.status, allowedChatIdCount: 0 } })
check('detecta SERVICE_MISCONFIGURED', codigos(g).includes('SERVICE_MISCONFIGURED'), JSON.stringify(codigos(g)))
check('es ERROR', hasErrors(g.problems) === true)

console.log('\n=== H: servicio sin token ===')
const h = evaluate({ ...SANO, status: { ...SANO.status, tokenConfigured: false } })
check('detecta SERVICE_MISCONFIGURED', codigos(h).includes('SERVICE_MISCONFIGURED'), JSON.stringify(codigos(h)))

console.log('\n=== I: token revocado vs. watchdog sin red ===')
const i1 = evaluate({ ...SANO, me: { ok: false, status: 401 } })
check('401 de Telegram = TOKEN_INVALID (ERROR)', codigos(i1).includes('TOKEN_INVALID') && hasErrors(i1.problems), JSON.stringify(codigos(i1)))
const i2 = evaluate({ ...SANO, me: { ok: false, status: 'network' } })
check('fallo de red = TELEGRAM_UNREACHABLE (WARN, no acusa al token)', codigos(i2).includes('TELEGRAM_UNREACHABLE') && !hasErrors(i2.problems), JSON.stringify(codigos(i2)))

console.log('\n=== J: el servicio que NO es dueño del webhook solo avisa, no es error ===')
const j = evaluate({ ...SANO, status: { ...SANO.status, registersWebhook: false } })
check('detecta SERVICE_NOT_OWNER', codigos(j).includes('SERVICE_NOT_OWNER'), JSON.stringify(codigos(j)))
check('es WARN, no ERROR', hasErrors(j.problems) === false, JSON.stringify(j.problems))

console.log('\n=== K: sin datos del servicio el webhook solo ya delata la caida ===')
// Si no hay TELEGRAM_SERVICE_URL configurada, health y status llegan en null.
const k = evaluate({
  webhookInfo: { url: URL_OK, pending_update_count: 30, last_error_message: 'Connection timed out', last_error_date: haceMinutos(3) },
  expectedUrl: URL_OK,
  me: { ok: true },
  now: AHORA,
})
check('sigue detectando el problema', codigos(k).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(k)))
check('no truena con health/status en null', k.problems.length >= 1)

console.log('\n=== M: con el secreto en ambos lados, repara normal ===')
const m = evaluate({
  ...SANO,
  webhookInfo: { url: 'https://otro.onrender.com/telegram/webhook', pending_update_count: 0 },
  status: { ...SANO.status, secretConfigured: true },
  watchdogHasSecret: true,
})
check('detecta el webhook mal apuntado', codigos(m).includes('WEBHOOK_URL_MISMATCH'), JSON.stringify(codigos(m)))
check('SI propone repararlo', m.heal?.url === URL_OK, JSON.stringify(m.heal))
check('sin aviso de secreto faltante', !codigos(m).includes('WATCHDOG_SECRET_MISSING'), JSON.stringify(codigos(m)))

console.log('\n=== N: el servicio exige secreto y el watchdog no lo tiene -> NO repara ===')
// Un setWebhook sin secret_token borraria el secreto en Telegram y el app
// contestaria 403 a todo. Reparar no debe poder dejar al bot peor.
const n = evaluate({
  ...SANO,
  webhookInfo: { url: 'https://otro.onrender.com/telegram/webhook', pending_update_count: 0 },
  status: { ...SANO.status, secretConfigured: true },
  watchdogHasSecret: false,
})
check('sigue detectando el webhook mal apuntado', codigos(n).includes('WEBHOOK_URL_MISMATCH'), JSON.stringify(codigos(n)))
check('avisa WATCHDOG_SECRET_MISSING', codigos(n).includes('WATCHDOG_SECRET_MISSING'), JSON.stringify(codigos(n)))
check('NO repara: heal anulado', n.heal === null, JSON.stringify(n.heal))
const pistaN = n.problems.find(p => p.code === 'WATCHDOG_SECRET_MISSING')?.hint || ''
check('la pista dice que se agregue a los secrets de GitHub', /GitHub/.test(pistaN), pistaN)

console.log('\n=== O: sin secreto en el servicio, el watchdog repara aunque no tenga secreto ===')
const o = evaluate({
  ...SANO,
  webhookInfo: { url: 'https://otro.onrender.com/telegram/webhook', pending_update_count: 0 },
  status: { ...SANO.status, secretConfigured: false },
  watchdogHasSecret: false,
})
check('repara normal', o.heal?.url === URL_OK, JSON.stringify(o.heal))
check('sin aviso de secreto', !codigos(o).includes('WATCHDOG_SECRET_MISSING'), JSON.stringify(codigos(o)))

console.log('\n=== P: el servicio responde pero su base de datos NO (el caso del 2026-10-26) ===')
// El watchdog daba verde con Postgres caido: /health decia "ok" sin consultar
// la base, el bot se comia los mensajes en silencio y nadie se enteraba. Ahora
// /health reporta el estado de la base y el watchdog lo ve.
const p1 = evaluate({
  ...SANO,
  health: { ok: true, status: 200, data: { status: 'degraded', database: { ok: false, error: 'Connection refused' } } },
})
check('detecta DATABASE_UNREACHABLE', codigos(p1).includes('DATABASE_UNREACHABLE'), JSON.stringify(codigos(p1)))
check('es ERROR', hasErrors(p1.problems) === true, JSON.stringify(p1.problems))
check('no lo confunde con el servicio caido', !codigos(p1).includes('SERVICE_DOWN'), JSON.stringify(codigos(p1)))
check('el mensaje menciona el error de la base', p1.problems.find(x => x.code === 'DATABASE_UNREACHABLE')?.message.includes('Connection refused'), JSON.stringify(p1.problems))
check('la pista dice que revisar el DATABASE_URL', /DATABASE_URL/.test(p1.problems.find(x => x.code === 'DATABASE_UNREACHABLE')?.hint || ''), JSON.stringify(p1.problems))

console.log('\n=== Q: base de datos sana = no alerta ===')
const q1 = evaluate({
  ...SANO,
  health: { ok: true, status: 200, data: { status: 'ok', database: { ok: true, error: null } } },
})
check('sin problemas', q1.problems.length === 0, JSON.stringify(codigos(q1)))
check('ok = true', q1.ok === true)

console.log('\n=== R: /health viejo, sin el campo database, no dispara la alerta ===')
// Un despliegue viejo (sin el campo) no debe generar falsos positivos.
const r1 = evaluate({ ...SANO, health: { ok: true, status: 200, data: { status: 'ok' } } })
check('sin problemas', r1.problems.length === 0, JSON.stringify(codigos(r1)))

console.log('\n=== S: DeepSeek caido (unico modelo desde el 2026-11-04) ===')
// Gemini fallo con 404 durante dias sin que nadie lo viera. DeepSeek no puede
// caerse en silencio: /health trae ai.ok y el watchdog avisa.
const s1 = evaluate({
  ...SANO,
  health: { ok: true, status: 200, data: { status: 'ok', database: { ok: true }, ai: { ok: false, error: '401: Authentication Fails' } } },
})
check('detecta AI_PROVIDER_DOWN', codigos(s1).includes('AI_PROVIDER_DOWN'), JSON.stringify(codigos(s1)))
check('es ERROR (avisa al chat)', hasErrors(s1.problems) === true, JSON.stringify(s1.problems))
check('el mensaje trae el error de DeepSeek', s1.problems.find(x => x.code === 'AI_PROVIDER_DOWN')?.message.includes('401'), JSON.stringify(s1.problems))
check('la pista dice que revisar DEEPSEEK_API_KEY', /DEEPSEEK_API_KEY/.test(s1.problems.find(x => x.code === 'AI_PROVIDER_DOWN')?.hint || ''))
const s2 = evaluate({ ...SANO, health: { ok: true, status: 200, data: { status: 'ok', database: { ok: true }, ai: { ok: true, error: null } } } })
check('DeepSeek sano = sin problemas', s2.problems.length === 0, JSON.stringify(codigos(s2)))
const s3 = evaluate({ ...SANO, health: { ok: false, status: 502, data: { ai: { ok: false } } } })
check('servicio caido: avisa SERVICE_DOWN, no AI_PROVIDER_DOWN', !codigos(s3).includes('AI_PROVIDER_DOWN'), JSON.stringify(codigos(s3)))

console.log('\n=== T: Render no despierta el servicio != mi codigo esta roto (2026-12-18) ===')
// Los tres servicios contestaron 503 con `x-render-routing: hibernate-wake-error`
// durante horas. Ese 503 lo da el borde de Render y NUNCA llega a la app, asi que
// no hay un solo log del servicio que lo explique. Llamarlo SERVICE_DOWN manda a
// Rene a buscar un deploy fallido que no existe.
const INCIDENTE = { name: 'Free services not spinning up', url: 'https://stspg.io/abc', since: '2026-12-18T17:31:56Z' }
const t1 = evaluate({
  ...SANO,
  health: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' },
  status: null,
  platformIncident: INCIDENTE,
})
check('detecta PLATFORM_OUTAGE', codigos(t1).includes('PLATFORM_OUTAGE'), JSON.stringify(codigos(t1)))
check('NO lo llama SERVICE_DOWN', !codigos(t1).includes('SERVICE_DOWN'), JSON.stringify(codigos(t1)))
check('es ERROR (avisa al chat)', hasErrors(t1.problems) === true, JSON.stringify(t1.problems))
const msgT1 = t1.problems.find(x => x.code === 'PLATFORM_OUTAGE')?.message || ''
check('dice con todas sus letras que no es el codigo', /NO ES EL CODIGO/.test(msgT1), msgT1)
check('nombra el incidente de Render', msgT1.includes('Free services not spinning up'), msgT1)
check('la pista lleva al incidente', (t1.problems.find(x => x.code === 'PLATFORM_OUTAGE')?.hint || '').includes('https://stspg.io/abc'))
check('NO propone reparar nada', t1.heal === null, JSON.stringify(t1.heal))

// Sin confirmacion del status page el aviso sale igual: la cabecera ya es
// evidencia suficiente. Lo que no puede pasar es que el watchdog se calle porque
// status.render.com no contesto.
const t2 = evaluate({
  ...SANO,
  health: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' },
  status: null,
  platformIncident: null,
})
check('sin status page, sigue avisando', codigos(t2).includes('PLATFORM_OUTAGE'), JSON.stringify(codigos(t2)))
const hintT2 = t2.problems.find(x => x.code === 'PLATFORM_OUTAGE')?.hint || ''
check('manda a revisar el status page', hintT2.includes('status.render.com'), hintT2)
check('y menciona el plan de pago como salida de fondo', /plan de pago/.test(hintT2), hintT2)

// La contraparte, que es la que protege de romper el diagnostico de siempre: un
// 503 SIN esa cabecera sigue siendo nuestro problema.
const t3 = evaluate({ ...SANO, health: { ok: false, status: 503 }, status: null })
check('un 503 sin la cabecera sigue siendo SERVICE_DOWN', codigos(t3).includes('SERVICE_DOWN'), JSON.stringify(codigos(t3)))
check('y no se disfraza de caida de Render', !codigos(t3).includes('PLATFORM_OUTAGE'), JSON.stringify(codigos(t3)))
const t4 = evaluate({ ...SANO, health: { ok: false, status: 'timeout', renderRouting: null }, status: null })
check('un timeout tampoco es caida de plataforma', !codigos(t4).includes('PLATFORM_OUTAGE'), JSON.stringify(codigos(t4)))

console.log('\n=== U: con la plataforma caida, el aviso no se contradice a si mismo ===')
// El error de entrega de Telegram es CONSECUENCIA de que Render no despierte el
// servicio, y su pista ("deploy fallido, crash loop") apunta al lugar equivocado.
// La cola de mensajes si se reporta: dice cuantos estan esperando.
const u1 = evaluate({
  ...SANO,
  health: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' },
  status: null,
  platformIncident: INCIDENTE,
  webhookInfo: {
    url: URL_OK,
    pending_update_count: 12,
    last_error_message: 'Wrong response from the webhook: 503 Service Unavailable',
    last_error_date: haceMinutos(4),
  },
})
check('no repite el error de entrega', !codigos(u1).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(u1)))
check('pero SI reporta la cola', codigos(u1).includes('WEBHOOK_PENDING_BACKLOG'), JSON.stringify(codigos(u1)))

// Un 403 es configuracion nuestra, no consecuencia de Render: ese no se calla
// nunca, o una caida de plataforma taparia un secreto desfasado.
const u2 = evaluate({
  ...SANO,
  health: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' },
  status: null,
  platformIncident: INCIDENTE,
  webhookInfo: {
    url: URL_OK,
    pending_update_count: 0,
    last_error_message: 'Wrong response from the webhook: 403 Forbidden',
    last_error_date: haceMinutos(4),
  },
})
check('un 403 sigue reportandose durante la caida', codigos(u2).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(u2)))

// Y el recorte del recorte: si el que Render no despierta es SOLO el dashboard,
// un error de entrega del bot sigue siendo una pista legitima. Callarlo porque
// "hay una caida de plataforma" taparia una caida real del bot.
const u3 = evaluate({
  ...SANO,
  dashboard: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' },
  platformIncident: INCIDENTE,
  health: { ok: false, status: 502 },
  status: null,
  webhookInfo: {
    url: URL_OK,
    pending_update_count: 9,
    last_error_message: 'Wrong response from the webhook: 502 Bad Gateway',
    last_error_date: haceMinutos(3),
  },
})
check('dashboard caido por Render NO calla el error del bot', codigos(u3).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(u3)))
check('y el bot si se reporta como SERVICE_DOWN', codigos(u3).includes('SERVICE_DOWN'), JSON.stringify(codigos(u3)))

console.log('\n=== V: el dashboard tambien se vigila ===')
// El watchdog nacio mirando solo al bot. Las dos veces que Rene vio "el sistema
// caido" el 2026-12-18, lo que se le cayo fue el dashboard.
const v1 = evaluate({ ...SANO, dashboard: { ok: false, status: 502 } })
check('detecta DASHBOARD_DOWN', codigos(v1).includes('DASHBOARD_DOWN'), JSON.stringify(codigos(v1)))
check('es ERROR', hasErrors(v1.problems) === true, JSON.stringify(v1.problems))
check('con el bot sano, es el UNICO aviso', codigos(v1).length === 1, JSON.stringify(codigos(v1)))
check('la pista aclara que los gastos si se registran', /se siguen registrando/.test(v1.problems[0].hint || ''), v1.problems[0].hint)

const v2 = evaluate({ ...SANO, dashboard: { ok: true, status: 200 } })
check('dashboard sano = sin problemas', v2.problems.length === 0, JSON.stringify(codigos(v2)))

// Sin el secret configurado llega en null y el watchdog se comporta como antes.
const v3 = evaluate({ ...SANO, dashboard: null })
check('sin dashboard configurado, nada cambia', v3.ok === true, JSON.stringify(codigos(v3)))

const v4 = evaluate({ ...SANO, dashboard: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' }, platformIncident: INCIDENTE })
check('dashboard que Render no despierta = PLATFORM_OUTAGE', codigos(v4).includes('PLATFORM_OUTAGE'), JSON.stringify(codigos(v4)))
check('y no se acusa al dashboard', !codigos(v4).includes('DASHBOARD_DOWN'), JSON.stringify(codigos(v4)))
check('nombra al dashboard en el mensaje', /dashboard/.test(v4.problems.find(x => x.code === 'PLATFORM_OUTAGE')?.message || ''))

// Los dos caidos por la misma causa son UN solo aviso: es una sola causa.
const v5 = evaluate({
  ...SANO,
  health: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' },
  status: null,
  dashboard: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' },
  platformIncident: INCIDENTE,
})
const plataformaV5 = v5.problems.filter(x => x.code === 'PLATFORM_OUTAGE')
check('un solo PLATFORM_OUTAGE aunque sean los dos', plataformaV5.length === 1, JSON.stringify(codigos(v5)))
check('el mensaje nombra a los dos', /bot y el dashboard/.test(plataformaV5[0].message), plataformaV5[0].message)

console.log('\n=== W: el titulo de la alerta no acusa al sistema de Rene ===')
// "Milo no esta respondiendo" ante una caida de Render lo manda a revisar su
// propio codigo. Lo primero que tiene que leer es que no es suyo.
const alertaPlataforma = formatAlert({ problems: t1.problems, healed: null, serviceName: 'milo-telegram-bot' })
check('el titulo dice que es de Render', /Caida de Render, no de tu sistema/.test(alertaPlataforma), alertaPlataforma)
check('sin markdown que Telegram pueda romper', !/[*_`[\]]/.test(alertaPlataforma), alertaPlataforma)
const alertaNormal = formatAlert({ problems: v1.problems, healed: null, serviceName: 'milo-telegram-bot' })
check('una caida normal conserva el titulo de siempre', /Milo no esta respondiendo/.test(alertaNormal), alertaNormal)

console.log('\n=== X: Render limita los arranques del plan gratuito (2026-12-19 al 21) ===')
// El borde de Render contesto 429 con `x-render-routing: hibernate-rate-limited`:
// no intento despertar el servicio. No hay incidente ni deploy roto, y tampoco
// llega nada a la app. El watchdog lo llamaba SERVICE_DOWN.
const LIMITADO = { ok: false, status: 429, renderRouting: 'hibernate-rate-limited' }
const error429 = (pendientes, minutos = 4) => ({
  url: URL_OK,
  pending_update_count: pendientes,
  last_error_message: 'Wrong response from the webhook: 429 Too Many Requests',
  last_error_date: haceMinutos(minutos),
})
const x1 = evaluate({ ...SANO, health: LIMITADO, status: null, webhookInfo: error429(2), persistentQueue: true })
check('detecta PLATFORM_RATE_LIMITED', codigos(x1).includes('PLATFORM_RATE_LIMITED'), JSON.stringify(codigos(x1)))
check('es ERROR (avisa al chat)', hasErrors(x1.problems))
check('NO lo llama SERVICE_DOWN', !codigos(x1).includes('SERVICE_DOWN'), JSON.stringify(codigos(x1)))
check('NO lo llama incidente de Render', !codigos(x1).includes('PLATFORM_OUTAGE'), JSON.stringify(codigos(x1)))
check('no repite el error de entrega', !codigos(x1).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(x1)))
check('SI reporta los mensajes en espera', codigos(x1).includes('WEBHOOK_PENDING_BACKLOG'), JSON.stringify(codigos(x1)))
const pistaX1 = x1.problems.find(p => p.code === 'PLATFORM_RATE_LIMITED')?.hint || ''
check('la pista da la salida: plan de pago', /plan de pago/.test(pistaX1), pistaX1)
const alertaX1 = formatAlert({ problems: x1.problems, serviceName: 'milo-telegram-bot' })
check('el titulo dice que Render no lo despierta', /^Render no esta despertando/.test(alertaX1), alertaX1)
check('sin markdown que Telegram pueda romper', !/[*_`[\]]/.test(alertaX1), alertaX1)

const x2 = evaluate({ ...SANO, health: { ok: false, status: 429 }, status: null })
check('un 429 sin la cabecera sigue siendo SERVICE_DOWN', codigos(x2).includes('SERVICE_DOWN'), JSON.stringify(codigos(x2)))
check('y no acusa a Render', !codigos(x2).includes('PLATFORM_RATE_LIMITED'), JSON.stringify(codigos(x2)))

// Las corridas del 2026-12-19 al 21: el mensaje ya se habia entregado.
const x3 = evaluate({ ...SANO, webhookInfo: error429(0) })
check('un 429 ya recuperado no alerta', x3.ok === true, JSON.stringify(codigos(x3)))
const x4 = evaluate({ ...SANO, webhookInfo: error429(1) })
check('un 429 con mensajes en cola SI alerta', codigos(x4).includes('WEBHOOK_DELIVERY_ERROR'), JSON.stringify(codigos(x4)))
check('y la pista explica el 429', /plan gratuito/.test(x4.problems[0].hint || ''), x4.problems[0].hint)

const x5 = evaluate({ ...SANO, dashboard: LIMITADO })
check('dashboard limitado = un solo aviso, sin DASHBOARD_DOWN', JSON.stringify(codigos(x5)) === '["PLATFORM_RATE_LIMITED"]', JSON.stringify(codigos(x5)))
check('nombra al dashboard y no al bot', /dashboard/.test(x5.problems[0].message) && !/el bot/.test(x5.problems[0].message), x5.problems[0].message)
const x6 = evaluate({ ...SANO, health: LIMITADO, status: null, dashboard: { ok: false, status: 503, renderRouting: 'hibernate-wake-error' } })
check('causas distintas = cada una con su nombre', JSON.stringify(codigos(x6)) === '["PLATFORM_OUTAGE","PLATFORM_RATE_LIMITED"]', JSON.stringify(codigos(x6)))

console.log('\n=== L: el mensaje de alerta es legible y accionable ===')
const alerta = formatAlert({ problems: d.problems, healed: null, serviceName: 'milo-telegram-bot' })
check('nombra el servicio', alerta.includes('milo-telegram-bot'), alerta)
check('trae el error de Telegram', alerta.includes('502 Bad Gateway'), alerta)
check('sin markdown que Telegram pueda romper', !/[*_`[\]]/.test(alerta), alerta)
const alertaReparada = formatAlert({ problems: b.problems, healed: b.heal, serviceName: 'milo-telegram-bot' })
check('dice que ya reapunto el webhook', alertaReparada.includes('reapunte'), alertaReparada)

console.log(`\n${pass} pasaron, ${fail} fallaron`)
process.exit(fail > 0 ? 1 : 0)
