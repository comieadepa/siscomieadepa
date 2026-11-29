import { NextResponse } from 'next/server'
import { getSystemControlState } from '@/lib/system-session-control'

export const dynamic = 'force-dynamic'

/**
 * Endpoint público de verificação leve da versão do sistema.
 * Não expõe dados sensíveis, apenas versão e timestamps para sincronização
 * de clientes desconectados / reconectados.
 */
export async function GET() {
  try {
    const state = await getSystemControlState()
    return NextResponse.json({
      version: state.version,
      forceReloadAt: state.forceReloadAt,
      terminateSessionsAt: state.terminateSessionsAt,
      preserveUserId: state.preserveUserId,
    })
  } catch (err: any) {
    return NextResponse.json(
      { version: 1, forceReloadAt: null, terminateSessionsAt: null },
      { status: 200 }
    )
  }
}
