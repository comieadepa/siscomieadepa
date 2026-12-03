import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { requireEventoPermission } from '@/lib/evento-guard';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventoId: string; inscricaoId: string }> }
) {
  const { eventoId, inscricaoId } = await params;
  const guard = await requireEventoPermission(request, eventoId, 'inscricoes');
  if (!guard.ok) return guard.response;

  const supabase = createServerClient();

  const [evRes, insRes, chkRes, locaisRes, hospRes] = await Promise.all([
    supabase
      .from('eventos')
      .select('id, nome, status, data_inicio, data_fim, plenarias_datas, local, cidade')
      .eq('id', eventoId)
      .single(),
    supabase
      .from('evento_inscricoes')
      .select('id, nome_inscrito, cpf, alimentacao, hospedagem, quantidade_refeicoes_total, refeicoes_total')
      .eq('id', inscricaoId)
      .eq('evento_id', eventoId)
      .single(),
    supabase
      .from('evento_checkins')
      .select('id, tipo_checkin, data_plenaria, sessao, local_id, created_at, observacao')
      .eq('evento_id', eventoId)
      .eq('inscricao_id', inscricaoId)
      .in('tipo_checkin', ['plenaria', 'refeitorio'])
      .order('created_at', { ascending: true }),
    supabase
      .from('evento_locais_checkin')
      .select('id, nome, tipo')
      .eq('evento_id', eventoId),
    supabase
      .from('evento_hospedagem_alocacoes')
      .select('id, checkin_at, checkout_at, alojamento_id, leito_id, evento_alojamentos(nome), evento_alojamento_leitos(numero)')
      .eq('evento_id', eventoId)
      .eq('inscricao_id', inscricaoId),
  ]);

  if (insRes.error || !insRes.data) {
    return NextResponse.json({ error: 'Inscrição não encontrada.' }, { status: 404 });
  }

  const locaisMap = new Map<string, string>();
  for (const l of (locaisRes.data || []) as any[]) {
    locaisMap.set(l.id, l.nome);
  }

  const plenarias: Array<{ data: string; horario: string; local: string; sessao: string }> = [];
  const refeicoes: Array<{ data: string; horario: string; local: string; tipo: string }> = [];

  for (const c of (chkRes.data || []) as any[]) {
    const dt = new Date(c.created_at);
    const dataBelem = dt.toLocaleDateString('en-CA', { timeZone: 'America/Belem' });
    const horaBelem = dt.toLocaleTimeString('pt-BR', { timeZone: 'America/Belem', hour12: false });
    const localNome = (c.local_id && locaisMap.get(c.local_id)) || (c.tipo_checkin === 'plenaria' ? 'Plenária' : 'Refeitório');

    if (c.tipo_checkin === 'plenaria') {
      plenarias.push({
        data: c.data_plenaria || dataBelem,
        horario: horaBelem,
        local: localNome,
        sessao: c.sessao || 'Sessão Única',
      });
    } else if (c.tipo_checkin === 'refeitorio') {
      refeicoes.push({
        data: dataBelem,
        horario: horaBelem,
        local: localNome,
        tipo: c.observacao || 'Refeição',
      });
    }
  }

  // Somente hospedagens com entrada efetivamente comprovada (checkin_at não nulo)
  const hospedagens = ((hospRes.data || []) as any[])
    .filter(h => Boolean(h.checkin_at))
    .map(h => ({
      alojamento: h.evento_alojamentos?.nome || 'Alojamento',
      leito: h.evento_alojamento_leitos?.numero ? `Leito ${h.evento_alojamento_leitos.numero}` : '-',
      checkin_at: h.checkin_at as string,
      checkout_at: (h.checkout_at as string | null) ?? null,
    }));

  const ev = evRes.data as any;
  let datasAvaliacao: string[] = Array.isArray(ev?.plenarias_datas) ? [...ev.plenarias_datas] : [];
  if (datasAvaliacao.length === 0 && eventoId === '4307ecd3-e74a-4855-9de7-c4e29216a190') {
    datasAvaliacao = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  } else if (datasAvaliacao.length === 0 && ev?.data_inicio) {
    const ini = new Date(`${String(ev.data_inicio).slice(0, 10)}T12:00:00Z`);
    const fim = new Date(`${String(ev.data_fim || ev.data_inicio).slice(0, 10)}T12:00:00Z`);
    for (let d = new Date(ini); d <= fim; d.setUTCDate(d.getUTCDate() + 1)) {
      datasAvaliacao.push(d.toISOString().slice(0, 10));
    }
  }

  return NextResponse.json({
    ok: true,
    evento: ev,
    inscricao: insRes.data,
    datas_avaliacao: datasAvaliacao,
    plenarias,
    refeicoes,
    hospedagens,
  });
}
