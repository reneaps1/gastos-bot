import { tabla, tablaPDF } from './banco'

export async function leer(file: File) {
  if (file.size > 4 * 1024 * 1024) throw Error('Máximo 4 MB por archivo.')
  const bytes = await file.arrayBuffer()
  if (/\.xlsx$/i.test(file.name)) {
    const Excel = await import('exceljs')
    const libro = new Excel.default.Workbook()
    await libro.xlsx.load(bytes)
    if (libro.worksheets.length !== 1) throw Error('Exporta solo una hoja de movimientos.')
    const rows: string[][] = []
    libro.worksheets[0].eachRow((row) => {
      const cells: string[] = []
      row.eachCell((cell, n) => {
        if (n > 100 || rows.length > 150 || cell.formula)
          throw Error('Exporta una tabla de valores sin fórmulas.')
        cells[n - 1] = cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : cell.text
      })
      rows.push(cells)
    })
    return tabla(rows.map((r) => Array.from(r, (c) => c ?? '')))
  }
  if (/\.pdf$/i.test(file.name)) {
    const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')
    pdf.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString()
    const doc = await pdf.getDocument({ data: bytes, isEvalSupported: false }).promise
    try {
      if (doc.numPages > 20) throw Error('Máximo 20 páginas.')
      const lines: string[] = []
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i)
        const content = await page.getTextContent()
        const groups = new Map<number, { x: number; s: string }[]>()
        for (const item of content.items) {
          if (!('str' in item) || !item.str.trim()) continue
          const y = Math.round(item.transform[5])
          const key = [...groups.keys()].find((k) => Math.abs(k - y) <= 2) ?? y
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key)!.push({ x: item.transform[4], s: item.str.trim() })
        }
        for (const g of groups.values())
          lines.push(
            g
              .sort((a, b) => a.x - b.x)
              .map((t) => t.s)
              .join(' '),
          )
      }
      return tablaPDF(lines)
    } finally {
      await doc.destroy()
    }
  }
  if (!/\.csv$/i.test(file.name)) throw Error('Elige CSV, XLSX o PDF.')
  const { default: Papa } = await import('papaparse')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  const result = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy', preview: 152 })
  if (result.errors.length || result.meta.truncated) throw Error('Revisa las columnas y el tamaño del CSV.')
  return tabla(result.data)
}
