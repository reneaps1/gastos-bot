const assert = require('node:assert/strict')
const { WRITE } = require('../src/miloMcpGastos')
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
  let fila, movement, writes = 0
  const db = {
    user: { findFirst: async () => ({ id: 3 }) },
    categoria: { findMany: async () => ['Gasto','Ingreso','Ahorro'].map((tipo,i)=>({ id:i+1, nombre: i ? tipo : 'Hogar', tipo })) },
    quincena: { findFirst: async () => ({ id: 4, codigo: 'Q4' }) },
    miloAccion: {
      create: async ({data}) => (fila = { ...data, id: 5, estado: 'pendiente' }),
      findUnique: async () => fila,
      updateMany: async ({where,data}) => {
        if (!where.estado.in.includes(fila.estado) || fila.expiraEn <= new Date()) return {count:0}
        Object.assign(fila,data)
        return {count:1}
      },
      update: async ({data}) => Object.assign(fila,data),
    },
    transaccion: { findMany: async () => [], findFirst: async ({where}) => movement?.source === where.source ? movement : null },
  }
  const dashboard = { estaDespierto: async () => true, llamar: async (method,path,{body}) => {
    assert.equal(method, 'POST')
    assert.equal(path, '/api/transacciones')
    writes++
    return (movement = { ...body, id: 99 })
  } }
  for (const [path, exports] of [['../src/lib/prisma', db], ['../src/dashboardApi', dashboard]]) {
    const id = require.resolve(path)
    require.cache[id] = { id, filename:id, loaded:true, exports }
  }
  const deps = {
    expenseDeps: { db, actions: require('../src/miloAcciones') },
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
      scopes_supported: [SCOPE, WRITE], bearer_methods_supported: ['header'] })
    const missing = await post()
    assert.equal(missing.status, 401)
    assert.match(missing.headers.get('www-authenticate'), /resource_metadata=.*scope="milo:read milo:expenses:create"/)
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
    assert.equal(tools.length, 11)
    const writable = tools.filter(t => !t.annotations.readOnlyHint)
    assert.deepEqual(writable.map(t=>t.name).sort(), ['confirmar_gasto','preparar_gasto'])
    assert.ok(writable.every(t=>t._meta.securitySchemes[0].scopes.includes(WRITE)))
    for (const t of writable) {
      assert.equal(t.inputSchema.properties.descripcion.pattern, undefined)
      assert.equal(t.inputSchema.properties.descripcion.maxLength, 100)
    }
    const expense = { name:'preparar_gasto', arguments:{ monto: 35.50, descripcion:'Jabón', categoria:'Hogar' } }
    const denied = await client.callTool(expense)
    assert.equal(denied.isError,true)
    assert.match(denied._meta['mcp/www_authenticate'][0], /insufficient_scope.*error_description/)
    assert.equal(fila, undefined)
    const writer = new Client({name:'expense-test',version:'1.0'})
    const jwt = await makeToken({ scope: SCOPE + ' ' + WRITE })
    await writer.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'), {
      requestInit: {headers:{Authorization:'Bearer '+jwt}},
    }))
    try {
      for (const bad of [{descripcion:'a\u0000b'},{cuenta:'a\u0085b'},{monto:-1},{monto:1.234},{categoria:'Ingreso'},{categoria:'Ahorro'}]) {
        assert.equal((await writer.callTool({...expense,arguments:{...expense.arguments,...bad}})).isError,true)
      }
      assert.equal(fila,undefined)
      const preview = await writer.callTool(expense)
      assert.equal(preview.structuredContent.datos.registrado,false)
      assert.equal(writes,0)
      const args = { monto:35.5, descripcion:expense.arguments.descripcion, referencia:preview.structuredContent.datos.referencia, confirmacion:'CONFIRMAR' }
      const status = { name:'estado_gasto', arguments:{ referencia: args.referencia } }
      assert.equal((await client.callTool(status)).structuredContent.datos.estado,'pendiente')
      assert.equal((await client.callTool({...status,arguments:{referencia:'5.'+'b'.repeat(20)}})).isError,true)
      const confirm = { name:'confirmar_gasto', arguments:args }
      assert.equal((await client.callTool(confirm)).isError,true)
      assert.equal((await writer.callTool({...confirm,arguments:{...args,monto:99}})).isError,true)
      assert.equal((await writer.callTool({...confirm,arguments:{...args,referencia:'5.'+'a'.repeat(20)}})).isError,true)
      assert.equal((await writer.callTool({...confirm,arguments:{...args,confirmacion:undefined}})).isError,true)
      assert.equal(writes,0)
      for (let i=0;i<2;i++) {
        const result = await writer.callTool(confirm)
        assert.equal(result.structuredContent?.datos.transaccionId,99,JSON.stringify(result.content))
      }
      assert.equal(writes,1)
      assert.equal(movement.source,'mcp:5')
      assert.equal(movement.userId,3)
      assert.equal(movement.tipo,'Gasto')
      fila.estado = 'fallida'
      assert.equal((await client.callTool(status)).structuredContent.datos.transaccionId,99)
      assert.equal((await writer.callTool(confirm)).structuredContent.datos.recuperado,true)
      assert.equal(writes,1)
      fila.estado = 'ejecutada'
      assert.equal(movement.monto,35.5)
      movement = null
      assert.equal((await client.callTool(status)).structuredContent.datos.estado,'revisar')
      assert.equal((await writer.callTool(confirm)).isError,true)
      assert.equal(writes,1)
      const existing = { id:80, userId:3, monto:35.5, descripcion:'Jabón', source:'telegram' }
      db.transaccion.findMany = async()=>[existing]
      const savedLookup = db.transaccion.findFirst
      db.transaccion.findFirst = async({where})=>where.id===80 ? existing : null
      const match = await writer.callTool(expense)
      assert.equal(match.structuredContent.datos.coincidencias[0].vinculable,true)
      const reference = match.structuredContent.datos.referencia
      const link = { ...confirm,arguments:{...args,referencia:reference,vincularFolio:80} }
      assert.equal((await writer.callTool(link)).structuredContent.datos.vinculado,true)
      assert.equal((await writer.callTool(link)).structuredContent.datos.transaccionId,80)
      assert.equal((await client.callTool({...status,arguments:{referencia:reference}})).structuredContent.datos.transaccionId,80)
      assert.equal(writes,1)
      db.transaccion.findFirst = savedLookup
    } finally { await writer.close() }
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
    // Prueba completa de revisión con transporte real y persistencia simulada.
    db.cuenta = { findMany:async()=>[{id:7,nombre:'BBVA'},{id:8,nombre:'Nu'}] }
    let proof = null
    db.auditLog = {findFirst:async()=>proof}
    const originalToken = process.env.MILO_SERVICE_TOKEN
    process.env.MILO_SERVICE_TOKEN = 'test-approval'
    const income = { name:'proponer_ingreso', arguments:{categoria:'Ingreso',cuenta:'BBVA',monto:50,descripcion:'Venta'} }
    for (const readOnly of [true,false]) {
      const app2 = express()
      app2.use(express.json())
      mount(app2, deps, {...config,MILO_MCP_REVIEW_ENABLED:'true',MILO_MCP_READ_ONLY:String(readOnly)}, {verify})
      const listener = app2.listen(0,'127.0.0.1')
      await new Promise(done=>listener.once('listening',done))
      const url = 'http://127.0.0.1:'+listener.address().port
      const withClient = async (scope,run)=>{
        const c = new Client({name:'test',version:'1'})
        const jwt = await makeToken({scope})
        try {
          await c.connect(new StreamableHTTPClientTransport(new URL(url+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+jwt}}}))
          await run(c)
        } finally {await c.close()}
      }
      const approve = (userId=3,auth='test-approval')=>fetch(url+'/agente/web/revision',{
        method:'POST', headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},
        body:JSON.stringify({id:5,userId,decision:'confirmar'}),
      })
      try {
        await withClient(SCOPE+' '+WRITE,async c=>{
          assert.equal((await c.callTool(income)).isError,true)
          if (readOnly) assert.equal((await c.callTool(expense)).isError,true)
        })
        await withClient(SCOPE+' milo:income:create milo:transactions:edit',async c=>{
          const {tools} = await c.listTools()
          assert.equal(tools.length,18)
          const proposal = await c.callTool(income)
          if (readOnly) {
            assert.equal(proposal.isError,true)
            assert.equal((await approve()).status,403)
            return
          }
          assert.equal(proposal.structuredContent?.datos.propuesta,5,JSON.stringify(proposal.content))
          assert.equal(fila.payload.tipo,'Ingreso')
          assert.equal(writes,1)
          assert.equal((await approve(3,'wrong')).status,401)
          assert.equal((await approve(9)).status,403)
          assert.equal((await approve()).status,403)
          assert.equal((await deps.expenseDeps.actions.confirmar({accionId:5,chatId:fila.chatId,canal:'web',userId:3})).ok,false)
          proof = {operacion:'CONFIRMAR'}
          assert.equal((await (await approve()).json()).ok,true)
          assert.equal(movement.source,'rev:5')
          assert.equal(movement._revision,undefined)
          assert.equal((await (await approve()).json()).ok,false)
          assert.equal(writes,2)
          assert.equal((await c.callTool({...income,arguments:{...income.arguments,categoria:'Hogar'}})).isError,true)
          for (const denied of [
            {name:'proponer_traspaso',arguments:{origen:'A',destino:'B',monto:20,quincena:'Q4'}},
            {name:'proponer_corte',arguments:{saldos:[{cuenta:'BBVA',monto:20}]}},
            {name:'proponer_abono',arguments:{acreedor:'Banco',monto:20,cuenta:'BBVA'}},
            {name:'proponer_inicio_quincena',arguments:{quincena:'Q4'}},
          ]) {
            const rejected = await c.callTool(denied)
            assert.match(rejected._meta['mcp/www_authenticate'][0], /insufficient_scope/)
          }
          const edit = {name:'proponer_edicion',arguments:{movimiento:99,cuenta:'Nu'}}
          const saved = {...movement,fecha:new Date(movement.fecha),cuenta:{nombre:'BBVA'},categoria:{tipo:'Ingreso'}}
          db.transaccion.findUnique = async()=>({...saved,userId:4})
          assert.equal((await c.callTool(edit)).isError,true)
          db.transaccion.findUnique = async()=>saved
          assert.equal((await c.callTool(edit)).structuredContent.datos.propuesta,5)
          saved.monto++
          assert.equal((await (await approve()).json()).ok,false,'rechazar edición obsoleta')
          saved.monto--
          dashboard.llamar = async (method,path,{body})=>{
            assert.equal(method,'PUT')
            assert.equal(body.revisionId,5)
            saved.cuentaId = body.cuentaId
            return saved
          }
          await c.callTool(edit)
          assert.equal((await (await approve()).json()).ok,true)
          assert.equal(saved.cuentaId,8)
          const inverse = await c.callTool({name:'proponer_deshacer_edicion',arguments:{propuesta:5}})
          assert.equal(inverse.structuredContent?.datos.propuesta,5,JSON.stringify(inverse.content))
          assert.equal((await (await approve()).json()).ok,true)
          assert.equal(saved.cuentaId,7)
        })
      } finally { await new Promise(done=>listener.close(done)) }
    }
    if (originalToken===undefined) delete process.env.MILO_SERVICE_TOKEN
    else process.env.MILO_SERVICE_TOKEN=originalToken
    // Repeated requests over fresh stateless SDK transports work.
    assert.equal((await client.listTools()).tools.length, 11)
    console.log('Milo MCP: metadata, JWT, permisos, transporte real SDK, consulta y registro confirmado OK')
  } finally {
    await client.close()
    await new Promise(resolve => http.close(resolve))
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
