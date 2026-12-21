import { NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { revisar } from '@/lib/revision-movimientos'

async function autorizada() {
  const session = await getSession()
  return session && !session.servicio
}

export async function GET(request:Request) {
  if (!await autorizada()) return NextResponse.json({}, {status:403})
  const ids = new URL(request.url).searchParams.getAll('q').map(Number)
  if (ids.some(id=>!Number.isSafeInteger(id) || id<=0 || id>2147483647)) return NextResponse.json({}, {status:400})
  const rows = await prisma.transaccion.findMany({
    where:{tipo:{in:['Gasto','Ingreso']},...(ids.length ? {quincenaId:{in:ids}} : {})},
    orderBy:[{fecha:'desc'},{id:'desc'}],take:2001,
    include:{ categoria:true, user:{select:{id:true,nombre:true}}, quincena:true,
      metodoPago:true, presupuesto:{select:{id:true,descripcion:true}},
      cuenta:{select:{id:true,nombre:true}}, credito:{select:{id:true,nombre:true}} },
  })
  const [pairs, inciertas] = await Promise.all([
    prisma.auditLog.findMany({where:{tabla:'compras_distintas',registroId:{in:rows.map(r=>r.id)}},select:{valorNuevo:true}}),
    prisma.miloAccion.findMany({where:{chatId:{startsWith:'mcp:'},estado:{in:['fallida','ejecutando']}},
      select:{id:true,estado:true,resumen:true},take:30,orderBy:{id:'desc'}}),
  ])
  const guardadas = await prisma.transaccion.findMany({where:{source:{in:inciertas.map(i=>'mcp:'+i.id)}},select:{source:true,id:true}})
  const pendientes = revisar(rows.slice(0,2000), new Set(pairs.map(p=>p.valorNuevo || '')))
  return NextResponse.json({pendientes, truncado:rows.length>2000,
    inciertas:inciertas.map(i=>({...i,folio:guardadas.find(t=>t.source==='mcp:'+i.id)?.id}))},
    {headers:{'Cache-Control':'no-store'}})
}

export async function POST(request:Request) {
  if (!await autorizada()) return NextResponse.json({}, {status:403})
  const body = await request.json().catch(()=>null)
  const ids = [body?.uno,body?.otro]
  if (ids.some(n=>!Number.isSafeInteger(n) || n<1 || n>2147483647) || ids[0]===ids[1]) return NextResponse.json({}, {status:400})
  ids.sort((a,b)=>a-b)
  const rows = await prisma.transaccion.findMany({where:{id:{in:ids}}})
  if (!revisar(rows,new Set()).some(r=>r.similares.length)) return NextResponse.json({}, {status:409})
  await prisma.auditLog.create({data:{tabla:'compras_distintas',registroId:ids[0],operacion:'INSERT',
    source:'dashboard',valorNuevo:ids.join(':')}})
  return NextResponse.json({ok:true})
}
