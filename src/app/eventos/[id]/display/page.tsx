'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'next/navigation';
import { Users, BarChart3 } from 'lucide-react';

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
    async (targetDate: string) => {
      if (!id) return;

      // Cancela requisição anterior se houver troca de data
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

  // Consulta imediata ao montar ou trocar data + atualização automática a cada 15s
  useEffect(() => {
    if (!id) return;
    void fetchTudo(dataSelecionada);
    const t = setInterval(() => {
      void fetchTudo(dataSelecionada);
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
  const hojeBelem = dados?.hoje_belem || hojeBelemInicial;
  const isHoje = dataSelecionada === hojeBelem;
  const datasDisponiveis = dados?.datas_disponiveis?.length ? dados.datas_disponiveis : [hojeBelem];

  if (loading && !dados) {
    return (
      <div className="h-screen w-screen bg-[#03152B] flex items-center justify-center text-white">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-white/20 border-t-sky-400 rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white/80 text-xl font-bold tracking-wide">Carregando indicadores...</p>
        </div>
      </div>
    );
  }

  const linhasMetricas = [
    {
      titulo: 'MINISTROS',
      dados: publicos?.ministros,
      badgeBg: 'bg-[#0B4F9C]',
    },
    {
      titulo: 'AEMADEPA',
      dados: publicos?.aemadepa,
      badgeBg: 'bg-[#6A238A]',
    },
    {
      titulo: 'JUVENTUDE COMIEADEPA',
      dados: publicos?.juventude,
      badgeBg: 'bg-[#B8860B]',
    },
  ];

  return (
    <div className="h-screen w-screen bg-[#03152B] text-white flex flex-col p-4 md:p-5 gap-3 select-none overflow-hidden">
      {/* ── CABEÇALHO COMPACTO PARA LED ── */}
      <header className="shrink-0 flex flex-wrap items-center justify-between gap-3 bg-[#072244] border border-white/15 rounded-2xl px-5 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-comieadepa.png"
            alt="COMIEADEPA"
            className="h-9 md:h-11 w-auto object-contain shrink-0"
            onError={e => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
          <h1 className="text-lg md:text-2xl lg:text-3xl font-black tracking-tight truncate uppercase">
            {evento?.nome || '126ª AGO DA COMIEADEPA'}
          </h1>
        </div>

        {/* Controles Manuais: Painel + Data */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center bg-[#03152B] border border-white/20 rounded-xl p-1 gap-1">
            <button
              type="button"
              onClick={() => selecionarTela('quorum')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition cursor-pointer ${
                tela === 'quorum' ? 'bg-[#0284C7] text-white' : 'text-white/70 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Quórum</span>
            </button>
            <button
              type="button"
              onClick={() => selecionarTela('metricas')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition cursor-pointer ${
                tela === 'metricas' ? 'bg-[#0284C7] text-white' : 'text-white/70 hover:text-white'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Métricas</span>
            </button>
          </div>

          <select
            value={dataSelecionada}
            onChange={e => setDataSelecionada(e.target.value)}
            className="bg-[#03152B] border border-white/20 rounded-xl px-3 py-2 text-xs font-black text-white focus:outline-none cursor-pointer"
          >
            {datasDisponiveis.map(d => (
              <option key={d} value={d} className="bg-[#03152B] text-white">
                {d.split('-').reverse().join('/')}
                {d === hojeBelem ? ' (Hoje)' : ''}
              </option>
            ))}
          </select>

          {!isHoje && (
            <button
              type="button"
              onClick={() => setDataSelecionada(hojeBelem)}
              className="px-3 py-2 rounded-xl bg-amber-500 text-[#03152B] text-xs font-black uppercase tracking-wider cursor-pointer hover:bg-amber-400 transition"
            >
              Voltar para hoje
            </button>
          )}
        </div>

        {/* Status + Relógio */}
        <div className="flex items-center gap-3 shrink-0">
          <span
            className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider ${
              !conectado
                ? 'bg-red-600 text-white'
                : isHoje
                  ? 'bg-emerald-600 text-white'
                  : 'bg-amber-500 text-[#03152B]'
            }`}
          >
            {!conectado ? 'DESCONECTADO' : isHoje ? '● AO VIVO' : 'HISTÓRICO'}
          </span>

          <div className="text-2xl md:text-3xl font-mono font-black tabular-nums leading-none">
            {agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </div>
        </div>
      </header>

      {erroCarregamento && (
        <div className="shrink-0 bg-red-600/90 rounded-xl px-4 py-2 flex items-center justify-between text-xs font-bold text-white">
          <span>Falha ao sincronizar ({erroCarregamento}). Exibindo último estado válido.</span>
          <button
            type="button"
            onClick={() => void fetchTudo(dataSelecionada)}
            className="px-3 py-1 bg-white text-red-700 rounded-lg font-black uppercase cursor-pointer"
          >
            Tentar agora
          </button>
        </div>
      )}

      {/* ── ÁREA PRINCIPAL 100% LARGURA/ALTURA PARA LED ── */}
      <main className="flex-1 min-h-0 flex flex-col">
        {tela === 'quorum' ? (
          <div className="flex-1 min-h-0 flex flex-col gap-3">
            {/* Linha 1: 2 Grandes Cards Principais */}
            <div className="flex-[1.35] min-h-0 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-[#0B3B75] border-2 border-sky-400/40 rounded-3xl p-6 flex flex-col items-center justify-center text-center">
                <span className="text-base md:text-2xl font-black uppercase tracking-widest text-sky-200">
                  Ministros Presentes
                </span>
                <span className="text-7xl md:text-8xl lg:text-[9rem] font-black tabular-nums leading-none mt-2 text-white">
                  {fmtNum(destaques?.ministros_presentes_vigente)}
                </span>
              </div>

              <div className="bg-[#0B4F3C] border-2 border-emerald-400/40 rounded-3xl p-6 flex flex-col items-center justify-center text-center">
                <span className="text-base md:text-2xl font-black uppercase tracking-widest text-emerald-200">
                  Presença Ministerial
                </span>
                <span className="text-7xl md:text-8xl lg:text-[9rem] font-black tabular-nums leading-none mt-2 text-[#4ADE80]">
                  {(destaques?.percentual_presenca_vigente ?? 0).toFixed(1).replace('.', ',')}%
                </span>
              </div>
            </div>

            {/* Linha 2: Presidentes, Auxiliares, Jubilados */}
            <div className="flex-1 min-h-0 grid grid-cols-3 gap-3">
              <div className="bg-[#0A2E5C] border border-white/20 rounded-2xl p-4 flex flex-col items-center justify-center text-center">
                <span className="text-sm md:text-xl font-black uppercase tracking-wider text-sky-200">
                  Presidentes
                </span>
                <span className="text-5xl md:text-7xl lg:text-8xl font-black tabular-nums leading-none mt-2 text-white">
                  {fmtNum(destaques?.pastores_presidentes_presentes)}
                </span>
              </div>

              <div className="bg-[#0A2E5C] border border-white/20 rounded-2xl p-4 flex flex-col items-center justify-center text-center">
                <span className="text-sm md:text-xl font-black uppercase tracking-wider text-indigo-200">
                  Auxiliares
                </span>
                <span className="text-5xl md:text-7xl lg:text-8xl font-black tabular-nums leading-none mt-2 text-white">
                  {fmtNum(destaques?.pastores_auxiliares_presentes)}
                </span>
              </div>

              <div className="bg-[#0A2E5C] border border-white/20 rounded-2xl p-4 flex flex-col items-center justify-center text-center">
                <span className="text-sm md:text-xl font-black uppercase tracking-wider text-amber-200">
                  Jubilados
                </span>
                <span className="text-5xl md:text-7xl lg:text-8xl font-black tabular-nums leading-none mt-2 text-white">
                  {fmtNum(destaques?.pastores_jubilados_presentes)}
                </span>
              </div>
            </div>

            {/* Linha 3: Elegíveis, Ausentes */}
            <div className="flex-[0.85] min-h-0 grid grid-cols-2 gap-3">
              <div className="bg-[#082449] border border-white/20 rounded-2xl p-4 flex flex-col items-center justify-center text-center">
                <span className="text-sm md:text-xl font-black uppercase tracking-wider text-white/80">
                  Ministros Elegíveis
                </span>
                <span className="text-5xl md:text-6xl lg:text-7xl font-black tabular-nums leading-none mt-1 text-white">
                  {fmtNum(destaques?.ministros_elegiveis)}
                </span>
              </div>

              <div className="bg-[#3B1224] border border-rose-400/30 rounded-2xl p-4 flex flex-col items-center justify-center text-center">
                <span className="text-sm md:text-xl font-black uppercase tracking-wider text-rose-200">
                  Ministros Ausentes
                </span>
                <span className="text-5xl md:text-6xl lg:text-7xl font-black tabular-nums leading-none mt-1 text-rose-300">
                  {fmtNum(destaques?.ministros_ausentes_vigente)}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* ── TELA 2: MÉTRICAS GERAIS PARA LED ── */
          <div className="flex-1 min-h-0 flex flex-col gap-3">
            {linhasMetricas.map(linha => {
              const pct = linha.dados?.percentual ?? 0;
              return (
                <div
                  key={linha.titulo}
                  className="flex-1 min-h-0 bg-[#072244] border border-white/20 rounded-2xl overflow-hidden grid grid-cols-12 items-stretch"
                >
                  <div className={`col-span-4 ${linha.badgeBg} px-6 flex items-center gap-4`}>
                    <Users className="w-9 h-9 md:w-12 md:h-12 text-white shrink-0" />
                    <span className="text-xl md:text-3xl lg:text-4xl font-black uppercase tracking-tight leading-tight">
                      {linha.titulo}
                    </span>
                  </div>

                  <div className="col-span-3 flex flex-col items-center justify-center px-4 border-r border-white/15">
                    <span className="text-xs md:text-sm font-black uppercase tracking-widest text-white/75">
                      Inscritos Efetivados
                    </span>
                    <span className="text-5xl md:text-6xl lg:text-7xl font-black tabular-nums mt-1 text-white">
                      {linha.dados ? fmtNum(linha.dados.inscritos_efetivados) : '—'}
                    </span>
                  </div>

                  <div className="col-span-3 flex flex-col items-center justify-center px-4 border-r border-white/15">
                    <span className="text-xs md:text-sm font-black uppercase tracking-widest text-white/75">
                      Check-ins na Plenária
                    </span>
                    <span className="text-5xl md:text-6xl lg:text-7xl font-black tabular-nums mt-1 text-white">
                      {linha.dados ? fmtNum(linha.dados.checkins_plenaria) : '—'}
                    </span>
                  </div>

                  <div className="col-span-2 flex flex-col items-center justify-center px-4">
                    <span className="text-xs md:text-sm font-black uppercase tracking-widest text-white/75">
                      Presença
                    </span>
                    <span className="text-4xl md:text-5xl lg:text-6xl font-black tabular-nums mt-1 text-[#4ADE80]">
                      {linha.dados ? `${pct.toFixed(1).replace('.', ',')}%` : '—'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
