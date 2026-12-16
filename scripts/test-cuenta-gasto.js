// Pruebas de src/cuentaGasto.js: de que cuenta salio un gasto.
// Funciones puras, sin red ni base. Corre con `npm test`.

const path = require('path')
const { detectarDestino, habitualDe, botones, HABITUAL_MINIMO } = require(path.join(__dirname, '..', 'src', 'cuentaGasto.js'))

let pass = 0
let fail = 0
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  OK    ${label}`) } else { fail++; console.log(`  FALLA ${label}${extra !== undefined ? `  ->  ${JSON.stringify(extra)}` : ''}`) }
}

const cuentas = [
  { id: 1, nombre: 'BBVA', tipo: 'Debito' },
  { id: 2, nombre: 'Banamex', tipo: 'Debito' },
  { id: 3, nombre: 'Ualá', tipo: 'Debito' },
  { id: 4, nombre: 'Efectivo', tipo: 'Efectivo' },
  { id: 5, nombre: 'Vales Despensa', tipo: 'Vales' },
  { id: 6, nombre: 'Vales Gasolina', tipo: 'Vales' },
]
const creditos = [
  { id: 9, nombre: 'Tarjeta Nu' },
  { id: 10, nombre: 'Tarjeta BBVA' },
]
const d = texto => detectarDestino(texto, cuentas, creditos)
const es = (r, tipo, id) => r?.tipo === tipo && r?.id === id

console.log('\n=== Cuenta declarada por nombre ===')
check('"200 super bbva" -> BBVA', es(d('200 super bbva'), 'cuenta', 1), d('200 super bbva'))
check('mayusculas y acentos: "uala"', es(d('50, cafe UALA'), 'cuenta', 3), d('50, cafe UALA'))
check('nombre de dos palabras', es(d('300 super vales despensa'), 'cuenta', 5), d('300 super vales despensa'))
check('"efectivo" con una sola cuenta de efectivo', es(d('85 oxxo efectivo'), 'cuenta', 4), d('85 oxxo efectivo'))
check('"cash"', es(d('85 oxxo cash'), 'cuenta', 4), d('85 oxxo cash'))

console.log('\n=== No adivina cuando es ambiguo ===')
check('sin mencion -> null', d('120, llantas') === null, d('120, llantas'))
check('"vales" con dos cuentas de vales -> null', d('300 super vales') === null, d('300 super vales'))
check('"debito" con tres cuentas de debito -> null', d('300 super debito') === null, d('300 super debito'))
check('dos cuentas en el mismo mensaje -> null', d('300 bbva banamex') === null, d('300 bbva banamex'))
check('palabra completa: "menudo" no es "nu"', d('90, menudo') === null, d('90, menudo'))
check('"banamexico" no es Banamex', d('90, banamexico') === null, d('90, banamexico'))

console.log('\n=== Tarjeta de credito ===')
check('"con la nu" -> Tarjeta Nu', es(d('640 gasolina con la nu'), 'credito', 9), d('640 gasolina con la nu'))
check('"tarjeta nu"', es(d('640 gasolina tarjeta nu'), 'credito', 9), d('640 gasolina tarjeta nu'))
check('"bbva" a secas -> la cuenta, no la tarjeta', es(d('200 super bbva'), 'cuenta', 1), d('200 super bbva'))
check('"tarjeta bbva" (nombre completo de la tarjeta) -> la tarjeta', es(d('200 super tarjeta bbva'), 'credito', 10), d('200 super tarjeta bbva'))
check('"bbva credito" -> la tarjeta', es(d('200 super bbva credito'), 'credito', 10), d('200 super bbva credito'))
check('"tdc" con dos tarjetas y sin nombre -> null', d('200 super tdc') === null, d('200 super tdc'))
check('"credito" con UNA sola tarjeta -> esa', es(detectarDestino('200 super credito', cuentas, [creditos[0]]), 'credito', 9))

console.log('\n=== Cuenta habitual ===')
const fila = (cuentaId, creditoId = null) => ({ cuentaId, creditoId })
check(`${HABITUAL_MINIMO} de 8 iguales -> habitual`, es(habitualDe([fila(4), fila(4), fila(1), fila(4), fila(4), fila(2), fila(4), fila(4)]), 'cuenta', 4))
check('5 de 8 -> no hay habitual', habitualDe([fila(4), fila(4), fila(1), fila(4), fila(4), fila(2), fila(4), fila(1)]) === null)
check('solo mira los ultimos 8', habitualDe([fila(1), fila(1), fila(1), fila(4), fila(4), fila(4), fila(4), fila(4), fila(4), fila(4)]) === null)
check('menos de 6 gastos -> no hay habitual', habitualDe([fila(4), fila(4), fila(4), fila(4), fila(4)]) === null)
check('una tarjeta tambien puede ser la habitual', es(habitualDe([fila(null, 9), fila(null, 9), fila(null, 9), fila(null, 9), fila(null, 9), fila(null, 9)]), 'credito', 9))
check('sin historial', habitualDe([]) === null)

console.log('\n=== Botones ===')
const b = botones(77, { cuentas, creditos }).flat()
check('una celda por cuenta y por tarjeta, mas "Sin cuenta"', b.length === cuentas.length + creditos.length + 1, b.length)
check('cuenta -> cu:<tx>:<id>', b.some(x => x.callback_data === 'cu:77:1'))
check('tarjeta -> ck:<tx>:<id>', b.some(x => x.callback_data === 'ck:77:9'))
check('"Sin cuenta" -> cu:<tx>:0', b.at(-1).callback_data === 'cu:77:0')
check('todo cabe en 64 bytes', b.every(x => Buffer.byteLength(x.callback_data) <= 64))

async function ingresos() {
  console.log('\n=== Ingresos: llegan a una cuenta, nunca a una tarjeta ===')
  const { crear } = require(path.join(__dirname, '..', 'src', 'cuentaGasto.js'))
  const historial = [
    ...Array.from({ length: 8 }, () => ({ tipo: 'Gasto', cuentaId: 4, creditoId: null })),
    ...Array.from({ length: 6 }, () => ({ tipo: 'Ingreso', cuentaId: 1, creditoId: null })),
  ]
  const servicio = crear({
    cuenta: { findMany: async () => cuentas.map(c => ({ ...c, activo: true })) },
    credito: { findMany: async () => creditos.map(c => ({ ...c, activo: true, tipoCredito: 'Tarjeta' })) },
    transaccion: { findMany: async ({ where, take }) => historial.filter(t => t.tipo === where.tipo).slice(0, take) },
  })
  const opsIngreso = await servicio.opciones('Ingreso')
  check('un ingreso no ofrece tarjetas', opsIngreso.creditos.length === 0 && opsIngreso.cuentas.length === cuentas.length, opsIngreso)
  check('un gasto si', (await servicio.opciones('Gasto')).creditos.length === creditos.length)
  const hi = await servicio.resolver({ texto: 'cobro 800 venta', userId: 1, tipo: 'Ingreso' })
  check('la habitual de ingresos sale solo de ingresos', hi.origen === 'habitual' && es(hi.destino, 'cuenta', 1), hi)
  const hg = await servicio.resolver({ texto: '120 llantas', userId: 1, tipo: 'Gasto' })
  check('y la de gastos solo de gastos', hg.origen === 'habitual' && es(hg.destino, 'cuenta', 4), hg)
  const nu = await servicio.resolver({ texto: 'cobro 800 venta con la nu', userId: 1, tipo: 'Ingreso' })
  check('nombrar una tarjeta en un ingreso no la asigna', nu.destino?.tipo !== 'credito', nu)
}

ingresos().then(() => {
  console.log(`\n${pass} pasaron, ${fail} fallaron`)
  process.exit(fail > 0 ? 1 : 0)
}).catch(e => { console.error('El harness truono:', e); process.exit(1) })
