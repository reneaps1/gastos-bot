import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { resolverTipoYDireccion } from '@/lib/transaccion-ahorro'
import { validarCuentaMovimiento } from '@/lib/validar-cuenta-movimiento'
import { validarEnlacePresupuesto } from '@/lib/validar-enlace-presupuesto'
import { CAMPOS_TRANSACCION, origenDeLaPeticion, registrarAuditoria } from '@/lib/audit-log'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: idStr } = await params
    const id = parseInt(idStr)
    if (isNaN(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    const transaccion = await prisma.transaccion.findUnique({
      where: { id },
      include: { categoria: true, user: true, quincena: true, metodoPago: true, presupuesto: true, cuenta: true, credito: { select: { id: true, nombre: true } } },
    })

    if (!transaccion) {
      return NextResponse.json({ error: 'Transacción not found' }, { status: 404 })
    }

    return NextResponse.json(transaccion)
  } catch (error) {
    console.error('Error fetching transaccion:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: idStr } = await params
    const id = parseInt(idStr)
    if (isNaN(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    const body = await request.json()
    const { fecha, quincenaId, userId, descripcion, categoriaId, tipo, direccion, apartadoId, monto, metodoPagoId, estatus, notas, presupuestoId, cuentaId, creditoId } = body

    // Si cambia la categoria, el tipo, o la direccion, hay que re-resolver
    // contra la categoria efectiva para que una transaccion de "Ahorro"
    // nunca pueda terminar con otro tipo (ver @/lib/transaccion-ahorro).
    let tipoResuelto: string | undefined
    let direccionResuelta: string | null | undefined
    if (categoriaId !== undefined || tipo !== undefined || direccion !== undefined) {
      const current = await prisma.transaccion.findUnique({ where: { id }, select: { categoriaId: true } })
      if (!current) {
        return NextResponse.json({ error: 'Transacción not found' }, { status: 404 })
      }
      const effectiveCategoriaId = categoriaId ? parseInt(categoriaId) : current.categoriaId
      const categoria = await prisma.categoria.findUnique({ where: { id: effectiveCategoriaId } })
      if (!categoria) {
        return NextResponse.json({ error: 'Categoria not found' }, { status: 400 })
      }
      const resuelto = resolverTipoYDireccion(categoria.tipo, tipo, direccion)
      tipoResuelto = resuelto.tipo
      direccionResuelta = resuelto.direccion
    }

    // La linea de presupuesto tiene que ser de la misma quincena que la
    // transaccion. Hay que mirar las dos juntas porque cualquiera de las dos
    // puede venir en el body: asignar una linea de otra quincena se rechaza, y
    // mover la transaccion a otra quincena suelta el enlace que acaba de dejar
    // de tener sentido (en vez de dejarlo sumando en la quincena equivocada).
    // La categoria se trata aparte, mas abajo: ahi no hay rechazo, solo se
    // suelta un enlace heredado que el cambio de categoria dejo descolocado.
    let presupuestoIdFinal: number | null | undefined =
      presupuestoId !== undefined ? (presupuestoId ? parseInt(presupuestoId) : null) : undefined

    if (quincenaId || categoriaId || presupuestoIdFinal !== undefined) {
      const actual = await prisma.transaccion.findUnique({
        where: { id },
        select: { quincenaId: true, categoriaId: true, presupuestoId: true },
      })
      if (!actual) {
        return NextResponse.json({ error: 'Transacción not found' }, { status: 404 })
      }
      const quincenaFinal = quincenaId ? parseInt(quincenaId) : actual.quincenaId
      const enlaceAValidar = presupuestoIdFinal !== undefined ? presupuestoIdFinal : actual.presupuestoId
      const enlaceInvalido = await validarEnlacePresupuesto(enlaceAValidar, quincenaFinal)

      if (enlaceInvalido) {
        // Enlace explicito en el body: es un error del que llama.
        if (presupuestoIdFinal !== undefined) {
          return NextResponse.json({ error: enlaceInvalido.error }, { status: 400 })
        }
        // Enlace heredado que dejo de cuadrar al mover de quincena: se suelta.
        presupuestoIdFinal = null
      }

      // Cambiar de categoria puede dejar el enlace cruzado: la linea sigue
      // siendo de la quincena correcta, pero ya no es de la categoria de la
      // transaccion.
      //
      // ANTES esto soltaba el enlace en silencio cuando cuadraba con la
      // categoria anterior. Eso tenia sentido cuando cruzar era una rareza; ya
      // no lo es: la clasificacion se entra por la linea, y un cruce es un
      // estado normal, visible en la tabla y medido por el check 21 de
      // scripts/audit-datos.sql. Borrar la asignacion de alguien sin avisar es
      // justo la sobrescritura silenciosa que este cambio existe para evitar.
      //
      // Lo que SI se suelta es el cruce de TIPO, y esa es otra cosa: los
      // agregados filtran por `categoria.tipo` (ver calcularFaltaPorPagar en
      // @/lib/presupuesto-totales y @/lib/cierre-quincena), asi que un Gasto
      // colgado de una linea de Ingreso no lo cuenta nadie -- el monto no
      // cambia de columna, desaparece. Ahi soltar el enlace es lo correcto.
      if (categoriaId && presupuestoIdFinal === undefined && actual.presupuestoId != null) {
        const categoriaFinal = parseInt(categoriaId)
        if (categoriaFinal !== actual.categoriaId) {
          const [linea, categoriaNueva] = await Promise.all([
            prisma.presupuesto.findUnique({
              where: { id: actual.presupuestoId },
              select: { categoria: { select: { tipo: true } } },
            }),
            prisma.categoria.findUnique({
              where: { id: categoriaFinal },
              select: { tipo: true },
            }),
          ])
          if (linea && categoriaNueva && linea.categoria?.tipo !== categoriaNueva.tipo) {
            presupuestoIdFinal = null
          }
        }
      }
    }

    const antes = await prisma.transaccion.findUnique({ where: { id } })
    if (!antes) {
      return NextResponse.json({ error: 'Transacción not found' }, { status: 404 })
    }
    const origen = await origenDeLaPeticion()
    if (origen.source === 'mcp') return NextResponse.json({error:'Permiso insuficiente'},{status:403})
    let esperado: Record<string,unknown> | undefined
    if (origen.source === 'mcp-revision') {
      if (!origen.userId || !Number.isSafeInteger(body.revisionId)) return NextResponse.json({error:'Revisión inválida'},{status:403})
      const row = await prisma.miloAccion.findFirst({where:{id:body.revisionId,userId:origen.userId,
        estado:'ejecutando',tipo:'transaccion.editar',chatId:{startsWith:'rev:'}}})
      const p = row?.payload as {id:number,cambios:Record<string,unknown>,huella:Record<string,unknown>} | undefined
      if (!p || p.id!==id || !p.huella || Object.keys(body).some(k=> k!=='revisionId' &&
          (!['fecha','quincenaId','cuentaId','presupuestoId'].includes(k) || body[k]!==p.cambios[k])) ||
          Object.keys(p.cambios).some(k=>body[k]!==p.cambios[k])) {
        return NextResponse.json({error:'La edición no coincide.'},{status:403})
      }
      esperado = p.huella
    }

    // De donde salio el dinero: una cuenta o una tarjeta, nunca las dos (ver
    // @/lib/validar-cuenta-movimiento). Elegir una suelta la otra.
    //
    // Ligar a una tarjeta desde aqui es SOLO el enlace (lo que hace el POST
    // cuando no trae fechaPagoProgramada): no programa pagos. Un movimiento
    // que ya tiene pagos programados (compra a meses) no se re-liga por aqui,
    // porque esos pagos seguirian apuntando a la tarjeta anterior.
    let cuentaIdFinal: number | null | undefined =
      cuentaId !== undefined ? (cuentaId ? parseInt(cuentaId) : null) : undefined
    let creditoIdFinal: number | null | undefined =
      creditoId !== undefined ? (creditoId ? parseInt(creditoId) : null) : undefined
    if (cuentaIdFinal !== undefined || creditoIdFinal !== undefined) {
      if (creditoIdFinal !== undefined && creditoIdFinal !== antes.creditoId) {
        const pagos = await prisma.creditoPago.count({ where: { transaccionId: id } })
        if (pagos > 0) {
          return NextResponse.json({ error: 'Este movimiento tiene pagos programados; su tarjeta se cambia desde Transacciones' }, { status: 400 })
        }
      }
      if (cuentaIdFinal != null && creditoIdFinal === undefined && antes.creditoId != null) {
        const pagos = await prisma.creditoPago.count({ where: { transaccionId: id } })
        if (pagos > 0) {
          return NextResponse.json({ error: 'Este movimiento es una compra a credito con pagos programados; no puede pasar a una cuenta' }, { status: 400 })
        }
        creditoIdFinal = null
      }
      if (creditoIdFinal != null && cuentaIdFinal === undefined) cuentaIdFinal = null
      const invalida = await validarCuentaMovimiento(cuentaIdFinal ?? null, creditoIdFinal ?? null, antes.tipo)
      if (invalida) {
        return NextResponse.json({ error: invalida.error }, { status: 400 })
      }
    }

    // El cambio y su bitacora van en la misma transaccion de base: un cambio
    // financiero sin rastro es justo lo que audit_log existe para evitar.
    const transaccion = await prisma.$transaction(async tx => {
      if (esperado) {
        await tx.$queryRaw`SELECT id FROM transacciones WHERE id = ${id}::int FOR UPDATE`
        const actual = await tx.transaccion.findUnique({where:{id}})
        if (!actual || actual.userId !== origen.userId || Object.entries(esperado).some(([k,v]) => {
          const valor = actual[k as keyof typeof actual]
          return (k==='monto' ? Number(valor) : valor instanceof Date ? valor.toISOString().slice(0,10) : valor) !== v
        })) throw new Error('El movimiento cambió durante la revisión.')
      }
      const actualizada = await tx.transaccion.update({
        where: { id },
        data: {
          ...(fecha && { fecha: new Date(fecha) }),
          ...(quincenaId && { quincenaId: parseInt(quincenaId) }),
          ...(userId !== undefined && { userId: userId ? parseInt(userId) : null }),
          ...(descripcion && { descripcion }),
          ...(categoriaId && { categoriaId: parseInt(categoriaId) }),
          ...(tipoResuelto !== undefined && { tipo: tipoResuelto, direccion: direccionResuelta }),
          ...(apartadoId !== undefined && { apartadoId: apartadoId ? parseInt(apartadoId) : null }),
          ...(monto !== undefined && { monto: parseFloat(monto) }),
          ...(metodoPagoId !== undefined && { metodoPagoId: metodoPagoId ? parseInt(metodoPagoId) : null }),
          ...(estatus && { estatus }),
          ...(notas !== undefined && { notas }),
          ...(presupuestoIdFinal !== undefined && { presupuestoId: presupuestoIdFinal }),
          ...(cuentaIdFinal !== undefined && { cuentaId: cuentaIdFinal }),
          ...(creditoIdFinal !== undefined && { creditoId: creditoIdFinal }),
        },
        // metodoPago va incluido igual que en el GET de la lista: quien parchea
        // su copia local con esta respuesta (la edicion inline de la tabla)
        // necesita el nombre, no solo el metodoPagoId.
        include: { categoria: true, user: true, quincena: true, metodoPago: true, presupuesto: true, cuenta: true, credito: { select: { id: true, nombre: true } } },
      })
      await registrarAuditoria(tx, {
        tabla: 'transacciones', registroId: id, operacion: 'UPDATE',
        antes, despues: actualizada, campos: CAMPOS_TRANSACCION, origen,
      })
      return actualizada
    })

    return NextResponse.json(transaccion)
  } catch (error) {
    console.error('Error updating transaccion:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: idStr } = await params
    const id = parseInt(idStr)
    if (isNaN(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    const antes = await prisma.transaccion.findUnique({ where: { id } })
    if (!antes) {
      return NextResponse.json({ error: 'Transacción not found' }, { status: 404 })
    }
    const origen = await origenDeLaPeticion()

    // Se guarda el movimiento completo en la bitacora antes de borrarlo, en la
    // misma transaccion: asi un borrado siempre se puede reconstruir.
    await prisma.$transaction(async tx => {
      await registrarAuditoria(tx, {
        tabla: 'transacciones', registroId: id, operacion: 'DELETE',
        antes, despues: null, campos: CAMPOS_TRANSACCION, origen,
      })
      await tx.transaccion.delete({ where: { id } })
    })

    return NextResponse.json({ message: 'Transacción deleted' })
  } catch (error) {
    console.error('Error deleting transaccion:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
