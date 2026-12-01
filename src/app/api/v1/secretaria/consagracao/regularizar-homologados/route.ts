import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { requireModuleAccess } from '@/lib/auth/require-auth';
import { logDB } from '@/lib/audit';
import {
  executarHomologacaoUnificada,
  listarElegiveisRegularizacao,
} from '@/lib/consagracao-homologacao';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/secretaria/consagracao/regularizar-homologados
 * Retorna a lista de processos homologados órfãos (status_processo = 'homologar' AND member_id IS NULL),
 * já com busca por CPF normalizado e sinalização de conflitos de identidade.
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
 * Executa a regularização em lote usando a MESMA engine transacional atômica da homologação normal.
 */
export async function POST(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  const supabase = createServerClient();
  const userId = auth.ctx.user.id;
  const userEmail = auth.ctx.user.email || 'Admin';

  const { data: elegiveis, error } = await supabase
    .from('consagracao_registros')
    .select('id, numero_processo, nome')
    .eq('status_processo', 'homologar')
    .is('member_id', null)
    .order('created_at', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!elegiveis || elegiveis.length === 0) {
    return NextResponse.json({
      ok: true,
      regularizados: 0,
      ignorados: 0,
      erros: 0,
      avisos: [],
      erros_detalhes: [],
      mensagem: 'Nenhum processo elegível encontrado para regularização.',
    });
  }

  let regularizados = 0;
  let ignorados = 0;
  let erros = 0;
  const errosLog: string[] = [];
  const avisosLog: string[] = [];

  for (const item of elegiveis) {
    const res = await executarHomologacaoUnificada({
      supabase,
      processoId: item.id,
      usuarioId: userId,
      usuarioEmail: userEmail,
      modo: 'regularizacao',
    });

    if (!res.ok) {
      erros += 1;
      errosLog.push(`${item.nome} (${item.numero_processo || '—'}): ${res.error}`);
      // Se a migration ainda não foi aplicada no banco, interrompe o lote imediatamente
      if (res.code === 'MIGRATION_PENDENTE') {
        break;
      }
      continue;
    }

    if (res.idempotente) {
      ignorados += 1;
    } else {
      regularizados += 1;
    }

    if (res.warnings.length > 0) {
      for (const w of res.warnings) {
        avisosLog.push(`${item.nome} (${item.numero_processo || '—'}): ${w}`);
      }
    }
  }

  void logDB({
    userId,
    userEmail,
    acao: 'regularizar_homologados_legados',
    modulo: 'secretaria',
    entidade: 'consagracao_registros',
    entidadeId: 'rotina_regularizacao',
    status: erros > 0 ? 'aviso' : 'sucesso',
    descricao: `Rotina unificada de Regularização de Homologados executada. Regularizados: ${regularizados}, Ignorados: ${ignorados}, Erros: ${erros}.`,
    detalhes: {
      regularizados,
      ignorados,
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
    erros,
    erros_detalhes: errosLog,
    avisos: avisosLog,
  });
}
