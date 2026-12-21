export type Fila = { fecha: string; descripcion: string; centavos: number }
export const normal = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
    .trim()
export const clave = (f: Fila) => JSON.stringify([f.fecha, normal(f.descripcion), f.centavos])
export function valida(f: Fila) {
  return (
    f &&
    typeof f.fecha === 'string' &&
    /^20\d\d-\d\d-\d\d$/.test(f.fecha) &&
    Number.isFinite(Date.parse(f.fecha)) &&
    new Date(f.fecha).toISOString().startsWith(f.fecha) &&
    typeof f.descripcion === 'string' &&
    !!normal(f.descripcion) &&
    f.descripcion.length <= 200 &&
    !f.descripcion.includes('\0') &&
    Number.isSafeInteger(f.centavos) &&
    f.centavos !== 0 &&
    Math.abs(f.centavos) < 1e12
  )
}
function dinero(s: string) {
  const v = s.replace(/\$/g, '').trim()
  if (!v) return 0
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(v)) return NaN
  return Math.round(Number(v.replace(/,/g, '')) * 100)
}
export function tabla(rows: string[][]) {
  const cab = rows.findIndex((r) => r.some((c) => /^fecha( de operacion)?$/.test(normal(c))))
  const h = (rows[cab] ?? []).map(normal)
  const col = (re: RegExp) => h.findIndex((s) => re.test(s))
  const fecha = col(/^fecha( de operacion)?$/),
    desc = col(/^(descripcion|detalle|concepto|movimiento)$/)
  const importe = col(/^(importe|monto)$/),
    cargo = col(/^(cargo|retiro|debito)s?$/),
    abono = col(/^(abono|deposito|credito)s?$/)
  const moneda = col(/^(moneda|divisa)$/)
  if (
    desc < 0 ||
    fecha < 0 ||
    (importe < 0 && (cargo < 0 || abono < 0)) ||
    (importe >= 0 && (cargo >= 0 || abono >= 0))
  )
    throw Error('Usa Fecha, Descripción e Importe con signo, o las columnas Cargo y Abono.')
  const filas: Fila[] = []
  rows.slice(cab + 1).forEach((r, i) => {
    if (!r.some((c) => c.trim())) return
    const get = (j: number) => r[j]?.trim() ?? ''
    const d = get(fecha).replace(/^(\d{1,2})[/-](\d{1,2})[/-](20\d\d)$/, (_, a, b, y) =>
      [y, b.padStart(2, '0'), a.padStart(2, '0')].join('-'),
    )
    const a = dinero(get(abono)),
      c = dinero(get(cargo))
    const f = { fecha: d, descripcion: get(desc), centavos: importe >= 0 ? dinero(get(importe)) : a - c }
    if (!valida(f) || a < 0 || c < 0 || (a && c) || (moneda >= 0 && get(moneda).toUpperCase() !== 'MXN'))
      throw Error(
        'Revisa la fila ' +
          (cab + i + 2) +
          '. Usa fecha válida, descripción y un solo importe en MXN con punto decimal.',
      )
    filas.push(f)
  })
  if (!filas.length || filas.length > 100) throw Error('Elige entre 1 y 100 movimientos por archivo.')
  return filas
}
export function tablaPDF(lineas: string[]) {
  const rows = [['fecha', 'descripcion', 'importe']]
  for (const l of lineas) {
    if (/\b(USD|EUR|d[oó]lares)\b/i.test(l)) throw Error('Solo se admite MXN.')
    if (!/^\d{1,4}[-/]/.test(l)) continue
    const m = l
      .replaceAll('−', '-')
      .match(/^(\d{1,4}[-/]\d{1,2}[-/]\d{2,4})\s+(.+?)\s+([+-]\s*\$?[\d,]+\.\d\d)$/)
    if (!m || /\d[.,]\d\d\b/.test(m[2])) throw Error('PDF ambiguo. Exporta a CSV con importe firmado.')
    rows.push([m[1], m[2], m[3].replace(/\s/g, '')])
  }
  if (rows.length === 1)
    throw Error('Sin filas legibles. Usa CSV o XLSX para documentos escaneados o sin signo.')
  return tabla(rows)
}
