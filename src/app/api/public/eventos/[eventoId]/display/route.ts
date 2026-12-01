import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { calcularQuorumMinisterialUnificado } from '@/lib/ago-quorum-unificado';

const displayCache = new Map<string, { expiresAt: number; payload: unknown }>();
const CACHE_TTL_MS = 12_000;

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

  const cached = displayCache.get(eventoId);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.payload, {
      headers: {
        'Cache-Control': 'public, s-maxage=12, stale-while-revalidate=24',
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

    const [inscricoes, checkins] = await Promise.all([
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
          .eq('tipo_checkin', 'plenaria')
          .range(from, to)
      ),
    ]);

    // Buscar apenas os members correspondentes aos CPFs inscritos (evita baixar toda a tabela members)
    const cpfsUnicos = Array.from(
      new Set(
        inscricoes
          .map(i => String(i.cpf || '').replace(/\D/g, ''))
          .filter(c => c.length >= 11)
      )
    );
    const memberBatches: PromiseLike<{ data: any[] | null; error: unknown }>[] = [];
    for (let i = 0; i < cpfsUnicos.length; i += 250) {
      const slice = cpfsUnicos.slice(i, i + 250);
      memberBatches.push(
        supabase
          .from('members')
          .select('id, cpf, cargo_eclesiastico, categoria, situacao, status')
          .in('cpf', slice)
      );
    }
    const memberResults = await Promise.all(memberBatches);
    const members = memberResults.flatMap(r => r.data || []);

    const quorumCalculado = calcularQuorumMinisterialUnificado({
      inscricoes,
      checkins,
      members,
    });

    const plenariaCheckins = checkins.filter(c => c.tipo_checkin === 'plenaria');
    const plenariaInscricaoIds = new Set(plenariaCheckins.map(c => c.inscricao_id).filter(Boolean));
    const efetivadas = inscricoes.filter(i =>
      ['pago', 'isento'].includes(String(i.status_pagamento || '').toLowerCase())
    );

    const calcPublico = (predicate: (i: any) => boolean) => {
      const grupo = efetivadas.filter(predicate);
      const presentes = grupo.filter(i => plenariaInscricaoIds.has(i.id)).length;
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

    const juventude = calcPublico(i =>
      String(i.tipo_inscricao || '').toUpperCase().includes('JUVENTUDE')
    );

    const ultimaData = quorumCalculado.plenarias_datas[quorumCalculado.plenarias_datas.length - 1] || null;
    const sessaoVigente = ultimaData
      ? {
          data_iso: ultimaData,
          data_br: ultimaData.split('-').reverse().join('/'),
          label: `Plenária ${ultimaData.split('-').reverse().join('/')}`,
        }
      : null;

    const sub = quorumCalculado.destaques.subtotal_ministerial;
    const ministrosTotal = sub.total;
    const ministrosPresentes = ultimaData ? (sub.presentes_por_plenaria[ultimaData] ?? sub.presentes) : sub.presentes;
    const ministrosPct = ministrosTotal > 0 ? Math.round((ministrosPresentes / ministrosTotal) * 1000) / 10 : 0;

    const getPresentesSessao = (cat: typeof sub) =>
      ultimaData ? (cat.presentes_por_plenaria[ultimaData] ?? cat.presentes) : cat.presentes;

    const payload = {
      evento,
      quorum_ministerial: {
        destaques: {
          sessao_vigente: sessaoVigente,
          ministros_elegiveis: ministrosTotal,
          ministros_presentes_vigente: ministrosPresentes,
          ministros_ausentes_vigente: Math.max(0, ministrosTotal - ministrosPresentes),
          percentual_presenca_vigente: ministrosPct,
          pastores_presidentes_presentes: getPresentesSessao(quorumCalculado.destaques.pastores_presidentes),
          pastores_auxiliares_presentes: getPresentesSessao(quorumCalculado.destaques.pastores_auxiliares),
          pastores_jubilados_presentes: getPresentesSessao(quorumCalculado.destaques.pastores_jubilados),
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
      },
    };

    displayCache.set(eventoId, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      payload,
    });

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'public, s-maxage=12, stale-while-revalidate=24',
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
