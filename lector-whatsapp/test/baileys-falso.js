// Doble de Baileys para probar el lector sin WhatsApp.
import { EventEmitter } from 'node:events'

export const falso = { socks: [], enviados: [], fallaCodigo: false, version: 0 }
export const DisconnectReason = { loggedOut: 401, forbidden: 403, restartRequired: 515 }
export const Browsers = { macOS: n => ['Mac OS', n, '1'] }
export const BufferJSON = {
  replacer: (_k, v) => v?.type === 'Buffer' ? { type: 'Buffer', data: Buffer.from(v.data).toString('base64') } : v,
  reviver: (_k, v) => v?.type === 'Buffer' ? Buffer.from(v.data, 'base64') : v,
}
export const initAuthCreds = () => ({ noiseKey: Buffer.from('ruido'), registered: false })
export const proto = { Message: { AppStateSyncKeyData: { fromObject: v => ({ ...v, tipado: true }) } } }
export const makeCacheableSignalKeyStore = k => k
export const fetchLatestWaWebVersion = async () => { falso.version++; return { version: [2, 3000, 1], isLatest: true } }
export const normalizeMessageContent = m => m?.ephemeralMessage?.message ?? m
export function makeWASocket(config) {
  const ev = new EventEmitter()
  ev.on('creds.update', u => Object.assign(config.auth.creds, u))
  const sock = {
    ev, config,
    requestPairingCode: async numero => {
      if (falso.fallaCodigo) throw new Error('rate-overlimit')
      ev.emit('creds.update', { me: { id: `${numero}@s.whatsapp.net` } })
      return 'ABCD1234'
    },
    groupFetchAllParticipating: async () => ({ a: { id: '1@g.us', subject: 'Gastos <casa>' }, b: { id: '2@g.us', subject: 'Otro' } }),
    sendMessage: async (jid, m, o) => { falso.enviados.push({ jid, texto: m.text, cita: o.quoted.key.id }); return { key: { id: `E${falso.enviados.length}` } } },
    signalRepository: { lidMapping: { getPNForLID: async lid => lid === '777@lid' ? '5215511112222:3@s.whatsapp.net' : null } },
    end: error => ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { message: error?.message, output: { statusCode: 428 } } } }),
  }
  falso.socks.push(sock)
  setTimeout(() => {
    if (config.auth.creds.account) ev.emit('connection.update', { connection: 'open' })
    else ev.emit('connection.update', { qr: 'x' })
  }, 5)
  return sock
}
