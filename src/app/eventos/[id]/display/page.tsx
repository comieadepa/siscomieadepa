'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'next/navigation';
import { Users, BarChart3, Radio, Pause, Play, Sparkles } from 'lucide-react';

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
  data_selecionada?: string;
  hoje_belem?: string;
  datas_disponiveis?: string[];
  quorum_ministerial?: {
    destaques?: QuorumDestaques;
  };
  metricas_gerais_publicos?: {
    ministros: PublicoMetricas;
    aemadepa: PublicoMetricas;
    juventude: PublicoMetricas;
  };
  ultimas_movimentacoes?: Array<{
    id: string;
    hora: string;
    descricao: string;
  }>;
}

type TelaDisplay = 'quorum' | 'metricas';

const fmtNum = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR');

export default function DisplayPage() {
  const params = useParams();
  const id = params?.id as string;

  const hojeBelemInicial = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Belem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const [tela, setTela] = useState<TelaDisplay>('quorum');
  const [autoRotate, setAutoRotate] = useState(true);
  const [dataSelecionada, setDataSelecionada] = useState<string>(hojeBelemInicial);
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

  // Alternância automática entre os painéis (20s)
  useEffect(() => {
    if (!autoRotate) return;
    const t = setInterval(() => {
      setTela(prev => (prev === 'quorum' ? 'metricas' : 'quorum'));
    }, 20000);
    return () => clearInterval(t);
  }, [autoRotate]);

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
      const res = await fetch(`/api/public/eventos/${id}/display?data=${encodeURIComponent(dataSelecionada)}`, {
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
  }, [id, dataSelecionada]);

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
  const hojeBelem = dados?.hoje_belem || hojeBelemInicial;
  const isHoje = dataSelecionada === hojeBelem;
  const datasDisponiveis = dados?.datas_disponiveis?.length ? dados.datas_disponiveis : [hojeBelem];

  if (loading && !dados) {
    return (
      <div className="h-screen w-screen bg-[#041B36] flex items-center justify-center text-white">
        <div className="text-center">
          <div className="w-14 h-14 border-4 border-white/20 border-t-sky-400 rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white/75 text-base tracking-wide">Carregando indicadores...</p>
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
      className="h-screen w-screen bg-[#041B36] text-white flex flex-col justify-between px-5 py-3.5 md:px-8 md:py-4 select-none overflow-hidden"
      style={{
        backgroundImage: 'radial-gradient(ellipse at top center, rgba(20, 82, 150, 0.28) 0%, transparent 70%)',
      }}
    >
      <style>{`
        @keyframes displayTicker {
          0% { transform: translateX(0%); }
          100% { transform: translateX(-50%); }
        }
        .animate-display-ticker {
          display: inline-flex;
          white-space: nowrap;
          animation: displayTicker 32s linear infinite;
        }
      `}</style>

      {/* ── CABEÇALHO ── */}
      <header className="shrink-0 space-y-2.5">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-2.5">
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
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold tracking-tight truncate uppercase">
                {evento?.nome || '126ª AGO DA COMIEADEPA'}
              </h1>
              {(evento?.local || evento?.cidade) && (
                <p className="text-[11px] md:text-xs text-white/60 truncate">
                  {[evento.local, evento.cidade].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span
              className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded-full ${
                !conectado
                  ? 'bg-red-500/20 text-red-300 border border-red-400/30'
                  : isHoje
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  !conectado ? 'bg-red-400' : isHoje ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {!conectado ? 'DESCONECTADO' : isHoje ? 'AO VIVO' : 'HISTÓRICO'}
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

        {/* Barra de Navegação entre Painéis + Seletor de Datas + Alternância Automática */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <div className="inline-flex items-center bg-[#07264A] border border-white/15 rounded-full p-1 gap-1">
            <button
              type="button"
              onClick={() => selecionarTela('quorum')}
              className={`inline-flex items-center gap-2 px-4 py-1 rounded-full text-xs font-bold uppercase tracking-wider transition cursor-pointer ${
                tela === 'quorum'
                  ? 'bg-gradient-to-r from-[#0EA5E9] to-[#0284C7] text-white shadow-md'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Quórum Ministerial</span>
            </button>
            <button
              type="button"
              onClick={() => selecionarTela('metricas')}
              className={`inline-flex items-center gap-2 px-4 py-1 rounded-full text-xs font-bold uppercase tracking-wider transition cursor-pointer ${
                tela === 'metricas'
                  ? 'bg-gradient-to-r from-[#0EA5E9] to-[#0284C7] text-white shadow-md'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Métricas Gerais</span>
            </button>
          </div>

          <div className="inline-flex items-center gap-2 bg-[#07264A] border border-white/15 rounded-full px-3 py-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Data:</span>
            <select
              value={dataSelecionada}
              onChange={e => setDataSelecionada(e.target.value)}
              className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
            >
              {datasDisponiveis.map(d => (
                <option key={d} value={d} className="bg-[#041B36] text-white">
                  {d.split('-').reverse().join('/')}
                  {d === hojeBelem ? ' (Hoje)' : ''}
                </option>
              ))}
            </select>
          </div>

          {!isHoje && (
            <button
              type="button"
              onClick={() => setDataSelecionada(hojeBelem)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-[11px] font-bold uppercase tracking-wider text-amber-200 transition cursor-pointer"
            >
              Voltar para hoje
            </button>
          )}

          <button
            type="button"
            onClick={() => setAutoRotate(v => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#07264A] border border-white/15 text-[11px] font-bold uppercase tracking-wider text-white/75 hover:text-white transition cursor-pointer"
            title={autoRotate ? 'Pausar alternância automática' : 'Ativar alternância automática'}
          >
            {autoRotate ? <Pause className="w-3 h-3 text-emerald-400" /> : <Play className="w-3 h-3 text-amber-400" />}
            <span>{autoRotate ? 'Auto 20s' : 'Manual'}</span>
          </button>
        </div>
      </header>

      {/* ── ALERTA DE ERRO DE API ── */}
      {erroCarregamento && (
        <div className="my-1.5 bg-red-500/20 border border-red-400/40 rounded-xl px-4 py-1.5 flex items-center justify-between text-xs text-red-100 shrink-0">
          <span>⚠️ Falha temporária ao sincronizar ({erroCarregamento}). Exibindo último estado válido.</span>
          <button
            type="button"
            onClick={() => void fetchTudo()}
            className="px-3 py-0.5 bg-red-500/30 hover:bg-red-500/50 rounded-lg text-[11px] font-bold uppercase"
          >
            Tentar agora
          </button>
        </div>
      )}

      {/* ── ÁREA CENTRAL + LATERAL ── */}
      <main className="flex-1 min-h-0 py-3 grid grid-cols-12 gap-4">
        {/* Área Central de Destaque (9 colunas) */}
        <section className="col-span-12 lg:col-span-9 min-h-0 flex flex-col justify-center transition-all duration-500">
          {tela === 'quorum' ? (
            !destaques?.sessao_vigente ? (
              <div className="bg-[#07264A]/90 border border-white/15 rounded-3xl p-10 text-center">
                <h2 className="text-3xl font-extrabold mb-2">Nenhuma Sessão Plenária Vigente</h2>
                <p className="text-white/75 text-base">
                  Os indicadores de quórum ministerial serão exibidos assim que houver uma sessão plenária com registros oficiais.
                </p>
              </div>
            ) : (
              <div className="h-full flex flex-col justify-between gap-3">
                <div className="flex-1 bg-[#07264A]/90 border border-white/15 rounded-3xl p-6 md:p-7 flex flex-col justify-center">
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                    <span className="text-xs md:text-sm font-bold uppercase tracking-widest text-emerald-300">
                      Ministros Presentes na Sessão Vigente
                    </span>
                    <span className="px-3.5 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-bold uppercase tracking-wider">
                      {destaques.sessao_vigente.label}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-end justify-between gap-6">
                    <div className="flex items-baseline gap-3">
                      <span className="text-6xl md:text-8xl font-black tabular-nums leading-none text-emerald-300">
                        {fmtNum(destaques.ministros_presentes_vigente)}
                      </span>
                      <span className="text-xl md:text-3xl font-bold text-white/60">
                        / {fmtNum(destaques.ministros_elegiveis)} elegíveis
                      </span>
                    </div>

                    <div className="text-right">
                      <div className="text-5xl md:text-7xl font-black tabular-nums leading-none text-[#34D399]">
                        {destaques.percentual_presenca_vigente.toFixed(1).replace('.', ',')}%
                      </div>
                      <div className="text-xs uppercase tracking-widest text-white/65 mt-1">Presença Ministerial</div>
                    </div>
                  </div>

                  <div className="w-full h-3.5 bg-white/10 rounded-full overflow-hidden mt-4">
                    <div
                      className="h-full rounded-full transition-all duration-700 bg-gradient-to-r from-[#22C55E] to-[#4ADE80]"
                      style={{ width: `${Math.min(100, Math.max(0, destaques.percentual_presenca_vigente))}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 shrink-0">
                  <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] uppercase tracking-wider text-white/70 font-bold">Presidentes</div>
                    <div className="text-3xl md:text-4xl font-black tabular-nums mt-1 text-sky-300">
                      {fmtNum(destaques.pastores_presidentes_presentes)}
                    </div>
                  </div>
                  <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] uppercase tracking-wider text-white/70 font-bold">Auxiliares</div>
                    <div className="text-3xl md:text-4xl font-black tabular-nums mt-1 text-indigo-300">
                      {fmtNum(destaques.pastores_auxiliares_presentes)}
                    </div>
                  </div>
                  <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] uppercase tracking-wider text-white/70 font-bold">Jubilados</div>
                    <div className="text-3xl md:text-4xl font-black tabular-nums mt-1 text-amber-300">
                      {fmtNum(destaques.pastores_jubilados_presentes)}
                    </div>
                  </div>
                  <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] uppercase tracking-wider text-white/70 font-bold">Elegíveis</div>
                    <div className="text-3xl md:text-4xl font-black tabular-nums mt-1 text-white">
                      {fmtNum(destaques.ministros_elegiveis)}
                    </div>
                  </div>
                  <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] uppercase tracking-wider text-white/70 font-bold">Ausentes</div>
                    <div className="text-3xl md:text-4xl font-black tabular-nums mt-1 text-rose-300">
                      {fmtNum(destaques.ministros_ausentes_vigente)}
                    </div>
                  </div>
                </div>
              </div>
            )
          ) : (
            <div className="h-full flex flex-col justify-between gap-3">
              {linhasMetricas.map(linha => {
                const pct = linha.dados?.percentual ?? 0;
                return (
                  <div
                    key={linha.titulo}
                    className="flex-1 bg-[#07264A]/90 border border-white/15 rounded-2xl overflow-hidden grid grid-cols-12 items-stretch"
                  >
                    <div className={`col-span-4 ${linha.badgeBg} px-5 flex items-center gap-3`}>
                      <Users className="w-7 h-7 md:w-9 md:h-9 text-white shrink-0" />
                      <div className="h-8 w-px bg-white/25 shrink-0" />
                      <span className="text-base md:text-xl lg:text-2xl font-extrabold uppercase tracking-tight leading-tight">
                        {linha.titulo}
                      </span>
                    </div>

                    <div className="col-span-3 flex flex-col items-center justify-center px-3 border-r border-white/10">
                      <span className="text-[10px] md:text-xs font-bold uppercase tracking-widest text-white/65">
                        Inscritos Efetivados
                      </span>
                      <span className="text-3xl md:text-5xl font-black tabular-nums mt-1 text-white">
                        {linha.dados ? fmtNum(linha.dados.inscritos_efetivados) : '—'}
                      </span>
                    </div>

                    <div className="col-span-3 flex flex-col items-center justify-center px-3 border-r border-white/10">
                      <span className="text-[10px] md:text-xs font-bold uppercase tracking-widest text-white/65">
                        Check-ins na Plenária
                      </span>
                      <span className="text-3xl md:text-5xl font-black tabular-nums mt-1 text-white">
                        {linha.dados ? fmtNum(linha.dados.checkins_plenaria) : '—'}
                      </span>
                    </div>

                    <div className="col-span-2 flex flex-col items-center justify-center px-4">
                      <span className="text-[10px] md:text-xs font-bold uppercase tracking-widest text-white/65">
                        Presença
                      </span>
                      <span className="text-2xl md:text-4xl font-black tabular-nums mt-1 text-[#4ADE80]">
                        {linha.dados ? `${pct.toFixed(1).replace('.', ',')}%` : '—'}
                      </span>
                      <div className="w-full max-w-[160px] h-2 bg-white/15 rounded-full overflow-hidden mt-1.5">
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
        </section>

        {/* Área Lateral: Painel Operacional & Avisos (3 colunas) */}
        <aside className="hidden lg:flex lg:col-span-3 flex-col justify-between gap-3 min-h-0">
          <div className="bg-[#07264A]/90 border border-white/15 rounded-2xl p-5 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-sky-300 mb-3">
                <Radio className="w-4 h-4" />
                <span>Status da Sessão</span>
              </div>
              <div className="space-y-2.5 text-sm">
                <div className="bg-white/5 rounded-xl p-3 border border-white/10">
                  <div className="text-[11px] uppercase text-white/55 font-bold">Sessão Atual</div>
                  <div className="font-bold text-white mt-0.5">
                    {destaques?.sessao_vigente?.label || 'Aguardando registros'}
                  </div>
                </div>
                <div className="bg-white/5 rounded-xl p-3 border border-white/10">
                  <div className="text-[11px] uppercase text-white/55 font-bold">Painel Ativo</div>
                  <div className="font-bold text-emerald-300 mt-0.5">
                    {tela === 'quorum' ? 'Quórum Ministerial' : 'Métricas Gerais'}
                  </div>
                </div>
                <div className="bg-white/5 rounded-xl p-3 border border-white/10">
                  <div className="text-[11px] uppercase text-white/55 font-bold mb-1.5">Últimas Movimentações</div>
                  {dados?.ultimas_movimentacoes && dados.ultimas_movimentacoes.length > 0 ? (
                    <div className="space-y-1.5">
                      {dados.ultimas_movimentacoes.slice(0, 4).map(m => (
                        <div key={m.id} className="flex items-center justify-between text-xs">
                          <span className="text-emerald-300 font-medium truncate">{m.descricao}</span>
                          <span className="font-mono text-white/70 shrink-0 ml-2">{m.hora}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs text-white/50">Sem movimentações recentes</div>
                  )}
                </div>
              </div>
            </div>

            <div className="bg-sky-500/10 border border-sky-400/20 rounded-xl p-3.5 text-xs text-sky-100/90">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-sky-300 mb-1">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Informação</span>
              </div>
              Dados apurados em tempo real a partir dos registros oficiais de credenciamento e plenárias.
            </div>
          </div>
        </aside>
      </main>

      {/* ── RODAPÉ COM FAIXA ANIMADA DE COMUNICADOS ── */}
      <footer className="shrink-0 bg-[#07264A] border border-white/15 rounded-xl px-4 py-2 flex items-center justify-between gap-4 overflow-hidden">
        <span className="text-xs font-extrabold uppercase tracking-wider text-sky-300 shrink-0">
          SISCOMIEADEPA | 126ª AGO
        </span>
        <div className="flex-1 overflow-hidden">
          <div className="animate-display-ticker text-xs text-white/85 font-medium gap-12">
            <span>• Bem-vindos à 126ª AGO da COMIEADEPA •</span>
            <span>• Mantenha sua credencial visível ao acessar as plenárias •</span>
            <span>• Atualização automática em tempo real •</span>
            <span>• Bem-vindos à 126ª AGO da COMIEADEPA •</span>
            <span>• Mantenha sua credencial visível ao acessar as plenárias •</span>
            <span>• Atualização automática em tempo real •</span>
          </div>
        </div>
        <span className="text-[11px] text-white/55 font-mono shrink-0">
          {ultimaAtu ? `Sinc: ${ultimaAtu.toLocaleTimeString('pt-BR')}` : 'Sincronizando...'}
        </span>
      </footer>
    </div>
  );
}
