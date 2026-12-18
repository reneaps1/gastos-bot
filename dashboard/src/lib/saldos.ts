import { getMexicoDateString } from '@/lib/quincena-selection'
import { prisma } from '@/lib/prisma'
import { faltaPorPagarDeQuincena } from '@/lib/cierre-quincena-server'
import { saldoDeCredito } from '@/lib/saldo-credito'

// Saldo CALCULADO por cuenta: lo que se capturo en el ultimo corte, mas los
// ingresos que llegaron a esa cuenta, menos los gastos pagados con ella desde
// entonces. Es la respuesta a "cuanto tengo" sin capturar un corte cada vez.
//
// No es un saldo del banco: los traspasos entre cuentas, los retiros de
// cajero, el ahorro y los pagos de tarjeta no se rastrean por cuenta. El
// siguiente corte vuelve a poner el saldo real. La pantalla lo dice.
//
// La misma cuenta se hace en el bot (estimadoDesdeCorte en src/miloTools.js):
// si cambias la regla aqui, cambiala alla.

export interface SaldoCuenta {
  cuentaId: number
  nombre: string
  tipo: string | null
  icono: string | null
  activa: boolean
  /** Monto de la cuenta en el corte base. */
  base: number
  ingresos: number
  gastos: number
  movimientos: number
  saldo: number
}

interface Conteo { total: number; movimientos: number }

export interface SaldosCalculados {
  base: { snapshotId: number; fechaCorte: string } | null
  cuentas: SaldoCuenta[]
  sinCuenta: { gastos: Conteo; ingresos: Conteo }
  conTarjeta: Conteo
}

function redondear(valor: number) {
  return Math.round((valor + Number.EPSILON) * 100) / 100
}

const CERO: Conteo = { total: 0, movimientos: 0 }

/**
 * `hasta`: fecha del corte que se esta capturando o editando (default: ahora).
 * `excluirId`: al editar un corte, ese corte no puede ser su propia base.
 */
export async function calcularSaldos(
  opciones: { hasta?: Date | null; excluirId?: number | null } = {},
): Promise<SaldosCalculados> {
  const { hasta, excluirId } = opciones

  const base = await prisma.liquidezSnapshot.findFirst({
    where: {
      ...(excluirId ? { id: { not: excluirId } } : {}),
      ...(hasta ? { fechaCorte: { lt: hasta } } : {}),
    },
    include: { montos: { include: { cuenta: true } } },
    orderBy: [{ fechaCorte: 'desc' }, { fechaRegistro: 'desc' }, { id: 'desc' }],
  })

  const vacio = { gastos: CERO, ingresos: CERO }
  if (!base) return { base: null, cuentas: [], sinCuenta: vacio, conTarjeta: CERO }

  // Misma frontera que la conciliacion (api/liquidez/descuadre): despues del
  // corte base y hasta el corte que se captura. Solo lo Pagado mueve dinero.
  const where = {
    estatus: 'Pagado' as const,
    fecha: { gt: base.fechaCorte, ...(hasta ? { lte: hasta } : {}) },
  }

  const [porCuenta, tarjeta, cuentasActivas] = await Promise.all([
    prisma.transaccion.groupBy({
      by: ['cuentaId', 'tipo'],
      where: { ...where, tipo: { in: ['Gasto', 'Ingreso'] }, creditoId: null },
      _sum: { monto: true },
      _count: { _all: true },
    }),
    prisma.transaccion.aggregate({
      where: { ...where, tipo: 'Gasto', creditoId: { not: null } },
      _sum: { monto: true },
      _count: { _all: true },
    }),
    prisma.cuenta.findMany({ where: { activo: true }, orderBy: [{ orden: 'asc' }, { id: 'asc' }] }),
  ])

  const clave = (cuentaId: number | null, tipo: string) => `${cuentaId ?? 'x'}:${tipo}`
  const movs = new Map<string, Conteo>()
  for (const fila of porCuenta) {
    movs.set(clave(fila.cuentaId, fila.tipo), { total: Number(fila._sum.monto ?? 0), movimientos: fila._count._all })
  }

  type Ficha = { nombre: string; tipo: string | null; icono: string | null; activa: boolean }
  const fichas = new Map<number, Ficha>()
  const bases = new Map<number, number>()
  for (const c of cuentasActivas) fichas.set(c.id, { nombre: c.nombre, tipo: c.tipo, icono: c.icono, activa: true })
  for (const m of base.montos) {
    bases.set(m.cuentaId, Number(m.monto))
    if (!fichas.has(m.cuentaId)) {
      fichas.set(m.cuentaId, { nombre: m.cuenta?.nombre ?? 'Cuenta', tipo: m.cuenta?.tipo ?? null, icono: m.cuenta?.icono ?? null, activa: false })
    }
  }

  const cuentas: SaldoCuenta[] = [...fichas.entries()].map(([cuentaId, ficha]) => {
    const baseCuenta = bases.get(cuentaId) ?? 0
    const g = movs.get(clave(cuentaId, 'Gasto')) ?? CERO
    const i = movs.get(clave(cuentaId, 'Ingreso')) ?? CERO
    return {
      cuentaId,
      ...ficha,
      base: redondear(baseCuenta),
      ingresos: redondear(i.total),
      gastos: redondear(g.total),
      movimientos: g.movimientos + i.movimientos,
      saldo: redondear(baseCuenta + i.total - g.total),
    }
  })

  const sinG = movs.get(clave(null, 'Gasto')) ?? CERO
  const sinI = movs.get(clave(null, 'Ingreso')) ?? CERO
  return {
    base: { snapshotId: base.id, fechaCorte: base.fechaCorte.toISOString() },
    cuentas,
    sinCuenta: {
      gastos: { total: redondear(sinG.total), movimientos: sinG.movimientos },
      ingresos: { total: redondear(sinI.total), movimientos: sinI.movimientos },
    },
    conTarjeta: { total: redondear(Number(tarjeta._sum.monto ?? 0)), movimientos: tarjeta._count._all },
  }
}

// ---- La vista de Saldos ------------------------------------------------------

// Tarjetas y lineas con las que se paga (mismo criterio que el bot en
// src/cuentaGasto.js). Un prestamo no es "lo que debo en tarjetas".
const TIPOS_TARJETA = ['Tarjeta', 'CreditoTienda', 'LineaCredito'] as const

export interface SaldoTarjeta {
  creditoId: number
  nombre: string
  /** Lo que el modulo de Creditos dice que se debe (pagos programados). */
  saldo: number
  /** Gastos ligados a la tarjeta que no tienen pagos programados. */
  sinProgramar: number
  debe: number
}

export interface VistaSaldos extends SaldosCalculados {
  diasDelCorte: number | null
  /** Lo que suman las tarjetas de cuenta, sin tocar. */
  totalDesglosado: number
  /** Efecto neto de los movimientos que no dicen de que cuenta salieron
   *  (ingresos menos gastos). Negativo = dinero que ya salio y no se sabe de
   *  donde. */
  netoSinAsignar: number
  /** El desglose MAS el neto sin asignar. Es la cifra honesta: el desglose
   *  solo no se puede presentar como "cuanto tengo" cuando hay gastos
   *  registrados que ninguna cuenta absorbio -- se lee como si no se hubiera
   *  gastado nada. */
  totalEnCuentas: number
  tarjetas: SaldoTarjeta[]
  deudaTarjetas: number
  neto: number
  quincena: { id: number; codigo: string } | null
  faltaPorPagar: number
  libre: number
}

export async function calcularVistaSaldos(): Promise<VistaSaldos> {
  // El dia de Mexico, no el reloj UTC: de 6 pm a medianoche ya es "mañana"
  // en UTC y la quincena activa y la edad del corte salian corridas un dia.
  const hoy = new Date(`${getMexicoDateString()}T00:00:00.000Z`)
  const [saldos, creditos, sueltas, quincena] = await Promise.all([
    calcularSaldos(),
    prisma.credito.findMany({
      where: { activo: true, tipoCredito: { in: [...TIPOS_TARJETA] } },
      include: { pagos: { select: { estatus: true, montoTotal: true } } },
      orderBy: { nombre: 'asc' },
    }),
    prisma.transaccion.groupBy({
      by: ['creditoId'],
      where: { tipo: 'Gasto', creditoId: { not: null }, creditoPagos: { none: {} } },
      _sum: { monto: true },
    }),
    prisma.quincena.findFirst({
      where: { fechaInicio: { lte: hoy }, fechaFin: { gte: hoy } },
      orderBy: { fechaInicio: 'desc' },
    }),
  ])

  const sinProgramar = new Map(sueltas.map(f => [f.creditoId, Number(f._sum.monto ?? 0)]))
  const tarjetas: SaldoTarjeta[] = creditos.map(c => {
    const { saldo } = saldoDeCredito(c, c.pagos)
    const suelto = sinProgramar.get(c.id) ?? 0
    return { creditoId: c.id, nombre: c.nombre, saldo: redondear(saldo), sinProgramar: redondear(suelto), debe: redondear(saldo + suelto) }
  })

  const totalDesglosado = redondear(saldos.cuentas.reduce((s, c) => s + c.saldo, 0))
  // Los movimientos sin cuenta no se pueden repartir (no se sabe de cual
  // salieron), pero si se pueden descontar del total: el dinero ya se movio.
  // Por eso el desglose por cuenta NO los lleva y el total si.
  const netoSinAsignar = redondear(saldos.sinCuenta.ingresos.total - saldos.sinCuenta.gastos.total)
  const totalEnCuentas = redondear(totalDesglosado + netoSinAsignar)
  const deudaTarjetas = redondear(tarjetas.reduce((s, t) => s + t.debe, 0))
  const faltaPorPagar = quincena ? redondear(await faltaPorPagarDeQuincena(quincena.id)) : 0
  const diasDelCorte = saldos.base
    ? Math.max(0, Math.floor((hoy.getTime() - new Date(saldos.base.fechaCorte).getTime()) / (24 * 60 * 60 * 1000)))
    : null

  return {
    ...saldos,
    diasDelCorte,
    totalDesglosado,
    netoSinAsignar,
    totalEnCuentas,
    tarjetas,
    deudaTarjetas,
    neto: redondear(totalEnCuentas - deudaTarjetas),
    quincena: quincena ? { id: quincena.id, codigo: quincena.codigo } : null,
    faltaPorPagar,
    libre: redondear(totalEnCuentas - faltaPorPagar),
  }
}
