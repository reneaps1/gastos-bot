type Movimiento = {
  id:number
  cuentaId:number|null
  creditoId:number|null
  presupuestoId:number|null
  descripcion:string
  fecha:Date
  monto:unknown
  tipo:string
}
function clave(t:Movimiento) {
  const comercio = t.descripcion.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'')
  return [t.tipo, Math.round(Number(t.monto)*100), comercio || t.descripcion].join('|')
}

// Una coincidencia solo es una pista. Nunca se borra ni se suma aquí.
export function revisar<T extends Movimiento>(rows:T[], distintas:Set<string>) {
  const grupos = new Map<string,T[]>()
  return [...rows].sort((a,b)=>a.fecha.getTime()-b.fecha.getTime() || a.id-b.id).map(tx=>{
    const key = clave(tx)
    const recientes = (grupos.get(key) || []).filter(t=>tx.fecha.getTime()-t.fecha.getTime()<=86400000)
    const similares = recientes.filter(t=>
      (t.cuentaId == null || tx.cuentaId == null || t.cuentaId===tx.cuentaId) &&
      (t.creditoId == null || tx.creditoId == null || t.creditoId===tx.creditoId) &&
      !(t.creditoId && tx.cuentaId || t.cuentaId && tx.creditoId) &&
      !distintas.has([t.id,tx.id].sort((a,b)=>a-b).join(':')))
    grupos.set(key,[...recientes,tx])
    const motivos:string[] = []
    if (!tx.presupuestoId) motivos.push('Sin línea')
    if (!tx.cuentaId && !tx.creditoId) motivos.push('Sin cuenta')
    if (similares.length) motivos.push('Posible duplicado')
    return {tx,motivos,similares}
  }).filter(item=>item.motivos.length).reverse()
}
