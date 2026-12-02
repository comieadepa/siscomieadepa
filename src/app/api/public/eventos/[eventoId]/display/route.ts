import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { calcularQuorumMinisterialUnificado } from '@/lib/ago-quorum-unificado';

const displayCache = new Map<string, { expiresAt: number; payload: unknown }>();
const CACHE_TTL_MS = 12_000;

const formatterBelemDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Belem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function listarDatasAteHoje(inicio: string | null, fim: string | null, hoje: string): string[] {
  if (!inicio) return [hoje];
  const limite = fim && fim < hoje ? fim : hoje;
  if (inicio > limite) return [hoje];
  const datas: string[] = [];
  const cur = new Date(`${inicio}T12:00:00Z`);
  const end = new Date(`${limite}T12:00:00Z`);
  while (cur <= end && datas.length < 31) {
    datas.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return datas.length > 0 ? datas : [hoje];
}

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
  request: NextRequest,
  { params }: { params: Promise<{ eventoId: string }> }
) {
  const { eventoId } = await params;
  if (!eventoId) {
    return NextResponse.json({ error: 'Evento inválido.' }, { status: 400 });
  }

  const hojeBelem = formatterBelemDate.format(new Date());
  const dataParam = request.nextUrl.searchParams.get('data')?.trim();
  const dataSelecionada = dataParam && /^\d{4}-\d{2}-\d{2}$/.test(dataParam) ? dataParam : hojeBelem;
  const cacheKey = `v3:${eventoId}:${dataSelecionada}`;

  const cached = displayCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.payload, {
      headers: {
        'Cache-Control': 'public, s-maxage=10, must-revalidate',
      },
    });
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

    const [inscricoes, checkins, minAtivosRes, aemAtivosRes, umaAtivosRes] = await Promise.all([
      fetchAllRows<any>((from, to) =>
        supabase
          .from('evento_inscricoes')
          .select('id, cpf, nome_inscrito, tipo_inscricao, status_pagamento, checkin_realizado, ministro_snapshot')
          .eq('evento_id', eventoId)
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<any>((from, to) =>
        supabase
          .from('evento_checkins')
          .select('id, inscricao_id, tipo_checkin, data_plenaria, created_at')
          .eq('evento_id', eventoId)
          .eq('tipo_checkin', 'plenaria')
          .eq('data_plenaria', dataSelecionada)
          .order('id', { ascending: true })
          .range(from, to)
      ),
      supabase.from('members').select('id', { count: 'exact', head: true }).eq('status', 'active'),
      supabase.from('aemadepa_associadas').select('id', { count: 'exact', head: true }).neq('status', 'inativa'),
      supabase.from('umadespa_associados').select('id', { count: 'exact', head: true }).eq('status', 'ativo'),
    ]);

    const ativosCadastrais = {
      ministros: minAtivosRes.error ? null : (minAtivosRes.count ?? null),
      aemadepa: aemAtivosRes.error ? null : (aemAtivosRes.count ?? null),
      umadespa: umaAtivosRes.error ? null : (umaAtivosRes.count ?? null),
    };

    const members: any[] = [];

    const plenariaCheckinsDia = checkins.filter(c => {
      if (c.tipo_checkin !== 'plenaria') return false;
      const dia = c.data_plenaria || (c.created_at ? formatterBelemDate.format(new Date(c.created_at)) : null);
      return dia === dataSelecionada;
    });

    const quorumCalculado = calcularQuorumMinisterialUnificado({
      inscricoes,
      checkins: plenariaCheckinsDia,
      members,
    });
    const plenariaInscricaoIdsDia = new Set(plenariaCheckinsDia.map(c => c.inscricao_id).filter(Boolean));
    const efetivadas = inscricoes.filter(i =>
      ['pago', 'isento'].includes(String(i.status_pagamento || '').toLowerCase())
    );

    const calcPublico = (predicate: (i: any) => boolean) => {
      const grupo = efetivadas.filter(predicate);
      const presentes = grupo.filter(i => plenariaInscricaoIdsDia.has(i.id)).length;
      const total = grupo.length;
      const pct = total > 0 ? Math.round((presentes / total) * 1000) / 10 : 0;
      return {
        inscritos_efetivados: total,
        checkins_plenaria: presentes,
        percentual: pct,
      };
    };

    const aemadepa = calcPublico(i => {
      const t = String(i.tipo_inscricao || '').toUpperCase();
      return t.includes('ESPOSA') || t.includes('AEMADEPA');
    });

    const juventude = calcPublico(i => {
      const t = String(i.tipo_inscricao || '').toUpperCase();
      return t.includes('JUVENTUDE') || t.includes('UMADESPA');
    });

    const visitantes = calcPublico(i =>
      String(i.tipo_inscricao || '').toUpperCase().includes('VISITANTE')
    );

    const dataBr = dataSelecionada.split('-').reverse().join('/');
    const sessaoVigente = {
      data_iso: dataSelecionada,
      data_br: dataBr,
      label: `Plenária ${dataBr}`,
    };

    const sub = quorumCalculado.destaques.subtotal_ministerial;
    const ministrosTotal = sub.total;
    const ministrosPresentes = sub.presentes_por_plenaria[dataSelecionada] ?? 0;
    const ministrosPct = ministrosTotal > 0 ? Math.round((ministrosPresentes / ministrosTotal) * 1000) / 10 : 0;

    const getPresentesDia = (cat: typeof sub) => cat.presentes_por_plenaria[dataSelecionada] ?? 0;

    const ultimasMovimentacoes = [...plenariaCheckinsDia]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 5)
      .map(c => ({
        id: c.id,
        hora: new Date(c.created_at).toLocaleTimeString('pt-BR', {
          timeZone: 'America/Belem',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        descricao: 'Check-in na Plenária',
      }));

    const datasDisponiveis = listarDatasAteHoje(evento.data_inicio, evento.data_fim, hojeBelem);

    const payload = {
      evento,
      data_selecionada: dataSelecionada,
      hoje_belem: hojeBelem,
      datas_disponiveis: datasDisponiveis,
      quorum_ministerial: {
        destaques: {
          sessao_vigente: sessaoVigente,
          ministros_elegiveis: ministrosTotal,
          ministros_presentes_vigente: ministrosPresentes,
          ministros_ausentes_vigente: Math.max(0, ministrosTotal - ministrosPresentes),
          percentual_presenca_vigente: ministrosPct,
          pastores_presidentes_presentes: getPresentesDia(quorumCalculado.destaques.pastores_presidentes),
          pastores_auxiliares_presentes: getPresentesDia(quorumCalculado.destaques.pastores_auxiliares),
          pastores_jubilados_presentes: getPresentesDia(quorumCalculado.destaques.pastores_jubilados),
        },
      },
      metricas_gerais_publicos: {
        ministros: {
          inscritos_efetivados: ministrosTotal,
          checkins_plenaria: ministrosPresentes,
          percentual: ministrosPct,
        },
        aemadepa,
        juventude,
        visitantes,
      },
      ativos_cadastrais: ativosCadastrais,
      ultimas_movimentacoes: ultimasMovimentacoes,
    };

    displayCache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      payload,
    });

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'public, s-maxage=10, must-revalidate',
      },
    });
  } catch (err) {
    console.error('[PUBLIC DISPLAY API ERRO]', err);
    return NextResponse.json(
      { error: 'Erro ao carregar indicadores públicos do evento.' },
      { status: 500 }
    );
  }
}
