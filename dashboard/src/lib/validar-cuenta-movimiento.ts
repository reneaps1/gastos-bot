import { prisma } from '@/lib/prisma'

// De donde salio el dinero de un movimiento: una CUENTA (BBVA, Efectivo...)
// o una TARJETA / credito. Nunca las dos: un gasto con tarjeta no baja el
// saldo de ninguna cuenta hasta que la tarjeta se paga.
//
// Lo usan POST y PUT de /api/transacciones para que la regla viva en un solo
// lugar. Devuelve null si todo esta bien, o el error para contestar 400.
export async function validarCuentaMovimiento(
  cuentaId: number | null,
  creditoId: number | null,
): Promise<{ error: string } | null> {
  if (cuentaId != null && creditoId != null) {
    return { error: 'Un movimiento va a una cuenta o a una tarjeta, no a las dos' }
  }
  if (cuentaId != null) {
    if (!Number.isInteger(cuentaId)) return { error: 'cuentaId invalido' }
    const cuenta = await prisma.cuenta.findUnique({ where: { id: cuentaId }, select: { activo: true } })
    if (!cuenta) return { error: 'La cuenta no existe' }
    if (!cuenta.activo) return { error: 'La cuenta esta inactiva' }
  }
  if (creditoId != null) {
    if (!Number.isInteger(creditoId)) return { error: 'creditoId invalido' }
    const credito = await prisma.credito.findUnique({ where: { id: creditoId }, select: { activo: true } })
    if (!credito) return { error: 'La tarjeta o credito no existe' }
    if (!credito.activo) return { error: 'La tarjeta o credito esta inactivo' }
  }
  return null
}
