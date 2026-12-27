import app, { Lector as Base } from '../src/index.js'
import { falso } from 'baileys'

export class Lector extends Base {
  async prueba({ hacer, datos }) {
    const sock = falso.socks.at(-1)
    if (hacer === 'evento') sock.ev.emit(datos.nombre, datos.valor)
    if (hacer === 'cierre') sock.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { message: 'x', output: { statusCode: datos } } } })
    if (hacer === 'falso') Object.assign(falso, datos)
    if (hacer === 'llaves') {
      const { keys } = await this.sesion()
      await keys.set({ session: { a: Buffer.from('hola'), b: Buffer.from('x') }, 'app-state-sync-key': { k: { keyData: 1 } } })
      await keys.set({ session: { b: null } })
      return { s: Buffer.from((await keys.get('session', ['a', 'b'])).a).toString(), n: Object.keys(await keys.get('session', ['a', 'b'])).length, t: (await keys.get('app-state-sync-key', ['k'])).k.tipado }
    }
    if (hacer === 'yaToca') this.sql.exec('UPDATE cola SET proximo = 0')
    if (hacer === 'envejecer') this.sql.exec('UPDATE cola SET creado = 0')
    if (hacer === 'reloj') await this.asegurar()
    if (hacer === 'mensajeReenviado') return await sock.config.getMessage({ id: datos }) ?? null
    return {
      socks: falso.socks.length, enviados: falso.enviados, cola: this.sql.exec('SELECT * FROM cola ORDER BY creado').toArray(),
      alarma: await this.ctx.storage.getAlarm(), vinculado: this.vinculado(), llaves: this.sql.exec('SELECT COUNT(*) n FROM llaves').one().n,
      creds: this.leer('creds'), grupo: this.leer('grupo'), aviso: this.leer('aviso'),
    }
  }
}

export default {
  ...app,
  async fetch(req, env) {
    if (new URL(req.url).pathname !== '/__prueba') return app.fetch(req, env)
    return Response.json(await env.LECTOR.getByName('milo').prueba(await req.json()))
  },
}
