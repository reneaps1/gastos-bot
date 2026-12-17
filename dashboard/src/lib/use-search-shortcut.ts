'use client'
import { useEffect } from 'react'
import type { RefObject } from 'react'

// Intercepta Ctrl/Cmd+F para enfocar el campo de busqueda de la pagina en vez
// de abrir el buscador nativo del navegador. Si hay varios inputs de busqueda
// activos (ej. dos tablas en la misma vista), solo actua el que este visible;
// si ninguno esta visible no hace nada.
export function useSearchShortcut(inputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      // `code` cubre distribuciones donde Ctrl+F no produce `key === 'f'`.
      if (e.key.toLowerCase() !== 'f' && e.code !== 'KeyF') return
      // Una vista puede montar dos buscadores (Presupuesto: Tarjetas y Tabla),
      // y entonces hay dos listeners. El primero que enfoca marca el evento.
      if (e.defaultPrevented) return

      // Con un modal abierto el atajo no le toca a esta vista: Radix Dialog
      // atrapa el foco y lo regresa al dialogo, asi que enfocar el buscador
      // del fondo no surte efecto. Antes se hacia preventDefault igual, con lo
      // que Ctrl+F no hacia absolutamente nada; ahora se deja pasar para que
      // al menos abra el buscador del navegador.
      if (document.querySelector('[role="dialog"][data-state="open"]')) return

      const el = inputRef.current
      // getClientRects() mide lo mismo que offsetParent (que el campo ocupe
      // espacio) sin su falso negativo: offsetParent tambien es null cuando
      // hay un ancestro `position: fixed`, no solo con display:none.
      if (!el || !el.isConnected || el.getClientRects().length === 0) return

      e.preventDefault()
      el.focus()
      el.select()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [inputRef])
}
