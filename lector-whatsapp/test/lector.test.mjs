// Corre el lector en el motor real de Cloudflare (workerd) con un WhatsApp y un Milo falsos.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Miniflare } from 'miniflare'
import { esperaMilo, igual, numeroParaVincular, telefonoDe, textoDe } from '../src/logica.js'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')
let ok = 0
const caso = async (nombre, fn) => { await fn(); ok++; console.log(`OK  ${nombre}`) }

const recibidos = []
let milo = () => ({ accion: 'registrado', respuesta: '✅ Gasto', conocido: true })
const servidor = createServer((req, res) => {
  let t = ''
  req.on('data', d => { t += d }).on('end', () => {
    const cuerpo = JSON.parse(t)
    recibidos.push({ ruta: req.url, token: req.headers['x-grupo-token'], ...cuerpo })
    const r = milo(cuerpo)
    if (typeof r === 'number') { res.statusCode = r; return res.end() }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(r))
  })
})
await new Promise(r => servidor.listen(0, '127.0.0.1', r))

const mf = new Miniflare({
  modules: [
    { type: 'ESModule', path: join(raiz, 'dist-prueba/index.js') },
    { type: 'CompiledWasm', path: join(raiz, 'dist-prueba/core.wasm') },
  ],
  modulesRoot: join(raiz, 'dist-prueba'),
  compatibilityDate: '2026-06-01',
  compatibilityFlags: ['nodejs_compat'],
  durableObjects: { LECTOR: { className: 'Lector', useSQLite: true } },
  bindings: { PANEL_KEY: 'llave-secreta', MILO_TOKEN: 'tok', MILO_URL: `http://127.0.0.1:${servidor.address().port}` },
})
const pedir = async (ruta, cuerpo) => mf.dispatchFetch(`http://x/${ruta}`, cuerpo ? { method: 'POST', body: JSON.stringify(cuerpo) } : {})
const panel = async (accion, cuerpo) => (await pedir(`llave-secreta/${accion}`, cuerpo)).json()
const prueba = async (hacer, datos) => (await pedir('__prueba', { hacer, datos })).json()
const pausa = ms => new Promise(r => setTimeout(r, ms))
const hasta = async cond => { for (let i = 0; i < 100; i++) { const e = await prueba('ver'); if (cond(e)) return e; await pausa(30) } throw new Error(`No llego al estado: ${JSON.stringify(await prueba('ver'))}`) }
const ahora = () => Math.floor(Date.now() / 1000)
const mensaje = (id, texto, extra = {}) => ({ key: { id, remoteJid: '1@g.us', participant: '5215511112222@s.whatsapp.net', fromMe: false, ...extra.key }, messageTimestamp: ahora(), message: { conversation: texto }, ...extra.m })
const llega = (...messages) => prueba('evento', { nombre: 'messages.upsert', valor: { messages, type: 'notify' } })

try {
  await caso('reglas: texto, telefono, numero y esperas', () => {
    assert.equal(textoDe({ extendedTextMessage: { text: ' 200 super ' } }), '200 super')
    assert.equal(textoDe({ imageMessage: { caption: '90 gas' } }), '90 gas')
    assert.equal(textoDe({ imageMessage: {} }), null)
    assert.equal(textoDe(null), null)
    assert.equal(telefonoDe('5215511112222:12@s.whatsapp.net'), '5215511112222')
    assert.equal(telefonoDe('123456789012@lid'), null)
    assert.equal(numeroParaVincular('55 1111 2222'), '525511112222')
    assert.equal(numeroParaVincular('+1 (305) 555-0101'), '13055550101')
    assert.equal(numeroParaVincular('123'), null)
    assert.equal(esperaMilo(1), 15_000)
    assert.equal(esperaMilo(50), 900_000)
    assert.ok(igual('abc', 'abc') && !igual('abc', 'abd') && !igual('', '') && !igual('a', undefined))
  })
  await caso('panel: solo con la llave, y sin cache', async () => {
    for (const r of ['', 'otra', 'llave-secretX/estado', 'llave-secreta/estado/x']) assert.equal((await pedir(r)).status, 404)
    const r = await pedir('llave-secreta')
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.match(await r.text(), /Vincular el número del bot/)
  })
  await caso('sin vincular no abre conexion ni programa alarmas', async () => {
    const e = await prueba('reloj')
    assert.equal(e.socks, 0); assert.equal(e.alarma, null)
  })
  await caso('llaves de cifrado: guarda, borra y conserva tipos', async () => {
    assert.deepEqual(await prueba('llaves'), { s: 'hola', n: 1, t: true })
  })
  await caso('numero invalido y rechazo de WhatsApp', async () => {
    assert.match((await panel('vincular', { numero: '12' })).error, /10 dígitos/)
    await prueba('falso', { fallaCodigo: true })
    assert.match((await panel('vincular', { numero: '5511112222' })).error, /no dio el código/)
    await prueba('falso', { fallaCodigo: false })
  })
  await caso('codigo que no se uso: queda limpio para pedir otro', async () => {
    assert.equal((await panel('vincular', { numero: '5511112222' })).codigo, 'ABCD1234')
    await prueba('cierre', 408)
    const e = await prueba('ver')
    assert.equal(e.vinculado, false); assert.equal(e.creds, null); assert.equal(e.llaves, 0)
  })
  await caso('vincula: codigo, reinicio 515 y conexion', async () => {
    assert.equal((await panel('vincular', { numero: '5511112222' })).codigo, 'ABCD1234')
    await prueba('evento', { nombre: 'creds.update', valor: { account: { d: 1 }, registered: true } })
    await prueba('cierre', 515)
    await hasta(e => e.vinculado && e.alarma)
    await pausa(50)
    const e = await panel('estado')
    assert.equal(e.conectado, true); assert.equal(e.grupos.length, 2); assert.equal(e.aviso, null)
    assert.match((await panel('vincular', { numero: '5511112222' })).error, /Ya hay/)
  })
  await caso('desconocido: Milo lo ignora, no responde y no fija el grupo', async () => {
    milo = () => ({ accion: 'ignorado', conocido: false })
    await llega(mensaje('D1', '200 super', { key: { remoteJid: '2@g.us' } }))
    const e = await hasta(x => x.cola[0]?.estado === 'hecho')
    assert.equal(e.grupo, null); assert.equal(e.enviados.length, 0); assert.equal(e.cola[0].texto, null)
  })
  await caso('pago: llega a Milo con token, responde citando y fija el grupo', async () => {
    milo = () => ({ accion: 'registrado', respuesta: '✅ Gasto: $200', conocido: true })
    await llega(mensaje('P1', '200 super'))
    const e = await hasta(x => x.enviados.length === 1)
    const r = recibidos.at(-1)
    assert.equal(r.ruta, '/grupo/mensaje'); assert.equal(r.token, 'tok'); assert.equal(r.texto, '200 super'); assert.equal(r.telefono, '5215511112222')
    assert.ok(Math.abs(r.fecha - Date.now()) < 5000)
    assert.deepEqual(e.enviados[0], { jid: '1@g.us', texto: '✅ Gasto: $200', cita: 'P1' })
    assert.equal(e.grupo, '1@g.us')
    assert.equal((await prueba('mensajeReenviado', 'E1')).extendedTextMessage.text, '✅ Gasto: $200')
  })
  await caso('repetido, propio, privado, viejo, otro grupo y foto sola no llegan a Milo', async () => {
    const antes = recibidos.length
    await llega(mensaje('P1', '200 super'), mensaje('X1', '1 a', { key: { fromMe: true } }), mensaje('X2', '1 a', { key: { remoteJid: '5@s.whatsapp.net' } }),
      mensaje('X3', '1 a', { m: { messageTimestamp: ahora() - 9999 } }), mensaje('X4', '1 a', { key: { remoteJid: '2@g.us' } }), mensaje('X5', '', { m: { message: { imageMessage: {} } } }))
    await pausa(100)
    assert.equal(recibidos.length, antes)
  })
  await caso('remitente oculto (LID): obtiene su telefono', async () => {
    await llega(mensaje('L1', '50 cafe', { key: { participant: '777@lid' } }), mensaje('L2', '60 pan', { key: { participant: '888@lid', participantAlt: '5215533334444@s.whatsapp.net' } }))
    await hasta(e => e.enviados.length === 3)
    assert.deepEqual(recibidos.slice(-2).map(r => r.telefono), ['5215511112222', '5215533334444'])
  })
  await caso('Milo caido: guarda, reintenta y no pierde el pago', async () => {
    milo = () => 503
    await llega(mensaje('R1', '300 gas'))
    let e = await hasta(x => x.cola.find(f => f.id === 'R1')?.intentos === 1)
    assert.equal(e.cola.find(f => f.id === 'R1').texto, '300 gas')
    assert.equal(e.enviados.length, 3)
    milo = () => ({ accion: 'duplicado', conocido: true })
    await prueba('yaToca'); await prueba('reloj')
    e = await hasta(x => x.enviados.length === 4)
    assert.equal(e.enviados[3].texto, '✅ Pago guardado')
  })
  await caso('Milo caido dos dias: avisa en el grupo en vez de callar', async () => {
    milo = () => 503
    await llega(mensaje('V1', '99 luz'))
    await hasta(x => x.cola.find(f => f.id === 'V1')?.intentos === 1)
    await prueba('envejecer'); await prueba('yaToca')
    await prueba('reloj')
    const e = await hasta(x => x.enviados.length === 5 || x.cola.length === 0)
    assert.match(e.enviados[4].texto, /No pude guardar "99 luz"/)
  })
  await caso('conexion perdida: vuelve sola', async () => {
    const antes = (await prueba('ver')).socks
    await prueba('cierre', 428)
    await prueba('reloj')
    const e = await hasta(x => x.socks > antes)
    assert.equal(e.vinculado, true)
  })
  await caso('elegir grupo desde el panel', async () => {
    assert.ok((await panel('grupo', { id: '9@g.us' })).error)
    assert.ok((await panel('grupo', { id: '2@g.us' })).ok)
    assert.equal((await panel('estado')).grupo, '2@g.us')
  })
  await caso('desvinculado desde el telefono: olvida la sesion y lo dice', async () => {
    await prueba('cierre', 401)
    const e = await prueba('ver')
    assert.equal(e.vinculado, false); assert.equal(e.creds, null); assert.match(e.aviso, /desvinculó/)
  })
  console.log(`\n${ok} OK`)
} finally {
  await mf.dispose(); servidor.close()
}
