import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { CAMPOS_TRANSACCION, origenDeLaPeticion, registrarAuditoria } from '@/lib/audit-log'
import { registrarCreacionPresupuesto } from '@/lib/presupuesto-cambios'

export async function GET() {
  const [cuentas, historial] = await Promise.all([
    prisma.cuenta.findMany({ where: { activo: true }, orderBy: { orden: 'asc' }, select: { id: true, nombre: true } }),
    prisma.transaccion.findMany({
      where: { OR: [{ presupuestoId: { not: null } }, { cuentaId: { not: null } }] },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: 500,
      select: { id: true, descripcion: true, tipo: true, cuentaId: true, presupuesto: { select: { descripcion: true, categoriaId: true } } },
    }),
  ])
  return NextResponse.json({ cuentas, historial })
}

class Conflicto extends Error {}
const idValido = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0

export async function POST(req: Request) {
  try {
    const lote = await req.json().catch(() => null)
    if (!Array.isArray(lote) || !lote.length || lote.length > 500 ||
        lote.some(a => !idValido(a?.id)) || new Set(lote.map(a => a.id)).size !== lote.length) {
      return NextResponse.json({ error: 'Lote inválido (máximo 500 movimientos).' }, { status: 400 })
    }
    const actor = (await getSession())?.username ?? null
    const origen = await origenDeLaPeticion()
    await prisma.$transaction(async tx => {
      const originales = await tx.transaccion.findMany({
        where: { id: { in: lote.map(a => a.id) } }, include: { categoria: true, quincena: true },
      })
      const cuentas = await tx.cuenta.findMany({ where: { activo: true }, select: { id: true } })
      const lineas = await tx.presupuesto.findMany({
        where: { id: { in: lote.map(a => a.linea).filter(idValido) }, estadoLinea: { in: ['Abierta', 'Cumplida'] } },
        include: { categoria: true },
      })
      for (const a of lote) {
        const antes = originales.find(t => t.id === a.id)
        const o = a.original
        if (!antes || !o || antes.presupuestoId !== null || antes.fecha.toISOString() !== o.fecha ||
            antes.cuentaId !== o.cuentaId || antes.creditoId !== o.creditoId || antes.quincenaId !== o.quincenaId ||
            antes.tipo !== o.tipo || antes.categoriaId !== o.categoriaId || antes.descripcion !== o.descripcion ||
            antes.monto.toString() !== String(o.monto)) {
          throw new Conflicto('Un movimiento cambió. Sincroniza y revisa los cambios antes de guardar.')
        }
        const fecha = new Date(a.fecha)
        if (typeof a.fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.fecha) ||
          !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== a.fecha ||
          (fecha.getTime() !== antes.fecha.getTime() && (fecha < antes.quincena.fechaInicio || fecha > antes.quincena.fechaFin))) {
          throw new Conflicto('Revisa la fecha de ' + antes.descripcion + ' dentro de su quincena.')
        }
        if (antes.creditoId != null || antes.tipo === 'Ahorro') {
          if (a.cuentaId !== antes.cuentaId) throw new Conflicto('No se puede cambiar la cuenta de un crédito o ahorro.')
        } else if (!cuentas.some(c => c.id === a.cuentaId)) {
          throw new Conflicto('Elige una cuenta activa para ' + antes.descripcion)
        }
        let presupuestoId: number
        if (a.linea === 'nueva') {
          if (typeof a.nombre !== 'string' || !a.nombre.trim() || a.nombre.length > 200 ||
              typeof a.importe !== 'string' || !/^\d{1,10}(\.\d{1,2})?$/.test(a.importe) || Number(a.importe) <= 0 ||
              antes.categoria.tipo !== antes.tipo || !antes.categoria.activo) throw new Conflicto('Revisa la nueva línea de ' + antes.descripcion)
          const creada = await tx.presupuesto.create({ data: {
            descripcion: a.nombre.trim(), categoriaId: antes.categoriaId, tipo: antes.tipo,
            quincenaId: antes.quincenaId, montoPresupuestado: a.importe,
          } })
          await registrarCreacionPresupuesto(tx, creada, actor)
          presupuestoId = creada.id
        } else {
          const linea = lineas.find(p => p.id === a.linea)
          if (!linea || linea.quincenaId !== antes.quincenaId || linea.categoria.tipo !== antes.tipo)
            throw new Conflicto('Revisa la línea de ' + antes.descripcion)
          presupuestoId = linea.id
        }
        const despues = await tx.transaccion.update({
          where: { id: antes.id, presupuestoId: null },
          data: { presupuestoId, fecha, cuentaId: a.cuentaId },
        })
        await registrarAuditoria(tx, { tabla: 'transacciones', registroId: antes.id, operacion: 'UPDATE',
          antes, despues, campos: CAMPOS_TRANSACCION, origen })
      }
    }, { isolationLevel: 'Serializable', timeout: 30000 })
    return NextResponse.json({ guardados: lote.length })
  } catch (err) {
    if (err instanceof Conflicto) return NextResponse.json({ error: err.message }, { status: 409 })
    if (err instanceof Error && 'code' in err && ['P2034','P2025'].includes(String(err.code)))
      return NextResponse.json({ error: 'Hubo cambios simultáneos. Sincroniza y vuelve a revisar.' }, { status: 409 })
    console.error('Error al asignar movimientos', err)
    return NextResponse.json({ error: 'No se pudo guardar el lote.' }, { status: 500 })
  }
}
