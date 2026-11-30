// Que le falta a una quincena (src/preparacionQuincena.js) y la iniciativa de
// Milo (src/iniciativaMilo.js). Sin red, sin Postgres y sin IA.
//
// Que se fija y por que:
//   1. El diagnostico junta en una lectura lo que hoy son cuatro pantallas del
//      dashboard: lineas que faltan (con el monto VIGENTE, no el original),
//      referencias, pendientes de la anterior y periodos cargados. Mira DOS
//      quincenas atras: lo mensual va una si y otra no, asi que la renta de
//      la anterior no "falta" en esta y la colegiatura de hace dos si toca.
//   2. La iniciativa decide SIN IA si hay algo que decir, y solo entonces
//      llama al agente. Si la quincena ya esta lista, calla.
//   3. Una vez por motivo y quincena: GitHub atrasa y repite los crons, y un
//      plan mandado dos veces son dos planes que alguien puede confirmar.
//   4. Si la IA falla, el motivo no se quema: el siguiente disparo lo intenta.
//   5. MILO_INICIATIVA=false la apaga.

process.env.TZ = 'America/Mexico_City'
delete process.env.ANTHROPIC_API_KEY
process.env.DATABASE_URL = 'postgresql://x:x@localhost:0/x'
process.env.SKIP_PRISMA_BOOTSTRAP = '1'

const path = require('path')
const SRC = path.join(__dirname, '..', 'src')

let pass = 0, fail = 0
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  OK    ${label}`) }
  else { fail++; console.log(`  FALLA ${label}${extra !== undefined ? '  ->  ' + extra : ''}`) }
}

const d = iso => new Date(`${iso}T00:00:00.000Z`)
const GASTO = { id: 1, nombre: 'Hogar', tipo: 'Gasto' }
const FAMILIA = { id: 3, nombre: 'Familia', tipo: 'Gasto' }
const INGRESO = { id: 8, nombre: 'Ingresos', tipo: 'Ingreso' }

let quincenas, lineas, transacciones, planes, corte
function reiniciar() {
  quincenas = [
    // Ya cerrada: da el historial de "hace dos quincenas" sin pedir cierre.
    { id: 38, codigo: 'Q38', fechaInicio: d('2026-10-31'), fechaFin: d('2026-11-12'), ingresoReferencia: null, limiteGastoReferencia: null, fechaCierre: d('2026-11-13') },
    { id: 39, codigo: 'Q39', fechaInicio: d('2026-11-13'), fechaFin: d('2026-11-30'), ingresoReferencia: 40000, limiteGastoReferencia: 30000, fechaCierre: null },
    { id: 40, codigo: 'Q40', fechaInicio: d('2026-12-01'), fechaFin: d('2026-12-14'), ingresoReferencia: null, limiteGastoReferencia: null, fechaCierre: null },
    { id: 41, codigo: 'Q41', fechaInicio: d('2026-12-15'), fechaFin: d('2026-12-31'), ingresoReferencia: null, limiteGastoReferencia: null, fechaCierre: null },
    { id: 42, codigo: 'Q42', fechaInicio: d('2027-01-01'), fechaFin: d('2027-01-14'), ingresoReferencia: null, limiteGastoReferencia: null, fechaCierre: null },
  ]
  const linea = (id, quincenaId, descripcion, categoria, monto, extra = {}) => ({
    id, quincenaId, descripcion, categoriaId: categoria.id, categoria, montoPresupuestado: monto, montoRevisado: null,
    estadoLinea: 'Abierta', clasificacion: 'Fijo', recurrente: false, recurrenciaGrupoId: null, frecuencia: null, diaCobro: null, ...extra,
  })
  lineas = [
    linea(1, 39, 'Renta', GASTO, 10500, { recurrente: true, recurrenciaGrupoId: 'g-renta', frecuencia: 'MENSUAL' }),
    linea(2, 39, 'Super', FAMILIA, 3000, { montoRevisado: 2500, clasificacion: 'Variable' }),
    linea(3, 39, 'Regalo', FAMILIA, 800, { clasificacion: 'Variable' }),
    linea(4, 39, 'Salario', INGRESO, 40000),
    linea(5, 39, 'Luz', GASTO, 600, { estadoLinea: 'Cancelada' }),
    // La serie de la renta ya genero su ocurrencia en Q40.
    linea(6, 40, 'Renta', GASTO, 10500, { recurrente: true, recurrenciaGrupoId: 'g-renta', frecuencia: 'MENSUAL' }),
    // Mensual que estuvo en la anterior y NO toca en esta.
    linea(7, 39, 'Seguro', GASTO, 900, { recurrente: true, recurrenciaGrupoId: 'g-seguro', frecuencia: 'MENSUAL' }),
    // Hace dos quincenas: el super y el salario van cada quincena; la
    // colegiatura (a mano) y el internet (serie) son mensuales y tocan en Q40.
    linea(20, 38, 'Super', FAMILIA, 3000, { clasificacion: 'Variable' }),
    linea(21, 38, 'Salario', INGRESO, 40000),
    linea(22, 38, 'Colegiatura', FAMILIA, 1300),
    linea(23, 38, 'Internet', GASTO, 500, { recurrente: true, recurrenciaGrupoId: 'g-internet', frecuencia: 'MENSUAL' }),
  ]
  transacciones = [
    { id: 700, quincenaId: 39, presupuestoId: 1, descripcion: 'Renta noviembre', monto: 10500, estatus: 'Pagado', tipo: 'Gasto', fecha: d('2026-11-14'), direccion: null },
    { id: 701, quincenaId: 39, presupuestoId: 2, descripcion: 'Super a crédito', monto: 900, estatus: 'Pendiente', tipo: 'Gasto', fecha: d('2026-11-20'), direccion: null },
  ]
  planes = []
  corte = { id: 1, fechaCorte: d('2026-11-15') }
}
reiniciar()

function cumpleFecha(valor, filtro) {
  if (!filtro) return true
  if (filtro.gte && !(valor >= filtro.gte)) return false
  if (filtro.lte && !(valor <= filtro.lte)) return false
  if (filtro.gt && !(valor > filtro.gt)) return false
  if (filtro.lt && !(valor < filtro.lt)) return false
  return true
}
function filtrarQuincenas(where = {}, orderBy) {
  let r = quincenas.filter(q =>
    cumpleFecha(q.fechaInicio, where.fechaInicio) && cumpleFecha(q.fechaFin, where.fechaFin) &&
    (!('fechaCierre' in where) || q.fechaCierre === where.fechaCierre))
  if (orderBy) {
    const [campo, sentido] = Object.entries(orderBy)[0]
    r = [...r].sort((a, b) => (sentido === 'asc' ? a[campo] - b[campo] : b[campo] - a[campo]))
  }
  return r
}

let nextPlan = 1
const fakePrisma = {
  quincena: {
    findFirst: async ({ where, orderBy } = {}) => filtrarQuincenas(where, orderBy)[0] || null,
    findMany: async ({ where, orderBy } = {}) => filtrarQuincenas(where, orderBy),
    count: async ({ where } = {}) => filtrarQuincenas(where).length,
  },
  presupuesto: {
    findMany: async ({ where }) => lineas.filter(l => l.quincenaId === where.quincenaId && (where.id == null || l.id === where.id)),
  },
  transaccion: {
    groupBy: async ({ where }) => {
      const ids = where.presupuestoId.in
      const grupos = new Map()
      for (const t of transacciones.filter(x => ids.includes(x.presupuestoId))) {
        const k = `${t.presupuestoId}|${t.estatus}|${t.direccion}`
        const g = grupos.get(k) || { presupuestoId: t.presupuestoId, estatus: t.estatus, direccion: t.direccion, _sum: { monto: 0 } }
        g._sum.monto += t.monto
        grupos.set(k, g)
      }
      return [...grupos.values()]
    },
    findMany: async ({ where }) => transacciones.filter(t => t.quincenaId === where.quincenaId && t.estatus === where.estatus),
  },
  configuracion: { findFirst: async () => ({ id: 1, ingresoReferencia: 38000, limiteGastoReferencia: null }) },
  liquidezSnapshot: { findFirst: async () => corte },
  miloPlan: {
    create: async ({ data }) => {
      if (data.clave && planes.some(p => p.clave === data.clave)) { const e = new Error('Unique'); e.code = 'P2002'; throw e }
      const f = { id: nextPlan++, ...data }
      planes.push(f)
      return f
    },
    deleteMany: async ({ where }) => {
      const antes = planes.length
      planes = planes.filter(p => !(p.clave === where.clave && p.estado === where.estado))
      return { count: antes - planes.length }
    },
  },
  miloAccion: {},
}
const fakeDashboardApi = { isEnabled: () => true, DashboardApiError: Error, llamar: async () => { throw new Error('la iniciativa no escribe') } }
for (const [rel, exports] of [['lib/prisma.js', fakePrisma], ['dashboardApi.js', fakeDashboardApi]]) {
  const p = require.resolve(path.join(SRC, rel))
  require.cache[p] = { id: p, filename: p, loaded: true, exports }
}

const preparacion = require(path.join(SRC, 'preparacionQuincena.js'))
const iniciativa = require(path.join(SRC, 'iniciativaMilo.js'))
const q = codigo => quincenas.find(x => x.codigo === codigo)

async function main() {
  console.log('\n=== 1: que le falta a la Q40 la vispera (30 de noviembre) ===')
  {
    const r = await preparacion.diagnostico(fakePrisma, q('Q40'), q('Q39'), { hoy: '2026-11-30' })
    check('aun no empieza: dice cuando, y que iniciarla YA es proponer_iniciar_quincena', r.period.status === 'no ha empezado' && r.period.startsInDays === 1 && /Empieza sola el 2026-12-01/.test(r.period.note) && /proponer_iniciar_quincena/.test(r.period.note), JSON.stringify(r.period))
    check('y el inicio va primero en el plan', /proponer_iniciar_quincena PRIMERO/.test(r.howTo[0]), r.howTo[0])
    const yaEmpezo = await preparacion.diagnostico(fakePrisma, q('Q40'), q('Q39'), { hoy: '2026-12-03' })
    check('ya empezada: no hay nada que iniciar', yaEmpezo.period.status === 'en curso' && /Ya empezó: no hay nada que iniciar/.test(yaEmpezo.period.note), yaEmpezo.period.note)
    const faltan = r.missingFromPrevious.map(l => `${l.name}@${l.from}`).join(',')
    check('candidatas de las DOS quincenas anteriores; ni la renta (serie ya presente) ni la cancelada', faltan === 'Super@Q39,Regalo@Q39,Salario@Q39,Colegiatura@Q38,Internet@Q38', faltan)
    const patron = nombre => r.missingFromPrevious.find(l => l.name === nombre)?.pattern
    check('lo que estuvo en las dos anteriores va "cada quincena"', patron('Super') === 'cada quincena' && patron('Salario') === 'cada quincena')
    check('lo que solo estuvo en la anterior es puntual: no se repite', patron('Regalo') === 'solo en la anterior')
    check('lo mensual que toca en esta sale de hace dos quincenas', patron('Colegiatura') === 'mensual, toca en esta' && patron('Internet') === 'mensual, toca en esta')
    check('una serie mensual que estuvo en la anterior NO se ofrece (no toca)', !r.missingFromPrevious.some(l => l.name === 'Seguro'))
    check('dice contra que quincenas comparo', r.comparedWith.join(',') === 'Q39,Q38')
    const superL = r.missingFromPrevious.find(l => l.name === 'Super')
    check('con el monto VIGENTE (2500), no el original (3000)', superL.amount === 2500 && superL.category === 'Familia' && superL.classification === 'Variable' && superL.spentThen === 900, JSON.stringify(superL))
    check('suma solo los gastos que se repiten (sin el regalo)', r.missingFromPreviousTotal === 2500 + 1300 + 500, r.missingFromPreviousTotal)
    check('la Q40 ya trae la renta', r.budget.lines === 1 && r.budget.expenseTotal === 10500)
    // Presupuesto recien empezado: la de hace dos existe pero no tiene lineas.
    const guardadas = lineas
    lineas = lineas.filter(l => l.quincenaId !== 38)
    const nuevo = await preparacion.diagnostico(fakePrisma, q('Q40'), q('Q39'), { hoy: '2026-11-30' })
    check('una quincena de hace dos SIN lineas no es historial: no marca todo como puntual', nuevo.missingFromPrevious.every(l => l.pattern === null) && nuevo.needsSetup && nuevo.comparedWith.join(',') === 'Q39', JSON.stringify(nuevo.missingFromPrevious.map(l => [l.name, l.pattern])))
    lineas = guardadas
    const sinHistorial = await preparacion.diagnostico(fakePrisma, q('Q39'), q('Q38'), { hoy: '2026-11-13' })
    check('sin historial de hace dos quincenas el patron queda sin decidir', sinHistorial.comparedWith.join(',') === 'Q38' && sinHistorial.missingFromPrevious.every(l => l.pattern === null), JSON.stringify(sinHistorial.missingFromPrevious.map(l => [l.name, l.pattern])))
    check('las referencias de la anterior no estan en esta', r.references.income === null && r.references.previousIncome === 40000 && r.references.previousSpendingLimit === 30000 && r.references.generalIncome === 38000, JSON.stringify(r.references))
    check('lista el movimiento pendiente de la anterior', r.previousUnpaid.pendingTransactions.length === 1 && r.previousUnpaid.pendingTransactions[0].id === 701)
    check('la anterior sigue en curso: no manda a cerrarla todavia', r.previous.ended === false && /sigue en curso/.test(r.previousUnpaid.note))
    check('quedan 2 periodos cargados y sugiere el que sigue', r.periodsAhead.count === 2 && r.periodsAhead.suggestedNext.code === 'Q43' && r.periodsAhead.suggestedNext.start === '2027-01-15', JSON.stringify(r.periodsAhead))
    check('el corte de hace 15 dias se marca como viejo', r.liquidity.daysOld === 15 && r.missing.some(m => /hace 15 días/.test(m)))
    check('necesita preparacion y lo dice en palabras', r.needsSetup === true && r.ready === false && r.missing.some(m => /4 línea\(s\) que se repiten \(de Q39 y Q38\)/.test(m)), JSON.stringify(r.missing))
    check('trae como resolver cada faltante', r.howTo.some(h => /proponer_crear_linea/.test(h)) && r.howTo.some(h => /proponer_referencias_quincena/.test(h)))

    const noExiste = await preparacion.sinPeriodo(fakePrisma, 'Q43')
    check('una quincena que no existe: dice como crearla', noExiste.exists === false && noExiste.periodsAhead.suggestedNext.code === 'Q43' && /proponer_crear_periodo/.test(noExiste.howTo[0]))
  }

  console.log('\n=== 2: la iniciativa decide sin IA ===')
  {
    const vispera = await iniciativa.motivos({ hoy: '2026-11-30' })
    check('la vispera: solo "dejar lista la Q40"', vispera.map(m => m.clave).join(',') === 'inicio:Q40', vispera.map(m => m.clave).join(','))
    check('con titulo y una meta que el agente entiende', vispera[0].meta === 'Dejar lista la Q40' && /empieza mañana/.test(vispera[0].pregunta) && /get_period_readiness/.test(vispera[0].pregunta) && /INICIATIVA DE MILO/.test(vispera[0].pregunta))

    const diaUno = await iniciativa.motivos({ hoy: '2026-12-01' })
    check('el dia 1: la Q40 empieza hoy y la Q39 ya se puede cerrar', diaUno.map(m => m.clave).join(',') === 'inicio:Q40,cierre:Q39' && /empieza hoy/.test(diaUno[0].pregunta), diaUno.map(m => m.clave).join(','))
    const tarde = await iniciativa.motivos({ hoy: '2026-12-02' })
    check('un cron que llega un dia tarde todavia la alcanza', tarde[0]?.clave === 'inicio:Q40' && /empezó ayer/.test(tarde[0].pregunta))
    check('tres dias despues ya no', !(await iniciativa.motivos({ hoy: '2026-12-04' })).some(m => m.tipo === 'inicio'))

    const diciembre = await iniciativa.motivos({ hoy: '2026-12-20' })
    check('con un solo periodo por delante: pide agregar el siguiente', diciembre.some(m => m.clave === 'periodos:Q42' && /proponer_crear_periodo/.test(m.pregunta)), diciembre.map(m => m.clave).join(','))

    // La Q40 ya esta lista: mismas lineas y referencias propias.
    // Lo que se repite ya esta en la Q40 (el regalo, puntual, no hace falta).
    for (const l of lineas.filter(x => [2, 4, 22, 23].includes(x.id))) lineas.push({ ...l, id: l.id + 100, quincenaId: 40 })
    Object.assign(q('Q40'), { ingresoReferencia: 40000, limiteGastoReferencia: 30000 })
    check('si la quincena ya esta lista, calla', (await iniciativa.motivos({ hoy: '2026-11-30' })).length === 0)
    reiniciar()
  }

  console.log('\n=== 3: una vez por motivo, y solo propone ===')
  {
    const enviados = []
    const preguntas = []
    const responder = async (pregunta, extra) => { preguntas.push({ pregunta, ...extra }); return { reply: 'Mañana empieza la Q40. Te dejo el plan.', plan: { id: 5 }, acciones: [] } }
    const enviar = async (chatId, resultado) => { enviados.push({ chatId, resultado }) }

    const r1 = await iniciativa.revisar({ chatId: '-100', responder, enviar, hoy: '2026-11-30' })
    check('manda el plan al chat', r1.ok && r1.enviados.join(',') === 'inicio:Q40' && enviados.length === 1 && enviados[0].chatId === '-100', JSON.stringify(r1))
    check('el agente recibe la clave y el titulo del plan', preguntas[0].clave === 'inicio:Q40' && preguntas[0].meta === 'Dejar lista la Q40')

    const r2 = await iniciativa.revisar({ chatId: '-100', responder, enviar, hoy: '2026-11-30' })
    check('un cron repetido no lo manda dos veces', r2.enviados.length === 0 && r2.omitidos.join(',') === 'inicio:Q40' && enviados.length === 1 && preguntas.length === 1, JSON.stringify(r2))

    // Al dia siguiente el inicio ya se mando; el cierre es un motivo nuevo.
    const r3 = await iniciativa.revisar({ chatId: '-100', responder, enviar, hoy: '2026-12-01' })
    check('al dia siguiente solo sale lo nuevo (el cierre)', r3.enviados.join(',') === 'cierre:Q39' && r3.omitidos.join(',') === 'inicio:Q40', JSON.stringify(r3))

    reiniciar()
    let llamadas = 0
    const falla = async () => { llamadas += 1; return null }
    const r4 = await iniciativa.revisar({ chatId: '-100', responder: falla, enviar, hoy: '2026-11-30' })
    check('si la IA no contesta no se manda nada', r4.enviados.length === 0 && llamadas === 1)
    check('...y el motivo no se quema: la clave se libera', planes.length === 0)
    const r5 = await iniciativa.revisar({ chatId: '-100', responder, enviar, hoy: '2026-11-30' })
    check('el siguiente disparo lo vuelve a intentar', r5.enviados.join(',') === 'inicio:Q40')

    reiniciar()
    const truena = async () => { throw new Error('boom') }
    const r6 = await iniciativa.revisar({ chatId: '-100', responder: truena, enviar, hoy: '2026-11-30' })
    check('un error del agente no tumba el cron', r6.ok && r6.enviados.length === 0 && planes.length === 0)

    reiniciar()
    const antes = enviados.length
    process.env.MILO_INICIATIVA = 'false'
    const apagada = await iniciativa.revisar({ chatId: '-100', responder, enviar, hoy: '2026-11-30' })
    check('MILO_INICIATIVA=false la apaga', apagada.apagada === true && enviados.length === antes)
    delete process.env.MILO_INICIATIVA
    const sinChat = await iniciativa.revisar({ chatId: null, responder, enviar, hoy: '2026-11-30' })
    check('sin chat destino no hace nada', sinChat.ok === false && enviados.length === antes)
  }

  console.log(`\n${pass} pasaron, ${fail} fallaron`)
  process.exit(fail ? 1 : 0)
}

main().catch(error => { console.error(error); process.exit(1) })
