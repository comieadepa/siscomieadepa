import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { calcularQuorumMinisterialUnificado } from '@/lib/ago-quorum-unificado';

const formatterBelemDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Belem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

async function fetchAllRows<T>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const rows: T[] = [];
  const pageSize = 1000;
  let from = 0;

  while (true) {
    const { data, error } = await buildQuery(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ eventoId: string }> }
) {
  const { eventoId } = await params;
  if (!eventoId) {
    return NextResponse.json({ error: 'Evento inválido.' }, { status: 400 });
  }

  const supabase = createServerClient();

  try {
    const { data: evento, error: evErr } = await supabase
      .from('eventos')
      .select('id, nome, departamento, data_inicio, data_fim, local, cidade, status')
      .eq('id', eventoId)
      .single();

    if (evErr || !evento) {
      return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
    }

    const [inscricoes, checkins, consumos, hospedagens, members] = await Promise.all([
      fetchAllRows<any>((from, to) =>
        supabase
          .from('evento_inscricoes')
          .select('id, cpf, nome_inscrito, tipo_inscricao, status_pagamento, checkin_realizado, ministro_snapshot')
          .eq('evento_id', eventoId)
          .range(from, to)
      ),
      fetchAllRows<any>((from, to) =>
        supabase
          .from('evento_checkins')
          .select('id, inscricao_id, tipo_checkin, data_plenaria, created_at')
          .eq('evento_id', eventoId)
          .range(from, to)
      ),
      fetchAllRows<any>((from, to) =>
        supabase
          .from('evento_refeicoes_consumo')
          .select('id, data_hora')
          .eq('evento_id', eventoId)
          .eq('tipo_consumo', 'refeicao')
          .range(from, to)
      ),
      fetchAllRows<any>((from, to) =>
        supabase
          .from('evento_hospedagens')
          .select('id, status')
          .eq('evento_id', eventoId)
          .range(from, to)
      ),
      fetchAllRows<any>((from, to) =>
        supabase
          .from('members')
          .select('id, cpf, nome_completo, cargo_eclesiastico, categoria, situacao, status')
          .range(from, to)
      ),
    ]);

    const quorumCalculado = calcularQuorumMinisterialUnificado({
      inscricoes,
      checkins,
      members,
    });

    const plenariaCheckins = checkins.filter(c => c.tipo_checkin === 'plenaria');
    const plenariaUnicos = new Set(plenariaCheckins.map(c => c.inscricao_id).filter(Boolean)).size;
    const credenciados = inscricoes.filter(i => i.checkin_realizado === true).length;
    const equipeApoio = inscricoes.filter(
      i => String(i.tipo_inscricao || '').toUpperCase().includes('EQUIPE') &&
        ['pago', 'isento'].includes(String(i.status_pagamento || '').toLowerCase())
    ).length;

    const hojeBelem = formatterBelemDate.format(new Date());
    const refeicoesHoje = consumos.filter(
      c => c.data_hora && formatterBelemDate.format(new Date(c.data_hora)) === hojeBelem
    ).length;

    const hospedagemCheckins = hospedagens.filter(
      h => String(h.status || '').toLowerCase() === 'checkin' || String(h.status || '').toLowerCase() === 'hospedado'
    ).length;

    return NextResponse.json(
      {
        evento,
        cards: {
          inscritos_efetivados_unicos: quorumCalculado.total_geral,
          credenciados,
          plenaria_participantes_unicos: plenariaUnicos,
          plenaria_checkins_acumulados: plenariaCheckins.length,
          refeicoes_consumidas: consumos.length,
          refeicoes_hoje: refeicoesHoje,
          hospedagem_checkins: hospedagemCheckins,
          equipe_apoio: equipeApoio,
        },
        quorum_ministerial: {
          destaques: quorumCalculado.destaques,
        },
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=20',
        },
      }
    );
  } catch (err) {
    console.error('[PUBLIC DISPLAY API ERRO]', err);
    return NextResponse.json(
      { error: 'Erro ao carregar indicadores públicos do evento.' },
      { status: 500 }
    );
  }
}
