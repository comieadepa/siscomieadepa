'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams } from 'next/navigation';

interface Evento {
  id: string;
  nome: string;
  departamento: string;
  data_inicio: string;
  data_fim: string;
  local: string | null;
  cidade: string | null;
  banner_url: string | null;
  status: string;
}

interface QuorumDestaques {
  sessao_vigente: {
    data_iso: string;
    data_br: string;
    label: string;
  } | null;
  ministros_elegiveis: number;
  ministros_presentes_vigente: number;
  ministros_ausentes_vigente: number;
  percentual_presenca_vigente: number;
  pastores_presidentes_presentes: number;
  pastores_auxiliares_presentes: number;
  pastores_jubilados_presentes: number;
}

interface DashboardExecutivoPayload {
  evento?: Evento;
  cards?: {
    inscritos_efetivados_unicos?: number;
    credenciados?: number;
    plenaria_participantes_unicos?: number;
    plenaria_checkins_acumulados?: number;
    refeicoes_consumidas?: number;
    refeicoes_hoje?: number;
    hospedagem_checkins?: number;
    equipe_apoio?: number;
  };
  quorum_ministerial?: {
    destaques?: QuorumDestaques;
  };
  relatorio_alimentacao?: {
    indicadores?: {
      refeicoes_consumidas?: number;
    };
    consumo_por_dia?: Array<{ data: string; total: number }>;
  };
}

type TelaDisplay = 'quorum' | 'metricas';

const DEPTO_COLORS: Record<string, string> = {
  AGO: '#0D2B4E',
  UMADESPA: '#7D6608',
  COADESPA: '#1A5632',
  SEIADEPA: '#6C1B3C',
  AVULSO: '#2C3E50',
};

function getBgColor(depto: string): string {
  for (const key of Object.keys(DEPTO_COLORS)) {
    if (depto.toUpperCase().includes(key)) return DEPTO_COLORS[key];
  }
  return DEPTO_COLORS.AVULSO;
}

const fmtData = (d: string | null | undefined) => {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
};

const fmtNum = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR');

export default function DisplayPage() {
  const params = useParams();
  const id = params?.id as string;

  const [tela, setTela] = useState<TelaDisplay>('quorum');
  const [dados, setDados] = useState<DashboardExecutivoPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [erroCarregamento, setErroCarregamento] = useState<string | null>(null);
  const [agora, setAgora] = useState(new Date());
  const [ultimaAtu, setUltimaAtu] = useState<Date | null>(null);

  // Persistência da tela selecionada após reload
  useEffect(() => {
    if (!id || typeof window === 'undefined') return;
    const saved = window.localStorage.getItem(`display_tela_${id}`);
    if (saved === 'quorum' || saved === 'metricas') {
      setTela(saved);
    }
  }, [id]);

  const alternarTela = () => {
    const next: TelaDisplay = tela === 'quorum' ? 'metricas' : 'quorum';
    setTela(next);
    if (id && typeof window !== 'undefined') {
      window.localStorage.setItem(`display_tela_${id}`, next);
    }
  };

  // Relógio em tempo real
  useEffect(() => {
    const t = setInterval(() => setAgora(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Carrega dados públicos consolidados (sem login e sem limite de 1.000 registros)
  const fetchTudo = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetch(`/api/public/eventos/${id}/display`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Falha ao carregar indicadores (HTTP ${res.status})`);
      }
      const json = (await res.json()) as DashboardExecutivoPayload;
      setDados(json);
      setErroCarregamento(null);
      setUltimaAtu(new Date());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha de conexão com o servidor.';
      setErroCarregamento(msg);
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Carga inicial + polling eficiente a cada 15s (sem sessão autenticada)
  useEffect(() => {
    if (!id) return;
    void fetchTudo();
    const t = setInterval(() => {
      void fetchTudo();
    }, 15000);
    return () => clearInterval(t);
  }, [id, fetchTudo]);

  const hojeBelem = useMemo(
    () =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Belem',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(agora),
    [agora]
  );

  const evento = dados?.evento;
  const destaques = dados?.quorum_ministerial?.destaques;
  const cards = dados?.cards;

  const refeicoesHoje = useMemo(() => {
    if (typeof cards?.refeicoes_hoje === 'number') return cards.refeicoes_hoje;
    const rowHoje = dados?.relatorio_alimentacao?.consumo_por_dia?.find(d => d.data === hojeBelem);
    return rowHoje?.total ?? 0;
  }, [cards?.refeicoes_hoje, dados?.relatorio_alimentacao?.consumo_por_dia, hojeBelem]);

  const refeicoesTotal =
    cards?.refeicoes_consumidas ?? dados?.relatorio_alimentacao?.indicadores?.refeicoes_consumidas ?? 0;

  const bgColor = evento ? getBgColor(evento.departamento) : '#0D2B4E';

  if (loading && !dados) {
    return (
      <div className="min-h-screen flex items-center justify-center text-white" style={{ backgroundColor: bgColor }}>
        <div className="text-center">
          <div className="w-14 h-14 border-4 border-white/20 border-t-white rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white/70 text-base tracking-wide">Carregando Display Ao Vivo...</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen text-white flex flex-col justify-between p-6 md:p-10 select-none overflow-hidden"
      style={{
        backgroundColor: bgColor,
        backgroundImage: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.08) 0%, transparent 65%)',
      }}
    >
      {/* ── CABEÇALHO INSTITUCIONAL ── */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div className="flex items-center gap-4 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-comieadepa.png"
            alt="COMIEADEPA"
            className="h-12 md:h-14 w-auto object-contain shrink-0"
            onError={e => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 mb-1">
              <span className="text-xs font-bold uppercase tracking-widest bg-white/15 px-3 py-0.5 rounded-full">
                {evento?.departamento || 'AGO'}
              </span>
              <span
                className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                  !erroCarregamento && ultimaAtu
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-red-500/20 text-red-300'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    !erroCarregamento && ultimaAtu ? 'bg-emerald-400 animate-pulse' : 'bg-red-400'
                  }`}
                />
                {!erroCarregamento && ultimaAtu ? 'AO VIVO' : 'DESCONECTADO'}
              </span>
              <span className="text-xs font-bold uppercase tracking-widest text-white/70 bg-white/10 px-2.5 py-0.5 rounded-full">
                {tela === 'quorum' ? 'TELA 1 · QUÓRUM MINISTERIAL' : 'TELA 2 · MÉTRICAS GERAIS'}
              </span>
            </div>
            <h1 className="text-2xl md:text-4xl font-extrabold tracking-tight leading-tight truncate">
              {evento?.nome || '126ª AGO DA COMIEADEPA'}
            </h1>
            {(evento?.local || evento?.data_inicio) && (
              <p className="text-white/65 text-xs md:text-sm mt-0.5 truncate">
                {evento?.local ? `${evento.local}${evento.cidade ? ` · ${evento.cidade}` : ''}  |  ` : ''}
                {fmtData(evento?.data_inicio)}
                {evento?.data_fim && evento.data_fim !== evento.data_inicio ? ` a ${fmtData(evento.data_fim)}` : ''}
              </p>
            )}
          </div>
        </div>

        {/* Controles discretos + Relógio */}
        <div className="flex items-center gap-5 shrink-0">
          <button
            onClick={alternarTela}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold uppercase tracking-wider text-white/90 transition cursor-pointer"
            title="Alternar entre Quórum Ministerial e Métricas Gerais"
          >
            {tela === 'quorum' ? 'Ver Métricas Gerais ⇄' : 'Ver Quórum Ministerial ⇄'}
          </button>

          <div className="text-right">
            <div className="text-3xl md:text-5xl font-mono font-bold tracking-tight tabular-nums leading-none">
              {agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
            <div className="text-white/55 text-xs mt-1 capitalize">
              {agora.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}
            </div>
          </div>
        </div>
      </header>

      {/* ── ALERTA DE ERRO DE CARREGAMENTO (DIFERENCIADO DE ZERO) ── */}
      {erroCarregamento && (
        <div className="my-3 bg-red-500/20 border border-red-400/40 rounded-2xl px-5 py-3 flex items-center justify-between text-sm text-red-100">
          <span>⚠️ Falha temporária ao atualizar os dados: {erroCarregamento}</span>
          <button
            onClick={() => void fetchTudo()}
            className="px-3 py-1 bg-red-500/30 hover:bg-red-500/50 rounded-lg text-xs font-bold uppercase"
          >
            Tentar agora
          </button>
        </div>
      )}

      {/* ── CONTEÚDO PRINCIPAL ── */}
      <main className="flex-1 flex flex-col justify-center py-6">
        {tela === 'quorum' ? (
          /* ═══════════════════════════════════════════════════════════
             TELA 1 — QUÓRUM MINISTERIAL
             ═══════════════════════════════════════════════════════════ */
          !destaques?.sessao_vigente ? (
            <div className="bg-white/10 border border-white/15 rounded-3xl p-10 md:p-14 text-center max-w-4xl mx-auto">
              <div className="text-5xl mb-4">🏛️</div>
              <h2 className="text-3xl md:text-4xl font-extrabold mb-3">Nenhuma Sessão Plenária Vigente</h2>
              <p className="text-white/75 text-base md:text-lg max-w-2xl mx-auto">
                Os indicadores de quórum ministerial serão exibidos assim que houver uma sessão plenária com registros
                oficiais de presença.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Indicador Principal + Sessão Vigente */}
              <div className="bg-white/10 backdrop-blur-sm border border-white/15 rounded-3xl p-7 md:p-10">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                  <span className="text-sm md:text-base font-bold uppercase tracking-widest text-emerald-300">
                    Ministros Presentes na Sessão Vigente
                  </span>
                  <span className="px-4 py-1.5 rounded-full bg-white/15 text-xs md:text-sm font-bold uppercase tracking-wider">
                    Sessão Vigente: {destaques.sessao_vigente.label} ({destaques.sessao_vigente.data_br})
                  </span>
                </div>

                <div className="flex flex-wrap items-end justify-between gap-6">
                  <div className="flex items-baseline gap-4">
                    <span className="text-7xl md:text-9xl font-black tabular-nums leading-none text-emerald-300">
                      {fmtNum(destaques.ministros_presentes_vigente)}
                    </span>
                    <span className="text-2xl md:text-4xl font-bold text-white/60">
                      / {fmtNum(destaques.ministros_elegiveis)} elegíveis
                    </span>
                  </div>

                  <div className="text-right">
                    <div className="text-5xl md:text-7xl font-black tabular-nums leading-none text-white">
                      {destaques.percentual_presenca_vigente.toFixed(1)}%
                    </div>
                    <div className="text-xs md:text-sm uppercase tracking-widest text-white/65 mt-1">
                      Presença Ministerial
                    </div>
                  </div>
                </div>

                {/* Barra de Progresso */}
                <div className="w-full h-5 bg-white/10 rounded-full overflow-hidden mt-6">
                  <div
                    className="h-full rounded-full transition-all duration-700 bg-gradient-to-r from-emerald-400 to-teal-300"
                    style={{ width: `${Math.min(100, Math.max(0, destaques.percentual_presenca_vigente))}%` }}
                  />
                </div>
              </div>

              {/* Cards Secundários do Quórum */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 md:gap-5">
                <div className="bg-white/10 border border-white/10 rounded-2xl p-5 md:p-6">
                  <div className="text-xs md:text-sm uppercase tracking-wider text-white/70 font-semibold">
                    Pastores Presidentes
                  </div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-sky-300">
                    {fmtNum(destaques.pastores_presidentes_presentes)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Presentes na sessão</div>
                </div>

                <div className="bg-white/10 border border-white/10 rounded-2xl p-5 md:p-6">
                  <div className="text-xs md:text-sm uppercase tracking-wider text-white/70 font-semibold">
                    Pastores Auxiliares
                  </div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-indigo-300">
                    {fmtNum(destaques.pastores_auxiliares_presentes)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Presentes na sessão</div>
                </div>

                <div className="bg-white/10 border border-white/10 rounded-2xl p-5 md:p-6">
                  <div className="text-xs md:text-sm uppercase tracking-wider text-white/70 font-semibold">
                    Pastores Jubilados
                  </div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-amber-300">
                    {fmtNum(destaques.pastores_jubilados_presentes)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Presentes na sessão</div>
                </div>

                <div className="bg-white/10 border border-white/10 rounded-2xl p-5 md:p-6">
                  <div className="text-xs md:text-sm uppercase tracking-wider text-white/70 font-semibold">
                    Ministros Elegíveis
                  </div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-white">
                    {fmtNum(destaques.ministros_elegiveis)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Total inscrito ao quórum</div>
                </div>

                <div className="bg-white/10 border border-white/10 rounded-2xl p-5 md:p-6">
                  <div className="text-xs md:text-sm uppercase tracking-wider text-white/70 font-semibold">
                    Ministros Ausentes
                  </div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-rose-300">
                    {fmtNum(destaques.ministros_ausentes_vigente)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Na sessão vigente</div>
                </div>
              </div>
            </div>
          )
        ) : (
          /* ═══════════════════════════════════════════════════════════
             TELA 2 — MÉTRICAS GERAIS DO EVENTO
             ═══════════════════════════════════════════════════════════ */
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-5 md:gap-6">
            <div className="bg-white/10 border border-white/15 rounded-3xl p-6 md:p-8">
              <div className="text-xs md:text-sm uppercase tracking-widest text-white/70 font-bold">
                Inscritos Efetivados Únicos
              </div>
              <div className="text-5xl md:text-6xl font-black tabular-nums mt-3 text-white">
                {fmtNum(cards?.inscritos_efetivados_unicos)}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-3xl p-6 md:p-8">
              <div className="text-xs md:text-sm uppercase tracking-widest text-white/70 font-bold">
                Participantes Credenciados
              </div>
              <div className="text-5xl md:text-6xl font-black tabular-nums mt-3 text-emerald-300">
                {fmtNum(cards?.credenciados)}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-3xl p-6 md:p-8">
              <div className="text-xs md:text-sm uppercase tracking-widest text-white/70 font-bold">
                Únicos nas Plenárias
              </div>
              <div className="text-5xl md:text-6xl font-black tabular-nums mt-3 text-sky-300">
                {fmtNum(cards?.plenaria_participantes_unicos)}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-3xl p-6 md:p-8">
              <div className="text-xs md:text-sm uppercase tracking-widest text-white/70 font-bold">
                Check-ins nas Plenárias
              </div>
              <div className="text-5xl md:text-6xl font-black tabular-nums mt-3 text-indigo-300">
                {fmtNum(cards?.plenaria_checkins_acumulados)}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-3xl p-6 md:p-8">
              <div className="text-xs md:text-sm uppercase tracking-widest text-white/70 font-bold">
                Refeições Servidas (Total)
              </div>
              <div className="text-5xl md:text-6xl font-black tabular-nums mt-3 text-amber-300">
                {fmtNum(refeicoesTotal)}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-3xl p-6 md:p-8">
              <div className="text-xs md:text-sm uppercase tracking-widest text-white/70 font-bold">
                Refeições Servidas Hoje
              </div>
              <div className="text-5xl md:text-6xl font-black tabular-nums mt-3 text-orange-300">
                {fmtNum(refeicoesHoje)}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-3xl p-6 md:p-8">
              <div className="text-xs md:text-sm uppercase tracking-widest text-white/70 font-bold">
                Check-ins de Hospedagem
              </div>
              <div className="text-5xl md:text-6xl font-black tabular-nums mt-3 text-teal-300">
                {fmtNum(cards?.hospedagem_checkins)}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-3xl p-6 md:p-8">
              <div className="text-xs md:text-sm uppercase tracking-widest text-white/70 font-bold">
                Equipe de Apoio
              </div>
              <div className="text-5xl md:text-6xl font-black tabular-nums mt-3 text-purple-300">
                {fmtNum(cards?.equipe_apoio)}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ── RODAPÉ ── */}
      <footer className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/45 border-t border-white/10 pt-3">
        <span>SISCOMIEADEPA · Display Ao Vivo Oficial</span>
        <span>
          {ultimaAtu
            ? `Última atualização: ${ultimaAtu.toLocaleTimeString('pt-BR')}`
            : 'Aguardando sincronização...'}
        </span>
      </footer>
    </div>
  );
}
