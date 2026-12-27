// Reglas del lector que no dependen de Cloudflare ni de la conexion.

/** Lo que se escribio, o null si el mensaje no trae texto (foto sola, audio, sticker, edicion). */
export function textoDe(contenido) {
  if (!contenido) return null
  const texto = contenido.conversation ?? contenido.extendedTextMessage?.text ??
    contenido.imageMessage?.caption ?? contenido.videoMessage?.caption ?? contenido.documentMessage?.caption
  return typeof texto === 'string' && texto.trim() ? texto.trim() : null
}

/** Telefono dentro de un identificador de WhatsApp. Los @lid no son telefonos. */
export function telefonoDe(jid) {
  const m = /^(\d{8,15})(?::\d+)?@(?:s\.whatsapp\.net|c\.us)$/.exec(jid || '')
  return m ? m[1] : null
}

/** Numero para vincular: solo digitos con lada de pais. 10 digitos = Mexico. */
export function numeroParaVincular(entrada) {
  const n = String(entrada || '').replace(/\D/g, '').replace(/^00/, '')
  if (n.length === 10) return `52${n}`
  return n.length >= 11 && n.length <= 15 ? n : null
}

/** Milisegundos antes del siguiente intento: 15 s, 30 s, 1 min ... maximo 15 min. */
export const esperaMilo = intentos => Math.min(15_000 * 2 ** Math.max(0, intentos - 1), 15 * 60_000)
export const esperaConexion = caidas => Math.min(2_000 * 2 ** Math.max(0, caidas - 1), 5 * 60_000)

/** Comparacion que no revela cuantos caracteres coinciden. */
export function igual(a, b) {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
