'use client';

import { useState, useEffect, useRef, useMemo, useCallback, type FormEvent } from 'react';
import { useRouter, useParams, usePathname, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase-client';
import { clearEquipeSession, getEquipeSession, setEquipeSession } from '@/lib/equipe-session';
import type { EquipeSession } from '@/lib/equipe-session';
import { authenticatedFetch } from '@/lib/api-client';
import {
  Menu,
  X,
  Flashlight,
  QrCode,
  Calendar,
  MapPin,
  Utensils,
  Users,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Search,
  User,
  Ticket,
  FileText,
  LogOut,
  ChevronRight,
  ShieldCheck,
  Square,
  Play,
  Check,
  ChevronLeft,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react';

// ─── Tipos ────────────────────────────────────────────────────
interface DiaRefeicao {
  data: string;
  dia_mes: string;
  dia_semana: string;
  total: number;
  status: 'hoje' | 'passado' | 'futuro';
  percentual: number;
}

interface RestauranteControle {
  id: string;
  nome: string;
  ativo: boolean;
  total_hoje: number;
  total_ontem: number;
  total_acumulado: number;
  percentual: number;
  max_dia: number;
  dias: DiaRefeicao[];
}

interface DadosControleRefeicoes {
  ok: boolean;
  evento: {
    id: string;
    nome: string;
    data_inicio: string;
    data_fim: string;
  };
  hoje: string;
  ontem: string;
  filtro_local_id?: string;
  total_hoje: number;
  total_ontem: number;
  total_acumulado: number;
  total_geral_evento?: number;
  max_dia: number;
  dias: DiaRefeicao[];
  restaurantes?: RestauranteControle[];
  tem_registros_sem_local?: boolean;
  tem_subcategorias: boolean;
  gerado_em: string;
}

interface Evento {
  id: string;
  nome: string;
  slug: string;
  departamento: string;
  data_inicio: string;
  data_fim: string;
  status: 'programado' | 'realizado' | 'cancelado';
  checkin_ativo: boolean | null;
  valor_inscricao?: number | null;
}

interface Inscricao {
  id: string;
  evento_id: string;
  nome_inscrito: string;
  cpf: string | null;
  supervisao_id: string | null;
  campo_id: string | null;
  status_pagamento: string;
  checkin_realizado: boolean;
  checkin_at: string | null;
  qr_code: string | null;
  tipo_inscricao?: string | null;
  valor_final?: number | null;
  valor_pago?: number | null;
  foto_url?: string | null;
  matricula?: string | null;
  cargo_ministerial?: string | null;
  alimentacao?: boolean | null;
  hospedagem?: boolean | null;
}

interface Supervisao { id: string; nome: string; }
interface Campo      { id: string; nome: string; }

type EstadoScan =
  | 'idle'
  | 'processing'
  | 'success'
  | 'already'
  | 'invalid'
  | 'wrong_event'
  | 'sem_alimentacao'
  | 'pagamento_pendente'
  | 'duplicate_rapida'
  | 'sem_saldo'
  | 'already_plenaria'
  | 'network_error'
  | 'pending_confirm'
  | 'error'
  | 'error';

interface ResultadoScan {
  estado: EstadoScan;
  inscricao?: Inscricao;
  nomeSup?: string;
  nomeCampo?: string;
  saldoRestante?: number | null;
  dataPlenaria?: string;
  message?: string;
  bloqueadoMotivo?: string;
}

interface PendingConfirm {
  inscricao: Inscricao & {
    foto_url?: string | null;
    matricula?: string | null;
    cargo_ministerial?: string | null;
    tipo_inscricao?: string | null;
    alimentacao?: boolean | null;
    hospedagem?: boolean | null;
    quantidade_refeicoes_total?: number | null;
    quantidade_refeicoes_usadas?: number | null;
    quantidade_refeicoes_saldo?: number | null;
  };
  qrToken: string;
  nomeSup: string;
  nomeCampo: string;
  contexto: {
    modo: string;
    data_plenaria: string;
    sessao: string | null;
    plenaria_hoje: boolean;
    plenaria_hoje_at: string | null;
    plenaria_hoje_operador: string | null;
    plenaria_ultimo_at: string | null;
    plenaria_ultimo_data: string | null;
    ja_presente_plenaria: boolean;
    apto_checkin?: boolean;
    pagamento_pendente: boolean;
    sem_alimentacao: boolean;
    refeicoes_total: number;
    refeicoes_usadas: number;
    refeicoes_saldo: number;
  };
}

type AcessoMotivo = 'nao_autorizado' | 'evento_encerrado' | 'checkin_desativado';

// ─── Helpers ─────────────────────────────────────────────────

const fmtHora = (d: string | null) => {
  if (!d) return '';
  try {
    return new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

const maskCpf = (cpf: string | null | undefined): string => {
  if (!cpf) return '';
  const clean = cpf.replace(/\D/g, '');
  if (clean.length === 11) {
    return `***.${clean.slice(3, 6)}.${clean.slice(6, 9)}-**`;
  }
  return cpf;
};

const formatEventoPeriodo = (inicio?: string, fim?: string, local?: string) => {
  if (!inicio) return local || '';
  try {
    const dIni = new Date(inicio);
    const dFim = fim ? new Date(fim) : null;
    const diaIni = String(dIni.getUTCDate()).padStart(2, '0');
    const mesIni = String(dIni.getUTCMonth() + 1).padStart(2, '0');
    const ano = dFim ? dFim.getUTCFullYear() : dIni.getUTCFullYear();
    let str = `${diaIni}/${mesIni}`;
    if (dFim) {
      const diaFim = String(dFim.getUTCDate()).padStart(2, '0');
      const mesFim = String(dFim.getUTCMonth() + 1).padStart(2, '0');
      str += ` a ${diaFim}/${mesFim}/${ano}`;
    } else {
      str += `/${ano}`;
    }
    return local ? `${str} · ${local}` : str;
  } catch {
    return local || '';
  }
};

const PAGAMENTO_LABELS: Record<string, string> = {
  pago: 'PAGO',
  isento: 'ISENTO',
  pendente: 'PENDENTE',
  cancelado: 'CANCELADO',
};

const MIN_BUSCA_MANUAL = 3;
const DEBOUNCE_MANUAL_MS = 350;

function extractQrToken(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  let value = trimmed;
  try {
    value = decodeURIComponent(trimmed).trim();
  } catch {
    value = trimmed;
  }
  if (!value) return null;

  if (!/^https?:\/\//i.test(value)) {
    return value || null;
  }

  try {
    const url = new URL(value);
    const fromQuery =
      url.searchParams.get('token') ||
      url.searchParams.get('id') ||
      url.searchParams.get('qr') ||
      url.searchParams.get('code');
    if (fromQuery) return fromQuery.trim();

    // Casos especiais conhecidos: /qr/{token} ou /autentica_qrcode-05985642/{uid}
    const matchQr = url.pathname.match(/\/qr\/([^/?#]+)/i);
    if (matchQr?.[1]) return decodeURIComponent(matchQr[1]).trim();

    const matchAutentica = url.pathname.match(/\/autentica_qrcode-[^/?#]+\/([^/?#]+)/i);
    if (matchAutentica?.[1]) return decodeURIComponent(matchAutentica[1]).trim();

    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length) return decodeURIComponent(parts[parts.length - 1]).trim();

    return null;
  } catch {
    return value;
  }
}

let sharedAudioCtx: AudioContext | null = null;
let bipAudioBuffer: AudioBuffer | null = null;
let sucessoAudioBuffer: AudioBuffer | null = null;
let erroAudioBuffer: AudioBuffer | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AudioCtxClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxClass) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtxClass();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

// Pré-renderiza buffers de áudio PCM na memória do dispositivo.
// AudioBufferSourceNode toca instantaneamente em mobile, sem latência de oscilador e com volume máximo.
function prepararBuffersAudio(ctx: AudioContext) {
  try {
    const sampleRate = ctx.sampleRate || 44100;

    // 1. BIP de Captura: 2400 Hz / 100ms - Alto, estalado e claro
    if (!bipAudioBuffer) {
      const durBip = 0.10;
      const numFramesBip = Math.floor(sampleRate * durBip);
      const buf = ctx.createBuffer(1, numFramesBip, sampleRate);
      const data = buf.getChannelData(0);
      const freq = 2400;
      for (let i = 0; i < numFramesBip; i++) {
        const t = i / sampleRate;
        // Envelope: 4ms ataque, sustentação até 70ms, fade rápido até 100ms
        let env = 1.0;
        if (t < 0.005) {
          env = t / 0.005;
        } else if (t > 0.07) {
          env = Math.max(0, 1.0 - (t - 0.07) / 0.03);
        }
        data[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.95;
      }
      bipAudioBuffer = buf;
    }

    // 2. Confirmação de Sucesso: 880 Hz -> 1320 Hz (dois tons harmônicos ascendentes)
    if (!sucessoAudioBuffer) {
      const durSuc = 0.28;
      const numFramesSuc = Math.floor(sampleRate * durSuc);
      const buf = ctx.createBuffer(1, numFramesSuc, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < numFramesSuc; i++) {
        const t = i / sampleRate;
        const freq = t < 0.10 ? 880 : 1320;
        let env = 1.0;
        if (t < 0.01) env = t / 0.01;
        else if (t > 0.22) env = Math.max(0, 1.0 - (t - 0.22) / 0.06);
        data[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.85;
      }
      sucessoAudioBuffer = buf;
    }

    // 3. Alerta de Erro / Bloqueio: Tom grave descendente 240 Hz -> 140 Hz
    if (!erroAudioBuffer) {
      const durErr = 0.32;
      const numFramesErr = Math.floor(sampleRate * durErr);
      const buf = ctx.createBuffer(1, numFramesErr, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < numFramesErr; i++) {
        const t = i / sampleRate;
        const freq = 240 - (100 * (t / durErr));
        let env = 1.0;
        if (t < 0.01) env = t / 0.01;
        else if (t > 0.25) env = Math.max(0, 1.0 - (t - 0.25) / 0.07);
        // Pequena onda com distorção harmônica suave para soar alerta
        const sine = Math.sin(2 * Math.PI * freq * t);
        data[i] = Math.max(-0.9, Math.min(0.9, sine * 1.4)) * env * 0.85;
      }
      erroAudioBuffer = buf;
    }
  } catch (err) {
    console.warn('Erro ao preparar buffers de áudio:', err);
  }
}

// Desbloqueio definitivo para iOS Safari e Chrome Android acionado por gesto do usuário
async function unlockAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    prepararBuffersAudio(ctx);

    // Toca um micro-buffer silencioso no destino de saída durante o evento do toque
    const silent = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = silent;
    source.connect(ctx.destination);
    source.start(0);

    return ctx.state === 'running';
  } catch {
    return false;
  }
}

type TipoSom = 'bip' | 'sucesso' | 'erro' | 'leitura';

function emitirSom(tipo: TipoSom, forcar = false) {
  if (!forcar && typeof window !== 'undefined') {
    try {
      const somAtivo = sessionStorage.getItem('checkin_som_ativo');
      if (somAtivo === 'false') return;
    } catch {
      // ignora
    }
  }

  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    prepararBuffersAudio(ctx);

    let targetBuffer: AudioBuffer | null = null;
    if (tipo === 'bip' || tipo === 'leitura') targetBuffer = bipAudioBuffer;
    else if (tipo === 'sucesso') targetBuffer = sucessoAudioBuffer;
    else if (tipo === 'erro') targetBuffer = erroAudioBuffer;

    if (targetBuffer) {
      const source = ctx.createBufferSource();
      source.buffer = targetBuffer;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(1.0, ctx.currentTime);
      source.connect(gain);
      gain.connect(ctx.destination);
      source.start(ctx.currentTime);
      return;
    }

    // Fallback com Oscillator caso o buffer não tenha sido montado
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (tipo === 'bip' || tipo === 'leitura') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2400, now);
      const duracao = 0.09;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.9, now + 0.005);
      gain.gain.setValueAtTime(0.9, now + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duracao);
      osc.start(now);
      osc.stop(now + duracao);
    } else if (tipo === 'sucesso') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(1320, now + 0.09);
      const duracao = 0.28;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.7, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duracao);
      osc.start(now);
      osc.stop(now + duracao);
    } else if (tipo === 'erro') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.setValueAtTime(140, now + 0.1);
      const duracao = 0.35;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.6, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duracao);
      osc.start(now);
      osc.stop(now + duracao);
    }
  } catch {
    // Silencioso se Web Audio estiver indisponível
  }
}

function vibrar(tipo: TipoSom) {
  if (typeof navigator === 'undefined' || !navigator.vibrate) return;
  try {
    if (tipo === 'bip' || tipo === 'leitura') {
      // Pulso rápido de detecção óptica (45ms)
      navigator.vibrate(45);
    } else if (tipo === 'sucesso') {
      // Vibração dupla para confirmação definitiva do operador
      navigator.vibrate([80, 40, 120]);
    } else {
      // Vibração longa para alerta de erro/bloqueio
      navigator.vibrate([150, 60, 150]);
    }
  } catch {
    // Silencioso se vibração não suportada
  }
}

// ─── Componente Principal ─────────────────────────────────────
export default function CheckinMobilePage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);

  // Sessão de equipe e gate de acesso
  const [equipeSessao, setEquipeSessao] = useState<EquipeSession | null>(null);
  const [operadorLocal, setOperadorLocal] = useState<{
    id: string;
    nome: string;
    tipo: 'plenaria' | 'refeitorio';
    ativo: boolean;
  } | null>(null);
  const [operadorCarregado, setOperadorCarregado] = useState(false);
  const [emailAcesso, setEmailAcesso] = useState('');
  const [solicitando, setSolicitando] = useState(false);
  const [gateMsg, setGateMsg] = useState<string | null>(null);
  const [gateMsgTipo, setGateMsgTipo] = useState<'success' | 'error'>('success');

  // Evento e estrutura
  const [evento, setEvento] = useState<Evento | null>(null);
  const [supervisoes, setSupervisoes] = useState<Supervisao[]>([]);
  const [campos, setCampos] = useState<Campo[]>([]);
  const [loadingEvento, setLoadingEvento] = useState(true);
  const [acessoNegado, setAcessoNegado] = useState(false);
  const [acessoMotivo, setAcessoMotivo] = useState<AcessoMotivo | null>(null);

  // Contadores e histórico
  const [totalCheckins, setTotalCheckins] = useState(0);
  const [ultimosCheckins, setUltimosCheckins] = useState<Inscricao[]>([]);

  // Modos de visualização e drawers
  const [modoCheckin, setModoCheckin] = useState<'plenaria' | 'refeitorio'>('plenaria');
  const [modoManual, setModoManual] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [historicoOpen, setHistoricoOpen] = useState(false);

  // Controle de Refeições
  const [controleRefeicoesOpen, setControleRefeicoesOpen] = useState(false);
  const [dadosRefeicoes, setDadosRefeicoes] = useState<DadosControleRefeicoes | null>(null);
  const [carregandoRefeicoes, setCarregandoRefeicoes] = useState(false);
  const [erroRefeicoes, setErroRefeicoes] = useState<string | null>(null);
  const [diaSelecionado, setDiaSelecionado] = useState<string | null>(null);
  const [filtroRestaurante, setFiltroRestaurante] = useState<string>('todos');

  // Modo forçado por URL
  const modoForcado = useMemo<'plenaria' | 'refeitorio' | null>(() => {
    if (pathname?.endsWith('/checkin/plenaria')) return 'plenaria';
    if (pathname?.endsWith('/checkin/refeitorio')) return 'refeitorio';
    const modoParam = searchParams?.get('modo');
    if (modoParam === 'plenaria' || modoParam === 'refeitorio') return modoParam;
    return null;
  }, [pathname, searchParams]);

  useEffect(() => {
    if (modoForcado) setModoCheckin(modoForcado);
  }, [modoForcado]);

  // Scanner de Câmera
  const [scannerAtivo, setScannerAtivo] = useState(false);
  const [resultado, setResultado] = useState<ResultadoScan | null>(null);
  const [processando, setProcessando] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [cameraMsg, setCameraMsg] = useState<string | null>(null);
  const [capturandoCodigo, setCapturandoCodigo] = useState(false);
  const [statusDiagnostico, setStatusDiagnostico] = useState<string>('Iniciando...');
  const [telemetriaFrames, setTelemetriaFrames] = useState<string>('');
  const framesCountRef = useRef(0);
  const autoLiberarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Limpa timer de autoliberação ao desmontar
  useEffect(() => {
    return () => {
      if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
    };
  }, []);

  // Preferência de Som (Session)
  const [somHabilitado, setSomHabilitado] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const stored = sessionStorage.getItem('checkin_som_ativo');
      return stored !== null ? stored === 'true' : true;
    } catch {
      return true;
    }
  });
  const [audioPronto, setAudioPronto] = useState<boolean>(false);
  const [testandoSom, setTestandoSom] = useState<boolean>(false);

  // Monitora o estado do AudioContext para informar visualmente ao operador se o áudio está desbloqueado
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const ctx = getAudioContext();
    if (ctx) {
      setAudioPronto(ctx.state === 'running');
      const onStateChange = () => {
        setAudioPronto(ctx.state === 'running');
      };
      ctx.addEventListener('statechange', onStateChange);
      return () => {
        ctx.removeEventListener('statechange', onStateChange);
      };
    }
  }, []);

  const ativarAudioPorGesto = async () => {
    const ok = await unlockAudio();
    setAudioPronto(ok);
    return ok;
  };

  const testarBip = async () => {
    setTestandoSom(true);
    await ativarAudioPorGesto();
    vibrar('bip');
    emitirSom('bip', true);
    setTimeout(() => setTestandoSom(false), 300);
  };

  const toggleSom = async () => {
    const proximo = !somHabilitado;
    setSomHabilitado(proximo);
    try {
      sessionStorage.setItem('checkin_som_ativo', String(proximo));
    } catch {
      // ignora
    }
    if (proximo) {
      await ativarAudioPorGesto();
      vibrar('bip');
      emitirSom('bip', true);
    }
  };

  const scannerRef = useRef<unknown>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanLoopActiveRef = useRef(false);
  const scanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoElementRef = useRef<HTMLVideoElement | null>(null);
  const scannerElementId = 'qr-scanner-region';
  const ignorandoRef = useRef(false);
  const lookupAbortControllerRef = useRef<AbortController | null>(null);
  const lastTokenRef = useRef<{ token: string; at: number } | null>(null);
  const cameraErroRef = useRef<string | null>(null);
  const iniciandoRef = useRef(false);

  // Busca Manual
  const [buscaManual, setBuscaManual] = useState('');
  const [resultadosManual, setResultadosManual] = useState<Inscricao[]>([]);
  const [buscandoManual, setBuscandoManual] = useState(false);
  const [manualMsg, setManualMsg] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [verificandoSessao, setVerificandoSessao] = useState(true);
  const precisaGate = !verificandoSessao && !equipeSessao;

  // ── Verifica Sessão da Equipe ──────────────────────────────
  useEffect(() => {
    const sess = getEquipeSession();
    if (sess && sess.eventoId === id && (sess.tipo === 'checkin' || sess.tipo === 'checkin_refeitorio' || sess.tipo === 'operador')) {
      setEquipeSessao(sess);
    } else {
      setEquipeSessao(null);
    }
    setVerificandoSessao(false);
  }, [id]);

  const carregarContadores = useCallback(async () => {
    if (!id) return;
    try {
      const { data, count } = await supabase
        .from('evento_inscricoes')
        .select('id,nome_inscrito,cpf,supervisao_id,campo_id,status_pagamento,checkin_realizado,checkin_at,qr_code,evento_id,tipo_inscricao,foto_url', { count: 'exact' })
        .eq('evento_id', id)
        .eq('checkin_realizado', true)
        .order('checkin_at', { ascending: false })
        .limit(25);
      setTotalCheckins(count ?? 0);
      setUltimosCheckins((data ?? []) as Inscricao[]);
    } catch (err) {
      console.warn('Erro ao carregar contadores:', err);
    }
  }, [id, supabase]);

  const validarSessaoEquipe = useCallback(async (sess: EquipeSession): Promise<Evento | null> => {
    if (!sess || !id) return null;
    try {
      const area = sess.tipo === 'checkin_refeitorio'
        ? 'refeitorio'
        : (modoCheckin === 'refeitorio' ? 'refeitorio' : 'checkin');
      const res = await fetch(`/api/eventos/${id}/checkin/validar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ equipe_id: sess.equipeId, area }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        const erro = (json?.error as string | undefined) || '';
        if (erro.includes('Evento encerrado')) {
          setAcessoMotivo('evento_encerrado');
          setAcessoNegado(true);
        } else if (erro.includes('Check-in desativado')) {
          setAcessoMotivo('checkin_desativado');
          setAcessoNegado(true);
        } else if (erro.toLowerCase().includes('nao autorizado')) {
          setGateMsg('E-mail não autorizado para este evento.');
          setGateMsgTipo('error');
        } else {
          setGateMsg('Seu acesso ao check-in foi encerrado.');
          setGateMsgTipo('error');
        }
        throw new Error('Sessao invalida');
      }
      if (json?.operador) {
        const opTipo: EquipeSession['tipo'] = json.operador.tipo;
        const loc = (json.operador.local as {
          id: string;
          nome: string;
          tipo: 'plenaria' | 'refeitorio';
          ativo: boolean;
        } | null) || null;
        setOperadorLocal(loc);
        setOperadorCarregado(true);
        if (opTipo === 'checkin_refeitorio' || loc?.tipo === 'refeitorio') {
          setModoCheckin('refeitorio');
        } else if (opTipo === 'checkin' || loc?.tipo === 'plenaria') {
          setModoCheckin('plenaria');
        }
      } else {
        setOperadorLocal(null);
        setOperadorCarregado(true);
      }
      return (json?.evento as Evento) || null;
    } catch {
      clearEquipeSession();
      setEquipeSessao(null);
      setOperadorLocal(null);
      setOperadorCarregado(false);
      setScannerAtivo(false);
      setAcessoNegado(false);
      setLoadingEvento(false);
      return null;
    }
  }, [id, modoCheckin]);

  // ── Sincroniza vínculo do operador e recupera câmera/áudio ao focar ──
  useEffect(() => {
    const handleFocus = () => {
      const sess = getEquipeSession();
      if (sess && sess.eventoId === id) {
        void validarSessaoEquipe(sess);
      }
      unlockAudio();
    };
    window.addEventListener('focus', handleFocus);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleFocus();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [id, validarSessaoEquipe]);

  // ── Desbloqueio antecipado de áudio em mobile (iOS / Android) ──
  useEffect(() => {
    const unlock = () => {
      unlockAudio();
    };
    window.addEventListener('click', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
    window.addEventListener('pointerdown', unlock, { passive: true });
    return () => {
      window.removeEventListener('click', unlock);
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('pointerdown', unlock);
    };
  }, []);

  // ── Carrega Evento e Estrutura ─────────────────────────────
  useEffect(() => {
    if (verificandoSessao) return;

    if (precisaGate) {
      setLoadingEvento(false);
      return;
    }

    async function load() {
      let eventoEquipe: Evento | null = null;
      if (equipeSessao) {
        eventoEquipe = await validarSessaoEquipe(equipeSessao);
        if (!eventoEquipe) return;
      }
      const [evRes, estruturaRes] = await Promise.all([
        eventoEquipe
          ? Promise.resolve({ data: eventoEquipe })
          : supabase.from('eventos').select('id,nome,slug,departamento,data_inicio,data_fim,status,checkin_ativo,valor_inscricao').eq('id', id).single(),
        authenticatedFetch('/api/v1/estrutura'),
      ]);
      const eventoData = (evRes as { data?: Evento | null }).data ?? null;
      if (eventoData && eventoData.status !== 'programado') {
        setAcessoMotivo('evento_encerrado');
        setAcessoNegado(true);
        setLoadingEvento(false);
        return;
      }
      if (eventoData && eventoData.checkin_ativo !== true) {
        setAcessoMotivo('checkin_desativado');
        setAcessoNegado(true);
        setLoadingEvento(false);
        return;
      }
      if (eventoData) setEvento(eventoData);
      if (estruturaRes.ok) {
        const estrutura = await estruturaRes.json().catch(() => null as any);
        setSupervisoes((estrutura?.supervisoes as Supervisao[]) || []);
        setCampos((estrutura?.campos as Campo[]) || []);
      }
      setLoadingEvento(false);
      await carregarContadores();
    }
    load();
  }, [verificandoSessao, id, supabase, precisaGate, carregarContadores, equipeSessao, validarSessaoEquipe]);

  // ── Solicita Acesso Equipe ─────────────────────────────────
  async function solicitarAcesso(e: FormEvent) {
    e.preventDefault();
    setGateMsg(null);
    setGateMsgTipo('success');
    if (!id) {
      setGateMsg('Evento inválido.');
      setGateMsgTipo('error');
      return;
    }
    const email = emailAcesso.trim().toLowerCase();
    if (!email) {
      setGateMsg('Informe o e-mail cadastrado.');
      setGateMsgTipo('error');
      return;
    }
    if (!/\S+@\S+\.\S+/.test(email)) {
      setGateMsg('E-mail inválido.');
      setGateMsgTipo('error');
      return;
    }

    setSolicitando(true);
    try {
      const res = await fetch(`/api/eventos/${id}/checkin/solicitar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          funcao: modoCheckin === 'refeitorio' ? 'checkin_refeitorio' : 'checkin',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setGateMsg(json.error || 'Erro ao enviar acesso.');
        setGateMsgTipo('error');
        return;
      }
      const expiraEm = json.expira_em || new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
      const opTipo: EquipeSession['tipo'] = json.operador?.tipo || json.tipo || 'checkin';
      const sessao: EquipeSession = {
        eventoId: id,
        equipeId: json.equipe_id,
        tipo: opTipo,
        expiraEm,
        email,
      };
      setEquipeSession(sessao);
      setEquipeSessao(sessao);
      if (json.operador) {
        const loc = (json.operador.local as {
          id: string;
          nome: string;
          tipo: 'plenaria' | 'refeitorio';
          ativo: boolean;
        } | null) || null;
        setOperadorLocal(loc);
        setOperadorCarregado(true);
        if (opTipo === 'checkin_refeitorio' || loc?.tipo === 'refeitorio') {
          setModoCheckin('refeitorio');
        } else if (opTipo === 'checkin' || loc?.tipo === 'plenaria') {
          setModoCheckin('plenaria');
        }
      } else if (opTipo === 'checkin_refeitorio') {
        setModoCheckin('refeitorio');
      }
      setAcessoNegado(false);
      setAcessoMotivo(null);
      setLoadingEvento(true);
      setEmailAcesso('');
      setGateMsg('Acesso liberado. Abrindo check-in...');
      setGateMsgTipo('success');
    } catch {
      setGateMsg('Erro ao validar acesso.');
      setGateMsgTipo('error');
    } finally {
      setSolicitando(false);
    }
  }

  // ── Controle de Câmera e Lanterna com ZXing Nativo ───────
  const stopScanner = useCallback(async (atualizarEstado = true) => {
    scanLoopActiveRef.current = false;
    if (scanTimeoutRef.current) {
      clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getVideoTracks().forEach(track => {
        try { track.stop(); } catch { /* ignora */ }
      });
      streamRef.current = null;
    }
    if (videoElementRef.current) {
      try {
        videoElementRef.current.pause();
        videoElementRef.current.srcObject = null;
      } catch { /* ignora */ }
    }
    if (scannerRef.current) {
      const inst = scannerRef.current as { reset?: () => void };
      try { inst.reset?.(); } catch { /* ignora */ }
      scannerRef.current = null;
    }
    cameraErroRef.current = null;
    setTorchOn(false);
    if (atualizarEstado) setScannerAtivo(false);
  }, []);

  const toggleTorch = async () => {
    try {
      const track = streamRef.current?.getVideoTracks()[0];
      if (track) {
        const caps = (track.getCapabilities?.() || {}) as { torch?: boolean };
        if (caps.torch) {
          const proximo = !torchOn;
          await track.applyConstraints({
            advanced: [{ torch: proximo } as MediaTrackConstraintSet],
          });
          setTorchOn(proximo);
          return;
        }
      }
    } catch (e) {
      console.warn('Erro ao acionar lanterna:', e);
    }
    setTorchOn(prev => !prev);
  };

  async function iniciarScanner() {
    unlockAudio();
    if (iniciandoRef.current) return;
    iniciandoRef.current = true;
    setCameraMsg(null);
    setStatusDiagnostico('Iniciando câmera...');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraMsg('Seu navegador não suporta acesso à câmera.');
      setStatusDiagnostico('Câmera indisponível');
      iniciandoRef.current = false;
      return;
    }
    try {
      setScannerAtivo(true);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

      const container = document.getElementById(scannerElementId);
      if (!container) {
        setCameraMsg('Área da câmera não encontrada.');
        setStatusDiagnostico('Área da câmera não encontrada');
        await stopScanner();
        iniciandoRef.current = false;
        return;
      }

      // Garante elemento <video> dedicado dentro do container
      let videoEl = container.querySelector('video');
      if (!videoEl) {
        videoEl = document.createElement('video');
        videoEl.setAttribute('autoplay', 'true');
        videoEl.setAttribute('muted', 'true');
        videoEl.setAttribute('playsinline', 'true');
        videoEl.style.width = '100%';
        videoEl.style.height = '100%';
        videoEl.style.objectFit = 'cover';
        container.appendChild(videoEl);
      }
      videoElementRef.current = videoEl;

      // Resolução nativa de captura: 1280x720 ideal para etiquetas térmicas 2.5cm/3cm
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280, min: 640 },
          height: { ideal: 720, min: 480 },
        },
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});

      // Otimização de hardware: Foco contínuo quando disponível
      const track = stream.getVideoTracks()[0];
      if (track) {
        try {
          const caps = (track.getCapabilities?.() || {}) as { focusMode?: string[] };
          if (caps.focusMode && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            await track.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            });
          }
        } catch {
          // ignora se restrição avançada não for aceita
        }
      }

      // Import dinâmico do ZXing oficial com Hints para alta precisão (TRY_HARDER)
      const { BrowserMultiFormatReader, BarcodeFormat, DecodeHintType, NotFoundException, ChecksumException, FormatException } = await import('@zxing/library');
      const hints = new Map();
      hints.set(DecodeHintType.TRY_HARDER, true);
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);

      const codeReader = new BrowserMultiFormatReader(hints, 100);
      scannerRef.current = codeReader;

      setStatusDiagnostico('Procurando QR Code...');
      scanLoopActiveRef.current = true;
      framesCountRef.current = 0;

      // Loop de decodificação com resolução nativa do sensor
      const runDecodeLoop = () => {
        if (!scanLoopActiveRef.current) return;

        if (ignorandoRef.current || processando || pendingConfirm || resultado) {
          scanTimeoutRef.current = setTimeout(runDecodeLoop, 200);
          return;
        }

        if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          try {
            framesCountRef.current += 1;
            if (framesCountRef.current % 10 === 0) {
              setTelemetriaFrames(`${videoEl.videoWidth}x${videoEl.videoHeight} (${framesCountRef.current} f)`);
            }
            const decodeResult = codeReader.decode(videoEl);
            if (decodeResult && decodeResult.getText()) {
              void onQRCodeSuccess(decodeResult.getText());
            }
          } catch (err: unknown) {
            const isExpected =
              err instanceof NotFoundException ||
              err instanceof ChecksumException ||
              err instanceof FormatException;
            if (!isExpected) {
              const msg = String(err || '').trim();
              if (msg && !msg.includes('NotFoundException')) {
                console.warn('ZXing frame decode warning:', msg);
              }
            }
          }
        }

        scanTimeoutRef.current = setTimeout(runDecodeLoop, 80);
      };

      runDecodeLoop();
    } catch (err) {
      const msg = String(err || '').trim();
      const finalMsg = msg ? `Erro ao abrir a câmera: ${msg}` : 'Erro ao abrir a câmera.';
      setCameraMsg(finalMsg);
      setStatusDiagnostico('Falha ao abrir câmera');
      await stopScanner();
    } finally {
      iniciandoRef.current = false;
    }
  }

  useEffect(() => {
    return () => { void stopScanner(false); };
  }, [stopScanner]);

  // ── Auto-start scanner ao carregar ─────────────────────────
  useEffect(() => {
    if (!loadingEvento && !acessoNegado && !precisaGate && !modoManual && !scannerAtivo) {
      void iniciarScanner();
    }
  }, [loadingEvento, acessoNegado, precisaGate, modoManual]);

  // ── FASE 1: Leitura QR → Lookup com Validação Backend ───────
  async function consultarInscricao(tokenOuId: string) {
    if (processando || pendingConfirm) return;

    const tInicioConsulta = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (operadorLocal && !operadorLocal.ativo) {
      setResultado({
        estado: 'invalid',
        message: `O local "${operadorLocal.nome}" está inativo.`,
        bloqueadoMotivo: `O local "${operadorLocal.nome}" vinculado a este terminal está inativo. Registros bloqueados pela organização.`,
      });
      emitirSom('erro');
      vibrar('erro');
      return;
    }

    // Garante recuperação da sessão da equipe mais atualizada da memória ou storage
    let sessAtual = equipeSessao;
    if (!sessAtual?.equipeId) {
      const sessRecuperada = getEquipeSession();
      if (sessRecuperada?.eventoId === id && sessRecuperada.equipeId) {
        sessAtual = sessRecuperada;
        setEquipeSessao(sessRecuperada);
      }
    }

    ignorandoRef.current = true;
    setProcessando(true);
    setStatusDiagnostico('Validando inscrição...');

    // Aborta eventual requisição lookup anterior pendente
    if (lookupAbortControllerRef.current) {
      try { lookupAbortControllerRef.current.abort(); } catch { /* noop */ }
    }
    const controller = new AbortController();
    lookupAbortControllerRef.current = controller;

    try {
      const dataPlenaria = new Date().toISOString().slice(0, 10);
      const params = new URLSearchParams({
        token: tokenOuId,
        modo: modoCheckin,
        data_plenaria: dataPlenaria,
      });
      if (sessAtual?.equipeId) {
        params.set('equipe_id', sessAtual.equipeId);
      }

      const headers: Record<string, string> = {};
      if (sessAtual?.equipeId) {
        headers['x-evento-equipe-id'] = sessAtual.equipeId;
      }

      const timeoutId = setTimeout(() => controller.abort(), 15000);
      let res: Response;
      const tReqInicio = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        res = await fetch(`/api/eventos/${id}/checkin/lookup?${params}`, { headers, signal: controller.signal });
      } finally {
        clearTimeout(timeoutId);
      }
      const tReqFim = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const duracaoReq = Math.round(tReqFim - tReqInicio);

      const json = await res.json().catch(() => ({}));
      const tTotal = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tInicioConsulta);

      if (process.env.NODE_ENV !== 'production' || typeof window !== 'undefined') {
        console.debug(`[Checkin Performance] Lookup total: ${tTotal}ms (Rede/API: ${duracaoReq}ms)`);
      }

      if (!res.ok) {
        const backendMsg = (json?.message || json?.error || '').trim();
        const msgFormatada = backendMsg || (res.status === 403
          ? 'Terminal não autenticado. Identifique-se na equipe para validar credenciais.'
          : 'QR Code não reconhecido ou inválido.');
        setResultado({
          estado: 'invalid',
          message: msgFormatada,
          bloqueadoMotivo: msgFormatada,
        });
        emitirSom('erro');
        vibrar('erro');
        if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
        autoLiberarTimerRef.current = setTimeout(() => {
          voltarParaScan();
        }, 5000);
        return;
      }

      const status: string = json?.status ?? 'not_found';

      if (status === 'not_found') {
        setResultado({
          estado: 'invalid',
          message: json?.message || 'Inscrição não localizada para este QR Code.',
          bloqueadoMotivo: 'Esta credencial não foi localizada no cadastro do evento.',
        });
        emitirSom('erro');
        vibrar('erro');
        if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
        autoLiberarTimerRef.current = setTimeout(() => {
          voltarParaScan();
        }, 4000);
        return;
      }

      if (status === 'wrong_event') {
        const ins = json?.inscricao as Inscricao;
        setResultado({
          estado: 'wrong_event',
          inscricao: ins,
          message: 'Inscrição não pertence a este evento.',
          bloqueadoMotivo: 'Esta credencial pertence a outro evento da COMIEADEPA.',
        });
        emitirSom('erro');
        vibrar('erro');
        if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
        autoLiberarTimerRef.current = setTimeout(() => {
          voltarParaScan();
        }, 4000);
        return;
      }

      const ins = json?.inscricao as PendingConfirm['inscricao'];
      const ctx = json?.contexto as PendingConfirm['contexto'];
      const nomeSup   = supervisoes.find(s => s.id === ins.supervisao_id)?.nome ?? '-';
      const nomeCampo = campos.find(c => c.id === ins.campo_id)?.nome ?? '-';

      // ── Bloqueio 1: Pagamento Pendente / Cancelado ──────────
      if (ctx.pagamento_pendente || String(ins.status_pagamento || '').toLowerCase() === 'cancelado') {
        setResultado({
          estado: 'pagamento_pendente',
          inscricao: ins,
          nomeSup,
          nomeCampo,
          bloqueadoMotivo: ctx.pagamento_pendente
            ? 'Aguarde a confirmação do pagamento para liberar o acesso.'
            : 'Esta inscrição foi cancelada no sistema.',
        });
        emitirSom('erro');
        vibrar('erro');
        if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
        autoLiberarTimerRef.current = setTimeout(() => {
          voltarParaScan();
        }, 4000);
        return;
      }

      // ── Bloqueio 2: Presença já registrada hoje (Plenária) ───
      if (modoCheckin === 'plenaria' && ctx.plenaria_hoje) {
        setResultado({
          estado: 'already_plenaria',
          inscricao: ins,
          nomeSup,
          nomeCampo,
          dataPlenaria: ctx.data_plenaria,
          bloqueadoMotivo: `Participante já registrou presença nesta plenária${ctx.plenaria_hoje_operador ? ` por ${ctx.plenaria_hoje_operador}` : ''}.`,
        });
        emitirSom('erro');
        vibrar('erro');
        if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
        autoLiberarTimerRef.current = setTimeout(() => {
          voltarParaScan();
        }, 4000);
        return;
      }

      // ── Bloqueio 4: Sem alimentação ou sem saldo (Refeitório) 
      if (modoCheckin === 'refeitorio' && (ctx.sem_alimentacao || ctx.refeicoes_saldo <= 0)) {
        setResultado({
          estado: ctx.sem_alimentacao ? 'sem_alimentacao' : 'sem_saldo',
          inscricao: ins,
          nomeSup,
          nomeCampo,
          saldoRestante: ctx.refeicoes_saldo,
          bloqueadoMotivo: ctx.sem_alimentacao
            ? 'Esta inscrição não possui alimentação inclusa.'
            : 'Inscrição sem saldo de refeições disponíveis.',
        });
        emitirSom('erro');
        vibrar('erro');
        if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
        autoLiberarTimerRef.current = setTimeout(() => {
          voltarParaScan();
        }, 4000);
        return;
      }

      // ── Habilitado: Exibe Tela de Participante Encontrado ───
      setPendingConfirm({
        inscricao: ins,
        qrToken: tokenOuId,
        nomeSup,
        nomeCampo,
        contexto: ctx,
      });

    } catch (err: any) {
      const isTimeout = err?.name === 'AbortError';
      setResultado({
        estado: 'network_error',
        message: isTimeout ? 'Tempo limite esgotado ao consultar.' : 'Erro de conexão ao consultar inscrição.',
        bloqueadoMotivo: isTimeout
          ? 'O servidor demorou para responder. Verifique o sinal da internet e tente novamente.'
          : 'Falha temporária de comunicação com o servidor de check-in.',
      });
      emitirSom('erro');
      vibrar('erro');
      // Autoliberação da tela de erro após 4s para não travar a fila
      if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
      autoLiberarTimerRef.current = setTimeout(() => {
        voltarParaScan();
      }, 4000);
    } finally {
      lookupAbortControllerRef.current = null;
      setProcessando(false);
      setCapturandoCodigo(false);
    }
  }

  async function onQRCodeSuccess(qrText: string) {
    if (ignorandoRef.current || processando || pendingConfirm || resultado) return;

    const rawText = String(qrText || '').trim();
    setStatusDiagnostico('Código detectado');
    const qrToken = extractQrToken(rawText);

    if (qrToken && lastTokenRef.current) {
      const deltaMs = Date.now() - lastTokenRef.current.at;
      if (lastTokenRef.current.token === qrToken && deltaMs < 2500) return;
    }
    if (qrToken) lastTokenRef.current = { token: qrToken, at: Date.now() };

    // Trava atômica de captura para evitar requisições concorrentes
    ignorandoRef.current = true;
    setCapturandoCodigo(true);

    // Dispara imediatamente o "BIP" sonoro e vibração tátil ao capturar QR Code válido
    emitirSom('bip');
    vibrar('bip');

    if (!qrToken) {
      setCapturandoCodigo(false);
      setResultado({
        estado: 'invalid',
        message: 'QR Code não reconhecido.',
        bloqueadoMotivo: 'Código lido não possui formato válido de credencial.',
      });
      emitirSom('erro');
      vibrar('erro');
      return;
    }

    await consultarInscricao(qrToken);
  }

  // ── FASE 2: Confirmação Efetiva no Backend ───────────────────
  async function confirmarCheckin() {
    if (!pendingConfirm || confirmando) return;

    if (operadorLocal && !operadorLocal.ativo) {
      setPendingConfirm(null);
      setResultado({
        estado: 'invalid',
        inscricao: pendingConfirm.inscricao,
        nomeSup: pendingConfirm.nomeSup,
        nomeCampo: pendingConfirm.nomeCampo,
        bloqueadoMotivo: `O local "${operadorLocal.nome}" vinculado a este terminal está inativo.`,
      });
      emitirSom('erro');
      vibrar('erro');
      return;
    }

    setConfirmando(true);

    const { inscricao, qrToken, nomeSup, nomeCampo, contexto } = pendingConfirm;

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (equipeSessao?.equipeId) headers['x-evento-equipe-id'] = equipeSessao.equipeId;

      const opIdempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 18000);
      let res: Response;
      try {
        res = await fetch(`/api/eventos/${id}/checkin/registrar`, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            qr: qrToken,
            idempotency_key: opIdempotencyKey,
            equipe_id: equipeSessao?.equipeId,
            tipo_checkin: modoCheckin,
            data_plenaria: contexto.data_plenaria,
            sessao: contexto.sessao,
          }),
        });
      } finally {
        clearTimeout(timeoutId);
      }
      const json = await res.json().catch(() => ({}));

      setPendingConfirm(null);

      if (!res.ok) {
        const isServerOrGatewayError = res.status >= 500 || res.status === 429;
        setResultado({
          estado: isServerOrGatewayError ? 'network_error' : 'error',
          inscricao,
          nomeSup,
          nomeCampo,
          bloqueadoMotivo: isServerOrGatewayError
            ? 'O servidor demorou para responder ou está sobrecarregado. Tente novamente.'
            : (json?.error || json?.message || 'Erro ao registrar check-in no sistema.'),
        });
        emitirSom('erro');
        vibrar('erro');
        return;
      }

      const status = (json?.status as EstadoScan | undefined) ?? 'invalid';

      if (status === 'already' || status === 'already_plenaria') {
        setResultado({
          estado: status,
          inscricao,
          nomeSup,
          nomeCampo,
          dataPlenaria: json?.data_plenaria,
          bloqueadoMotivo: status === 'already'
            ? 'Check-in de entrada já havia sido realizado anteriormente.'
            : 'Presença já registrada para este participante nesta sessão.',
        });
        emitirSom('erro');
        vibrar('erro');
        return;
      }

      if (status === 'sem_saldo' || status === 'sem_alimentacao' || status === 'pagamento_pendente' || status === 'duplicate_rapida') {
        setResultado({
          estado: status,
          inscricao,
          nomeSup,
          nomeCampo,
          saldoRestante: json?.saldo_depois ?? null,
          bloqueadoMotivo: status === 'pagamento_pendente'
            ? 'Aguarde a confirmação do pagamento para liberar o acesso.'
            : status === 'sem_saldo'
              ? 'Inscrição sem saldo de refeições disponíveis.'
              : status === 'duplicate_rapida'
                ? 'Check-in repetido em menos de 10 segundos. Aguarde um instante.'
                : 'Esta inscrição não inclui alimentação.',
        });
        emitirSom('erro');
        vibrar('erro');
        return;
      }

      // Sucesso Real Confirmado pelo Backend!
      setResultado({
        estado: 'success',
        inscricao: json?.inscricao ?? inscricao,
        nomeSup,
        nomeCampo,
        saldoRestante: json?.saldo_depois ?? null,
      });
      emitirSom('sucesso');
      vibrar('sucesso');

      // Em alto fluxo, não bloquear a fila chamando validação de operador síncrona a cada bipe.
      // Apenas recarrega contadores em background se a página estiver visível.
      if (typeof window !== 'undefined' && !document.hidden) {
        setTimeout(() => void carregarContadores(), 500);
      }

      // Autoliberação da fila: após exibir a confirmação de sucesso,
      // retorna automaticamente para a câmera sem exigir clique manual do operador
      if (autoLiberarTimerRef.current) clearTimeout(autoLiberarTimerRef.current);
      autoLiberarTimerRef.current = setTimeout(() => {
        voltarParaScan();
      }, 1800);

    } catch {
      // Resposta incerta (timeout/rede): consulta o estado real antes de concluir falha
      try {
        const checkParams = new URLSearchParams({ token: qrToken, modo: modoCheckin });
        if (equipeSessao?.equipeId) checkParams.set('equipe_id', equipeSessao.equipeId);
        const checkRes = await fetch(`/api/eventos/${id}/checkin/lookup?${checkParams.toString()}`, {
          headers: equipeSessao?.equipeId ? { 'x-evento-equipe-id': equipeSessao.equipeId } : undefined,
        });
        if (checkRes.ok) {
          const checkJson = await checkRes.json().catch(() => ({}));
          if (checkJson?.status === 'already' || checkJson?.status === 'already_plenaria') {
            setPendingConfirm(null);
            setResultado({
              estado: checkJson.status,
              inscricao,
              nomeSup,
              nomeCampo,
              dataPlenaria: checkJson?.data_plenaria,
              bloqueadoMotivo: 'Confirmação já registrada no servidor.',
            });
            emitirSom('sucesso');
            vibrar('sucesso');
            return;
          }
        }
      } catch { /* fallback para falha de comunicação */ }

      setPendingConfirm(null);
      setResultado({
        estado: 'network_error',
        inscricao,
        nomeSup,
        nomeCampo,
        message: 'Erro de conexão ao confirmar check-in.',
        bloqueadoMotivo: 'O servidor demorou para responder. Verifique o sinal da internet e tente novamente.',
      });
      emitirSom('erro');
      vibrar('erro');
    } finally {
      setConfirmando(false);
    }
  }

  function voltarParaScan() {
    if (autoLiberarTimerRef.current) {
      clearTimeout(autoLiberarTimerRef.current);
      autoLiberarTimerRef.current = null;
    }
    if (lookupAbortControllerRef.current) {
      try { lookupAbortControllerRef.current.abort(); } catch { /* noop */ }
      lookupAbortControllerRef.current = null;
    }
    setResultado(null);
    setPendingConfirm(null);
    setCapturandoCodigo(false);
    setProcessando(false);
    ignorandoRef.current = false;
    setStatusDiagnostico('Procurando QR Code...');
    if (!scannerAtivo && !modoManual) {
      void iniciarScanner();
    }
  }

  function cancelarConfirmacao() {
    setPendingConfirm(null);
    voltarParaScan();
  }

  function alternarModo(novoModo: 'plenaria' | 'refeitorio') {
    if (modoForcado || modoCheckin === novoModo) return;
    if (equipeSessao?.tipo === 'checkin_refeitorio' && novoModo !== 'refeitorio') return;
    if (operadorLocal && operadorLocal.tipo !== novoModo) return;
    setPendingConfirm(null);
    setResultado(null);
    setModoCheckin(novoModo);
    voltarParaScan();
  }

  const carregarDadosRefeicoes = useCallback(async () => {
    if (!id) return;
    setCarregandoRefeicoes(true);
    setErroRefeicoes(null);
    try {
      const headers: Record<string, string> = {};
      if (equipeSessao?.equipeId) {
        headers['x-evento-equipe-id'] = equipeSessao.equipeId;
      }
      const res = await fetch(`/api/eventos/${id}/checkin/refeicoes`, { headers });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json?.error || 'Erro ao carregar dados de refeições.');
      }
      setDadosRefeicoes(json as DadosControleRefeicoes);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha na comunicação com o servidor.';
      setErroRefeicoes(msg);
    } finally {
      setCarregandoRefeicoes(false);
    }
  }, [id, equipeSessao]);

  const abrirControleRefeicoes = () => {
    setMenuOpen(false);
    setControleRefeicoesOpen(true);
    setDiaSelecionado(null);
    void carregarDadosRefeicoes();
  };

  // ── Busca Manual com Debounce ──────────────────────────────
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const qRaw = buscaManual.trim();
    if (manualMsg) setManualMsg(null);
    if (!qRaw || qRaw.length < MIN_BUSCA_MANUAL) {
      setResultadosManual([]);
      setBuscandoManual(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setBuscandoManual(true);
      try {
        const params = new URLSearchParams({
          q: qRaw,
          modo: modoCheckin,
        });
        if (equipeSessao?.equipeId) {
          params.set('equipe_id', equipeSessao.equipeId);
        }
        const headers: Record<string, string> = {};
        if (equipeSessao?.equipeId) {
          headers['x-evento-equipe-id'] = equipeSessao.equipeId;
        }

        const res = await fetch(`/api/eventos/${id}/checkin/busca-manual?${params}`, { headers });
        const json = await res.json().catch(() => ({}));
        if (res.ok && json.ok && Array.isArray(json.inscricoes)) {
          setResultadosManual(json.inscricoes as Inscricao[]);
        } else {
          setResultadosManual([]);
        }
      } catch (err) {
        console.warn('Erro ao buscar participante manualmente:', err);
        setResultadosManual([]);
      } finally {
        setBuscandoManual(false);
      }
    }, DEBOUNCE_MANUAL_MS);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [buscaManual, id, modoCheckin, equipeSessao]);

  const nomeSup   = (sid: string | null) => supervisoes.find(s => s.id === sid)?.nome ?? '-';
  const nomeCampo = (cid: string | null) => campos.find(c => c.id === cid)?.nome ?? '-';

  // ── Render: Gate de Acesso Equipe ──────────────────────────
  if (precisaGate) {
    return (
      <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-[#08101E] flex items-center justify-center p-4 sm:p-6 text-white font-sans pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))]">
        <div className="bg-[#0F1E36] border border-white/10 rounded-3xl shadow-2xl p-6 sm:p-8 w-full max-w-md mx-auto text-center">
          <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto mb-5 shadow-[0_0_20px_rgba(16,185,129,0.2)]">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h1 className="text-xl font-bold text-white tracking-wide">Acesso ao Check-in</h1>
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            Informe o e-mail cadastrado na equipe do evento para liberar o terminal de leitura.
          </p>

          <form onSubmit={solicitarAcesso} className="mt-6 space-y-4">
            <input
              type="email"
              placeholder="seu-email@exemplo.com"
              value={emailAcesso}
              onChange={e => setEmailAcesso(e.target.value)}
              className="w-full bg-[#08101E] border border-white/15 rounded-2xl px-4 py-3.5 text-base text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400 focus:ring-1 focus:ring-emerald-400 text-center transition"
              required
            />
            <button
              type="submit"
              disabled={solicitando}
              className="w-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white py-3.5 rounded-2xl text-sm font-bold shadow-lg shadow-emerald-500/25 transition disabled:opacity-50">
              {solicitando ? 'Validando acesso...' : 'Liberar terminal'}
            </button>
          </form>

          {gateMsg && (
            <div className={`mt-5 text-xs rounded-xl px-4 py-3 border font-medium ${gateMsgTipo === 'error'
              ? 'text-red-300 bg-red-950/60 border-red-800'
              : 'text-emerald-300 bg-emerald-950/60 border-emerald-800'}`}>
              {gateMsg}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Render: Carregando ─────────────────────────────────────
  if (verificandoSessao || loadingEvento) {
    return (
      <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-[#08101E] flex items-center justify-center font-sans p-4">
        <div className="text-center text-white">
          <div className="w-12 h-12 border-4 border-emerald-400 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-xs text-slate-400 tracking-wider uppercase font-semibold">Carregando Check-in...</p>
        </div>
      </div>
    );
  }

  // ── Render: Acesso Negado / Evento Inativo ─────────────────
  if (acessoNegado || !evento) {
    const mensagens: Record<AcessoMotivo, { titulo: string; corpo: string }> = {
      nao_autorizado: {
        titulo: 'Acesso não autorizado',
        corpo: 'Você não possui permissão para operar o check-in deste evento.',
      },
      evento_encerrado: {
        titulo: 'Evento encerrado',
        corpo: 'Este evento foi finalizado ou cancelado pela administração.',
      },
      checkin_desativado: {
        titulo: 'Check-in desativado',
        corpo: 'O check-in deste evento ainda não foi iniciado. Aguarde a liberação pela organização.',
      },
    };
    const msg = mensagens[acessoMotivo || 'nao_autorizado'];
    return (
      <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-[#08101E] flex items-center justify-center p-4 sm:p-6 text-white font-sans pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))]">
        <div className="bg-[#0F1E36] border border-white/10 rounded-3xl p-6 sm:p-8 text-center max-w-sm w-full mx-auto shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 flex items-center justify-center mx-auto mb-4 shadow-[0_0_20px_rgba(239,68,68,0.2)]">
            <XCircle className="w-8 h-8" />
          </div>
          <p className="text-white font-bold text-lg mb-2">{msg.titulo}</p>
          <p className="text-slate-400 text-xs mb-6 leading-relaxed">{msg.corpo}</p>
          <button
            onClick={() => router.push('/eventos')}
            className="w-full bg-slate-800 hover:bg-slate-700 text-white py-3 rounded-2xl font-semibold text-xs border border-white/10 transition">
            ← Voltar para Eventos
          </button>
        </div>
      </div>
    );
  }

  const periodoFormatado = formatEventoPeriodo(evento.data_inicio, evento.data_fim, evento.departamento);

  // ═══════════════════════════════════════════════════════════
  // SCREEN 3: TELA DE PARTICIPANTE ENCONTRADO
  // ═══════════════════════════════════════════════════════════
  const TelaParticipanteEncontrado = () => {
    if (!pendingConfirm) return null;
    const { inscricao: ins, nomeSup: ns, nomeCampo: nc, contexto: ctx } = pendingConfirm;
    const isRefeitorio = modoCheckin === 'refeitorio';
    const isPlenaria   = modoCheckin === 'plenaria';

    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#08101E]/95 backdrop-blur-md overflow-y-auto overflow-x-hidden p-3 sm:p-6 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))] animate-in fade-in duration-200">
        <div className="w-full max-w-md mx-auto my-auto flex flex-col">
          {/* Top Bar com Voltar */}
          <div className="flex items-center gap-3 mb-4">
            <button
              onClick={cancelarConfirmacao}
              disabled={confirmando}
              className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-white transition active:scale-95 shrink-0"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
            <h2 className="text-base font-bold text-white tracking-wide">Participante encontrado</h2>
          </div>

          {/* Card Central */}
          <div className="bg-[#0F1E36] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5 text-white">
            {/* Foto e Badge Superior */}
            <div className="flex flex-col items-center text-center">
              <div className="w-24 h-24 rounded-2xl overflow-hidden border-2 border-emerald-400/50 bg-slate-800 shadow-[0_0_20px_rgba(16,185,129,0.25)] flex items-center justify-center mb-3">
                {ins.foto_url ? (
                  <img
                    src={ins.foto_url}
                    alt={ins.nome_inscrito}
                    className="w-full h-full object-cover"
                    onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                  />
                ) : (
                  <User className="w-12 h-12 text-slate-500" />
                )}
              </div>

              {/* Badge de Inscrição Confirmada */}
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-bold tracking-wide uppercase mb-2">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Inscrição Confirmada
              </div>

              {/* Nome do Participante */}
              <h3 className="text-lg font-black text-white uppercase leading-snug max-w-full break-words">{ins.nome_inscrito}</h3>

              {/* Badges de Cargo e Matrícula */}
              <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 mt-2">
                {(ins.cargo_ministerial || ins.tipo_inscricao) && (
                  <span className="px-2.5 py-1 rounded-lg bg-blue-500/20 border border-blue-500/30 text-blue-300 text-[11px] font-bold uppercase tracking-wider">
                    {ins.cargo_ministerial || ins.tipo_inscricao}
                  </span>
                )}
                {ins.matricula && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 border border-white/10 text-slate-300 text-[11px] font-semibold">
                    REG. {ins.matricula}
                  </span>
                )}
              </div>

              {/* Local / Campo e Supervisão */}
              <div className="flex items-center gap-1.5 text-xs text-slate-400 mt-2 font-medium">
                <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{ns} · {nc}</span>
              </div>
            </div>

            {/* Divisor */}
            <div className="h-px bg-white/10" />

            {/* Detalhes Informativos */}
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between items-center py-1">
                <span className="text-slate-400">Evento</span>
                <span className="font-semibold text-white text-right max-w-[65%] truncate">{evento.nome}</span>
              </div>
              <div className="flex justify-between items-center py-1">
                <span className="text-slate-400">Categoria</span>
                <span className="font-semibold text-white">{ins.tipo_inscricao || ins.cargo_ministerial || 'Participante'}</span>
              </div>
              <div className="flex justify-between items-center py-1">
                <span className="text-slate-400">Alimentação</span>
                <span className={`font-semibold ${ins.alimentacao ? 'text-emerald-400' : 'text-slate-400'}`}>
                  {isRefeitorio ? `${ctx.refeicoes_saldo} refeições disponíveis` : ins.alimentacao ? '15 refeições inclusas' : 'Não inclusa'}
                </span>
              </div>
              <div className="flex justify-between items-center py-1">
                <span className="text-slate-400">Hospedagem</span>
                <span className="font-semibold text-slate-300">{ins.hospedagem ? 'Inclusa' : 'Não solicitada'}</span>
              </div>
            </div>

            {/* Painel Especial para Refeitório */}
            {isRefeitorio && (
              <div className="bg-[#08101E] border border-white/10 rounded-2xl p-3.5 flex justify-around text-center">
                <div>
                  <p className="text-[10px] text-slate-400 uppercase tracking-wider">Total</p>
                  <p className="text-lg font-black text-white">{ctx.refeicoes_total}</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 uppercase tracking-wider">Usadas</p>
                  <p className="text-lg font-black text-amber-400">{ctx.refeicoes_usadas}</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 uppercase tracking-wider">Saldo</p>
                  <p className={`text-lg font-black ${ctx.refeicoes_saldo > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {ctx.refeicoes_saldo}
                  </p>
                </div>
              </div>
            )}

            {/* Painel Especial para Plenária */}
            {isPlenaria && !ctx.plenaria_hoje && ctx.plenaria_ultimo_at && (
              <div className="bg-blue-950/50 border border-blue-800/60 rounded-2xl p-3 text-center text-xs text-blue-300">
                Última presença: {new Date(ctx.plenaria_ultimo_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
              </div>
            )}

            {/* Botões de Ação */}
            <div className="pt-2 space-y-3">
              <button
                onClick={() => void confirmarCheckin()}
                disabled={confirmando}
                className="w-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white font-black py-4 rounded-2xl shadow-lg shadow-emerald-500/25 transition flex items-center justify-center gap-2 text-base disabled:opacity-50"
              >
                {confirmando ? (
                  <>
                    <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Confirmando...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-5 h-5" />
                    <span>
                      {isRefeitorio ? 'Confirmar Refeição' : isPlenaria ? 'Confirmar Presença na Plenária' : 'Confirmar Check-in'}
                    </span>
                  </>
                )}
              </button>

              <button
                onClick={cancelarConfirmacao}
                disabled={confirmando}
                className="w-full bg-white/5 hover:bg-white/10 text-slate-300 font-semibold py-3 rounded-2xl border border-white/10 transition text-xs"
              >
                Cancelar / Voltar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // ═══════════════════════════════════════════════════════════
  // SCREEN 4: CHECK-IN REALIZADO COM SUCESSO!
  // ═══════════════════════════════════════════════════════════
  const TelaSucesso = () => {
    if (!resultado || resultado.estado !== 'success') return null;
    const ins = resultado.inscricao;
    const isRefeitorio = modoCheckin === 'refeitorio';

    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#08101E] overflow-y-auto overflow-x-hidden p-3 sm:p-6 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))] animate-in zoom-in-95 duration-200">
        <div className="w-full max-w-md mx-auto my-auto flex flex-col items-center text-center">
          {/* Círculo Verde com Pulso */}
          <div className="w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-400 text-emerald-400 flex items-center justify-center shadow-[0_0_35px_rgba(16,185,129,0.35)] mb-4">
            <CheckCircle2 className="w-10 h-10" />
          </div>

          <h2 className="text-xl font-bold text-white tracking-wide">Check-in realizado com sucesso!</h2>
          <p className="text-xs text-slate-400 mt-1">Acesso liberado e registrado na portaria do evento.</p>

          {/* Mini Card do Participante */}
          {ins && (
            <div className="w-full bg-[#0F1E36] border border-white/10 rounded-2xl p-4 mt-5 flex items-center gap-3.5 text-left shadow-xl">
              <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-800 border border-emerald-400/40 flex items-center justify-center shrink-0">
                {ins.foto_url ? (
                  <img src={ins.foto_url} alt={ins.nome_inscrito} className="w-full h-full object-cover" />
                ) : (
                  <User className="w-6 h-6 text-slate-500" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-white truncate uppercase">{ins.nome_inscrito}</p>
                <div className="flex items-center gap-1.5 mt-1">
                  {(ins.cargo_ministerial || ins.tipo_inscricao) && (
                    <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[10px] font-bold uppercase">
                      {ins.cargo_ministerial || ins.tipo_inscricao}
                    </span>
                  )}
                  {ins.matricula && (
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-semibold">
                      REG. {ins.matricula}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Lista de Detalhes da Leitura */}
          <div className="w-full bg-[#0F1E36]/60 border border-white/10 rounded-2xl p-4 space-y-3 mt-3 text-xs text-left">
            <div className="flex items-center gap-2.5 text-slate-300">
              <Calendar className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">{evento.nome}</span>
            </div>
            <div className="flex items-center gap-2.5 text-slate-300">
              <Clock className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
            </div>
            <div className="flex items-center gap-2.5 text-slate-300">
              <Ticket className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Tipo de check-in: <strong className="text-white">{isRefeitorio ? 'Refeitório' : 'Plenária'}</strong></span>
            </div>
            {isRefeitorio && resultado.saldoRestante != null && (
              <div className="flex items-center gap-2.5 text-slate-300">
                <Utensils className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Saldo restante: <strong className="text-emerald-400">{resultado.saldoRestante} refeições</strong></span>
              </div>
            )}
          </div>

          {/* Botão Próximo Participante (Liberação Imediata) */}
          <button
            onClick={voltarParaScan}
            className="w-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white font-black py-4 rounded-2xl shadow-lg shadow-emerald-500/25 transition flex items-center justify-center gap-2 mt-6 text-base cursor-pointer"
          >
            <Check className="w-5 h-5" />
            <span>Próximo Participante (Liberar Agora)</span>
          </button>
        </div>
      </div>
    );
  };

  // ═══════════════════════════════════════════════════════════
  // SCREEN 5: CREDENCIAMENTO BLOQUEADO
  // ═══════════════════════════════════════════════════════════
  const TelaBloqueio = () => {
    if (!resultado || resultado.estado === 'success' || resultado.estado === 'idle' || resultado.estado === 'processing') return null;
    const { estado, inscricao: ins, bloqueadoMotivo } = resultado;

    const isNetworkOrPending = estado === 'network_error' || estado === 'pending_confirm' || estado === 'error';
    const isAlready = estado === 'already' || estado === 'already_plenaria';

    const labelBadge =
      estado === 'network_error'
        ? 'FALHA DE COMUNICAÇÃO'
        : estado === 'pending_confirm'
          ? 'PENDENTE DE CONFIRMAÇÃO'
          : estado === 'pagamento_pendente'
            ? 'PAGAMENTO PENDENTE'
            : estado === 'already'
              ? 'CHECK-IN JÁ REALIZADO'
              : estado === 'already_plenaria'
                ? 'PRESENÇA JÁ REGISTRADA'
                : estado === 'sem_saldo' || estado === 'sem_alimentacao'
                  ? 'SEM REFEIÇÕES DISPONÍVEIS'
                  : estado === 'wrong_event'
                    ? 'OUTRO EVENTO'
                    : estado === 'error'
                      ? 'ERRO TEMPORÁRIO'
                      : 'QR CODE INVÁLIDO';

    const tituloTela = isNetworkOrPending
      ? (estado === 'pending_confirm' ? 'Processamento pendente' : 'Falha temporária de comunicação')
      : isAlready
        ? (estado === 'already_plenaria' ? 'Presença já registrada' : 'Check-in já realizado')
        : 'Credenciamento bloqueado';

    const subtituloTela = isNetworkOrPending
      ? 'Não foi possível confirmar com o servidor. Verifique a conexão e tente novamente.'
      : isAlready
        ? 'Este participante já possui registro confirmado.'
        : 'Esta inscrição não está habilitada para check-in.';

    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#08101E] overflow-y-auto overflow-x-hidden p-3 sm:p-6 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))] animate-in zoom-in-95 duration-200">
        <div className="w-full max-w-md mx-auto my-auto flex flex-col items-center text-center">
          {/* Círculo de Status (Âmbar para rede/já registrado, Vermelho para bloqueio real) */}
          <div className={`w-20 h-20 rounded-full flex items-center justify-center mb-4 border-2 ${
            isNetworkOrPending || isAlready
              ? 'bg-amber-500/20 border-amber-500 text-amber-400 shadow-[0_0_35px_rgba(245,158,11,0.35)]'
              : 'bg-red-500/20 border-red-500 text-red-500 shadow-[0_0_35px_rgba(239,68,68,0.35)]'
          }`}>
            {isNetworkOrPending || isAlready ? <AlertTriangle className="w-10 h-10" /> : <XCircle className="w-10 h-10" />}
          </div>

          <h2 className="text-xl font-bold text-white tracking-wide">{tituloTela}</h2>
          <p className="text-xs text-slate-400 mt-1">{subtituloTela}</p>

          {/* Mini Card do Participante */}
          {ins && (
            <div className="w-full bg-[#0F1E36] border border-white/10 rounded-2xl p-4 mt-5 flex items-center gap-3.5 text-left shadow-xl">
              <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-800 border border-red-500/40 flex items-center justify-center shrink-0">
                {ins.foto_url ? (
                  <img src={ins.foto_url} alt={ins.nome_inscrito} className="w-full h-full object-cover" />
                ) : (
                  <User className="w-6 h-6 text-slate-500" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-white truncate uppercase">{ins.nome_inscrito}</p>
                <div className="mt-1">
                  <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 text-[10px] font-bold uppercase tracking-wider">
                    {labelBadge}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Linhas Informativas */}
          {ins && (
            <div className="w-full bg-[#0F1E36]/60 border border-white/10 rounded-2xl p-4 space-y-2 mt-3 text-xs text-left">
              <div className="flex justify-between">
                <span className="text-slate-400">Evento</span>
                <span className="font-semibold text-white max-w-[65%] truncate">{evento.nome}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Categoria</span>
                <span className="font-semibold text-white">{ins.tipo_inscricao || ins.cargo_ministerial || 'Participante'}</span>
              </div>
              {ins.valor_final != null && ins.valor_final > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-400">Valor</span>
                  <span className="font-semibold text-white">R$ {Number(ins.valor_final).toFixed(2).replace('.', ',')}</span>
                </div>
              )}
            </div>
          )}

          {/* Card de Alerta com Motivo Real */}
          <div className="w-full bg-red-950/60 border border-red-800/80 rounded-2xl p-4 flex items-start gap-3 text-left mt-4 text-red-200 text-xs shadow-lg">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              {bloqueadoMotivo || 'Verifique o status da inscrição com a coordenação do evento.'}
            </p>
          </div>

          {/* Botão Voltar Imediato com aviso de retorno automático */}
          <button
            onClick={voltarParaScan}
            className="w-full bg-slate-800 hover:bg-slate-700 active:scale-95 text-white font-bold py-4 rounded-2xl border border-white/10 transition mt-6 text-sm cursor-pointer"
          >
            Voltar para câmera agora
          </button>
          <p className="text-[11px] text-slate-500 mt-2">
            A câmera reabrirá automaticamente em instantes para o próximo participante.
          </p>
        </div>
      </div>
    );
  };

  // ═══════════════════════════════════════════════════════════
  // SCREEN 6: MODAL / SHEET DE ÚLTIMOS CHECK-INS
  // ═══════════════════════════════════════════════════════════
  const ModalHistorico = () => {
    if (!historicoOpen) return null;

    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#08101E]/95 backdrop-blur-md overflow-x-hidden animate-in fade-in duration-200">
        <div className="w-full max-w-md mx-auto flex flex-col h-full p-3 sm:p-6 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))]">
          {/* Header do Sheet */}
          <div className="flex items-center justify-between pb-4 border-b border-white/10">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setHistoricoOpen(false)}
                className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-white transition active:scale-95 shrink-0"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-white tracking-wide truncate">Últimos Check-ins</h2>
                <p className="text-xs text-slate-400">{totalCheckins} check-ins realizados</p>
              </div>
            </div>
          </div>

          {/* Lista com scroll */}
          <div className="flex-1 overflow-y-auto py-4 space-y-2.5">
            {ultimosCheckins.length === 0 ? (
              <div className="py-16 text-center text-slate-400 text-xs">
                Nenhum check-in registrado recentemente.
              </div>
            ) : (
              ultimosCheckins.map(ins => (
                <div
                  key={ins.id}
                  className="bg-[#0F1E36] border border-white/10 rounded-2xl p-3 sm:p-3.5 flex items-center gap-3 shadow-sm min-w-0"
                >
                  <div className="w-10 h-10 rounded-full bg-slate-800 border border-emerald-400/30 overflow-hidden flex items-center justify-center shrink-0">
                    {ins.foto_url ? (
                      <img src={ins.foto_url} alt={ins.nome_inscrito} className="w-full h-full object-cover" />
                    ) : (
                      <User className="w-5 h-5 text-slate-500" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-white uppercase truncate">{ins.nome_inscrito}</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {ins.tipo_inscricao || 'Participante'} · {nomeSup(ins.supervisao_id)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-slate-400 font-medium">{fmtHora(ins.checkin_at)}</span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  };

  // ═══════════════════════════════════════════════════════════
  // MODAL: CONTROLE DE REFEIÇÕES (PAINEL DE AUDITORIA)
  // ═══════════════════════════════════════════════════════════
  const ModalControleRefeicoes = () => {
    if (!controleRefeicoesOpen) return null;

    const restauranteAtivo = filtroRestaurante !== 'todos'
      ? dadosRefeicoes?.restaurantes?.find(r => r.id === filtroRestaurante) ?? null
      : null;

    const totHoje = restauranteAtivo ? restauranteAtivo.total_hoje : (dadosRefeicoes?.total_hoje ?? 0);
    const totOntem = restauranteAtivo ? restauranteAtivo.total_ontem : (dadosRefeicoes?.total_ontem ?? 0);
    const totAcumulado = restauranteAtivo ? restauranteAtivo.total_acumulado : (dadosRefeicoes?.total_acumulado ?? 0);
    const diasList = restauranteAtivo ? restauranteAtivo.dias : (dadosRefeicoes?.dias ?? []);
    const diaDetalhe = diasList.find(d => d.data === diaSelecionado);
    const totalGeralEvento = dadosRefeicoes?.total_geral_evento ?? dadosRefeicoes?.total_acumulado ?? 0;

    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#08101E] overflow-y-auto overflow-x-hidden p-3 sm:p-6 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))] animate-in fade-in duration-200">
        <div className="w-full max-w-md mx-auto flex flex-col h-full min-h-0">
          {/* Header */}
          <div className="flex items-center justify-between pb-4 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setControleRefeicoesOpen(false)}
                className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-white transition active:scale-95 shrink-0"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                  <Utensils className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white tracking-wide leading-tight">Controle de Refeições</h2>
                  <p className="text-[11px] text-slate-400 truncate max-w-[200px]">{evento.nome}</p>
                </div>
              </div>
            </div>

            <button
              onClick={() => void carregarDadosRefeicoes()}
              disabled={carregandoRefeicoes}
              className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-slate-300 hover:text-white transition active:scale-95 shrink-0 disabled:opacity-50"
              title="Atualizar dados"
            >
              <RefreshCw className={`w-4 h-4 ${carregandoRefeicoes ? 'animate-spin text-emerald-400' : ''}`} />
            </button>
          </div>

          {/* Conteúdo com Scroll */}
          <div className="flex-1 overflow-y-auto py-4 space-y-3.5">
            {/* Estado de Carregamento Inicial */}
            {carregandoRefeicoes && !dadosRefeicoes && (
              <div className="py-20 text-center">
                <div className="w-10 h-10 border-4 border-emerald-400 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
                <p className="text-xs text-slate-400 uppercase tracking-wider font-semibold">
                  Carregando consumo de refeições...
                </p>
              </div>
            )}

            {/* Estado de Erro */}
            {erroRefeicoes && (
              <div className="bg-red-950/60 border border-red-800/80 rounded-2xl p-4 text-center space-y-2">
                <AlertTriangle className="w-6 h-6 text-red-400 mx-auto" />
                <p className="text-xs text-red-200 font-semibold">{erroRefeicoes}</p>
                <button
                  onClick={() => void carregarDadosRefeicoes()}
                  className="bg-red-900/60 hover:bg-red-800/80 text-white text-xs px-4 py-2 rounded-xl transition"
                >
                  Tentar novamente
                </button>
              </div>
            )}

            {/* Dados Carregados */}
            {dadosRefeicoes && (
              <>
                {/* ── FILTRO POR RESTAURANTE / REFEITÓRIO ── */}
                {dadosRefeicoes.restaurantes && dadosRefeicoes.restaurantes.length > 0 && (
                  <div className="bg-[#0F1E36] border border-white/10 rounded-2xl p-3 shadow-sm space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400 font-medium flex items-center gap-1.5">
                        <Utensils className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Restaurante / Refeitório</span>
                      </span>
                      {filtroRestaurante !== 'todos' && (
                        <button
                          onClick={() => {
                            setFiltroRestaurante('todos');
                            setDiaSelecionado(null);
                          }}
                          className="text-[11px] text-emerald-400 hover:text-emerald-300 font-semibold active:scale-95 transition"
                        >
                          Ver todos
                        </button>
                      )}
                    </div>

                    <div className="relative">
                      <select
                        value={filtroRestaurante}
                        onChange={e => {
                          setFiltroRestaurante(e.target.value);
                          setDiaSelecionado(null);
                        }}
                        className="w-full bg-[#08101E] border border-white/15 rounded-xl px-3 py-2.5 pr-8 text-xs text-white appearance-none focus:outline-none focus:border-emerald-400 font-medium cursor-pointer"
                      >
                        <option value="todos">
                          🍽️ Todos os restaurantes ({totalGeralEvento.toLocaleString('pt-BR')} ref.)
                        </option>
                        {dadosRefeicoes.restaurantes.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.id === '__sem_local__' ? '📍' : '🍽️'} {r.nome}
                            {!r.ativo && r.id !== '__sem_local__' ? ' (Inativo)' : ''} — {r.total_acumulado.toLocaleString('pt-BR')} ref. ({r.percentual}%)
                          </option>
                        ))}
                      </select>
                      <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-400">
                        <ChevronRight className="w-4 h-4 rotate-90" />
                      </div>
                    </div>
                  </div>
                )}

                {/* ── DOIS CARDS NO TOPO: HOJE E ONTEM ── */}
                <div className="grid grid-cols-2 gap-3">
                  {/* Card 1: Refeições hoje */}
                  <div className="bg-[#0F1E36] border border-white/10 rounded-2xl p-4 shadow-sm flex flex-col justify-between">
                    <div>
                      <span className="text-xs text-slate-400 font-medium">Refeições hoje</span>
                      <p className="text-3xl font-black text-emerald-400 mt-1 leading-none">
                        {totHoje.toLocaleString('pt-BR')}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-500 mt-2 font-medium truncate" title={restauranteAtivo ? restauranteAtivo.nome : 'Todos os restaurantes'}>
                      {restauranteAtivo ? restauranteAtivo.nome : 'Até o momento'}
                    </span>
                  </div>

                  {/* Card 2: Ontem */}
                  <div className="bg-[#0F1E36] border border-white/10 rounded-2xl p-4 shadow-sm flex flex-col justify-between">
                    <div>
                      <span className="text-xs text-slate-400 font-medium">Ontem</span>
                      <p className="text-3xl font-black text-white mt-1 leading-none">
                        {totOntem.toLocaleString('pt-BR')}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-500 mt-2 font-medium">Dia encerrado</span>
                  </div>
                </div>

                {/* ── CARD INFORMATIVO: TOTAL ACUMULADO ── */}
                <div className="bg-[#0F1E36]/70 border border-white/10 rounded-2xl px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-xs text-slate-400 block truncate">
                      {restauranteAtivo ? `Consumo: ${restauranteAtivo.nome}` : 'Consumo acumulado do evento'}
                    </span>
                    {restauranteAtivo && (
                      <span className="text-[10px] text-emerald-400 font-semibold block truncate">
                        {restauranteAtivo.percentual}% do total do evento ({totalGeralEvento.toLocaleString('pt-BR')} refeições)
                      </span>
                    )}
                  </div>
                  <span className="text-sm font-black text-emerald-400 shrink-0">
                    {totAcumulado.toLocaleString('pt-BR')} refeições
                  </span>
                </div>

                {/* ── CARD CONSUMO POR DIA ── */}
                <div className="bg-[#0F1E36] border border-white/10 rounded-2xl p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white tracking-wide">Consumo por dia</h3>
                      {restauranteAtivo && (
                        <p className="text-[11px] text-emerald-400 font-medium truncate">{restauranteAtivo.nome}</p>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold shrink-0">
                      {diasList.length} dias oficiais
                    </span>
                  </div>

                  {/* Lista de Dias */}
                  <div className="space-y-2.5 pt-1">
                    {diasList.map(d => {
                      const isSelecionado = diaSelecionado === d.data;
                      const isFuturo = d.status === 'futuro';
                      const isHoje = d.status === 'hoje';

                      return (
                        <div
                          key={d.data}
                          onClick={() => setDiaSelecionado(isSelecionado ? null : d.data)}
                          className={`flex items-center gap-2 p-1.5 rounded-xl cursor-pointer transition select-none ${
                            isSelecionado ? 'bg-white/10 ring-1 ring-emerald-400/50' : 'hover:bg-white/5'
                          }`}
                        >
                          {/* Data label */}
                          <div className="w-12 shrink-0 flex flex-col">
                            <span className="text-xs font-semibold text-slate-200">{d.dia_mes}</span>
                            <span className="text-[9px] text-slate-500 uppercase">{d.dia_semana}</span>
                          </div>

                          {/* Barra de Progresso */}
                          <div className="flex-1 h-3.5 bg-slate-800 rounded-full overflow-hidden mx-1 relative">
                            {d.total > 0 && (
                              <div
                                className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                                style={{ width: `${Math.max(d.percentual, 6)}%` }}
                              />
                            )}
                          </div>

                          {/* Quantidade */}
                          <div className="w-14 shrink-0 text-right">
                            {isFuturo ? (
                              <span className="text-xs text-slate-600 font-bold">—</span>
                            ) : d.total > 0 ? (
                              <span className={`text-xs font-bold ${isHoje ? 'text-emerald-400' : 'text-white'}`}>
                                {d.total.toLocaleString('pt-BR')}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-500 font-medium">0</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Detalhe da Data Selecionada */}
                  {diaDetalhe && (
                    <div className="mt-3 pt-3 border-t border-white/10 bg-[#08101E]/60 rounded-xl p-3 flex items-center justify-between text-xs animate-in fade-in duration-150">
                      <div>
                        <p className="font-bold text-white">
                          {diaDetalhe.dia_mes} ({diaDetalhe.dia_semana})
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {diaDetalhe.status === 'hoje'
                            ? 'Dia em andamento'
                            : diaDetalhe.status === 'futuro'
                              ? 'Data futura do evento'
                              : 'Dia encerrado'}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-black text-emerald-400 text-sm">
                          {diaDetalhe.status === 'futuro' ? '0 refeições' : `${diaDetalhe.total.toLocaleString('pt-BR')} refeições`}
                        </p>
                        {totAcumulado > 0 && diaDetalhe.total > 0 && (
                          <p className="text-[10px] text-slate-400">
                            {Math.round((diaDetalhe.total / totAcumulado) * 100)}% {restauranteAtivo ? 'deste local' : 'do total'}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* ── NOVA SEÇÃO: CONSUMO POR RESTAURANTE ── */}
                {dadosRefeicoes.restaurantes && dadosRefeicoes.restaurantes.length > 0 && (
                  <div className="bg-[#0F1E36] border border-white/10 rounded-2xl p-4 shadow-sm space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Utensils className="w-4 h-4 text-emerald-400" />
                        <h3 className="text-sm font-bold text-white tracking-wide">Consumo por restaurante</h3>
                      </div>
                      <span className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold">
                        {dadosRefeicoes.restaurantes.length} {dadosRefeicoes.restaurantes.length === 1 ? 'local' : 'locais'}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Toque em um restaurante para filtrar e visualizar seu histórico detalhado por dia.
                    </p>

                    <div className="space-y-2 pt-1">
                      {dadosRefeicoes.restaurantes.map(r => {
                        const isSelected = filtroRestaurante === r.id;

                        return (
                          <div
                            key={r.id}
                            onClick={() => {
                              setFiltroRestaurante(isSelected ? 'todos' : r.id);
                              setDiaSelecionado(null);
                            }}
                            className={`p-3 rounded-2xl border transition-all cursor-pointer select-none ${
                              isSelected
                                ? 'bg-emerald-500/15 border-emerald-400/60 ring-1 ring-emerald-400/40 shadow-sm'
                                : 'bg-[#08101E]/60 border-white/5 hover:border-white/15 hover:bg-[#08101E]/90'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-white text-xs truncate">
                                    {r.id === '__sem_local__' ? '📍' : '🍽️'} {r.nome}
                                  </span>
                                  {!r.ativo && r.id !== '__sem_local__' && (
                                    <span className="text-[9px] bg-red-600/80 text-white font-bold px-1.5 py-0.5 rounded">
                                      Inativo
                                    </span>
                                  )}
                                  {r.id === '__sem_local__' && (
                                    <span className="text-[9px] bg-slate-700 text-slate-300 font-medium px-1.5 py-0.5 rounded">
                                      Sem vínculo
                                    </span>
                                  )}
                                  {isSelected && (
                                    <span className="text-[9px] bg-emerald-500/30 text-emerald-300 font-bold px-1.5 py-0.5 rounded">
                                      Filtro ativo
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-400">
                                  <span>
                                    Hoje: <strong className="text-emerald-400 font-bold">{r.total_hoje.toLocaleString('pt-BR')}</strong>
                                  </span>
                                  <span>·</span>
                                  <span>
                                    Ontem: <strong className="text-slate-200 font-semibold">{r.total_ontem.toLocaleString('pt-BR')}</strong>
                                  </span>
                                </div>
                              </div>

                              <div className="text-right shrink-0">
                                <p className="text-xs font-black text-white leading-tight">
                                  {r.total_acumulado.toLocaleString('pt-BR')}{' '}
                                  <span className="text-[10px] font-normal text-slate-400">ref.</span>
                                </p>
                                <p className="text-[10px] text-emerald-400 font-bold mt-0.5">
                                  {r.percentual}% do total
                                </p>
                              </div>
                            </div>

                            {/* Barra de progresso proporcional do restaurante */}
                            <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mt-2.5">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  !r.ativo && r.id !== '__sem_local__' ? 'bg-amber-500' : 'bg-emerald-500'
                                }`}
                                style={{
                                  width: `${totalGeralEvento > 0 ? Math.max(Math.round((r.total_acumulado / totalGeralEvento) * 100), r.total_acumulado > 0 ? 3 : 0) : 0}%`,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Nota do Rodapé */}
                <p className="text-[11px] text-slate-500 text-center leading-relaxed px-2">
                  Os números são calculados a partir dos débitos oficiais registrados em evento_refeicoes_consumo.
                </p>

                {dadosRefeicoes.gerado_em && (
                  <p className="text-[10px] text-slate-600 text-center">
                    Atualizado às {new Date(dadosRefeicoes.gerado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ═══════════════════════════════════════════════════════════
  // SCREEN 7: DRAWER DE NAVEGAÇÃO / MENU LATERAL
  // ═══════════════════════════════════════════════════════════
  const DrawerMenu = () => {
    if (!menuOpen) return null;

    return (
      <div className="fixed inset-0 z-50 flex overflow-hidden">
        {/* Backdrop */}
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm transition-opacity"
          onClick={() => setMenuOpen(false)}
        />

        {/* Painel lateral */}
        <div className="relative w-full max-w-xs bg-[#08101E] border-r border-white/10 h-full flex flex-col p-5 sm:p-6 z-10 shadow-2xl text-white animate-in slide-in-from-left duration-200 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))]">
          {/* Header do Drawer */}
          <div className="flex items-start justify-between pb-6 border-b border-white/10">
            <div>
              <p className="text-[10px] text-emerald-400 font-bold uppercase tracking-widest">Portal Check-in</p>
              <h2 className="text-sm font-bold text-white mt-1 leading-snug">{evento.nome}</h2>
              <p className="text-xs text-slate-400 mt-1">{periodoFormatado}</p>
            </div>
            <button
              onClick={() => setMenuOpen(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-white transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Links de Navegação */}
          <div className="flex-1 py-6 space-y-2">
            <button
              onClick={() => { alternarModo('plenaria'); setMenuOpen(false); }}
              disabled={operadorLocal ? operadorLocal.tipo !== 'plenaria' : (equipeSessao?.tipo === 'checkin_refeitorio')}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-xs font-semibold transition ${
                modoCheckin === 'plenaria'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : (operadorLocal ? operadorLocal.tipo !== 'plenaria' : (equipeSessao?.tipo === 'checkin_refeitorio'))
                    ? 'text-slate-600 cursor-not-allowed opacity-50'
                    : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-3">
                <Users className="w-4 h-4" />
                <span>Plenária</span>
              </span>
              {((operadorLocal && operadorLocal.tipo !== 'plenaria') || (equipeSessao?.tipo === 'checkin_refeitorio')) && (
                <span className="text-[10px] bg-slate-800 text-slate-500 px-1.5 py-0.5 rounded">Bloqueado</span>
              )}
            </button>

            <button
              onClick={() => { alternarModo('refeitorio'); setMenuOpen(false); }}
              disabled={operadorLocal ? operadorLocal.tipo !== 'refeitorio' : false}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-xs font-semibold transition ${
                modoCheckin === 'refeitorio'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : operadorLocal && operadorLocal.tipo !== 'refeitorio'
                    ? 'text-slate-600 cursor-not-allowed opacity-50'
                    : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-3">
                <Utensils className="w-4 h-4" />
                <span>Refeitório</span>
              </span>
              {operadorLocal && operadorLocal.tipo !== 'refeitorio' && (
                <span className="text-[10px] bg-slate-800 text-slate-500 px-1.5 py-0.5 rounded">Bloqueado</span>
              )}
            </button>

            <button
              onClick={abrirControleRefeicoes}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-xs font-semibold text-slate-300 hover:bg-white/5 transition"
            >
              <Utensils className="w-4 h-4 text-emerald-400" />
              <span>Controle de Refeições</span>
            </button>

            <button
              onClick={() => { setHistoricoOpen(true); setMenuOpen(false); }}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-xs font-semibold text-slate-300 hover:bg-white/5 transition"
            >
              <FileText className="w-4 h-4" />
              <span>Relatórios</span>
            </button>

            <button
              onClick={toggleSom}
              className="w-full flex items-center justify-between px-4 py-3 rounded-2xl text-xs font-semibold text-slate-300 hover:bg-white/5 transition"
            >
              <span className="flex items-center gap-3">
                {somHabilitado ? <Volume2 className="w-4 h-4 text-emerald-400" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
                <span>Som do Scanner</span>
              </span>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                somHabilitado ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-800 text-slate-400'
              }`}>
                {somHabilitado ? 'ATIVO' : 'MUTADO'}
              </span>
            </button>
          </div>

          {/* Rodapé com Logo COMIEADEPA */}
          <div className="pt-6 border-t border-white/10 flex flex-col items-center text-center">
            <img
              src="/img/logo_comieadepa.png"
              alt="COMIEADEPA"
              className="h-10 w-auto object-contain opacity-80 mb-2"
              onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
            />
            <p className="text-[10px] text-slate-500">Sistema SISCOMIEADEPA · v1.0.0</p>
            {equipeSessao?.email && (
              <p className="text-[10px] text-slate-400 mt-1 truncate max-w-full">
                Operador: {equipeSessao.email}
              </p>
            )}
            <div className="mt-2 text-xs">
              {operadorLocal ? (
                <div className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold inline-flex items-center gap-1.5 ${
                  !operadorLocal.ativo
                    ? 'bg-red-500/15 border border-red-500/30 text-red-300'
                    : 'bg-white/5 border border-white/10 text-slate-200'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${operadorLocal.ativo ? 'bg-emerald-400' : 'bg-red-400 animate-pulse'}`} />
                  <span>{operadorLocal.tipo === 'plenaria' ? '🏛️' : '🍽️'} {operadorLocal.nome}</span>
                  {!operadorLocal.ativo && <span className="text-red-400 font-bold ml-1">(Inativo)</span>}
                </div>
              ) : (
                <span className="text-[11px] text-slate-500">Terminal: Local não definido</span>
              )}
            </div>
            <button
              onClick={() => {
                clearEquipeSession();
                setEquipeSessao(null);
                setMenuOpen(false);
              }}
              className="mt-3 text-xs text-red-400 hover:text-red-300 flex items-center gap-1.5 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Encerrar sessão</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  // ═══════════════════════════════════════════════════════════
  // RENDER PRINCIPAL (LAYOUT)
  // ═══════════════════════════════════════════════════════════
  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-[#08101E] text-white font-sans flex flex-col selection:bg-emerald-500 selection:text-white">
      {/* Estilos para animação laser e customização da câmera */}
      <style jsx global>{`
        @keyframes scanLaser {
          0% { top: 8%; opacity: 0.6; }
          50% { top: 92%; opacity: 1; }
          100% { top: 8%; opacity: 0.6; }
        }
        .animate-scan-laser {
          animation: scanLaser 2.2s ease-in-out infinite;
        }
        #qr-scanner-region {
          border: none !important;
          background: #000 !important;
          position: relative;
          width: 100% !important;
          max-width: 100% !important;
          overflow: hidden !important;
        }
        #qr-scanner-region video {
          width: 100% !important;
          max-width: 100% !important;
          height: 100% !important;
          object-fit: cover !important;
          border-radius: 1.5rem !important;
        }
        #qr-scanner-region img,
        #qr-scanner-region span,
        #qr-scanner-region button {
          display: none !important;
        }
      `}</style>

      {/* Modais e Overlays */}
      <TelaParticipanteEncontrado />
      <TelaSucesso />
      <TelaBloqueio />
      <ModalHistorico />
      <ModalControleRefeicoes />
      <DrawerMenu />

      {/* ── CABEÇALHO DO EVENTO ───────────────────────────────── */}
      <header className="bg-[#0D1D35] border-b border-white/10 px-3 sm:px-4 py-2.5 sm:py-3 flex flex-col gap-2 shrink-0 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))]">
        <div className="flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              onClick={() => setMenuOpen(true)}
              className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-white transition active:scale-95 shrink-0"
              aria-label="Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-white uppercase tracking-tight truncate leading-tight">
                {evento.nome}
              </h1>
              <p className="text-[11px] text-slate-400 truncate flex items-center gap-1 mt-0.5">
                <MapPin className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>{periodoFormatado}</span>
              </p>
            </div>
          </div>

          {/* Contador de Check-ins / Refeições Hoje Badge */}
          <button
            onClick={() => (modoCheckin === 'refeitorio' ? abrirControleRefeicoes() : setHistoricoOpen(true))}
            className="bg-[#08101E] border border-white/10 hover:border-emerald-400/40 rounded-2xl px-2.5 sm:px-3 py-1.5 flex flex-col items-end transition shrink-0"
          >
            <span className="text-[9px] text-slate-400 uppercase tracking-widest font-semibold leading-none">
              {modoCheckin === 'refeitorio' ? 'Refeições Hoje' : 'Check-ins'}
            </span>
            <span className="text-sm sm:text-base font-black text-emerald-400 leading-none mt-1">
              {modoCheckin === 'refeitorio'
                ? (operadorLocal
                    ? (dadosRefeicoes?.restaurantes?.find(r => r.id === operadorLocal.id)?.total_hoje ?? 0)
                    : (dadosRefeicoes?.total_hoje ?? 0))
                : totalCheckins}
            </span>
          </button>
        </div>

        {/* ── IDENTIFICAÇÃO DO LOCAL / TERMINAL ── */}
        <div className="pt-2 border-t border-white/5 flex items-center justify-between gap-2 min-w-0">
          {operadorCarregado && operadorLocal ? (
            <div className={`inline-flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-xl text-xs font-semibold max-w-[68%] sm:max-w-[75%] min-w-0 ${
              !operadorLocal.ativo
                ? 'bg-red-500/15 border border-red-500/30 text-red-300'
                : operadorLocal.tipo === 'plenaria'
                  ? 'bg-blue-500/15 border border-blue-500/30 text-blue-200'
                  : 'bg-amber-500/15 border border-amber-500/30 text-amber-200'
            }`}>
              <span className={`w-2 h-2 rounded-full shrink-0 ${
                !operadorLocal.ativo ? 'bg-red-400 animate-pulse' : 'bg-emerald-400'
              }`} />
              <span className="text-[10px] uppercase tracking-wider font-bold shrink-0">
                {operadorLocal.tipo === 'plenaria' ? '🏛️ Plenária' : '🍽️ Refeitório'}:
              </span>
              <span className="font-bold text-white truncate min-w-0">
                {operadorLocal.nome}
              </span>
              {!operadorLocal.ativo && (
                <span className="text-[9px] bg-red-600 px-1.5 py-0.5 rounded text-white font-bold shrink-0 ml-1">
                  INATIVO
                </span>
              )}
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl bg-slate-800/80 border border-white/10 text-slate-300 text-xs font-medium min-w-0">
              <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" />
              <span className="text-[10px] text-slate-400 shrink-0">Terminal:</span>
              <span className="font-semibold text-slate-200 truncate">Local não definido</span>
            </div>
          )}

          {equipeSessao?.email && (
            <span className="text-[10px] text-slate-400 truncate max-w-[110px] sm:max-w-[140px] shrink-0 text-right" title={equipeSessao.email}>
              👤 {equipeSessao.email.split('@')[0]}
            </span>
          )}
        </div>
      </header>

      {/* ── ABAS DE MODO (Plenária / Refeitório) ─────── */}
      <nav className="bg-[#0D1D35] px-2 flex border-b border-white/10 shrink-0 w-full">
        {(['plenaria', 'refeitorio'] as const).map(m => {
          const ativo = modoCheckin === m;
          const label = m === 'plenaria' ? 'Plenária' : 'Refeitório';
          const Icon = m === 'plenaria' ? Users : Utensils;
          const bloqueadoPorLocal = (operadorLocal ? operadorLocal.tipo !== m : false) || (equipeSessao?.tipo === 'checkin_refeitorio' && m !== 'refeitorio');

          return (
            <button
              key={m}
              onClick={() => alternarModo(m)}
              disabled={!!modoForcado || bloqueadoPorLocal}
              title={bloqueadoPorLocal ? (equipeSessao?.tipo === 'checkin_refeitorio' ? 'Operador de Refeitório restrito a este modo' : `Operador vinculado a ${operadorLocal?.tipo === 'plenaria' ? 'Plenária' : 'Refeitório'}`) : undefined}
              className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 border-b-2 transition ${
                ativo
                  ? 'border-emerald-400 text-emerald-400'
                  : bloqueadoPorLocal
                    ? 'border-transparent text-slate-600 cursor-not-allowed opacity-50'
                    : 'border-transparent text-slate-400 hover:text-white'
              } ${modoForcado || bloqueadoPorLocal ? 'cursor-default' : ''}`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
              {bloqueadoPorLocal && (
                <span className="text-[9px] lowercase bg-slate-800 text-slate-500 px-1.5 py-0.5 rounded ml-1">
                  bloqueado
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* ── TOGGLE CÂMERA / MANUAL ───────────────────────────── */}
      <div className="px-4 py-3 shrink-0 w-full">
        <div className="max-w-xs mx-auto bg-[#0F1E36] border border-white/10 rounded-2xl p-1 flex">
          <button
            onClick={() => {
              setModoManual(false);
              setBuscaManual('');
              setResultadosManual([]);
              void iniciarScanner();
            }}
            className={`flex-1 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
              !modoManual
                ? 'bg-slate-800 text-emerald-400 shadow border border-emerald-500/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            <span>Câmera</span>
          </button>
          <button
            onClick={() => {
              setModoManual(true);
              void stopScanner();
              setResultado(null);
            }}
            className={`flex-1 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
              modoManual
                ? 'bg-slate-800 text-emerald-400 shadow border border-emerald-500/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Manual</span>
          </button>
        </div>
      </div>

      {/* ── CORPO PRINCIPAL ──────────────────────────────────── */}
      <main className="w-full max-w-full flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))]">
        {/* Banner de Alerta se o Local estiver Inativo */}
        {operadorLocal && !operadorLocal.ativo && (
          <div className="max-w-sm mx-auto mb-3 bg-red-950/80 border border-red-800 rounded-2xl p-3.5 text-center text-xs text-red-200 flex items-center justify-center gap-2.5 shadow-lg">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
            <div className="text-left">
              <p className="font-bold text-white">Local Inativo</p>
              <p className="text-[11px] text-red-300">
                O local <strong>{operadorLocal.nome}</strong> foi inativado. Check-ins estão suspensos pela coordenação.
              </p>
            </div>
          </div>
        )}

        {/* ═══ MODO CÂMERA (SCREEN 1) ═══════════════════════════ */}
        {!modoManual && (
          <div className="w-full max-w-sm mx-auto flex flex-col items-center">
            {/* Viewfinder da Câmera */}
            <div className="w-full aspect-square relative rounded-3xl overflow-hidden bg-black border border-white/10 shadow-2xl flex items-center justify-center">
              {/* Elemento Html5Qrcode */}
              <div id={scannerElementId} className="w-full h-full" />

              {/* Botão de Som Mute/Unmute Flutuante */}
              <button
                onClick={toggleSom}
                className={`absolute top-3.5 left-3.5 z-20 w-10 h-10 rounded-full backdrop-blur-md border border-white/15 flex items-center justify-center transition active:scale-95 shadow-lg ${
                  somHabilitado ? 'bg-black/60 text-emerald-400 hover:text-white' : 'bg-red-950/80 text-red-400 border-red-500/30'
                }`}
                title={somHabilitado ? 'Silenciar scanner' : 'Ativar som do scanner'}
                aria-label={somHabilitado ? 'Silenciar som' : 'Ativar som'}
              >
                {somHabilitado ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              {/* Botão de Lanterna Flutuante */}
              <button
                onClick={toggleTorch}
                className={`absolute top-3.5 right-3.5 z-20 w-10 h-10 rounded-full backdrop-blur-md border border-white/15 flex items-center justify-center transition active:scale-95 shadow-lg ${
                  torchOn ? 'bg-amber-400 text-black' : 'bg-black/60 text-white'
                }`}
                title="Alternar lanterna"
              >
                <Flashlight className="w-4 h-4" />
              </button>

              {/* Indicador Visual Imediato de Código Capturado */}
              {capturandoCodigo && (
                <div className="absolute top-16 inset-x-4 z-30 bg-emerald-500 text-slate-950 font-bold text-xs py-2 px-3 rounded-2xl flex items-center justify-between shadow-2xl animate-pulse">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-3.5 h-3.5 border-2 border-slate-950 border-t-transparent rounded-full animate-spin shrink-0" />
                    <span className="truncate">Código capturado! Consultando participante...</span>
                  </div>
                  <button
                    onClick={voltarParaScan}
                    className="ml-2 bg-slate-950 hover:bg-slate-900 text-white text-[10px] font-bold px-2.5 py-1 rounded-xl uppercase tracking-wider shrink-0 active:scale-95 transition"
                    title="Cancelar consulta e liberar câmera"
                  >
                    Cancelar
                  </button>
                </div>
              )}

              {/* Cantoneiras Verdes e Laser */}
              {scannerAtivo && (
                <div className="absolute inset-0 pointer-events-none z-10 p-7">
                  <div className="relative w-full h-full">
                    {/* Cantoneira Superior Esquerda */}
                    <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                    {/* Cantoneira Superior Direita */}
                    <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                    {/* Cantoneira Inferior Esquerda */}
                    <div className="absolute bottom-12 left-0 w-8 h-8 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                    {/* Cantoneira Inferior Direita */}
                    <div className="absolute bottom-12 right-0 w-8 h-8 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />

                    {/* Laser de Leitura Animado */}
                    <div className="absolute left-2 right-2 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_12px_#10b981] animate-scan-laser" />
                  </div>
                </div>
              )}

              {/* Banner Inferior de Instrução sobreposto */}
              <div className="absolute bottom-3 left-3 right-3 z-20 bg-black/80 backdrop-blur-md border border-white/10 py-2.5 px-3 rounded-2xl flex flex-col items-center justify-center gap-1 text-[11px] text-white/90 text-center font-medium shadow-lg">
                <div className="flex items-center justify-center gap-2">
                  <QrCode className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Posicione o QR Code da credencial no centro da câmera</span>
                </div>
                {scannerAtivo && (
                  <div className="flex items-center justify-center gap-2 text-[10px] text-emerald-400 font-semibold tracking-wide flex-wrap">
                    <span className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping inline-block" />
                      <span>{statusDiagnostico}</span>
                    </span>
                    {telemetriaFrames && (
                      <span className="text-[9px] text-slate-400 font-mono bg-white/5 px-2 py-0.5 rounded-full border border-white/10">
                        {telemetriaFrames}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Fallback se câmera parada */}
              {!scannerAtivo && (
                <div className="absolute inset-0 bg-[#08101E] flex flex-col items-center justify-center p-6 text-center z-10">
                  <QrCode className="w-12 h-12 text-slate-500 mb-3" />
                  <p className="text-xs text-slate-400 mb-4">Câmera desativada</p>
                  <button
                    onClick={() => void iniciarScanner()}
                    className="bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white font-bold px-6 py-3 rounded-2xl text-xs shadow-lg shadow-emerald-500/20 transition flex items-center gap-2"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Iniciar câmera</span>
                  </button>
                </div>
              )}
            </div>

            {/* Mensagem de Erro de Câmera */}
            {cameraMsg && (
              <p className="text-amber-400 text-center mt-3 text-xs font-semibold px-2">{cameraMsg}</p>
            )}

            {/* Atalho Rápido para Controle de Refeições no modo Refeitório */}
            {modoCheckin === 'refeitorio' && (
              <button
                onClick={abrirControleRefeicoes}
                className="w-full mt-3 bg-gradient-to-r from-emerald-950/70 via-[#0F1E36] to-emerald-950/70 hover:from-emerald-900/80 hover:to-[#132746] border border-emerald-500/30 rounded-2xl py-2.5 px-4 text-xs font-semibold text-emerald-300 flex items-center justify-between transition active:scale-95 shadow-sm"
              >
                <span className="flex items-center gap-2">
                  <Utensils className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Acompanhar Controle de Refeições</span>
                </span>
                <span className="flex items-center gap-1 text-[11px] text-emerald-400 font-bold">
                  <span>Ver consumo</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </button>
            )}

            {/* Controles Inferiores da Câmera (Screen 1 footer) */}
            <div className="w-full space-y-2 mt-4">
              {/* Barra de Status e Teste de Som do Terminal */}
              <div className="w-full bg-[#0F1E36]/80 border border-white/10 rounded-2xl p-2.5 px-3 flex items-center justify-between gap-2 shadow-sm text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${somHabilitado && audioPronto ? 'bg-emerald-400 animate-pulse' : !somHabilitado ? 'bg-slate-500' : 'bg-amber-400 animate-ping'}`} />
                  <span className="text-[11px] text-slate-300 truncate">
                    {!somHabilitado ? 'Som desativado' : audioPronto ? 'BIP ativo e pronto' : 'Toque para liberar áudio'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={testarBip}
                    disabled={testandoSom}
                    className="bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold px-2.5 py-1 rounded-xl transition active:scale-95 disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                    title="Testar som do BIP agora"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{testandoSom ? 'Tocando...' : 'Testar BIP'}</span>
                  </button>

                  <button
                    onClick={toggleSom}
                    className="bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-[11px] font-semibold px-2 py-1 rounded-xl transition active:scale-95"
                    title={somHabilitado ? 'Silenciar BIP' : 'Ativar BIP'}
                  >
                    {somHabilitado ? 'Silenciar' : 'Ativar'}
                  </button>
                </div>
              </div>

              <div className="w-full flex items-center justify-between gap-3">
                <button
                  onClick={() => setHistoricoOpen(true)}
                  className="flex-1 bg-[#0F1E36] hover:bg-slate-800 border border-white/10 rounded-2xl py-3 px-4 text-xs font-semibold text-slate-200 flex items-center justify-between transition active:scale-95 shadow-sm"
                >
                  <span className="flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Últimos Check-ins</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </button>

                <button
                  onClick={() => {
                    if (scannerAtivo) {
                      void stopScanner();
                    } else {
                      void iniciarScanner();
                    }
                  }}
                  className="bg-[#0F1E36] hover:bg-slate-800 border border-white/10 rounded-2xl py-3 px-4 text-xs font-semibold text-slate-300 transition active:scale-95 shadow-sm"
                >
                  {scannerAtivo ? 'Parar câmera' : 'Ativar câmera'}
                </button>
              </div>
            </div>

            {/* Quick Preview dos Últimos 3 Check-ins */}
            <div className="w-full mt-6">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Recentes</h3>
                <button
                  onClick={() => setHistoricoOpen(true)}
                  className="text-[11px] text-emerald-400 hover:underline font-semibold"
                >
                  Ver todos
                </button>
              </div>

              {ultimosCheckins.length === 0 ? (
                <div className="bg-[#0F1E36]/40 border border-white/5 rounded-2xl p-4 text-center text-slate-500 text-xs">
                  Nenhum check-in realizado ainda neste terminal.
                </div>
              ) : (
                <div className="space-y-2">
                  {ultimosCheckins.slice(0, 3).map(ins => (
                    <div
                      key={ins.id}
                      className="bg-[#0F1E36] border border-white/10 rounded-2xl p-3 flex items-center justify-between gap-2 shadow-sm"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-slate-800 border border-emerald-400/20 overflow-hidden flex items-center justify-center shrink-0">
                          {ins.foto_url ? (
                            <img src={ins.foto_url} alt={ins.nome_inscrito} className="w-full h-full object-cover" />
                          ) : (
                            <User className="w-4 h-4 text-slate-500" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white uppercase truncate">{ins.nome_inscrito}</p>
                          <p className="text-[10px] text-slate-400 truncate">{nomeSup(ins.supervisao_id)}</p>
                        </div>
                      </div>
                      <span className="text-[10px] text-slate-400 font-medium shrink-0">{fmtHora(ins.checkin_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ═══ MODO MANUAL (SCREEN 2) ═══════════════════════════ */}
        {modoManual && (
          <div className="w-full max-w-sm mx-auto space-y-4">
            {/* Header da Busca */}
            <div>
              <h2 className="text-lg font-bold text-white tracking-wide">Consultar credencial</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Digite o código, CPF ou número da inscrição para realizar o check-in.
              </p>
            </div>

            {/* Input de Busca */}
            <div className="relative">
              <div className="relative flex items-center bg-[#0F1E36] border border-white/10 focus-within:border-emerald-400 focus-within:ring-1 focus-within:ring-emerald-400 rounded-2xl px-4 py-3.5 transition shadow-inner">
                <Search className="w-4 h-4 text-slate-400 mr-2.5 shrink-0" />
                <input
                  type="text"
                  placeholder="Código, CPF ou inscrição"
                  value={buscaManual}
                  onChange={e => setBuscaManual(e.target.value)}
                  autoFocus
                  className="w-full bg-transparent text-white placeholder-slate-500 text-base focus:outline-none"
                />
                {buscaManual && (
                  <button
                    onClick={() => setBuscaManual('')}
                    className="p-1 rounded-full text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Botão Primário Verde da Tela 2 */}
              <button
                onClick={() => {
                  if (buscaManual.trim().length >= MIN_BUSCA_MANUAL && resultadosManual.length > 0) {
                    void consultarInscricao(resultadosManual[0].qr_code || resultadosManual[0].id);
                  }
                }}
                disabled={buscandoManual || buscaManual.trim().length < MIN_BUSCA_MANUAL}
                className="w-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white font-bold py-3.5 px-4 rounded-2xl text-xs shadow-lg shadow-emerald-500/20 transition flex items-center justify-center gap-2 mt-3 disabled:opacity-40"
              >
                <Search className="w-4 h-4" />
                <span>Buscar Participante</span>
              </button>
            </div>

            {/* Indicador de carregamento */}
            {buscandoManual && (
              <div className="flex justify-center py-4">
                <div className="w-6 h-6 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
              </div>
            )}

            {/* Feedback de busca curta */}
            {!buscandoManual && buscaManual.trim().length > 0 && buscaManual.trim().length < MIN_BUSCA_MANUAL && (
              <p className="text-slate-500 text-center text-xs py-2">
                Digite pelo menos {MIN_BUSCA_MANUAL} caracteres para buscar.
              </p>
            )}

            {/* Feedback sem resultados */}
            {!buscandoManual && buscaManual.trim().length >= MIN_BUSCA_MANUAL && resultadosManual.length === 0 && (
              <div className="bg-[#0F1E36]/40 border border-white/5 rounded-2xl p-6 text-center text-slate-400 text-xs">
                Nenhum participante localizado com esse termo.
              </div>
            )}

            {/* Lista de Resultados */}
            <div className="space-y-2.5 pt-2">
              {resultadosManual.map(ins => {
                const isPago = ['pago', 'isento'].includes(String(ins.status_pagamento || '').toLowerCase());

                return (
                  <div
                    key={ins.id}
                    className="bg-[#0F1E36] border border-white/10 rounded-2xl p-4 shadow-sm hover:border-emerald-500/30 transition flex flex-col gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-slate-800 border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                          {ins.foto_url ? (
                            <img src={ins.foto_url} alt={ins.nome_inscrito} className="w-full h-full object-cover" />
                          ) : (
                            <User className="w-5 h-5 text-slate-500" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white uppercase truncate">{ins.nome_inscrito}</p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {nomeSup(ins.supervisao_id)} · {nomeCampo(ins.campo_id)}
                          </p>
                          {ins.cpf && (
                            <p className="text-[10px] text-slate-500 mt-0.5">CPF: {maskCpf(ins.cpf)}</p>
                          )}
                        </div>
                      </div>

                      {/* Status Pagamento Pill */}
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                        isPago ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'
                      }`}>
                        {PAGAMENTO_LABELS[ins.status_pagamento] ?? ins.status_pagamento}
                      </span>
                    </div>

                    {/* Botão de Consultar / Check-in */}
                    <button
                      onClick={() => void consultarInscricao(ins.qr_code || ins.id)}
                      disabled={processando || Boolean(operadorLocal && !operadorLocal.ativo)}
                      className={`w-full py-2.5 px-3 rounded-xl text-xs font-semibold border transition flex items-center justify-center gap-1.5 ${
                        operadorLocal && !operadorLocal.ativo
                          ? 'bg-slate-800/60 text-slate-500 border-white/5 cursor-not-allowed'
                          : processando
                            ? 'bg-emerald-700/70 text-emerald-100 border-emerald-500/30 cursor-wait'
                            : 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400/30 shadow-lg shadow-emerald-950/40 active:scale-95'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {operadorLocal && !operadorLocal.ativo
                          ? 'Local Inativo'
                          : processando
                            ? 'Processando...'
                            : modoCheckin === 'refeitorio'
                              ? 'Registrar Refeição'
                              : 'Registrar Presença'}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
