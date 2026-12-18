// Colores del % usado de una partida (o de un total de partidas). Compartidos
// entre Presupuesto (Tarjetas y Tabla) y el Inicio, para que la misma barra
// tenga el mismo color en las dos pantallas.
//
// El rojo entra SOLO por encima de 100 %: es la unica situacion que pide una
// accion. Antes entraba desde 90 %, asi que una linea cubierta exacta (una
// deuda fija pagada al peso: 100 %, restante $0.00) se veia igual de roja que
// una excedida. Reportado el 2026-12-18 sobre la tabla de la Q41, donde seis
// lineas al 100 % salian en rojo: "rojo genera alarma, no es alarma, solo es
// bueno saber q ya se cerro".
//
// Cubierta se decide con el porcentaje QUE SE LEE, no con el crudo: la pantalla
// imprime pct.toFixed(0), que muestra "100%" desde 99.5. Sin ese mismo corte,
// dos lineas que dicen "100%" saldrian de distinto color sin nada visible que
// lo explique.
export function esCubierta(pct: number) {
  return pct >= 99.5 && pct <= 100
}

export function pctColor(pct: number) {
  if (pct > 100) return 'bg-rose-500'
  if (esCubierta(pct)) return 'bg-blue-500'
  return pct > 70 ? 'bg-amber-500' : 'bg-emerald-500'
}

export function pctTextColor(pct: number) {
  if (pct > 100) return 'text-rose-600 dark:text-rose-400'
  if (esCubierta(pct)) return 'text-blue-600 dark:text-blue-400'
  return pct > 70 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
}

// El color no depende del signo, depende de si pasarse es bueno o malo PARA
// ESE TIPO de linea. En un gasto, rebasar el presupuesto pide accion y el rojo
// esta bien puesto. En un ingreso o en un ahorro es justo lo contrario: que el
// real supere al plan es la meta cumplida, y pintarlo de rojo hace que una
// buena noticia parezca un problema (reportado el 2026-12-18 sobre la linea
// Salario de la Q41: "Excedido $24,370" en rojo por haber recibido de mas).
//
// Mismo criterio que ya usa el KPI de Ingresos en components/resumen/
// ResumenKpis.tsx (cumplido = verde), aplicado ahora a cada linea.
export function excederEsBueno(tipo: string) {
  return tipo === 'Ingreso' || tipo === 'Ahorro'
}

// Para Gasto delegan en las funciones de arriba: mismo comportamiento exacto.
// Para Ingreso/Ahorro, verde al llegar a la meta y ambar mientras falta. El
// ambar ya significa "pendiente" en el resto de la app (las insignias
// "pendiente de pago" y "pend."), asi que no estrena vocabulario.
export function pctColorTipo(pct: number, tipo: string) {
  if (!excederEsBueno(tipo)) return pctColor(pct)
  return pct >= 100 ? 'bg-emerald-500' : 'bg-amber-500'
}

export function pctTextColorTipo(pct: number, tipo: string) {
  if (!excederEsBueno(tipo)) return pctTextColor(pct)
  return pct >= 100 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
}

/**
 * Etiqueta y color de la celda "Restante / Excedido" de una linea, segun su
 * tipo. `diferencia` = presupuesto vigente - real (positivo: falta; negativo:
 * se paso).
 */
export function saldoLinea(diferencia: number, tipo: string) {
  const sePaso = diferencia < 0
  if (!excederEsBueno(tipo)) {
    // Cubierta exacta: ni sobro ni se paso. Medio centavo de tolerancia, el
    // mismo corte con el que `excedido` se redondea con toFixed(2) antes de
    // llegar aqui. "Restante $0.00" en verde describia mal lo que paso: la
    // linea se cerro, no es que quede saldo.
    if (Math.abs(diferencia) < 0.005) {
      return { etiqueta: 'Cubierta', clase: 'text-blue-600 dark:text-blue-400', signo: '' }
    }
    return {
      etiqueta: sePaso ? 'Excedido' : 'Restante',
      clase: sePaso ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400',
      signo: sePaso ? '+' : '',
    }
  }
  return {
    etiqueta: sePaso ? 'De más' : tipo === 'Ahorro' ? 'Por guardar' : 'Por recibir',
    clase: sePaso ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400',
    signo: sePaso ? '+' : '',
  }
}
