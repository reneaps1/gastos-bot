const assert = require('node:assert/strict')
const { enviar, foto } = require('../src/reporteMatutino')
const { png, dibujo, grupos } = require('../src/reporteImagen')
process.env.TELEGRAM_ALLOWED_CHAT_IDS = '-42'
const fecha = new Date('2026-12-19')
const q = {id:1, codigo:'Q41', fechaInicio:new Date('2026-12-15'), fechaFin:new Date('2026-12-31')}
const gastos = ['Hogar','Súper','Transporte','Deudas','Salud','Personal'].map((nombre,i)=>({
  fecha, monto:[11880,7425,4455,3564,2000,376][i], categoria:{nombre}
}))
const recientes = ['Café & pan','Farmacia','Mercado','Gasolina','Regalo'].map((descripcion,i)=>({
  fecha, descripcion, monto:125+i, presupuesto:i===4?null:{descripcion:gastos[i].categoria.nombre}
}))
const ejemplo = {hoy:'2026-12-19', q, ingresos:48000, limite:33000, gastos, recientes, libre:15000, porPagar:3300}
async function test() {
  assert.equal(grupos(gastos).length,5)
  assert.match(dibujo(ejemplo),/Café &amp; pan/)
  const largo = dibujo({...ejemplo, recientes:[{fecha, descripcion:'Mercado '.repeat(12), monto:123456789.25}]})
  assert.match(largo,/Mercado .*…/)
  assert.match(largo,/123,456,789\.25/)
  assert.match(dibujo({...ejemplo,gastos:[],limite:0,recientes:[]}),/Sin gastos registrados/)
  const imagen = png(ejemplo)
  assert.equal(imagen.readUInt32BE(16),1080)
  if (process.argv.includes('--preview')) require('fs').writeFileSync('node_modules/ejemplo.png',imagen)
  const original = global.fetch
  global.fetch = async (url,{body})=>{
    assert.ok(url.endsWith('/sendPhoto'))
    assert.equal(body.get('photo').type,'image/png')
    assert.match(body.get('caption'),/635.00/)
    return {ok:true,json:async()=>({ok:true})}
  }
  try { await foto('-42',ejemplo) } finally { global.fetch = original }
  let marca, envios = 0
  const db = {
    $transaction: f=>f(db), $executeRaw: async()=>1,
    auditLog:{findFirst:()=>marca,create:({data})=>{marca=data}},
    quincena:{findFirst:()=>q}, presupuesto:{findMany:()=>[]},
    transaccion:{groupBy:()=>[],findMany:args=>args.take===5?recientes:gastos},
    liquidezSnapshot:{findFirst:()=>null},
  }
  const mandar = async()=>{envios++}
  const ahora = new Date('2026-12-19T14:00:00Z')
  await assert.rejects(enviar('-43',true,ahora,db,mandar),/autorizado/)
  assert.ok((await enviar('-42',true,new Date(ahora-1000),db,mandar)).fueraDeHorario)
  await assert.rejects(enviar('-42',true,ahora,db,async()=>{throw Error('fallo')}),/fallo/)
  assert.ok(!marca)
  await enviar('-42',true,ahora,db,mandar)
  assert.ok((await enviar('-42',true,ahora,db,mandar)).yaEnviado)
  await enviar('-42',false,ahora,db,mandar)
  assert.equal(envios,2)
  console.log('Reporte matutino OK')
}
test().catch(e=>{console.error(e);process.exitCode=1})
