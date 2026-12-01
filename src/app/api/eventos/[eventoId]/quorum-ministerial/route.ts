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

/**
 * GET /api/eventos/[eventoId]/quorum-ministerial
 *
 * Fonte unificada de classificação ministerial, vínculo operacional,
 * condição financeira e quórum deduplicado (exclusivamente nas 3 categorias oficiais:
 * PASTOR PRESIDENTE, PASTOR AUXILIAR e PASTOR JUBILADO).
 *
 * Consumido pela Lista de Inscritos e pelo Relatório Consolidado para garantir
 * 100% de reconciliação com o Relatório Executivo de Quórum Ministerial.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ eventoId: string }> },
) {
  const { eventoId } = await params;
  const guard = await requireEventoPermission(req, eventoId, 'inscricoes');
  if (!guard.ok) return guard.response;
  const supabase = guard.ctx.supabaseAdmin;

  const [eventoRes, inscricoes, checkins, members] = await Promise.all([
    supabase
      .from('eventos')
      .select('id, nome, departamento, status, configuracoes_ago')
      .eq('id', eventoId)
      .single(),

    fetchAllPaginated<InscricaoQuorumInput>((f, t) =>
      supabase
        .from('evento_inscricoes')
        .select(
          'id, nome_inscrito, cpf, tipo_inscricao, status_pagamento, checkin_realizado, ' +
          'ministro_snapshot, valor_original, valor_final, desconto_valor, valor_pago',
        )
        .eq('evento_id', eventoId)
        .range(f, t) as unknown as PromiseLike<{ data: InscricaoQuorumInput[] | null; error: unknown }>,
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
  ]);

  if (!eventoRes.data) {
    return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
  }

  const cfg = ((eventoRes.data as { configuracoes_ago?: Record<string, unknown> | null }).configuracoes_ago ??
    {}) as Record<string, unknown>;
  const configPlenarias = Array.isArray(cfg.plenarias_datas)
    ? (cfg.plenarias_datas as string[])
    : [];

  const quorum = calcularQuorumMinisterialUnificado({
    inscricoes,
    checkins,
    members,
    plenariasDatasConfig: configPlenarias,
  });

  return NextResponse.json({
    evento_id: eventoId,
    gerado_em: new Date().toISOString(),
    ...quorum,
  });
}
