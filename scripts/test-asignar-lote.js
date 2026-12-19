const assert = require('node:assert/strict')
const { usarPrisma, requireDashboard } = require('./dashboard-ts')
const { POST } = requireDashboard('app/api/transacciones/asignar/route.ts')

const movimiento = {
  id: 1, quincenaId: 41, categoriaId: 3, descripcion: 'Despensa', monto: '100',
  cuentaId: null, creditoId: null, presupuestoId: null, tipo: 'Gasto',
  fecha: new Date('2026-12-19'), categoria: { activo: true, tipo: 'Gasto' },
  quincena: { fechaInicio: new Date('2026-12-15'), fechaFin: new Date('2026-12-31') },
}
const segundo = { ...movimiento, id: 2 }
const item = { id: 1, original: movimiento, cuentaId: 7, linea: 10, fecha: '2026-12-18' }
const nueva = { ...item, id: 2, original: segundo, linea: 'nueva', nombre: 'Mercado', importe: '125.50' }
const confirmados = []
usarPrisma({
  async $transaction(fn, options) {
    assert.equal(options.isolationLevel, 'Serializable')
    const cambios = []
    await fn({
      transaccion: {
        findMany: async () => [movimiento, segundo],
        update: async ({ where, data }) => {
          assert.equal(where.presupuestoId, null)
          cambios.push(data)
          return data
        },
      },
      cuenta: { findMany: async () => [{ id: 7 }] },
      presupuesto: {
        findMany: async () => [
          { id: 10, quincenaId: 41, categoria: { tipo: 'Gasto' } },
          { id: 11, quincenaId: 42, categoria: { tipo: 'Gasto' } },
          { id: 12, quincenaId: 41, categoria: { tipo: 'Ingreso' } },
        ],
        create: async ({ data }) => { cambios.push(data); return { id: 20 } },
      },
    })
    confirmados.push(...cambios)
  },
})

async function enviar(lote) {
  return POST(new Request('http://localhost/api/transacciones/asignar', { method: 'POST', body: JSON.stringify(lote) }))
}
async function probar() {
  assert.equal((await enviar([item, item])).status, 400)
  for (const cambio of [{ linea: 11 }, { linea: 12 }, { fecha: '2026-12-01' }, { cuentaId: 8 },
    { original: { ...movimiento, monto: '99' } }]) {
    assert.equal((await enviar([nueva, { ...item, ...cambio }])).status, 409)
    assert.equal(confirmados.length, 0)
  }
  assert.equal((await enviar([item, nueva])).body.guardados, 2)
  assert.equal(confirmados[0].presupuestoId, 10)
  assert.equal(confirmados[1].montoPresupuestado, '125.50')
  assert.equal(confirmados[2].presupuestoId, 20)
  console.log('OK asignación por lote y rechazo de conflictos')
}
probar().catch(error => { console.error(error); process.exitCode = 1 })
