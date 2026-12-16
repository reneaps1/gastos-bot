// Lo que se debe de un credito, a partir de sus pagos. Lo comparten
// /api/creditos y la vista de Saldos para que no puedan dar numeros distintos.
//
// Con pagos pendientes o vencidos, se debe su suma. Sin ellos (una tarjeta sin
// calendario cargado), se debe el monto original menos lo ya pagado.
export function saldoDeCredito(
  credito: { montoOriginal?: unknown; saldoInicial?: unknown },
  pagos: { estatus: string; montoTotal: unknown }[],
) {
  const pendiente = pagos
    .filter(p => p.estatus === 'Pendiente' || p.estatus === 'Vencido')
    .reduce((sum, p) => sum + Number(p.montoTotal), 0)
  const pagado = pagos
    .filter(p => p.estatus === 'Pagado')
    .reduce((sum, p) => sum + Number(p.montoTotal), 0)
  const base = Number(credito.montoOriginal ?? credito.saldoInicial ?? 0)
  const saldo = pendiente > 0 ? pendiente : Math.max(base - pagado, 0)
  return { pendiente, pagado, saldo }
}
