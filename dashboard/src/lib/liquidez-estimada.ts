import { prisma } from '@/lib/prisma'

// Saldo ESTIMADO por cuenta: lo que se capturo en el ultimo corte menos los
// gastos pagados con esa cuenta desde entonces. Es una referencia para
// comparar contra lo que se teclea en un corte nuevo, no un saldo: solo
// conoce los gastos. Ingresos, traspasos entre cuentas, retiros y pagos de
// tarjeta no se rastrean por cuenta, asi que una cuenta que recibio dinero
// va a mostrar un estimado menor al real.

export interface EstimadoCuenta {
  cuentaId: number
  nombre: string
  base: number
  gastado: number
  movimientos: number
  estimado: number
}

export interface LiquidezEstimada {
  base: { snapshotId: number; fechaCorte: string } | null
  cuentas: EstimadoCuenta[]
  sinCuenta: { total: number; movimientos: number }
  conTarjeta: { total: number; movimientos: number }
}

function redondear(valor: number) {
  return Math.round((valor + Number.EPSILON) * 100) / 100
}

/**
 * `hasta`: fecha del corte que se esta capturando o editando (default: ahora).
 * `excluirId`: al editar un corte, ese corte no puede ser su propia base.
 */
export async function calcularLiquidezEstimada(
  opciones: { hasta?: Date | null; excluirId?: number | null } = {},
): Promise<LiquidezEstimada> {
  const { hasta, excluirId } = opciones

  const base = await prisma.liquidezSnapshot.findFirst({
    where: {
      ...(excluirId ? { id: { not: excluirId } } : {}),
      ...(hasta ? { fechaCorte: { lt: hasta } } : {}),
    },
    include: { montos: { include: { cuenta: true } } },
    orderBy: [{ fechaCorte: 'desc' }, { fechaRegistro: 'desc' }, { id: 'desc' }],
  })

  const vacio = { total: 0, movimientos: 0 }
  if (!base) return { base: null, cuentas: [], sinCuenta: vacio, conTarjeta: vacio }

  // Misma frontera que la conciliacion (api/liquidez/descuadre): despues del
  // corte base y hasta el corte que se captura.
  const where = {
    tipo: 'Gasto' as const,
    estatus: 'Pagado' as const,
    fecha: { gt: base.fechaCorte, ...(hasta ? { lte: hasta } : {}) },
  }

  const [porCuenta, tarjeta, cuentasActivas] = await Promise.all([
    prisma.transaccion.groupBy({
      by: ['cuentaId'],
      where: { ...where, creditoId: null },
      _sum: { monto: true },
      _count: { _all: true },
    }),
    prisma.transaccion.aggregate({
      where: { ...where, creditoId: { not: null } },
      _sum: { monto: true },
      _count: { _all: true },
    }),
    prisma.cuenta.findMany({ where: { activo: true }, orderBy: { orden: 'asc' } }),
  ])

  const gasto = new Map<number | null, { total: number; movimientos: number }>()
  for (const fila of porCuenta) {
    gasto.set(fila.cuentaId, { total: Number(fila._sum.monto ?? 0), movimientos: fila._count._all })
  }

  const nombres = new Map<number, string>()
  const bases = new Map<number, number>()
  for (const cuenta of cuentasActivas) nombres.set(cuenta.id, cuenta.nombre)
  for (const monto of base.montos) {
    bases.set(monto.cuentaId, Number(monto.monto))
    if (!nombres.has(monto.cuentaId)) nombres.set(monto.cuentaId, monto.cuenta?.nombre ?? 'Cuenta')
  }

  const cuentas: EstimadoCuenta[] = [...nombres.entries()].map(([cuentaId, nombre]) => {
    const baseCuenta = bases.get(cuentaId) ?? 0
    const g = gasto.get(cuentaId) ?? vacio
    return {
      cuentaId,
      nombre,
      base: redondear(baseCuenta),
      gastado: redondear(g.total),
      movimientos: g.movimientos,
      estimado: redondear(baseCuenta - g.total),
    }
  })

  const sin = gasto.get(null) ?? vacio
  return {
    base: { snapshotId: base.id, fechaCorte: base.fechaCorte.toISOString() },
    cuentas,
    sinCuenta: { total: redondear(sin.total), movimientos: sin.movimientos },
    conTarjeta: { total: redondear(Number(tarjeta._sum.monto ?? 0)), movimientos: tarjeta._count._all },
  }
}
