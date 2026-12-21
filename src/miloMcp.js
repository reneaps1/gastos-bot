// Las consultas no pueden ejecutar acciones. El alta de gastos exige permiso propio.
const { registerExpenses, WRITE } = require('./miloMcpGastos')
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js')
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js')
const { z } = require('zod')

const review = require('./miloRevision')
const SCOPE = 'milo:read'
const MAX_RESULT_BYTES = 64000
const REQUESTS_PER_MINUTE = 60
const AGENT_DEADLINE_MS = 45000

function httpsUrl(env, name) {
  let url
  try { url = new URL(env[name]) } catch { throw new Error(`Falta ${name} o no es una URL`) }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} debe ser una URL HTTPS canonica`)
  }
  return url
}

function readConfig(env = process.env) {
  if (env.MILO_MCP_ENABLED !== 'true') return null
  const resource = httpsUrl(env, 'MILO_MCP_RESOURCE_URL')
  const issuer = httpsUrl(env, 'MILO_MCP_ISSUER')
  const jwks = httpsUrl(env, 'MILO_MCP_JWKS_URL')
  if (resource.pathname !== '/mcp') throw new Error('MILO_MCP_RESOURCE_URL debe terminar en /mcp')
  // Solo se confian llaves del servidor de autorizacion configurado.
  if (jwks.origin !== issuer.origin) throw new Error('MILO_MCP_JWKS_URL debe pertenecer al issuer')
  const subject = env.MILO_MCP_OWNER_SUBJECT?.trim()
  if (!subject || subject.length > 255) throw new Error('Falta MILO_MCP_OWNER_SUBJECT valido')
  const sender = env.MILO_MCP_OWNER_NAME?.trim()
  if (!sender || sender.length > 50) throw new Error('Falta MILO_MCP_OWNER_NAME valido')
  return { resource: resource.href, origin: resource.origin, issuer: env.MILO_MCP_ISSUER.trim(),
    jwks: jwks.href, subject, sender,
    review: env.MILO_MCP_REVIEW_ENABLED === 'true', readOnly: env.MILO_MCP_READ_ONLY === 'true',
    metadataUrl: `${resource.origin}/.well-known/oauth-protected-resource/mcp` }
}

// Verifica tokens OAuth de acceso (no el token de servicio de Milo ni el ID
// token). La audiencia debe corresponder exactamente a la URL MCP publicada.
function createTokenVerifier(config, { keySet } = {}) {
  let pending
  return async function verify(token) {
    pending ||= import('jose').then(({ jwtVerify, createRemoteJWKSet }) => ({
      jwtVerify,
      keys: keySet || createRemoteJWKSet(new URL(config.jwks), { timeoutDuration: 5000 }),
    }))
    const { jwtVerify, keys } = await pending
    const { payload } = await jwtVerify(token, keys, {
      issuer: config.issuer, audience: config.resource, algorithms: ['RS256', 'ES256'],
      requiredClaims: ['exp', 'sub', 'iss', 'aud'], clockTolerance: 5,
    })
    // Actualmente Milo es un hogar unico. Solo el propietario expresamente
    // autorizado recibe datos del hogar; no se simula aislamiento multi-tenant.
    if (payload.sub !== config.subject) return { ok: false, reason: 'forbidden' }
    const scopes = typeof payload.scope === 'string' ? payload.scope.split(/\s+/) : []
    if (!scopes.includes(SCOPE)) return { ok: false, reason: 'scope' }
    return { ok: true, permissions: scopes, canCreateExpense: scopes.includes(WRITE) }
  }
}

const period = z.string().trim().min(1).max(40).optional()
  .describe('Actual, anterior, siguiente, o codigo de quincena como Q41.')
const word = z.string().trim().min(1).max(100).optional()
const date = z.iso.date().optional()
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const securitySchemes = [{ type: 'oauth2', scopes: [SCOPE] }]

function fail(message) {
  return { isError: true, content: [{ type: 'text', text: message }] }
}

function dataResult(result) {
  if (!result || result.ok === false) {
    const error = result?.error
    // No reenviar errores de Prisma/SQL ni otros detalles de infraestructura.
    return fail(typeof error === 'string' && !/^No pude ejecutar/i.test(error)
      ? error.slice(0, 500) : 'Milo no pudo completar la consulta. Intenta de nuevo.')
  }
  const value = { moneda: 'MXN', datos: result }
  const text = JSON.stringify(value)
  if (Buffer.byteLength(text) > MAX_RESULT_BYTES) {
    return fail('La consulta devolvio demasiados datos. Acota el periodo, categoria o limite.')
  }
  return { content: [{ type: 'text', text }], structuredContent: value }
}

// Todas las herramientas estan fijadas en codigo, nunca se permite que el
// cliente elija un nombre arbitrario para executeTool. El contexto es vacio.
function createServer({ financeAgent, executeReadTool, sender, agentGate, owner, metadataUrl, allowed, expenseDeps, settings, permissions = [] }) {
  const server = new McpServer({ name: 'milo', version: '1.2.0' })
  const config = (title, description, inputSchema) => ({
    title, description, inputSchema, annotations,
    _meta: { securitySchemes },
  })
  function read(name, title, description, schema, internal, map = args => args) {
    server.registerTool(name, config(title, description, schema), async args => {
      try { return dataResult(await executeReadTool(internal, map(args), {})) }
      catch { return fail('Milo no pudo completar la consulta. Intenta de nuevo.') }
    })
  }

  server.registerTool('consultar_milo', config(
    'Preguntar a Milo',
    'Habla directamente con el agente financiero de Milo para preguntas y analisis de solo lectura. No registra gastos ni propone o confirma cambios. Usa las herramientas estructuradas si necesitas valores exactos en vez de una respuesta conversacional.',
    { pregunta: z.string().trim().min(1).max(1000).describe('Pregunta financiera en lenguaje natural; incluye contexto relevante del turno anterior.') },
  ), async ({ pregunta }) => {
    if (!agentGate.enter()) return fail('Milo esta atendiendo otra consulta. Prueba en un momento.')
    try {
      // chatId null evita leer/escribir la memoria persistente de otros
      // canales. Sin acciones ni callbacks el agente no puede operar.
      const result = await financeAgent.answer(pregunta, {
        senderName: sender, canal: 'mcp', chatId: null, deadlineMs: AGENT_DEADLINE_MS,
        acciones: null, registrarGasto: null, reasignarGasto: null,
      })
      if (!result?.reply || result.acciones?.length || result.plan) return fail('Milo no pudo responder en modo de solo lectura.')
      return { content: [{ type: 'text', text: String(result.reply).slice(0, 8000) }] }
    } catch {
      return fail('Milo no pudo responder ahora. Prueba una consulta estructurada o intenta de nuevo.')
    } finally { agentGate.leave() }
  })

  read('resumen_financiero', 'Resumen financiero', 'Liquidez, dinero disponible, por pagar y presupuesto de una quincena en MXN. Conserva la fecha del corte y las advertencias.', {
    period, amount: z.number().positive().max(999999999).optional().describe('Monto de una compra que se desea evaluar. No registra la compra.'),
  }, 'get_money_status')
  read('consultar_saldos', 'Saldos de cuentas', 'Saldos estimados desde el ultimo corte, no saldos bancarios en vivo. Incluye la fecha del corte, movimientos sin cuenta y dinero libre.', {
    account: word.describe('Nombre opcional de la cuenta.'),
  }, 'get_balances')
  read('consultar_presupuesto', 'Presupuesto', 'Totales del presupuesto de gastos, partidas excedidas y sin uso de una quincena. Conserva las notas del calculo de Milo.', {
    period, category: word,
  }, 'get_budget_summary')
  read('buscar_movimientos', 'Buscar movimientos', 'Busca transacciones reales del hogar con filtros. El total corresponde a todos los movimientos del filtro y la lista visible esta limitada; no confundas ambos.', {
    period, category: word, user: word, search: word, account: word,
    type: z.enum(['Gasto', 'Ingreso', 'Ahorro']).optional(),
    status: z.enum(['Pagado', 'Pendiente']).optional(),
    dateFrom: date, dateTo: date,
    sort: z.enum(['amount_desc', 'amount_asc', 'date_desc', 'date_asc']).optional(),
    limit: z.number().int().min(1).max(25).optional(),
  }, 'search_transactions', args => ({ ...args, limit: args.limit ?? 10 }))
  read('consultar_pagos', 'Pagos pendientes', 'Pagos pendientes y vencidos de una quincena, incluidos compromisos de credito.', {
    period, limit: z.number().int().min(1).max(25).optional(),
  }, 'get_upcoming_payments')
  read('consultar_creditos', 'Creditos activos', 'Creditos y pagos pendientes registrados en Milo; saldo principal estimado, no saldo bancario.', {}, 'list_credits')
  read('consultar_ahorros', 'Ahorros y metas', 'Apartados activos de ahorro, metas, saldo y avance de acuerdo con los movimientos registrados.', {}, 'list_savings')
  registerExpenses(server, { owner, sender, allowed, expenseDeps, fail, dataResult, readScope: SCOPE, readOnly: settings?.readOnly })
  if (settings?.review) review.register(server, { config:settings, permissions, expenseDeps, fail, dataResult, readScope:SCOPE })
  return server
}

function mount(app, deps, env = process.env, options = {}) {
  let config
  try { config = readConfig(env) }
  catch (error) {
    // No impedir el arranque de WhatsApp/Telegram por una configuracion nueva.
    console.error('MILO_MCP_DISABLED:', error.message)
    return false
  }
  if (!config) return false
  if (config.review) review.mountReview(app, config, deps.expenseDeps)
  const verify = options.verify || createTokenVerifier(config)
  let activeAgent = false
  const agentGate = {
    enter() { if (activeAgent) return false; activeAgent = true; return true },
    leave() { activeAgent = false },
  }
  let windowStart = Date.now(), count = 0
  const metadata = {
    resource: config.resource, authorization_servers: [config.issuer],
    scopes_supported: config.readOnly ? [SCOPE] : [SCOPE, WRITE, ...(config.review ? review.scopes : [])], bearer_methods_supported: ['header'],
  }
  app.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], (_req, res) => {
    res.json(metadata)
  })
  function challenge(res, status, error) {
    res.set('WWW-Authenticate', `Bearer resource_metadata="${config.metadataUrl}", scope="${config.readOnly ? SCOPE : SCOPE + ' ' + WRITE}"${error ? `, error="${error}"` : ''}`)
    return res.status(status).json({ error: error || 'unauthorized' })
  }
  app.all('/mcp', async (req, res) => {
    const method = ['initialize', 'notifications/initialized', 'tools/list', 'tools/call'].find(m => m === req.body?.method)
    let access = 'unauthenticated'
    res.once('finish', () => console.info('MILO_MCP_REQUEST', method || 'other', res.statusCode, access))
    res.set('Cache-Control', 'no-store')
    const origin = req.get('Origin')
    // El cliente remoto servidor-a-servidor no envia Origin. Si existe, solo
    // se admite el origen propio; no se habilita CORS abierto.
    if (origin && origin !== config.origin) return res.sendStatus(403)
    const token = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') || '')?.[1]
    if (!token || token.length > 16000) return challenge(res, 401)
    let auth
    try { auth = await verify(token) } catch { return challenge(res, 401, 'invalid_token') }
    if (!auth?.ok) return auth?.reason === 'scope'
      ? challenge(res, 403, 'insufficient_scope') : res.sendStatus(403)
    access = config.readOnly ? 'read' : auth.permissions?.some(s => review.scopes.includes(s)) ? 'review' : auth.canCreateExpense === true ? 'expenses' : 'read'
    if (req.method !== 'POST') return res.set('Allow', 'POST').sendStatus(405)
    if (Date.now() - windowStart >= 60000) { windowStart = Date.now(); count = 0 }
    if (++count > REQUESTS_PER_MINUTE) return res.set('Retry-After', '60').sendStatus(429)

    // Transport sin estado: servidor de protocolo nuevo por cada POST. La
    // sesion de ChatGPT no se usa como identidad ni como memoria de Milo.
    const server = createServer({ ...deps, sender: config.sender, agentGate, settings:config, permissions:auth.permissions,
      metadataUrl: config.metadataUrl, owner: config.issuer + '|' + config.subject, allowed: auth.canCreateExpense === true })
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
    })
    const close = () => { void server.close().catch(() => {}) }
    res.once('close', close)
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, req.body)
    } catch {
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Error interno de Milo' }, id: null })
    } finally {
      if (res.writableEnded) close()
    }
  })
  console.log('MILO_MCP_ENABLED: consultas y gastos con permiso separado')
  return true
}

module.exports = { mount, readConfig, createTokenVerifier, createServer, SCOPE }
