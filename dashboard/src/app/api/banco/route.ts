import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { clave, normal, valida, type Fila } from '@/lib/banco'

type Movimiento = Fila & { categoriaId?: number; presupuestoId?: number; revisado?: boolean }
class Revisar extends Error {}
function exigir(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new Revisar(msg)
}
export async function POST(req: Request) {
  const session = await getSession()
  if (!session || session.servicio) return new Response(null, { status: 403 })
  try {
    const body = await req.json().catch(() => null)
    const { cuentaId, userId, filas, confirmar } = body ?? {}
    exigir(
      Number.isSafeInteger(cuentaId) &&
        Number.isSafeInteger(userId) &&
        Array.isArray(filas) &&
        filas.length &&
        filas.length <= 100 &&
        filas.every(valida),
      'Revisa cuenta, usuario y archivo.',
    )
    const datos: Movimiento[] = filas
    const fechas = datos.map((f) => Date.parse(f.fecha))
    const desde = new Date(Math.min(...fechas)),
      hasta = new Date(Math.max(...fechas))
    exigir(+hasta - +desde <= 366 * 86400000, 'Divide el archivo por año.')
    const result = await prisma.$transaction(
      async (tx) => {
        if (confirmar === true) await tx.$executeRaw`SELECT pg_advisory_xact_lock(48624, ${cuentaId}::int)`
        const cuenta = await tx.cuenta.findFirst({ where: { id: cuentaId, activo: true } })
        exigir(
          cuenta &&
            normal(cuenta.tipo ?? '') !== 'credito' &&
            (await tx.user.findFirst({ where: { id: userId, activo: true } })),
          'Usa una cuenta activa sin crédito y un usuario activo.',
        )
        const qs = await tx.quincena.findMany({
          where: { fechaInicio: { lte: hasta }, fechaFin: { gte: desde } },
        })
        const lineas = await tx.presupuesto.findMany({
          where: { quincenaId: { in: qs.map((q) => q.id) }, estadoLinea: 'Abierta' },
          select: { id: true, quincenaId: true, tipo: true, categoriaId: true, descripcion: true },
        })
        const cats = await tx.categoria.findMany({ where: { activo: true } })
        const txs = await tx.transaccion.findMany({
          where: { fecha: { gte: new Date(+desde - 2 * 86400000), lte: new Date(+hasta + 2 * 86400000) } },
          select: {
            id: true,
            descripcion: true,
            fecha: true,
            cuentaId: true,
            monto: true,
            tipo: true,
            source: true,
          },
        })
        const vistos = new Set<string>()
        const preview = datos.map((f) => {
          const fecha = new Date(f.fecha),
            tipo = f.centavos < 0 ? ('Gasto' as const) : ('Ingreso' as const)
          const q = qs.find((q) => q.fechaInicio <= fecha && fecha <= q.fechaFin)
          const opciones = lineas.filter((l) => l.quincenaId === q?.id && l.tipo === tipo)
          const similares = txs.filter(
            (t) =>
              t.tipo === tipo &&
              Math.round(Number(t.monto) * 100) === Math.abs(f.centavos) &&
              Math.abs(+t.fecha - +fecha) <= 172800000 &&
              (t.cuentaId === cuentaId || !t.cuentaId || normal(t.descripcion) === normal(f.descripcion)),
          )
          const misma = similares.find(
            (t) =>
              t.cuentaId === cuentaId &&
              +t.fecha === +fecha &&
              normal(t.descripcion) === normal(f.descripcion),
          )
          const repetida = vistos.has(clave(f))
          vistos.add(clave(f))
          const bloqueo = !q
            ? 'Sin quincena'
            : repetida
              ? 'Repetido en archivo'
              : misma
                ? 'Ya registrado #' + misma.id
                : ''
          const coincidencia = similares
            .map((t) => '#' + t.id + ' ' + t.descripcion + ' (' + (t.source ?? 'Milo') + ')')
            .join(', ')
          const matches = opciones.filter(
            (l) => normal(l.descripcion).length > 2 && normal(f.descripcion).includes(normal(l.descripcion)),
          )
          const sugerida = matches.length === 1 ? matches[0] : undefined
          const cat = cats.filter((c) => c.tipo === tipo && normal(f.descripcion).includes(normal(c.nombre)))
          return {
            bloqueo,
            coincidencia,
            opciones,
            quincenaId: q?.id,
            tipo,
            categoriaId: sugerida?.categoriaId ?? (cat.length === 1 ? cat[0].id : 0),
            presupuestoId: sugerida?.id ?? 0,
          }
        })
        if (confirmar !== true) return { preview }
        const batch = await tx.importBatch.create({
          data: { fuente: 'banco', usuarioId: userId, totalFilas: datos.length },
        })
        for (const [i, f] of datos.entries()) {
          const p = preview[i]
          exigir(
            !p.bloqueo && p.quincenaId && !(!f.revisado && p.coincidencia),
            'Actualiza la vista previa. Hay coincidencias o filas inválidas.',
          )
          const cat = cats.find((c) => c.id === f.categoriaId && c.tipo === p.tipo)
          exigir(
            cat &&
              (!f.presupuestoId ||
                p.opciones.some((l) => l.id === f.presupuestoId && l.categoriaId === cat.id)),
            'Revisa la categoría y línea de cada movimiento.',
          )
          const t = await tx.transaccion.create({
            data: {
              fecha: new Date(f.fecha),
              quincenaId: p.quincenaId,
              quincenaConsumoId: p.quincenaId,
              descripcion: f.descripcion,
              monto: Math.abs(f.centavos) / 100,
              userId,
              cuentaId,
              tipo: p.tipo,
              categoriaId: cat.id,
              presupuestoId: f.presupuestoId || null,
              estatus: 'Pagado',
              source: 'banco',
              notas: 'Lote bancario #' + batch.id,
            },
          })
          await tx.auditLog.create({
            data: {
              tabla: 'transacciones',
              registroId: t.id,
              operacion: 'INSERT',
              userId,
              source: 'banco',
              valorNuevo: JSON.stringify({ lote: batch.id, monto: t.monto, cuentaId }),
            },
          })
        }
        await tx.importBatch.update({
          where: { id: batch.id },
          data: { estado: 'completado', importadas: datos.length, fechaFin: new Date() },
        })
        return { lote: batch.id }
      },
      { timeout: 20000 },
    )
    return Response.json(result)
  } catch (e) {
    return Response.json(
      {
        error:
          e instanceof Revisar
            ? e.message
            : 'No se pudo verificar el lote. Revisa Transacciones antes de repetir.',
      },
      { status: e instanceof Revisar ? 400 : 500 },
    )
  }
}
