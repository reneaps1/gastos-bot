'use client'
import { useState, useEffect, useCallback } from 'react'
import { avisarDatosCambiaron } from '@/lib/milo-eventos'
import { formatMXN } from '@/lib/utils'
import type { Transaccion } from './page'

type Propuesta = {id:number, resumen:string, estado:string, expiraEn:string, folio?:number}
type Item = {tx:Transaccion, similares:Transaccion[], motivos:string[]}
type Datos = {pendientes:Item[], inciertas:Propuesta[], truncado:boolean}
const btn = 'px-3 py-2 rounded-lg border text-sm font-medium hover:bg-indigo-50 dark:hover:bg-indigo-950 disabled:opacity-50'
const texto = (t:Transaccion) => '#' + t.id + ' · ' + t.descripcion + ' · ' + formatMXN(Number(t.monto)) + ' · ' +
  t.fecha.slice(0,10) + ' · ' + (t.cuenta?.nombre || t.credito?.nombre || 'Sin cuenta') + ' · ' + (t.source || 'Manual')

export function Revisiones({periodos,editar,detalle,revision}:{
  periodos:string[], editar:(tx:Transaccion)=>void, detalle:(tx:Transaccion)=>void, revision:number
}) {
  const [open,setOpen] = useState(false)
  const [data,setData] = useState<Datos|null>(null)
  const [propuestas,setPropuestas] = useState<Propuesta[]>([])
  const [mensaje,setMensaje] = useState('')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [selected,select] = useState<number|null>(null)
  const [limit,setLimit] = useState(8)
  const qs = new URLSearchParams(periodos.map(q=>['q',q])).toString()
  const cargar = useCallback(async (signal?:AbortSignal)=>{
    if (!open) return
    try {
      const [mov, rev] = await Promise.all([
        fetch('/api/transacciones/revision?'+qs,{signal}),fetch('/api/milo/revision',{signal}),
      ])
      if (!mov.ok || !rev.ok) throw new Error()
      const [result, review] = await Promise.all([mov.json(),rev.json()])
      if (!signal?.aborted) {setData(result); setPropuestas(review.propuestas); setError('')}
    } catch { if (!signal?.aborted) setError('No se pudo actualizar la bandeja. Intenta de nuevo.') }
  },[open,qs])
  useEffect(()=>{
    const controller = new AbortController()
    const timer = window.setTimeout(()=>{setData(null);select(null);void cargar(controller.signal)},0)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[cargar,revision])


  async function enviar(path:string,body:object) {
    setBusy(true)
    setMensaje('')
    try {
      const res = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      const r = await res.json()
      setMensaje(r.texto || r.error || (res.ok ? 'Conservamos ambas compras.' : 'Revisa el estado de los movimientos.'))
      if (res.ok && r.ok) await avisarDatosCambiaron()
      else await cargar()
    } catch {setMensaje('Respuesta incierta. Actualiza antes de repetir.')}
    finally {setBusy(false);select(null)}
  }

  return <section className="rounded-xl border border-indigo-200 dark:border-indigo-800 p-3 bg-white dark:bg-slate-900">
    <button type="button" className="flex w-full items-center justify-between text-sm font-semibold text-indigo-700 dark:text-indigo-300" aria-expanded={open} onClick={()=>setOpen(!open)}>
      Revisiones de Milo <span>{open?'Cerrar ↑':'Abrir ↓'}</span>
    </button>
    {open && <div className="mt-3 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2"><p>Movimientos de las quincenas seleccionadas y propuestas de todas las fechas.</p>
        <button className={btn} disabled={busy} onClick={()=>void cargar()}>Actualizar</button></div>
      <p role="status" className="whitespace-pre-line">{error || mensaje || (!data?'Cargando…':'')}</p>
      {data && !error && <>
        {propuestas.map(p=><article key={p.id} className="rounded-lg border p-3 space-y-2">
          <strong>Propuesta #{p.id} · {p.estado}</strong>
          <p className="whitespace-pre-line break-words">{p.resumen}</p>
          {p.estado==='pendiente' ? <>
            <p>Vence {new Date(p.expiraEn).toLocaleString('es-MX')}</p>
            {selected!==p.id ? <button disabled={busy} className={btn} onClick={()=>select(p.id)}>Revisar propuesta</button> :
              <form className="flex flex-wrap gap-2" onSubmit={e=>{
                e.preventDefault()
                const decision = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')
                if (!decision || busy) return
                const pin = new FormData(e.currentTarget).get('pin')
                e.currentTarget.reset()
                void enviar('/api/milo/revision',{id:p.id,decision,pin})
              }}>
                <input onKeyDown={e=>{if(e.key==='Enter') e.preventDefault()}} type="password" name="pin" aria-label="PIN de aprobación" autoComplete="off" inputMode="numeric" className="rounded-lg border p-2 w-36 bg-transparent" placeholder="PIN" required pattern="[0-9]{4,8}" maxLength={8}/>
                <button disabled={busy} className={btn} value="cancelar">Rechazar</button>
                <button disabled={busy} className={btn+' text-indigo-600'} value="confirmar">Confirmar cambio</button>
              </form>}
          </> : <p>Verifica el resultado en el sistema antes de volver a solicitar el cambio.</p>}
        </article>)}
        {data.inciertas.map(p=><article key={p.id} className="border rounded-lg p-3">
          <strong>Gasto MCP #{p.id} · {p.folio ? 'Guardado con folio #'+p.folio : 'Resultado por verificar'}</strong>
          <p className="whitespace-pre-line">{p.resumen}</p><p>No generes otra propuesta hasta verificar el movimiento.</p>
        </article>)}
        <h3 className="font-semibold">{data.pendientes.length} movimientos por revisar</h3>
        {data.truncado && <p>Se revisaron los 2,000 más recientes. Selecciona menos quincenas para ver los anteriores.</p>}
        {data.pendientes.slice(0,limit).map(({tx,motivos,similares})=><article key={tx.id} className="p-3 rounded-lg border space-y-2">
          <p className="text-amber-700 dark:text-amber-300 font-semibold">{motivos.join(' · ')}</p>
          <p>{texto(tx)}</p>
          <div className="flex flex-wrap gap-2"><button className={btn} onClick={()=>editar(tx)}>Corregir</button>
            <button className={btn} onClick={()=>detalle(tx)}>Ver movimiento</button></div>
          {similares.map(otro=><div key={otro.id} className="border-t pt-2 space-y-2">
            <p>Coincide con {texto(otro)}</p>
            <div className="flex flex-wrap gap-2"><button className={btn} onClick={()=>detalle(otro)}>Ver #{otro.id}</button>
              <button disabled={busy} className={btn} onClick={()=>void enviar('/api/transacciones/revision',{uno:tx.id,otro:otro.id})}>Son compras distintas</button></div>
          </div>)}
        </article>)}
        {data.pendientes.length>limit && <button className={btn} onClick={()=>setLimit(limit+8)}>Ver más</button>}
      </>}
    </div>}
  </section>
}
