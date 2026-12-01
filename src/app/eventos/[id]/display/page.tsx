'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'next/navigation';
import { Users, BarChart3, RefreshCw } from 'lucide-react';

interface Evento {
  id: string;
  nome: string;
  departamento: string;
  data_inicio: string;
  data_fim: string;
  local: string | null;
  cidade: string | null;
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

interface PublicoMetricas {
  inscritos_efetivados: number;
  checkins_plenaria: number;
  percentual: number;
}

interface DisplayPayload {
  evento?: Evento;
  quorum_ministerial?: {
    destaques?: QuorumDestaques;
  };
  metricas_gerais_publicos?: {
    ministros: PublicoMetricas;
    aemadepa: PublicoMetricas;
    juventude: PublicoMetricas;
  };
}

type TelaDisplay = 'quorum' | 'metricas';

const fmtNum = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR');

export default function DisplayPage() {
  const params = useParams();
  const id = params?.id as string;

  const [tela, setTela] = useState<TelaDisplay>('quorum');
  const [dados, setDados] = useState<DisplayPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [erroCarregamento, setErroCarregamento] = useState<string | null>(null);
  const [agora, setAgora] = useState(new Date());
  const [ultimaAtu, setUltimaAtu] = useState<Date | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!id || typeof window === 'undefined') return;
    const saved = window.localStorage.getItem(`display_tela_${id}`);
    if (saved === 'quorum' || saved === 'metricas') {
      setTela(saved);
    }
  }, [id]);

  const selecionarTela = (next: TelaDisplay) => {
    setTela(next);
    if (id && typeof window !== 'undefined') {
      window.localStorage.setItem(`display_tela_${id}`, next);
    }
  };

  useEffect(() => {
    const t = setInterval(() => setAgora(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const fetchTudo = useCallback(async () => {
    if (!id || inFlightRef.current) return;
    inFlightRef.current = true;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort('Timeout de conexão'), 25000);
    try {
      const res = await fetch(`/api/public/eventos/${id}/display`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as DisplayPayload;
      setDados(json);
      setErroCarregamento(null);
      setUltimaAtu(new Date());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'Falha de conexão');
      setErroCarregamento(msg);
    } finally {
      clearTimeout(timeoutId);
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!id) return;
    void fetchTudo();
    const t = setInterval(() => {
      void fetchTudo();
    }, 15000);
    return () => clearInterval(t);
  }, [id, fetchTudo]);

  const evento = dados?.evento;
  const destaques = dados?.quorum_ministerial?.destaques;
  const publicos = dados?.metricas_gerais_publicos;
  const conectado = !erroCarregamento && ultimaAtu !== null;

  if (loading && !dados) {
    return (
      <div className="h-screen w-screen bg-[#041B36] flex items-center justify-center text-white">
        <div className="text-center">
          <div className="w-14 h-14 border-4 border-white/20 border-t-sky-400 rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white/75 text-base tracking-wide">Carregando Display Ao Vivo...</p>
        </div>
      </div>
    );
  }

  const linhasMetricas = [
    {
      titulo: 'MINISTROS',
      dados: publicos?.ministros,
      badgeBg: 'bg-gradient-to-r from-[#0B4F9C] to-[#0A3E7A]',
    },
    {
      titulo: 'AEMADEPA',
      dados: publicos?.aemadepa,
      badgeBg: 'bg-gradient-to-r from-[#6A238A] to-[#4E1868]',
    },
    {
      titulo: 'JUVENTUDE COMIEADEPA',
      dados: publicos?.juventude,
      badgeBg: 'bg-gradient-to-r from-[#B8860B] to-[#8F6504]',
    },
  ];

  return (
    <div
      className="h-screen w-screen bg-[#041B36] text-white flex flex-col justify-between px-6 py-4 md:px-10 md:py-5 select-none overflow-hidden"
      style={{
        backgroundImage: 'radial-gradient(ellipse at top center, rgba(20, 82, 150, 0.28) 0%, transparent 70%)',
      }}
    >
      {/* ── CABEÇALHO ── */}
      <header className="shrink-0 space-y-3">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3">
          <div className="flex items-center gap-4 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-comieadepa.png"
              alt="COMIEADEPA"
              className="h-10 md:h-12 w-auto object-contain shrink-0"
              onError={e => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
            <div className="h-8 w-px bg-white/20 hidden sm:block" />
            <h1 className="text-xl sm:text-2xl md:text-4xl font-extrabold tracking-tight truncate uppercase">
              {evento?.nome || '126ª AGO DA COMIEADEPA'}
            </h1>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span
              className={`flex items-center gap-2 text-xs md:text-sm font-bold uppercase tracking-wider px-3.5 py-1.5 rounded-full ${
                conectado
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                  : 'bg-red-500/20 text-red-300 border border-red-400/30'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  conectado ? 'bg-emerald-400 animate-pulse' : 'bg-red-400'
                }`}
              />
              {conectado ? 'AO VIVO' : 'DESCONECTADO'}
            </span>

            <div className="text-right">
              <div className="text-2xl md:text-4xl font-mono font-bold tracking-tight tabular-nums leading-none">
                {agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </div>
              <div className="text-white/60 text-[11px] md:text-xs mt-0.5 capitalize">
                {agora.toLocaleDateString('pt-BR', {
                  weekday: 'long',
                  day: '2-digit',
                  month: 'long',
                  year: 'numeric',
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Seletor de Telas Centralizado */}
        <div className="flex justify-center">
          <div className="inline-flex items-center bg-[#07264A] border border-white/15 rounded-full p-1 gap-1">
            <button
              type="button"
              onClick={() => selecionarTela('quorum')}
              className={`inline-flex items-center gap-2 px-5 py-1.5 rounded-full text-xs md:text-sm font-bold uppercase tracking-wider transition cursor-pointer ${
                tela === 'quorum'
                  ? 'bg-gradient-to-r from-[#0EA5E9] to-[#0284C7] text-white shadow-md'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Quórum Ministerial</span>
            </button>
            <button
              type="button"
              onClick={() => selecionarTela('metricas')}
              className={`inline-flex items-center gap-2 px-5 py-1.5 rounded-full text-xs md:text-sm font-bold uppercase tracking-wider transition cursor-pointer ${
                tela === 'metricas'
                  ? 'bg-gradient-to-r from-[#0EA5E9] to-[#0284C7] text-white shadow-md'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Métricas Gerais</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── ALERTA DE ERRO DE API ── */}
      {erroCarregamento && (
        <div className="my-2 bg-red-500/20 border border-red-400/40 rounded-xl px-4 py-2 flex items-center justify-between text-xs md:text-sm text-red-100 shrink-0">
          <span>⚠️ Falha temporária ao sincronizar indicadores ({erroCarregamento}). Exibindo último estado válido.</span>
          <button
            type="button"
            onClick={() => void fetchTudo()}
            className="px-3 py-1 bg-red-500/30 hover:bg-red-500/50 rounded-lg text-xs font-bold uppercase"
          >
            Tentar agora
          </button>
        </div>
      )}

      {/* ── CONTEÚDO PRINCIPAL (16:9 SEM ROLAGEM) ── */}
      <main className="flex-1 min-h-0 py-4 flex flex-col justify-center">
        {tela === 'quorum' ? (
          !destaques?.sessao_vigente ? (
            <div className="bg-[#07264A]/90 border border-white/15 rounded-3xl p-10 text-center max-w-4xl mx-auto">
              <h2 className="text-3xl md:text-4xl font-extrabold mb-3">Nenhuma Sessão Plenária Vigente</h2>
              <p className="text-white/75 text-base md:text-lg">
                Os indicadores de quórum ministerial serão exibidos assim que houver uma sessão plenária com registros oficiais de presença.
              </p>
            </div>
          ) : (
            <div className="h-full flex flex-col justify-between gap-4">
              {/* Indicador Principal */}
              <div className="flex-1 bg-[#07264A]/90 border border-white/15 rounded-3xl p-6 md:p-8 flex flex-col justify-center">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <span className="text-sm md:text-base font-bold uppercase tracking-widest text-emerald-300">
                    Ministros Presentes na Sessão Vigente
                  </span>
                  <span className="px-4 py-1 rounded-full bg-white/10 border border-white/15 text-xs md:text-sm font-bold uppercase tracking-wider">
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
                    <div className="text-5xl md:text-7xl font-black tabular-nums leading-none text-[#34D399]">
                      {destaques.percentual_presenca_vigente.toFixed(1).replace('.', ',')}%
                    </div>
                    <div className="text-xs md:text-sm uppercase tracking-widest text-white/65 mt-1">
                      Presença Ministerial
                    </div>
                  </div>
                </div>

                <div className="w-full h-4 bg-white/10 rounded-full overflow-hidden mt-5">
                  <div
                    className="h-full rounded-full transition-all duration-700 bg-gradient-to-r from-[#22C55E] to-[#4ADE80]"
                    style={{ width: `${Math.min(100, Math.max(0, destaques.percentual_presenca_vigente))}%` }}
                  />
                </div>
              </div>

              {/* 5 Cards Ministeriais */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 shrink-0">
                <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-5">
                  <div className="text-xs uppercase tracking-wider text-white/70 font-bold">Pastores Presidentes</div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-sky-300">
                    {fmtNum(destaques.pastores_presidentes_presentes)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Presentes na sessão</div>
                </div>

                <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-5">
                  <div className="text-xs uppercase tracking-wider text-white/70 font-bold">Pastores Auxiliares</div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-indigo-300">
                    {fmtNum(destaques.pastores_auxiliares_presentes)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Presentes na sessão</div>
                </div>

                <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-5">
                  <div className="text-xs uppercase tracking-wider text-white/70 font-bold">Pastores Jubilados</div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-amber-300">
                    {fmtNum(destaques.pastores_jubilados_presentes)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Presentes na sessão</div>
                </div>

                <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-5">
                  <div className="text-xs uppercase tracking-wider text-white/70 font-bold">Ministros Elegíveis</div>
                  <div className="text-4xl md:text-5xl font-black tabular-nums mt-2 text-white">
                    {fmtNum(destaques.ministros_elegiveis)}
                  </div>
                  <div className="text-xs text-white/50 mt-1">Total inscrito ao quórum</div>
                </div>

                <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-5">
                  <div className="text-xs uppercase tracking-wider text-white/70 font-bold">Ministros Ausentes</div>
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
             TELA 2 — MÉTRICAS GERAIS (3 LINHAS HORIZONTAIS)
             ═══════════════════════════════════════════════════════════ */
          <div className="h-full flex flex-col justify-between gap-4">
            {linhasMetricas.map(linha => {
              const pct = linha.dados?.percentual ?? 0;
              return (
                <div
                  key={linha.titulo}
                  className="flex-1 bg-[#07264A]/90 border border-white/15 rounded-2xl overflow-hidden grid grid-cols-12 items-stretch"
                >
                  {/* Coluna 1: Identificação do Público */}
                  <div className={`col-span-4 lg:col-span-3 ${linha.badgeBg} px-6 flex items-center gap-4`}>
                    <Users className="w-8 h-8 md:w-10 md:h-10 text-white shrink-0" />
                    <div className="h-10 w-px bg-white/25 shrink-0" />
                    <span className="text-lg md:text-2xl lg:text-3xl font-extrabold uppercase tracking-tight leading-tight">
                      {linha.titulo}
                    </span>
                  </div>

                  {/* Coluna 2: Inscritos Efetivados */}
                  <div className="col-span-3 lg:col-span-3 flex flex-col items-center justify-center px-4 border-r border-white/10">
                    <span className="text-[11px] md:text-xs font-bold uppercase tracking-widest text-white/65">
                      Inscritos Efetivados
                    </span>
                    <span className="text-4xl md:text-6xl font-black tabular-nums mt-1 text-white">
                      {linha.dados ? fmtNum(linha.dados.inscritos_efetivados) : '—'}
                    </span>
                  </div>

                  {/* Coluna 3: Check-ins na Plenária */}
                  <div className="col-span-3 lg:col-span-3 flex flex-col items-center justify-center px-4 border-r border-white/10">
                    <span className="text-[11px] md:text-xs font-bold uppercase tracking-widest text-white/65">
                      Check-ins na Plenária
                    </span>
                    <span className="text-4xl md:text-6xl font-black tabular-nums mt-1 text-white">
                      {linha.dados ? fmtNum(linha.dados.checkins_plenaria) : '—'}
                    </span>
                  </div>

                  {/* Coluna 4: Presença (%) + Barra */}
                  <div className="col-span-2 lg:col-span-3 flex flex-col items-center justify-center px-6">
                    <span className="text-[11px] md:text-xs font-bold uppercase tracking-widest text-white/65">
                      Presença
                    </span>
                    <span className="text-3xl md:text-5xl font-black tabular-nums mt-1 text-[#4ADE80]">
                      {linha.dados ? `${pct.toFixed(1).replace('.', ',')}%` : '—'}
                    </span>
                    <div className="w-full max-w-[220px] h-2.5 bg-white/15 rounded-full overflow-hidden mt-2">
                      <div
                        className="h-full rounded-full bg-[#4ADE80] transition-all duration-700"
                        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* ── RODAPÉ ── */}
      <footer className="shrink-0 flex flex-wrap items-center justify-between gap-2 text-xs text-white/60 border-t border-white/10 pt-2.5">
        <span className="font-semibold">
          SISCOMIEADEPA <span className="mx-1.5 text-white/30">|</span> Display Ao Vivo da 126ª AGO
        </span>
        <span>
          {ultimaAtu
            ? `Última sincronização: ${ultimaAtu.toLocaleTimeString('pt-BR')}`
            : 'Aguardando sincronização...'}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <RefreshCw className="w-3.5 h-3.5" />
          Atualização automática em tempo real
        </span>
      </footer>
    </div>
  );
}
