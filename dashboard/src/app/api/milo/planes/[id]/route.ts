import { NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { CHAT_ID_WEB, MiloBotError, llamarBot } from '@/lib/milo-bot'

// Un PLAN de Milo (varios cambios para una misma meta) desde el chat del
// dashboard: confirmar todo, cancelar, revisar uno por uno, o continuar (que el
// agente verifique un plan ya aplicado y proponga la etapa siguiente). Como en
// milo/acciones/[id], aqui solo se valida la forma y se reenvia: la validacion
// de verdad (mismo chat, vigente, un toque una ejecucion) vive en el bot, en
// src/miloPlanes.js.
const ACCIONES = ['confirmar', 'cancelar', 'revisar', 'continuar']

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession()
  if (!session || session.servicio) {
    return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  }

  const { id } = await params
  if (!/^\d{1,10}$/.test(id)) return NextResponse.json({ error: 'Id invalido' }, { status: 400 })

  const body = await request.json().catch(() => null)
  const accion = body?.accion
  const chatId = typeof body?.chatId === 'string' ? body.chatId : ''
  const usuario = typeof body?.usuario === 'string' ? body.usuario.slice(0, 50) : null
  if (!ACCIONES.includes(accion)) {
    return NextResponse.json({ error: 'accion invalida' }, { status: 400 })
  }
  if (!CHAT_ID_WEB.test(chatId)) return NextResponse.json({ error: 'chatId invalido' }, { status: 400 })

  try {
    const r = await llamarBot(`/agente/web/planes/${id}`, { accion, chatId, usuario })
    return NextResponse.json(r)
  } catch (error) {
    const e = error instanceof MiloBotError ? error : new MiloBotError('Milo tuvo un problema.')
    return NextResponse.json({ error: e.message }, { status: e.status })
  }
}
