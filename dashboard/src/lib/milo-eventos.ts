'use client'
import { useEffect, useRef } from 'react'

// Cuando una accion de Milo se CONFIRMA en el chat (components/MiloChat), los
// datos que tiene la pagina abierta ya no son los de la base. El chat avisa
// con este evento y las vistas que cargan datos por su cuenta (hooks con
// fetch, no componentes de servidor) recargan, para que el cambio se vea sin
// recargar la pagina a mano.
export const MILO_DATOS_CAMBIARON = 'milo:datos-cambiaron'

type Cambio = { origen?: 'barra'; tareas: Promise<unknown>[] }

export function avisarDatosCambiaron(origen?: 'barra') {
  const detail: Cambio = { origen, tareas: [] }
  window.dispatchEvent(new CustomEvent(MILO_DATOS_CAMBIARON, { detail }))
  return Promise.allSettled(detail.tareas).then(resultados => resultados.every(r => r.status === 'fulfilled'))
}

export function useAlCambiarDatosMilo(recargar: () => unknown) {
  const ref = useRef(recargar)
  useEffect(() => { ref.current = recargar }, [recargar])
  useEffect(() => {
    const oyente = (e: Event) => {
      const tarea = Promise.resolve().then(() => ref.current())
      if (e instanceof CustomEvent && e.detail?.tareas) e.detail.tareas.push(tarea)
      else void tarea.catch(console.error)
    }
    window.addEventListener(MILO_DATOS_CAMBIARON, oyente)
    return () => window.removeEventListener(MILO_DATOS_CAMBIARON, oyente)
  }, [])
}
