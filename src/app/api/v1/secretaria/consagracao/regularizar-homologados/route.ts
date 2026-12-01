import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { requireModuleAccess } from '@/lib/auth/require-auth';
import { logDB } from '@/lib/audit';
import {
  listarElegiveisRegularizacao,
  regularizarProcessoIndividualAssistido,
} from '@/lib/consagracao-homologacao';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/secretaria/consagracao/regularizar-homologados
 * Retorna processos homologados que necessitam de regularização assistida:
 * - Sem vínculo ministerial (member_id IS NULL)
 * - Matrícula ausente ou divergente no processo
 * - Divergência de identidade (CPF, nome, nascimento)
 * - Histórico ministerial ausente ou incompleto
 */
export async function GET(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  try {
    const supabase = createServerClient();
    const result = await listarElegiveisRegularizacao(supabase);
    return NextResponse.json({ data: result });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao buscar candidatos elegíveis.' }, { status: 500 });
  }
}

/**
 * POST /api/v1/secretaria/consagracao/regularizar-homologados
 * - Com { processo_id }: executa regularização assistida individual.
 * - Sem processo_id: executa em lote apenas para itens sem conflito de identidade.
 */
export async function POST(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  const supabase = createServerClient();
  const userId = auth.ctx.user.id;
  const userEmail = auth.ctx.user.email || 'Admin';

  const body = await request.json().catch(() => ({} as Record<string, any>));
  const processoId = typeof body?.processo_id === 'string' ? body.processo_id.trim() : '';

  // Modo individual assistido
  if (processoId) {
    const res = await regularizarProcessoIndividualAssistido({
      supabase,
      processoId,
      usuarioId: userId,
      usuarioEmail: userEmail,
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: res.error, code: res.code },
        { status: res.httpStatus }
      );
    }

    const resWarnings = res.warnings ?? [];
    void logDB({
      userId,
      userEmail,
      acao: 'regularizar_homologado_individual',
      modulo: 'secretaria',
      entidade: 'consagracao_registros',
      entidadeId: processoId,
      status: resWarnings.length > 0 ? 'aviso' : 'sucesso',
      descricao: `Regularização assistida individual executada para o processo ${processoId} (Matrícula: ${res.matricula || '—'}).`,
      detalhes: {
        processo_id: processoId,
        member_id: res.memberId,
        matricula: res.matricula,
        acao_membro: res.acaoMembro,
        idempotente: res.idempotente,
        warnings: resWarnings,
      },
      request,
    });

    return NextResponse.json({
      ok: true,
      idempotente: res.idempotente,
      member_id: res.memberId,
      matricula: res.matricula,
      acao_membro: res.acaoMembro,
      warnings: resWarnings,
      data: res.updatedProcess,
    });
  }

  // Modo em lote: processa apenas itens elegíveis sem conflito de identidade
  let elegiveis: any[] = [];
  try {
    elegiveis = await listarElegiveisRegularizacao(supabase);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao listar elegíveis.' }, { status: 500 });
  }

  if (elegiveis.length === 0) {
    return NextResponse.json({
      ok: true,
      regularizados: 0,
      ignorados: 0,
      bloqueados: 0,
      erros: 0,
      avisos: [],
      erros_detalhes: [],
      mensagem: 'Nenhum processo elegível encontrado para regularização.',
    });
  }

  let regularizados = 0;
  let ignorados = 0;
  let bloqueados = 0;
  let erros = 0;
  const errosLog: string[] = [];
  const avisosLog: string[] = [];

  for (const item of elegiveis) {
    if (item.bloqueado_lote || item.conflito_identidade) {
      bloqueados += 1;
      errosLog.push(`${item.nome} (${item.numero_processo || '—'}): Bloqueado por conflito de identidade — ${item.conflito_identidade}`);
      continue;
    }

    const res = await regularizarProcessoIndividualAssistido({
      supabase,
      processoId: item.id,
      usuarioId: userId,
      usuarioEmail: userEmail,
    });

    if (!res.ok) {
      erros += 1;
      errosLog.push(`${item.nome} (${item.numero_processo || '—'}): ${res.error}`);
      if (res.code === 'MIGRATION_PENDENTE') break;
      continue;
    }

    if (res.idempotente) {
      ignorados += 1;
    } else {
      regularizados += 1;
    }

    for (const w of res.warnings ?? []) {
      avisosLog.push(`${item.nome} (${item.numero_processo || '—'}): ${w}`);
    }
  }

  void logDB({
    userId,
    userEmail,
    acao: 'regularizar_homologados_legados',
    modulo: 'secretaria',
    entidade: 'consagracao_registros',
    entidadeId: 'rotina_regularizacao',
    status: erros > 0 || bloqueados > 0 ? 'aviso' : 'sucesso',
    descricao: `Rotina unificada de Regularização executada. Regularizados: ${regularizados}, Ignorados: ${ignorados}, Bloqueados: ${bloqueados}, Erros: ${erros}.`,
    detalhes: {
      regularizados,
      ignorados,
      bloqueados,
      erros,
      erros_detalhes: errosLog,
      avisos: avisosLog,
    },
    request,
  });

  return NextResponse.json({
    ok: true,
    regularizados,
    ignorados,
    bloqueados,
    erros,
    erros_detalhes: errosLog,
    avisos: avisosLog,
  });
}
