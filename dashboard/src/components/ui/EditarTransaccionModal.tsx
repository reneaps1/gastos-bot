'use client'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Loader2, Trash2 } from 'lucide-react'
import { FormModal } from '@/components/ui/FormModal'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/Toast'
import { formatMXN } from '@/lib/utils'

// Edicion de UNA transaccion desde otra ventana (hoy: el detalle de una linea
// de presupuesto). Es una capa encima de la que la abrio: al cerrarse se
// vuelve a esa ventana, no a la pagina.
//
// No reimplementa nada: lee y escribe con las mismas rutas que la pagina de
// Transacciones (GET/PUT/DELETE /api/transacciones/[id]), que son las que
// validan el enlace con la linea y escriben audit_log. Al guardar manda SOLO
// los campos que cambiaron.
//
// Las compras a credito / meses sin intereses no se editan aqui: tocan pagos
// programados, y esa logica vive en la pagina de Transacciones.

interface Opcion { id: number; nombre: string }
interface CategoriaOpcion extends Opcion { tipo: string; activo?: boolean }
interface QuincenaOpcion { id: number; codigo: string }
interface LineaOpcion { id: number; descripcion: string; estadoLinea?: string; categoria: { nombre: string; tipo: string } }

interface TransaccionDetalle {
  id: number
  fecha: string
  descripcion: string
  monto: string | number
  tipo: string
  estatus: 'Pagado' | 'Pendiente'
  notas: string | null
  categoriaId: number
  quincenaId: number
  userId: number | null
  metodoPagoId: number | null
  creditoId?: number | null
  presupuestoId: number | null
  cuentaId: number | null
  categoria: { nombre: string; tipo: string } | null
}

interface Form {
  fecha: string; descripcion: string; monto: string; categoriaId: string; quincenaId: string
  metodoPagoId: string; userId: string; estatus: string; notas: string; presupuestoId: string; cuentaId: string
}

function aForm(tx: TransaccionDetalle): Form {
  return {
    fecha: tx.fecha.split('T')[0], descripcion: tx.descripcion, monto: String(Number(tx.monto)),
    categoriaId: String(tx.categoriaId), quincenaId: String(tx.quincenaId),
    metodoPagoId: tx.metodoPagoId?.toString() ?? '', userId: tx.userId?.toString() ?? '',
    estatus: tx.estatus, notas: tx.notas ?? '', presupuestoId: tx.presupuestoId?.toString() ?? '',
    cuentaId: tx.cuentaId?.toString() ?? '',
  }
}

const campo = 'w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-400'
const etiqueta = 'block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1'

interface Props {
  txId: number
  onClose: () => void
  /** Se guardo o se elimino: quien abrio la ventana debe recargar sus datos. */
  onChanged: () => void
}

export function EditarTransaccionModal({ txId, onClose, onChanged }: Props) {
  const { toast } = useToast()
  const [tx, setTx] = useState<TransaccionDetalle | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [categorias, setCategorias] = useState<CategoriaOpcion[]>([])
  const [metodos, setMetodos] = useState<Opcion[]>([])
  const [users, setUsers] = useState<Opcion[]>([])
  const [cuentas, setCuentas] = useState<Opcion[]>([])
  const [quincenas, setQuincenas] = useState<QuincenaOpcion[]>([])
  const [lineas, setLineas] = useState<LineaOpcion[]>([])
  const [guardando, setGuardando] = useState(false)
  const [confirmarBorrado, setConfirmarBorrado] = useState(false)
  const [borrando, setBorrando] = useState(false)

  useEffect(() => {
    let cancelado = false
    const json = (url: string) => fetch(url).then(r => { if (!r.ok) throw new Error(url); return r.json() })
    Promise.all([
      json(`/api/transacciones/${txId}`), json('/api/categorias'), json('/api/metodos-pago'),
      json('/api/users'), json('/api/quincenas'), json('/api/cuentas?activo=true'),
    ]).then(([t, c, m, u, q, cu]) => {
      setCuentas(cu)
      if (cancelado) return
      setTx(t); setForm(aForm(t)); setCategorias(c); setMetodos(m); setUsers(u); setQuincenas(q)
    }).catch(() => { if (!cancelado) setError('No se pudo cargar el movimiento. Cierra e intenta de nuevo.') })
    return () => { cancelado = true }
  }, [txId])

  // Las lineas dependen de la quincena elegida: una linea de otra quincena la
  // rechaza la API.
  const quincenaForm = form?.quincenaId
  useEffect(() => {
    if (!quincenaForm) return
    let cancelado = false
    fetch(`/api/presupuestos?quincenaId=${quincenaForm}`)
      .then(r => (r.ok ? r.json() : []))
      .then(l => { if (!cancelado) setLineas(Array.isArray(l) ? l : []) })
      .catch(() => { if (!cancelado) setLineas([]) })
    return () => { cancelado = true }
  }, [quincenaForm])

  const esCredito = tx?.creditoId != null
  const original = useMemo(() => (tx ? aForm(tx) : null), [tx])
  const cambios = useMemo(() => {
    if (!form || !original) return {}
    const c: Record<string, string | null> = {}
    for (const k of Object.keys(form) as (keyof Form)[]) {
      const v = k === 'descripcion' || k === 'notas' ? form[k].trim() : form[k]
      const o = k === 'monto' ? String(Number(original[k])) : original[k]
      const actual = k === 'monto' ? String(Number(v)) : v
      if (actual !== o) c[k] = v === '' ? null : v
    }
    return c
  }, [form, original])
  const hayCambios = Object.keys(cambios).length > 0

  // Solo categorias del mismo tipo: pasar un gasto a una categoria de ingreso
  // cambia de que lado del balance cuenta, y eso se hace en Transacciones.
  const categoriasOpciones = categorias.filter(c =>
    c.tipo === tx?.tipo && (c.activo !== false || String(c.id) === original?.categoriaId))
  const lineasOpciones = lineas.filter(l =>
    l.categoria.tipo === tx?.tipo && (l.estadoLinea !== 'Cancelada' || String(l.id) === form?.presupuestoId))

  function set<K extends keyof Form>(k: K, v: string) {
    setForm(f => {
      if (!f) return f
      const next = { ...f, [k]: v }
      // La linea es de una quincena: al cambiar de quincena se suelta.
      if (k === 'quincenaId' && v !== f.quincenaId) next.presupuestoId = ''
      return next
    })
    setErrores(e => ({ ...e, [k]: '' }))
  }

  async function guardar() {
    if (!form) return
    const e: Record<string, string> = {}
    if (!form.fecha) e.fecha = 'Requerido'
    if (!form.descripcion.trim()) e.descripcion = 'Requerido'
    if (!form.monto || isNaN(Number(form.monto)) || Number(form.monto) <= 0) e.monto = 'Escribe un monto mayor a 0'
    if (Object.keys(e).length) { setErrores(e); return }
    setGuardando(true)
    try {
      const res = await fetch(`/api/transacciones/${txId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cambios),
      })
      if (!res.ok) {
        const cuerpo = await res.json().catch(() => null)
        throw new Error(cuerpo?.error || 'No se pudo guardar')
      }
      toast('Movimiento actualizado')
      onChanged()
      onClose()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'No se pudo guardar', 'error')
    } finally { setGuardando(false) }
  }

  async function borrar() {
    setBorrando(true)
    try {
      const res = await fetch(`/api/transacciones/${txId}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      toast('Movimiento eliminado')
      setConfirmarBorrado(false)
      onChanged()
      onClose()
    } catch { toast('No se pudo eliminar', 'error') } finally { setBorrando(false) }
  }

  function intentarCerrar(open: boolean) {
    if (open || guardando) return
    if (hayCambios && !window.confirm('Tienes cambios sin guardar. ¿Cerrar sin guardar?')) return
    onClose()
  }

  return (
    <>
      <FormModal open apilado onOpenChange={intentarCerrar} title="Editar movimiento"
        subtitle={tx && (
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {tx.descripcion} · {formatMXN(tx.monto)}
          </p>
        )}>
        {error ? (
          <p className="py-8 text-center text-sm text-rose-600 dark:text-rose-400">{error}</p>
        ) : !form || !tx ? (
          <div className="flex items-center justify-center gap-2 py-12 text-slate-400 dark:text-slate-500">
            <Loader2 size={18} className="animate-spin" /> <span className="text-sm">Cargando movimiento...</span>
          </div>
        ) : esCredito ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Este movimiento es una compra a crédito. Sus pagos programados se editan desde Transacciones.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={onClose} className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer">Volver</button>
              <Link href="/transacciones" className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700">Abrir en Transacciones</Link>
            </div>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void guardar() }}>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="etx-monto" className={etiqueta}>Monto</label>
                <input id="etx-monto" type="number" inputMode="decimal" min="0.01" step="0.01" autoFocus value={form.monto}
                  onChange={e => set('monto', e.target.value)} className={campo} aria-invalid={!!errores.monto} />
                {errores.monto && <p className="text-xs text-rose-500 mt-1">{errores.monto}</p>}
              </div>
              <div>
                <label htmlFor="etx-fecha" className={etiqueta}>Fecha</label>
                <input id="etx-fecha" type="date" value={form.fecha} onChange={e => set('fecha', e.target.value)} className={campo} aria-invalid={!!errores.fecha} />
                {errores.fecha && <p className="text-xs text-rose-500 mt-1">{errores.fecha}</p>}
              </div>
            </div>
            <div>
              <label htmlFor="etx-desc" className={etiqueta}>Descripción</label>
              <input id="etx-desc" type="text" value={form.descripcion} onChange={e => set('descripcion', e.target.value)} className={campo} aria-invalid={!!errores.descripcion} />
              {errores.descripcion && <p className="text-xs text-rose-500 mt-1">{errores.descripcion}</p>}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="etx-estatus" className={etiqueta}>Estatus</label>
                <select id="etx-estatus" value={form.estatus} onChange={e => set('estatus', e.target.value)} className={campo}>
                  <option value="Pagado">Pagado</option>
                  <option value="Pendiente">Pendiente</option>
                </select>
              </div>
              <div>
                <label htmlFor="etx-metodo" className={etiqueta}>Método de pago</label>
                <select id="etx-metodo" value={form.metodoPagoId} onChange={e => set('metodoPagoId', e.target.value)} className={campo}>
                  <option value="">Sin método</option>
                  {/* Credito no se ofrece: convertir a credito crea pagos programados. */}
                  {metodos.filter(m => m.nombre !== 'Credito' || String(m.id) === original?.metodoPagoId).map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="etx-cat" className={etiqueta}>Categoría</label>
                <select id="etx-cat" value={form.categoriaId} onChange={e => set('categoriaId', e.target.value)} className={campo}>
                  {categoriasOpciones.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="etx-user" className={etiqueta}>Quién</label>
                <select id="etx-user" value={form.userId} onChange={e => set('userId', e.target.value)} className={campo}>
                  <option value="">Sin usuario</option>
                  {users.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="etx-q" className={etiqueta}>Quincena</label>
                <select id="etx-q" value={form.quincenaId} onChange={e => set('quincenaId', e.target.value)} className={campo}>
                  {quincenas.map(q => <option key={q.id} value={q.id}>{q.codigo}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="etx-linea" className={etiqueta}>Línea de presupuesto</label>
                <select id="etx-linea" value={form.presupuestoId} onChange={e => set('presupuestoId', e.target.value)} className={campo}>
                  <option value="">Sin línea</option>
                  {lineasOpciones.map(l => <option key={l.id} value={l.id}>{l.descripcion} · {l.categoria.nombre}</option>)}
                </select>
              </div>
            </div>
            {form.presupuestoId !== original?.presupuestoId && (
              <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 rounded-lg px-3 py-2">
                Al guardar, este movimiento dejará de contar en la línea desde la que lo abriste.
              </p>
            )}
            <div className={tx.tipo === 'Ahorro' ? 'hidden' : undefined}>
              <label htmlFor="etx-cuenta" className={etiqueta}>{tx.tipo === 'Ingreso' ? 'Cuenta a la que llegó' : 'Cuenta de la que salió'}</label>
              <select id="etx-cuenta" value={form.cuentaId} onChange={e => set('cuentaId', e.target.value)} className={campo}>
                <option value="">Sin cuenta</option>
                {cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="etx-notas" className={etiqueta}>Notas <span className="font-normal text-slate-400">(opcional)</span></label>
              <textarea id="etx-notas" rows={2} value={form.notas} onChange={e => set('notas', e.target.value)} className={campo} />
            </div>
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-700">
              <button type="button" onClick={() => setConfirmarBorrado(true)} disabled={guardando}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer disabled:opacity-50">
                <Trash2 size={14} /> Eliminar
              </button>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => intentarCerrar(false)} disabled={guardando}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={guardando || !hayCambios}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
                  {guardando && <Loader2 size={14} className="animate-spin" />} Guardar cambios
                </button>
              </div>
            </div>
          </form>
        )}
      </FormModal>
      <ConfirmDialog apilado open={confirmarBorrado} onOpenChange={setConfirmarBorrado}
        title="Eliminar movimiento"
        description={tx ? `Se eliminará "${tx.descripcion}" por ${formatMXN(tx.monto)}. Esta acción no se puede deshacer.` : ''}
        onConfirm={borrar} loading={borrando} />
    </>
  )
}
