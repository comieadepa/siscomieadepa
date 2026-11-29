import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-guard'
import {
  getSystemControlState,
  setForceReloadCommand,
  setTerminateSessionsCommand,
} from '@/lib/system-session-control'
import { logDB } from '@/lib/audit'

export const dynamic = 'force-dynamic'

/**
 * GET: Consulta status atual do controle de sessões e versão do sistema
 */
export async function GET(request: NextRequest) {
  try {
    const guard = await requireAdmin(request, { requiredRole: 'admin' })
    if (!guard.ok) return guard.response

    const state = await getSystemControlState()

    return NextResponse.json({
      success: true,
      state,
      currentUser: {
        id: guard.ctx.user.id,
        email: guard.ctx.user.email,
        role: guard.ctx.adminUser?.role,
      },
    })
  } catch (err: any) {
    console.error('Erro ao consultar controle de sessões:', err)
    return NextResponse.json(
      { error: err.message || 'Erro interno no servidor' },
      { status: 500 }
    )
  }
}

/**
 * POST: Executa ações restritas de controle de sessões (Forçar Atualização ou Encerrar Sessões)
 */
export async function POST(request: NextRequest) {
  try {
    const guard = await requireAdmin(request, { requiredRole: 'admin' })
    if (!guard.ok) return guard.response

    const body = await request.json().catch(() => ({}))
    const { action, confirmation, reason } = body

    if (!confirmation || confirmation !== 'CONFIRMAR') {
      return NextResponse.json(
        { error: 'Confirmação obrigatória inválida. Digite CONFIRMAR para prosseguir.' },
        { status: 400 }
      )
    }

    const adminUser = guard.ctx.adminUser
    const authUser = guard.ctx.user

    if (action === 'force_reload') {
      const newState = await setForceReloadCommand({
        reason: reason || 'Atualização geral solicitada pelo administrador',
        adminEmail: adminUser.email || authUser.email || 'admin',
        adminId: authUser.id,
      })

      // Auditoria com segurança total
      await logDB({
        userId: authUser.id,
        userEmail: adminUser.email || authUser.email,
        acao: 'forcar_atualizacao_geral',
        modulo: 'admin',
        entidade: 'system_session_control',
        descricao: `Comando global de Forçar Atualização Geral executado. Nova versão: ${newState.version}`,
        status: 'sucesso',
        detalhes: {
          versao_nova: newState.version,
          motivo: reason || null,
          data_comando: newState.forceReloadAt,
        },
        request,
      })

      return NextResponse.json({
        success: true,
        message: 'Comando de atualização geral emitido com sucesso.',
        state: newState,
      })
    }

    if (action === 'terminate_sessions') {
      const newState = await setTerminateSessionsCommand({
        adminEmail: adminUser.email || authUser.email || 'admin',
        adminId: authUser.id,
      })

      // Auditoria
      await logDB({
        userId: authUser.id,
        userEmail: adminUser.email || authUser.email,
        acao: 'encerrar_todas_sessoes',
        modulo: 'admin',
        entidade: 'system_session_control',
        descricao: `Comando global de Encerramento de Todas as Sessões executado. Preservado admin: ${adminUser.email}`,
        status: 'sucesso',
        detalhes: {
          versao_nova: newState.version,
          admin_preservado_id: authUser.id,
          admin_preservado_email: adminUser.email,
          data_comando: newState.terminateSessionsAt,
        },
        request,
      })

      return NextResponse.json({
        success: true,
        message: 'Comando de encerramento de todas as sessões emitido com sucesso.',
        state: newState,
      })
    }

    return NextResponse.json(
      { error: 'Ação não reconhecida. Use "force_reload" ou "terminate_sessions".' },
      { status: 400 }
    )
  } catch (err: any) {
    console.error('Erro na ação de controle de sessões:', err)
    return NextResponse.json(
      { error: err.message || 'Erro interno no processamento' },
      { status: 500 }
    )
  }
}
