/**
 * Capas flotantes NO modales (hoy: la calculadora).
 *
 * Un Dialog de Radix en modo modal hace dos cosas que dejan inservible a una
 * capa auxiliar que flote por encima de el:
 *
 *  1. pone `pointer-events: none` en el `body`, asi que todo lo que este fuera
 *     del dialogo deja de recibir clics; y
 *  2. se cierra en cuanto detecta una interaccion fuera de su contenido.
 *
 * El caso de uso de la calculadora es justamente ese: calcular un monto
 * mientras el formulario esta abierto. Para que funcione, la capa se marca con
 * `NON_MODAL_LAYER` + la clase `pointer-events-auto`, y cada Dialog.Content
 * recibe `nonModalLayerGuards`.
 */
export const NON_MODAL_LAYER = 'data-milo-capa'

export function isInNonModalLayer(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`[${NON_MODAL_LAYER}]`) !== null
}

/** El evento de Radix trae el evento real del DOM en `detail.originalEvent`;
 *  `event.target` apunta al contenido del dialogo, no a lo que se toco. */
type OutsideEvent = { detail: { originalEvent: Event }; preventDefault: () => void }

/** Props para un `Dialog.Content`: un clic o un foco dentro de una capa no
 *  modal no cierra el dialogo. `onInteractOutside` cubre los dos casos
 *  (pointerdown y focus) en DismissableLayer. */
export const nonModalLayerGuards = {
  onInteractOutside: (e: OutsideEvent) => {
    if (isInNonModalLayer(e.detail.originalEvent.target)) e.preventDefault()
  },
}
