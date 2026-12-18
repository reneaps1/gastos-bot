'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ChevronRight, CreditCard, Info, Pencil } from 'lucide-react'
import { FormModal } from '@/components/ui/FormModal'
import { EditarTransaccionModal } from '@/components/ui/EditarTransaccionModal'
import { resolveCuentaIcon } from '@/lib/cuenta-icons'
import { useAlCambiarDatosMilo } from '@/lib/milo-eventos'
import { formatDate, formatMXN } from '@/lib/utils'

interface Conteo { total: number; movimientos: number }
interface SaldoCuenta {
  cuentaId: number; nombre: string; tipo: string | null; icono: string | null; activa: boolean
  base: number; ingresos: number; gastos: number; movimientos: number; saldo: number
}
interface SaldoTarjeta { creditoId: number; nombre: string; saldo: number; sinProgramar: number; debe: number }
interface VistaSaldos {
  base: { snapshotId: number; fechaCorte: string } | null
  diasDelCorte: number | null
  cuentas: SaldoCuenta[]
  totalDesglosado: number
  netoSinAsignar: number
  totalEnCuentas: number
  sinCuenta: { gastos: Conteo; ingresos: Conteo }
  tarjetas: SaldoTarjeta[]
  deudaTarjetas: number
  neto: number
  quincena: { id: number; codigo: string } | null
  faltaPorPagar: number
  libre: number
}
interface Movimiento { id: number; fecha: string; descripcion: string; monto: string | number; tipo: string; categoria: { nombre: string } | null }

// Un corte de mas de una semana ya dice poco: entre mas viejo, mas traspasos
// y retiros sin registrar se acumulan.
const DIAS_CORTE_VIEJO = 7

function Cifra({ etiqueta, valor, nota, tono = 'neutro', testId }: {
  etiqueta: string; valor: string; nota?: string; tono?: 'neutro' | 'bien' | 'mal'; testId?: string
}) {
  const color = tono === 'bien' ? 'text-emerald-600 dark:text-emerald-400' : tono === 'mal' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-100'
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{etiqueta}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${color}`} data-testid={testId}>{valor}</p>
      {nota && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{nota}</p>}
    </div>
  )
}

export default function SaldosPage() {
  const [datos, setDatos] = useState<VistaSaldos | null>(null)
  const [error, setError] = useState(false)
  const [abiertaId, setAbiertaId] = useState<number | null>(null)
  const [movimientos, setMovimientos] = useState<Movimiento[] | null>(null)
  const [editando, setEditando] = useState<number | null>(null)
  // Sube cada vez que hay que volver a leer (una edicion, una accion de Milo).
  const [version, setVersion] = useState(0)
  const recargar = useCallback(() => setVersion(v => v + 1), [])

  useEffect(() => {
    let vigente = true
    fetch('/api/saldos')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('saldos'))))
      .then((d: VistaSaldos) => { if (vigente) { setDatos(d); setError(false) } })
      .catch(() => { if (vigente) setError(true) })
    return () => { vigente = false }
  }, [version])

  const fechaBase = datos?.base?.fechaCorte ?? null
  useEffect(() => {
    if (abiertaId == null || !fechaBase) return
    let vigente = true
    // Misma frontera que el calculo: DESPUES del dia del corte.
    const desde = new Date(fechaBase)
    desde.setUTCDate(desde.getUTCDate() + 1)
    const params = new URLSearchParams({
      cuentaId: String(abiertaId), estatus: 'Pagado', limit: '200',
      fechaDesde: desde.toISOString().slice(0, 10),
    })
    fetch(`/api/transacciones?${params}`)
      .then(r => r.json())
      .then((json: { data?: Movimiento[] }) => {
        if (vigente) setMovimientos((json.data ?? []).filter(m => m.tipo === 'Gasto' || m.tipo === 'Ingreso'))
      })
      .catch(() => { if (vigente) setMovimientos([]) })
    return () => { vigente = false }
  }, [abiertaId, fechaBase, version])

  useAlCambiarDatosMilo(recargar)

  function abrir(cuenta: SaldoCuenta) {
    setMovimientos(null)
    setAbiertaId(cuenta.cuentaId)
  }
  const abierta = datos?.cuentas.find(c => c.cuentaId === abiertaId) ?? null

  if (error) {
    return <p className="text-sm text-rose-600 dark:text-rose-400">No se pudieron cargar los saldos. Recarga la página.</p>
  }
  if (!datos) {
    return <p className="text-sm text-slate-500 dark:text-slate-400">Cargando saldos…</p>
  }

  const encabezado = (
    <div className="mb-5">
      <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100">Saldos</h1>
      <p className="text-sm text-slate-500 dark:text-slate-400">Cuánto hay en cada cuenta, calculado desde el último corte</p>
    </div>
  )

  if (!datos.base) {
    return (
      <div>
        {encabezado}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-600 dark:text-slate-300">
          <p>Todavía no hay un corte de liquidez. Los saldos parten de lo que capturas en un corte y de ahí suman ingresos y restan gastos.</p>
          <a href="/configuracion/liquidez" className="mt-3 inline-block rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700">Capturar el primer corte</a>
        </div>
      </div>
    )
  }

  const corteViejo = (datos.diasDelCorte ?? 0) > DIAS_CORTE_VIEJO
  const sinCuenta = datos.sinCuenta
  const haySinCuenta = sinCuenta.gastos.movimientos + sinCuenta.ingresos.movimientos > 0
  // Una cuenta en ceros y sin movimientos no merece tarjeta: van juntas en un renglón.
  const conAlgo = (c: SaldoCuenta) => c.saldo !== 0 || c.base !== 0 || c.movimientos > 0
  const cuentas = datos.cuentas.filter(conAlgo)
  const vacias = datos.cuentas.filter(c => c.activa && !conAlgo(c))
  const dias = datos.diasDelCorte ?? 0
  // El total ya trae descontado lo que no tiene cuenta; el desglose no puede
  // (no se sabe de cual salio). Si no se dice, las tarjetas no cuadran con la
  // cifra de arriba.
  // Ojo: `datos.neto` es otra cosa (cuentas menos tarjetas). Esto es solo el
  // efecto de lo que no tiene cuenta.
  const sinAsignar = datos.netoSinAsignar
  const notaEnCuentas = `Corte del ${formatDate(datos.base.fechaCorte)} + ingresos − gastos`
    + (sinAsignar === 0 ? '' : sinAsignar < 0
      ? ` · ya le resta ${formatMXN(Math.abs(sinAsignar))} sin cuenta`
      : ` · ya le suma ${formatMXN(sinAsignar)} sin cuenta`)

  return (
    <div>
      {encabezado}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Cifra etiqueta="En cuentas" valor={formatMXN(datos.totalEnCuentas)} testId="saldos-total"
          nota={notaEnCuentas} />
        <Cifra etiqueta={`Falta por pagar${datos.quincena ? ` (${datos.quincena.codigo})` : ''}`} valor={formatMXN(datos.faltaPorPagar)} testId="saldos-falta"
          nota="Lo que aún no se paga del presupuesto" />
        <Cifra etiqueta="Libre" valor={formatMXN(datos.libre)} testId="saldos-libre" tono={datos.libre >= 0 ? 'bien' : 'mal'}
          nota="En cuentas menos lo que falta por pagar" />
      </div>

      <div className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${
        corteViejo
          ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300'
          : 'border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
      }`} data-testid="saldos-corte">
        <span className="flex items-center gap-2">
          {corteViejo ? <AlertTriangle size={16} /> : <Info size={16} />}
          Último corte: {formatDate(datos.base.fechaCorte)} ({dias === 0 ? 'hoy' : dias === 1 ? 'hace 1 día' : `hace ${dias} días`}).
          {corteViejo && ' Ya tiene más de una semana: captura uno nuevo para que los saldos sean confiables.'}
        </span>
        <a href="/configuracion/liquidez" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">Capturar corte</a>
      </div>

      {haySinCuenta && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300" data-testid="saldos-sin-cuenta">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            Movimientos sin cuenta desde el corte. Ya están restados del total de arriba, pero no se pueden repartir entre las cuentas porque no se sabe de cuál salieron:{' '}
            {sinCuenta.gastos.movimientos > 0 && <>{formatMXN(sinCuenta.gastos.total)} en {sinCuenta.gastos.movimientos} gasto{sinCuenta.gastos.movimientos === 1 ? '' : 's'}</>}
            {sinCuenta.gastos.movimientos > 0 && sinCuenta.ingresos.movimientos > 0 && ' y '}
            {sinCuenta.ingresos.movimientos > 0 && <>{formatMXN(sinCuenta.ingresos.total)} en {sinCuenta.ingresos.movimientos} ingreso{sinCuenta.ingresos.movimientos === 1 ? '' : 's'}</>}
            . En Transacciones, el filtro Cuenta → Sin cuenta los muestra; con la selección múltiple se les asigna cuenta en bloque.
          </span>
        </div>
      )}

      <h2 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Cuentas</h2>
      {sinAsignar !== 0 && (
        <p className="mb-2 text-xs text-slate-500 dark:text-slate-400" data-testid="saldos-desglose">
          Las cuentas suman {formatMXN(datos.totalDesglosado)}. El total de arriba es esa suma {sinAsignar < 0 ? 'menos' : 'más'} {formatMXN(Math.abs(sinAsignar))} de movimientos sin cuenta asignada.
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cuentas.map(c => {
          const Icono = resolveCuentaIcon(c.icono)
          return (
            <button key={c.cuentaId} type="button" onClick={() => abrir(c)} data-testid={`saldo-cuenta-${c.cuentaId}`}
              className="cursor-pointer rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-400 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                  <Icono size={16} className="text-slate-400" />
                  {c.nombre}
                  {!c.activa && <span className="text-xs font-normal text-slate-400">(inactiva)</span>}
                </span>
                <ChevronRight size={16} className="text-slate-300 dark:text-slate-600" />
              </div>
              <p className={`mt-2 text-2xl font-bold tabular-nums ${c.saldo < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-100'}`}>{formatMXN(c.saldo)}</p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {c.movimientos === 0
                  ? 'Igual que en el corte'
                  : <>Corte {formatMXN(c.base)}{c.ingresos > 0 && <> + {formatMXN(c.ingresos)}</>}{c.gastos > 0 && <> − {formatMXN(c.gastos)}</>}</>}
              </p>
              {c.saldo < 0 && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">Negativo: falta un ingreso o un traspaso por registrar, o toca un corte nuevo.</p>}
            </button>
          )
        })}
      </div>

      {vacias.length > 0 && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400" data-testid="saldos-vacias">
          En ceros y sin movimientos: {vacias.map(c => c.nombre).join(', ')}.
        </p>
      )}

      <h2 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Tarjetas</h2>
      {datos.tarjetas.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">No hay tarjetas activas. Se dan de alta en <a href="/creditos" className="text-indigo-600 hover:underline dark:text-indigo-400">Créditos</a>.</p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          {datos.tarjetas.map(t => (
            <div key={t.creditoId} className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 last:border-b-0 dark:border-slate-800">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200"><CreditCard size={16} className="text-slate-400" />{t.nombre}</p>
                {t.sinProgramar > 0 && (
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Incluye {formatMXN(t.sinProgramar)} en compras ligadas sin pago programado</p>
                )}
              </div>
              <p className="text-base font-semibold tabular-nums text-slate-800 dark:text-slate-100">{formatMXN(t.debe)}</p>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 bg-slate-50 px-4 py-3 text-sm dark:bg-slate-800/50">
            <span className="text-slate-600 dark:text-slate-300">Debes en tarjetas {formatMXN(datos.deudaTarjetas)} · neto (cuentas − tarjetas)</span>
            <span className={`font-semibold tabular-nums ${datos.neto < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-100'}`} data-testid="saldos-neto">{formatMXN(datos.neto)}</span>
          </div>
        </div>
      )}

      <p className="mt-6 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        Estos saldos son un cálculo, no lo que dice el banco: parten del último corte y solo conocen los ingresos y gastos pagados que tienen cuenta.
        No ven traspasos entre cuentas, retiros de cajero, movimientos de ahorro ni pagos de tarjeta. Un corte nuevo los vuelve a poner en el saldo real.
      </p>

      <FormModal open={abierta != null} onOpenChange={o => { if (!o) setAbiertaId(null) }} maxWidthClass="max-w-xl"
        title={abierta?.nombre ?? ''} subtitle={`Movimientos desde el corte del ${formatDate(datos.base.fechaCorte)}`}>
        {abierta && (
          <div>
            <div className="mb-3 grid grid-cols-4 gap-2 text-center text-xs">
              {[['Corte', abierta.base], ['Ingresos', abierta.ingresos], ['Gastos', abierta.gastos], ['Saldo', abierta.saldo]].map(([t, v]) => (
                <div key={t as string} className="rounded-lg bg-slate-50 px-2 py-2 dark:bg-slate-800">
                  <p className="text-slate-500 dark:text-slate-400">{t}</p>
                  <p className="mt-0.5 font-semibold tabular-nums text-slate-800 dark:text-slate-100">{formatMXN(v as number)}</p>
                </div>
              ))}
            </div>
            {movimientos == null ? (
              <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">Cargando…</p>
            ) : movimientos.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">Sin movimientos con esta cuenta desde el corte.</p>
            ) : (
              <ul className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {movimientos.map(m => (
                  <li key={m.id}>
                    <button type="button" onClick={() => setEditando(m.id)}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 px-1 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-slate-800 dark:text-slate-100">{m.descripcion}</span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400">{formatDate(m.fecha)}{m.categoria ? ` · ${m.categoria.nombre}` : ''}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className={`text-sm font-semibold tabular-nums ${m.tipo === 'Ingreso' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-100'}`}>
                          {m.tipo === 'Ingreso' ? '+' : '−'}{formatMXN(Number(m.monto))}
                        </span>
                        <Pencil size={13} className="text-slate-300 dark:text-slate-600" />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </FormModal>

      {editando != null && (
        <EditarTransaccionModal txId={editando} onClose={() => setEditando(null)}
          onChanged={recargar} />
      )}
    </div>
  )
}
