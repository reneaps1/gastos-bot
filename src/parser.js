const { getCurrentQuincena } = require('./quincenas')
const { CLASIFICACION_POR_CATEGORIA } = require('./clasificacion')

const CATEGORIAS = {
  hogar: ['hogar', 'casa', 'renta', 'luz', 'agua', 'internet', 'telefono', 'celular', 'electricidad', 'gas natural', 'gas de casa', 'mantenimiento', 'limpieza', 'lavanderia', 'lavandería'],
  salud: ['salud', 'medico', 'doctor', 'farmacia', 'medicina', 'medicinas', 'hospital', 'dentista', 'oftalmologo', 'consulta', 'examen', 'vitamina', 'suplemento', 'gine', 'terapia', 'pediatra', 'tradea', 'sertralina', 'medicamento'],
  familia: ['familia', 'super', 'mercado', 'tienda', 'pañales', 'ninera', 'guarderia', 'guardería', 'croquetas', 'comida', 'comer', 'restaurante', 'mcdonalds', 'pizza', 'tacos', 'helado', 'cafe', 'tortillas', 'formula', 'fórmula'],
  transporte: ['transporte', 'gasolina', 'gas', 'gas spark', 'gas corolla', 'gasolina corolla', 'uber', 'didí', 'didi', 'taxi', 'estacionamiento', 'parking', 'metro', 'autobus', 'camion', 'peaje', 'caseta'],
  suscripciones: ['suscripciones', 'suscripción', 'netflix', 'spotify', 'disney', 'disney+', 'youtube', 'youtube premium', 'hbo', 'amazon prime', 'chatgpt', 'chat gpt', 'obsidian', 'claude'],
  deudas: ['deudas', 'deuda', 'prestamo', 'préstamo', 'coppel', 'tanda', 'kueski', 'abono deuda', 'pago plata', 'pago truck', 'pago cesar', 'pago de truck'],
  personal: ['personal', 'diversion', 'diversión', 'yoga', 'gym', 'gy m', 'maestria', 'maestría', 'corte', 'pelo', 'ropa', 'zapatos', 'camisa', 'pantalon', 'pantalón', 'tenis', 'zapatillas', 'viaje', 'vacaciones', 'educacion', 'educación', 'audifonos', 'audífonos', 'libro', 'cursos'],
  ingresos: ['ingreso', 'ingresos', 'pago', 'cobro', 'cobrado', 'salario', 'nomina', 'nómina', 'sueldo', 'freelance', 'bono', 'extra', 'recibido', 'ganancia', 'ganado', 'vales', 'vales despensa', 'prima', 'anticipo'],
  ahorro: ['ahorro', 'ahorro pareja', 'inversion', 'inversión', 'fondo', 'crypto', 'bitcoin', 'acciones', 'bonos'],
}

const FORMAS_PAGO = {
  efectivo: ['efectivo', 'efec', 'ef', 'cash', 'dinero'],
  credito: ['credito', 'crédito', 'tdc', 'tarjeta credito', 'tarjeta crédito'],
  debito: ['tarjeta', 'tar', 'visa', 'mastercard', 'amex', 'debito', 'débito', 'nómina', 'nomina'],
  spei: ['transferencia', 'trans', 'transfer', 'spei', 'clabe', 'banco'],
  vales: ['vales', 'vale', 'vales despensa', 'vales gasolina'],
}

const INGRESO_KEYWORDS = ['ingreso', 'ingresos', 'pago', 'cobro', 'cobrado', 'salario', 'nomina', 'nómina', 'sueldo', 'freelance', 'bono', 'extra', 'recibido', 'ganancia', 'ganado']

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function includesKeyword(text, keyword) {
  const boundary = 'a-záéíóúüñ0-9'
  const pattern = new RegExp(`(^|[^${boundary}])${escapeRegExp(keyword)}($|[^${boundary}])`, 'i')
  return pattern.test(text)
}

function getClasificacion(categoria, tipo) {
  if (tipo === 'Ingreso' || tipo === 'Ahorro') return null
  return CLASIFICACION_POR_CATEGORIA[categoria] || 'Variable'
}

function detectCategory(text) {
  const lower = text.toLowerCase()
  for (const [cat, keywords] of Object.entries(CATEGORIAS)) {
    for (const kw of keywords) {
      if (includesKeyword(lower, kw)) return cat.charAt(0).toUpperCase() + cat.slice(1)
    }
  }
  return null
}

function detectPaymentMethod(text) {
  const lower = text.toLowerCase()
  for (const [method, keywords] of Object.entries(FORMAS_PAGO)) {
    for (const kw of keywords) {
      if (includesKeyword(lower, kw)) return method.charAt(0).toUpperCase() + method.slice(1)
    }
  }
  return null
}

function detectType(text) {
  const lower = text.toLowerCase()
  for (const kw of INGRESO_KEYWORDS) {
    if (lower.includes(kw)) return 'Ingreso'
  }
  return 'Gasto'
}

// Palabras que indican que se SACA dinero del ahorro en vez de meterlo.
const RETIRO_KEYWORDS = [
  'saque', 'saqué', 'sacamos', 'retire', 'retiré', 'retiro', 'retiramos',
  'saco del ahorro', 'sacar del ahorro', 'dispuse',
]

// Direccion de un movimiento de ahorro. Solo se usa cuando la categoria es
// "Ahorro" (ver src/tipoAhorro.js): monto siempre se guarda positivo y esta es
// la unica marca que distingue un aporte de un retiro. Sin esto el bot guardaba
// TODO como Aporte, asi que cada "saque 500 del ahorro" inflaba el saldo en vez
// de bajarlo. Devuelve null cuando no hay senal de retiro, y entonces
// resolverTipoYDireccion aplica el default 'Aporte'.
function detectDireccionAhorro(text) {
  const lower = String(text || '').toLowerCase()
  for (const kw of RETIRO_KEYWORDS) {
    if (includesKeyword(lower, kw)) return 'Retiro'
  }
  return null
}

function extractAmount(text) {
  const patterns = [
    /\$?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/,
    /(\d+(?:\.\d{1,2})?)/,
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (match) {
      const numStr = match[1].replace(/,/g, '')
      const num = parseFloat(numStr)
      if (!isNaN(num) && num > 0) return num
    }
  }
  return null
}

function extractDescription(text, amount) {
  let desc = text
  if (amount !== null) {
    desc = desc.replace(new RegExp(`\\$?\\s*${amount.toString().replace('.', '\\.').replace(/,/g, ',')}\\s*`), ' ')
  }
  const removeWords = [
    'gasté', 'gaste', 'pagué', 'pague', 'compré', 'compre',
    'gasto', 'pago', 'compra', 'ingreso', 'cobro', 'recibí', 'recibi',
    'en', 'de', 'para', 'con', 'por', 'el', 'la', 'los', 'las',
    'un', 'una', 'unos', 'unas', 'del', 'al',
  ]
  for (const w of removeWords) {
    desc = desc.replace(new RegExp(`\\b${w}\\b`, 'gi'), ' ')
  }
  return cleanDescription(desc)
}

function cleanDescription(desc) {
  const cleaned = String(desc || '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:=-]+|[\s,;:=-]+$/g, '')
    .trim()

  if (cleaned.length > 200) return cleaned.substring(0, 200)
  return cleaned || 'Sin descripcion'
}

// Atajo que usa Rene a diario para registrar rapido: "<monto>, <codigo>" (ej. "930, 3B").
// Es puramente numerico + un codigo corto sin mas texto, asi que nunca es una pregunta,
// tarea o saludo — siempre es un registro de gasto. Se detecta aqui, antes de la IA,
// para no depender de que el clasificador lo adivine bien.
const SHORTHAND_EXPENSE_RE = /^\$?\s*\d+(?:\.\d{1,2})?\s*,\s*[a-záéíóúñ0-9]{1,20}$/i

function isShorthandExpense(text) {
  return SHORTHAND_EXPENSE_RE.test(String(text || '').trim())
}

function parseMessage(text, senderName, senderPhone, messageId, aiData = null) {
  const tipo = aiData?.tipo || detectType(text)
  const direccion = aiData?.direccion || detectDireccionAhorro(text)
  const monto = (aiData?.monto > 0 ? aiData.monto : null) ?? extractAmount(text)
  const descripcion = cleanDescription(aiData?.descripcion || extractDescription(text, monto))
  const categoria = detectCategory(text) || aiData?.categoria
  const formaPago = aiData?.formaPago || detectPaymentMethod(text)
  const clasificacion = getClasificacion(categoria, tipo)
  const quincena = getCurrentQuincena()
  const now = new Date()
  // Use local time methods (respect TZ=America/Mexico_City) so fecha matches the
  // user's calendar day in Mexico, not the UTC date (which shifts after 7pm Mexico)
  const fechaMexico = new Date(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}T00:00:00.000Z`)

  return {
    timestamp: now,
    fecha: fechaMexico,
    usuario: senderName || 'Rene',
    phone: senderPhone || null,
    monto: monto || 0,
    descripcion,
    categoria: categoria || 'Personal',
    formaPago: formaPago || 'Efectivo',
    // Lo que el TEXTO dice del metodo, sin el default. WhatsApp sigue usando
    // `formaPago` (con su "Efectivo" por omision); Telegram usa este campo
    // para no anotar un metodo que nadie declaro (ver src/cuentaGasto.js).
    formaPagoDeclarada: detectPaymentMethod(text),
    tipo,
    // Solo se aplica si la categoria resulta ser "Ahorro"; para el resto
    // resolverTipoYDireccion la descarta.
    direccion,
    clasificacion,
    quincena,
    estatus: 'Pagado',
    messageId: messageId || null,
  }
}

function formatConfirmation(parsed) {
  return [
    `✅ *${parsed.tipo} registrado*`,
    ``,
    `📅 ${parsed.fecha.toLocaleDateString('es-MX')}`,
    `👤 ${parsed.usuario}`,
    `$${parsed.monto}`,
    `📝 ${parsed.descripcion}`,
    `🏷️ ${parsed.categoria}`,
    `💳 ${parsed.formaPago}`,
    `📊 ${parsed.quincena} - ${parsed.clasificacion || ''}`,
    `✅ ${parsed.estatus}`,
  ].join('\n')
}

module.exports = { parseMessage, formatConfirmation, isShorthandExpense }
