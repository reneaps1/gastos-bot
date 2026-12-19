import type { Presupuesto } from './PresupuestoAhoraLegacy'
import { normalizeMontos } from '@/lib/liquidez'

export interface Movimiento {
  id: number; descripcion: string; monto: string | number; tipo: string
  categoria: { id: number; nombre: string }; categoriaId: number; fecha: string
  quincenaId: number; quincena: { codigo: string; fechaInicio: string; fechaFin: string }
  cuentaId: number | null; creditoId: number | null; presupuestoId: number | null
  credito?: { nombre: string } | null
}
type Pagina = {
  data: Movimiento[]
  pagination: { pages: number }
  totales: { Ingreso: number; Gasto: number; GastoParaLimite: number }
}

export async function leer<T>(url: string, signal: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal, cache: 'no-store' })
  if (!r.ok) throw new Error('No se pudo actualizar el presupuesto')
  return r.json()
}

async function movimientos(id: string, signal: AbortSignal) {
  const url = '/api/transacciones?quincenaId=' + id + '&limit=500'
  const primera = await leer<Pagina>(url, signal)
  for (let page = 2; page <= primera.pagination.pages; page++) {
    const otra = await leer<Pagina>(url + '&page=' + page, signal)
    primera.data.push(...otra.data)
  }
  return primera
}

export async function cargarAhora(ids: string[], signal: AbortSignal) {
  const [lineas, paginas, cortes] = await Promise.all([
    Promise.all(ids.map(id => leer<Presupuesto[]>('/api/presupuestos?quincenaId=' + id, signal))),
    Promise.all(ids.map(id => movimientos(id, signal))),
    leer<{ montos?: unknown; faltaPagar: string | number; fechaCorte?: string }[]>('/api/liquidez?quincenaId=' + ids[0], signal),
  ])
  const raw = cortes[0]
  return {
    clave: ids.join(','),
    lineas: lineas.flat(),
    pendientes: paginas.flatMap(p => p.data.filter(t => t.presupuestoId == null)),
    snap: raw ? { ...normalizeMontos(raw), faltaPagar: Number(raw.faltaPagar) || 0, fechaCorte: raw.fechaCorte ?? null } : null,
    totales: paginas.reduce((s, p) => ({
      ingreso: s.ingreso + Number(p.totales.Ingreso),
      gasto: s.gasto + Number(p.totales.Gasto),
      limite: s.limite + Number(p.totales.GastoParaLimite ?? 0),
    }), { ingreso: 0, gasto: 0, limite: 0 }),
  }
}
export type Carga = Awaited<ReturnType<typeof cargarAhora>>
