'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'next/navigation';
import { Users, BarChart3, Loader2 } from 'lucide-react';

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
}

type TelaDisplay = 'quorum' | 'metricas';

const fmtNum = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR');
const fmtDataBr = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '—');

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
  const [dataSelecionada, setDataSelecionada] = useState<string>(hojeBelemInicial);
  const [dados, setDados] = useState<DisplayPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [erroCarregamento, setErroCarregamento] = useState<string | null>(null);
  const [agora, setAgora] = useState(new Date());
  const [ultimaAtu, setUltimaAtu] = useState<Date | null>(null);

  const activeControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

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

  const fetchTudo = useCallback(
    async (targetDate: string, silent = false) => {
      if (!id) return;

      if (!silent) {
        setLoading(true);
        setDados(null);
      }

      if (activeControllerRef.current) {
        activeControllerRef.current.abort('Nova consulta iniciada');
      }
      const controller = new AbortController();
      activeControllerRef.current = controller;
      const seq = ++requestSeqRef.current;

      const timeoutId = setTimeout(() => controller.abort('Timeout de conexão'), 25000);
      try {
        const res = await fetch(`/api/public/eventos/${id}/display?data=${encodeURIComponent(targetDate)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as DisplayPayload;
        if (seq !== requestSeqRef.current) return;
        setDados(json);
        setErroCarregamento(null);
        setUltimaAtu(new Date());
      } catch (err) {
        if (controller.signal.aborted && err === 'Nova consulta iniciada') return;
        if (seq !== requestSeqRef.current) return;
        const msg = err instanceof Error ? err.message : String(err || 'Falha de conexão');
        if (msg.includes('Nova consulta')) return;
        setErroCarregamento(msg);
      } finally {
        clearTimeout(timeoutId);
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [id]
  );

  // Consulta imediata ao montar ou trocar data + atualização automática silenciosa a cada 15s
  useEffect(() => {
    if (!id) return;
    void fetchTudo(dataSelecionada, false);
    const t = setInterval(() => {
      void fetchTudo(dataSelecionada, true);
    }, 15000);
    return () => {
      clearInterval(t);
      if (activeControllerRef.current) {
        activeControllerRef.current.abort('Nova consulta iniciada');
      }
    };
  }, [id, dataSelecionada, fetchTudo]);

  const evento = dados?.evento;
  const destaques = dados?.quorum_ministerial?.destaques;
  const publicos = dados?.metricas_gerais_publicos;
  const conectado = !erroCarregamento && ultimaAtu !== null;
  const datasDisponiveis = dados?.datas_disponiveis ?? [dataSelecionada];

  const pct = Math.min(100, Math.max(0, destaques?.percentual_presenca_vigente ?? 0));
  const ringRadius = 78;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (pct / 100) * ringCircumference;

  const horaBelem = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Belem',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(agora);

  return (
    <div className="min-h-screen lg:h-screen w-screen bg-[#061121] bg-[radial-gradient(ellipse_at_top,#0d2240_0%,#061121_72%)] text-white flex flex-col justify-between overflow-x-hidden lg:overflow-hidden select-none">
      {/* ── CABEÇALHO INSTITUCIONAL ── */}
      <header className="w-full px-6 lg:px-12 pt-5 pb-4 border-b border-[#D4AF37]/25 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="h-10 w-1.5 bg-[#D4AF37] rounded-full shrink-0" />
          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-[0.28em] text-[#D4AF37] uppercase">
              COMIEADEPA · PAINEL OFICIAL
            </p>
            <h1 className="text-xl lg:text-2xl font-extrabold tracking-tight text-white truncate">
              {evento?.nome ?? '126ª AGO — Assembleia Geral Ordinária'}
            </h1>
          </div>
        </div>

        {/* Controles: Data de Referência + Navegação Manual + Relógio */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-[#0B1E3B]/90 border border-[#D4AF37]/40 rounded-lg px-3 py-1.5">
            <span className="text-[11px] font-bold tracking-widest text-[#D4AF37] uppercase">
              Data
            </span>
            <select
              aria-label="Selecionar data de referência"
              value={dataSelecionada}
              onChange={e => setDataSelecionada(e.target.value)}
              className="bg-transparent text-white font-bold text-sm lg:text-base focus:outline-none cursor-pointer tabular-nums"
            >
              {datasDisponiveis.map(d => (
                <option key={d} value={d} className="bg-[#061121] text-white">
                  {fmtDataBr(d)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center bg-[#0B1E3B]/80 border border-white/15 rounded-lg p-1">
            <button
              type="button"
              onClick={() => selecionarTela('quorum')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold tracking-wider uppercase transition ${
                tela === 'quorum'
                  ? 'bg-[#D4AF37] text-[#061121]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Quórum
            </button>
            <button
              type="button"
              onClick={() => selecionarTela('metricas')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold tracking-wider uppercase transition ${
                tela === 'metricas'
                  ? 'bg-[#D4AF37] text-[#061121]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Métricas Gerais
            </button>
          </div>

          <div className="flex items-center gap-2.5 pl-2 border-l border-white/15">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                conectado ? 'bg-emerald-400 shadow-[0_0_10px_#34d399]' : 'bg-amber-400'
              }`}
              title={conectado ? 'Conectado' : erroCarregamento || 'Sincronizando'}
            />
            <span className="text-lg lg:text-xl font-bold tracking-widest tabular-nums text-[#E5C158]">
              {horaBelem}
            </span>
          </div>
        </div>
      </header>

      {/* ── CONTEÚDO PRINCIPAL 16:9 ── */}
      <main className="flex-1 w-full px-6 lg:px-14 py-6 flex flex-col justify-center">
        {loading && !dados ? (
          <div className="flex flex-col items-center justify-center gap-4 py-20">
            <Loader2 className="w-12 h-12 text-[#D4AF37] animate-spin" />
            <p className="text-lg font-semibold tracking-[0.2em] uppercase text-[#E5C158]">
              Carregando dados de {fmtDataBr(dataSelecionada)}...
            </p>
          </div>
        ) : tela === 'quorum' ? (
          <div className="w-full max-w-[1600px] mx-auto flex flex-col justify-between gap-8 lg:gap-10">
            {/* Faixa Superior: Data em Destaque + Número Monumental + Indicador Circular */}
            <div className="grid grid-cols-1 lg:grid-cols-12 items-center gap-8">
              <div className="lg:col-span-8 flex flex-col items-center lg:items-start text-center lg:text-left">
                <div className="inline-flex items-center gap-2.5 px-4 py-1 rounded-full border border-[#D4AF37]/50 bg-[#D4AF37]/10 mb-3">
                  <span className="text-xs lg:text-sm font-bold tracking-[0.25em] uppercase text-[#F3D677]">
                    Quórum Ministerial · Referência {fmtDataBr(dados?.data_selecionada || dataSelecionada)}
                  </span>
                </div>

                <p className="text-sm lg:text-base font-bold tracking-[0.3em] uppercase text-slate-300 mt-1">
                  Ministros Presentes
                </p>
                <div className="text-[6.5rem] sm:text-[8.5rem] lg:text-[10.5rem] font-black tracking-tight leading-none tabular-nums text-white mt-1">
                  {fmtNum(destaques?.ministros_presentes_vigente)}
                </div>
              </div>

              {/* Grande Indicador Circular de Percentual */}
              <div className="lg:col-span-4 flex flex-col items-center justify-center">
                <div className="relative w-48 h-48 lg:w-56 lg:h-56 flex items-center justify-center">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 180 180">
                    <circle
                      cx="90"
                      cy="90"
                      r={ringRadius}
                      fill="none"
                      stroke="rgba(212, 175, 55, 0.16)"
                      strokeWidth="12"
                    />
                    <circle
                      cx="90"
                      cy="90"
                      r={ringRadius}
                      fill="none"
                      stroke="#D4AF37"
                      strokeWidth="12"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      className="transition-all duration-700 ease-out"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-4xl lg:text-5xl font-black tabular-nums text-white">
                      {pct.toFixed(1)}%
                    </span>
                    <span className="text-[11px] font-bold tracking-[0.25em] uppercase text-[#E5C158] mt-1">
                      Presença
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Faixa Horizontal: Presidentes, Auxiliares e Jubilados com divisórias elegantes */}
            <div className="border-y border-[#D4AF37]/30 py-6 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#D4AF37]/25">
              <div className="px-6 py-3 sm:py-0 flex flex-col items-center text-center">
                <span className="text-xs lg:text-sm font-bold tracking-[0.25em] uppercase text-[#E5C158]">
                  Pastores Presidentes
                </span>
                <span className="text-5xl lg:text-6xl font-black tabular-nums text-white mt-2">
                  {fmtNum(destaques?.pastores_presidentes_presentes)}
                </span>
              </div>
              <div className="px-6 py-3 sm:py-0 flex flex-col items-center text-center">
                <span className="text-xs lg:text-sm font-bold tracking-[0.25em] uppercase text-[#E5C158]">
                  Pastores Auxiliares
                </span>
                <span className="text-5xl lg:text-6xl font-black tabular-nums text-white mt-2">
                  {fmtNum(destaques?.pastores_auxiliares_presentes)}
                </span>
              </div>
              <div className="px-6 py-3 sm:py-0 flex flex-col items-center text-center">
                <span className="text-xs lg:text-sm font-bold tracking-[0.25em] uppercase text-[#E5C158]">
                  Pastores Jubilados
                </span>
                <span className="text-5xl lg:text-6xl font-black tabular-nums text-white mt-2">
                  {fmtNum(destaques?.pastores_jubilados_presentes)}
                </span>
              </div>
            </div>

            {/* Faixa Inferior: Elegíveis e Ausentes */}
            <div className="grid grid-cols-2 divide-x divide-white/15 max-w-3xl w-full mx-auto">
              <div className="px-6 flex flex-col items-center text-center">
                <span className="text-xs font-bold tracking-[0.25em] uppercase text-slate-400">
                  Ministros Elegíveis
                </span>
                <span className="text-3xl lg:text-4xl font-extrabold tabular-nums text-slate-100 mt-1">
                  {fmtNum(destaques?.ministros_elegiveis)}
                </span>
              </div>
              <div className="px-6 flex flex-col items-center text-center">
                <span className="text-xs font-bold tracking-[0.25em] uppercase text-slate-400">
                  Ausentes na Data
                </span>
                <span className="text-3xl lg:text-4xl font-extrabold tabular-nums text-slate-300 mt-1">
                  {fmtNum(destaques?.ministros_ausentes_vigente)}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* ── PAINEL MÉTRICAS GERAIS (MESMA IDENTIDADE) ── */
          <div className="w-full max-w-[1600px] mx-auto flex flex-col gap-10">
            <div className="flex flex-col items-center text-center">
              <div className="inline-flex items-center gap-2.5 px-4 py-1 rounded-full border border-[#D4AF37]/50 bg-[#D4AF37]/10 mb-2">
                <span className="text-xs lg:text-sm font-bold tracking-[0.25em] uppercase text-[#F3D677]">
                  Métricas Gerais · Referência {fmtDataBr(dados?.data_selecionada || dataSelecionada)}
                </span>
              </div>
              <h2 className="text-2xl lg:text-3xl font-extrabold tracking-tight text-white">
                Públicos da 126ª AGO em Plenária
              </h2>
            </div>

            <div className="border-y border-[#D4AF37]/30 py-8 grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#D4AF37]/25">
              {[
                { titulo: 'Ministros', data: publicos?.ministros },
                { titulo: 'AEMADEPA', data: publicos?.aemadepa },
                { titulo: 'Juventude', data: publicos?.juventude },
              ].map(item => (
                <div key={item.titulo} className="px-6 py-4 md:py-0 flex flex-col items-center text-center">
                  <span className="text-sm font-bold tracking-[0.28em] uppercase text-[#E5C158]">
                    {item.titulo}
                  </span>
                  <div className="text-6xl lg:text-7xl font-black tabular-nums text-white mt-3">
                    {fmtNum(item.data?.checkins_plenaria)}
                  </div>
                  <div className="mt-2 text-lg font-bold tabular-nums text-[#D4AF37]">
                    {(item.data?.percentual ?? 0).toFixed(1)}% de presença
                  </div>
                  <div className="mt-1 text-xs font-semibold tracking-wider uppercase text-slate-400">
                    {fmtNum(item.data?.inscritos_efetivados)} inscritos efetivados
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* ── RODAPÉ DISCRETO ── */}
      <footer className="w-full px-6 lg:px-12 py-3 border-t border-white/10 flex flex-wrap items-center justify-between text-[11px] tracking-wider uppercase text-slate-400">
        <span>SISCOMIEADEPA · Atualização automática a cada 15s</span>
        <span>
          {erroCarregamento
            ? `Aviso: ${erroCarregamento}`
            : ultimaAtu
              ? `Última sincronização: ${ultimaAtu.toLocaleTimeString('pt-BR', { timeZone: 'America/Belem' })}`
              : 'Sincronizando...'}
        </span>
      </footer>
    </div>
  );
}
