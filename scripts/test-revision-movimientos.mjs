import assert from 'node:assert/strict'
import { revisar } from '../dashboard/src/lib/revision-movimientos.ts'

const a = {id:1,tipo:'Gasto',monto:'120.00',cuentaId:3,creditoId:null,presupuestoId:1,
  fecha:new Date('2026-12-31'),descripcion:'Café · Centro'}
const b = {...a,id:2,fecha:new Date('2027-01-01'),descripcion:'Cafe centro',monto:120}
const result = (patch={},omit=new Set())=>revisar([{...b,...patch},a],omit)
assert.deepEqual(result()[0].similares,[a])
assert.deepEqual(result({},new Set(['1:2'])),[])
for (const patch of [{monto:120.01},{cuentaId:4},{tipo:'Ingreso'},{creditoId:2,cuentaId:null},
  {fecha:new Date('2027-01-02')},{descripcion:'Renta'}]) assert.deepEqual(result(patch),[])
assert.deepEqual(result({cuentaId:null,presupuestoId:null})[0].motivos,['Sin línea','Sin cuenta','Posible duplicado'])
console.log('Bandeja: coincidencias, exclusiones, corte de año y cuentas OK')
