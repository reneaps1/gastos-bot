import { NextResponse } from 'next/server'
import { calcularVistaSaldos } from '@/lib/saldos'

// GET /api/saldos: cuanto hay en cada cuenta (corte + ingresos - gastos), lo
// que se debe en tarjetas y lo que falta por pagar de la quincena activa.
export async function GET() {
  try {
    return NextResponse.json(await calcularVistaSaldos())
  } catch (error) {
    console.error('Error calculando saldos:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
