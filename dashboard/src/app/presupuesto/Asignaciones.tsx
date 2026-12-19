'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, ChevronRight, GripHorizontal, RefreshCw, X } from 'lucide-react'
import { formatMXN } from '@/lib/utils'
import { leer, type Carga, type Movimiento } from './cargaAhora'

const api = '/api/transacciones/asignar'
const cerrado = 'milo:asignaciones-cerradas'
const campo = 'block w-full min-w-0 mt-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-2 text-sm'
const primario = 'rounded-lg bg-indigo-600 text-white px-3 py-2 text-sm font-medium hover:bg-indigo-700 disabled:opacity-50'
type Catalogo = {
  cuentas: { id: number; nombre: string }[]
  historial: Historial[]
}
type Historial = Pick<Movimiento, 'id' | 'descripcion' | 'tipo' | 'cuentaId'> & {
  presupuesto: { descripcion: string; categoriaId: number } | null
}
type Borrador = {
  original: Movimiento
  linea: string
  cuenta: string
  fecha: string
  nombre: string
  importe: string
}
const normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const admiteCuenta = (t: Movimiento) => t.tipo !== 'Ahorro' && !t.creditoId
const opciones = (t: Movimiento, datos: Carga) => datos.lineas.filter(p =>
  p.quincenaId === t.quincenaId && p.categoria.tipo === t.tipo && ['Abierta','Cumplida'].includes(p.estadoLinea))

function sugerir(t: Movimiento, datos: Carga, cat: Catalogo): Borrador {
  const texto = normal(t.descripcion)
  const palabras = texto.split(' ').filter(p => p.length > 3)
  const similares = cat.historial.filter(h => h.id !== t.id && h.tipo === t.tipo &&
    (normal(h.descripcion) === texto || palabras.some(p => normal(h.descripcion).split(' ').includes(p))))
    .sort((a,b) => Number(normal(b.descripcion) === texto) - Number(normal(a.descripcion) === texto))
  const disponibles = opciones(t, datos)
  const linea = similares.map(h => disponibles.find(p => h.presupuesto &&
    p.categoriaId === h.presupuesto.categoriaId && normal(p.descripcion) === normal(h.presupuesto.descripcion))).find(Boolean)
  const cuenta = similares.find(h => cat.cuentas.some(c => c.id === h.cuentaId))
  return { original: t, linea: String(linea?.id ?? ''),
    cuenta: String(t.cuentaId ?? (admiteCuenta(t) ? cuenta?.cuentaId ?? '' : '')),
    fecha: t.fecha.slice(0,10), nombre: t.descripcion, importe: String(t.monto) }
}

function cambio(t: Movimiento, o: Movimiento) {
  return t.fecha !== o.fecha || t.cuentaId !== o.cuentaId || t.creditoId !== o.creditoId ||
    t.descripcion !== o.descripcion || t.monto !== o.monto || t.tipo !== o.tipo ||
    t.quincenaId !== o.quincenaId || t.categoriaId !== o.categoriaId
}

export function useAsignaciones(datos: Carga | null, recargar: (silencioso: boolean) => Promise<boolean>, fallo: boolean, automatico: boolean) {
  const [activa, setActiva] = useState<number | null>(null)
  const [loteRevisado, setLoteRevisado] = useState('')
  const [borradores, setBorradores] = useState<Record<number, Borrador>>({})
  const [catalogo, setCatalogo] = useState<Catalogo | null>(null)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [actualizando, setActualizando] = useState(false)
  const [hora, setHora] = useState('')
  const [aviso, setAviso] = useState('')
  const pendientes = datos?.pendientes ?? []
  const claveLote = pendientes.map(t => t.id).join(',')
  const revision = !!claveLote && loteRevisado === claveLote
  const abierta = activa !== null && !!pendientes.length
  const sincronizar = useCallback(async () => {
    setActualizando(true)
    try {
      if (await recargar(true)) setHora(new Date().toLocaleTimeString('es-MX'))
    } finally { setActualizando(false) }
  }, [recargar])

  useEffect(() => {
    if (guardando || actualizando) return
    const timer = setInterval(() => { if (!document.hidden) void sincronizar() }, 60000)
    return () => clearInterval(timer)
  }, [sincronizar, guardando, actualizando])

  useEffect(() => {
    if (!datos) return
    const timer = setTimeout(() => {
      setHora(new Date().toLocaleTimeString('es-MX'))
      if (!datos.pendientes.length) { setActiva(null); setLoteRevisado(''); return }
      if (automatico && !sessionStorage.getItem(cerrado)) setActiva(id => id ?? datos.pendientes[0].id)
    }, 0)
    return () => clearTimeout(timer)
  }, [datos, automatico])

  useEffect(() => {
    if (!abierta) return
    const control = new AbortController()
    leer<Catalogo>(api, control.signal).then(c => {
      if (!control.signal.aborted) setCatalogo(c)
    }).catch(() => { if (!control.signal.aborted) setError('No se pudieron cargar las cuentas. Vuelve a sincronizar.') })
    return () => control.abort()
  }, [abierta, datos])

  const cerrar = useCallback(() => {
    sessionStorage.setItem(cerrado, '1')
    setActiva(null)
    setLoteRevisado('')
  }, [])
  useEffect(() => {
    if (!abierta) return
    function tecla(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.stopPropagation(); cerrar() }
    }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  }, [abierta, cerrar])

  const abrir = (id: number) => { setActiva(id); setLoteRevisado(''); setError(''); setAviso('') }
  const barra = <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
    <span role="status" className={fallo ? 'text-red-600' : 'text-slate-500 dark:text-slate-400'}>
      {fallo ? 'Error al actualizar' : actualizando ? 'Actualizando…' : hora && <><span className="hidden sm:inline">Actualizado </span>{hora}</>}
      {aviso && ' · ' + aviso}
    </span>
    <button type="button" className="flex items-center gap-2 rounded-lg px-3 py-2 bg-indigo-600 text-white hover:bg-indigo-700 font-semibold"
      disabled={actualizando || guardando} onClick={sincronizar}>
      <RefreshCw size={16} className={actualizando ? 'animate-spin' : ''}/> Actualizar
    </button>
    <button type="button" className="flex items-center gap-1 p-2 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-200"
      title="Movimientos sin presupuesto" aria-label={'Movimientos sin presupuesto: ' + pendientes.length}
      disabled={guardando || !pendientes.length} onClick={() => abrir(pendientes[0].id)}>
      <Bell size={17}/><span className="font-semibold">{pendientes.length}</span>
    </button>
  </div>
  if (!datos || !pendientes.length) return { barra, panel: null, ventana: null }

  const indice = Math.max(0, pendientes.findIndex(t => t.id === activa))
  const t = pendientes[indice]
  const filas = abierta && catalogo ? pendientes.map(m => {
    const b = borradores[m.id] ?? sugerir(m, datos, catalogo)
    const lista = opciones(m, datos)
    const linea = lista.find(p => String(p.id) === b.linea)
    const cuenta = catalogo.cuentas.find(c => String(c.id) === b.cuenta)
    const nueva = b.linea === 'nueva'
    const conflicto = cambio(m, b.original)
    const valida = !conflicto && (nueva ? !!b.nombre.trim() && /^\d{1,10}(\.\d{1,2})?$/.test(b.importe) && Number(b.importe) > 0 : !!linea)
      && (!admiteCuenta(m) || !!cuenta) && !!b.fecha &&
      (b.fecha === m.fecha.slice(0,10) || (b.fecha >= m.quincena.fechaInicio.slice(0,10) && b.fecha <= m.quincena.fechaFin.slice(0,10)))
    return { b, lista, linea, cuenta, nueva, conflicto, valida }
  }) : []
  const actual = filas[indice]
  const b = actual?.b
  function editar(parche: Partial<Borrador>) {
    setBorradores(prev => ({ ...prev, [t.id]: { ...b, ...parche } }))
    setError('')
  }
  async function guardar() {
    if (guardando || !filas.length || filas.some(f => !f.valida)) return
    setGuardando(true)
    setError('')
    try {
      const lote = filas.map(({ b, nueva }) => ({
        id: b.original.id, original: {
          fecha: b.original.fecha, categoriaId: b.original.categoriaId, tipo: b.original.tipo,
          descripcion: b.original.descripcion, monto: b.original.monto, cuentaId: b.original.cuentaId,
          creditoId: b.original.creditoId, quincenaId: b.original.quincenaId,
        }, fecha: b.fecha,
        cuentaId: admiteCuenta(b.original) ? Number(b.cuenta) : b.original.cuentaId,
        linea: nueva ? 'nueva' : Number(b.linea), nombre: b.nombre, importe: b.importe,
      }))
      const res = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lote) })
      const respuesta = await res.json()
      if (!res.ok || respuesta.guardados !== lote.length) throw new Error(respuesta.error || 'Verifica el resultado al sincronizar.')
      setBorradores(prev => {
        const copia = { ...prev }
        for (const a of lote) delete copia[a.id]
        return copia
      })
      cerrar()
      setAviso(lote.length + ' guardados')
      await sincronizar()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sincroniza para verificar el resultado.')
      setAviso('Revisa el lote')
    } finally { setGuardando(false) }
  }

  const panel = <section className="rounded-2xl border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800 p-4">
    <div className="flex flex-wrap gap-2 justify-between items-center mb-3">
      <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">Movimientos sin presupuesto</h3>
      <button className={primario} onClick={() => abrir(pendientes[0].id)}>Asignar pendientes ({pendientes.length})</button>
    </div>
    <div className="rounded-xl bg-white dark:bg-slate-900 divide-y divide-amber-100 dark:divide-slate-800">
      {pendientes.map(m => <button key={m.id} onClick={() => abrir(m.id)} className="flex w-full items-center gap-3 p-3 text-left text-sm hover:bg-indigo-50 dark:hover:bg-slate-800">
        <span className="flex-1 truncate">{m.descripcion}<small className="block text-slate-500 dark:text-slate-400">{m.tipo} · {m.categoria.nombre} · {m.fecha.slice(0,10)}</small></span>
        <strong>{formatMXN(Number(m.monto))}</strong><ChevronRight size={16}/>
      </button>)}
    </div>
    <p className="text-xs mt-3 flex justify-between">Gasto fuera de plan <strong>{formatMXN(pendientes.reduce((s,m) => s + (m.tipo === 'Gasto' ? Number(m.monto) : 0), 0))}</strong></p>
  </section>
  const ventana = abierta && <Flotante cerrar={cerrar} titulo={revision ? 'Revisar asignaciones' : 'Asignar · ' + (indice+1) + ' de ' + pendientes.length}>
      {error && <p role="alert" className="p-3 text-sm text-red-600">{error}</p>}
      {!catalogo ? <p className="p-4">{error ? 'Pulsa Actualizar para reintentar.' : 'Cargando cuentas…'}</p> :
      <fieldset disabled={guardando} className="p-4 space-y-3 min-w-0 text-sm">
        {revision ? <>
          <p>Revisa cada movimiento. Toca una fila para corregirla.</p>
          {filas.map((f,i) => <button key={pendientes[i].id} onClick={() => abrir(pendientes[i].id)} className="w-full border-b border-slate-200 text-left py-2">
            <strong>{pendientes[i].descripcion} · {formatMXN(Number(pendientes[i].monto))}</strong>
            <span className="block text-xs">{f.nueva ? 'Nueva: ' + f.b.nombre + ' · ' + formatMXN(Number(f.b.importe)) : f.linea?.descripcion} · {f.b.fecha} · {f.cuenta?.nombre ?? pendientes[i].credito?.nombre}</span>
            {!f.valida && <span className="text-amber-700 dark:text-amber-300">Revisar datos</span>}
          </button>)}
          <div className="flex justify-between items-center">
            <button onClick={() => setLoteRevisado('')}>Atrás</button>
            <button className={primario} disabled={actualizando || fallo || filas.some(f => !f.valida)} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar todo (' + filas.length + ')'}</button>
          </div>
        </> : <>
          <div className="flex justify-between gap-2 font-semibold text-base"><span className="break-words min-w-0">{t.descripcion}</span>{formatMXN(Number(t.monto))}</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.quincena.codigo} · {t.categoria.nombre} · {t.tipo}</p>
          {actual.conflicto && <button className="text-amber-700" onClick={() => editar(sugerir(t, datos, catalogo))}>Movimiento modificado. Toca para reemplazar el borrador con los datos actuales.</button>}
          <label className="block">Línea de presupuesto
            <select className={campo} value={b.linea} onChange={e => editar({ linea: e.target.value })}>
              <option value="">Seleccionar línea</option><option value="nueva">+ Crear nueva línea</option>
              {actual.lista.map(p => <option key={p.id} value={p.id}>{p.descripcion} · {p.categoria.nombre}</option>)}
            </select>
          </label>
          {actual.nueva && <div className="flex gap-2">
            <label className="min-w-0">Nombre · {t.categoria.nombre}<input className={campo} maxLength={200} value={b.nombre} onChange={e => editar({ nombre: e.target.value })}/></label>
            <label className="w-28 shrink-0">Monto MXN<input type="number" min="0.01" step="0.01" className={campo} value={b.importe} onChange={e => editar({ importe: e.target.value })}/></label>
          </div>}
          <label className="block">Fecha<input type="date" className={campo} value={b.fecha} min={t.quincena.fechaInicio.slice(0,10)} max={t.quincena.fechaFin.slice(0,10)} onChange={e => editar({ fecha: e.target.value })}/></label>
          {admiteCuenta(t) ? <label className="block">{t.tipo === 'Ingreso' ? 'Cuenta de destino' : 'Cuenta de origen'}
            <select className={campo} value={b.cuenta} onChange={e => editar({ cuenta: e.target.value })}>
              <option value="">Seleccionar cuenta</option>
              {catalogo.cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </label> : <p>{t.credito?.nombre ?? 'Ahorro sin cuenta'}</p>}
          <p className="text-xs text-indigo-600 dark:text-indigo-300">{!borradores[t.id] && (b.linea || (!t.cuentaId && b.cuenta)) ? 'Sugerencia del historial · ' : ''}Solo se guarda al final.</p>
          <div className="flex justify-between items-center">
            <button disabled={!indice} className="disabled:opacity-40" onClick={() => abrir(pendientes[indice-1].id)}>Atrás</button>
            <button className={primario} onClick={() => {
              editar({})
              if (indice + 1 < pendientes.length) abrir(pendientes[indice+1].id)
              else {
                // Las sugerencias quedan fijas mientras se confirma el lote.
                setBorradores(prev => ({ ...prev, ...Object.fromEntries(filas.map(f => [f.b.original.id, f.b])) }))
                setLoteRevisado(claveLote)
              }
            }}>{indice + 1 < pendientes.length ? 'Siguiente' : 'Revisar todo'}</button>
          </div>
        </>}
      </fieldset>}
    </Flotante>
  return { barra, panel, ventana }
}

function Flotante({ cerrar, titulo, children }: { cerrar: () => void; titulo: string; children: React.ReactNode }) {
  const caja = useRef<HTMLDivElement>(null)
  const inicio = useRef<{ x: number; y: number } | null>(null)
  function mover(x: number, y: number) {
    const el = caja.current
    if (!el) return
    el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, x)) + 'px'
    el.style.top = Math.max(8, Math.min(innerHeight - el.offsetHeight - 8, y)) + 'px'
  }
  useEffect(() => {
    const el = caja.current!
    const ajustar = () => mover(el.offsetLeft, el.offsetTop)
    const observer = new ResizeObserver(ajustar)
    observer.observe(el)
    window.addEventListener('resize', ajustar)
    el.focus({ preventScroll: true })
    return () => { observer.disconnect(); window.removeEventListener('resize', ajustar) }
  }, [])
  return <div ref={caja} role="dialog" aria-label="Asignar movimientos" data-state="open" tabIndex={-1}
    className="fixed top-24 right-4 z-[80] flex flex-col max-h-[calc(100dvh-1rem)] w-[min(23rem,calc(100vw-1rem))] rounded-2xl shadow-2xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 overflow-hidden outline-none">
    <div className="flex bg-indigo-600 text-white shrink-0">
      <div className="flex flex-1 items-center gap-2 p-3 touch-none select-none cursor-move text-sm font-semibold"
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          inicio.current = { x: e.clientX - caja.current!.offsetLeft, y: e.clientY - caja.current!.offsetTop }
        }}
        onPointerMove={e => {
          if (inicio.current && e.currentTarget.hasPointerCapture(e.pointerId))
            mover(e.clientX - inicio.current.x, e.clientY - inicio.current.y)
        }}
        onLostPointerCapture={() => { inicio.current = null }}>
        <GripHorizontal size={18}/>{titulo}
      </div>
      <button aria-label="Cerrar" className="px-4 hover:bg-indigo-700" onClick={cerrar}><X size={18}/></button>
    </div>
    <div className="overflow-y-auto overscroll-contain">{children}</div>
  </div>
}
