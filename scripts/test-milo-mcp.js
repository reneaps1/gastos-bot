const assert = require('node:assert/strict')
const express = require('express')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const { mount, readConfig, createTokenVerifier, SCOPE } = require('../src/miloMcp')

async function main() {
  const { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } = await import('jose')
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'ES256', use: 'sig' }
  const config = {
    MILO_MCP_ENABLED: 'true',
    MILO_MCP_RESOURCE_URL: 'https://milo.example.invalid/mcp',
    MILO_MCP_ISSUER: 'https://auth.example.invalid/',
    MILO_MCP_JWKS_URL: 'https://auth.example.invalid/jwks',
    MILO_MCP_OWNER_SUBJECT: 'ren Owner',
    MILO_MCP_OWNER_NAME: 'Rene',
  }
  assert.equal(readConfig({}), null)
  assert.throws(() => readConfig({ ...config, MILO_MCP_OWNER_SUBJECT: '' }))
  assert.throws(() => readConfig({ ...config, MILO_MCP_JWKS_URL: 'https://evil.example.invalid/jwks' }))
  assert.throws(() => readConfig({ ...config, MILO_MCP_RESOURCE_URL: 'http://milo.example.invalid/mcp' }))
  const parsed = readConfig(config)
  const verify = createTokenVerifier(parsed, { keySet: createLocalJWKSet({ keys: [jwk] }) })
  const makeToken = async ({ sub = parsed.subject, aud = parsed.resource, iss = parsed.issuer, scope = SCOPE, exp = '5m' } = {}) =>
    new SignJWT({ scope }).setProtectedHeader({ alg: 'ES256', kid: 'test' })
      .setSubject(sub).setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(privateKey)
  const token = await makeToken()
  const calls = []
  let fakeReply = { reply: 'Milo: consulta de prueba', acciones: [] }
  const app = express()
  app.use(express.json())
  const deps = {
    financeAgent: { async answer(pregunta, opts) {
      calls.push({ pregunta, opts })
      return fakeReply
    } },
    async executeReadTool(name, args, ctx) {
      calls.push({ name, args, ctx })
      return { ok: true, total: 123.45, corte: '2026-12-18' }
    },
  }
  assert.equal(mount(express(), deps, {}), false)
  assert.equal(mount(express(), deps, { ...config, MILO_MCP_OWNER_SUBJECT: '' }), false)
  assert.equal(mount(app, deps, config, { verify }), true)
  const http = app.listen(0, '127.0.0.1')
  await new Promise(resolve => http.once('listening', resolve))
  const base = `http://127.0.0.1:${http.address().port}`
  const post = async (bearer, extra = {}) => fetch(base + '/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...extra },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
    } }),
  })
  const client = new Client({ name: 'milo-mcp-test', version: '1.0.0' })
  try {
    const meta = await fetch(base + '/.well-known/oauth-protected-resource/mcp')
    assert.equal(meta.status, 200)
    assert.deepEqual(await meta.json(), { resource: parsed.resource, authorization_servers: [parsed.issuer],
      scopes_supported: [SCOPE], bearer_methods_supported: ['header'] })
    const missing = await post()
    assert.equal(missing.status, 401)
    assert.match(missing.headers.get('www-authenticate'), /resource_metadata=.*milo:read/)
    assert.equal((await post('not-a-token')).status, 401)
    assert.equal((await post(await makeToken({ sub: 'unknown' }))).status, 403)
    assert.equal((await post(await makeToken({ scope: 'milo:write' }))).status, 403)
    assert.equal((await post(await makeToken({ aud: 'https://other.example.invalid' }))).status, 401)
    assert.equal((await post(await makeToken({ iss: 'https://other.example.invalid/' }))).status, 401)
    assert.equal((await post(await makeToken({ exp: Math.floor(Date.now()/1000) - 60 }))).status, 401)
    assert.equal((await post(token, { Origin: 'https://evil.example.invalid' })).status, 403)
    assert.equal((await fetch(base + '/mcp', { headers: { Authorization: `Bearer ${token}` } })).status, 405)
    assert.equal(calls.length, 0, 'unauthorized/metadata calls cannot touch financial data')

    await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    const { tools } = await client.listTools()
    assert.equal(tools.length, 8)
    assert.ok(tools.every(t => t.annotations.readOnlyHint && !t.annotations.destructiveHint))
    assert.ok(tools.every(t => t._meta.securitySchemes[0].scopes.includes(SCOPE)))
    assert.ok(!tools.some(t => /registrar|editar|borrar|confirmar/.test(t.name)))
    const question = await client.callTool({ name: 'consultar_milo', arguments: { pregunta: 'Cuanto queda?' } })
    assert.equal(question.content[0].text, 'Milo: consulta de prueba')
    assert.equal(calls[0].opts.senderName, 'Rene')
    assert.equal(calls[0].opts.canal, 'mcp')
    assert.equal(calls[0].opts.chatId, null)
    assert.equal(calls[0].opts.acciones, null)
    assert.equal(calls[0].opts.registrarGasto, null)
    assert.equal(calls[0].opts.reasignarGasto, null)
    const mappings = [
      ['resumen_financiero', 'get_money_status', { period: 'Q41' }],
      ['consultar_saldos', 'get_balances', {}],
      ['consultar_presupuesto', 'get_budget_summary', { period: 'actual' }],
      ['buscar_movimientos', 'search_transactions', { period: 'actual' }],
      ['consultar_pagos', 'get_upcoming_payments', {}],
      ['consultar_creditos', 'list_credits', {}],
      ['consultar_ahorros', 'list_savings', {}],
    ]
    for (const [name, internal, args] of mappings) {
      const result = await client.callTool({ name, arguments: args })
      assert.equal(result.structuredContent.datos.total, 123.45)
      assert.equal(result.structuredContent.moneda, 'MXN')
      assert.equal(calls.at(-1).name, internal)
      assert.deepEqual(calls.at(-1).ctx, {})
    }
    assert.equal(calls.find(c => c.name === 'search_transactions').args.limit, 10)
    const before = calls.length
    const invalid = await client.callTool({ name: 'buscar_movimientos', arguments: { limit: 100 } })
    assert.equal(invalid.isError, true)
    const injected = await client.callTool({ name: 'registrar_gasto', arguments: { amount: 300 } })
    assert.equal(injected.isError, true)
    assert.equal(calls.length, before)

    fakeReply = { reply: 'propuesta', acciones: ['unexpected'] }
    const unexpected = await client.callTool({ name: 'consultar_milo', arguments: { pregunta: 'Registra un gasto' } })
    assert.equal(unexpected.isError, true)
    // Repeated requests over fresh stateless SDK transports work.
    assert.equal((await client.listTools()).tools.length, 8)
    console.log('Milo MCP: metadata, JWT, permisos, transporte real SDK, herramientas y bloqueo de escritura OK')
  } finally {
    await client.close()
    await new Promise(resolve => http.close(resolve))
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
