import assert from 'node:assert/strict'
import { tabla, tablaPDF, clave, valida } from '../dashboard/src/lib/banco.ts'
const header = ['Fecha', 'Descripción', 'Cargo', 'Abono', 'Moneda']
const row = ['19/12/2026', 'Café', '1,200.05', '', 'MXN']
const [f, g] = tabla([header, row, ['2026-12-20', 'Nómina', '', '20', 'MXN']])
assert.deepEqual(f, { fecha: '2026-12-19', descripcion: 'Café', centavos: -120005 })
assert.equal(g.centavos, 2000)
assert.equal(clave(f), clave({ ...f, descripcion: ' CAFE ' }))
assert.deepEqual(tablaPDF(['19/12/2026 Café -$1,200.05']), [f])
assert.deepEqual(
  tabla([
    ['Fecha', 'Concepto', 'Monto'],
    ['19/12/2026', 'Café', '-1200.05'],
  ]),
  [f],
)
for (const [i, value] of [
  [0, '31/02/2026'],
  [1, ''],
  [2, '-12'],
  [2, '1,20'],
  [3, '10'],
  [4, 'USD'],
]) {
  assert.throws(() => tabla([header, row.with(i, value)]))
}
assert.throws(() => tablaPDF(['19/12/2026 Café 1200.05']))
assert.throws(() => tablaPDF(['19/12/2026 Café -1200.05 +1045.00']))
assert.throws(() => tabla([header, ...Array(101).fill(row)]))
assert.equal(valida({ ...f, centavos: 0 }), false)
console.log('Banco OK')
