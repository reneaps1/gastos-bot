'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useAsignaciones } from '@/app/presupuesto/Asignaciones'
import { leer, type Carga, type Movimiento } from '@/app/presupuesto/cargaAhora'
import { getDefaultQuincenaId, type SelectableQuincena } from '@/lib/quincena-selection'
import { avisarDatosCambiaron, MILO_DATOS_CAMBIARON } from '@/lib/milo-eventos'

type Fuente = {
  datos: Carga | null
  recargar: (silencioso: boolean) => Promise<boolean>
  fallo: boolean
  todas: boolean
}
const Registro = createContext<(fuente: Fuente | null) => void>(() => {})
const Controles = createContext<{ barra: React.ReactNode; panel: React.ReactNode }>({ barra: null, panel: null })

export function BarraMilo() {
  return useContext(Controles).barra
}

export function usePresupuestoActivo(datos: Fuente['datos'], recargar: Fuente['recargar'], fallo: boolean, todas: boolean) {
  const registrar = useContext(Registro)
  useEffect(() => {
    registrar({ datos, recargar, fallo, todas })
    return () => registrar(null)
  }, [registrar, datos, recargar, fallo, todas])
  const controles = useContext(Controles)
  return { panel: todas ? null : controles.panel }
}

// Fuera de Ahora solo hacen falta los movimientos pendientes del periodo vigente.
async function pendientesDeHoy(signal: AbortSignal): Promise<Carga | null> {
  const id = getDefaultQuincenaId(await leer<SelectableQuincena[]>('/api/quincenas', signal))
  if (!id) return null
  const pendientes: Movimiento[] = []
  for (let page = 1; ; page++) {
    const r = await leer<{data: Movimiento[]; pagination: { pages: number }}>(
      `/api/transacciones?quincenaId=${id}&asignado=no&limit=500&page=${page}`, signal)
    pendientes.push(...r.data)
    if (page >= (r.pagination?.pages ?? 1) || !r.data.length) break
  }
  const lineas = pendientes.length ? await leer<Carga['lineas']>('/api/presupuestos?quincenaId=' + id, signal) : []
  return { clave: id, pendientes, lineas, snap: null, totales: { gasto: 0, ingreso: 0, limite: 0 } }
}

export function Sincronizacion({ children }: { children: React.ReactNode }) {
  const ruta = usePathname()
  const [fuente, registrar] = useState<Fuente | null>(null)
  const publica = ruta === '/login' || ruta === '/privacy'
  return <Registro.Provider value={registrar}>
    {publica ? children : <Sesion fuente={fuente} ruta={ruta}>{children}</Sesion>}
  </Registro.Provider>
}

function Sesion({ fuente, ruta, children }: { fuente: Fuente | null; ruta: string; children: React.ReactNode }) {
  const [datos, setDatos] = useState<Carga | null>(null)
  const [errorVista, setErrorVista] = useState(false)
  const [fallo, setFallo] = useState(false)
  const solicitud = useRef<AbortController | null>(null)
  const propia = !!fuente && !fuente.todas
  const cargar = useCallback(async () => {
    solicitud.current?.abort()
    const control = solicitud.current = new AbortController()
    try {
      const resultado = await pendientesDeHoy(control.signal)
      if (control.signal.aborted) return false
      setDatos(resultado)
      setFallo(false)
      return true
    } catch {
      if (!control.signal.aborted) setFallo(true)
      return false
    }
  }, [])
  useEffect(() => {
    if (propia) return
    const timer = setTimeout(() => void cargar(), 0)
    return () => { clearTimeout(timer); solicitud.current?.abort() }
  }, [propia, ruta, cargar])

  const refrescar = fuente?.recargar
  const actualizar = useCallback(async () => {
    const resultados = await Promise.all([refrescar?.(true), !propia ? cargar() : true])
    return !resultados.includes(false)
  }, [refrescar, propia, cargar])
  useEffect(() => {
    const cambio = (e: Event) => { if (!(e instanceof CustomEvent && e.detail?.origen === 'barra')) void actualizar() }
    window.addEventListener(MILO_DATOS_CAMBIARON, cambio)
    return () => window.removeEventListener(MILO_DATOS_CAMBIARON, cambio)
  }, [actualizar])
  const recargar = useCallback(async () => {
    const [vistaOk, pendientesOk] = await Promise.all([avisarDatosCambiaron('barra'), actualizar()])
    setErrorVista(!vistaOk)
    return vistaOk && pendientesOk
  }, [actualizar])
  const controles = useAsignaciones(propia ? fuente.datos : datos, recargar,
    errorVista || !!fuente?.fallo || (!propia && fallo), propia)
  return <Controles.Provider value={controles}>
    {children}
    {controles.ventana}
  </Controles.Provider>
}
