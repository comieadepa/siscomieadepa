'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'next/navigation';
import { Users, BarChart3, Calendar, UserCheck, CalendarX2, RefreshCw, Clock } from 'lucide-react';

const inter = { className: "font-['Inter',sans-serif]" };
const robotoCondensed = { className: "font-['Roboto_Condensed',sans-serif]" };
const robotoMono = { className: "font-['Roboto_Mono',monospace]" };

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
    visitantes?: PublicoMetricas;
  };
  ativos_cadastrais?: {
    ministros: number;
    aemadepa: number;
    umadespa: number;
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
  const ativos = dados?.ativos_cadastrais;
  const conectado = !erroCarregamento && ultimaAtu !== null;
  const hojeBelem = dados?.hoje_belem || hojeBelemInicial;
  const isHoje = dataSelecionada === hojeBelem;
  const datasDisponiveis = dados?.datas_disponiveis?.length ? dados.datas_disponiveis : [hojeBelem];
  const dataRefBr = dataSelecionada.split('-').reverse().join('/');

  const pctPresenca = Math.min(100, Math.max(0, destaques?.percentual_presenca_vigente ?? 0));
  const radius = 228;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (pctPresenca / 100) * circumference;

  if (loading && !dados) {
    return (
      <div
        className={`${inter.className} w-screen h-[100dvh] bg-[#03132E] flex items-center justify-center text-[#F8FAFC]`}
      >
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-white/20 border-t-[#FFC928] rounded-full animate-spin mx-auto mb-4" />
          <p className="text-[#F8FAFC]/80 text-xl font-bold tracking-wider uppercase">
            Carregando painel oficial...
          </p>
        </div>
      </div>
    );
  }

  const linhasMetricas = [
    {
      titulo: 'MINISTROS',
      ativosTotal: ativos?.ministros,
      mostrarAtivos: true,
      dados: publicos?.ministros,
      badgeBg: 'bg-[#0046A8]',
    },
    {
      titulo: 'ESPOSAS',
      ativosTotal: ativos?.aemadepa,
      mostrarAtivos: true,
      dados: publicos?.aemadepa,
      badgeBg: 'bg-[#5B21B6]',
    },
    {
      titulo: 'JUVENTUDE',
      ativosTotal: ativos?.umadespa,
      mostrarAtivos: true,
      dados: publicos?.juventude,
      badgeBg: 'bg-[#C2410C]',
    },
    {
      titulo: 'VISITANTES',
      ativosTotal: null,
      mostrarAtivos: false,
      dados: publicos?.visitantes,
      badgeBg: 'bg-[#176B59]',
    },
  ];

  return (
    <div
      className={`${inter.className} relative w-screen h-[100dvh] overflow-hidden bg-[#03132E] text-[#F8FAFC] flex flex-col justify-between select-none`}
    >
      {/* Camada independente de Background */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          backgroundImage: "url('/img/bg_display.png')",
          backgroundSize: 'cover',
          backgroundPosition: 'center center',
          backgroundRepeat: 'no-repeat',
          opacity: 1,
        }}
      />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 bg-[#03132E]/15" />
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&family=Roboto+Condensed:wght@700;900&family=Roboto+Mono:wght@700&display=swap');`}</style>
      {/* ── CABEÇALHO (104px em 1920x1080) ── */}
      <header className="shrink-0 h-[9.6dvh] min-h-[72px] bg-[#061D45]/90 border-b border-[#008CFF]/30 px-[2.3vw] flex items-center justify-between gap-4 z-10">
        {/* Identificação do Evento */}
        <div className="flex flex-col justify-center min-w-0">
          <span className="text-[clamp(11px,1.04vw,20px)] font-bold uppercase tracking-[3px] text-[#FFE17A] leading-tight">
            COMIEADEPA · PAINEL OFICIAL
          </span>
          <h1 className="text-[clamp(18px,1.875vw,36px)] font-black uppercase tracking-tight text-[#F8FAFC] leading-none mt-1 truncate">
            {evento?.nome || '126ª AGO DA COMIEADEPA'}
          </h1>
        </div>

        {/* Controles Centrais + Relógio */}
        <div className="flex items-center gap-[1vw] shrink-0">
          {/* Seletor de Data */}
          <div className="h-[4.6dvh] min-h-[38px] bg-[#03132E] border border-[#008CFF]/40 rounded-xl px-3 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#FFC928] shrink-0" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC]/70 hidden xl:inline">
              DATA
            </span>
            <select
              value={dataSelecionada}
              onChange={e => setDataSelecionada(e.target.value)}
              className="bg-transparent text-[clamp(12px,0.9vw,18px)] font-bold text-[#F8FAFC] focus:outline-none cursor-pointer"
            >
              {datasDisponiveis.map(d => (
                <option key={d} value={d} className="bg-[#03132E] text-[#F8FAFC]">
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
              className="h-[4.6dvh] min-h-[38px] px-3 rounded-xl bg-[#FFC928] text-[#03132E] text-xs font-black uppercase tracking-wider cursor-pointer hover:bg-[#FFE17A] transition"
            >
              Hoje
            </button>
          )}

          {/* Botão Quórum */}
          <button
            type="button"
            onClick={() => selecionarTela('quorum')}
            className={`h-[4.6dvh] min-h-[38px] px-4 rounded-xl inline-flex items-center gap-2 text-[clamp(11px,0.85vw,16px)] font-black uppercase tracking-wider transition cursor-pointer ${
              tela === 'quorum'
                ? 'bg-[#FFC928] text-[#03132E] shadow-[0_0_20px_rgba(255,201,40,0.35)]'
                : 'bg-[#03132E] border border-white/20 text-[#F8FAFC]/80 hover:text-white'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>QUÓRUM</span>
          </button>

          {/* Botão Métricas Gerais */}
          <button
            type="button"
            onClick={() => selecionarTela('metricas')}
            className={`h-[4.6dvh] min-h-[38px] px-4 rounded-xl inline-flex items-center gap-2 text-[clamp(11px,0.85vw,16px)] font-black uppercase tracking-wider transition cursor-pointer ${
              tela === 'metricas'
                ? 'bg-[#FFC928] text-[#03132E] shadow-[0_0_20px_rgba(255,201,40,0.35)]'
                : 'bg-[#03132E] border border-white/20 text-[#F8FAFC]/80 hover:text-white'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>MÉTRICAS GERAIS</span>
          </button>

          {/* Status Online + Relógio */}
          <div className="h-[4.6dvh] min-h-[38px] pl-3 flex items-center gap-2.5 border-l border-white/15">
            <span
              className={`w-3 h-3 rounded-full shrink-0 ${
                !conectado ? 'bg-red-500' : isHoje ? 'bg-[#00E5A0] animate-pulse' : 'bg-[#FFC928]'
              }`}
              title={!conectado ? 'Desconectado' : isHoje ? 'Online / Ao Vivo' : 'Modo Histórico'}
            />
            <span
              className={`${robotoMono.className} text-[clamp(18px,1.5vw,28px)] font-bold tabular-nums tracking-tight text-[#F8FAFC]`}
            >
              {agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          </div>
        </div>
      </header>

      {erroCarregamento && (
        <div className="mx-[4.375vw] mt-2 bg-red-600/90 rounded-xl px-4 py-1.5 flex items-center justify-between text-xs font-bold text-white z-10">
          <span>Falha ao sincronizar ({erroCarregamento}). Exibindo último estado válido.</span>
          <button
            type="button"
            onClick={() => void fetchTudo(dataSelecionada)}
            className="px-3 py-0.5 bg-white text-red-700 rounded-lg font-black uppercase cursor-pointer"
          >
            Tentar agora
          </button>
        </div>
      )}

      {/* ── CONTEÚDO PRINCIPAL (Margens laterais 84px = 4.375vw) ── */}
      <main className="flex-1 min-h-0 px-[4.375vw] py-[2dvh] flex flex-col justify-between gap-[1.8dvh] z-10">
        {tela === 'quorum' ? (
          <>
            {/* Faixa Quórum Ministerial + Área Principal */}
            <div className="flex-1 min-h-0 flex items-center justify-between gap-[3vw]">
              {/* Coluna Esquerda: Faixa + Título + Ícone + Número Principal */}
              <div className="flex-1 min-w-0 flex flex-col justify-center">
                <div className="inline-flex items-center gap-3 self-start px-5 py-2 rounded-full bg-[#061D45]/90 border border-[#FFC928]/60 mb-[2.2dvh]">
                  <Users className="w-5 h-5 text-[#FFC928]" />
                  <span className="text-[clamp(13px,1.15vw,22px)] font-bold uppercase tracking-[3px] text-[#FFE17A]">
                    QUÓRUM MINISTERIAL · REFERÊNCIA {dataRefBr}
                  </span>
                </div>

                <div className="text-[clamp(16px,1.45vw,28px)] font-bold uppercase tracking-[3px] text-[#F8FAFC]/90 mb-[1dvh]">
                  MINISTROS PRESENTES
                </div>

                <div className="flex items-center gap-[2.5vw]">
                  <div className="w-[6.8vw] min-w-[72px] h-[9.2dvh] min-h-[64px] rounded-2xl bg-[#0046A8]/40 border border-[#00D9FF]/40 flex items-center justify-center shrink-0">
                    <Users className="w-[3.8vw] h-[3.8vw] min-w-[40px] min-h-[40px] text-[#00D9FF]" />
                  </div>
                  <div className="h-[10dvh] w-px bg-white/25 shrink-0" />
                  <div
                    className={`${robotoCondensed.className} text-[clamp(84px,11.45vw,220px)] font-black tabular-nums leading-[0.95] text-[#F8FAFC] drop-shadow-[0_0_35px_rgba(0,140,255,0.45)]`}
                  >
                    {fmtNum(destaques?.ministros_presentes_vigente)}
                  </div>
                </div>
              </div>

              {/* Coluna Direita: Gráfico Circular de Presença (área 600x560, diâmetro 520px em 1920x1080) */}
              <div className="shrink-0 mr-[2vw] w-[clamp(240px,min(31.25vw,51.8dvh),600px)] h-[clamp(220px,min(29.1vw,51.8dvh),560px)] flex items-center justify-center">
                <div className="relative w-[min(100%,48.1dvh)] aspect-square flex items-center justify-center">
                  <svg viewBox="0 0 520 520" className="w-full h-full -rotate-90">
                    <circle
                      cx="260"
                      cy="260"
                      r={radius}
                      fill="rgba(6, 29, 69, 0.78)"
                      stroke="rgba(255, 255, 255, 0.14)"
                      strokeWidth="32"
                    />
                    <circle
                      cx="260"
                      cy="260"
                      r={radius}
                      fill="transparent"
                      stroke="#FFC928"
                      strokeWidth="32"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={strokeDashoffset}
                      className="transition-all duration-700"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <Users className="w-[clamp(24px,min(2.5vw,4.4dvh),48px)] h-[clamp(24px,min(2.5vw,4.4dvh),48px)] text-[#FFC928] mb-1" />
                    <span
                      className={`${robotoCondensed.className} text-[clamp(44px,min(6.6vw,11.8dvh),128px)] font-black tabular-nums leading-none text-[#F8FAFC]`}
                    >
                      {pctPresenca.toFixed(1).replace('.', ',')}%
                    </span>
                    <span className="text-[clamp(14px,min(1.66vw,2.9dvh),32px)] font-extrabold uppercase tracking-[3px] text-[#FFE17A] mt-1">
                      PRESENÇA
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Painel das Categorias (1752x136 em 1920x1080) */}
            <div className="shrink-0 h-[12.6dvh] min-h-[96px] bg-[#061D45]/95 border border-[#008CFF]/40 rounded-2xl grid grid-cols-3 divide-x divide-white/15">
              <div className="px-6 flex items-center justify-center gap-5">
                <UserCheck className="w-9 h-9 text-[#FFC928] shrink-0" />
                <div className="text-left">
                  <div className="text-[clamp(12px,1.25vw,24px)] font-extrabold uppercase leading-tight text-[#F8FAFC]/85">
                    PASTORES
                    <br />
                    PRESIDENTES
                  </div>
                </div>
                <div className="h-12 w-px bg-white/20" />
                <div
                  className={`${robotoCondensed.className} text-[clamp(40px,4.58vw,88px)] font-black tabular-nums leading-none text-[#F8FAFC]`}
                >
                  {fmtNum(destaques?.pastores_presidentes_presentes)}
                </div>
              </div>

              <div className="px-6 flex items-center justify-center gap-5">
                <UserCheck className="w-9 h-9 text-[#00D9FF] shrink-0" />
                <div className="text-left">
                  <div className="text-[clamp(12px,1.25vw,24px)] font-extrabold uppercase leading-tight text-[#F8FAFC]/85">
                    PASTORES
                    <br />
                    AUXILIARES
                  </div>
                </div>
                <div className="h-12 w-px bg-white/20" />
                <div
                  className={`${robotoCondensed.className} text-[clamp(40px,4.58vw,88px)] font-black tabular-nums leading-none text-[#F8FAFC]`}
                >
                  {fmtNum(destaques?.pastores_auxiliares_presentes)}
                </div>
              </div>

              <div className="px-6 flex items-center justify-center gap-5">
                <UserCheck className="w-9 h-9 text-[#FFE17A] shrink-0" />
                <div className="text-left">
                  <div className="text-[clamp(12px,1.25vw,24px)] font-extrabold uppercase leading-tight text-[#F8FAFC]/85">
                    PASTORES
                    <br />
                    JUBILADOS
                  </div>
                </div>
                <div className="h-12 w-px bg-white/20" />
                <div
                  className={`${robotoCondensed.className} text-[clamp(40px,4.58vw,88px)] font-black tabular-nums leading-none text-[#F8FAFC]`}
                >
                  {fmtNum(destaques?.pastores_jubilados_presentes)}
                </div>
              </div>
            </div>

            {/* Indicadores Elegíveis / Ausentes (1280x128 centralizado) */}
            <div className="shrink-0 h-[11.8dvh] min-h-[86px] max-w-[66.7vw] w-full mx-auto bg-[#061D45]/80 border border-white/15 rounded-2xl grid grid-cols-2 divide-x divide-white/15">
              <div className="px-8 flex items-center justify-center gap-5">
                <Users className="w-9 h-9 text-[#00D9FF] shrink-0" />
                <div>
                  <div className="text-[clamp(11px,1.04vw,20px)] font-bold uppercase tracking-[2px] text-[#F8FAFC]/75">
                    MINISTROS ELEGÍVEIS
                  </div>
                  <div
                    className={`${robotoCondensed.className} text-[clamp(36px,3.75vw,72px)] font-black tabular-nums leading-none text-[#F8FAFC] mt-0.5`}
                  >
                    {fmtNum(destaques?.ministros_elegiveis)}
                  </div>
                </div>
              </div>

              <div className="px-8 flex items-center justify-center gap-5">
                <CalendarX2 className="w-9 h-9 text-[#FFC928] shrink-0" />
                <div>
                  <div className="text-[clamp(11px,1.04vw,20px)] font-bold uppercase tracking-[2px] text-[#F8FAFC]/75">
                    AUSENTES NA DATA
                  </div>
                  <div
                    className={`${robotoCondensed.className} text-[clamp(36px,3.75vw,72px)] font-black tabular-nums leading-none text-[#F8FAFC] mt-0.5`}
                  >
                    {fmtNum(destaques?.ministros_ausentes_vigente)}
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : (
          /* ── TELA 2: MÉTRICAS GERAIS PADRONIZADA ── */
          <div className="flex-1 min-h-0 grid grid-rows-[repeat(4,minmax(0,1fr))] gap-[1.6dvh]">
            {linhasMetricas.map(linha => {
              const pct = linha.dados?.percentual ?? 0;
              return (
                <div
                  key={linha.titulo}
                  className="min-h-0 bg-[#061D45]/75 backdrop-blur-[2px] border border-[#008CFF]/35 rounded-2xl grid grid-cols-[33fr_25fr_25fr_17fr] items-stretch"
                >
                  <div className={`${linha.badgeBg} rounded-l-2xl px-[1.5vw] py-[0.8dvh] flex flex-col justify-center min-w-0`}>
                    <div className="flex items-center gap-3 min-w-0">
                      <Users className="w-[clamp(20px,2vw,36px)] h-[clamp(20px,2vw,36px)] text-white shrink-0" />
                      <span className="text-[clamp(18px,min(2.3vw,4.1dvh),44px)] font-black uppercase tracking-tight leading-none text-white whitespace-nowrap truncate">
                        {linha.titulo}
                      </span>
                    </div>
                    {linha.mostrarAtivos && (
                      <div className="mt-[0.6dvh] flex items-baseline gap-2.5 pl-[clamp(28px,2.8vw,48px)]">
                        <span
                          className={`${robotoCondensed.className} text-[clamp(20px,min(2.7vw,4.8dvh),52px)] font-black tabular-nums leading-none text-[#FFC928]`}
                        >
                          {typeof linha.ativosTotal === 'number' ? fmtNum(linha.ativosTotal) : '—'}
                        </span>
                        <span className="text-[clamp(12px,min(1.55vw,2.8dvh),30px)] font-extrabold uppercase tracking-wide text-white leading-none">
                          ATIVOS
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col items-center justify-center px-3 border-r border-white/15 min-w-0">
                    <span className="text-[clamp(12px,min(1.5vw,2.7dvh),30px)] font-extrabold uppercase tracking-wide text-white whitespace-nowrap">
                      INSCRITOS EFETIVADOS
                    </span>
                    <span
                      className={`${robotoCondensed.className} text-[clamp(30px,min(4.6vw,8.1dvh),88px)] font-black tabular-nums leading-[1.05] mt-[0.4dvh] text-white`}
                    >
                      {linha.dados ? fmtNum(linha.dados.inscritos_efetivados) : '—'}
                    </span>
                  </div>

                  <div className="flex flex-col items-center justify-center px-3 border-r border-white/15 min-w-0">
                    <span className="text-[clamp(12px,min(1.5vw,2.7dvh),30px)] font-extrabold uppercase tracking-wide text-white whitespace-nowrap">
                      CHECK-INS NA PLENÁRIA
                    </span>
                    <span
                      className={`${robotoCondensed.className} text-[clamp(30px,min(4.6vw,8.1dvh),88px)] font-black tabular-nums leading-[1.05] mt-[0.4dvh] text-white`}
                    >
                      {linha.dados ? fmtNum(linha.dados.checkins_plenaria) : '—'}
                    </span>
                  </div>

                  <div className="flex flex-col items-center justify-center px-3 min-w-0">
                    <span className="text-[clamp(12px,min(1.5vw,2.7dvh),30px)] font-extrabold uppercase tracking-wide text-white whitespace-nowrap">
                      PRESENÇA
                    </span>
                    <span
                      className={`${robotoCondensed.className} text-[clamp(30px,min(4.6vw,8.1dvh),88px)] font-black tabular-nums leading-[1.05] mt-[0.4dvh] text-[#00E5A0]`}
                    >
                      {linha.dados ? `${pct.toFixed(1).replace('.', ',')}%` : '—'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* ── RODAPÉ (64px em 1920x1080) ── */}
      <footer className="shrink-0 h-[5.9dvh] min-h-[44px] bg-[#061D45]/95 border-t border-[#008CFF]/30 px-[2.3vw] flex items-center justify-between text-[clamp(11px,0.94vw,18px)] text-[#F8FAFC]/75 z-10">
        <span className="inline-flex items-center gap-2 font-semibold uppercase tracking-wider">
          <RefreshCw className="w-4 h-4 text-[#00D9FF]" />
          <span>SISCOMIEADEPA · ATUALIZAÇÃO AUTOMÁTICA A CADA 15S</span>
        </span>
        <span className="inline-flex items-center gap-2 font-mono font-bold">
          <Clock className="w-4 h-4 text-[#FFC928]" />
          <span>
            ÚLTIMA SINCRONIZAÇÃO:{' '}
            {ultimaAtu
              ? ultimaAtu.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
              : '—'}
          </span>
        </span>
      </footer>
    </div>
  );
}
