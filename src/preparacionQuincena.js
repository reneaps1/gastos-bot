// Que le falta a una quincena para estar lista.
//
// "Iniciar una quincena" no es una operacion: una quincena empieza sola cuando
// la fecha cae en su rango. Lo que una persona hace al cambiar de quincena son
// pasos sueltos en cuatro pantallas del dashboard (Presupuesto, Referencias,
// Cierre, Periodos de pago) y nada los junta. Este diagnostico los junta en
// una sola lectura, para que el agente arme el plan completo sin preguntar
// (herramienta get_period_readiness) y para que la iniciativa sepa si tiene
// algo que decir (src/iniciativaMilo.js).
//
// Solo lee. Usa la misma matematica de lineas que el dashboard
// (src/lib/finanzas-quincena.js).

const finanzas = require('./lib/finanzas-quincena')
const { fechaMexico, normalize } = require('./financeUtils')
const { lastBusinessDayOfMonth } = require('./quincenas')

const MAX_LISTA = 40
// Con menos periodos que esto por delante hay que cargar mas: despues del
// ultimo, toda fecha cae en "Sin quincena" y el bot no puede registrar gastos.
const MIN_PERIODOS_ADELANTE = 2

const r2 = n => Math.round(Number(n || 0) * 100) / 100
const iso = d => (d ? new Date(d).toISOString().slice(0, 10) : null)
const numero = v => (v == null ? null : Number(v))

function sumarDias(fechaISO, dias) {
  const d = new Date(`${fechaISO}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

// Fechas sugeridas para el periodo que sigue al ultimo cargado, con la regla
// de DEVELOPMENT_POLICY.md: un periodo que empieza en la primera mitad del mes
// cierra el 14; uno que empieza a mediados cierra el ultimo dia habil del mes.
// Es una PROYECCION: las fechas reales siguen el dia de pago de la nomina.
function sugerirSiguientePeriodo(ultimo) {
  if (!ultimo) return null
  const inicio = sumarDias(iso(ultimo.fechaFin), 1)
  const [y, m, d] = inicio.split('-').map(Number)
  const finDeMes = iso(lastBusinessDayOfMonth(y, m - 1))
  let fin
  if (d < 15) fin = `${inicio.slice(0, 8)}14`
  else if (finDeMes >= inicio) fin = finDeMes
  else {
    // Empieza despues del ultimo dia habil (p. ej. un 31): cierra el 14 siguiente.
    const sig = new Date(Date.UTC(y, m, 14))
    fin = iso(sig)
  }
  const n = /^Q(\d+)$/i.exec(ultimo.codigo || '')
  return { code: n ? `Q${Number(n[1]) + 1}` : null, start: inicio, end: fin, projected: true }
}

function describirLinea(l) {
  return {
    id: l.id,
    name: l.descripcion,
    category: l.categoria?.nombre || null,
    type: finanzas.tipoDeLinea(l),
    amount: r2(l.montoEfectivo),
    classification: l.clasificacion || null,
    recurrent: Boolean(l.recurrente),
  }
}

const claveDeLinea = l => `${normalize(l.descripcion)}|${l.categoriaId}`

async function periodosAdelante(prisma, q) {
  const [cuantos, ultimo] = await Promise.all([
    prisma.quincena.count({ where: { fechaInicio: { gt: q.fechaFin } } }),
    prisma.quincena.findFirst({ orderBy: { fechaFin: 'desc' } }),
  ])
  return { cuantos, ultimo }
}

// `q` es la fila de la quincena a revisar; `anterior`, la que la precede (o null).
async function diagnostico(prisma, q, anterior, { hoy = fechaMexico() } = {}) {
  const inicio = iso(q.fechaInicio)
  const fin = iso(q.fechaFin)

  const [lineasCrudas, adelante, config, corte] = await Promise.all([
    finanzas.cargarLineasDeQuincena(prisma, q.id),
    periodosAdelante(prisma, q),
    prisma.configuracion.findFirst({ orderBy: { id: 'asc' } }).catch(() => null),
    prisma.liquidezSnapshot.findFirst({ orderBy: [{ fechaCorte: 'desc' }, { id: 'desc' }] }).catch(() => null),
  ])
  const lineas = lineasCrudas.filter(finanzas.cuentaParaAgregados)
  const tiene = new Set(lineas.map(claveDeLinea))
  const series = new Set(lineas.map(l => l.recurrenciaGrupoId).filter(Boolean))

  // ---- Lo que viene de las quincenas anteriores -------------------------------
  //
  // No basta con comparar contra la anterior: lo MENSUAL va una quincena si y
  // otra no. La renta de la primera quincena no "falta" en la segunda, y la
  // colegiatura que se pago hace dos quincenas si toca en esta. Por eso se
  // miran dos quincenas hacia atras y cada candidata lleva su `pattern`:
  //   'cada quincena'        estuvo en las dos anteriores
  //   'mensual, toca en esta' estuvo hace dos quincenas y no en la anterior
  //   'solo en la anterior'  puntual, o mensual que no toca en esta
  //   null                   no hay historial de hace dos quincenas
  let faltanDeLaAnterior = []
  let porPagarAnterior = []
  let movimientosPendientes = []
  let dosAtras = null
  let hayHistorial = false
  if (anterior) {
    dosAtras = await prisma.quincena.findFirst({ where: { fechaInicio: { lt: anterior.fechaInicio } }, orderBy: { fechaInicio: 'desc' } })
    const previas = (await finanzas.cargarLineasDeQuincena(prisma, anterior.id)).filter(finanzas.cuentaParaAgregados)
    const antiguas = dosAtras
      ? (await finanzas.cargarLineasDeQuincena(prisma, dosAtras.id)).filter(finanzas.cuentaParaAgregados)
      : []
    // Una quincena de hace dos SIN lineas no es historial (presupuesto recien
    // empezado): no se concluye que todo lo de la anterior fue puntual.
    hayHistorial = antiguas.length > 0
    const enAnterior = new Set(previas.map(claveDeLinea))
    const enDosAtras = new Set(antiguas.map(claveDeLinea))
    const yaEsta = l => tiene.has(claveDeLinea(l)) || (l.recurrenciaGrupoId && series.has(l.recurrenciaGrupoId))
    const esMensual = l => String(l.frecuencia || '').toUpperCase() === 'MENSUAL'
    const candidata = (l, origen, pattern) => ({
      ...describirLinea(l),
      from: origen.codigo,
      pattern,
      spentThen: r2(l.real),
      frequency: l.frecuencia || null,
      dueDay: l.diaCobro ?? null,
    })

    faltanDeLaAnterior = [
      // De la anterior. Una serie MENSUAL que estuvo en la anterior no toca en
      // esta: no se ofrece.
      ...previas
        .filter(l => !yaEsta(l) && !(l.recurrenciaGrupoId && esMensual(l)))
        .map(l => candidata(l, anterior, !hayHistorial ? null : enDosAtras.has(claveDeLinea(l)) ? 'cada quincena' : 'solo en la anterior')),
      // De hace dos quincenas, lo que NO estuvo en la anterior: el patron de
      // una linea mensual que toca en esta.
      ...antiguas
        .filter(l => !yaEsta(l) && !enAnterior.has(claveDeLinea(l)))
        .map(l => candidata(l, dosAtras, 'mensual, toca en esta')),
    ]
    porPagarAnterior = previas
      .filter(l => finanzas.tipoDeLinea(l) === 'Gasto' && finanzas.porPagarDeLinea(l) > 0.005)
      .map(l => ({ lineId: l.id, name: l.descripcion, category: l.categoria?.nombre || null, toPay: r2(finanzas.porPagarDeLinea(l)), budget: r2(l.montoEfectivo), spent: r2(l.real) }))
    const txs = await prisma.transaccion.findMany({
      where: { quincenaId: anterior.id, estatus: 'Pendiente' },
      orderBy: { fecha: 'asc' },
      take: MAX_LISTA,
    })
    movimientosPendientes = txs.map(t => ({ id: t.id, description: t.descripcion, amount: r2(t.monto), date: iso(t.fecha), type: t.tipo }))
  }

  const gasto = lineas.filter(l => finanzas.tipoDeLinea(l) === 'Gasto')
  const ingreso = lineas.filter(l => finanzas.tipoDeLinea(l) === 'Ingreso')
  const suma = arr => r2(arr.reduce((s, l) => s + l.montoEfectivo, 0))

  const referencias = {
    income: numero(q.ingresoReferencia),
    spendingLimit: numero(q.limiteGastoReferencia),
    generalIncome: numero(config?.ingresoReferencia),
    generalSpendingLimit: numero(config?.limiteGastoReferencia),
    previousIncome: anterior ? numero(anterior.ingresoReferencia) : null,
    previousSpendingLimit: anterior ? numero(anterior.limiteGastoReferencia) : null,
  }
  // Si la anterior tenia una referencia propia y esta no, es algo por decidir.
  const faltaReferencia = (referencias.income == null && referencias.previousIncome != null) ||
    (referencias.spendingLimit == null && referencias.previousSpendingLimit != null)

  const diasCorte = corte ? finanzas.diasEntre(iso(corte.fechaCorte), hoy) : null
  const anteriorTermino = Boolean(anterior && iso(anterior.fechaFin) < hoy)

  // ---- Lista de lo que falta, en palabras ------------------------------------
  const falta = []
  if (!lineas.length) falta.push('No tiene ninguna línea de presupuesto.')
  // Lo puntual de la anterior no cuenta como faltante: no hay por que repetirlo.
  const porRepetir = faltanDeLaAnterior.filter(l => l.pattern !== 'solo en la anterior')
  if (porRepetir.length) falta.push(`${porRepetir.length} línea(s) que se repiten (de ${[...new Set(porRepetir.map(l => l.from))].join(' y ')}) no están en ${q.codigo}.`)
  if (faltaReferencia) falta.push(`${anterior.codigo} tenía ingreso de referencia o límite de gasto propios y ${q.codigo} no.`)
  if (movimientosPendientes.length) falta.push(`${movimientosPendientes.length} movimiento(s) de ${anterior.codigo} siguen Pendientes de pago.`)
  if (anteriorTermino && porPagarAnterior.length && !anterior.fechaCierre) falta.push(`${anterior.codigo} ya terminó y tiene ${porPagarAnterior.length} línea(s) por resolver (cierre).`)
  if (adelante.cuantos < MIN_PERIODOS_ADELANTE) falta.push(`Después de ${q.codigo} solo ${adelante.cuantos === 1 ? 'queda 1 periodo cargado' : `quedan ${adelante.cuantos} periodos cargados`} (el último es ${adelante.ultimo?.codigo}, termina el ${iso(adelante.ultimo?.fechaFin)}).`)
  if (diasCorte == null) falta.push('No hay ningún corte de liquidez.')
  else if (diasCorte > 7) falta.push(`El último corte de liquidez es de hace ${diasCorte} días.`)

  return {
    ok: true,
    exists: true,
    today: hoy,
    period: {
      id: q.id,
      code: q.codigo,
      start: inicio,
      end: fin,
      status: hoy < inicio ? 'no ha empezado' : hoy > fin ? 'ya terminó' : 'en curso',
      startsInDays: hoy < inicio ? finanzas.diasEntre(hoy, inicio) : 0,
      note: hoy < inicio
        ? `Empieza sola el ${inicio}. Si el usuario pide INICIARLA ya (el pago llegó antes), eso es proponer_iniciar_quincena: la adelanta a hoy y recorta la anterior. Dejarla lista (líneas, referencias) es aparte y va en el mismo plan.`
        : 'Ya empezó: no hay nada que iniciar. Lo que se puede es dejarla lista.',
    },
    previous: anterior ? { code: anterior.codigo, start: iso(anterior.fechaInicio), end: iso(anterior.fechaFin), ended: anteriorTermino, closed: Boolean(anterior.fechaCierre) } : null,
    ready: falta.length === 0,
    // Lo que se arregla con un plan (lineas y referencias); un corte viejo o
    // pocos periodos no cuentan aqui. Lo usa la iniciativa para decidir si habla.
    needsSetup: !lineas.length || porRepetir.length > 0 || faltaReferencia,
    missing: falta,
    budget: {
      lines: lineas.length,
      expenseTotal: suma(gasto),
      incomeTotal: suma(ingreso),
      current: lineas.slice(0, MAX_LISTA).map(describirLinea),
      truncated: lineas.length > MAX_LISTA,
    },
    comparedWith: [anterior?.codigo, hayHistorial ? dosAtras?.codigo : null].filter(Boolean),
    missingFromPrevious: faltanDeLaAnterior.slice(0, MAX_LISTA),
    // Solo lo que se repite (sin lo puntual de la anterior), solo Gasto.
    missingFromPreviousTotal: r2(porRepetir.filter(l => l.type === 'Gasto').reduce((s, l) => s + l.amount, 0)),
    previousUnpaid: {
      lines: porPagarAnterior.slice(0, MAX_LISTA),
      total: r2(porPagarAnterior.reduce((s, l) => s + l.toPay, 0)),
      pendingTransactions: movimientosPendientes,
      note: anteriorTermino
        ? 'La anterior ya terminó: resuelve sus líneas con get_closing_status + proponer_resolver_cierre.'
        : 'La anterior sigue en curso: sus líneas todavía se pueden pagar. El cierre (proponer_resolver_cierre) solo aplica cuando termine. Un movimiento Pendiente que se va a pagar en la siguiente se pasa con proponer_editar_movimiento {id, period}.',
    },
    references: referencias,
    liquidity: corte ? { lastCut: iso(corte.fechaCorte), daysOld: diasCorte } : { lastCut: null, daysOld: null },
    periodsAhead: {
      count: adelante.cuantos,
      last: adelante.ultimo ? { code: adelante.ultimo.codigo, end: iso(adelante.ultimo.fechaFin) } : null,
      suggestedNext: sugerirSiguientePeriodo(adelante.ultimo),
    },
    howTo: [
      'Si pidieron INICIAR esta quincena y period.status es "no ha empezado": proponer_iniciar_quincena PRIMERO (va al principio del plan), y luego lo demás.',
      'Líneas que faltan: una proponer_crear_linea por cada una de missingFromPrevious con pattern "cada quincena" o "mensual, toca en esta", con period, description, amount, category y classification iguales (sin recurrent: es solo para esta quincena). Las de pattern "solo en la anterior" son puntuales o mensuales que no tocan: NO las propongas salvo que su nombre deje claro que van cada quincena, y di cuáles dejaste fuera. Con pattern null (sin historial) usa tu criterio por el nombre.',
      'Referencias: proponer_referencias_quincena con los valores de la anterior, si la anterior tenía propios.',
      'Periodos: si periodsAhead.count es menor a 2, proponer_crear_periodo (sin argumentos usa suggestedNext).',
      'Corte de liquidez viejo: no se propone solo; pide los saldos al final de tu respuesta.',
    ],
  }
}

// La quincena pedida no existe (p. ej. "Q43"): se dice como crearla.
async function sinPeriodo(prisma, pedido) {
  const ultimo = await prisma.quincena.findFirst({ orderBy: { fechaFin: 'desc' } })
  return {
    ok: true,
    exists: false,
    requested: pedido,
    message: `La quincena ${pedido} no está cargada.`,
    periodsAhead: {
      last: ultimo ? { code: ultimo.codigo, end: iso(ultimo.fechaFin) } : null,
      suggestedNext: sugerirSiguientePeriodo(ultimo),
    },
    howTo: ['Créala con proponer_crear_periodo (sin argumentos usa suggestedNext). Sus líneas se proponen después de que exista.'],
  }
}

module.exports = { diagnostico, sinPeriodo, sugerirSiguientePeriodo, MIN_PERIODOS_ADELANTE }
