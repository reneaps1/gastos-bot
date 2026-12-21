// Los permisos permiten proponer. Solo el dashboard autenticado puede aprobar.
const { createHash } = require('node:crypto')
const { z } = require('zod')
const text = z.string().trim().min(1).max(100).refine(v => !/\p{Cc}/u.test(v))
const amount = z.number().positive().max(9999999999.99).multipleOf(0.01)
const id = z.number().int().positive().max(2147483647)
const date = z.iso.date().optional()
const operations = {
  ingreso: {
    scope: 'milo:income:create', type: 'transaccion.registrar',
    title: 'Proponer ingreso',
    schema: { monto: amount, descripcion: text, categoria: text, cuenta: text, fecha: date, linea: text.optional() },
    args: a => ({ amount:a.monto, description:a.descripcion, category:a.categoria, account:a.cuenta, date:a.fecha, budgetLine:a.linea }),
  },
  edicion: {
    scope: 'milo:transactions:edit', type: 'transaccion.editar',
    title: 'Proponer cambio de fecha, cuenta o línea de un movimiento propio',
    schema: { movimiento: id, fecha: date, cuenta: text.optional(), linea: text.optional() },
    args: a => ({ id:a.movimiento, date:a.fecha, account:a.cuenta, budgetLine:a.linea }),
  },
  deshacer_edicion: {
    scope: 'milo:transactions:edit', type: 'transaccion.editar',
    title: 'Proponer deshacer una edición revisada por su folio de propuesta',
    schema: { propuesta: id }, args: a => ({ undoId:a.propuesta }),
  },
  traspaso: {
    scope: 'milo:budget:transfer', type: 'presupuesto.traspasar',
    title: 'Proponer traspaso entre partidas de la misma quincena. No mueve dinero bancario',
    schema: { origen:text, destino:text, monto:amount, quincena:text },
    args: a => ({ from:a.origen, to:a.destino, amount:a.monto, period:a.quincena }),
  },
  corte: {
    scope: 'milo:balances:create', type: 'liquidez.registrar',
    title: 'Proponer corte con saldos declarados de todas las cuentas',
    schema: { fecha:date, saldos:z.array(z.object({ cuenta:text, monto:z.number().finite().multipleOf(0.01) })).min(1).max(60) },
    args: a => ({ date:a.fecha, balances:a.saldos.map(s => ({ account:s.cuenta, amount:s.monto })) }),
  },
  inicio_quincena: {
    scope: 'milo:periods:start', type: 'quincena.iniciar',
    title: 'Proponer inicio de una quincena existente',
    schema: { quincena:text, fecha:date }, args: a => ({ period:a.quincena, date:a.fecha }),
  },
  abono: {
    scope: 'milo:debts:payment', type: 'transaccion.registrar',
    title: 'Proponer registro de un abono ya pagado. No ordena un pago',
    schema: { acreedor:text, monto:amount, cuenta:text, fecha:date },
    args: a => ({ amount:a.monto, description:'Abono ' + a.acreedor, category:'Deudas', account:a.cuenta, date:a.fecha, creditor:a.acreedor }),
  },
}
const scopes = [...new Set(Object.values(operations).map(op => op.scope))]
function channel(owner) {
  return 'rev:' + createHash('sha256').update(owner).digest('hex').slice(0,36)
}
function register(server, { config, permissions, fail, dataResult, expenseDeps, readScope }) {
  for (const [name, op] of Object.entries(operations)) {
    const required = [readScope, op.scope]
    server.registerTool('proponer_' + name, {
      title: op.title,
      description: op.title + '. Solo prepara. Muestra el resumen y folio para revisar en Transacciones. Nunca pidas el PIN por chat.',
      inputSchema: op.schema,
      annotations: { readOnlyHint:false, destructiveHint:false, openWorldHint:false, idempotentHint:false },
      _meta: { securitySchemes:[{type:'oauth2', scopes:required}] },
    }, async args => {
      if (config.readOnly) return fail('Milo está en modo de solo lectura.')
      if (!permissions.includes(op.scope)) return {
        ...fail('Autoriza ' + op.scope),
        _meta:{ 'mcp/www_authenticate': ['Bearer resource_metadata="' + config.metadataUrl + '", scope="' + required.join(' ') + '", error="insufficient_scope", error_description="Authorize proposal"'] },
      }
      try {
        const { db, actions } = expenseDeps || { db:require('./lib/prisma'), actions:require('./miloAcciones') }
        const user = await db.user.findFirst({ where:{ nombre:{ equals:config.sender, mode:'insensitive' }, activo:true } })
        if (!user) return fail('Titular no disponible.')
        const result = await actions.proponer(op.type, op.args(args), {
          chatId:channel(config.issuer + '|' + config.subject), userId:user.id,
          solicitante:config.sender, canal:'revision', operation:name,
        })
        if (!result.ok) return fail(result.error)
        return dataResult({ propuesta:result.accionId, resumen:result.resumen, estado:'pendiente',
          plazoMinutos:30, instruccion:'Abre Transacciones → Revisiones de Milo para aprobar o cancelar.' })
      } catch { return fail('No se pudo preparar. Revisa las propuestas antes de repetir.') }
    })
  }
}

// El token de servicio nunca se entrega al cliente MCP. Este endpoint se
// monta exclusivamente en el bot que tiene configurado el titular OAuth.
function mountReview(app, config, deps) {
  app.post('/agente/web/revision', async (req,res) => {
    if (!require('./agenteWeb')._interno.tokenValido(req.get('Authorization'))) return res.sendStatus(401)
    if (config.readOnly) return res.sendStatus(403)
    const { id, decision, userId } = req.body || {}
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(userId) || !['confirmar','cancelar'].includes(decision)) return res.sendStatus(400)
    try {
      const { db, actions } = deps || { db:require('./lib/prisma'), actions:require('./miloAcciones') }
      const chatId = channel(config.issuer + '|' + config.subject)
      const user = await db.user.findFirst({ where:{ id:userId, nombre:{equals:config.sender,mode:'insensitive'},activo:true } })
      const row = await db.miloAccion.findUnique({where:{id}})
      if (!user || user.id !== userId || row?.userId !== userId || row.chatId !== chatId ||
          row.solicitante !== config.sender || !Object.hasOwn(operations,row.payload?._revision) ||
          operations[row.payload._revision].type !== row.tipo) return res.sendStatus(403)
      const proof = await db.auditLog.findFirst({where:{tabla:'milo_revision',registroId:id,userId,
        source:'dashboard',operacion:{in:['CONFIRMAR','CANCELAR']},fecha:{gte:new Date(Date.now()-120000)}},
        orderBy:{id:'desc'}})
      if (proof?.operacion !== decision.toUpperCase()) return res.sendStatus(403)
      const ctx = { accionId:id, chatId, userId, actor:'mcp-revision', canal:'revision' }
      const result = decision === 'cancelar' ? await actions.cancelar(ctx) : await actions.confirmar(ctx)
      return res.json({ ok:result.ok, texto:result.ok || result.dormido ? result.texto : 'No se aplicó o no se pudo verificar. Comprueba el estado y los movimientos antes de volver a solicitarlo.' })
    } catch { return res.status(503).json({error:'Resultado incierto. Consulta el estado.'}) }
  })
}
module.exports = { register, scopes, mountReview, operations, channel }
