'use client'
import { useCallback, useEffect, useRef, useState } from 'react'

export interface PanelPos { x: number; y: number }

interface Options {
  /** Ancho del panel, para no dejarlo salir por la derecha. */
  width: number
  /** Posicion inicial, calculada contra el viewport actual. */
  initial: (vw: number, vh: number) => PanelPos
}

// Deja visible al menos la barra de titulo: si el panel se pudiera arrastrar
// fuera de la ventana, quedaria irrecuperable (no hay forma de volver a
// agarrarlo sin borrar localStorage).
const MARGIN = 8
const MIN_VISIBLE = 44

function clamp(pos: PanelPos, width: number): PanelPos {
  const vw = window.innerWidth
  const vh = window.innerHeight
  return {
    x: Math.min(Math.max(pos.x, MARGIN - width + MIN_VISIBLE), vw - MIN_VISIBLE),
    y: Math.min(Math.max(pos.y, MARGIN), vh - MIN_VISIBLE),
  }
}

function readStored(storageKey: string): PanelPos | null {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && 'x' in parsed && 'y' in parsed) {
      const { x, y } = parsed as PanelPos
      if (Number.isFinite(x) && Number.isFinite(y)) return { x, y }
    }
  } catch { /* localStorage deshabilitado o con basura de otra version -- se usa el default */ }
  return null
}

// Panel flotante arrastrable por un asa, con la posicion recordada entre
// sesiones.
//
// La posicion se resuelve en el inicializador perezoso del useState, no en un
// efecto: en servidor queda null (no hay window) y en cliente se mide al
// primer render. No hay riesgo de hidratacion porque el consumidor solo pinta
// el panel cuando esta abierto, y abierto nunca es el estado inicial.
export function useDraggablePanel(storageKey: string, { width, initial }: Options) {
  const [pos, setPos] = useState<PanelPos | null>(() => {
    if (typeof window === 'undefined') return null
    return clamp(readStored(storageKey) ?? initial(window.innerWidth, window.innerHeight), width)
  })
  const [dragging, setDragging] = useState(false)
  // El arrastre lee y escribe la posicion en cada pointermove; mantenerla
  // tambien en un ref evita recrear el handler en cada frame.
  const posRef = useRef<PanelPos | null>(pos)
  const offsetRef = useRef<PanelPos>({ x: 0, y: 0 })

  const commit = useCallback((next: PanelPos) => {
    posRef.current = next
    setPos(next)
  }, [])

  // Al achicar la ventana, un panel que quedo a la derecha puede terminar
  // fuera de cuadro. No se persiste: es un reacomodo temporal, la posicion
  // que el usuario eligio se respeta si la ventana vuelve a crecer.
  useEffect(() => {
    function onResize() {
      if (posRef.current) setPos(clamp(posRef.current, width))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [width])

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    // Solo boton principal, y nunca desde un control dentro del asa (la X).
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('button, a, input')) return
    const current = posRef.current
    if (!current) return
    e.preventDefault()
    offsetRef.current = { x: e.clientX - current.x, y: e.clientY - current.y }
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
  }, [])

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!dragging) return
    commit(clamp({ x: e.clientX - offsetRef.current.x, y: e.clientY - offsetRef.current.y }, width))
  }, [dragging, commit, width])

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!dragging) return
    e.currentTarget.releasePointerCapture(e.pointerId)
    setDragging(false)
    // Se guarda al soltar, no en cada frame: escribir en localStorage 60
    // veces por segundo es sincrono y se siente en el arrastre.
    if (posRef.current) {
      try { window.localStorage.setItem(storageKey, JSON.stringify(posRef.current)) } catch { /* sin persistencia, la posicion dura la sesion */ }
    }
  }, [dragging, storageKey])

  return {
    pos,
    dragging,
    handleProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  }
}
