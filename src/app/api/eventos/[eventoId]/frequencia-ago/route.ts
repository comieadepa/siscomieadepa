import { NextRequest, NextResponse } from 'next/server';
import { requireEventoPermission } from '@/lib/evento-guard';
import {
  calcularQuorumMinisterialUnificado,
  fetchAllPaginated,
  type CheckinQuorumInput,
  type InscricaoQuorumInput,
  type MemberOficialRow,
} from '@/lib/ago-quorum-unificado';

export const dynamic = 'force-dynamic';

type InscricaoFreqRow = InscricaoQuorumInput & {
  supervisao_id: string | null;
  campo_id: string | null;
};

// GET /api/eventos/[eventoId]/frequencia-ago
// Retorna relatório de frequência nas plenárias AGO usando a fonte unificada
// de classificação ministerial, com paginação completa (sem teto de 1.000 registros)
// e deduplicação lógica de identidade ministerial.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventoId: string }> },
) {
  const { eventoId } = await params;
  const guard = await requireEventoPermission(request, eventoId, 'relatorios_ago');
  if (!guard.ok) return guard.response;

  const supabase = guard.ctx.supabaseAdmin;

  // Busca dados base em paralelo, todos paginados (eliminando truncamento em 1.000 linhas)
  const [eventoRes, inscricoesAll, checkinsAll, members, supRes, camposRes] = await Promise.all([
    supabase
      .from('eventos')
      .select('id, nome, departamento, data_inicio, data_fim, cidade, local, configuracoes_ago')
      .eq('id', eventoId)
      .single(),

    fetchAllPaginated<InscricaoFreqRow>((f, t) =>
      supabase
        .from('evento_inscricoes')
        .select(
          'id, nome_inscrito, cpf, supervisao_id, campo_id, tipo_inscricao, status_pagamento, ' +
          'checkin_realizado, ministro_snapshot, valor_original, valor_final, desconto_valor, valor_pago',
        )
        .eq('evento_id', eventoId)
        .order('nome_inscrito')
        .range(f, t) as unknown as PromiseLike<{ data: InscricaoFreqRow[] | null; error: unknown }>,
    ),

    fetchAllPaginated<CheckinQuorumInput>((f, t) =>
      supabase
        .from('evento_checkins')
        .select('inscricao_id, tipo_checkin, data_plenaria')
        .eq('evento_id', eventoId)
        .range(f, t) as unknown as PromiseLike<{ data: CheckinQuorumInput[] | null; error: unknown }>,
    ),

    fetchAllPaginated<MemberOficialRow>((f, t) =>
      supabase
        .from('members')
        .select(
          'id, name, cpf, matricula, status, role, cargo_ministerial, posicao_no_campo, ' +
          'pastor_presidente, pastor_auxiliar, jubilado, cpf_conjuge, nome_conjuge',
        )
        .range(f, t) as unknown as PromiseLike<{ data: MemberOficialRow[] | null; error: unknown }>,
    ),

    supabase.from('supervisoes').select('id, nome'),
    supabase.from('campos').select('id, nome'),
  ]);

  const evento = eventoRes.data;
  if (!evento) {
    return NextResponse.json({ error: 'Evento nao encontrado.' }, { status: 404 });
  }

  const cfg = (evento.configuracoes_ago as Record<string, unknown> | null) ?? {};
  const configPlenarias = Array.isArray(cfg.plenarias_datas) ? (cfg.plenarias_datas as string[]) : [];

  const quorum = calcularQuorumMinisterialUnificado({
    inscricoes: inscricoesAll,
    checkins: checkinsAll,
    members,
    plenariasDatasConfig: configPlenarias,
  });

  const supMap = new Map<string, string>(
    ((supRes.data ?? []) as Array<{ id: string; nome: string }>).map((s) => [s.id, s.nome]),
  );
  const campoMap = new Map<string, string>(
    ((camposRes.data ?? []) as Array<{ id: string; nome: string }>).map((c) => [c.id, c.nome]),
  );

  const plenarias_datas = quorum.plenarias_datas;
  const diasEsperados = plenarias_datas.length;

  // Considera apenas inscrições efetivadas (pagas, isentas ou desconto integral) e deduplicadas logicamente
  const inscritos = inscricoesAll
    .filter((ins) => {
      const enr = quorum.por_inscricao[ins.id];
      return enr && enr.efetivada && !enr.duplicidade_logica;
    })
    .map((ins) => {
      const enr = quorum.por_inscricao[ins.id];
      const presencasConsolidadas = enr.presencas_plenaria_consolidado;
      const dias_presentes = presencasConsolidadas.length;
      const dias_ausentes = Math.max(0, diasEsperados - dias_presentes);
      const percentual =
        diasEsperados > 0 ? Math.round((dias_presentes / diasEsperados) * 100) : 0;
      const status =
        diasEsperados === 0
          ? 'sem_plenaria_configurada'
          : dias_presentes === diasEsperados
            ? 'regular'
            : dias_presentes === 0
              ? 'ausente_total'
              : 'ausente_parcial';

      const supNome = ins.supervisao_id ? (supMap.get(ins.supervisao_id) ?? null) : null;
      const campoNome = ins.campo_id ? (campoMap.get(ins.campo_id) ?? null) : null;

      return {
        id: ins.id,
        inscricao_id: ins.id,
        nome: ins.nome_inscrito,
        nome_inscrito: ins.nome_inscrito,
        cpf: ins.cpf,
        supervisao_id: ins.supervisao_id,
        supervisao: supNome,
        campo_id: ins.campo_id,
        campo: campoNome,
        tipo_inscricao: ins.tipo_inscricao,
        categoria_ministerial_oficial: enr.categoria_ministerial_oficial,
        vinculo_operacional: enr.vinculo_operacional,
        condicao_financeira: enr.condicao_financeira,
        credenciado: enr.credenciado_consolidado,
        status_pagamento: ins.status_pagamento,
        dias_esperados: diasEsperados,
        dias_presentes,
        dias_ausentes,
        percentual,
        status,
        presencas: presencasConsolidadas,
      };
    });

  return NextResponse.json({
    evento_id: eventoId,
    evento_nome: evento.nome,
    evento_data_inicio: evento.data_inicio,
    evento_data_fim: evento.data_fim,
    evento_cidade: evento.cidade,
    evento_local: evento.local,
    plenarias_datas,
    total_inscritos: inscritos.length,
    quorum_ministerial: {
      total_geral: quorum.total_geral,
      total_duplicidades_deduplicadas: quorum.total_duplicidades_deduplicadas,
      destaques: quorum.destaques,
      tabela_ministerial: quorum.tabela_ministerial,
    },
    inscritos,
  });
}
