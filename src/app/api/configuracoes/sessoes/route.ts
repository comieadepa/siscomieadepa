import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/require-auth';
import {
  getSystemControlState,
  getRegisteredSessions,
  setForceReloadCommand,
  setTerminateSessionsCommand,
  setIndividualReloadCommand,
  setIndividualTerminateCommand,
} from '@/lib/system-session-control';
import { logDB } from '@/lib/audit';

export const dynamic = 'force-dynamic';

const ALLOWED_ROLES = ['super', 'administrador'] as const;

/**
 * GET: Consulta status atual e lista de sessões ativas persistentes
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireRole(request, ALLOWED_ROLES);
    if (!auth.ok) return auth.response;

    const [state, sessions] = await Promise.all([
      getSystemControlState(),
      getRegisteredSessions(),
    ]);

    return NextResponse.json({
      success: true,
      state,
      sessions,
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
 * POST: Executa comandos globais ou individuais de sessão
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(request, ALLOWED_ROLES);
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => ({}));
    const { action, confirmation, reason, targetSessionId, targetUserId, targetUserName } = body;

    const authUser = auth.ctx.user;
    const userEmail = authUser.email || 'administrador';

    // Ações globais exigem confirmação explícita "CONFIRMAR"
    if (action === 'force_reload') {
      if (confirmation !== 'CONFIRMAR') {
        return NextResponse.json({ error: 'Digite CONFIRMAR para prosseguir.' }, { status: 400 });
      }

      const newState = await setForceReloadCommand({
        reason: reason || 'Atualização geral solicitada pelo administrador',
        adminEmail: userEmail,
        adminId: authUser.id,
      });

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
      if (confirmation !== 'CONFIRMAR') {
        return NextResponse.json({ error: 'Digite CONFIRMAR para prosseguir.' }, { status: 400 });
      }

      const newState = await setTerminateSessionsCommand({
        adminEmail: userEmail,
        adminId: authUser.id,
      });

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

    // AÇÃO INDIVIDUAL: Recarregar Sessão Específica
    if (action === 'reload_session') {
      if (!targetSessionId) {
        return NextResponse.json({ error: 'ID de sessão obrigatório' }, { status: 400 });
      }

      await setIndividualReloadCommand({
        targetSessionId,
        adminEmail: userEmail,
      });

      await logDB({
        userId: authUser.id,
        userEmail,
        acao: 'recarregar_sessao_individual',
        modulo: 'configuracoes',
        entidade: 'system_session_control',
        entidadeId: targetSessionId,
        descricao: `Atualização remota individual enviada para a sessão ${targetSessionId} (${targetUserName || 'usuário'})`,
        status: 'sucesso',
        request,
      });

      return NextResponse.json({
        success: true,
        message: 'Comando de atualização remota individual enviado com sucesso.',
      });
    }

    // AÇÃO INDIVIDUAL: Encerrar Sessão Específica
    if (action === 'terminate_session') {
      if (!targetSessionId) {
        return NextResponse.json({ error: 'ID de sessão obrigatório' }, { status: 400 });
      }

      await setIndividualTerminateCommand({
        targetSessionId,
        adminEmail: userEmail,
      });

      await logDB({
        userId: authUser.id,
        userEmail,
        acao: 'encerrar_sessao_individual',
        modulo: 'configuracoes',
        entidade: 'system_session_control',
        entidadeId: targetSessionId,
        descricao: `Encerramento individual executado para a sessão ${targetSessionId} (${targetUserName || 'usuário'})`,
        status: 'sucesso',
        request,
      });

      return NextResponse.json({
        success: true,
        message: 'Sessão individual encerrada e bloqueada no backend com sucesso.',
      });
    }

    // AÇÃO POR USUÁRIO: Recarregar todas as sessões do usuário
    if (action === 'reload_user_sessions') {
      if (!targetUserId) {
        return NextResponse.json({ error: 'ID de usuário obrigatório' }, { status: 400 });
      }

      await setIndividualReloadCommand({
        targetUserId,
        adminEmail: userEmail,
      });

      await logDB({
        userId: authUser.id,
        userEmail,
        acao: 'recarregar_todas_sessoes_usuario',
        modulo: 'configuracoes',
        entidade: 'system_session_control',
        entidadeId: targetUserId,
        descricao: `Atualização remota disparada para todas as sessões do usuário ${targetUserName || targetUserId}`,
        status: 'sucesso',
        request,
      });

      return NextResponse.json({
        success: true,
        message: 'Atualização enviada para todas as sessões do usuário.',
      });
    }

    // AÇÃO POR USUÁRIO: Encerrar todas as sessões do usuário
    if (action === 'terminate_user_sessions') {
      if (!targetUserId) {
        return NextResponse.json({ error: 'ID de usuário obrigatório' }, { status: 400 });
      }

      // Proteção: não desconectar as próprias sessões acidentalmente por esta ação
      if (targetUserId === authUser.id) {
        return NextResponse.json(
          { error: 'Não é permitido desconectar a sua própria conta por esta ação em lote.' },
          { status: 400 }
        );
      }

      await setIndividualTerminateCommand({
        targetUserId,
        adminEmail: userEmail,
      });

      await logDB({
        userId: authUser.id,
        userEmail,
        acao: 'encerrar_todas_sessoes_usuario',
        modulo: 'configuracoes',
        entidade: 'system_session_control',
        entidadeId: targetUserId,
        descricao: `Encerramento executado para todas as sessões do usuário ${targetUserName || targetUserId}`,
        status: 'sucesso',
        request,
      });

      return NextResponse.json({
        success: true,
        message: 'Todas as sessões do usuário foram encerradas e bloqueadas no backend.',
      });
    }

    return NextResponse.json(
      { error: 'Ação não reconhecida.' },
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
