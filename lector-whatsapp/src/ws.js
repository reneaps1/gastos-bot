// La parte del paquete `ws` que usa Baileys, sobre el WebSocket de Workers.
// fetch() y no `new WebSocket()`: WhatsApp exige el encabezado Origin.
//
// Dos particularidades de Workers, documentadas por github.com/dannybyarun/whatsflare (MIT):
//   - sin binaryType 'arraybuffer' los mensajes llegan como Blob y el saludo cifrado nunca termina;
//   - un AbortSignal en el fetch sigue vivo tras abrir y corta la conexion sana.
//     Por eso la espera maxima se mide aparte.
import { EventEmitter } from 'node:events'

export default class WebSocket extends EventEmitter {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  constructor(url, { origin, headers = {}, handshakeTimeout = 20000 } = {}) {
    super()
    this.readyState = WebSocket.CONNECTING
    this.socket = null
    this.#abrir(String(url).replace(/^ws/, 'http'), { ...headers, Origin: origin, Upgrade: 'websocket' }, handshakeTimeout)
  }

  async #abrir(url, headers, espera) {
    let reloj
    try {
      const saludo = fetch(url, { headers })
      saludo.catch(() => {})
      const r = await Promise.race([
        saludo,
        new Promise((_, no) => { reloj = setTimeout(() => no(new Error('WebSocket connect timed out')), espera) }),
      ])
      if (!r.webSocket) throw new Error(`Unexpected server response: ${r.status}`)
      const s = r.webSocket
      if (this.readyState !== WebSocket.CONNECTING) {
        s.accept()
        s.close()
        return
      }
      s.binaryType = 'arraybuffer'
      s.accept()
      s.addEventListener('message', e => this.emit('message', Buffer.from(e.data)))
      s.addEventListener('close', e => this.#cerrado(e.code, e.reason))
      s.addEventListener('error', e => { this.emit('error', new Error(e.error?.message || e.message || 'WebSocket error')); this.#cerrado(1006, '') })
      this.socket = s
      this.readyState = WebSocket.OPEN
      this.emit('open')
    } catch (error) {
      if (this.readyState === WebSocket.CLOSED) return
      this.emit('error', new Error(error.message))
      this.#cerrado(1006, error.message)
    } finally {
      clearTimeout(reloj)
    }
  }

  #cerrado(codigo, razon) {
    if (this.readyState === WebSocket.CLOSED) return
    this.readyState = WebSocket.CLOSED
    this.emit('close', codigo, Buffer.from(String(razon || '')))
  }

  send(datos, opciones, cb) {
    const listo = typeof opciones === 'function' ? opciones : cb
    try {
      if (this.readyState !== WebSocket.OPEN) throw new Error('WebSocket is not open')
      this.socket.send(datos)
      listo?.()
    } catch (error) {
      if (!listo) throw error
      listo(error)
    }
  }

  close(codigo = 1000, razon = '') {
    if (this.readyState >= WebSocket.CLOSING) return
    const abierto = this.readyState === WebSocket.OPEN
    this.readyState = WebSocket.CLOSING
    if (abierto) { try { this.socket.close(codigo, razon) } catch { /* ya estaba cerrado */ } }
    // No se depende de que el otro lado conteste el cierre.
    setTimeout(() => this.#cerrado(codigo, razon), abierto ? 1500 : 0)
  }

  terminate() { this.close() }
  ping() {}
  pong() {}
}

export { WebSocket }
