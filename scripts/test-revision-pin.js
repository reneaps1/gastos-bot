// Ejecuta la ruta real con sesión, Prisma y comparador sustituidos.
const fs = require('node:fs')
const ts = require('typescript')
const assert = require('node:assert/strict')
const path = require('node:path')

async function run() {
  let session = {username:'prueba'}
  const log = []
  const sent = []
  const db = {
    user:{findFirst:async()=>({id:3})},
    miloAccion:{findFirst:async()=>({id:11})},
    auditLog:{
      findMany:async()=>log.slice(0,3),
      create:async({data})=>log.unshift(data),
    },
    $transaction:cb=>cb(db),
    $executeRaw:async()=>{},
  }
  const modules = {
    'next/server':{NextResponse:Response},
    'bcryptjs':{__esModule:true,default:{compare:async(pin,hash)=>pin==='1234' && hash==='simulado'}},
    '@/lib/auth':{getSession:async()=>session},
    '@/lib/prisma':{prisma:db},
    '@/lib/milo-bot':{llamarBot:async(url,body)=>{sent.push({url,body});return {ok:true}}},
  }
  const file = path.resolve(__dirname,'../dashboard/src/app/api/milo/revision/route.ts')
  const js = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,
  }}).outputText
  const api = {}
  new Function('exports','require',js)(api,key=>modules[key])
  Object.assign(process.env,{MILO_MCP_REVIEW_ENABLED:'true',MILO_REVIEW_USERNAME:'prueba',
    MILO_MCP_OWNER_NAME:'Rene',MILO_MCP_READ_ONLY:'false',MILO_REVIEW_PIN_HASH:'simulado'})
  const send = (pin,decision='confirmar')=>api.POST({json:async()=>({id:11,pin,decision,userId:9})})
  session.servicio=true
  assert.equal((await send('1234')).status,403)
  session.servicio=false
  assert.equal((await send('1234','eliminar')).status,400)
  for(let i=0;i<3;i++) assert.equal((await send('9999')).status,403)
  assert.equal((await send('1234')).status,429)
  assert.equal(sent.length,0)
  log.length=0
  assert.equal((await send('1234')).status,200)
  assert.deepEqual(sent[0],{url:'/agente/web/revision',body:{id:11,decision:'confirmar',userId:3}})
  assert.equal(log[0].operacion,'CONFIRMAR')
  assert.equal((await send('1234','cancelar')).status,200)
  assert.equal(log[0].operacion,'CANCELAR')
  assert.ok(!JSON.stringify(log).includes('1234'))
  process.env.MILO_MCP_READ_ONLY='true'
  assert.equal((await send('1234')).status,403)
  console.log('Aprobación del dashboard: sesión, PIN, bloqueo, auditoría y titular OK')
}
run().catch(e=>{console.error(e);process.exitCode=1})
