import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/require-auth';
import {
  getSystemControlState,
  setForceReloadCommand,
  setTerminateSessionsCommand,
} from '@/lib/system-session-control';
import { logDB } from '@/lib/audit';

export const dynamic = 'force-dynamic';

const ALLOWED_ROLES = ['super', 'administrador'] as const;

/**
 * GET: Consulta status atual do controle de sessões e versão do sistema
 * Usa a autenticação oficial do sistema principal (requireRole)
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireRole(request, ALLOWED_ROLES);
    if (!auth.ok) return auth.response;

    const state = await getSystemControlState();

    return NextResponse.json({
      success: true,
      state,
      currentUser: {
        id: auth.ctx.userId,
        email: auth.ctx.user.email,
        role: auth.ctx.role,
      },
    });
  } catch (err: any) {
    console.error('Erro ao consultar controle de sessões:', err);
    return NextResponse.json(
      { error: err.message || 'Erro interno no servidor' },
      { status: 500 }
    );
  }
}

/**
 * POST: Executa ações de controle de sessões (Forçar Atualização ou Encerrar Sessões)
 * Protegido com o mecanismo oficial de autenticação (requireRole)
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(request, ALLOWED_ROLES);
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => ({}));
    const { action, confirmation, reason } = body;

    if (!confirmation || confirmation !== 'CONFIRMAR') {
      return NextResponse.json(
        { error: 'Confirmação obrigatória inválida. Digite CONFIRMAR para prosseguir.' },
        { status: 400 }
      );
    }

    const authUser = auth.ctx.user;
    const userEmail = authUser.email || 'administrador';

    if (action === 'force_reload') {
      const newState = await setForceReloadCommand({
        reason: reason || 'Atualização geral solicitada pelo administrador',
        adminEmail: userEmail,
        adminId: authUser.id,
      });

      // Auditoria com segurança total
      await logDB({
        userId: authUser.id,
        userEmail,
        acao: 'forcar_atualizacao_geral',
        modulo: 'configuracoes',
        entidade: 'system_session_control',
        descricao: `Comando global de Forçar Atualização Geral executado. Nova versão: ${newState.version}`,
        status: 'sucesso',
        detalhes: {
          versao_nova: newState.version,
          motivo: reason || null,
          data_comando: newState.forceReloadAt,
        },
        request,
      });

      return NextResponse.json({
        success: true,
        message: 'Comando de atualização geral emitido com sucesso.',
        state: newState,
      });
    }

    if (action === 'terminate_sessions') {
      const newState = await setTerminateSessionsCommand({
        adminEmail: userEmail,
        adminId: authUser.id,
      });

      // Auditoria
      await logDB({
        userId: authUser.id,
        userEmail,
        acao: 'encerrar_todas_sessoes',
        modulo: 'configuracoes',
        entidade: 'system_session_control',
        descricao: `Comando global de Encerramento de Todas as Sessões executado. Preservado admin: ${userEmail}`,
        status: 'sucesso',
        detalhes: {
          versao_nova: newState.version,
          admin_preservado_id: authUser.id,
          admin_preservado_email: userEmail,
          data_comando: newState.terminateSessionsAt,
        },
        request,
      });

      return NextResponse.json({
        success: true,
        message: 'Comando de encerramento de todas as sessões emitido com sucesso.',
        state: newState,
      });
    }

    return NextResponse.json(
      { error: 'Ação não reconhecida. Use "force_reload" ou "terminate_sessions".' },
      { status: 400 }
    );
  } catch (err: any) {
    console.error('Erro na ação de controle de sessões:', err);
    return NextResponse.json(
      { error: err.message || 'Erro interno no processamento' },
      { status: 500 }
    );
  }
}
