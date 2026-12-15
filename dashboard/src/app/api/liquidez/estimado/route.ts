import { NextResponse } from 'next/server'
import { calcularLiquidezEstimada } from '@/lib/liquidez-estimada'

// GET /api/liquidez/estimado?hasta=YYYY-MM-DD&excluirId=<snapshot>
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const hastaTexto = searchParams.get('hasta')
    const excluirTexto = searchParams.get('excluirId')

    let hasta: Date | null = null
    if (hastaTexto) {
      hasta = new Date(hastaTexto)
      if (Number.isNaN(hasta.getTime())) {
        return NextResponse.json({ error: 'hasta no es una fecha valida' }, { status: 400 })
      }
    }
    const excluirId = excluirTexto ? Number(excluirTexto) : null
    if (excluirId !== null && (!Number.isInteger(excluirId) || excluirId <= 0)) {
      return NextResponse.json({ error: 'excluirId invalido' }, { status: 400 })
    }

    return NextResponse.json(await calcularLiquidezEstimada({ hasta, excluirId }))
  } catch (error) {
    console.error('Error calculando liquidez estimada:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
