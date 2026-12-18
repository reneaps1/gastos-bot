// Colores del % usado de una partida (o de un total de partidas). Compartidos
// entre Presupuesto (Tarjetas y Tabla) y el Inicio, para que la misma barra
// tenga el mismo color en las dos pantallas.
export function pctColor(pct: number) {
  return pct > 90 ? 'bg-rose-500' : pct > 70 ? 'bg-amber-500' : 'bg-emerald-500'
}

export function pctTextColor(pct: number) {
  return pct > 90 ? 'text-rose-600 dark:text-rose-400' : pct > 70 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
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
