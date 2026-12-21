'use client'
import { useState } from 'react'
import type { Fila } from '@/lib/banco'
type Item = { id: number; nombre: string }
type Vista = Fila & {
  tipo: string
  bloqueo: string
  coincidencia: string
  categoriaId: number
  presupuestoId: number
  seleccion: boolean
  opciones: { id: number; categoriaId: number; descripcion: string }[]
}
const mx = (n: number) => (n / 100).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
export function Banco({
  cuentas,
  users,
  categorias,
  actualizar,
}: {
  cuentas: Item[]
  users: Item[]
  categorias: (Item & { tipo: string })[]
  actualizar: () => void
}) {
  const [cuenta, setCuenta] = useState('')
  const [usuario, setUsuario] = useState('')
  const [archivo, setArchivo] = useState<File>()
  const [rows, setRows] = useState<Vista[]>([])
  const [busy, setBusy] = useState(false)
  const [mensaje, setMensaje] = useState('')
  const [paso, setPaso] = useState(false)
  const seleccion = rows.filter((r) => r.seleccion)
  function reset() {
    setRows([])
    setMensaje('')
    setPaso(false)
  }
  function editar(i: number, patch: Partial<Vista>) {
    setRows(rows.map((r, j) => (i === j ? { ...r, ...patch } : r)))
    setPaso(false)
  }
  async function enviar(confirmar: boolean) {
    if (!archivo || busy) return
    setBusy(true)
    setMensaje('')
    try {
      if (!confirmar) reset()
      const filas = confirmar
        ? seleccion.map(({ fecha, descripcion, centavos, categoriaId, presupuestoId, coincidencia }) => ({
            fecha,
            descripcion,
            centavos,
            categoriaId,
            presupuestoId,
            revisado: !!coincidencia,
          }))
        : await (await import('@/lib/leer-banco')).leer(archivo)
      const res = await fetch('/api/banco', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cuentaId: +cuenta, userId: +usuario, filas, confirmar }),
      })
      const data = await res.json()
      if (!res.ok) throw Error(data.error)
      if (confirmar) {
        reset()
        setMensaje('Lote #' + data.lote + ' guardado · ' + filas.length + ' movimientos.')
        actualizar()
      } else setRows(filas.map((f, i) => ({ ...f, ...data.preview[i], seleccion: false })))
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : 'Revisa el archivo y la conexión.')
      setPaso(false)
    } finally {
      setBusy(false)
    }
  }
  const control = 'max-w-full min-w-0 rounded-lg border bg-transparent p-2 text-sm'
  const boton = 'rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50'
  const total = (items: Vista[]) =>
    'Cargos ' +
    mx(items.reduce((n, r) => n - Math.min(0, r.centavos), 0)) +
    ' · Abonos ' +
    mx(items.reduce((n, r) => n + Math.max(0, r.centavos), 0))
  return (
    <details className="my-3 rounded-xl border p-4 text-sm">
      <summary className="cursor-pointer font-semibold">Importar estado de cuenta</summary>
      <p className="my-3">
        Solo MXN · CSV, XLSX o PDF de texto · 100 movimientos, 4 MB. Usa Fecha, Descripción e Importe
        (negativo para gastos) o Cargo y Abono. En PDF se requiere signo + o − en cada importe.
      </p>
      <p className="mb-3">
        El archivo se lee aquí. Al previsualizar se envían a Milo fecha, descripción e importe para comparar.
        Comprueba los totales y omite transferencias entre tus cuentas.
      </p>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Cuenta bancaria"
            className={control}
            value={cuenta}
            onChange={(e) => {
              reset()
              setCuenta(e.target.value)
            }}
          >
            <option value="">Cuenta del estado</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
          <select
            aria-label="Usuario del lote"
            className={control}
            value={usuario}
            onChange={(e) => {
              reset()
              setUsuario(e.target.value)
            }}
          >
            <option value="">Usuario</option>
            {users.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
          <input
            aria-label="Estado de cuenta"
            className={control}
            type="file"
            accept=".pdf,.csv,.xlsx"
            onChange={(e) => {
              reset()
              setArchivo(e.target.files?.[0])
            }}
          />
          <button className={boton} disabled={!cuenta || !usuario || !archivo} onClick={() => enviar(false)}>
            {busy ? 'Procesando…' : 'Vista previa'}
          </button>
        </div>
        {!!rows.length && (
          <>
            <strong>
              {rows.length} detectados · {total(rows)}
            </strong>
            <div className="max-h-96 overflow-auto divide-y">
              {rows.map((r, i) => (
                <div key={i} className="grid gap-2 py-3 md:grid-cols-[2fr_1fr_1fr]">
                  <label className="min-w-0 break-words">
                    <input
                      type="checkbox"
                      disabled={!!r.bloqueo}
                      checked={r.seleccion}
                      onChange={(e) => editar(i, { seleccion: e.target.checked })}
                    />{' '}
                    {r.fecha} · <b>{mx(r.centavos)}</b> {r.descripcion}
                    {(r.bloqueo || r.coincidencia) && (
                      <span className="block text-amber-700">
                        {r.bloqueo || 'Posible duplicado. Marca solo si es distinto de ' + r.coincidencia}
                      </span>
                    )}
                  </label>
                  {!r.bloqueo && (
                    <>
                      <select
                        className={control}
                        aria-label={'Categoría ' + (i + 1)}
                        value={r.categoriaId}
                        onChange={(e) => editar(i, { categoriaId: +e.target.value, presupuestoId: 0 })}
                      >
                        <option value={0}>Elige categoría</option>
                        {categorias
                          .filter((c) => c.tipo === r.tipo)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nombre}
                            </option>
                          ))}
                      </select>
                      <select
                        className={control}
                        aria-label={'Línea ' + (i + 1)}
                        value={r.presupuestoId}
                        onChange={(e) =>
                          editar(i, {
                            presupuestoId: +e.target.value,
                            categoriaId:
                              r.opciones.find((o) => o.id === +e.target.value)?.categoriaId ?? r.categoriaId,
                          })
                        }
                      >
                        <option value={0}>Sin línea</option>
                        {r.opciones.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.descripcion}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                </div>
              ))}
            </div>
            <span>
              {seleccion.length} seleccionados · {total(seleccion)}
            </span>
            {seleccion.some((r) => !r.categoriaId) && <span>Completa las categorías seleccionadas.</span>}
            {paso ? (
              <div>
                Se registrarán como pagados en {cuentas.find((c) => c.id === +cuenta)?.nombre}.{' '}
                <button className={boton} onClick={() => enviar(true)}>
                  Confirmar importación
                </button>{' '}
                <button onClick={() => setPaso(false)}>Volver</button>
              </div>
            ) : (
              <button
                className={boton}
                disabled={!seleccion.length || seleccion.some((r) => !r.categoriaId)}
                onClick={() => setPaso(true)}
              >
                Revisar selección
              </button>
            )}
          </>
        )}
      </fieldset>
      <p role="status">{mensaje}</p>
    </details>
  )
}
