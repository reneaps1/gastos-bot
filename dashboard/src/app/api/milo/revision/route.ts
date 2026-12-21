import { NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { llamarBot } from '@/lib/milo-bot'

const audit = 'milo_revision'
const enabled = () => process.env.MILO_MCP_REVIEW_ENABLED === 'true' && process.env.MILO_MCP_READ_ONLY !== 'true'
const error = (message:string,status:number) => NextResponse.json({error:message},{status})

async function titular() {
  const session = await getSession()
  const nombre = process.env.MILO_MCP_OWNER_NAME?.trim()
  if (!session || session.servicio || !nombre || session.username !== process.env.MILO_REVIEW_USERNAME ||
      !enabled() || !process.env.MILO_REVIEW_PIN_HASH) return null
  return prisma.user.findFirst({where:{nombre:{equals:nombre,mode:'insensitive'},activo:true},select:{id:true}})
}

export async function GET() {
  const user = await titular()
  if (!user) return NextResponse.json({habilitado:false, propuestas:[]})
  const propuestas = await prisma.miloAccion.findMany({
    where:{userId:user.id,chatId:{startsWith:'rev:'},OR:[
      {estado:'pendiente',expiraEn:{gt:new Date()}},
      {estado:{in:['ejecutando','fallida']}},
    ]},
    select:{id:true,resumen:true,estado:true,expiraEn:true},orderBy:{id:'desc'},take:50,
  })
  return NextResponse.json({habilitado:true,propuestas},{headers:{'Cache-Control':'no-store'}})
}

export async function POST(request:Request) {
  const user = await titular()
  if (!user) return error('Revisión no disponible.',403)
  const body = await request.json().catch(()=>null)
  const {id,decision,pin} = body || {}
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647 ||
      !['confirmar','cancelar'].includes(decision) || typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) {
    return error('Verifica el folio, la operación y el PIN.',400)
  }
  const row = await prisma.miloAccion.findFirst({
    where:{id,userId:user.id,chatId:{startsWith:'rev:'},estado:'pendiente',expiraEn:{gt:new Date()}},
    select:{id:true},
  })
  if (!row) return error('Propuesta vencida o no disponible.',409)

  // Serializar por titular incluso cuando hay varias instancias del dashboard.
  const approved = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(48623, ${user.id}::int)`
    const attempts = await tx.auditLog.findMany({
      where:{tabla:audit,userId:user.id,fecha:{gte:new Date(Date.now()-10*60_000)}},
      orderBy:{id:'desc'},select:{operacion:true},take:3,
    })
    if (attempts.length===3 && attempts.every(a=>a.operacion==='FALLO')) return 'bloqueado'
    const valid = await bcrypt.compare(pin,process.env.MILO_REVIEW_PIN_HASH!)
    await tx.auditLog.create({data:{tabla:audit,registroId:id,userId:user.id,source:'dashboard',
      operacion:valid ? decision.toUpperCase() : 'FALLO'}})
    return valid ? 'ok' : 'denegado'
  })
  if (approved==='bloqueado') return error('Demasiados intentos. Espera diez minutos.',429)
  if (approved!=='ok') return error('PIN incorrecto.',403)
  try {
    const result = await llamarBot<{ok:boolean, texto:string}>('/agente/web/revision',{id,decision,userId:user.id})
    return NextResponse.json(result)
  } catch {
    return error('No se recibió confirmación. Actualiza y revisa los movimientos antes de repetir.',502)
  }
}
