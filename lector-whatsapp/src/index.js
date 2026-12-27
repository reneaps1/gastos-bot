// Lector de WhatsApp para Milo.
//
// Mantiene conectado el numero del bot como "dispositivo vinculado" y manda a
// Milo (POST /grupo/mensaje) cada texto que llega al grupo. Milo decide si es
// un pago, lo guarda y devuelve la respuesta que aqui se publica en el grupo.
//
// Un solo Durable Object es dueno de la conexion. Cada texto se guarda en una
// cola ANTES de mandarlo: si Milo esta dormido o caido, se reintenta.
import { DurableObject } from 'cloudflare:workers'
import { esperaConexion, esperaMilo, igual, numeroParaVincular, telefonoDe, textoDe } from './logica.js'
import { panel } from './panel.js'

const LATIDO = 60_000
const ESPERA_MILO = 110_000 // Render gratis tarda mas de un minuto en despertar.
const CADUCA_PENDIENTE = 48 * 3600_000
const CADUCA_HECHO = 7 * 24 * 3600_000
const VENTANA_VINCULAR = 4 * 60_000
const DIA = 24 * 3600_000

const silencio = { level: 'silent', child: () => silencio, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} }

export class Lector extends DurableObject {
  sock = null
  conectado = false
  conectando = null
  caidas = 0
  codigo = null
  trabajando = false

  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS datos (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS llaves (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cola (
        id TEXT PRIMARY KEY, grupo TEXT NOT NULL, participante TEXT, telefono TEXT, texto TEXT, fecha INTEGER NOT NULL,
        estado TEXT NOT NULL DEFAULT 'pendiente', intentos INTEGER NOT NULL DEFAULT 0, proximo INTEGER NOT NULL DEFAULT 0,
        respuesta TEXT, envio TEXT, creado INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS cola_estado ON cola (estado, proximo);
    `)
  }

  // ---------- almacenamiento ----------
  leer(k) { return this.sql.exec('SELECT v FROM datos WHERE k = ?', k).toArray()[0]?.v ?? null }
  poner(k, v) {
    if (v == null) this.sql.exec('DELETE FROM datos WHERE k = ?', k)
    else this.sql.exec('INSERT INTO datos (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, String(v))
  }

  async sesion() {
    const { BufferJSON, initAuthCreds, proto } = await import('baileys')
    const guardada = this.leer('creds')
    const creds = guardada ? JSON.parse(guardada, BufferJSON.reviver) : initAuthCreds()
    return {
      creds,
      guardar: () => this.poner('creds', JSON.stringify(creds, BufferJSON.replacer)),
      keys: {
        get: async (tipo, ids) => {
          const r = {}
          for (const id of ids) {
            const fila = this.sql.exec('SELECT v FROM llaves WHERE k = ?', `${tipo}:${id}`).toArray()[0]
            if (!fila) continue
            const v = JSON.parse(fila.v, BufferJSON.reviver)
            r[id] = tipo === 'app-state-sync-key' ? proto.Message.AppStateSyncKeyData.fromObject(v) : v
          }
          return r
        },
        set: async datos => this.ctx.storage.transactionSync(() => {
          for (const [tipo, valores] of Object.entries(datos)) {
            for (const [id, v] of Object.entries(valores || {})) {
              if (v) this.sql.exec('INSERT INTO llaves (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', `${tipo}:${id}`, JSON.stringify(v, BufferJSON.replacer))
              else this.sql.exec('DELETE FROM llaves WHERE k = ?', `${tipo}:${id}`)
            }
          }
        }),
      },
    }
  }

  vinculado() { return this.leer('vinculado') !== null }

  olvidarSesion() {
    this.poner('creds', null)
    this.poner('vinculado', null)
    this.sql.exec('DELETE FROM llaves')
  }

  // ---------- conexion ----------
  conectar() {
    this.conectando ??= this.#conectar()
      .catch(error => { this.anotar(`No pude abrir la conexión: ${error.message}`); this.sock = null; this.caidas++ })
      .finally(() => { this.conectando = null })
    return this.conectando
  }

  async #conectar() {
    if (this.sock) return
    const b = await import('baileys')
    const { creds, keys, guardar } = await this.sesion()
    if (this.sock) return
    const sock = b.makeWASocket({
      version: await this.version(b),
      auth: { creds, keys: b.makeCacheableSignalKeyStore(keys, silencio) },
      logger: silencio,
      browser: b.Browsers.macOS('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      getMessage: async clave => {
        const r = this.sql.exec('SELECT respuesta FROM cola WHERE envio = ?', clave.id ?? '').toArray()[0]?.respuesta
        return r ? { extendedTextMessage: { text: r } } : undefined
      },
    })
    this.sock = sock
    sock.ev.on('creds.update', () => { if (this.sock === sock) guardar() })
    sock.ev.on('connection.update', u => { if (this.sock === sock) this.cambioConexion(u, creds, b) })
    sock.ev.on('messages.upsert', ({ messages }) => {
      this.ctx.waitUntil(this.recibir(messages, sock, b).catch(e => this.anotar(`Mensaje no leído: ${e.message}`)))
    })
  }

  /** WhatsApp rechaza versiones viejas de su web; se consulta la vigente una vez al dia. */
  async version(b) {
    const guardada = JSON.parse(this.leer('version') || 'null')
    if (guardada && Date.now() - guardada.fecha < DIA) return guardada.version
    const { version, isLatest } = await b.fetchLatestWaWebVersion()
    if (!isLatest) return guardada?.version ?? version
    this.poner('version', JSON.stringify({ version, fecha: Date.now() }))
    return version
  }

  cambioConexion({ connection, lastDisconnect, qr }, creds, b) {
    // El primer QR indica que WhatsApp ya acepta pedir un codigo.
    if (qr) this.listoParaCodigo?.()
    if (connection === 'open') {
      this.conectado = true
      this.caidas = 0
      this.codigo = null
      if (!this.vinculado()) this.poner('vinculado', Date.now())
      this.poner('aviso', null)
      this.ctx.waitUntil(this.asegurar())
      this.ctx.waitUntil(this.actualizarGrupos().catch(() => {}))
      return
    }
    if (connection !== 'close') return

    this.conectado = false
    this.sock = null
    const motivo = lastDisconnect?.error?.output?.statusCode
    if (motivo === b.DisconnectReason.restartRequired) {
      // Paso normal justo despues de vincular.
      if (creds.account && !this.vinculado()) this.poner('vinculado', Date.now())
      this.ctx.waitUntil(this.conectar())
      return
    }
    if (!creds.account) {
      this.olvidarSesion()
      this.codigo = null
      this.falloCodigo?.(new Error(lastDisconnect?.error?.message || 'WhatsApp cerró la conexión'))
      this.anotar('El código no se usó a tiempo o WhatsApp lo rechazó. Pide otro.')
      return
    }
    if (motivo === b.DisconnectReason.loggedOut || motivo === b.DisconnectReason.forbidden) {
      this.olvidarSesion()
      this.anotar(motivo === b.DisconnectReason.forbidden
        ? 'WhatsApp bloqueó este número. Hace falta vincular otro.'
        : 'El número se desvinculó desde el teléfono. Vincúlalo otra vez.')
      return
    }
    this.caidas++
    this.anotar(`Conexión perdida (${motivo ?? 'sin motivo'}). Reintentando.`)
    setTimeout(() => this.ctx.waitUntil(this.conectar()), esperaConexion(this.caidas))
  }

  anotar(texto) {
    this.poner('aviso', JSON.stringify({ texto, fecha: Date.now() }))
    console.log(`LECTOR: ${texto}`)
  }

  async actualizarGrupos() {
    const grupos = Object.values(await this.sock.groupFetchAllParticipating()).map(g => ({ id: g.id, nombre: g.subject }))
    this.poner('grupos', JSON.stringify(grupos))
  }

  // ---------- mensajes ----------
  async recibir(mensajes, sock, b) {
    const desde = Number(this.leer('vinculado') || Infinity)
    const elegido = this.leer('grupo')
    let nuevos = false
    for (const m of mensajes) {
      const grupo = m.key?.remoteJid
      if (!grupo?.endsWith('@g.us') || m.key.fromMe || !m.key.id || (elegido && grupo !== elegido)) continue
      const fecha = Number(m.messageTimestamp) * 1000
      if (!(fecha >= desde - 60_000)) continue
      const texto = textoDe(b.normalizeMessageContent(m.message))
      if (!texto) continue
      const de = m.key.participant
      let telefono = telefonoDe(de) || telefonoDe(m.key.participantAlt)
      if (!telefono && de) telefono = telefonoDe(await sock.signalRepository?.lidMapping?.getPNForLID(de).catch(() => null))
      if (!telefono) { this.anotar('Llegó un mensaje sin teléfono visible y no se pudo procesar.'); continue }
      this.sql.exec('INSERT OR IGNORE INTO cola (id, grupo, participante, telefono, texto, fecha, creado) VALUES (?, ?, ?, ?, ?, ?, ?)',
        m.key.id, grupo, de, telefono, texto.slice(0, 2000), fecha, Date.now())
      nuevos = true
    }
    if (nuevos) await this.trabajar()
  }

  despertar() { this.ctx.waitUntil(this.trabajar()) }

  /** Atiende la cola en orden, un mensaje a la vez. */
  async trabajar() {
    if (this.trabajando) return
    this.trabajando = true
    try {
      for (;;) {
        const fila = this.sql.exec(`SELECT * FROM cola WHERE estado = 'pendiente' AND proximo <= ? ORDER BY fecha, creado LIMIT 1`, Date.now()).toArray()[0]
        if (!fila) break
        await this.mandarAMilo(fila)
      }
      await this.responder()
    } finally {
      this.trabajando = false
    }
  }

  async mandarAMilo(f) {
    const elegido = this.leer('grupo')
    if (elegido && elegido !== f.grupo) return this.terminar(f.id, null)
    let r, fallo
    try {
      const res = await fetch(`${this.env.MILO_URL}/grupo/mensaje`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Grupo-Token': this.env.MILO_TOKEN },
        body: JSON.stringify({ id: f.id, texto: f.texto, telefono: f.telefono, fecha: f.fecha }),
        signal: AbortSignal.timeout(ESPERA_MILO),
      })
      if (res.ok) r = await res.json()
      else if (res.status === 400) r = { accion: 'error' }
      else fallo = `Milo respondió ${res.status}`
    } catch (error) {
      fallo = `Milo no respondió: ${error.message}`
    }
    if (fallo) {
      const intentos = f.intentos + 1
      this.anotar(fallo)
      if (Date.now() - f.creado > CADUCA_PENDIENTE) {
        return this.terminar(f.id, `⚠️ No pude guardar "${f.texto.slice(0, 80)}". Regístralo de nuevo, por favor.`)
      }
      this.sql.exec('UPDATE cola SET intentos = ?, proximo = ? WHERE id = ?', intentos, Date.now() + esperaMilo(intentos), f.id)
      return
    }
    if (r.conocido && !elegido) this.poner('grupo', f.grupo)
    if (r.accion === 'registrado') this.poner('ultimo', Date.now())
    // Un intento anterior lo guardo pero su respuesta se perdio en el camino.
    const respuesta = r.respuesta || (r.accion === 'duplicado' && f.intentos ? '✅ Pago guardado' : null)
    this.terminar(f.id, respuesta)
    await this.responder()
  }

  /** El texto se borra en cuanto Milo contesta; el id se conserva para no repetir. */
  terminar(id, respuesta) {
    this.sql.exec(`UPDATE cola SET estado = ?, respuesta = ?, texto = NULL WHERE id = ?`, respuesta ? 'responder' : 'hecho', respuesta, id)
  }

  async responder() {
    for (const f of this.sql.exec(`SELECT * FROM cola WHERE estado = 'responder' ORDER BY fecha, creado`).toArray()) {
      if (!this.conectado || !this.sock) return
      try {
        const enviado = await this.sock.sendMessage(f.grupo, { text: f.respuesta, linkPreview: null }, {
          quoted: { key: { remoteJid: f.grupo, id: f.id, participant: f.participante, fromMe: false }, message: { conversation: '' } },
        })
        this.sql.exec(`UPDATE cola SET estado = 'hecho', envio = ? WHERE id = ?`, enviado?.key?.id ?? null, f.id)
      } catch (error) {
        this.anotar(`No pude responder en el grupo: ${error.message}`)
        return
      }
    }
  }

  // ---------- reloj ----------
  async alarm() { await this.asegurar() }

  /** Lo llaman la alarma y el cron. Sin numero vinculado no gasta nada. */
  async asegurar() {
    if (!this.vinculado()) return
    await this.ctx.storage.setAlarm(Date.now() + LATIDO)
    this.sql.exec(`DELETE FROM cola WHERE estado = 'hecho' AND creado < ?`, Date.now() - CADUCA_HECHO)
    this.sql.exec(`UPDATE cola SET estado = 'hecho' WHERE estado = 'responder' AND creado < ?`, Date.now() - CADUCA_PENDIENTE)
    if (!this.sock) await this.conectar()
    this.despertar()
  }

  // ---------- panel ----------
  async vincular(entrada) {
    if (this.vinculado()) return { error: 'Ya hay un número vinculado.' }
    const numero = numeroParaVincular(entrada)
    if (!numero) return { error: 'Escribe el número a 10 dígitos, o con lada de país si no es de México.' }
    if (this.codigo && this.codigo.numero === numero && this.codigo.vence > Date.now()) return { codigo: this.codigo.codigo }
    if (this.pidiendo) return { error: 'Ya estoy pidiendo un código. Espera unos segundos.' }
    this.pidiendo = true
    try {
      const anterior = this.sock
      this.sock = null
      try { anterior?.end(undefined) } catch { /* ya estaba cerrada */ }
      this.olvidarSesion()
      this.poner('aviso', null)
      const listo = new Promise((si, no) => {
        this.listoParaCodigo = si
        this.falloCodigo = no
        setTimeout(() => no(new Error('WhatsApp tardó demasiado')), 40_000)
      })
      listo.catch(() => {})
      await this.conectar()
      if (!this.sock) throw new Error('no se abrió la conexión')
      await listo
      const codigo = await this.sock.requestPairingCode(numero)
      this.codigo = { codigo, numero, vence: Date.now() + 60_000 }
      setTimeout(() => {
        if (this.vinculado() || !this.sock || this.conectado) return
        this.sock.end(new Error('ventana cerrada'))
      }, VENTANA_VINCULAR)
      return { codigo }
    } catch (error) {
      this.anotar(`No conseguí el código: ${error.message}`)
      return { error: 'WhatsApp no dio el código. Espera un minuto y vuelve a intentarlo.' }
    } finally {
      this.pidiendo = false
      this.listoParaCodigo = this.falloCodigo = null
    }
  }

  async estado() {
    if (this.vinculado() && !this.sock) this.ctx.waitUntil(this.asegurar())
    const n = estado => this.sql.exec('SELECT COUNT(*) AS n FROM cola WHERE estado = ?', estado).one().n
    return {
      vinculado: this.vinculado(),
      conectado: this.conectado,
      codigo: this.codigo?.vence > Date.now() ? this.codigo.codigo : null,
      grupo: this.leer('grupo'),
      grupos: JSON.parse(this.leer('grupos') || '[]'),
      pendientes: n('pendiente') + n('responder'),
      ultimo: Number(this.leer('ultimo')) || null,
      aviso: JSON.parse(this.leer('aviso') || 'null'),
    }
  }

  async elegirGrupo(id) {
    const grupos = JSON.parse(this.leer('grupos') || '[]')
    if (id && !grupos.some(g => g.id === id)) return { error: 'Ese grupo no está en la lista.' }
    this.poner('grupo', id || null)
    return { ok: true }
  }

  async refrescarGrupos() {
    if (this.conectado) await this.actualizarGrupos()
    return { ok: true }
  }
}

const PRIVADO = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
}

export default {
  async fetch(req, env) {
    const [, llave, accion = '', resto] = new URL(req.url).pathname.split('/')
    if (!igual(llave, env.PANEL_KEY) || resto !== undefined) return new Response('No encontrado', { status: 404 })
    if (req.method === 'GET' && !accion) {
      return new Response(panel(llave), { headers: { ...PRIVADO, 'Content-Type': 'text/html; charset=utf-8' } })
    }
    const lector = env.LECTOR.getByName('milo')
    const json = (d, status = 200) => Response.json(d, { status, headers: PRIVADO })
    if (req.method === 'GET' && accion === 'estado') return json(await lector.estado())
    if (req.method !== 'POST') return json({ error: 'No encontrado' }, 404)
    const cuerpo = await req.json().catch(() => ({}))
    if (accion === 'vincular') return json(await lector.vincular(cuerpo.numero))
    if (accion === 'grupo') return json(await lector.elegirGrupo(cuerpo.id))
    if (accion === 'grupos') return json(await lector.refrescarGrupos())
    return json({ error: 'No encontrado' }, 404)
  },

  // Respaldo por si se pierde la alarma del lector.
  async scheduled(_evento, env) { await env.LECTOR.getByName('milo').asegurar() },
}
