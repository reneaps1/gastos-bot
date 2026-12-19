const fin = require('./lib/finanzas-quincena')
const { fechaMexico, dbDate, ZONA_MEXICO } = require('./financeUtils')
const { png } = require('./reporteImagen')

async function datos(db, hoy) {
  const fecha = dbDate(hoy)
  const q = await db.quincena.findFirst({ where: { fechaInicio: { lte: fecha }, fechaFin: { gte: fecha } } })
  if (!q) throw new Error('Sin quincena activa')
  const [d, gastos, recientes] = await Promise.all([
    fin.cargarQuincena(db, q.id),
    db.transaccion.findMany({
      where: { tipo: 'Gasto', quincenaId: q.id },
      select: { monto: true, categoria: { select: { nombre: true } } },
    }),
    // También al inicio de una quincena se ven los últimos gastos del periodo anterior.
    db.transaccion.findMany({
      where: { tipo: 'Gasto', fecha: { lte: fecha } },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: 5,
      select: { fecha: true, descripcion: true, monto: true, presupuesto: { select: { descripcion: true } } },
    }),
  ])
  const limite = d.presupuestos.filter(p => fin.cuentaParaAgregados(p) && fin.tipoDeLinea(p) === 'Gasto')
    .reduce((s, p) => s + p.montoEfectivo, 0)
  return { hoy, q, ingresos: d.ingresosTotales, gastos, recientes, limite,
    libre: fin.calcularLibreDeQuincena(d), porPagar: fin.calcularFaltaPorPagar(d.presupuestos) }
}

async function foto(chat, d) {
  const body = new FormData()
  body.set('chat_id', String(chat))
  body.set('photo', new Blob([png(d)], { type: 'image/png' }), 'milo.png')
  const suma = d.recientes.reduce((s,g) => s + Number(g.monto), 0)
  const resumen = d.recientes.length ? `Últimos gastos (${d.recientes.length}) · ${fin.formatMXN(suma)} MXN` : 'Sin gastos recientes'
  body.set('caption', `Milo · ${d.q.codigo} · ${d.hoy}\n${resumen}`)
  const r = await fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/sendPhoto',
    { method: 'POST', body, signal: AbortSignal.timeout(25000) })
  if (!r.ok || !(await r.json()).ok) throw new Error('Telegram rechazó el reporte')
}

async function enviar(chat, diario = false, ahora = new Date(), db = require('./lib/prisma'), mandar = foto) {
  if (!chat || !require('./telegram').isAllowedChat(chat)) throw new Error('Destino no autorizado')
  const hoy = fechaMexico(ahora)
  const hora = Number(new Intl.DateTimeFormat('en-US',{timeZone:ZONA_MEXICO,hour:'numeric',hourCycle:'h23'}).format(ahora))
  if (diario && (hora < 8 || hora >= 20)) return { fueraDeHorario: true }
  // Serializa los intentos de cron entre instancias. Las consultas manuales son independientes.
  return db.$transaction(async tx => {
    const where = { tabla: 'reporte_matutino', registroId: Number(hoy.replaceAll('-', '')) }
    if (diario) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(48621, ${where.registroId}::int)`
      if (await tx.auditLog.findFirst({where})) return { yaEnviado: true }
    }
    const d = await datos(tx, hoy)
    await mandar(chat, d)
    if (diario) await tx.auditLog.create({data:{...where, operacion:'ENVIO', source:'telegram'}})
    return { enviado: true }
  }, {timeout:45000})
}

module.exports = { enviar, datos, foto }
