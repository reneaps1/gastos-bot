// De que cuenta salio un gasto (decision de Rene, 2026-12-15).
//
// Un movimiento guardaba solo el metodo generico (Efectivo / Debito / ...), y
// el bot anotaba "Efectivo" cuando nadie decia nada. Ahora cada gasto guarda
// su CUENTA (el catalogo de los cortes de liquidez) o, si fue con tarjeta, su
// CREDITO. Nunca las dos: una tarjeta no baja el saldo de ninguna cuenta
// hasta que se paga.
//
// El bot se entera del destino por tres caminos, en este orden:
//   1. DECLARADO: el mensaje nombra la cuenta o la tarjeta ("200 super bbva").
//   2. HABITUAL: 6 de los ultimos 8 gastos de esa persona salieron del mismo
//      lugar. Se usa, SE DICE cual se puso y hay boton para cambiarla.
//   3. Ninguno: se pregunta con botones. Si nadie contesta, queda sin cuenta.
//
// Todo es determinista (sin IA) y las funciones de texto son puras, para
// probarlas solas (scripts/test-cuenta-gasto.js).

const HABITUAL_VENTANA = 8
const HABITUAL_MINIMO = 6

// Tarjetas y lineas que se ofrecen como "con que pague". Un prestamo o una
// deuda informal no son un medio de pago.
const TIPOS_CREDITO_DE_PAGO = new Set(['Tarjeta', 'CreditoTienda', 'LineaCredito'])
// Una cuenta de inversion no es de donde sale el gasto del dia a dia.
const TIPOS_CUENTA_FUERA = new Set(['Inversion'])

const PALABRAS_CREDITO = ['tdc', 'tarjeta de credito', 'tarjeta credito', 'credito', 'a credito']
const GENERICOS = {
  Efectivo: ['efectivo', 'efec', 'cash', 'en efectivo'],
  Vales: ['vales', 'vale'],
  Debito: ['debito', 'tarjeta de debito'],
}
// Palabras que por si solas no identifican una tarjeta ("Tarjeta Nu" -> "nu").
const RELLENO_CREDITO = new Set(['tarjeta', 'credito', 'tdc', 'de', 'la', 'el'])

function normalizar(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Coincidencia por palabra completa: "nu" no empata dentro de "menudo".
function contiene(textoNorm, fraseNorm) {
  if (!fraseNorm) return false
  return ` ${textoNorm} `.includes(` ${fraseNorm} `)
}

function aliasDeCredito(nombre) {
  const completo = normalizar(nombre)
  const sinRelleno = completo.split(' ').filter(p => !RELLENO_CREDITO.has(p)).join(' ')
  return [...new Set([completo, sinRelleno].filter(Boolean))]
}

/**
 * Lo que el mensaje dice sobre de donde salio el dinero.
 * @returns {{tipo:'cuenta'|'credito', id:number, nombre:string}|null}
 *   null = no lo dice, o lo dice de forma ambigua (y entonces se pregunta:
 *   adivinar entre dos cuentas es peor que preguntar).
 */
function detectarDestino(texto, cuentas = [], creditos = []) {
  const t = normalizar(texto)
  if (!t) return null

  const cuentasHit = cuentas.filter(c => contiene(t, normalizar(c.nombre)))
  const creditosHit = creditos.filter(c => aliasDeCredito(c.nombre).some(a => contiene(t, a)))
  const dijoCredito = PALABRAS_CREDITO.some(p => contiene(t, p))

  // "tarjeta bbva" con una cuenta BBVA y una Tarjeta BBVA: la palabra
  // "credito"/"tdc" desempata hacia la tarjeta; sin ella, hacia la cuenta.
  if (dijoCredito) {
    if (creditosHit.length === 1) return destinoCredito(creditosHit[0])
    if (creditosHit.length === 0 && creditos.length === 1) return destinoCredito(creditos[0])
    return null
  }
  if (cuentasHit.length === 1 && creditosHit.length <= 1) {
    // El nombre de la tarjeta suele CONTENER el de la cuenta ("Tarjeta BBVA"):
    // si el texto trae el nombre completo de la tarjeta, gana la tarjeta.
    if (creditosHit.length === 1 && contiene(t, normalizar(creditosHit[0].nombre))
      && normalizar(creditosHit[0].nombre) !== normalizar(cuentasHit[0].nombre)) {
      return destinoCredito(creditosHit[0])
    }
    return destinoCuenta(cuentasHit[0])
  }
  if (cuentasHit.length === 0 && creditosHit.length === 1) return destinoCredito(creditosHit[0])
  if (cuentasHit.length > 1 || creditosHit.length > 1) return null

  // Sin nombre propio: "efectivo", "vales", "debito" sirven solo si hay UNA
  // cuenta de ese tipo. Con dos cuentas de debito, "debito" no dice cual.
  for (const [tipo, palabras] of Object.entries(GENERICOS)) {
    if (!palabras.some(p => contiene(t, p))) continue
    const delTipo = cuentas.filter(c => c.tipo === tipo)
    if (delTipo.length === 1) return destinoCuenta(delTipo[0])
    return null
  }
  return null
}

function destinoCuenta(c) { return { tipo: 'cuenta', id: c.id, nombre: c.nombre } }
function destinoCredito(c) { return { tipo: 'credito', id: c.id, nombre: c.nombre } }

/**
 * La cuenta habitual segun los ultimos gastos CON destino de una persona
 * (del mas nuevo al mas viejo). Pura: recibe las filas ya leidas.
 * @param {Array<{cuentaId:number|null, creditoId:number|null}>} recientes
 * @returns {{tipo:'cuenta'|'credito', id:number}|null}
 */
function habitualDe(recientes = []) {
  const ventana = recientes.slice(0, HABITUAL_VENTANA)
  const cuenta = new Map()
  for (const r of ventana) {
    const clave = r.creditoId != null ? `credito:${r.creditoId}` : r.cuentaId != null ? `cuenta:${r.cuentaId}` : null
    if (clave) cuenta.set(clave, (cuenta.get(clave) || 0) + 1)
  }
  for (const [clave, n] of cuenta) {
    if (n >= HABITUAL_MINIMO) {
      const [tipo, id] = clave.split(':')
      return { tipo, id: Number(id) }
    }
  }
  return null
}

function crear(prisma) {
  // Cuentas y tarjetas activas que se ofrecen como destino de un gasto.
  async function opciones(tipo = 'Gasto') {
    const [cuentas, creditos] = await Promise.all([
      prisma.cuenta.findMany({ where: { activo: true }, orderBy: [{ orden: 'asc' }, { nombre: 'asc' }] }),
      prisma.credito.findMany({ where: { activo: true }, orderBy: { nombre: 'asc' } }),
    ])
    return {
      cuentas: cuentas.filter(c => !TIPOS_CUENTA_FUERA.has(c.tipo)),
      creditos: tipo === 'Ingreso' ? [] : creditos.filter(c => TIPOS_CREDITO_DE_PAGO.has(c.tipoCredito)),
    }
  }

  // La habitual se calcula por tipo: de donde SALEN los gastos de alguien no
  // dice a donde LLEGAN sus ingresos.
  async function habitual(userId, { cuentas, creditos }, tipo = 'Gasto') {
    if (!userId) return null
    const recientes = await prisma.transaccion.findMany({
      where: { userId, tipo, OR: [{ cuentaId: { not: null } }, { creditoId: { not: null } }] },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
      take: HABITUAL_VENTANA,
      select: { cuentaId: true, creditoId: true },
    })
    const h = habitualDe(recientes)
    if (!h) return null
    // Solo si sigue siendo una opcion vigente (una cuenta desactivada ya no).
    const lista = h.tipo === 'cuenta' ? cuentas : creditos
    const encontrada = lista.find(x => x.id === h.id)
    return encontrada ? { tipo: h.tipo, id: h.id, nombre: encontrada.nombre } : null
  }

  /**
   * Resuelve el destino de un gasto nuevo.
   * @returns {Promise<{destino:object|null, origen:'declarada'|'habitual'|null, opciones:object}>}
   */
  async function resolver({ texto, userId, tipo = 'Gasto' }) {
    // Un ingreso llega a una cuenta, nunca a una tarjeta.
    const ops = await opciones(tipo)
    const declarado = detectarDestino(texto, ops.cuentas, ops.creditos)
    if (declarado) return { destino: declarado, origen: 'declarada', opciones: ops }
    const h = await habitual(userId, ops, tipo)
    if (h) return { destino: h, origen: 'habitual', opciones: ops }
    return { destino: null, origen: null, opciones: ops }
  }

  return { opciones, habitual, resolver }
}

// Botones del menu de cuentas. callback_data: `cu:<tx>:<cuenta>` (0 = sin
// cuenta) y `ck:<tx>:<credito>`. Tres por fila; muy debajo de los 64 bytes.
function botones(txId, { cuentas, creditos }) {
  const celdas = [
    ...cuentas.map(c => ({ text: c.nombre, callback_data: `cu:${txId}:${c.id}` })),
    ...creditos.map(c => ({ text: `💳 ${c.nombre}`, callback_data: `ck:${txId}:${c.id}` })),
  ]
  const filas = []
  for (let i = 0; i < celdas.length; i += 3) filas.push(celdas.slice(i, i + 3))
  filas.push([{ text: 'Sin cuenta', callback_data: `cu:${txId}:0` }])
  return filas
}

const ACCIONES = new Set(['cu', 'ck', 'cm'])

module.exports = {
  crear, detectarDestino, habitualDe, botones, normalizar, ACCIONES,
  HABITUAL_VENTANA, HABITUAL_MINIMO,
}
