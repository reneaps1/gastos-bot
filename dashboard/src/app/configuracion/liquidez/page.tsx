'use client'
import { useAlCambiarDatosMilo } from '@/lib/milo-eventos'
import { useState, useEffect, useCallback, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Plus, Pencil, Trash2, Droplets, Wallet, Clock, TrendingUp, TrendingDown, Equal, ArrowLeft, ArrowRight, AlertTriangle } from 'lucide-react'
import { formatMXN, formatDate } from '@/lib/utils'
import { useToast } from '@/components/Toast'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { FormModal } from '@/components/ui/FormModal'
import { KpiCard } from '@/components/ui/KpiCard'
import { ReporteButton } from '@/components/ReporteButton'
import { getInitialQuincenaId, getMexicoDateString, persistQuincenaId } from '@/lib/quincena-selection'
import { sumLiquidez, normalizeMontos, calcularEfectivoDisponible } from '@/lib/liquidez'
import { calcularFaltaPorPagar, type PresupuestoParaTotales } from '@/lib/presupuesto-totales'
import { calcularProyeccionCaja } from '@/lib/proyeccion-caja'
import { DeficitTriagePanel } from '@/components/ui/DeficitTriagePanel'
import { resolveCuentaIcon } from '@/lib/cuenta-icons'

interface Quincena { id: number; codigo: string; fechaInicio: string; fechaFin: string }
interface Categoria { id: number; nombre: string; tipo: string }
interface CuentaLite { id: number; nombre: string; tipo: string | null; icono: string | null; color: string | null }
interface MontoLinea { cuentaId: number; monto: number; nota: string | null; cuenta?: CuentaLite }
interface Snapshot {
  id: number
  quincenaId: number
  montos: MontoLinea[]
  faltaPagar: number
  pagosQuincena: number
  gastosReales: number | null
  gastosPronosticados: number | null
  teorico: number | null
  notas: string | null
  validado: boolean
  fechaCorte: string
  fechaRegistro: string
  quincena: Quincena
}

interface Conciliacion {
  saldoAnterior: number
  ingresosPagados: number
  gastosPagados: number
  saldoActual: number
  saldoEsperado: number
  descuadre: number
}

interface DescuadreResponse {
  anterior: Snapshot | null
  capturasMismaFecha: number
  conciliacion: Conciliacion | null
}

interface EstimadoCuenta { cuentaId: number; nombre: string; base: number; gastos: number; ingresos: number; movimientos: number; saldo: number }
interface LiquidezEstimada {
  base: { snapshotId: number; fechaCorte: string } | null
  cuentas: EstimadoCuenta[]
  sinCuenta: { gastos: { total: number; movimientos: number }; ingresos: { total: number; movimientos: number } }
  conTarjeta: { total: number; movimientos: number }
}

interface MontoFormLinea { cuentaId: number; nombre: string; tipo: string | null; icono: string | null; monto: string; nota: string; inactiva?: boolean }

const EMPTY_FORM = {
  quincenaId: '',
  fechaCorte: getMexicoDateString(),
  montos: [] as MontoFormLinea[],
  notas: '',
  validado: false,
}

const AJUSTE_EMPTY = { descripcion: '', categoriaId: '' }

function fieldClass(err?: string) {
  return `w-full border rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-400 ${err ? 'border-rose-400' : 'border-slate-200 dark:border-slate-700'}`
}

function Label({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return <label htmlFor={htmlFor} className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{children}</label>
}

function calcSaldoTrasPendientes(f: typeof EMPTY_FORM, faltaVivo: number) {
  const sum = f.montos.reduce((s, m) => s + (parseFloat(m.monto) || 0), 0)
  return sum - faltaVivo
}

function LiquidezConfigContent() {
  const { toast } = useToast()
  const searchParams = useSearchParams()
  const quincenaIdParam = searchParams.get('quincenaId')

  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [quincenas, setQuincenas] = useState<Quincena[]>([])
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [quincenaId, setQuincenaId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Snapshot | null>(null)
  const [confirmId, setConfirmId] = useState<number | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [faltaLoading, setFaltaLoading] = useState(false)
  const [faltaModal, setFaltaModal] = useState(0)
  const [presupuestosQ, setPresupuestosQ] = useState<PresupuestoParaTotales[]>([])
  const [pagosQuincenaVivo, setPagosQuincenaVivo] = useState(0)
  const [ingresosRegistradosVivo, setIngresosRegistradosVivo] = useState(0)
  const [ingresosPagadosVivo, setIngresosPagadosVivo] = useState(0)

  // Descuadre real: compara el corte mas reciente contra lo que "deberia" haber
  // segun el corte anterior (cualquier quincena) mas los movimientos ya
  // registrados entre ambas fechas. Distinto de la proyeccion al cierre.
  const [descuadreData, setDescuadreData] = useState<Conciliacion | null>(null)
  const [previousSnapshot, setPreviousSnapshot] = useState<Snapshot | null>(null)
  const [capturasMismaFecha, setCapturasMismaFecha] = useState(0)
  const [descuadreLoading, setDescuadreLoading] = useState(false)
  const [ajusteModalOpen, setAjusteModalOpen] = useState(false)
  const [ajusteTipo, setAjusteTipo] = useState<'Gasto' | 'Ingreso'>('Gasto')
  const [ajusteMonto, setAjusteMonto] = useState(0)
  const [ajusteForm, setAjusteForm] = useState(AJUSTE_EMPTY)
  const [ajusteErrors, setAjusteErrors] = useState<Record<string, string>>({})
  const [ajusteSaving, setAjusteSaving] = useState(false)
  const [triageOpen, setTriageOpen] = useState(false)
  const [cuentasActivas, setCuentasActivas] = useState<CuentaLite[]>([])
  const [estimada, setEstimada] = useState<LiquidezEstimada | null>(null)

  useEffect(() => {
    fetch('/api/quincenas').then(r => r.json()).then((data: Quincena[]) => {
      setQuincenas(data)
      const fromUrl = quincenaIdParam && data.some(q => q.id.toString() === quincenaIdParam) ? quincenaIdParam : null
      setQuincenaId(fromUrl ?? getInitialQuincenaId(data))
    })
    fetch('/api/categorias').then(r => r.json()).then(setCategorias)
    fetch('/api/cuentas?activo=true').then(r => r.json()).then(setCuentasActivas)
    // Solo al montar: la seleccion via URL define el estado inicial, no debe reaplicarse en cada cambio de quincenaIdParam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function selectQuincena(id: string) {
    setQuincenaId(id)
    persistQuincenaId(id)
  }

  const fetchData = useCallback(async (silencioso = false) => {
    if (!quincenaId) { setLoading(false); return }
    if (!silencioso) setLoading(true)
    try {
      const params = new URLSearchParams()
      if (quincenaId) params.set('quincenaId', quincenaId)
      const res = await fetch(`/api/liquidez?${params}`)
      const data: Snapshot[] = await res.json()
      if (data.length === 0) {
        setDescuadreData(null)
        setPreviousSnapshot(null)
        setCapturasMismaFecha(0)
      }
      setSnapshots(data.map(s => ({
        ...s,
        ...normalizeMontos(s),
        faltaPagar: Number(s.faltaPagar) || 0,
        pagosQuincena: Number(s.pagosQuincena) || 0,
        gastosReales: s.gastosReales != null ? Number(s.gastosReales) : null,
        gastosPronosticados: s.gastosPronosticados != null ? Number(s.gastosPronosticados) : null,
        teorico: s.teorico != null ? Number(s.teorico) : null,
      })))
    } finally {
      setLoading(false)
    }
  }, [quincenaId])
  useAlCambiarDatosMilo(() => fetchData(true))

  useEffect(() => { fetchData() }, [fetchData])

  // Presupuesto de la quincena filtrada, para calcular "pendiente por cubrir" en
  // vivo (nunca confiar en el faltaPagar guardado del snapshot -- ver
  // calcularEfectivoDisponible en lib/liquidez.ts).
  const fetchPresupuestosQ = useCallback(async () => {
    if (!quincenaId) { setPresupuestosQ([]); return }
    try {
      const res = await fetch(`/api/presupuestos?quincenaId=${quincenaId}`)
      const data = await res.json()
      setPresupuestosQ(Array.isArray(data) ? data : [])
    } catch {
      setPresupuestosQ([])
    }
  }, [quincenaId])

  useAlCambiarDatosMilo(fetchPresupuestosQ)
  useEffect(() => { fetchPresupuestosQ() }, [fetchPresupuestosQ])

  // "Pendiente por cubrir" es ejecucion de presupuesto, no una proyeccion de caja.
  async function fetchFaltaPorPagar(qId: string): Promise<number | null> {
    if (!qId) return null
    try {
      const res = await fetch(`/api/presupuestos?quincenaId=${qId}`)
      if (!res.ok) return null
      const data = await res.json()
      if (!Array.isArray(data)) return null
      return calcularFaltaPorPagar(data)
    } catch {
      return null
    }
  }

  async function recalcularFalta(qId: string) {
    if (!qId) return
    setFaltaLoading(true)
    const falta = await fetchFaltaPorPagar(qId)
    setFaltaLoading(false)
    if (falta != null) setFaltaModal(falta)
  }

  // Recalcula la referencia presupuestal al elegir quincena. No se usa para
  // responder cuanto efectivo quedara; la proyeccion de caja usa pagosQuincena.
  async function applyQuincena(qId: string) {
    setForm(f => ({ ...f, quincenaId: qId }))
    await recalcularFalta(qId)
  }

  // Cuanto efectivo todavia saldra del banco en esta quincena.
  const fetchPagosQuincenaVivo = useCallback(async () => {
    if (!quincenaId) { setPagosQuincenaVivo(0); return }
    try {
      const res = await fetch(`/api/liquidez/pagos-quincena?quincenaId=${quincenaId}`)
      if (!res.ok) { setPagosQuincenaVivo(0); return }
      const data = await res.json()
      setPagosQuincenaVivo(typeof data?.pagosQuincena === 'number' ? data.pagosQuincena : 0)
    } catch {
      setPagosQuincenaVivo(0)
    }
  }, [quincenaId])

  useAlCambiarDatosMilo(fetchPagosQuincenaVivo)
  useEffect(() => { fetchPagosQuincenaVivo() }, [fetchPagosQuincenaVivo])

  // El plan usa todo ingreso registrado. Para reconciliarlo con caja separamos
  // lo ya cobrado de lo que aun debe entrar.
  const fetchIngresosVivo = useCallback(async () => {
    if (!quincenaId) {
      setIngresosRegistradosVivo(0)
      setIngresosPagadosVivo(0)
      return
    }
    try {
      const res = await fetch(`/api/transacciones?quincenaId=${quincenaId}&limit=1`)
      if (!res.ok) throw new Error()
      const data = await res.json()
      const totales = data?.totales ?? {}
      setIngresosRegistradosVivo(Number(totales.Ingreso ?? 0))
      setIngresosPagadosVivo(Number(totales.IngresoPagado ?? 0))
    } catch {
      setIngresosRegistradosVivo(0)
      setIngresosPagadosVivo(0)
    }
  }, [quincenaId])

  useAlCambiarDatosMilo(fetchIngresosVivo)
  useEffect(() => { fetchIngresosVivo() }, [fetchIngresosVivo])

  // Estimado por cuenta para comparar contra lo que se teclea: ultimo corte
  // anterior a la fecha elegida menos los gastos pagados con cada cuenta.
  const editingId = editing?.id ?? null
  useEffect(() => {
    if (!modalOpen || !form.fechaCorte) return
    let vigente = true
    const params = new URLSearchParams({ hasta: form.fechaCorte })
    if (editingId) params.set('excluirId', String(editingId))
    fetch(`/api/liquidez/estimado?${params}`)
      .then(r => (r.ok ? r.json() : null))
      .then((data: LiquidezEstimada | null) => { if (vigente) setEstimada(data) })
      .catch(() => { if (vigente) setEstimada(null) })
    return () => { vigente = false }
  }, [modalOpen, form.fechaCorte, editingId])

  function montosDesdeActivas(): MontoFormLinea[] {
    return cuentasActivas.map(c => ({ cuentaId: c.id, nombre: c.nombre, tipo: c.tipo, icono: c.icono, monto: '', nota: '' }))
  }

  function openCreate() {
    setEditing(null)
    setForm({ ...EMPTY_FORM, quincenaId, montos: montosDesdeActivas() })
    setFormErrors({})
    setFaltaModal(0)
    setModalOpen(true)
    if (quincenaId) applyQuincena(quincenaId)
  }

  function openEdit(s: Snapshot) {
    setEditing(s)
    const activas = cuentasActivas.map(c => {
      const existente = s.montos.find(m => m.cuentaId === c.id)
      return { cuentaId: c.id, nombre: c.nombre, tipo: c.tipo, icono: c.icono, monto: existente ? existente.monto.toString() : '', nota: existente?.nota ?? '' }
    })
    const inactivas = s.montos
      .filter(m => !cuentasActivas.some(c => c.id === m.cuentaId))
      .map(m => ({ cuentaId: m.cuentaId, nombre: m.cuenta?.nombre ?? 'Cuenta', tipo: m.cuenta?.tipo ?? null, icono: m.cuenta?.icono ?? null, monto: m.monto.toString(), nota: m.nota ?? '', inactiva: true }))
    setForm({
      quincenaId: s.quincenaId.toString(),
      fechaCorte: s.fechaCorte.split('T')[0],
      montos: [...activas, ...inactivas],
      notas: s.notas ?? '',
      validado: s.validado,
    })
    setFormErrors({})
    setModalOpen(true)
    recalcularFalta(s.quincenaId.toString())
  }

  function validate() {
    const errors: Record<string, string> = {}
    if (!form.quincenaId) errors.quincenaId = 'Requerido'
    if (!form.fechaCorte) errors.fechaCorte = 'Requerido'
    return errors
  }

  async function handleSave() {
    const errors = validate()
    if (Object.keys(errors).length) { setFormErrors(errors); return }
    setSaving(true)
    try {
      const body = {
        quincenaId: form.quincenaId,
        fechaCorte: form.fechaCorte,
        montos: form.montos.map(m => ({ cuentaId: m.cuentaId, monto: m.monto || '0', nota: m.nota || null })),
        teorico: calcSaldoTrasPendientes(form, faltaModal).toString(),
        notas: form.notas || null,
        validado: form.validado,
      }
      const res = editing
        ? await fetch(`/api/liquidez/${editing.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        : await fetch('/api/liquidez', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) throw new Error()
      toast(editing ? 'Snapshot actualizado' : 'Snapshot creado')
      setModalOpen(false)
      fetchData()
      fetchPagosQuincenaVivo()
      fetchIngresosVivo()
    } catch {
      toast('Error al guardar', 'error')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (confirmId == null) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/liquidez/${confirmId}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      toast('Snapshot eliminado')
      setConfirmId(null)
      fetchData()
    } catch {
      toast('Error al eliminar', 'error')
    } finally {
      setDeleting(false)
    }
  }

  // Descuadre real: lo que hay ahora vs. lo que "deberia" haber segun el corte
  // anterior (cualquier quincena) mas ingresos cobrados y gastos ya pagados
  // registrados entre las dos fechas de corte. No se restan movimientos de
  // Ahorro porque el corte ya refleja el saldo real de las cuentas.
  const fetchDescuadre = useCallback(async (snapshotId: number) => {
    setDescuadreLoading(true)
    try {
      const res = await fetch(`/api/liquidez/descuadre?snapshotId=${snapshotId}`)
      if (!res.ok) throw new Error()
      const data: DescuadreResponse = await res.json()
      setPreviousSnapshot(data.anterior)
      setCapturasMismaFecha(data.capturasMismaFecha)
      setDescuadreData(data.conciliacion)
    } catch {
      setDescuadreData(null)
      setPreviousSnapshot(null)
      setCapturasMismaFecha(0)
    } finally {
      setDescuadreLoading(false)
    }
  }, [])

  function openAjusteModal(descuadre: number) {
    if (!latestSnapshot) return
    const tipo = descuadre < 0 ? 'Gasto' : 'Ingreso'
    setAjusteTipo(tipo)
    setAjusteMonto(Math.abs(descuadre))
    setAjusteForm({ ...AJUSTE_EMPTY, descripcion: `Ajuste de descuadre — corte ${formatDate(latestSnapshot.fechaCorte)}` })
    setAjusteErrors({})
    setAjusteModalOpen(true)
  }

  async function handleSaveAjuste() {
    if (!ajusteForm.categoriaId) { setAjusteErrors({ categoriaId: 'Requerido' }); return }
    if (!latestSnapshot || !previousSnapshot) return
    setAjusteSaving(true)
    try {
      const res = await fetch('/api/transacciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fecha: latestSnapshot.fechaCorte.split('T')[0],
          quincenaId: latestSnapshot.quincenaId,
          descripcion: ajusteForm.descripcion.trim() || `Ajuste de descuadre — corte ${formatDate(latestSnapshot.fechaCorte)}`,
          categoriaId: ajusteForm.categoriaId,
          tipo: ajusteTipo,
          monto: ajusteMonto,
          estatus: 'Pagado',
          source: 'ajuste-liquidez',
        }),
      })
      if (!res.ok) throw new Error()
      toast('Ajuste registrado')
      setAjusteModalOpen(false)
      fetchDescuadre(latestSnapshot.id)
      fetchIngresosVivo()
      fetchPagosQuincenaVivo()
    } catch {
      toast('Error al registrar el ajuste', 'error')
    } finally {
      setAjusteSaving(false)
    }
  }

  const set = (key: string, val: string | boolean) => setForm(f => ({ ...f, [key]: val }))
  const setMontoLinea = (cuentaId: number, field: 'monto' | 'nota', val: string) =>
    setForm(f => ({ ...f, montos: f.montos.map(m => m.cuentaId === cuentaId ? { ...m, [field]: val } : m) }))

  const latestSnapshot = snapshots[0] ?? null
  const efectivo = calcularEfectivoDisponible(latestSnapshot, presupuestosQ)
  const proyeccionCaja = calcularProyeccionCaja({
    saldoCorte: latestSnapshot ? efectivo.totalLiquido : null,
    ingresosRegistrados: ingresosRegistradosVivo,
    ingresosPagados: ingresosPagadosVivo,
    pagosPendientes: pagosQuincenaVivo,
  })
  const saldoProyectado = proyeccionCaja.saldoProyectado ?? 0
  const currentQuincena = quincenas.find(q => q.id.toString() === quincenaId)

  useEffect(() => {
    if (!latestSnapshot) return
    // La conciliacion sincroniza esta vista con el snapshot seleccionado.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDescuadre(latestSnapshot.id)
  }, [latestSnapshot, fetchDescuadre])

  const DESCUADRE_TOLERANCIA = 1
  const descuadreCuadra = descuadreData != null && Math.abs(descuadreData.descuadre) < DESCUADRE_TOLERANCIA

  return (
    <div className="space-y-6">
      {quincenaIdParam && currentQuincena && (
        <Link href={`/quincena/${currentQuincena.codigo}`} className="inline-flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
          <ArrowLeft size={14} /> Volver a {currentQuincena.codigo}
        </Link>
      )}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-100">Liquidez</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Fotografía de cuentas y proyección de caja al cierre</p>
        </div>
        <div className="flex items-center flex-wrap gap-2">
          {currentQuincena && <ReporteButton quincenaId={currentQuincena.id} quincenaCodigo={currentQuincena.codigo} fechaInicio={currentQuincena.fechaInicio} fechaFin={currentQuincena.fechaFin} />}
          <button
            onClick={openCreate}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium px-4 py-2.5 rounded-lg cursor-pointer transition-colors"
          >
            <Plus size={16} />
            Nuevo snapshot
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-4">
        <select
          value={quincenaId}
          onChange={e => selectQuincena(e.target.value)}
          className="text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300"
        >
          {quincenas.map(q => <option key={q.id} value={q.id}>{q.codigo}</option>)}
        </select>
      </div>

      {!loading && latestSnapshot && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard
            label="Total líquido" value={formatMXN(efectivo.totalLiquido)}
            subtitle={`corte ${formatDate(latestSnapshot.fechaCorte)}`}
            icon={<Wallet size={20} className="text-blue-600 dark:text-blue-300" />}
            color="text-blue-600 dark:text-blue-400" bg="bg-blue-50 dark:bg-blue-950/50 dark:ring-1 dark:ring-blue-800/50"
          />
          <KpiCard
            label="Ingresos por cobrar" value={formatMXN(proyeccionCaja.ingresosPorCobrar)}
            subtitle="registrados, aún no marcados como pagados"
            icon={<TrendingUp size={20} className="text-emerald-600 dark:text-emerald-300" />}
            color="text-emerald-600 dark:text-emerald-400" bg="bg-emerald-50 dark:bg-emerald-950/50 dark:ring-1 dark:ring-emerald-800/50"
          />
          <KpiCard
            label="Pagos por salir" value={formatMXN(pagosQuincenaVivo)}
            subtitle={`en vivo · al corte ${formatMXN(latestSnapshot.pagosQuincena)}`}
            icon={<Clock size={20} className="text-amber-600 dark:text-amber-300" />}
            color="text-amber-600 dark:text-amber-400" bg="bg-amber-50 dark:bg-amber-950/50 dark:ring-1 dark:ring-amber-800/50"
          />
          <KpiCard
            label="Saldo proyectado al cierre" value={formatMXN(saldoProyectado)}
            subtitle={saldoProyectado < 0 ? 'te falta para cerrar' : saldoProyectado > 0 ? 'te va a quedar' : 'cierra justo'}
            icon={
              saldoProyectado < 0 ? <TrendingDown size={20} className="text-rose-600 dark:text-rose-300" />
              : saldoProyectado > 0 ? <TrendingUp size={20} className="text-emerald-600 dark:text-emerald-300" />
              : <Equal size={20} className="text-slate-500 dark:text-slate-300" />
            }
            color={saldoProyectado < 0 ? 'text-rose-600 dark:text-rose-400' : saldoProyectado > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}
            bg={
              saldoProyectado < 0 ? 'bg-rose-50 dark:bg-rose-950/50 dark:ring-1 dark:ring-rose-800/50'
              : saldoProyectado > 0 ? 'bg-emerald-50 dark:bg-emerald-950/50 dark:ring-1 dark:ring-emerald-800/50'
              : 'bg-slate-100 dark:bg-slate-700/50 dark:ring-1 dark:ring-slate-600/50'
            }
            action={
              <div className="mt-1.5 flex flex-col items-start gap-1">
                {saldoProyectado < 0 && currentQuincena && (
                  <button
                    onClick={() => setTriageOpen(true)}
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    Resolver déficit
                  </button>
                )}
                <Link href={`/configuracion/liquidez/reconciliar?quincenaId=${quincenaId}`} className="flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
                  reconciliar con el plan <ArrowRight size={10} />
                </Link>
              </div>
            }
          />
          {previousSnapshot && descuadreData && (
            <KpiCard
              label="Descuadre vs. corte anterior" value={formatMXN(descuadreData.descuadre)}
              subtitle={descuadreCuadra ? 'cuadra' : descuadreData.descuadre < 0 ? 'gasto sin registrar' : 'ingreso sin registrar'}
              icon={
                descuadreCuadra ? <Equal size={20} className="text-slate-500 dark:text-slate-300" />
                : descuadreData.descuadre < 0 ? <AlertTriangle size={20} className="text-rose-600 dark:text-rose-300" />
                : <TrendingUp size={20} className="text-emerald-600 dark:text-emerald-300" />
              }
              color={descuadreCuadra ? 'text-slate-600 dark:text-slate-300' : descuadreData.descuadre < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}
              bg={
                descuadreCuadra ? 'bg-slate-100 dark:bg-slate-700/50 dark:ring-1 dark:ring-slate-600/50'
                : descuadreData.descuadre < 0 ? 'bg-rose-50 dark:bg-rose-950/50 dark:ring-1 dark:ring-rose-800/50'
                : 'bg-emerald-50 dark:bg-emerald-950/50 dark:ring-1 dark:ring-emerald-800/50'
              }
              action={!descuadreCuadra && !descuadreLoading && (
                <button
                  onClick={() => openAjusteModal(descuadreData.descuadre)}
                  className="mt-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  {descuadreData.descuadre < 0 ? 'Registrar gasto faltante' : 'Registrar ingreso no explicado'}
                </button>
              )}
            />
          )}
        </div>
      )}

      {!loading && latestSnapshot && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Cómo se calcula el cierre</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {formatMXN(efectivo.totalLiquido)} del corte + {formatMXN(proyeccionCaja.ingresosPorCobrar)} por cobrar − {formatMXN(pagosQuincenaVivo)} por salir = {formatMXN(saldoProyectado)}.
          </p>
          <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
            El "pendiente por cubrir" del presupuesto se conserva como referencia de ejecución, pero no se usa para responder cuánto efectivo te va a quedar.
          </p>
        </div>
      )}

      {!loading && latestSnapshot && capturasMismaFecha > 1 && (
        <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          Hay {capturasMismaFecha} snapshots con fecha de corte {formatDate(latestSnapshot.fechaCorte)}. Se usa la captura registrada más recientemente; la conciliación parte del último día anterior.
        </div>
      )}

      {!loading && latestSnapshot && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <KpiCard
            label="Gasto real al corte"
            value={latestSnapshot.gastosReales == null ? 'Sin dato histórico' : formatMXN(latestSnapshot.gastosReales)}
            subtitle={`fotografía del ${formatDate(latestSnapshot.fechaCorte)}`}
            icon={<TrendingDown size={20} className="text-rose-600 dark:text-rose-300" />}
            color="text-rose-600 dark:text-rose-400"
            bg="bg-rose-50 dark:bg-rose-950/50 dark:ring-1 dark:ring-rose-800/50"
          />
          <KpiCard
            label="Gasto pronosticado al corte"
            value={latestSnapshot.gastosPronosticados == null ? 'Sin dato histórico' : formatMXN(latestSnapshot.gastosPronosticados)}
            subtitle="presupuesto vigente, excedentes y gastos sin partida"
            icon={<TrendingUp size={20} className="text-violet-600 dark:text-violet-300" />}
            color="text-violet-600 dark:text-violet-400"
            bg="bg-violet-50 dark:bg-violet-950/50 dark:ring-1 dark:ring-violet-800/50"
          />
        </div>
      )}

      {previousSnapshot && descuadreData && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
          <div className="mb-3">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Conciliación entre fotografías</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Movimientos pagados después del {formatDate(previousSnapshot.fechaCorte)} y hasta el {formatDate(latestSnapshot.fechaCorte)}, inclusive.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {[
              ['Saldo anterior', descuadreData.saldoAnterior],
              ['Ingresos', descuadreData.ingresosPagados],
              ['Gastos', descuadreData.gastosPagados],
              ['Saldo esperado', descuadreData.saldoEsperado],
              ['Saldo capturado', descuadreData.saldoActual],
              ['Diferencia', descuadreData.descuadre],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/60">
                <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
                <p className="mt-1 font-semibold text-slate-800 dark:text-slate-100">{formatMXN(Number(value))}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
        {loading ? (
          <div className="py-16 flex justify-center text-slate-400 dark:text-slate-500 text-sm gap-2">
            <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            Cargando...
          </div>
        ) : snapshots.length === 0 ? (
          <div className="text-center py-20 text-slate-400 dark:text-slate-500">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center">
              <Droplets size={28} className="text-blue-400" />
            </div>
            <p className="font-medium text-slate-600 dark:text-slate-400">Sin snapshots de liquidez</p>
            <p className="text-sm mt-1">Crea un snapshot para registrar el estado de tus cuentas</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="text-left px-4 py-3 text-slate-500 dark:text-slate-400 font-medium">Quincena</th>
                  <th className="text-left px-3 py-3 text-slate-500 dark:text-slate-400 font-medium">Corte</th>
                  <th className="text-left px-3 py-3 text-slate-500 dark:text-slate-400 font-medium hidden md:table-cell">Cuentas</th>
                  <th className="text-right px-3 py-3 text-slate-500 dark:text-slate-400 font-medium">Total</th>
                  <th className="text-right px-3 py-3 text-slate-500 dark:text-slate-400 font-medium hidden sm:table-cell">Pendiente del plan</th>
                  <th className="text-right px-3 py-3 text-slate-500 dark:text-slate-400 font-medium hidden lg:table-cell">Gasto real</th>
                  <th className="text-right px-3 py-3 text-slate-500 dark:text-slate-400 font-medium hidden lg:table-cell">Pronóstico</th>
                  <th className="text-right px-3 py-3 text-slate-500 dark:text-slate-400 font-medium">Referencia histórica</th>
                  <th className="text-center px-3 py-3 text-slate-500 dark:text-slate-400 font-medium">Validado</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                {snapshots.map(s => {
                  const total = sumLiquidez(s)
                  const saldoTrasPendientes = s.teorico ?? (total - s.faltaPagar)
                  const montosConSaldo = s.montos.filter(m => m.monto > 0)
                  return (
                    <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                      <td className="px-4 py-3.5">
                        <span className="bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400 text-xs font-semibold px-2 py-0.5 rounded-full">
                          {s.quincena.codigo}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 text-slate-600 dark:text-slate-400">{formatDate(s.fechaCorte)}</td>
                      <td className="px-3 py-3.5 hidden md:table-cell">
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {montosConSaldo.length === 0 && <span className="text-slate-400 dark:text-slate-500 text-xs">—</span>}
                          {montosConSaldo.map(m => (
                            <span
                              key={m.cuentaId}
                              title={m.nota ?? undefined}
                              className="inline-flex items-center text-xs bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-1.5 py-0.5 rounded whitespace-nowrap"
                            >
                              {m.cuenta?.nombre ?? 'Cuenta'}: {formatMXN(m.monto)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right text-slate-700 dark:text-slate-300">{formatMXN(total)}</td>
                      <td className="px-3 py-3.5 text-right hidden sm:table-cell">
                        {s.faltaPagar > 0
                          ? <span className="text-amber-600 dark:text-amber-400">{formatMXN(s.faltaPagar)}</span>
                          : <span className="text-slate-400 dark:text-slate-500">{formatMXN(0)}</span>
                        }
                      </td>
                      <td className="px-3 py-3.5 text-right text-slate-700 dark:text-slate-300 hidden lg:table-cell">
                        {s.gastosReales == null ? '—' : formatMXN(s.gastosReales)}
                      </td>
                      <td className="px-3 py-3.5 text-right text-slate-700 dark:text-slate-300 hidden lg:table-cell">
                        {s.gastosPronosticados == null ? '—' : formatMXN(s.gastosPronosticados)}
                      </td>
                      <td className="px-3 py-3.5 text-right font-semibold text-slate-800 dark:text-slate-100" title="Cálculo histórico: total del corte menos pendiente presupuestal guardado">
                        {formatMXN(saldoTrasPendientes)}
                      </td>
                      <td className="px-3 py-3.5 text-center">
                        {s.validado
                          ? <span className="text-emerald-600 dark:text-emerald-400 text-xs font-semibold">✓</span>
                          : <span className="text-slate-300 text-xs">—</span>
                        }
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1 justify-end">
                          <button onClick={() => openEdit(s)} className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 rounded-lg cursor-pointer transition-colors" aria-label="Editar">
                            <Pencil size={14} />
                          </button>
                          <button onClick={() => setConfirmId(s.id)} className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg cursor-pointer transition-colors" aria-label="Eliminar">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <FormModal open={modalOpen} onOpenChange={setModalOpen} title={editing ? 'Editar snapshot' : 'Nuevo snapshot'}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="lq-quincena">Quincena *</Label>
              <select id="lq-quincena" value={form.quincenaId} onChange={e => applyQuincena(e.target.value)} className={fieldClass(formErrors.quincenaId)}>
                <option value="">Seleccionar...</option>
                {quincenas.map(q => <option key={q.id} value={q.id}>{q.codigo}</option>)}
              </select>
              {formErrors.quincenaId && <p className="text-xs text-rose-500 mt-1">{formErrors.quincenaId}</p>}
            </div>
            <div>
              <Label htmlFor="lq-fecha">Fecha de corte *</Label>
              <input id="lq-fecha" type="date" value={form.fechaCorte} onChange={e => set('fechaCorte', e.target.value)} className={fieldClass(formErrors.fechaCorte)} />
              {formErrors.fechaCorte && <p className="text-xs text-rose-500 mt-1">{formErrors.fechaCorte}</p>}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide">Cuentas</p>
            <a href="/configuracion/cuentas" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">
              Configurar cuentas
            </a>
          </div>
          {form.montos.length === 0 ? (
            <p className="text-sm text-slate-400 dark:text-slate-500">
              No hay cuentas activas. <a href="/configuracion/cuentas" className="text-indigo-600 dark:text-indigo-400 hover:underline">Crea una cuenta</a> para poder capturar un corte.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              {form.montos.map(m => {
                const Icon = resolveCuentaIcon(m.icono)
                const est = estimada?.base ? estimada.cuentas.find(c => c.cuentaId === m.cuentaId) : undefined
                const capturado = m.monto === '' ? null : parseFloat(m.monto)
                const diferencia = est && capturado != null && !Number.isNaN(capturado) ? capturado - est.saldo : null
                return (
                  <div key={m.cuentaId}>
                    <Label htmlFor={`lq-cta-${m.cuentaId}`}>
                      <span className="inline-flex items-center gap-1">
                        <Icon size={12} />
                        {m.nombre}
                        {m.inactiva && <span className="text-slate-400 dark:text-slate-500">(inactiva)</span>}
                      </span>
                    </Label>
                    <input
                      id={`lq-cta-${m.cuentaId}`} type="number" min="0" step="0.01" placeholder="0.00"
                      value={m.monto} onChange={e => setMontoLinea(m.cuentaId, 'monto', e.target.value)}
                      className={fieldClass()}
                    />
                    {est && (est.base !== 0 || est.gastos !== 0 || est.ingresos !== 0) && (
                      <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400" data-testid={`lq-est-${m.cuentaId}`}>
                        Estimado {formatMXN(est.saldo)}
                        {(est.gastos > 0 || est.ingresos > 0) && (
                          <> · {formatMXN(est.base)}{est.ingresos > 0 && <> + {formatMXN(est.ingresos)} ingresos</>}{est.gastos > 0 && <> − {formatMXN(est.gastos)} gastados</>}</>
                        )}
                        {diferencia != null && Math.abs(diferencia) >= 0.01 && (
                          <span className={`ml-1 font-medium ${Math.abs(diferencia) >= 100 ? 'text-amber-600 dark:text-amber-400' : ''}`}>
                            · capturaste {formatMXN(Math.abs(diferencia))} {diferencia > 0 ? 'más' : 'menos'}
                          </span>
                        )}
                      </p>
                    )}
                    {m.tipo === 'Otro' && (
                      <input
                        type="text" placeholder="¿De qué se trata?" value={m.nota}
                        onChange={e => setMontoLinea(m.cuentaId, 'nota', e.target.value)}
                        className={`${fieldClass()} mt-1.5`}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {estimada?.base && form.montos.length > 0 && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400" data-testid="lq-est-nota">
              <p>
                El estimado parte del corte del {formatDate(estimada.base.fechaCorte)} y suma los ingresos y resta los gastos de cada cuenta.
                No conoce traspasos, retiros ni pagos de tarjeta: es una referencia, no un saldo.
              </p>
              {(estimada.sinCuenta.gastos.total > 0 || estimada.sinCuenta.ingresos.total > 0) && (
                <p className="mt-1 text-amber-600 dark:text-amber-400">
                  Sin cuenta desde ese corte: {formatMXN(estimada.sinCuenta.gastos.total)} en gastos y {formatMXN(estimada.sinCuenta.ingresos.total)} en ingresos. El estimado no los explica. En Transacciones, el filtro Cuenta → Sin cuenta los muestra.
                </p>
              )}
              {estimada.conTarjeta.total > 0 && (
                <p className="mt-1">{formatMXN(estimada.conTarjeta.total)} se pagaron con tarjeta de crédito (no salen de ninguna cuenta).</p>
              )}
            </div>
          )}

          <div className="bg-slate-50 dark:bg-slate-700 rounded-lg p-3 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-600 dark:text-slate-400 font-medium">Referencia presupuestal</span>
              <span className="text-lg font-bold text-slate-800 dark:text-slate-100">{formatMXN(calcSaldoTrasPendientes(form, faltaModal))}</span>
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              cuentas − {formatMXN(faltaModal)} pendiente del plan{faltaLoading ? ' (actualizando...)' : ''}. No es la proyección de caja al cierre.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              id="lq-validado"
              type="checkbox"
              checked={form.validado}
              onChange={e => set('validado', e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 dark:text-indigo-400 focus:ring-indigo-500 dark:focus:ring-indigo-400"
            />
            <Label htmlFor="lq-validado">Validado</Label>
          </div>

          <div>
            <Label htmlFor="lq-notas">Notas</Label>
            <textarea id="lq-notas" rows={2} placeholder="Notas adicionales (opcional)" value={form.notas} onChange={e => set('notas', e.target.value)} className={`${fieldClass()} resize-none`} />
          </div>

          <div className="flex gap-3 justify-end pt-2">
            <button type="button" onClick={() => setModalOpen(false)} disabled={saving} className="px-4 py-2 text-sm text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer">
              Cancelar
            </button>
            <button type="button" onClick={handleSave} disabled={saving} className="px-5 py-2 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-60 cursor-pointer font-medium min-w-[100px]">
              {saving ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear'}
            </button>
          </div>
        </div>
      </FormModal>

      <FormModal open={ajusteModalOpen} onOpenChange={setAjusteModalOpen} title={ajusteTipo === 'Gasto' ? 'Registrar gasto faltante' : 'Registrar ingreso no explicado'}>
        <div className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Se registrará como una transacción real de tipo {ajusteTipo} por {formatMXN(ajusteMonto)}
            {latestSnapshot && ` con fecha ${formatDate(latestSnapshot.fechaCorte)}`}, para que este corte cuadre.
          </p>
          <div>
            <Label htmlFor="aj-desc">Descripción</Label>
            <input id="aj-desc" type="text" value={ajusteForm.descripcion} onChange={e => setAjusteForm(f => ({ ...f, descripcion: e.target.value }))} className={fieldClass()} />
          </div>
          <div>
            <Label htmlFor="aj-cat">Categoría *</Label>
            <select id="aj-cat" value={ajusteForm.categoriaId} onChange={e => setAjusteForm(f => ({ ...f, categoriaId: e.target.value }))} className={fieldClass(ajusteErrors.categoriaId)}>
              <option value="">Seleccionar...</option>
              {categorias.filter(c => c.tipo === ajusteTipo).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
            {ajusteErrors.categoriaId && <p className="text-xs text-rose-500 mt-1">{ajusteErrors.categoriaId}</p>}
          </div>
          <div className="flex gap-3 justify-end pt-2">
            <button type="button" onClick={() => setAjusteModalOpen(false)} disabled={ajusteSaving} className="px-4 py-2 text-sm text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer">
              Cancelar
            </button>
            <button type="button" onClick={handleSaveAjuste} disabled={ajusteSaving} className="px-5 py-2 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-60 cursor-pointer font-medium min-w-[100px]">
              {ajusteSaving ? 'Guardando...' : 'Registrar'}
            </button>
          </div>
        </div>
      </FormModal>

      <ConfirmDialog
        open={confirmId != null}
        onOpenChange={open => !open && setConfirmId(null)}
        title="Eliminar snapshot"
        description="Esta acción no se puede deshacer. El snapshot se eliminará permanentemente."
        onConfirm={handleDelete}
        loading={deleting}
      />

      {currentQuincena && (
        <DeficitTriagePanel
          open={triageOpen}
          onOpenChange={setTriageOpen}
          quincenaId={currentQuincena.id}
          quincenaCodigo={currentQuincena.codigo}
          quincenas={quincenas}
          onChanged={() => { fetchData(); fetchPresupuestosQ(); fetchPagosQuincenaVivo(); fetchIngresosVivo() }}
        />
      )}
    </div>
  )
}

export default function LiquidezConfigPage() {
  return (
    <Suspense fallback={null}>
      <LiquidezConfigContent />
    </Suspense>
  )
}
