'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { gerarDeclaracaoParticipacaoPDF } from '@/lib/eventos/declaracao-participacao-pdf';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import PageLayout from '@/components/PageLayout';
import { useRequireSupabaseAuth } from '@/hooks/useRequireSupabaseAuth';
import { useEventosPerfil } from '@/hooks/useEventosPerfil';
import { createClient } from '@/lib/supabase-client';
import { getEquipeSession } from '@/lib/equipe-session';
import type { EquipeSession } from '@/lib/equipe-session';
import {
  canAccessEventoArea,
  getDefaultEventoArea,
  type EventoArea,
} from '@/lib/eventos/evento-permissions';
import { generateQRCodeToken } from '@/lib/qrcode-token';
import { normalizePayloadUppercase } from '@/lib/text';
import { authenticatedFetch } from '@/lib/api-client';
import { EtiquetaPreviewDepartamento, EtiquetaPreviewAGO } from '@/components/EtiquetaLabels';
import type { EtiquetaInscricaoAGO } from '@/components/EtiquetaLabels';
import { Pencil, KeyRound, Mail, PowerOff, Power, Trash2, DollarSign, Eye, Link, FileSpreadsheet } from 'lucide-react';
import TabHospedagem    from './TabHospedagem';
import TabBackup        from './TabBackup';
import TabProgramacao   from './TabProgramacao';
import TabCertificados  from './TabCertificados';
import TabControleAGO  from './TabControleAGO';
import ModalRelatorioExecutivoPDF from './ModalRelatorioExecutivoPDF';
import ModalConciliacaoAsaas from './ModalConciliacaoAsaas';
import ModalDetalhesLote from './ModalDetalhesLote';
import GerenciadorLocaisCheckin from './GerenciadorLocaisCheckin';
import { RelatorioPresencasPlenaria, RelatorioConsumoRestaurante } from './RelatoriosLocais';
import { type LoteConsolidadoInput } from '@/lib/eventos/consolidado-financeiro';
import { calcularValorFinanceiroInscricao, formatarValorUI, identificarResponsavelFinanceiro } from '@/lib/eventos/financeiro-lote-utils';
import { matchCpf, getCpfSearchVariants } from '@/lib/cpf';
import type { QuorumMinisterialUnificadoResult } from '@/lib/ago-quorum-unificado';

// ─── Tipos ───────────────────────────────────────────────────────────────
interface Supervisao { id: string; nome: string; }
interface Campo      { id: string; nome: string; supervisao_id: string; }

interface Evento {
  id: string; nome: string; slug: string; descricao: string | null;
  departamento: string; data_inicio: string; data_fim: string;
  local: string | null; cidade: string | null;
  supervisao_id: string | null; campo_id: string | null;
  banner_url: string | null; valor_inscricao: number;
  usar_tipos_inscricao: boolean;
  permite_hospedagem: boolean; permite_alimentacao: boolean;
  permite_brinde: boolean; gerar_certificado: boolean;
  link_whatsapp: string | null; mensagem_confirmacao: string | null;
  inscricoes_abertas: boolean; limite_vagas: number | null;
  limite_hospedagem: number | null; limite_brindes: number | null;
  publico_alvo: string | null;
  status: 'programado' | 'realizado' | 'cancelado' | 'encerrado';
  checkin_ativo: boolean;
  created_at: string;
  encerrado_em: string | null;
  configuracoes_ago: Record<string, unknown> | null;
}

interface Inscricao {
  id: string; evento_id: string; ministro_id: string | null;
  nome_inscrito: string; cpf: string | null; email: string | null;
  telefone: string | null; whatsapp: string | null; sexo: string | null;
  data_nascimento: string | null;
  supervisao_id: string | null; campo_id: string | null;
  hospedagem: boolean; alimentacao: boolean; brinde: boolean;
  hosp_necessidade_especial?: boolean | null;
  hosp_descricao_necessidade?: string | null;
  hosp_cama_inferior?: boolean | null;
  hosp_possui_comorbidade?: boolean | null;
  hosp_descricao_comorbidade?: string | null;
  // campos da evolução de inscrições
  tipo_inscricao: string | null;
  valor_original: number | null;
  cupom_codigo: string | null;
  desconto_valor: number;
  valor_final: number | null;
  direito_brinde: boolean;
  lote_id: string | null;
  responsavel_pagamento?: boolean | null;
  lote?: any;
  valor_pago: number; status_pagamento: string; forma_pagamento: string | null;
  asaas_payment_id: string | null; comprovante_url: string | null;
  invoice_url: string | null; asaas_due_date: string | null;
  qr_code: string | null; checkin_realizado: boolean; checkin_at: string | null;
  etiqueta_impressa: boolean; certificado_enviado: boolean;
  observacoes: string | null; created_at: string;
}

interface EventoResumo {
  id: string;
  nome: string;
  departamento: string;
  status: 'programado' | 'realizado' | 'cancelado' | 'encerrado';
  data_inicio: string | null;
  data_fim: string | null;
  valor_inscricao: number;
  usar_tipos_inscricao: boolean;
  permite_hospedagem: boolean;
  permite_alimentacao: boolean;
  permite_brinde: boolean;
  limite_vagas: number | null;
  limite_hospedagem: number | null;
  limite_brindes: number | null;
}

interface TipoInscricao {
  id: string;
  nome: string;
  valor: number;
  inclui_alimentacao: boolean;
  inclui_hospedagem: boolean;
  ativo: boolean;
  ordem: number;
}

interface EditForm {
  evento_id: string;
  nome_inscrito: string;
  cpf: string;
  email: string;
  whatsapp: string;
  sexo: string;
  data_nascimento: string;
  supervisao_id: string;
  campo_id: string;
  tipo_inscricao: string;
  hospedagem: boolean;
  alimentacao: boolean;
  brinde: boolean;
  observacoes: string;
}

interface HospedagemAtribuirForm {
  necessidade_especial: boolean;
  descricao_necessidade: string;
  possui_comorbidade: boolean;
  descricao_comorbidade: string;
}

interface DadosOperacionais {
  tipoInscricao: string | null;
  valorInscricao: number | null;
  statusPagamento: string;
  hospedagem: boolean;
  statusHospedagem: string | null;
  grupoHospedagem: string | null;
  alojamentoNome: string | null;
  tipoLeito: string | null;
  posicaoLeito: string | null;
  numeroLeito: string | null;
  checkinAt: string | null;
  checkoutAt: string | null;
  alimentacao: boolean;
  refeicoesTotal: number | null;
  refeicoesUsadas: number | null;
  refeicoesSaldo: number | null;
}

interface Equipe {
  id: string;
  evento_id: string;
  nome: string | null;
  email: string;
  tipo: 'operador' | 'checkin' | 'checkin_refeitorio' | 'hospedagem' | 'checkin_hospedagem';
  local_id?: string | null;
  ativo: boolean;
  created_at: string;
  ultimo_acesso_em: string | null;
}

interface Ministro {
  id: string; nome: string; cpf: string | null;
  celular: string | null; whatsapp: string | null;
  email: string | null; supervisao: string | null; campo: string | null;
  supervisao_id?: string | null; campo_id?: string | null;
}

type TabId = 'inscritos' | 'inscricao-manual' | 'checkin' | 'etiquetas' | 'financeiro' | 'relatorios' | 'comunicacao' | 'equipe' | 'configuracoes' | 'hospedagem' | 'backup' | 'programacao' | 'certificados' | 'relatorios-ago' | 'ausentes' | 'homologacao' | 'deliberacoes' | 'controle-ago';
// Nota: 'inscricao-manual' e 'configuracoes' mantidos no tipo para compatibilidade com ?tab= mas removidos da nav

const AREA_POR_TAB: Record<TabId, EventoArea> = {
  inscritos: 'inscricoes',
  'inscricao-manual': 'inscricoes',
  checkin: 'checkin',
  etiquetas: 'etiquetas',
  financeiro: 'financeiro',
  relatorios: 'relatorios',
  comunicacao: 'comunicacao',
  equipe: 'equipe',
  configuracoes: 'configuracoes',
  hospedagem: 'hospedagem',
  backup: 'backup',
  programacao: 'programacao',
  certificados: 'certificados',
  'relatorios-ago': 'relatorios_ago',
  ausentes: 'centro_controle',
  homologacao: 'centro_controle',
  deliberacoes: 'centro_controle',
  'controle-ago': 'centro_controle',
};

// ─── Helpers ─────────────────────────────────────────────────────────────
const fmtData = (d: string | null) => {
  if (!d) return '-';
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
};
const fmtMoeda = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtDT = (d: string | null) => {
  if (!d) return '-';
  const dt = new Date(d);
  return dt.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};

const DEPT_LOGOS: Record<string, string> = {
  AGO: '/img/logo_ago.png',
  COADESPA: '/img/logo_comieadepa.png',
  UMADESPA: '/img/logo_comieadepa.png',
  SEIADEPA: '/img/logo_comieadepa.png',
  AVULSO: '/img/logo_comieadepa.png',
  CONEC: '/img/logo_conec.png',
  CGADB: '/img/logo_cgadb.png',
};

const getDeptLogo = (dept?: string | null) => {
  if (!dept) return '/img/logo_comieadepa.png';
  return DEPT_LOGOS[dept] ?? '/img/logo_comieadepa.png';
};

const STATUS_PAG_CFG: Record<string, { label: string; cls: string }> = {
  pendente:  { label: 'Pendente',  cls: 'bg-yellow-100 text-yellow-700' },
  pago:      { label: 'Pago',      cls: 'bg-green-100 text-green-700'  },
  isento:    { label: 'Isento',    cls: 'bg-blue-100  text-blue-700'   },
  cancelado: { label: 'Cancelado', cls: 'bg-red-100   text-red-700'    },
  pendente_complemento: { label: 'Pendente Complemento', cls: 'bg-amber-100 text-amber-700' },
};

const STATUS_HOSPEDAGEM_LABEL: Record<string, string> = {
  solicitada: 'Solicitada',
  aguardando_pagamento: 'Aguardando pagamento',
  elegivel: 'Aguardando alocacao',
  alocada: 'Alocada',
  confirmada: 'Confirmada',
  checkin_realizado: 'Check-in realizado',
  checkout_realizado: 'Check-out realizado',
  lista_espera: 'Lista de espera',
};

const fmtStatusHospedagem = (status: string | null) => {
  if (!status) return 'Nao alocada / Aguardando alocacao';
  return STATUS_HOSPEDAGEM_LABEL[status.toLowerCase()] ?? status;
};

const STATUS_EV_CFG = {
  programado: { label: 'Programado',    cls: 'bg-blue-100 text-blue-700'     },
  realizado:  { label: 'Realizado',     cls: 'bg-green-100 text-green-700'   },
  cancelado:  { label: 'Cancelado',     cls: 'bg-red-100 text-red-700'       },
  encerrado:  { label: 'AGO Encerrada', cls: 'bg-red-700 text-white font-black' },
};

const inputCls = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63] bg-white';
const labelCls = 'block text-xs font-semibold text-gray-600 mb-1';

// ─── Componente principal ─────────────────────────────────────────────────
export default function GerenciarEventoPage() {
  const params = useParams();
  const id = params?.id as string;
  const { loading: authLoading } = useRequireSupabaseAuth({ allowEquipeSession: { eventoId: id } });
  const perfil = useEventosPerfil();
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);
  const [equipeSessao, setEquipeSessao] = useState<EquipeSession | null>(null);

  const [evento,     setEvento]     = useState<Evento | null>(null);
  const [inscricoes, setInscricoes] = useState<Inscricao[]>([]);
  const [lotesEvento, setLotesEvento] = useState<LoteConsolidadoInput[]>([]);
  const [arrecadadoServidor, setArrecadadoServidor] = useState<number | null>(null);
  const [arrecadadoStatus, setArrecadadoStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [quorumMinisterial, setQuorumMinisterial] = useState<QuorumMinisterialUnificadoResult | null>(null);
  const [equipe,     setEquipe]     = useState<Equipe[]>([]);
  const [supervisoes, setSupervisoes] = useState<Supervisao[]>([]);
  const [campos,      setCampos]     = useState<Campo[]>([]);
  const [loadingEvento, setLoadingEvento] = useState(true);
  const [loadingInsc,   setLoadingInsc]   = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>('inscritos');
  const [encerrandoAGO, setEncerrandoAGO] = useState(false);
  const [showEncerrarModal, setShowEncerrarModal] = useState(false);
  const [showDisplayModal, setShowDisplayModal] = useState(false);
  const [displayLinkCopiado, setDisplayLinkCopiado] = useState(false);
  const [pausandoInscricoes, setPausandoInscricoes] = useState(false);
  const tabsTrackRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef(new Map<TabId, HTMLButtonElement | null>());
  const [showLeftFade, setShowLeftFade] = useState(false);
  const [showRightFade, setShowRightFade] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [acessoNegado, setAcessoNegado] = useState(false);

  const updateTabFade = useCallback(() => {
    const el = tabsTrackRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) {
      setShowLeftFade(false);
      setShowRightFade(false);
      return;
    }
    setShowLeftFade(el.scrollLeft > 4);
    setShowRightFade(el.scrollLeft < maxScroll - 4);
  }, []);

  const setTabRef = useCallback((tabId: TabId) => (el: HTMLButtonElement | null) => {
    tabButtonRefs.current.set(tabId, el);
  }, []);

  // Permissão específica para este evento
  const permissaoNesseEvento = useMemo(
    () => (id && !perfil.loading ? perfil.permissaoParaEvento(id) : null),
    [id, perfil]
  );

  const isAGO = evento?.departamento === 'AGO';

  const podeEditarInscritos = perfil.podeEditarInscricoes;
  const podeRemoverInscricao = perfil.podeRemoverInscricao;
  const podeMoverInscricao = perfil.podeMoverInscricao;
  const podeComunicacao = perfil.podeComunicacao;
  const podeCertificados = perfil.podeCertificados;

  // Abas visíveis baseadas na permissão do usuário neste evento
  const TODAS_TABS: { id: TabId; label: string; icon: string }[] = [
    { id: 'inscritos',    label: 'Inscritos',          icon: '👥' },
    { id: 'checkin',     label: 'Check-in',            icon: '✅' },
    { id: 'etiquetas',   label: 'Etiquetas',           icon: '🏷️' },
    { id: 'hospedagem',  label: 'Hospedagem',          icon: '🏨' },
    { id: 'equipe',      label: 'Equipe',              icon: '👤' },
    { id: 'comunicacao', label: 'Comunicação',         icon: '📣' },
    { id: 'financeiro',  label: 'Financeiro',          icon: '💳' },
    { id: 'backup',      label: 'Backup / Exportação', icon: '💾' },
    { id: 'certificados',label: 'Certificados',        icon: '🎓' },
    { id: 'programacao',    label: 'Programação',   icon: '📋' },
    { id: 'relatorios',     label: 'Relatórios',    icon: '📊' },
    { id: 'configuracoes',  label: 'Configurações', icon: '⚙️' },
    ...(isAGO ? [
      { id: 'relatorios-ago' as TabId, label: 'Relatórios AGO',    icon: '📈' },
      { id: 'ausentes'       as TabId, label: 'Ausentes',          icon: '🚨' },
      { id: 'homologacao'    as TabId, label: 'Homologação',       icon: '⚖️' },
      { id: 'deliberacoes'   as TabId, label: 'Deliberações',      icon: '📜' },
      { id: 'controle-ago'   as TabId, label: 'Centro de Controle', icon: '📊' },
    ] : []),
  ];

  const tabsPermitidasEvento = id ? perfil.tabsPermitidasParaEvento(id) : perfil.tabsPermitidas;

  const tabsVisiveis = (() => {
    if (perfil.loading) return TODAS_TABS;
    if (perfil.isGlobal) return TODAS_TABS;
    if (!permissaoNesseEvento) return [];
    return TODAS_TABS.filter(t => {
      const area = AREA_POR_TAB[t.id as TabId];
      if ((t.id === 'relatorios-ago' || t.id === 'ausentes' || t.id === 'homologacao' || t.id === 'deliberacoes' || t.id === 'controle-ago') && !isAGO) {
        return false;
      }
      if (t.id === 'configuracoes') {
        return canAccessEventoArea(permissaoNesseEvento, area);
      }
      return tabsPermitidasEvento.includes(t.id as import('@/hooks/useEventosPerfil').TabEventoId)
        && canAccessEventoArea(permissaoNesseEvento, area);
    });
  })();

  useEffect(() => {
    if (perfil.loading) return;
    if (!tabsVisiveis.some(t => t.id === activeTab)) {
      setActiveTab(tabsVisiveis[0]?.id ?? 'inscritos');
    }
  }, [tabsVisiveis, activeTab, perfil.loading]);

  useEffect(() => {
    const el = tabsTrackRef.current;
    if (!el) return;
    const onScroll = () => updateTabFade();
    updateTabFade();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', updateTabFade);
    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', updateTabFade);
    };
  }, [updateTabFade, tabsVisiveis]);

  useEffect(() => {
    const btn = tabButtonRefs.current.get(activeTab);
    if (!btn) return;
    btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [activeTab, tabsVisiveis]);

  // ── Carrega dados base ───────────────────────────────────────
  const fetchEvento = useCallback(async () => {
    if (!id) return;
    setLoadingEvento(true);

    // Usuários de equipe sem conta Supabase: usa endpoint dedicado (bypass RLS)
    const equipeSessaoAtual = getEquipeSession();
    if (equipeSessaoAtual && equipeSessaoAtual.eventoId === id) {
      try {
        const res = await fetch(`/api/eventos/${id}/equipe-dados?equipeId=${equipeSessaoAtual.equipeId}&tipo=evento`);
        if (res.ok) {
          const json = await res.json();
          if (json.evento) { setEvento(json.evento as Evento); setLoadingEvento(false); return; }
        }
      } catch { /* cai no fallback abaixo */ }
    }

    const { data, error } = await supabase.from('eventos').select('*').eq('id', id).single();
    if (error || !data) { setErro('Evento não encontrado.'); setLoadingEvento(false); return; }
    // Gate de departamento: isDeptAdmin só acessa eventos do seu dept (exceto subcategoria TODOS)
    if (perfil.isDeptAdmin && perfil.departamentoUsuario !== 'TODOS' && (data as Evento).departamento !== perfil.departamentoUsuario) {
      setAcessoNegado(true); setLoadingEvento(false); return;
    }
    if (permissaoNesseEvento === 'operador' && (data as Evento).status !== 'programado') {
      setAcessoNegado(true); setLoadingEvento(false); return;
    }
    setEvento(data as Evento);
    setLoadingEvento(false);
  }, [id, supabase, perfil.isDeptAdmin, perfil.departamentoUsuario, permissaoNesseEvento]);

  const fetchInscricoes = useCallback(async () => {
    if (!id) return;
    setLoadingInsc(true);

    // Carrega metadados do evento e tipos de inscrição para o enriquecimento
    let evDet: any = null;
    let tiposData: any[] = [];
    try {
      const { data: ev } = await supabase.from('eventos').select('departamento, usar_tipos_inscricao').eq('id', id).maybeSingle();
      evDet = ev;
      const { data: tp } = await supabase.from('evento_tipos_inscricao').select('nome, inclui_alimentacao').eq('evento_id', id);
      tiposData = tp || [];
    } catch (e) {
      console.error("Erro ao carregar tipos de inscricao para enriquecimento:", e);
    }

    const isAgo = evDet?.departamento === 'AGO';
    const usarTipos = !!evDet?.usar_tipos_inscricao;

    const enrichData = (list: Inscricao[], lotesMap: Record<string, any> = {}) => {
      return list.map((i) => {
        let hasAlim = !!i.alimentacao;
        if (isAgo) {
          hasAlim = true;
        } else if (usarTipos) {
          if (!i.tipo_inscricao) {
            hasAlim = false;
          } else {
            const tMatch = tiposData.find(
              t => t.nome.trim().toLowerCase() === (i.tipo_inscricao || '').trim().toLowerCase()
            );
            hasAlim = tMatch ? !!tMatch.inclui_alimentacao : false;
          }
        }
        return {
          ...i,
          alimentacao: hasAlim,
          lote: i.lote_id ? (lotesMap[i.lote_id] || null) : null,
        };
      });
    };

    // Usuários de equipe sem conta Supabase: usa endpoint dedicado (bypass RLS)
    const equipeSessaoAtual = getEquipeSession();
    if (equipeSessaoAtual && equipeSessaoAtual.eventoId === id) {
      try {
        const res = await fetch(`/api/eventos/${id}/equipe-dados?equipeId=${equipeSessaoAtual.equipeId}&tipo=inscricoes`);
        if (res.ok) {
          const json = await res.json();
          const rawList = (json.inscricoes as Inscricao[]) || [];
          setInscricoes(enrichData(rawList));
          setLoadingInsc(false);
          return;
        }
      } catch { /* cai no fallback abaixo */ }
    }

    let allData: Inscricao[] = [];
    let page = 0;
    const limit = 1000;
    while (true) {
      const { data, error } = await supabase
        .from('evento_inscricoes')
        .select('*')
        .eq('evento_id', id)
        .order('created_at', { ascending: false })
        .range(page * limit, (page + 1) * limit - 1);

      if (error) {
        console.error("Erro ao buscar inscrições do evento:", error);
        break;
      }
      if (!data || data.length === 0) break;
      allData = [...allData, ...(data as Inscricao[])];
      if (data.length < limit) break;
      page++;
    }
    const { data: lotesData } = await supabase
      .from('evento_lotes_inscricao')
      .select('*')
      .eq('evento_id', id);

    const lotesMap: Record<string, any> = {};
    if (lotesData) {
      lotesData.forEach((l: any) => {
        lotesMap[l.id] = l;
      });
    }

    // Sincroniza presença comprovada de check-in histórico (evento_checkins)
    try {
      let chkPage = 0;
      const checkinsMap = new Map<string, string>();
      while (true) {
        const { data: chkChunk } = await supabase
          .from('evento_checkins')
          .select('inscricao_id, created_at')
          .eq('evento_id', id)
          .range(chkPage * 1000, (chkPage + 1) * 1000 - 1);
        if (!chkChunk || chkChunk.length === 0) break;
        chkChunk.forEach((c: any) => {
          if (c.inscricao_id && !checkinsMap.has(c.inscricao_id)) {
            checkinsMap.set(c.inscricao_id, c.created_at);
          }
        });
        if (chkChunk.length < 1000) break;
        chkPage++;
      }
      if (checkinsMap.size > 0) {
        allData = allData.map(ins => {
          if (checkinsMap.has(ins.id)) {
            return {
              ...ins,
              checkin_realizado: true,
              checkin_at: ins.checkin_at || checkinsMap.get(ins.id) || null,
            };
          }
          return ins;
        });
      }
    } catch (e) {
      console.warn('Aviso ao sincronizar check-ins históricos:', e);
    }

    const enriched = enrichData(allData, lotesMap);

    setInscricoes(enriched);
    setLotesEvento(Object.values(lotesMap) as LoteConsolidadoInput[]);
    setArrecadadoStatus('loading');
    try {
      const resDash = await fetch(`/api/eventos/${id}/dashboard-executivo`, { cache: 'no-store' });
      if (resDash.ok) {
        const jsonDash = await resDash.json();
        if (typeof jsonDash?.financeiro?.total_arrecadado === 'number') {
          setArrecadadoServidor(jsonDash.financeiro.total_arrecadado);
          setArrecadadoStatus('ready');
        } else {
          setArrecadadoStatus('error');
        }
      } else {
        setArrecadadoStatus('error');
      }
    } catch {
      setArrecadadoStatus('error');
    }
    setLoadingInsc(false);
  }, [id, supabase]);

  const fetchQuorumMinisterial = useCallback(async () => {
    if (!id) return;
    try {
      const equipeSessaoAtual = getEquipeSession();
      const headers: Record<string, string> = {};
      if (equipeSessaoAtual && equipeSessaoAtual.eventoId === id) {
        headers['x-evento-equipe-id'] = equipeSessaoAtual.equipeId;
      }
      const res = await authenticatedFetch(`/api/eventos/${id}/quorum-ministerial`, { headers });
      if (res.ok) {
        const json = await res.json();
        setQuorumMinisterial(json as QuorumMinisterialUnificadoResult);
      }
    } catch (e) {
      console.warn('Aviso ao carregar fonte unificada de quórum ministerial:', e);
    }
  }, [id]);

  const refreshInscricoesEQuorum = useCallback(() => {
    void fetchInscricoes();
    void fetchQuorumMinisterial();
  }, [fetchInscricoes, fetchQuorumMinisterial]);

  const fetchEquipe = useCallback(async () => {
    if (!id) return;
    const { data } = await supabase.from('evento_equipe').select('*').eq('evento_id', id).order('created_at');
    setEquipe((data as Equipe[]) || []);
  }, [id, supabase]);

  useEffect(() => {
    const sess = getEquipeSession();
    if (sess && sess.eventoId === id) {
      setEquipeSessao(sess);
    } else {
      setEquipeSessao(null);
    }
  }, [id]);

  useEffect(() => {
    if (authLoading || perfil.loading) return;

    // Usuários com perfil administrativo (global, departamento ou admin deste evento)
    // NUNCA devem ser redirecionados para balcão ou check-in. Devem gerenciar o evento.
    const isAdministrador =
      perfil.isGlobal ||
      perfil.isDeptAdmin ||
      permissaoNesseEvento === 'admin_evento' ||
      perfil.podeEditarEvento;

    if (!isAdministrador) {
      // Bloqueio / redirecionamento exclusivo para operadores operacionais não-administradores vinculados a este evento
      const sessCheck = getEquipeSession();
      const isSessaoDesseEvento = sessCheck && sessCheck.eventoId === id;
      const roleOperacional = (isSessaoDesseEvento ? sessCheck.tipo : null) || permissaoNesseEvento;

      if (roleOperacional) {
        if (roleOperacional === 'operador') {
          router.replace(`/eventos/${id}/balcao`);
          return;
        }
        if (roleOperacional.startsWith('checkin') && roleOperacional !== 'checkin_hospedagem') {
          router.replace(`/eventos/${id}/checkin`);
          return;
        }
        if (roleOperacional === 'hospedagem') {
          const tabParam = searchParams?.get('tab');
          if (tabParam !== 'hospedagem') {
            router.replace(`/eventos/${id}?tab=hospedagem`);
            return;
          }
        }
        if (roleOperacional === 'checkin_hospedagem') {
          router.replace(`/eventos/${id}/hospedagem/mapa`);
          return;
        }
      }

      // Gate de acesso: bloqueia acesso direto por URL para usuários sem permissão
      if (id && !perfil.podeAcessarEvento(id) && !isSessaoDesseEvento) {
        setAcessoNegado(true);
        setLoadingEvento(false);
        return;
      }

      if (
        permissaoNesseEvento === 'checkin' ||
        permissaoNesseEvento === 'checkin_refeitorio' ||
        permissaoNesseEvento === 'checkin_hospedagem'
      ) {
        setAcessoNegado(true);
        setLoadingEvento(false);
        return;
      }
    }

    const tabParam = searchParams?.get('tab') as TabId | null;
    const TABS_VALIDAS: TabId[] = ['inscritos','inscricao-manual','checkin','etiquetas','financeiro','relatorios','comunicacao','equipe','configuracoes','hospedagem','backup','programacao','certificados','relatorios-ago','ausentes','homologacao','deliberacoes','controle-ago'];
    const tabSolicitada = tabParam && TABS_VALIDAS.includes(tabParam) ? tabParam : null;
    const areaPadrao = permissaoNesseEvento ? getDefaultEventoArea(permissaoNesseEvento) : null;
    const abaPadrao = areaPadrao === 'hospedagem' ? 'hospedagem' : 'inscritos';
    const proximaTab = tabSolicitada ?? abaPadrao;

    if (permissaoNesseEvento && !canAccessEventoArea(permissaoNesseEvento, AREA_POR_TAB[proximaTab])) {
      setAcessoNegado(true);
      setLoadingEvento(false);
      return;
    }

    setActiveTab(proximaTab);

    Promise.all([
      fetchEvento(),
      (permissaoNesseEvento === 'checkin_refeitorio') ? Promise.resolve() : fetchInscricoes(),
      (permissaoNesseEvento === 'checkin_refeitorio') ? Promise.resolve() : fetchQuorumMinisterial(),
      (permissaoNesseEvento === 'checkin_refeitorio' || permissaoNesseEvento === 'checkin_hospedagem') ? Promise.resolve() : fetchEquipe(),
      authenticatedFetch('/api/v1/estrutura').then(async (res) => {
        if (!res.ok) return;
        const estrutura = await res.json().catch(() => null as any);
        setSupervisoes((estrutura?.supervisoes as Supervisao[]) || []);
        setCampos((estrutura?.campos as Campo[]) || []);
      }),
    ]);
  }, [authLoading, perfil.loading, perfil.isGlobal, perfil.isDeptAdmin, perfil.podeEditarEvento, id, permissaoNesseEvento, equipeSessao, fetchEvento, fetchInscricoes, fetchQuorumMinisterial, fetchEquipe, supabase, router, searchParams]);

  // ── Toggle inscrições abertas/pausadas ───────────────────────
  async function toggleInscricoes() {
    if (!evento || pausandoInscricoes) return;
    const novoValor = !evento.inscricoes_abertas;
    setPausandoInscricoes(true);
    const { error } = await supabase
      .from('eventos')
      .update({ inscricoes_abertas: novoValor })
      .eq('id', evento.id);
    if (!error) {
      setEvento(ev => ev ? { ...ev, inscricoes_abertas: novoValor } : ev);
    }
    setPausandoInscricoes(false);
  }

  // ── Stats calculadas ─────────────────────────────────────────
  const stats = useMemo(() => {
    const pagos    = inscricoes.filter(i => i.status_pagamento === 'pago');
    const pend     = inscricoes.filter(i => i.status_pagamento === 'pendente');
    const isentos  = inscricoes.filter(i => i.status_pagamento === 'isento');
    return {
      total:        inscricoes.length,
      pagos:        pagos.length,
      pendentes:    pend.length,
      isentos:      isentos.length,
      arrecadado:   arrecadadoServidor ?? 0,
      checkins:     inscricoes.filter(i => i.checkin_realizado).length,
      etiquetas:    inscricoes.filter(i => i.etiqueta_impressa).length,
    };
  }, [inscricoes, lotesEvento, arrecadadoServidor]);

  const nomeSup = (sid: string | null) => supervisoes.find(s => s.id === sid)?.nome ?? '-';
  const nomeCampo = (cid: string | null) => campos.find(c => c.id === cid)?.nome ?? '-';

  if (authLoading || perfil.loading || loadingEvento) return (
    <PageLayout title="Gerenciar Evento" description="" activeMenu="eventos">
      <div className="space-y-4">
        {[1, 2, 3].map(i => (
          <div key={i} className="bg-white rounded-xl p-6 animate-pulse">
            <div className="h-5 bg-gray-200 rounded w-1/3 mb-3" />
            <div className="h-3 bg-gray-200 rounded w-2/3" />
          </div>
        ))}
      </div>
    </PageLayout>
  );

  if (acessoNegado) return (
    <PageLayout title="Acesso Negado" description="" activeMenu="eventos">
      <div className="bg-red-50 border border-red-200 rounded-xl p-10 text-center max-w-md mx-auto">
        <span className="text-5xl mb-4 block">🔒</span>
        <p className="text-red-700 font-bold text-lg mb-2">Acesso não autorizado</p>
        <p className="text-sm text-red-500 mb-5">Você não tem permissão para acessar este evento.</p>
        <button onClick={() => router.push('/eventos')} className="bg-[#123b63] text-white px-5 py-2 rounded-lg text-sm font-semibold hover:bg-[#0f2a45] transition">
          ← Voltar para Eventos
        </button>
      </div>
    </PageLayout>
  );

  if (erro || !evento) return (
    <PageLayout title="Evento" description="" activeMenu="eventos">
      <div className="bg-red-50 border border-red-200 rounded-xl p-8 text-center">
        <p className="text-red-600 font-semibold">{erro || 'Evento não encontrado.'}</p>
        <button onClick={() => router.push('/eventos')} className="mt-4 text-sm text-[#123b63] underline">
          ← Voltar para Eventos
        </button>
      </div>
    </PageLayout>
  );

  const evCfg = STATUS_EV_CFG[evento.status] ?? STATUS_EV_CFG.programado;

  const isHospedagemOperador =
    (equipeSessao && (equipeSessao.tipo === 'hospedagem' || equipeSessao.tipo === 'checkin_hospedagem')) ||
    (!perfil.isGlobal && (permissaoNesseEvento === 'hospedagem' || permissaoNesseEvento === 'checkin_hospedagem'));

  return (
    <PageLayout
      title={evento.nome}
      description={`${evento.departamento} • ${fmtData(evento.data_inicio)} → ${fmtData(evento.data_fim)}`}
      activeMenu="eventos"
      hideSidebar={isHospedagemOperador}
    >

      {/* ── HEADER DO EVENTO ─────────────────────────────────── */}
      <div className="bg-white rounded-2xl shadow border border-gray-200 mb-6 overflow-hidden">
        {/* Faixa superior azul com banner */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(180px,220px)_minmax(0,1fr)_auto]">
          {/* Banner / imagem */}
          <div className="relative w-full bg-gradient-to-br from-[#0D2B4E] to-[#1a4a7a] flex items-center justify-center min-h-[160px] lg:min-h-0">
            {evento.banner_url
              ? <img src={evento.banner_url} alt={evento.nome} className="w-full h-full object-cover absolute inset-0" />
              : <span className="text-7xl select-none opacity-80">📅</span>
            }
            {/* Sobreposição dourada na borda esquerda */}
            <div className="absolute left-0 top-0 bottom-0 w-1 bg-[#D9A520]" />
          </div>

          {/* Info principal */}
          <div className="min-w-0 p-5 md:p-6">
            <div className="min-w-0">
              {/* Badges de status */}
              <div className="flex flex-wrap gap-1.5 mb-2.5">
                <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${evCfg.cls}`}>{evCfg.label}</span>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#0D2B4E]/10 text-[#0D2B4E]">{evento.departamento}</span>
                {evento.inscricoes_abertas
                  ? <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700">✅ Inscrições abertas</span>
                  : <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-gray-100 text-gray-500">🔒 Inscrições fechadas</span>
                }
                {evento.status === 'encerrado' && evento.encerrado_em && (
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-red-100 text-red-700">
                    🔒 Encerrada em {fmtDT(evento.encerrado_em)}
                  </span>
                )}
              </div>
              <h1 className="text-xl font-black text-[#0D2B4E] mb-1.5 leading-snug">{evento.nome}</h1>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                <span className="flex items-center gap-1">📅 {fmtData(evento.data_inicio)}{evento.data_fim !== evento.data_inicio ? ` → ${fmtData(evento.data_fim)}` : ''}</span>
                {(evento.local || evento.cidade) && <span className="flex items-center gap-1">📍 {[evento.local, evento.cidade].filter(Boolean).join(' — ')}</span>}
                {evento.supervisao_id && <span className="flex items-center gap-1">🗂️ {nomeSup(evento.supervisao_id)}</span>}
                {evento.campo_id      && <span className="flex items-center gap-1">⛪ {nomeCampo(evento.campo_id)}</span>}
              </div>
            </div>
          </div>

          {/* Botões de ação — agrupados à direita */}
          <div className="flex flex-wrap gap-2 px-5 pt-2 pb-5 md:px-6 md:pb-6 border-t border-gray-100 lg:border-t-0 lg:mt-0 lg:pt-6 lg:pb-0 lg:pr-6 lg:pl-0 lg:flex-col lg:flex-nowrap lg:items-end lg:self-start">
            {isHospedagemOperador && (
              <button
                onClick={async () => {
                  try {
                    const { clearEquipeSession } = await import('@/lib/equipe-session');
                    clearEquipeSession();
                  } catch { /* noop */ }
                  await supabase.auth.signOut();
                  router.push('/login');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-700 text-white shadow-sm transition"
              >
                <span>🚪</span>
                <span>Sair da Sessão</span>
              </button>
            )}
            {!isHospedagemOperador && (
              <>
                <button
                  onClick={() => router.push('/eventos')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-gray-600 hover:bg-gray-50 border border-gray-200 transition"
                >
                  ← Voltar
                </button>
                {perfil.podeEditar && (
                  <button onClick={() => router.push(`/eventos/${id}/editar`)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-200 transition">
                    ✏️ Editar
                  </button>
                )}
                <a href={`/inscricao/${evento.slug}`} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition">
                  🌐 Pág. Pública
                </a>
                <button
                  type="button"
                  onClick={() => { setDisplayLinkCopiado(false); setShowDisplayModal(true); }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#0D2B4E] text-white hover:bg-[#0a1e38] transition cursor-pointer">
                  📺 Display
                </button>
                <a href={`/eventos/${id}/balcao`} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#D9A520] text-white hover:bg-[#b8861a] transition">
                  🏪 Balcão
                </a>
                {isAGO && evento.status === 'programado' && perfil.podeEditar && (
                  <button
                    onClick={() => setShowEncerrarModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-red-700 text-white hover:bg-red-800 transition"
                  >
                    🔒 Encerrar AGO
                  </button>
                )}
                {perfil.podeEditar && evento.status === 'programado' && (
                  <button
                    onClick={toggleInscricoes}
                    disabled={pausandoInscricoes}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition disabled:opacity-60 ${
                      evento.inscricoes_abertas
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}
                    title={evento.inscricoes_abertas ? 'Pausar inscrições (emergência ASAAS/Webhook)' : 'Retomar inscrições'}
                  >
                    {pausandoInscricoes
                      ? '...'
                      : evento.inscricoes_abertas
                        ? '⏸ Pausar Inscrições'
                        : '▶ Retomar Inscrições'
                    }
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Faixa de métricas gerais — oculta exclusivamente no perfil de Administrador de Hospedagem */}
        {!isHospedagemOperador && (
          <div className="border-t border-gray-100 bg-gradient-to-r from-[#0D2B4E]/[0.03] to-transparent">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 lg:divide-x divide-gray-100">
              {[
                { label: 'Inscritos',  value: stats.total,               icon: '👥', color: 'text-[#0D2B4E]',   bgIcon: 'bg-[#0D2B4E]/10', show: true },
                { label: 'Pagos',      value: stats.pagos,               icon: '💳', color: 'text-emerald-700', bgIcon: 'bg-emerald-100',   show: true },
                { label: 'Pendentes',  value: stats.pendentes,           icon: '⏳', color: 'text-amber-600',   bgIcon: 'bg-amber-100',     show: perfil.podeVerFinanceiro },
                { label: 'Isentos',    value: stats.isentos,             icon: '🎟️', color: 'text-blue-600',    bgIcon: 'bg-blue-100',      show: perfil.podeVerFinanceiro },
                { label: 'Check-ins',  value: stats.checkins,            icon: '✅', color: 'text-purple-700',  bgIcon: 'bg-purple-100',    show: true },
                { label: 'Etiquetas',  value: stats.etiquetas,           icon: '🏷️', color: 'text-gray-600',    bgIcon: 'bg-gray-100',      show: true },
                { label: 'Arrecadado', value: arrecadadoStatus === 'loading' ? 'Calculando...' : arrecadadoStatus === 'error' ? 'Indisponível' : fmtMoeda(arrecadadoServidor ?? 0), icon: '💰', color: 'text-[#D9A520]', bgIcon: 'bg-amber-100', show: perfil.podeVerFinanceiro },
              ].filter(s => s.show).map(s => (
                <div key={s.label} className="flex items-center gap-3 px-4 py-3 border-b border-gray-100 lg:border-b-0">
                  <div className={`w-8 h-8 rounded-lg ${s.bgIcon} flex items-center justify-center text-sm flex-shrink-0`}>{s.icon}</div>
                  <div>
                    <p className={`font-black text-base leading-tight ${s.color}`}>{s.value}</p>
                    <p className="text-[10px] text-gray-400 uppercase tracking-wide">{s.label}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── ABAS ────────────────────────────────────────────────── */}
      <div className="relative">
        {/* Trilho com scroll horizontal */}
        <div
          ref={tabsTrackRef}
          className="flex flex-nowrap overflow-x-auto gap-1 px-1 sm:px-0 pb-0"
          style={{ scrollbarWidth: 'thin', scrollBehavior: 'smooth' }}
        >
          {tabsVisiveis.map(tab => (
            <button
              key={tab.id}
              ref={setTabRef(tab.id)}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 whitespace-nowrap px-4 py-2.5 text-xs font-bold rounded-t-xl border border-b-0 transition-all flex-shrink-0 ${
                activeTab === tab.id
                  ? 'bg-[#0D2B4E] text-white border-[#0D2B4E] shadow-md relative z-10'
                  : 'bg-gray-100 text-gray-500 border-gray-200 hover:bg-gray-200 hover:text-gray-700'
              }`}
            >
              <span className="text-sm">{tab.icon}</span>
              <span>{tab.label}</span>
              {tab.id === 'inscritos' && (
                <span
                  className={`ml-1 text-[10px] px-1.5 py-0.5 rounded-full font-black ${
                    activeTab === tab.id ? 'bg-white/25 text-white' : 'bg-white text-[#0D2B4E] border border-gray-200'
                  }`}
                >
                  {stats.total}
                </span>
              )}
            </button>
          ))}
        </div>
        {showLeftFade && (
          <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-6 bg-gradient-to-r from-white to-white/0" />
        )}
        {showRightFade && (
          <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-white to-white/0" />
        )}
        {/* Linha de base que conecta as abas ao conteúdo */}
        <div className="h-0.5 bg-[#0D2B4E] rounded-b" />
      </div>

      {/* ── CABEÇALHO DA ABA ATIVA ─────────────────────────────── */}
      {(() => {
        const tab = tabsVisiveis.find(t => t.id === activeTab) ?? TODAS_TABS.find(t => t.id === activeTab);
        if (!tab) return null;
        const TAB_DESCS: Partial<Record<TabId, string>> = {
          inscritos:    'Lista completa de inscrições com filtros, ações e envio de certificados',
          checkin:      'Realize check-ins manuais ou via QR Code no celular',
          etiquetas:    'Impressão em massa e controle de crachás',
          financeiro:   'Visão financeira, baixas manuais e movimentações',
          comunicacao:  'Histórico de notificações e reenvio de confirmações',
          equipe:           'Operadores e permissões de acesso a este evento',
          hospedagem:       'Gestão de alojamentos e alocação de participantes',
          backup:           'Exportação de dados e backup do evento',
          certificados:     'Emissão, envio e configuração visual dos certificados',
          programacao:      'Agenda, sessões e grade do evento',
          relatorios:       'Relatórios gerenciais por supervisão, campo e financeiro',
          'relatorios-ago': 'Painel de indicadores e atalhos para relatórios da AGO',
          ausentes:         'Lista de ministros ausentes nas plenárias',
          homologacao:      'Homologação administrativa da frequência para geração de advertências',
          deliberacoes:     'Deliberações oficiais aprovadas durante a AGO',
        };
        const desc = TAB_DESCS[tab.id];
        const BADGE: Partial<Record<TabId, React.ReactNode>> = {
          inscritos:    <span className="bg-white/20 text-white text-xs font-black px-3 py-1 rounded-full">{stats.total} inscrito{stats.total !== 1 ? 's' : ''}</span>,
          checkin:      <span className="bg-white/20 text-white text-xs font-black px-3 py-1 rounded-full">{stats.checkins} check-in{stats.checkins !== 1 ? 's' : ''}</span>,
          etiquetas:    <span className="bg-white/20 text-white text-xs font-black px-3 py-1 rounded-full">{stats.etiquetas} impressa{stats.etiquetas !== 1 ? 's' : ''}</span>,
          financeiro:   perfil.podeVerFinanceiro ? <span className="bg-[#D9A520]/30 text-[#D9A520] text-xs font-black px-3 py-1 rounded-full">{fmtMoeda(stats.arrecadado)}</span> : null,
        };
        return (
          <div className="bg-gradient-to-r from-[#163B66] to-[#1B4B80] px-6 py-4 rounded-b-xl mb-6 flex flex-wrap items-center gap-3 shadow-md border-b border-white/10">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 bg-white/15 rounded-xl flex items-center justify-center text-xl flex-shrink-0">
                {tab.icon}
              </div>
              <div>
                <h2 className="text-white font-black text-base leading-tight">{tab.label}</h2>
                {desc && <p className="hidden sm:block text-white/55 text-xs mt-0.5">{desc}</p>}
              </div>
            </div>
            <div className="sm:ml-auto">{BADGE[tab.id] ?? null}</div>
          </div>
        );
      })()}

      {/* ── CONTEÚDO DAS ABAS ────────────────────────────────────── */}
      <div className="mx-auto w-full max-w-[1400px]">
      {activeTab === 'inscritos' && (
        <TabInscritos
          quorumMinisterial={quorumMinisterial}
          inscricoes={inscricoes}
          loading={loadingInsc}
          supervisoes={supervisoes}
          campos={campos}
          nomeSup={nomeSup}
          nomeCampo={nomeCampo}
          onRefresh={refreshInscricoesEQuorum}
          supabase={supabase}
          evento={evento}
          podeEditar={podeEditarInscritos}
          podeRemover={podeRemoverInscricao}
          podeMover={podeMoverInscricao}
          podeComunicacao={podeComunicacao}
          podeCertificados={podeCertificados}
          perfil={perfil}
        />
      )}
      {activeTab === 'inscricao-manual' && (
        <TabInscricaoManual
          eventoId={id}
          evento={evento}
          supervisoes={supervisoes}
          campos={campos}
          supabase={supabase}
          onSalvo={fetchInscricoes}
        />
      )}
      {activeTab === 'checkin' && (
        <TabCheckin
          eventoId={id}
          evento={evento}
          inscricoes={inscricoes}
          loading={loadingInsc}
          nomeSup={nomeSup}
          nomeCampo={nomeCampo}
          supabase={supabase}
          onRefresh={fetchInscricoes}
        />
      )}
      {activeTab === 'etiquetas' && (
        <TabEtiquetas
          inscricoes={inscricoes}
          loading={loadingInsc}
          nomeSup={nomeSup}
          nomeCampo={nomeCampo}
          supabase={supabase}
          onRefresh={fetchInscricoes}
          evento={evento}
          eventoId={id}
        />
      )}
      {activeTab === 'financeiro' && (
        <TabFinanceiro
          inscricoes={inscricoes}
          loading={loadingInsc}
          stats={stats}
          supervisoes={supervisoes}
          campos={campos}
          nomeSup={nomeSup}
          nomeCampo={nomeCampo}
          supabase={supabase}
          eventoId={id}
          onRefresh={fetchInscricoes}
          evento={evento}
        />
      )}
      {activeTab === 'relatorios' && (
        <TabRelatorios
          inscricoes={inscricoes}
          loading={loadingInsc}
          supervisoes={supervisoes}
          campos={campos}
          nomeSup={nomeSup}
          nomeCampo={nomeCampo}
          podeVerFinanceiro={perfil.podeVerFinanceiro}
          quorumMinisterial={quorumMinisterial}
          evento={evento}
          eventoId={id}
        />
      )}
      {activeTab === 'comunicacao' && (
        <TabComunicacao eventoId={id} supabase={supabase} />
      )}
      {activeTab === 'hospedagem' && (
        <TabHospedagem eventoId={id} evento={evento} supervisoes={supervisoes} campos={campos} nomeSup={nomeSup} nomeCampo={nomeCampo} supabase={supabase} equipe={equipe} onRefreshEquipe={fetchEquipe} />
      )}
      {activeTab === 'equipe' && (
        <TabEquipe
          eventoId={id}
          evento={evento}
          equipe={equipe}
          supabase={supabase}
          onRefresh={fetchEquipe}
        />
      )}
      {activeTab === 'configuracoes' && (
        <TabConfiguracoes evento={evento} nomeSup={nomeSup} nomeCampo={nomeCampo} podeEditar={perfil.podeEditar} />
      )}
      {activeTab === 'backup' && (
        <TabBackup
          evento={evento}
          eventoId={id}
          inscricoes={inscricoes}
          podeVerFinanceiro={perfil.podeVerFinanceiro}
          nomeSup={nomeSup}
          nomeCampo={nomeCampo}
          supabase={supabase}
        />
      )}
      {activeTab === 'programacao' && (
        <TabProgramacao eventoId={id} podeEditar={perfil.podeProgramacao} />
      )}
      {activeTab === 'certificados' && (
        <TabCertificados
          eventoId={id}
          gerarCertificado={(evento as unknown as Record<string, unknown>)?.gerar_certificado === true}
          podeEditar={perfil.podeEditar}
          supervisoes={supervisoes}
          campos={campos}
        />
      )}
      {activeTab === 'relatorios-ago' && (
        <TabRelatoriosAGO eventoId={id} evento={evento} />
      )}
      {activeTab === 'ausentes' && (
        <TabAusentes eventoId={id} evento={evento} podeEditar={perfil.podeEditar} />
      )}
      {activeTab === 'homologacao' && (
        <TabHomologacao eventoId={id} podeEditar={perfil.podeEditar} />
      )}
      {activeTab === 'deliberacoes' && (
        <TabDeliberacoes eventoId={id} evento={evento} podeEditar={perfil.podeEditar} />
      )}
      {activeTab === 'controle-ago' && (
        <TabControleAGO eventoId={id} podeEditar={perfil.podeEditar} />
      )}
      </div>

      {/* ── MODAL ENCERRAR AGO ─────────────────────────────── */}
      {showDisplayModal && evento && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setShowDisplayModal(false)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-lg w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-[#0D2B4E]">Display Ao Vivo</h3>
                <p className="text-sm text-gray-600 mt-0.5">{evento.nome}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowDisplayModal(false)}
                className="text-gray-400 hover:text-gray-600 text-lg font-bold px-2"
              >
                ✕
              </button>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
              Acesso público, sem necessidade de login (inclui Quórum Ministerial e Métricas Gerais).
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                Link público permanente
              </label>
              <input
                type="text"
                readOnly
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/eventos/${id}/display`}
                onFocus={e => e.currentTarget.select()}
                className="w-full px-3 py-2 text-xs font-mono bg-gray-50 border border-gray-200 rounded-xl text-gray-800"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const url = `${window.location.origin}/eventos/${id}/display`;
                  void navigator.clipboard.writeText(url);
                  setDisplayLinkCopiado(true);
                  setTimeout(() => setDisplayLinkCopiado(false), 3000);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-200 transition cursor-pointer"
              >
                {displayLinkCopiado ? '✓ Link copiado!' : 'Copiar link'}
              </button>
              <a
                href={`/eventos/${id}/display`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#0D2B4E] hover:bg-[#0a1e38] text-white transition"
              >
                Abrir Display ↗
              </a>
            </div>
          </div>
        </div>
      )}
      {showEncerrarModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-7">
            <div className="text-center mb-5">
              <span className="text-5xl block mb-3">🔒</span>
              <h2 className="text-xl font-black text-gray-900 mb-2">Encerrar a AGO?</h2>
              <p className="text-sm text-gray-500">
                Esta ação irá <strong>encerrar definitivamente</strong> o evento, congelar todos os dados,
                consolidar a frequência e gerar a lista de ausentes para advertência.
              </p>
              <p className="text-xs text-red-600 font-semibold mt-3">
                ⚠️ Esta operação não pode ser desfeita.
              </p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setShowEncerrarModal(false)}
                disabled={encerrandoAGO}
                className="flex-1 px-4 py-2.5 rounded-lg text-sm font-bold bg-gray-100 text-gray-700 hover:bg-gray-200 transition disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={async () => {
                  setEncerrandoAGO(true);
                  try {
                    const res = await fetch(`/api/eventos/${id}/encerrar`, { method: 'POST' });
                    const json = await res.json() as { ok?: boolean; error?: string; encerrado_em?: string; total_processados?: number; total_ausentes?: number };
                    if (!res.ok) { alert('Erro: ' + (json.error ?? 'Falha ao encerrar.')); return; }
                    setShowEncerrarModal(false);
                    await fetchEvento();
                  } catch { alert('Erro de rede ao encerrar AGO.'); }
                  finally { setEncerrandoAGO(false); }
                }}
                disabled={encerrandoAGO}
                className="flex-1 px-4 py-2.5 rounded-lg text-sm font-bold bg-red-700 text-white hover:bg-red-800 transition disabled:opacity-50"
              >
                {encerrandoAGO ? 'Encerrando...' : '🔒 Confirmar Encerramento'}
              </button>
            </div>
          </div>
        </div>
      )}

    </PageLayout>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA INSCRITOS
// ═══════════════════════════════════════════════════════════════
function TabInscritos({ inscricoes, quorumMinisterial, loading, supervisoes, campos, nomeSup, nomeCampo, onRefresh, supabase, evento, podeEditar, podeRemover, podeMover, podeComunicacao, podeCertificados, perfil }: {
  inscricoes: Inscricao[]; loading: boolean;
  supervisoes: Supervisao[]; campos: Campo[];
  nomeSup: (id: string | null) => string;
  nomeCampo: (id: string | null) => string;
  onRefresh: () => void;
  supabase: ReturnType<typeof createClient>;
  evento: Evento;
  podeEditar: boolean;
  quorumMinisterial?: QuorumMinisterialUnificadoResult | null;
  podeRemover: boolean;
  podeMover: boolean;
  podeComunicacao: boolean;
  podeCertificados: boolean;
  perfil: any;
}) {
  const [busca,       setBusca]       = useState('');
  const [filtroSup,   setFiltroSup]   = useState('');
  const [filtroCampo, setFiltroCampo] = useState('');
  const [filtroPag,   setFiltroPag]   = useState('');
  const [filtroCI,    setFiltroCI]    = useState('');
  const [filtroHosp,  setFiltroHosp]  = useState('');
  const [filtroAlim,  setFiltroAlim]  = useState('');
  const [filtroSexo,  setFiltroSexo]  = useState('');
  const [filtroTipo,  setFiltroTipo]  = useState('');
  const [filtroEquipe, setFiltroEquipe] = useState('');
  const [ordenacao,   setOrdenacao]   = useState<'nome' | 'campo' | 'pagamento' | null>(null);
  const [pagina,      setPagina]      = useState(1);
  const [salvando,    setSalvando]    = useState<string | null>(null);
  const [enviandoCert, setEnviandoCert] = useState<Record<string, boolean>>({});
  const [certMsg,      setCertMsg]      = useState<Record<string, string>>({});
  const [enviandoEmail, setEnviandoEmail] = useState<Record<string, boolean>>({});
  const [emailMsg,      setEmailMsg]      = useState<Record<string, string>>({});
  const [editando,      setEditando]      = useState<Inscricao | null>(null);
  const [editForm,      setEditForm]      = useState<EditForm | null>(null);
  const [eventosDept,   setEventosDept]   = useState<EventoResumo[]>([]);
  const [tiposPorEvento, setTiposPorEvento] = useState<Record<string, TipoInscricao[]>>({});
  const [carregandoEventos, setCarregandoEventos] = useState(false);
  const [salvandoEdit,  setSalvandoEdit]  = useState(false);
  const [erroEdit,      setErroEdit]      = useState<string | null>(null);
  const [loteModalId,   setLoteModalId]   = useState<string | null>(null);
  const [ordemGerada,   setOrdemGerada]   = useState<any>(null);
  const [confirmExcluir, setConfirmExcluir] = useState<Inscricao | null>(null);
  const [dadosOperacionais, setDadosOperacionais] = useState<DadosOperacionais | null>(null);
  const [carregandoDadosOperacionais, setCarregandoDadosOperacionais] = useState(false);
  const [atribuindoHospedagem, setAtribuindoHospedagem] = useState(false);
  const [hospAtribuirForm, setHospAtribuirForm] = useState<HospedagemAtribuirForm>({
    necessidade_especial: false,
    descricao_necessidade: '',
    possui_comorbidade: false,
    descricao_comorbidade: '',
  });
  const timeoutsRef = useRef<number[]>([]);
  const POR_PAG = 20;

  const tipoNorm = filtroTipo.trim().toUpperCase();
  const isOperacionalPendenteOuCancelado = filtroPag === 'pendente' || filtroPag === 'cancelado';
  const categoriaMinisterialAtiva: '' | 'PASTOR PRESIDENTE' | 'PASTOR AUXILIAR' | 'PASTOR JUBILADO' =
    quorumMinisterial &&
    !isOperacionalPendenteOuCancelado &&
    (tipoNorm === 'PASTOR PRESIDENTE' || tipoNorm === 'PASTOR AUXILIAR' || tipoNorm === 'PASTOR JUBILADO')
      ? tipoNorm
      : '';
  const isCategoriaMinisterialAtiva = Boolean(categoriaMinisterialAtiva);

  const efetivadosUnicosAtivo = isCategoriaMinisterialAtiva;
  const isEquipeApoioSelecionada = !isCategoriaMinisterialAtiva && tipoNorm === 'EQUIPE DE APOIO';

  const extrairTipoEquipe = (obs?: string | null) => {
    if (!obs) return '';
    const m = obs.match(/\[?Equipe:\s*([^\]\n|;]+)/i);
    return m ? m[1].trim() : '';
  };

  const equipesDisponiveis = useMemo(() => {
    const set = new Set<string>();
    for (const i of inscricoes) {
      if ((i.tipo_inscricao ?? '').trim().toUpperCase() !== 'EQUIPE DE APOIO') continue;
      const eq = extrairTipoEquipe(i.observacoes);
      if (eq) set.add(eq);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [inscricoes]);

  const filtrados = useMemo(() => {
    let list = inscricoes.filter(i => {
      const enr = quorumMinisterial?.por_inscricao?.[i.id];
      const credenciadoEfetivo = enr ? enr.credenciado_consolidado : !!i.checkin_realizado;
      const normBusca = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (busca && !normBusca(i.nome_inscrito).includes(normBusca(busca)) &&
          !matchCpf(i.cpf, busca) && !(i.whatsapp || '').includes(busca)) return false;
      if (filtroSup   && i.supervisao_id !== filtroSup)      return false;
      if (filtroCampo && i.campo_id      !== filtroCampo)    return false;
      if (filtroPag   && i.status_pagamento !== filtroPag)   return false;
      if (filtroCI    && String(credenciadoEfetivo) !== filtroCI) return false;
      if (filtroHosp  && String(i.hospedagem) !== filtroHosp)     return false;
      if (filtroAlim  && String(i.alimentacao) !== filtroAlim)    return false;
      if (filtroSexo  && i.sexo !== filtroSexo)           return false;
      // Quando categoria ministerial (Quórum) está ativa, filtra pela classificação oficial unificada (incl. Equipe de Apoio)
      if (isCategoriaMinisterialAtiva) {
        if (enr?.categoria_ministerial_oficial !== categoriaMinisterialAtiva) return false;
      } else if (filtroTipo && (i.tipo_inscricao ?? '') !== filtroTipo) {
        return false;
      }
      if (isEquipeApoioSelecionada && filtroEquipe && extrairTipoEquipe(i.observacoes) !== filtroEquipe) return false;
      if (efetivadosUnicosAtivo) {
        if (enr) {
          if (!enr.efetivada || enr.duplicidade_logica) return false;
        } else if (i.status_pagamento !== 'pago' && i.status_pagamento !== 'isento') {
          return false;
        }
      }
      return true;
    });

    if (ordenacao === 'nome') {
      list = [...list].sort((a, b) => a.nome_inscrito.localeCompare(b.nome_inscrito, 'pt-BR'));
    } else if (ordenacao === 'campo') {
      list = [...list].sort((a, b) => {
        const campoA = nomeCampo(a.campo_id);
        const campoB = nomeCampo(b.campo_id);
        return campoA.localeCompare(campoB, 'pt-BR');
      });
    } else if (ordenacao === 'pagamento') {
      list = [...list].sort((a, b) => {
        const pagA = STATUS_PAG_CFG[a.status_pagamento]?.label ?? a.status_pagamento;
        const pagB = STATUS_PAG_CFG[b.status_pagamento]?.label ?? b.status_pagamento;
        return pagA.localeCompare(pagB, 'pt-BR');
      });
    }

    return list;
  }, [inscricoes, quorumMinisterial, busca, filtroSup, filtroCampo, filtroPag, filtroCI, filtroHosp, filtroAlim, filtroSexo, filtroTipo, filtroEquipe, categoriaMinisterialAtiva, isCategoriaMinisterialAtiva, isEquipeApoioSelecionada, efetivadosUnicosAtivo, ordenacao, supervisoes, campos]);

  const resumoUnificadoLista = useMemo(() => {
    if (!quorumMinisterial) return null;
    let efetivadosUnicos = 0;
    let diretos = 0;
    let apoioExclusivo = 0;
    let outraCategoriaDireta = 0;
    let credenciados = 0;
    let presentesPlenaria = 0;
    let duplicidades = 0;
    let pendentesOuCancel = 0;
    for (const i of filtrados) {
      const enr = quorumMinisterial.por_inscricao?.[i.id];
      if (!enr) continue;
      if (!enr.efetivada) {
        pendentesOuCancel++;
      } else if (enr.duplicidade_logica) {
        duplicidades++;
      } else {
        efetivadosUnicos++;
        if (enr.vinculo_operacional === 'equipe_apoio') {
          apoioExclusivo++;
        } else {
          diretos++;
          if (isCategoriaMinisterialAtiva) {
            const tipoNorm = (i.tipo_inscricao ?? '').trim().toUpperCase();
            if (tipoNorm !== categoriaMinisterialAtiva) {
              outraCategoriaDireta++;
            }
          }
        }
        if (enr.credenciado_consolidado) credenciados++;
        if (enr.presencas_plenaria_consolidado.length > 0) presentesPlenaria++;
      }
    }
    return {
      efetivadosUnicos,
      diretos,
      apoioExclusivo,
      outraCategoriaDireta,
      credenciados,
      presentesPlenaria,
      duplicidades,
      pendentesOuCancel,
    };
  }, [filtrados, quorumMinisterial, isCategoriaMinisterialAtiva, categoriaMinisterialAtiva]);

  const totalPags = Math.max(1, Math.ceil(filtrados.length / POR_PAG));
  const paginados = filtrados.slice((pagina - 1) * POR_PAG, pagina * POR_PAG);

  useEffect(() => { setPagina(1); }, [busca, filtroSup, filtroCampo, filtroPag, filtroCI, filtroHosp, filtroAlim, filtroSexo, filtroTipo, filtroEquipe, ordenacao]);

  useEffect(() => () => {
    timeoutsRef.current.forEach(t => clearTimeout(t));
    timeoutsRef.current = [];
  }, []);

  const scheduleClear = useCallback((fn: () => void, ms = 4000) => {
    const id = window.setTimeout(fn, ms);
    timeoutsRef.current.push(id);
  }, []);

  async function marcarEtiqueta(inscricao: Inscricao) {
    setSalvando(inscricao.id);
    await supabase.from('evento_inscricoes').update({ etiqueta_impressa: !inscricao.etiqueta_impressa }).eq('id', inscricao.id);
    setSalvando(null);
    onRefresh();
  }

  async function excluir(id: string) {
    if (!podeRemover) return;
    setSalvando(id);
    await supabase.from('evento_inscricoes').delete().eq('id', id);
    setSalvando(null);
    onRefresh();
    setConfirmExcluir(null);
  }

  function solicitarExclusao(inscricao: Inscricao) {
    if (!podeRemover) return;
    setConfirmExcluir(inscricao);
  }

  async function enviarCertificado(ins: Inscricao, reenviar = false) {
    setEnviandoCert(p => ({ ...p, [ins.id]: true }));
    setCertMsg(p => ({ ...p, [ins.id]: '' }));
    try {
      const res = await fetch(`/api/eventos/${ins.evento_id}/certificados/enviar-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inscricao_id: ins.id, reenviar }),
      });
      const json = await res.json();
      if (json.jaEnviado) {
        setCertMsg(p => ({ ...p, [ins.id]: '✅ Já enviado' }));
      } else if (res.ok) {
        setCertMsg(p => ({ ...p, [ins.id]: '✅ Enviado!' }));
        onRefresh();
      } else {
        setCertMsg(p => ({ ...p, [ins.id]: '❌ ' + (json.error ?? 'Erro') }));
      }
    } catch {
      setCertMsg(p => ({ ...p, [ins.id]: '❌ Erro de rede' }));
    } finally {
      setEnviandoCert(p => ({ ...p, [ins.id]: false }));
      scheduleClear(() => setCertMsg(p => ({ ...p, [ins.id]: '' })));
    }
  }

  function avisarCertificado(id: string, msg: string) {
    setCertMsg(p => ({ ...p, [id]: msg }));
    scheduleClear(() => setCertMsg(p => ({ ...p, [id]: '' })));
  }

  function handleEnviarCertificado(ins: Inscricao) {
    if (!ins.email) {
      avisarCertificado(ins.id, '⚠️ E-mail não cadastrado.');
      return;
    }
    if (!['pago', 'isento'].includes(ins.status_pagamento)) {
      avisarCertificado(ins.id, '⚠️ Pagamento pendente.');
      return;
    }
    if (!ins.checkin_realizado) {
      avisarCertificado(ins.id, '⚠️ Check-in pendente.');
      return;
    }
    enviarCertificado(ins, ins.certificado_enviado);
  }

  async function enviarEmailConfirmacao(ins: Inscricao) {
    if (!ins.email) {
      setEmailMsg(p => ({ ...p, [ins.id]: '⚠️ E-mail não cadastrado.' }));
      scheduleClear(() => setEmailMsg(p => ({ ...p, [ins.id]: '' })));
      return;
    }
    setEnviandoEmail(p => ({ ...p, [ins.id]: true }));
    setEmailMsg(p => ({ ...p, [ins.id]: '' }));
    try {
      const res = await fetch(`/api/eventos/${ins.evento_id}/notificacoes/reenviar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inscricao_id: ins.id }),
      });
      const json = await res.json();
      if (res.ok) {
        setEmailMsg(p => ({ ...p, [ins.id]: '✅ E-mail enviado!' }));
      } else {
        setEmailMsg(p => ({ ...p, [ins.id]: '❌ ' + (json.error ?? 'Erro ao enviar') }));
      }
    } catch {
      setEmailMsg(p => ({ ...p, [ins.id]: '❌ Erro de rede' }));
    } finally {
      setEnviandoEmail(p => ({ ...p, [ins.id]: false }));
      scheduleClear(() => setEmailMsg(p => ({ ...p, [ins.id]: '' })));
    }
  }

  async function carregarDadosOperacionais(inscricaoId: string, eventoIdFonte: string) {
    setCarregandoDadosOperacionais(true);
    setDadosOperacionais(null);
    try {
      const { data: insc, error: errInsc } = await supabase
        .from('evento_inscricoes')
        .select('tipo_inscricao, valor_final, valor_pago, status_pagamento, hospedagem, alimentacao, quantidade_refeicoes_total, quantidade_refeicoes_usadas, quantidade_refeicoes_saldo, refeicoes_total, refeicoes_utilizadas, grupo_hospedagem')
        .eq('id', inscricaoId)
        .single();

      if (errInsc || !insc) {
        console.error('Erro ao buscar inscricao para dados operacionais:', errInsc);
        return;
      }

      const { data: hosp } = await supabase
        .from('evento_hospedagens')
        .select(`
          status, grupo_hospedagem, checkin_at, checkout_at,
          alojamento_id, tipo_cama, numero_cama,
          evento_alojamentos ( nome )
        `)
        .eq('inscricao_id', inscricaoId)
        .maybeSingle();

      const { data: leito } = await supabase
        .from('evento_hospedagem_leitos')
        .select(`
          numero, tipo_leito, posicao, alojamento_id, ocupado,
          evento_alojamentos ( nome )
        `)
        .eq('inscricao_id', inscricaoId)
        .maybeSingle();

      let hospedagemFonte = hosp as any;
      let leitoFonte = leito as any;
      try {
        const [hospRes, leitosRes] = await Promise.all([
          fetch(`/api/eventos/${eventoIdFonte}/hospedagens`),
          fetch(`/api/eventos/${eventoIdFonte}/hospedagens/leitos`),
        ]);
        if (hospRes.ok) {
          const json = await hospRes.json();
          const apiHosp = (json.hospedagens ?? []).find((h: any) => h.inscricao_id === inscricaoId);
          if (apiHosp) hospedagemFonte = apiHosp;
        }
        if (leitosRes.ok) {
          const json = await leitosRes.json();
          const apiLeito = (json.leitos ?? []).find((l: any) => l.inscricao_id === inscricaoId && l.ocupado !== false)
            ?? (json.leitos ?? []).find((l: any) => l.inscricao_id === inscricaoId);
          if (apiLeito) leitoFonte = apiLeito;
        }
      } catch {
        // Mantem fallback direto via Supabase quando a API de hospedagem nao estiver acessivel.
      }

      let total = insc.quantidade_refeicoes_total ?? insc.refeicoes_total ?? null;
      let usadas = insc.quantidade_refeicoes_usadas ?? insc.refeicoes_utilizadas ?? null;
      let saldo = insc.quantidade_refeicoes_saldo ?? null;
      const isAgo = evento?.departamento === 'AGO';
      const alimentacaoInclusa = isAgo ? true : !!insc.alimentacao;

      // Exibe estritamente os valores reais persistidos no banco de dados
      if (usadas === null) usadas = 0;
      if (saldo === null && total !== null) {
        saldo = Math.max(0, total - usadas);
      }
      const statusHospFonte = String(hospedagemFonte?.status_operacional || hospedagemFonte?.status || '').toLowerCase();
      const possuiHospedagem = !!hospedagemFonte?.id || !!hospedagemFonte?.inscricao_id || !!hospedagemFonte?.status || !!hospedagemFonte?.status_operacional || !!hospedagemFonte?.alojamento_id || !!hospedagemFonte?.evento_alojamentos?.nome || !!hospedagemFonte?.alojamento_nome || !!hospedagemFonte?.numero_cama || !!hospedagemFonte?.tipo_cama;
      const possuiLeito = !!leitoFonte?.numero || !!leitoFonte?.tipo_leito || !!leitoFonte?.posicao || !!leitoFonte?.alojamento_id || !!leitoFonte?.evento_alojamentos?.nome;
      
      const hospedagemSolicitada = !!insc.hospedagem || possuiHospedagem || possuiLeito || ['alocada', 'confirmada', 'checkin_realizado', 'lista_espera', 'aguardando_pagamento'].includes(statusHospFonte);
      const possuiAlocacao = possuiLeito || !!hospedagemFonte?.alojamento_id || !!hospedagemFonte?.evento_alojamentos?.nome || !!hospedagemFonte?.alojamento_nome || !!hospedagemFonte?.numero_cama || !!hospedagemFonte?.tipo_cama;

      let statusHospedagem = null;
      let alojamentoNome = 'Não alocado';
      let numeroLeito = 'Não alocado';
      let tipoLeito = 'Não alocado';

      if (hospedagemSolicitada) {
        if (possuiAlocacao) {
          statusHospedagem = 'Alocada';
          alojamentoNome = leitoFonte?.evento_alojamentos?.nome || hospedagemFonte?.alojamento_nome || hospedagemFonte?.evento_alojamentos?.nome || 'Não alocado';
          numeroLeito = leitoFonte?.numero || hospedagemFonte?.numero_cama || 'Não alocado';
          tipoLeito = leitoFonte?.posicao || hospedagemFonte?.tipo_cama || leitoFonte?.tipo_leito || 'Não alocado';
        } else {
          statusHospedagem = 'Não alocada / Aguardando alocação';
        }
      }

      setDadosOperacionais({
        tipoInscricao: insc.tipo_inscricao || null,
        valorInscricao: insc.valor_final ?? insc.valor_pago ?? null,
        statusPagamento: insc.status_pagamento,
        hospedagem: hospedagemSolicitada,
        statusHospedagem,
        grupoHospedagem: hospedagemFonte?.grupo_hospedagem || insc.grupo_hospedagem || '—',
        alojamentoNome,
        tipoLeito,
        posicaoLeito: possuiAlocacao ? (leitoFonte?.posicao || null) : 'Não alocado',
        numeroLeito,
        checkinAt: hospedagemFonte?.checkin_at || null,
        checkoutAt: hospedagemFonte?.checkout_at || null,

        alimentacao: alimentacaoInclusa,
        refeicoesTotal: total,
        refeicoesUsadas: usadas,
        refeicoesSaldo: saldo,
      });
    } catch (err) {
      console.error('Erro ao carregar dados operacionais:', err);
    } finally {
      setCarregandoDadosOperacionais(false);
    }
  }

  function abrirEdicao(ins: Inscricao) {
    if (!podeEditar) return;
    setErroEdit(null);
    setEditando(ins);
    carregarDadosOperacionais(ins.id, ins.evento_id);
    setEditForm({
      evento_id: ins.evento_id,
      nome_inscrito: ins.nome_inscrito,
      cpf: ins.cpf ?? '',
      email: ins.email ?? '',
      whatsapp: ins.whatsapp ?? '',
      sexo: ins.sexo ?? '',
      data_nascimento: ins.data_nascimento ?? '',
      supervisao_id: ins.supervisao_id ?? '',
      campo_id: ins.campo_id ?? '',
      tipo_inscricao: ins.tipo_inscricao ?? '',
      hospedagem: ins.hospedagem,
      alimentacao: ins.alimentacao,
      brinde: ins.brinde,
      observacoes: ins.observacoes ?? '',
    });
    setHospAtribuirForm({
      necessidade_especial: !!ins.hosp_necessidade_especial,
      descricao_necessidade: ins.hosp_descricao_necessidade ?? '',
      possui_comorbidade: !!ins.hosp_possui_comorbidade,
      descricao_comorbidade: ins.hosp_descricao_comorbidade ?? '',
    });
    if (eventosDept.length === 0) {
      carregarEventosDepartamento();
    }
    if (evento.usar_tipos_inscricao && !tiposPorEvento[ins.evento_id]) {
      carregarTiposEvento(ins.evento_id);
    }
  }

  async function carregarEventosDepartamento() {
    if (carregandoEventos) return;
    setCarregandoEventos(true);
    const { data } = await supabase
      .from('eventos')
      .select('id,nome,departamento,status,data_inicio,data_fim,valor_inscricao,usar_tipos_inscricao,permite_hospedagem,permite_alimentacao,permite_brinde,limite_vagas,limite_hospedagem,limite_brindes')
      .eq('departamento', evento.departamento)
      .order('data_inicio', { ascending: false });
    const list = ((data as EventoResumo[]) || []).filter(e => e.status !== 'cancelado' || e.id === evento.id);
    setEventosDept(list);
    setCarregandoEventos(false);
  }

  async function carregarTiposEvento(eventoId: string) {
    // Busca todos os tipos (ativos e inativos) para que o tipo histórico do inscrito
    // apareça corretamente no select mesmo que o lote original já tenha encerrado.
    const { data } = await supabase
      .from('evento_tipos_inscricao')
      .select('id,nome,valor,inclui_alimentacao,inclui_hospedagem,ativo,ordem')
      .eq('evento_id', eventoId)
      .order('ordem');
    setTiposPorEvento(p => ({ ...p, [eventoId]: (data as TipoInscricao[]) || [] }));
  }

  async function atribuirHospedagemInscrito() {
    if (!editando || !editForm || !eventoDestino) return;
    if (!eventoDestino.permite_hospedagem) {
      setErroEdit('Este evento nao permite hospedagem.');
      return;
    }
    if (editForm.evento_id !== editando.evento_id) {
      setErroEdit('Salve a mudanca de evento antes de atribuir hospedagem.');
      return;
    }
    if (hospAtribuirForm.necessidade_especial && !hospAtribuirForm.descricao_necessidade.trim()) {
      setErroEdit('Informe a descricao da necessidade especial.');
      return;
    }
    if (hospAtribuirForm.possui_comorbidade && !hospAtribuirForm.descricao_comorbidade.trim()) {
      setErroEdit('Informe a descricao da comorbidade.');
      return;
    }

    setErroEdit(null);
    setAtribuindoHospedagem(true);
    try {
      const res = await fetch(`/api/eventos/${editando.evento_id}/hospedagens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inscricao_id: editando.id,
          status: 'solicitada',
          necessidade_especial: hospAtribuirForm.necessidade_especial,
          descricao_necessidade: hospAtribuirForm.necessidade_especial ? hospAtribuirForm.descricao_necessidade.trim() : null,
          possui_comorbidade: hospAtribuirForm.possui_comorbidade,
          descricao_comorbidade: hospAtribuirForm.possui_comorbidade ? hospAtribuirForm.descricao_comorbidade.trim() : null,
          observacoes: 'Hospedagem atribuida manualmente pelo administrador.',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErroEdit(json.error || 'Erro ao atribuir hospedagem.');
        return;
      }

      if (json.alocacao && !json.alocacao.success && json.alocacao.motivo) {
        setErroEdit(`Atenção: Inscrição registrada para hospedagem, mas leito não pôde ser confirmado: ${json.alocacao.motivo}`);
      }

      setEditForm(f => f ? { ...f, hospedagem: true } : f);
      setEditando(e => e ? {
        ...e,
        hospedagem: true,
        hosp_necessidade_especial: hospAtribuirForm.necessidade_especial,
        hosp_descricao_necessidade: hospAtribuirForm.necessidade_especial ? hospAtribuirForm.descricao_necessidade.trim() : null,
        hosp_possui_comorbidade: hospAtribuirForm.possui_comorbidade,
        hosp_descricao_comorbidade: hospAtribuirForm.possui_comorbidade ? hospAtribuirForm.descricao_comorbidade.trim() : null,
      } : e);
      await carregarDadosOperacionais(editando.id, editando.evento_id);
      onRefresh();
    } catch {
      setErroEdit('Erro ao atribuir hospedagem.');
    } finally {
      setAtribuindoHospedagem(false);
    }
  }

  async function salvarEdicao() {
    if (!editando || !editForm || !eventoDestino) return;
    if (!podeEditar) return;
    setErroEdit(null);

    if (!podeMover && editForm.evento_id !== editando.evento_id) {
      setErroEdit('Sem permissao para mover inscricoes entre eventos.');
      return;
    }

    if (!editForm.nome_inscrito.trim()) {
      setErroEdit('Nome e obrigatorio.');
      return;
    }
    if (!editForm.supervisao_id) {
      setErroEdit('Supervisao e obrigatoria.');
      return;
    }
    // Só bloqueia se o tipo original da inscrição também não foi reconhecido
    // (i.e., o campo está realmente vazio e nenhum tipo está selecionado).
    if (eventoDestino.usar_tipos_inscricao && !tipoSelecionado && !editForm.tipo_inscricao) {
      setErroEdit('Selecione um tipo de inscrição.');
      return;
    }
    if (eventoDestino.status === 'cancelado') {
      setErroEdit('Evento destino cancelado.');
      return;
    }

    if (eventoDestino.limite_vagas && eventoDestino.id !== editando.evento_id) {
      const { count } = await supabase
        .from('evento_inscricoes')
        .select('id', { count: 'exact', head: true })
        .eq('evento_id', eventoDestino.id);
      if ((count ?? 0) >= eventoDestino.limite_vagas) {
        setErroEdit('Evento destino sem vagas disponiveis.');
        return;
      }
    }

    if (hospedagemEfetiva && eventoDestino.limite_hospedagem) {
      const precisaChecar = eventoDestino.id !== editando.evento_id || !editando.hospedagem;
      if (precisaChecar) {
        const { count } = await supabase
          .from('evento_inscricoes')
          .select('id', { count: 'exact', head: true })
          .eq('evento_id', eventoDestino.id)
          .eq('hospedagem', true);
        if ((count ?? 0) >= eventoDestino.limite_hospedagem) {
          setErroEdit('Limite de hospedagem atingido no evento destino.');
          return;
        }
      }
    }



    let novoStatus = editando.status_pagamento;
    if ((diferencaValor ?? 0) > 0) {
      novoStatus = 'pendente';
    }

    const cpfLimpo = editForm.cpf.replace(/\D/g, '') || null;
    const emailLimpo = editForm.email.trim();
    const whatsappLimpo = editForm.whatsapp.trim();
    const dataNasc = editForm.data_nascimento || null;

    const mudancas: string[] = [];
    if (editando.evento_id !== editForm.evento_id) {
      mudancas.push(`Inscricao movida de \"${eventoAtualResumo.nome}\" para \"${eventoDestino.nome}\".`);
    }
    if ((editando.tipo_inscricao ?? '') !== (tipoSelecionado?.nome ?? '')) {
      mudancas.push(`Tipo de inscricao: ${editando.tipo_inscricao ?? '-'} -> ${tipoSelecionado?.nome ?? '-'}.`);
    }
    if (editando.hospedagem !== hospedagemEfetiva) {
      mudancas.push(`Hospedagem: ${editando.hospedagem ? 'Sim' : 'Nao'} -> ${hospedagemEfetiva ? 'Sim' : 'Nao'}.`);
    }
    if (editando.alimentacao !== alimentacaoEfetiva) {
      mudancas.push(`Alimentacao: ${editando.alimentacao ? 'Sim' : 'Nao'} -> ${alimentacaoEfetiva ? 'Sim' : 'Nao'}.`);
    }
    if (editando.brinde !== brindeEfetivo) {
      mudancas.push(`Brinde: ${editando.brinde ? 'Sim' : 'Nao'} -> ${brindeEfetivo ? 'Sim' : 'Nao'}.`);
    }

    const dadosAlterados =
      editando.nome_inscrito !== editForm.nome_inscrito.trim() ||
      (editando.cpf ?? '') !== (cpfLimpo ?? '') ||
      (editando.email ?? '') !== emailLimpo ||
      (editando.whatsapp ?? '') !== whatsappLimpo ||
      (editando.sexo ?? '') !== (editForm.sexo || '') ||
      (editando.data_nascimento ?? '') !== (dataNasc ?? '') ||
      (editando.supervisao_id ?? '') !== (editForm.supervisao_id || '') ||
      (editando.campo_id ?? '') !== (editForm.campo_id || '');

    if (dadosAlterados) {
      mudancas.push('Dados cadastrais atualizados.');
    }

    if (diferencaValor !== null && diferencaValor !== 0) {
      if (diferencaValor > 0) {
        mudancas.push(`Diferenca: ${fmtMoeda(diferencaValor)} (cobranca complementar).`);
      } else {
        mudancas.push(`Diferenca: ${fmtMoeda(Math.abs(diferencaValor))} (reembolso manual).`);
      }
    }

    if (mudancas.length === 0) {
      mudancas.push('Dados cadastrais atualizados.');
    }

    const log = `[${new Date().toLocaleString('pt-BR')}] ${mudancas.join(' ')}`;
    const obsBase = editForm.observacoes.trim();
    const obsFinal = obsBase ? `${obsBase}\n${log}` : log;

    const payload: Record<string, unknown> = normalizePayloadUppercase({
      evento_id: editForm.evento_id,
      nome_inscrito: editForm.nome_inscrito.trim(),
      cpf: cpfLimpo,
      email: emailLimpo || null,
      whatsapp: whatsappLimpo || null,
      sexo: editForm.sexo || null,
      data_nascimento: dataNasc,
      supervisao_id: editForm.supervisao_id || null,
      campo_id: editForm.campo_id || null,
      tipo_inscricao: eventoDestino.usar_tipos_inscricao ? (tipoSelecionado?.nome ?? null) : null,
      hospedagem: hospedagemEfetiva,
      alimentacao: alimentacaoEfetiva,
      brinde: brindeEfetivo,
      observacoes: obsFinal,
      valor_original: valorNovoFinal,
      valor_final: valorNovoFinal,
      status_pagamento: novoStatus,
    });

    setSalvandoEdit(true);
    
    // Se a inscrição já está paga e há diferença a pagar, fazemos a chamada ao endpoint de complemento
    const jaEstavaPago = editando.status_pagamento === 'pago' || editando.status_pagamento === 'pendente_complemento';
    const gerarComplemento = jaEstavaPago && diferencaValor !== null && diferencaValor > 0;

    // Se for gerar complemento, o status de pagamento deve ser 'pendente_complemento'
    if (gerarComplemento) {
      payload.status_pagamento = 'pendente_complemento';
    }

    const { error } = await supabase
      .from('evento_inscricoes')
      .update(payload)
      .eq('id', editando.id);

    if (error) {
      setErroEdit('Erro ao salvar inscrição: ' + error.message);
      setSalvandoEdit(false);
      return;
    }

    if (gerarComplemento) {
      try {
        const res = await fetch(`/api/eventos/inscricao/${editando.id}/complemento`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tipo_inscricao: payload.tipo_inscricao,
            valor_novo: valorNovoFinal
          })
        });

        const resData = await res.json();
        if (!res.ok) {
          setErroEdit(`Inscrição salva, mas falhou ao gerar cobrança complementar: ${resData.error || 'Erro desconhecido'}`);
          setSalvandoEdit(false);
          return;
        }

        if (resData.success) {
          setOrdemGerada(resData.ordem);
        }
      } catch (err: any) {
        setErroEdit(`Inscrição salva, mas falhou ao conectar com o servidor para gerar cobrança complementar: ${err.message}`);
        setSalvandoEdit(false);
        return;
      }
    }

    setSalvandoEdit(false);
    if (!gerarComplemento) {
      setEditando(null);
      setEditForm(null);
    }
    onRefresh();
  }

  const escHtml = (val: unknown) => String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  function limparFiltros() {
    setBusca('');
    setFiltroSup('');
    setFiltroCampo('');
    setFiltroPag('');
    setFiltroCI('');
    setFiltroHosp('');
    setFiltroAlim('');
    setFiltroSexo('');
    setFiltroTipo('');
    setFiltroEquipe('');
  }

  function exportarCsvLista() {
    const csvCell = (val: unknown) => {
      const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
      return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const ordenados = [...filtrados].sort((a, b) =>
      (a.nome_inscrito || '').localeCompare(b.nome_inscrito || '', 'pt-BR')
    );
    const cabecalho = ['NOME COMPLETO', 'MATRÍCULA', 'SUPERVISÃO', 'CAMPO', 'CATEGORIA MINISTERIAL'];
    const linhas = ordenados.map(i => {
      const enr = quorumMinisterial?.por_inscricao?.[i.id];
      const matricula = (i as unknown as { ministro_snapshot?: { matricula?: string | null } | null }).ministro_snapshot?.matricula ?? '';
      const categoria = enr?.categoria_ministerial_oficial ?? i.tipo_inscricao ?? '—';
      return [
        csvCell(i.nome_inscrito),
        csvCell(matricula),
        csvCell(nomeSup(i.supervisao_id)),
        csvCell(nomeCampo(i.campo_id)),
        csvCell(categoria),
      ].join(';');
    });
    const conteudo = '\uFEFF' + [cabecalho.join(';'), ...linhas].join('\r\n');
    const blob = new Blob([conteudo], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const sufixo = isCategoriaMinisterialAtiva
      ? categoriaMinisterialAtiva.toLowerCase().replace(/\s+/g, '_')
      : 'inscritos';
    a.href = url;
    a.download = `${(evento.nome || 'evento').replace(/[^a-zA-Z0-9_-]+/g, '_')}_${sufixo}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function imprimirLista() {
    const cargoLabel = categoriaMinisterialAtiva
      ? ` — Quórum Oficial: ${categoriaMinisterialAtiva}`
      : '';
    const equipeFiltroLabel = isEquipeApoioSelecionada && filtroEquipe ? ` — Tipo de Equipe: ${filtroEquipe}` : '';
    const tipoFiltroLabel = (!isCategoriaMinisterialAtiva && filtroTipo ? ` — Tipo de Inscrição: ${filtroTipo}` : '') + equipeFiltroLabel + cargoLabel;
    const titulo = isCategoriaMinisterialAtiva
      ? `${evento.nome} — Lista Oficial de Quórum Ministerial (${categoriaMinisterialAtiva})`
      : `${evento.nome} — Listagem de Inscritos${tipoFiltroLabel}`;
    const logoDir = getDeptLogo(evento.departamento);
    const dataHoje = new Date().toLocaleDateString('pt-BR');
    const linhas = filtrados.map(i => {
      const enr = quorumMinisterial?.por_inscricao?.[i.id];
      const status = STATUS_PAG_CFG[i.status_pagamento]?.label ?? i.status_pagamento;
      const credenciadoEfetivo = enr ? enr.credenciado_consolidado : !!i.checkin_realizado;
      const checkinTexto = i.checkin_realizado
        ? fmtDT(i.checkin_at)
        : (credenciadoEfetivo ? 'Consolidado (vínculo)' : '—');
      const catQuorumTexto = enr?.categoria_ministerial_oficial ?? (enr ? 'Não Ministerial' : '—');
      return `
        <tr>
          <td>${escHtml(i.nome_inscrito)}</td>
          ${isCategoriaMinisterialAtiva ? `<td class="tipo">${escHtml(catQuorumTexto)}</td>` : ''}
          <td>${escHtml(i.tipo_inscricao ?? '—')}</td>
          <td>${escHtml(i.whatsapp ?? '-')}</td>
          <td>${escHtml(nomeSup(i.supervisao_id))}</td>
          <td>${escHtml(nomeCampo(i.campo_id))}</td>
          <td>${escHtml(formatarValorUI(i, i.lote || null, i.lote_id ? filtrados.filter(o => o.lote_id === i.lote_id) : []))}</td>
          <td>${escHtml(status)}</td>
          <td>${escHtml(checkinTexto)}</td>
          <td>${escHtml(fmtDT(i.created_at))}</td>
        </tr>`;
    }).join('');

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escHtml(titulo)}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; font-size: 10px; color: #000; padding: 16px; }
    .header { display: flex; align-items: center; justify-content: center; gap: 10px; }
    .header-logo { width: 58px; height: auto; flex-shrink: 0; }
    .header-center { max-width: 640px; text-align: center; }
    .header-center .org { font-size: 14px; font-weight: bold; }
    .header-center .info { font-size: 9px; color: #333; margin-top: 2px; }
    .divider { border-bottom: 2px solid #14b8a6; margin: 8px 0 10px; }
    .report-title { text-align: center; font-size: 13px; font-weight: bold; margin: 8px 0 6px; }
    .report-meta { display: flex; justify-content: space-between; font-size: 9px; margin-bottom: 8px; }
    .filter-badge { display: inline-block; background: #e0f2f1; color: #00796b; border: 1px solid #b2dfdb; border-radius: 4px; padding: 1px 6px; font-size: 8px; font-weight: bold; margin-left: 6px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    thead tr { background: #14b8a6; color: #fff; }
    th { padding: 5px 6px; text-align: left; font-size: 9px; font-weight: bold; }
    td { padding: 4px 6px; font-size: 9px; border-bottom: 1px solid #ddd; vertical-align: top; }
    td.tipo { font-weight: bold; color: #00695c; }
    tr:nth-child(even) td { background: #f5f5f5; }
    @media print { body { padding: 8px; } @page { margin: 10mm; size: A4 landscape; } }
  </style>
</head>
<body>
  <div class="header">
    <img class="header-logo" src="${origin ? `${origin}/img/logo_comieadepa.png` : '/img/logo_comieadepa.png'}" alt="COMIEADEPA" />
    <div class="header-center">
      <div class="org">COMIEADEPA</div>
      <div class="info">Rodovia Mario Covas, 2500 - do km 3.123 ao km 6.001 - lado impar lado par pertence a(o) Ananindeua - Coqueiro, Belem - PA, 66650-000</div>
      <div class="info">CNPJ: 04.760.047/0001-04 | Tel: (91) 99223-4022 | contato@comieadepa.org</div>
    </div>
    <img class="header-logo" src="${origin ? `${origin}${logoDir}` : logoDir}" alt="${escHtml(evento.departamento)}" />
  </div>
  <div class="divider"></div>
  <div class="report-title">${escHtml(titulo)}</div>
  <div class="report-meta">
    <div>${isCategoriaMinisterialAtiva && resumoUnificadoLista
      ? `Total de ministros únicos efetivados: <strong>${resumoUnificadoLista.efetivadosUnicos}</strong> <span class="filter-badge">${escHtml(categoriaMinisterialAtiva)}: ${resumoUnificadoLista.diretos} direto(s) + ${resumoUnificadoLista.apoioExclusivo} Eq. Apoio · ${resumoUnificadoLista.credenciados} credenciado(s)</span>`
      : `Total de registros: ${filtrados.length}${!isCategoriaMinisterialAtiva && filtroTipo ? ` <span class="filter-badge">${escHtml(filtroTipo)}</span>` : ''}${isEquipeApoioSelecionada && filtroEquipe ? ` <span class="filter-badge">Equipe: ${escHtml(filtroEquipe)}</span>` : ''}`}</div>
    <div>Data: ${dataHoje}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Nome</th>
        ${isCategoriaMinisterialAtiva ? '<th>Categoria Ministerial (Quórum)</th>' : ''}
        <th>Tipo de Inscrição</th>
        <th>WhatsApp</th>
        <th>Supervisão</th>
        <th>Campo</th>
        <th>Valor</th>
        <th>Pagamento</th>
        <th>Check-in</th>
        <th>Inscrição</th>
      </tr>
    </thead>
    <tbody>${linhas}</tbody>
  </table>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=1200,height=750');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 600);
  }

  const supervisaoById = useMemo(
    () => new Map(supervisoes.map(s => [s.id, s.nome])),
    [supervisoes]
  );
  const campoById = useMemo(
    () => new Map(campos.map(c => [c.id, c.nome])),
    [campos]
  );

  const supervisoesDisponiveis = useMemo(() => {
    const map = new Map<string, string>();
    inscricoes.forEach(i => {
      const id = i.supervisao_id;
      if (!id) return;
      const nome = (supervisaoById.get(id) ?? '').trim() || id;
      if (!nome) return;
      map.set(id, nome);
    });
    return Array.from(map.entries())
      .map(([id, nome]) => ({ id, nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [inscricoes, supervisaoById]);

  const camposDisponiveis = useMemo(() => {
    const map = new Map<string, { id: string; nome: string; supervisao_id: string | null }>();
    inscricoes.forEach(i => {
      const id = i.campo_id;
      if (!id) return;
      const nome = (campoById.get(id) ?? '').trim() || id;
      if (!nome) return;
      map.set(id, { id, nome, supervisao_id: i.supervisao_id ?? null });
    });
    return Array.from(map.values())
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [inscricoes, campoById]);

  const camposFiltrados = useMemo(
    () => (filtroSup ? camposDisponiveis.filter(c => c.supervisao_id === filtroSup) : camposDisponiveis),
    [camposDisponiveis, filtroSup]
  );

  const tiposDisponiveis = useMemo(() => {
    const set = new Set<string>();
    inscricoes.forEach(i => { if (i.tipo_inscricao) set.add(i.tipo_inscricao); });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [inscricoes]);

  useEffect(() => {
    if (editando && eventosDept.length === 0 && podeMover) {
      carregarEventosDepartamento();
    }
  }, [editando, eventosDept.length, podeMover]);

  useEffect(() => {
    if (!editForm?.evento_id) return;
    const ev = eventosDept.find(e => e.id === editForm.evento_id) ?? null;
    if (ev?.usar_tipos_inscricao) {
      carregarTiposEvento(editForm.evento_id);
    }
  }, [editForm?.evento_id, eventosDept]);

  const eventoAtualResumo = useMemo<EventoResumo>(() => ({
    id: evento.id,
    nome: evento.nome,
    departamento: evento.departamento,
    status: evento.status,
    data_inicio: evento.data_inicio,
    data_fim: evento.data_fim,
    valor_inscricao: evento.valor_inscricao,
    usar_tipos_inscricao: evento.usar_tipos_inscricao,
    permite_hospedagem: evento.permite_hospedagem,
    permite_alimentacao: evento.permite_alimentacao,
    permite_brinde: evento.permite_brinde,
    limite_vagas: evento.limite_vagas,
    limite_hospedagem: evento.limite_hospedagem,
    limite_brindes: evento.limite_brindes,
  }), [evento]);

  const eventosVisiveis = useMemo(
    () => (eventosDept.length > 0 ? eventosDept : [eventoAtualResumo]),
    [eventosDept, eventoAtualResumo]
  );

  const eventoDestino = useMemo(
    () => (editForm?.evento_id ? (eventosVisiveis.find(e => e.id === editForm.evento_id) ?? null) : null),
    [editForm?.evento_id, eventosVisiveis]
  );

  const tiposDestino = useMemo(
    () => (editForm?.evento_id ? (tiposPorEvento[editForm.evento_id] ?? []) : []),
    [editForm?.evento_id, tiposPorEvento]
  );

  const tiposCarregados = !!(editForm?.evento_id && tiposPorEvento[editForm.evento_id]);

  const tipoSelecionado = useMemo(() => {
    if (!eventoDestino?.usar_tipos_inscricao) return null;
    return tiposDestino.find(t => t.nome === editForm?.tipo_inscricao) ?? null;
  }, [eventoDestino?.usar_tipos_inscricao, tiposDestino, editForm?.tipo_inscricao]);

  const hospedagemEfetiva = !!(
    eventoDestino && (
      eventoDestino.usar_tipos_inscricao
        ? (tipoSelecionado?.inclui_hospedagem || editForm?.hospedagem)
        : (eventoDestino.permite_hospedagem && editForm?.hospedagem)
    )
  );

  const alimentacaoEfetiva = !!(
    eventoDestino && (
      eventoDestino.usar_tipos_inscricao
        ? tipoSelecionado?.inclui_alimentacao
        : (eventoDestino.permite_alimentacao && editForm?.alimentacao)
    )
  );

  const brindeEfetivo = !!(eventoDestino?.permite_brinde && editForm?.brinde);

  const eventoAlterado = !!(editando && editForm && editando.evento_id !== editForm.evento_id);

  // tipoAlterado só é verdadeiro quando:
  //  1. Os tipos já foram carregados do banco (evita falso-positivo enquanto a lista ainda carrega)
  //  2. O tipo selecionado é diferente do tipo original
  //  3. E o tipo selecionado realmente existe na lista (não é apenas o campo vazio/histórico sem match)
  const tipoAlterado = !!(editando
    && tiposCarregados
    && tipoSelecionado !== null
    && (editando.tipo_inscricao ?? '') !== (tipoSelecionado?.nome ?? ''));

  const hospedagemAlterada = !!(editando && !editando.hospedagem && hospedagemEfetiva);
  const alimentacaoAlterada = !!(editando && !editando.alimentacao && alimentacaoEfetiva);
  const temUpgradeFinanceiro = eventoAlterado || tipoAlterado || hospedagemAlterada || alimentacaoAlterada;

  const valorOriginalHistorico = editando?.valor_final ?? editando?.valor_original ?? editando?.valor_pago ?? 0;

  const valorNovo = temUpgradeFinanceiro
    ? (eventoDestino
      ? (eventoDestino.usar_tipos_inscricao ? (tipoSelecionado ? tipoSelecionado.valor : null) : eventoDestino.valor_inscricao)
      : null)
    : valorOriginalHistorico;

  const valorPagoAtual = editando?.valor_pago ?? 0;

  // Gerar complemento apenas se houver upgrade financeiro real E o novo valor for estritamente maior
  const diferencaValor = temUpgradeFinanceiro && valorNovo !== null && valorNovo > valorOriginalHistorico
    ? valorNovo - valorOriginalHistorico
    : 0;

  const valorNovoFinal = temUpgradeFinanceiro && valorNovo !== null && valorNovo > valorOriginalHistorico
    ? valorNovo
    : valorOriginalHistorico;
  const statusHospLCase = String(dadosOperacionais?.statusHospedagem || '').toLowerCase();
  const temQualquerHospedagemOuLeito = !!(
    dadosOperacionais?.hospedagem ||
    ['alocada', 'confirmada', 'checkin_realizado'].includes(statusHospLCase)
  );
  const podeAcionarHospedagem = !!(
    dadosOperacionais
    && eventoDestino?.permite_hospedagem
    && !temQualquerHospedagemOuLeito
  );
  const hospedagemJaSolicitada = !!dadosOperacionais?.hospedagem;

  const camposModal = useMemo(() => {
    if (!editForm?.supervisao_id) return campos;
    return campos.filter(c => c.supervisao_id === editForm.supervisao_id);
  }, [editForm?.supervisao_id, campos]);

  if (loading) return <LoadingSkeleton />;

  return (
    <div>
      {/* Filtros */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-4">
        <div className="flex flex-col gap-3">
          {/* Primeira Linha: Principais Filtros */}
          <div className="grid grid-cols-1 md:grid-cols-[2fr,1fr,1fr] gap-3">
            <input type="text" placeholder="🔍 Buscar nome, CPF, WhatsApp..." value={busca}
              onChange={e => setBusca(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]" />
            <select value={filtroSup} onChange={e => { setFiltroSup(e.target.value); setFiltroCampo(''); }}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#123b63]">
              <option value="">Todas supervisões</option>
              {supervisoesDisponiveis.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
            <select value={filtroCampo} onChange={e => setFiltroCampo(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#123b63]">
              <option value="">Todos campos</option>
              {camposFiltrados.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </div>

          {/* Segunda Linha: Filtros Secundários e Ações */}
          <div className="flex flex-wrap gap-3 items-center">
            <select value={filtroPag} onChange={e => setFiltroPag(e.target.value)}
              className="flex-1 sm:flex-initial border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#123b63]">
              <option value="">Pagamento</option>
              <option value="pendente" disabled={efetivadosUnicosAtivo}>Pendente{efetivadosUnicosAtivo ? ' (fora do quórum)' : ''}</option>
              <option value="pago">Pago</option>
              <option value="isento">Isento</option>
              <option value="cancelado" disabled={efetivadosUnicosAtivo}>Cancelado{efetivadosUnicosAtivo ? ' (fora do quórum)' : ''}</option>
            </select>
            <select value={filtroCI} onChange={e => setFiltroCI(e.target.value)}
              className="flex-1 sm:flex-initial border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#123b63]">
              <option value="">Check-in</option>
              <option value="true">Realizado</option>
              <option value="false">Pendente</option>
            </select>
            <select value={filtroHosp} onChange={e => setFiltroHosp(e.target.value)}
              className="flex-1 sm:flex-initial border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#123b63]">
              <option value="">Hospedagem</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
            <select value={filtroAlim} onChange={e => setFiltroAlim(e.target.value)}
              className="flex-1 sm:flex-initial border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#123b63]">
              <option value="">Alimentação</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
            <select value={filtroSexo} onChange={e => setFiltroSexo(e.target.value)}
              className="flex-1 sm:flex-initial border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#123b63]">
              <option value="">Sexo</option>
              <option value="M">Masculino</option>
              <option value="F">Feminino</option>
            </select>
            {(tiposDisponiveis.length > 0 || quorumMinisterial) && (
              <select
                value={filtroTipo}
                onChange={e => {
                  const val = e.target.value;
                  setFiltroTipo(val);
                  if (val.trim().toUpperCase() !== 'EQUIPE DE APOIO') {
                    setFiltroEquipe('');
                  }
                }}
                title={isCategoriaMinisterialAtiva
                  ? 'Fonte unificada ministerial oficial (members), incluindo Equipe de Apoio e excluindo pendentes, cancelados e duplicidades'
                  : 'Filtro unificado por Tipo de Inscrição / Categoria Ministerial'}
                className={`flex-1 sm:flex-initial border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63] ${
                  isCategoriaMinisterialAtiva
                    ? 'border-indigo-300 bg-indigo-50/40 text-indigo-950 font-medium focus:ring-indigo-500'
                    : 'border-gray-300 bg-white text-gray-800'
                }`}
              >
                <option value="">Todos os tipos / categorias</option>
                {quorumMinisterial ? (
                  <>
                    <optgroup label="Quórum Ministerial (Efetivados Únicos · incl. Apoio)">
                      <option value="PASTOR PRESIDENTE">PASTOR PRESIDENTE</option>
                      <option value="PASTOR AUXILIAR">PASTOR AUXILIAR</option>
                      <option value="PASTOR JUBILADO">PASTOR JUBILADO</option>
                    </optgroup>
                    <optgroup label="Categorias Operacionais">
                      {tiposDisponiveis
                        .filter(t => {
                          const norm = t.trim().toUpperCase();
                          return norm !== 'PASTOR PRESIDENTE' && norm !== 'PASTOR AUXILIAR' && norm !== 'PASTOR JUBILADO';
                        })
                        .map(t => <option key={t} value={t}>{t}</option>)}
                      <option value="NAO_MINISTERIAL">Não Ministerial</option>
                    </optgroup>
                  </>
                ) : (
                  tiposDisponiveis.map(t => <option key={t} value={t}>{t}</option>)
                )}
              </select>
            )}
            {isEquipeApoioSelecionada && (
              <select
                value={filtroEquipe}
                onChange={e => setFiltroEquipe(e.target.value)}
                title="Filtrar por Tipo de Equipe da Equipe de Apoio"
                className="flex-1 sm:flex-initial border border-teal-300 rounded-lg px-3 py-2 text-sm bg-teal-50/40 text-teal-950 focus:outline-none focus:ring-2 focus:ring-[#123b63]"
              >
                <option value="">Todas as equipes</option>
                {equipesDisponiveis.map(eq => <option key={eq} value={eq}>{eq}</option>)}
              </select>
            )}
            
            <div className="flex gap-3 ml-auto w-full sm:w-auto">
              <button type="button" onClick={limparFiltros}
                className="flex-1 sm:flex-initial px-4 py-2 text-sm rounded-lg border border-gray-300 bg-gray-50 text-gray-700 hover:bg-gray-100 transition">
                Limpar
              </button>
              <button type="button" onClick={exportarCsvLista}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 transition whitespace-nowrap">
                <FileSpreadsheet className="w-4 h-4" />
                Exportar CSV
              </button>
              <button type="button" onClick={imprimirLista}
                className="flex-1 sm:flex-initial px-4 py-2 text-sm rounded-lg bg-[#123b63] text-white font-semibold hover:bg-[#0f2a45] transition whitespace-nowrap">
                🖨️ Imprimir
              </button>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 mt-2">
          {isCategoriaMinisterialAtiva && resumoUnificadoLista ? (
            <>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-950 font-bold">
                <span>🏛️ {resumoUnificadoLista.efetivadosUnicos}</span>
                <span>{categoriaMinisterialAtiva} único(s) efetivado(s)</span>
              </span>
              <span className="text-indigo-800 font-medium">
                {resumoUnificadoLista.diretos} direto(s)
                {resumoUnificadoLista.outraCategoriaDireta > 0 ? ` (incl. ${resumoUnificadoLista.outraCategoriaDireta} de outra categoria)` : ''}
                {' '}+ {resumoUnificadoLista.apoioExclusivo} Equipe de Apoio
                {' '}· {resumoUnificadoLista.credenciados} credenciado(s)
                {' '}· {resumoUnificadoLista.presentesPlenaria} presente(s) em plenária
              </span>
              <span className="text-gray-400">
                (Pendentes, cancelados e duplicidades excluídos nesta visão · Tipo de Inscrição neutralizado)
              </span>
            </>
          ) : (
            <>
              <span className="font-semibold text-gray-700">
                {efetivadosUnicosAtivo
                  ? `${filtrados.length} único(s) efetivado(s)`
                  : `${filtrados.length} registro(s) listado(s)`}
              </span>
              {resumoUnificadoLista && !efetivadosUnicosAtivo && (
                <>
                  <span className="text-indigo-700 font-semibold">
                    · {resumoUnificadoLista.efetivadosUnicos} único(s) efetivado(s)
                    {resumoUnificadoLista.apoioExclusivo > 0 ? ` (${resumoUnificadoLista.apoioExclusivo} via Equipe de Apoio)` : ''}
                  </span>
                  {resumoUnificadoLista.duplicidades > 0 && (
                    <span className="text-amber-700">· {resumoUnificadoLista.duplicidades} duplicidade(s) lógica(s)</span>
                  )}
                  {resumoUnificadoLista.pendentesOuCancel > 0 && (
                    <span className="text-gray-400">· {resumoUnificadoLista.pendentesOuCancel} pendente(s)/cancelado(s) fora do quórum</span>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {filtrados.length === 0 ? (
        <EmptyState icon="👥" title="Nenhuma inscrição encontrada" desc="Nenhum inscrito corresponde aos filtros selecionados." />
      ) : (
        <>
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <thead>
                <tr className="border-b border-[#D4DCEA] bg-[#E3ECF7]">
                  {['Nome', 'Supervisão', 'Campo', 'Valor', 'Pagamento', 'Etiq.', 'Ações'].map(h => {
                    const isSortable = h === 'Nome' || h === 'Campo' || h === 'Pagamento';
                    const keyMap: Record<string, 'nome' | 'campo' | 'pagamento'> = {
                      'Nome': 'nome',
                      'Campo': 'campo',
                      'Pagamento': 'pagamento'
                    };
                    const fieldKey = keyMap[h];
                    return (
                      <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-600 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{h}</span>
                          {isSortable && (
                            <input
                              type="checkbox"
                              checked={ordenacao === fieldKey}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setOrdenacao(fieldKey);
                                } else {
                                  setOrdenacao(null);
                                }
                              }}
                              className="w-3 h-3 text-[#123b63] border-gray-300 rounded focus:ring-[#123b63] focus:ring-offset-0 cursor-pointer"
                              title="Classificar em ordem alfabética"
                            />
                          )}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {paginados.map(ins => {
                  const pagCfg = STATUS_PAG_CFG[ins.status_pagamento] ?? STATUS_PAG_CFG.pendente;
                  const isSalvando = salvando === ins.id;
                  const isPendente = ins.status_pagamento === 'pendente';
                  const linhaMsg = emailMsg[ins.id] || certMsg[ins.id];
                  const certLabel = certMsg[ins.id]?.startsWith('✅')
                    ? certMsg[ins.id]
                    : (ins.certificado_enviado ? '🎓 ✓' : '🎓');
                  return (
                    <tr key={ins.id} className="border-b border-gray-50 hover:bg-gray-50 transition">
                      <td className="px-4 py-3 font-medium text-gray-800 whitespace-nowrap">
                        {(() => {
                          const enr = quorumMinisterial?.por_inscricao?.[ins.id];
                          const tipoNorm = (ins.tipo_inscricao || '').trim().toUpperCase();
                          const cargoOficial = enr?.categoria_ministerial_oficial ?? null;
                          const mostrarCargoOficial = !!(cargoOficial && tipoNorm !== cargoOficial);
                          return (
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-center gap-1.5">
                                <span>{ins.nome_inscrito}</span>
                                {enr?.divergencia_cadastral && (
                                  <span
                                    title={enr.divergencia_cadastral}
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 cursor-help"
                                  >
                                    ⚠️
                                  </span>
                                )}
                              </div>
                              {(mostrarCargoOficial || enr?.duplicidade_logica) && (
                                <div className="flex flex-wrap items-center gap-1">
                                  {mostrarCargoOficial && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      Quórum: {cargoOficial} (Ficha: {ins.tipo_inscricao || '—'})
                                    </span>
                                  )}
                                  {enr?.vinculo_operacional === 'equipe_apoio' && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                                      Equipe de Apoio
                                    </span>
                                  )}
                                  {enr?.vinculo_operacional === 'direto_e_equipe_apoio' && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                                      Direto + Apoio
                                    </span>
                                  )}
                                  {enr?.duplicidade_logica && (
                                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 border border-gray-300">
                                      Duplicidade lógica (Quórum)
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{nomeSup(ins.supervisao_id)}</td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{nomeCampo(ins.campo_id)}</td>
                      <td className="px-4 py-3 text-gray-800 font-medium whitespace-nowrap">
                        {ins.lote_id ? (() => {
                          const outras = inscricoes.filter(o => o.lote_id === ins.lote_id);
                          const isResp = identificarResponsavelFinanceiro(ins, ins.lote || null, outras);
                          const valInd = ins.valor_final !== null && ins.valor_final !== undefined
                            ? ins.valor_final
                            : (ins.valor_pago !== null && ins.valor_pago !== undefined ? ins.valor_pago : 0);
                          const fmtInd = valInd.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ' individual';
                          
                          if (isResp) {
                            const vTotal = ins.lote ? ins.lote.valor_total : 0;
                            const fmtTotal = vTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                            return (
                              <div className="flex flex-col text-xs">
                                <span className="font-semibold text-gray-700">{fmtInd}</span>
                                <span className="text-[10px] text-emerald-600 font-black">💳 Pagador do lote: {fmtTotal}</span>
                              </div>
                            );
                          } else {
                            return (
                              <div className="flex flex-col text-xs text-gray-500">
                                <span>{fmtInd}</span>
                                <span className="text-[10px] text-gray-400">Pago no lote</span>
                              </div>
                            );
                          }
                        })() : (() => {
                          const valInd = ins.valor_final !== null && ins.valor_final !== undefined
                            ? ins.valor_final
                            : (ins.valor_pago !== null && ins.valor_pago !== undefined ? ins.valor_pago : 0);
                          return valInd.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                        })()}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {ins.lote_id ? (
                          <button
                            type="button"
                            onClick={() => setLoteModalId(ins.lote_id)}
                            title="Clique para ver os detalhes do lote"
                            className="text-xs font-semibold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 border border-purple-200 hover:bg-purple-200 hover:border-purple-300 transition cursor-pointer inline-flex items-center gap-1 group"
                          >
                            <span>{pagCfg.label} (Lote)</span>
                            <span className="text-[10px] opacity-60 group-hover:opacity-100">↗</span>
                          </button>
                        ) : (
                          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${pagCfg.cls}`}>{pagCfg.label}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-center">
                        {ins.etiqueta_impressa ? '🏷️' : <span className="text-gray-300">—</span>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex gap-1 flex-wrap">
                          <button
                            title={podeEditar ? 'Editar dados da inscrição' : 'Sem permissão para editar'}
                            onClick={() => podeEditar && abrirEdicao(ins)}
                            disabled={isSalvando || !podeEditar || isPendente}
                            className="text-xs px-2 py-1 bg-amber-100 text-amber-700 rounded font-semibold hover:bg-amber-200 transition disabled:opacity-50">
                            ✏️
                          </button>
                          {podeComunicacao && (
                            <button
                              title={isPendente ? 'Pagamento pendente' : 'Reenviar e-mail de confirmação'}
                              onClick={() => enviarEmailConfirmacao(ins)}
                              disabled={isSalvando || enviandoEmail[ins.id] || isPendente}
                              className="text-xs px-2 py-1 bg-sky-100 text-sky-700 rounded font-semibold hover:bg-sky-200 transition disabled:opacity-50">
                              {enviandoEmail[ins.id] ? '⏳' : '✉️'}
                            </button>
                          )}
                          <button
                            title={isPendente ? 'Pagamento pendente' : 'Imprimir etiqueta térmica individual (100×30mm)'}
                            onClick={() => window.open(`/eventos/${ins.evento_id}/etiquetas/print?mode=thermal&ids=${ins.id}`, '_blank', 'width=520,height=420')}
                            disabled={isSalvando || isPendente}
                            className="text-xs px-2 py-1 bg-purple-100 text-purple-700 rounded font-semibold hover:bg-purple-200 transition disabled:opacity-50">
                            🏷️
                          </button>
                          <button
                            title={isPendente ? 'Pagamento pendente' : 'Marcar/desmarcar etiqueta como impressa'}
                            onClick={() => marcarEtiqueta(ins)}
                            disabled={isSalvando || isPendente}
                            className="text-xs px-2 py-1 bg-gray-100 text-gray-700 rounded font-semibold hover:bg-gray-200 transition disabled:opacity-50">
                            ✅
                          </button>
                          {podeCertificados && evento.gerar_certificado && (
                            <button
                              title={isPendente ? 'Pagamento pendente' : (certMsg[ins.id] || 'Enviar certificado por e-mail')}
                              onClick={() => handleEnviarCertificado(ins)}
                              disabled={isSalvando || enviandoCert[ins.id] || isPendente}
                              className={`text-xs px-2 py-1 rounded font-semibold transition disabled:opacity-50 ${ins.certificado_enviado ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200' : 'bg-blue-100 text-blue-700 hover:bg-blue-200'}`}>
                              {enviandoCert[ins.id] ? '⏳' : certLabel}
                            </button>
                          )}
                          {(() => {
                            const enrIns = quorumMinisterial?.por_inscricao?.[ins.id];
                            const temPresenca = Boolean(enrIns ? enrIns.credenciado_consolidado : ins.checkin_realizado);
                            const podeDeclaracao = !isPendente && temPresenca;
                            return (
                              <button
                                title={
                                  isPendente
                                    ? 'Declaração disponível apenas para inscrições efetivadas'
                                    : !temPresenca
                                      ? 'Declaração disponível apenas para participantes com presença registrada'
                                      : 'Emitir Declaração de Participação (PDF)'
                                }
                                onClick={async () => {
                                  try {
                                    const res = await fetch(`/api/eventos/${evento.id}/inscricoes/${ins.id}/declaracao-dados`);
                                    const d = res.ok ? await res.json() : null;
                                    const doc = gerarDeclaracaoParticipacaoPDF({
                                      nomeInscrito: ins.nome_inscrito,
                                      cpf: ins.cpf,
                                      eventoNome: d?.evento?.nome || evento.nome,
                                      eventoStatus: d?.evento?.status || evento.status,
                                      dataInicio: d?.evento?.data_inicio || evento.data_inicio,
                                      dataFim: d?.evento?.data_fim || evento.data_fim,
                                      localEvento: d?.evento?.local || evento.local,
                                      datasAvaliacao: d?.datas_avaliacao,
                                      plenarias: d?.plenarias,
                                      refeicoes: d?.refeicoes,
                                      hospedagens: d?.hospedagens,
                                      temAlimentacao: d?.inscricao?.alimentacao ?? ins.alimentacao,
                                      refeicoesPrevistas: d?.inscricao?.quantidade_refeicoes_total ?? d?.inscricao?.refeicoes_total ?? null,
                                    });
                                    const blob = doc.output('blob');
                                    const url = URL.createObjectURL(blob);
                                    window.open(url, '_blank');
                                  } catch {
                                    // fallback silencioso
                                  }
                                }}
                                disabled={isSalvando || !podeDeclaracao}
                                className="text-xs px-2 py-1 bg-indigo-100 text-indigo-700 rounded font-semibold hover:bg-indigo-200 transition disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                📄
                              </button>
                            );
                          })()}
                          {podeRemover && (
                            <button title="Excluir inscrição" onClick={() => solicitarExclusao(ins)} disabled={isSalvando}
                              className="text-xs px-2 py-1 bg-red-100 text-red-600 rounded font-semibold hover:bg-red-200 transition disabled:opacity-50">
                              🗑️
                            </button>
                          )}
                        </div>
                        {linhaMsg && (
                          <div className={`mt-1 text-[11px] font-semibold ${linhaMsg.startsWith('✅') ? 'text-emerald-700' : linhaMsg.startsWith('⚠️') ? 'text-amber-600' : 'text-red-600'}`}>
                            {linhaMsg}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Paginação */}
          {totalPags > 1 && (
            <div className="flex items-center justify-between mt-4">
              <p className="text-sm text-gray-500">Página {pagina} de {totalPags}</p>
              <div className="flex gap-2">
                <button onClick={() => setPagina(p => Math.max(1, p - 1))} disabled={pagina === 1}
                  className="px-3 py-1.5 text-sm rounded-lg bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40">
                  ← Anterior
                </button>
                <button onClick={() => setPagina(p => Math.min(totalPags, p + 1))} disabled={pagina === totalPags}
                  className="px-3 py-1.5 text-sm rounded-lg bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40">
                  Próxima →
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {confirmExcluir && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setConfirmExcluir(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-3">
              <div>
                <h3 className="text-base font-bold text-[#123b63]">Excluir inscrição</h3>
                <p className="text-xs text-gray-500 mt-1">Essa ação remove o inscrito definitivamente deste evento.</p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmExcluir(null)}
                className="text-gray-400 hover:text-gray-700 text-xl font-bold leading-none"
                aria-label="Fechar"
              >
                ×
              </button>
            </div>

            <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-3 mb-5">
              <p className="text-sm font-semibold text-red-700">{confirmExcluir.nome_inscrito}</p>
              <p className="text-xs text-red-600 mt-1">CPF: {confirmExcluir.cpf || 'Não informado'}</p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmExcluir(null)}
                className="flex-1 px-4 py-2 text-sm rounded-lg border border-gray-300 bg-gray-50 text-gray-700 hover:bg-gray-100 transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => excluir(confirmExcluir.id)}
                disabled={salvando === confirmExcluir.id}
                className="flex-1 px-4 py-2 text-sm rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 transition disabled:opacity-50"
              >
                {salvando === confirmExcluir.id ? 'Excluindo...' : 'Confirmar exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editando && editForm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 overflow-y-auto" onClick={() => { setEditando(null); setEditForm(null); setDadosOperacionais(null); }}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full flex flex-col max-h-[95dvh] sm:max-h-[90vh] my-auto" onClick={e => e.stopPropagation()}>
            {/* Cabeçalho fixo */}
            <div className="flex items-start justify-between px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b border-gray-100 shrink-0">
              <div>
                <h3 className="font-bold text-[#123b63] text-base">✏️ Editar Inscrição</h3>
                <p className="text-xs text-gray-500 mt-0.5">{editando.nome_inscrito}</p>
              </div>
              <button onClick={() => { setEditando(null); setEditForm(null); setDadosOperacionais(null); }} className="text-gray-400 hover:text-gray-700 text-xl font-bold leading-none ml-4">×</button>
            </div>
            {/* Conteúdo com scroll */}
            <div className="overflow-y-auto flex-1 px-4 sm:px-6 py-4">

            {erroEdit && (
              <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-2 rounded-lg text-sm">{erroEdit}</div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Data da inscricao</label>
                <input
                  value={fmtDT(editando.created_at)}
                  readOnly
                  className={inputCls + ' bg-gray-50 text-gray-600'}
                />
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>Evento</label>
                <select
                  value={editForm.evento_id}
                  onChange={e => setEditForm(f => f ? { ...f, evento_id: e.target.value, tipo_inscricao: '' } : f)}
                  className={inputCls}
                  disabled={carregandoEventos || !podeMover}
                >
                  {eventosVisiveis.map(ev => (
                    <option key={ev.id} value={ev.id} disabled={ev.status === 'cancelado'}>
                      {ev.nome} {ev.status === 'cancelado' ? '(Cancelado)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className={labelCls}>Nome completo</label>
                <input
                  value={editForm.nome_inscrito}
                  onChange={e => setEditForm(f => f ? { ...f, nome_inscrito: e.target.value } : f)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>CPF</label>
                <input
                  value={editForm.cpf}
                  onChange={e => setEditForm(f => f ? { ...f, cpf: e.target.value } : f)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>E-mail</label>
                <input
                  type="email"
                  value={editForm.email}
                  onChange={e => setEditForm(f => f ? { ...f, email: e.target.value } : f)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>WhatsApp</label>
                <input
                  value={editForm.whatsapp}
                  onChange={e => setEditForm(f => f ? { ...f, whatsapp: e.target.value } : f)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Sexo</label>
                <select
                  value={editForm.sexo}
                  onChange={e => setEditForm(f => f ? { ...f, sexo: e.target.value } : f)}
                  className={inputCls}
                >
                  <option value="">-</option>
                  <option value="M">Masculino</option>
                  <option value="F">Feminino</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Data de nascimento</label>
                <input
                  type="date"
                  value={editForm.data_nascimento}
                  onChange={e => setEditForm(f => f ? { ...f, data_nascimento: e.target.value } : f)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>Supervisão</label>
                <select
                  value={editForm.supervisao_id}
                  onChange={e => setEditForm(f => f ? { ...f, supervisao_id: e.target.value, campo_id: '' } : f)}
                  className={inputCls}
                >
                  <option value="">Selecione...</option>
                  {supervisoes.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Campo</label>
                <select
                  value={editForm.campo_id}
                  onChange={e => setEditForm(f => f ? { ...f, campo_id: e.target.value } : f)}
                  className={inputCls}
                >
                  <option value="">Selecione...</option>
                  {camposModal.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </div>

              {eventoDestino?.usar_tipos_inscricao && (
                <div className="md:col-span-2">
                  <label className={labelCls}>Tipo de inscrição</label>
                  {!tiposCarregados ? (
                    <div className={inputCls + ' text-gray-400 flex items-center gap-2'}>
                      <span className="animate-spin text-xs">⏳</span> Carregando tipos...
                    </div>
                  ) : (
                    <select
                      value={editForm.tipo_inscricao}
                      onChange={e => setEditForm(f => f ? { ...f, tipo_inscricao: e.target.value } : f)}
                      className={inputCls}
                    >
                      <option value="">Selecione...</option>
                      {/* Se o tipo original não está na lista (inativo/removido), mostra como opção bloqueada */}
                      {editando?.tipo_inscricao && !tiposDestino.find(t => t.nome === editando.tipo_inscricao) && (
                        <option value={editando.tipo_inscricao} disabled>
                          {editando.tipo_inscricao} — lote original (valor pago: {fmtMoeda(valorOriginalHistorico)})
                        </option>
                      )}
                      {tiposDestino.filter(t => t.ativo).map(t => (
                        <option key={t.id} value={t.nome}>
                          {t.nome} — {t.valor === 0 ? 'Gratuito' : fmtMoeda(t.valor)}{!t.ativo ? ' (encerrado)' : ''}
                        </option>
                      ))}
                    </select>
                  )}
                  {editando?.tipo_inscricao && editForm.tipo_inscricao === editando.tipo_inscricao && (
                    <p className="text-xs text-gray-400 mt-1">✔ Tipo original mantido — sem cobrança complementar.</p>
                  )}
                </div>
              )}

              {!eventoDestino?.usar_tipos_inscricao && (
                <div className="md:col-span-2">
                  <label className={labelCls}>Serviços</label>
                  <div className="flex flex-wrap gap-4 mt-1">
                    {eventoDestino?.permite_hospedagem && (
                      <CheckItem name="hospedagem" label="Hospedagem" checked={editForm.hospedagem} onChange={e => setEditForm(f => f ? { ...f, hospedagem: e.target.checked } : f)} />
                    )}
                    {eventoDestino?.permite_alimentacao && (
                      <CheckItem name="alimentacao" label="Alimentação" checked={editForm.alimentacao} onChange={e => setEditForm(f => f ? { ...f, alimentacao: e.target.checked } : f)} />
                    )}
                  </div>
                </div>
              )}

              {eventoDestino?.permite_brinde && (
                <div className="md:col-span-2">
                  <label className={labelCls}>Brinde</label>
                  <div className="mt-1">
                    <CheckItem name="brinde" label="Brinde" checked={editForm.brinde} onChange={e => setEditForm(f => f ? { ...f, brinde: e.target.checked } : f)} />
                  </div>
                </div>
              )}

              <div className="md:col-span-2">
                <label className={labelCls}>Observações</label>
                <textarea
                  rows={3}
                  value={editForm.observacoes}
                  onChange={e => setEditForm(f => f ? { ...f, observacoes: e.target.value } : f)}
                  className={inputCls + ' resize-y'}
                />
              </div>
            </div>

            {/* Dados operacionais */}
            <div className="mt-6 border-t border-gray-100 pt-6">
              <h4 className="font-bold text-[#123b63] text-sm mb-4">💼 Dados operacionais</h4>
              {carregandoDadosOperacionais ? (
                <div className="text-sm text-gray-500 flex items-center gap-2">
                  <span className="animate-spin">⏳</span> Carregando informações operacionais...
                </div>
              ) : dadosOperacionais ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-gray-50 p-4 rounded-xl border border-gray-100">
                  {/* Inscrição */}
                  <div>
                    <h5 className="font-semibold text-gray-700 text-xs uppercase tracking-wider mb-3 flex items-center gap-1">
                      Inscrição
                    </h5>
                    <div className="space-y-2.5">
                      <div>
                        <span className="text-xs text-gray-500 block">Tipo de inscrição</span>
                        <span className="text-sm font-medium text-gray-800">{dadosOperacionais.tipoInscricao || 'Não informado'}</span>
                      </div>
                      <div>
                        <span className="text-xs text-gray-500 block">Valor</span>
                        <span className="text-sm font-medium text-gray-800">{dadosOperacionais.valorInscricao !== null ? fmtMoeda(dadosOperacionais.valorInscricao) : '-'}</span>
                      </div>
                      <div>
                        <span className="text-xs text-gray-500 block">Pagamento</span>
                        <span className="text-sm font-medium text-gray-800">{STATUS_PAG_CFG[dadosOperacionais.statusPagamento]?.label ?? dadosOperacionais.statusPagamento}</span>
                      </div>
                    </div>
                  </div>
                  {/* Hospedagem */}
                  <div>
                    <h5 className="font-semibold text-gray-700 text-xs uppercase tracking-wider mb-3 flex items-center gap-1">
                      🏨 Hospedagem
                    </h5>
                    <div className="space-y-2.5">
                      <div>
                        <span className="text-xs text-gray-500 block">Hospedagem solicitada</span>
                        <span className="text-sm font-medium text-gray-800">{dadosOperacionais.hospedagem ? 'Sim' : 'Não'}</span>
                      </div>
                      {podeAcionarHospedagem && (
                        <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                          <label className="flex items-start gap-2 text-xs font-medium text-gray-700">
                            <input
                              type="checkbox"
                              checked={hospAtribuirForm.necessidade_especial}
                              onChange={e => setHospAtribuirForm(f => ({ ...f, necessidade_especial: e.target.checked }))}
                              className="mt-0.5"
                            />
                            Necessidade especial de acessibilidade
                          </label>
                          {hospAtribuirForm.necessidade_especial && (
                            <textarea
                              value={hospAtribuirForm.descricao_necessidade}
                              onChange={e => setHospAtribuirForm(f => ({ ...f, descricao_necessidade: e.target.value }))}
                              rows={2}
                              placeholder="Descreva a necessidade especial"
                              className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#123b63]"
                            />
                          )}
                          <label className="flex items-start gap-2 text-xs font-medium text-gray-700">
                            <input
                              type="checkbox"
                              checked={hospAtribuirForm.possui_comorbidade}
                              onChange={e => setHospAtribuirForm(f => ({ ...f, possui_comorbidade: e.target.checked }))}
                              className="mt-0.5"
                            />
                            Comorbidade relevante
                          </label>
                          {hospAtribuirForm.possui_comorbidade && (
                            <textarea
                              value={hospAtribuirForm.descricao_comorbidade}
                              onChange={e => setHospAtribuirForm(f => ({ ...f, descricao_comorbidade: e.target.value }))}
                              rows={2}
                              placeholder="Descreva a comorbidade"
                              className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#123b63]"
                            />
                          )}
                          <p className="text-[11px] leading-relaxed text-gray-500">
                            Idade a partir de 60 anos, necessidade especial e comorbidade entram na prioridade e na escolha de leito inferior.
                          </p>
                          <button
                            type="button"
                            onClick={atribuirHospedagemInscrito}
                            disabled={atribuindoHospedagem || salvandoEdit}
                            className="inline-flex items-center justify-center rounded-lg bg-[#0D2B4E] px-3 py-2 text-xs font-semibold text-white hover:bg-[#123b63] disabled:opacity-60"
                          >
                            {atribuindoHospedagem
                              ? (hospedagemJaSolicitada ? 'Alocando...' : 'Atribuindo e alocando...')
                              : (hospedagemJaSolicitada ? 'Alocar agora' : 'Atribuir hospedagem')}
                          </button>
                        </div>
                      )}
                      {dadosOperacionais.hospedagem && (
                        <>
                          <div>
                            <span className="text-xs text-gray-500 block">Status da hospedagem</span>
                            <span className="text-sm font-medium text-gray-800">{fmtStatusHospedagem(dadosOperacionais.statusHospedagem)}</span>
                            {dadosOperacionais.statusHospedagem?.toLowerCase() === 'elegivel' && (
                              <span className="mt-1 block text-xs text-gray-500">Disponivel para alocacao na aba Hospedagem.</span>
                            )}
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Grupo de hospedagem</span>
                            <span className="text-sm font-medium text-gray-800">{dadosOperacionais.grupoHospedagem || '—'}</span>
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Setor/Alojamento</span>
                            <span className="text-sm font-medium text-gray-800">{dadosOperacionais.alojamentoNome || 'Não alocado'}</span>
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Tipo de leito</span>
                            <span className="text-sm font-medium text-gray-800">
                              {dadosOperacionais.tipoLeito 
                                ? dadosOperacionais.tipoLeito
                                : 'Não alocado'}
                            </span>
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Posição do leito</span>
                            <span className="text-sm font-medium text-gray-800">{dadosOperacionais.posicaoLeito || 'Não informada'}</span>
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Número do leito</span>
                            <span className="text-sm font-medium text-gray-800">{dadosOperacionais.numeroLeito || 'Não alocado'}</span>
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Check-in</span>
                            <span className="text-sm font-medium text-gray-800">{dadosOperacionais.checkinAt ? fmtDT(dadosOperacionais.checkinAt) : '—'}</span>
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Check-out</span>
                            <span className="text-sm font-medium text-gray-800">{dadosOperacionais.checkoutAt ? fmtDT(dadosOperacionais.checkoutAt) : '—'}</span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Alimentação */}
                  <div>
                    <h5 className="font-semibold text-gray-700 text-xs uppercase tracking-wider mb-3 flex items-center gap-1">
                      🍽️ Alimentação
                    </h5>
                    <div className="space-y-2.5">
                      <div>
                        <span className="text-xs text-gray-500 block">Alimentação inclusa</span>
                        <span className="text-sm font-medium text-gray-800">{dadosOperacionais.alimentacao ? 'Sim' : 'Não'}</span>
                      </div>
                      {dadosOperacionais.alimentacao && (
                        <>
                          <div>
                            <span className="text-xs text-gray-500 block">Total de refeições</span>
                            <span className="text-sm font-medium text-gray-800">{dadosOperacionais.refeicoesTotal !== null ? dadosOperacionais.refeicoesTotal : '—'}</span>
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Refeições utilizadas</span>
                            <span className="text-sm font-medium text-gray-800">{dadosOperacionais.refeicoesUsadas !== null ? dadosOperacionais.refeicoesUsadas : '—'}</span>
                          </div>
                          <div>
                            <span className="text-xs text-gray-500 block">Saldo de refeições</span>
                            <span className={`text-sm font-bold ${dadosOperacionais.refeicoesSaldo && dadosOperacionais.refeicoesSaldo > 0 ? 'text-emerald-700' : 'text-gray-800'}`}>
                              {dadosOperacionais.refeicoesSaldo !== null ? dadosOperacionais.refeicoesSaldo : '—'}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-sm text-red-500">Erro ao carregar informações operacionais.</div>
              )}
            </div>

            {valorNovo !== null && (
              <div className="mt-4 text-xs text-gray-600">
                <div>Valor atual pago: {fmtMoeda(valorPagoAtual)}</div>
                <div>Valor novo: {fmtMoeda(valorNovo)}</div>
                {diferencaValor !== null && diferencaValor > 0 && (
                  <div className="text-amber-600 font-semibold bg-amber-50 p-3 rounded-lg border border-amber-200 mt-2">
                    <p className="font-bold">Diferença a pagar: {fmtMoeda(diferencaValor)}</p>
                    <p className="mt-1 text-[11px] text-amber-700">Ao salvar, o sistema irá gerar uma cobrança complementar e enviar por e-mail.</p>
                  </div>
                )}
                {diferencaValor !== null && diferencaValor === 0 && (
                  <div className="text-emerald-700 font-semibold">Sem diferença de valor.</div>
                )}
                {diferencaValor !== null && diferencaValor < 0 && (
                  <div className="text-red-600 font-semibold">Há diferença a menor. Reembolso deve ser tratado manualmente.</div>
                )}
              </div>
            )}
            </div>{/* fim scroll */}

            {/* Modal de Sucesso da Ordem Gerada */}
            {ordemGerada && (
              <div className="absolute inset-0 bg-white/95 z-50 flex flex-col justify-center items-center p-6 text-center">
                <span className="text-5xl mb-4">📨</span>
                <h4 className="text-xl font-bold text-[#123b63] mb-2">Cobrança Complementar Gerada!</h4>
                <p className="text-sm text-gray-600 max-w-md mb-6">
                  Foi gerada uma cobrança complementar de <strong>{fmtMoeda(ordemGerada.valor)}</strong> para o inscrito <strong>{editando.nome_inscrito}</strong>.
                  O inscrito receberá um e-mail com os detalhes e o link para pagamento.
                </p>

                <div className="space-y-3 w-full max-w-sm">
                  {ordemGerada.invoice_url && (
                    <a
                      href={ordemGerada.invoice_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block w-full py-2.5 px-4 bg-emerald-600 text-white rounded-lg font-semibold hover:bg-emerald-700 transition"
                    >
                      🔗 Abrir Fatura
                    </a>
                  )}
                  {ordemGerada.pix_copia_cola && (
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(ordemGerada.pix_copia_cola);
                        alert('Código Pix copiado com sucesso!');
                      }}
                      className="block w-full py-2.5 px-4 bg-gray-100 text-gray-700 rounded-lg font-semibold hover:bg-gray-200 transition text-xs border border-gray-300"
                    >
                      📋 Copiar Código PIX
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setOrdemGerada(null);
                      setEditando(null);
                      setEditForm(null);
                    }}
                    className="block w-full py-2.5 px-4 bg-gray-800 text-white rounded-lg font-semibold hover:bg-gray-900 transition"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            )}

            {/* Rodapé fixo */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-t border-gray-100 shrink-0">
              <div>
                {podeEditar && editando && perfil.nivelSistema === 'super' && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!confirm('Deseja realmente ZERAR todos os valores desta inscrição? Esta ação definirá o valor pago, valor final e valor original como R$ 0,00.')) return;
                      setSalvandoEdit(true);
                      try {
                        const { error } = await supabase
                          .from('evento_inscricoes')
                          .update({
                            valor_pago: 0,
                            valor_final: 0,
                            valor_original: 0,
                            status_pagamento: 'isento',
                            observacoes: editForm.observacoes ? `${editForm.observacoes}\n[${new Date().toLocaleString('pt-BR')}] Valores zerados e inscrição marcada como isenta pelo administrador.` : `[${new Date().toLocaleString('pt-BR')}] Valores zerados e inscrição marcada como isenta pelo administrador.`
                          })
                          .eq('id', editando.id);
                        if (error) {
                          setErroEdit('Erro ao zerar valores: ' + error.message);
                          return;
                        }
                        // Refresh e fechar
                        setEditando(null);
                        setEditForm(null);
                        setDadosOperacionais(null);
                        onRefresh();
                      } catch (err: any) {
                        setErroEdit(err?.message || 'Erro ao processar.');
                      } finally {
                        setSalvandoEdit(false);
                      }
                    }}
                    disabled={salvandoEdit || !!ordemGerada}
                    className="px-3 py-2 text-xs text-red-700 bg-red-50 hover:bg-red-100 rounded-lg border border-red-200 transition font-semibold disabled:opacity-50"
                  >
                    🪙 Zerar valores (Isentar)
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => { setEditando(null); setEditForm(null); setDadosOperacionais(null); }}
                  className="px-4 py-2 text-sm rounded-lg border border-gray-300 bg-gray-50 text-gray-700 hover:bg-gray-100 transition"
                >
                  Cancelar
                </button>
                <button
                  onClick={salvarEdicao}
                  disabled={salvandoEdit || !!ordemGerada}
                  className="px-4 py-2 text-sm rounded-lg bg-[#123b63] text-white font-semibold hover:bg-[#0f2a45] transition disabled:opacity-50"
                >
                  {salvandoEdit ? 'Salvando...' : 'Salvar alterações'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Consultivo de Detalhes do Lote */}
      <ModalDetalhesLote
        eventoId={evento.id}
        loteId={loteModalId}
        isOpen={Boolean(loteModalId)}
        onClose={() => setLoteModalId(null)}
      />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA INSCRIÇÃO MANUAL
// ═══════════════════════════════════════════════════════════════
interface FormInscricao {
  nome_inscrito: string; cpf: string; email: string;
  telefone: string; whatsapp: string; sexo: string;
  supervisao_id: string; campo_id: string;
  hospedagem: boolean; alimentacao: boolean; brinde: boolean;
  valor_pago: string; status_pagamento: string; forma_pagamento: string;
  observacoes: string;
}

const FORM_INSCRICAO_VAZIO: FormInscricao = {
  nome_inscrito: '', cpf: '', email: '', telefone: '', whatsapp: '', sexo: '',
  supervisao_id: '', campo_id: '',
  hospedagem: false, alimentacao: false, brinde: false,
  valor_pago: '0', status_pagamento: 'pendente', forma_pagamento: '', observacoes: '',
};

function TabInscricaoManual({ eventoId, evento, supervisoes, campos, supabase, onSalvo }: {
  eventoId: string; evento: Evento;
  supervisoes: Supervisao[]; campos: Campo[];
  supabase: ReturnType<typeof createClient>;
  onSalvo: () => void;
}) {
  const [cpfBusca,    setCpfBusca]    = useState('');
  const [buscando,    setBuscando]    = useState(false);
  const [ministroEnc, setMinistroEnc] = useState<Ministro | null>(null);
  const [naoEncontrado, setNaoEncontrado] = useState(false);
  const [form, setForm] = useState<FormInscricao>({ ...FORM_INSCRICAO_VAZIO, valor_pago: String(evento.valor_inscricao) });
  const [salvando,    setSalvando]    = useState(false);
  const [sucesso,     setSucesso]     = useState<string | null>(null);
  const [erroForm,    setErroForm]    = useState<string | null>(null);

  const camposFiltrados = form.supervisao_id
    ? campos.filter(c => c.supervisao_id === form.supervisao_id)
    : campos;

  async function buscarCPF() {
    if (!cpfBusca.trim()) return;
    setBuscando(true);
    setNaoEncontrado(false);
    setMinistroEnc(null);
    const cpfLimpo = cpfBusca.replace(/\D/g, '');
    const searchParam = cpfLimpo || cpfBusca;
    const res = await authenticatedFetch(`/api/v1/members/lookup?search=${encodeURIComponent(searchParam)}&limit=1`);
    const json = res.ok ? await res.json().catch(() => null as any) : null;
    const data = (json?.data ?? []) as Ministro[];
    setBuscando(false);
    if (data && data.length > 0) {
      const m = data[0] as Ministro & { name?: string | null; phone?: string | null };
      const nome = (m.nome ?? m.name ?? '') as string;
      const celular = (m.celular ?? m.phone ?? '') as string;
      setMinistroEnc(m);
      const sup = supervisoes.find(s => s.id === m.supervisao_id || s.nome === m.supervisao);
      const campo = campos.find(c => c.id === m.campo_id || c.nome === m.campo);
      setForm(f => ({
        ...f,
        nome_inscrito: nome || f.nome_inscrito,
        cpf: m.cpf || cpfBusca,
        whatsapp: m.whatsapp || celular || f.whatsapp,
        email: m.email || f.email,
        supervisao_id: sup?.id || f.supervisao_id,
        campo_id: campo?.id || f.campo_id,
      }));
    } else {
      setNaoEncontrado(true);
      setForm(f => ({ ...f, cpf: cpfBusca }));
    }
  }

  function handleText(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
    const { name, value } = e.target;
    setForm(f => ({ ...f, [name]: value }));
  }
  function handleCheck(e: React.ChangeEvent<HTMLInputElement>) {
    setForm(f => ({ ...f, [e.target.name]: e.target.checked }));
  }

  async function salvar(e: React.FormEvent, addNova = false) {
    e.preventDefault();
    setErroForm(null);
    if (!form.nome_inscrito.trim()) return setErroForm('Nome é obrigatório.');
    setSalvando(true);
    try {
      const payload = normalizePayloadUppercase({
        evento_id:       eventoId,
        nome_inscrito:   form.nome_inscrito.trim(),
        cpf:             form.cpf.replace(/\D/g, '') || null,
        email:           form.email.trim()   || null,
        telefone:        form.telefone.trim()|| null,
        whatsapp:        form.whatsapp.trim()|| null,
        sexo:            form.sexo           || null,
        supervisao_id:   form.supervisao_id  || null,
        campo_id:        form.campo_id       || null,
        hospedagem:      form.hospedagem,
        alimentacao:     form.alimentacao,
        brinde:          form.brinde,
        valor_pago:      parseFloat(form.valor_pago) || 0,
        valor_final:     parseFloat(form.valor_pago) || 0,
        valor_original:  parseFloat(form.valor_pago) || 0,
        status_pagamento:form.status_pagamento,
        forma_pagamento: form.forma_pagamento|| null,
        observacoes:     form.observacoes.trim() || null,
        qr_code:         generateQRCodeToken(),
      });
      const { error } = await supabase.from('evento_inscricoes').insert([payload]);
      if (error) throw error;
      onSalvo();
      setSucesso(`Inscrição de "${form.nome_inscrito}" salva com sucesso!`);
      if (addNova) {
        setCpfBusca('');
        setMinistroEnc(null);
        setNaoEncontrado(false);
        setForm({ ...FORM_INSCRICAO_VAZIO, valor_pago: String(evento.valor_inscricao) });
      }
    } catch (err: unknown) {
      setErroForm('Erro ao salvar: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="max-w-3xl">
      {/* Banner modo balcão */}
      <div className="bg-gradient-to-r from-[#0D2B4E] to-[#123b63] rounded-xl p-4 mb-6 flex items-center justify-between gap-4">
        <div>
          <p className="text-white font-bold text-sm">🏪 Modo Balcão</p>
          <p className="text-white/60 text-xs mt-0.5">Tela fullscreen otimizada para fila de atendimento presencial</p>
        </div>
        <a
          href={`/eventos/${eventoId}/balcao`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex-shrink-0 bg-[#F39C12] hover:bg-[#D68910] active:scale-95 text-[#0D2B4E] font-black py-2.5 px-5 rounded-xl text-sm transition"
        >
          Abrir ↗
        </a>
      </div>

      {/* Busca CPF */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-6">
        <h3 className="font-bold text-[#123b63] mb-4 flex items-center gap-2">🔍 Buscar Ministro por CPF</h3>
        <div className="flex gap-3">
          <input type="text" placeholder="000.000.000-00" value={cpfBusca}
            onChange={e => setCpfBusca(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && buscarCPF()}
            className={inputCls + ' flex-1'} />
          <button onClick={buscarCPF} disabled={buscando || !cpfBusca.trim()}
            className="bg-[#123b63] text-white px-5 py-2 rounded-lg text-sm font-semibold hover:bg-[#0f2a45] transition disabled:opacity-50">
            {buscando ? 'Buscando...' : 'Buscar'}
          </button>
        </div>
        {ministroEnc && (
          <div className="mt-3 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 text-sm">
            <span className="font-semibold text-emerald-700">✅ Ministro encontrado: </span>
            <span className="text-emerald-800">{ministroEnc.nome}</span>
            {ministroEnc.supervisao && <span className="text-emerald-600 ml-2">• {ministroEnc.supervisao}</span>}
          </div>
        )}
        {naoEncontrado && (
          <div className="mt-3 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-3 text-sm text-yellow-700">
            ⚠️ CPF não encontrado na base de ministros. Preencha os dados manualmente.
          </div>
        )}
      </div>

      {/* Formulário */}
      {(ministroEnc || naoEncontrado) && (
        <form onSubmit={e => salvar(e, false)} noValidate>
          {sucesso && (
            <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-700 px-4 py-3 rounded-lg text-sm">{sucesso}</div>
          )}
          {erroForm && (
            <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">{erroForm}</div>
          )}

          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-4">
            <h3 className="font-bold text-[#123b63] mb-4">📋 Dados do Inscrito</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className={labelCls}>Nome completo *</label>
                <input name="nome_inscrito" value={form.nome_inscrito} onChange={handleText} className={inputCls} required />
              </div>
              <div>
                <label className={labelCls}>CPF</label>
                <input name="cpf" value={form.cpf} onChange={handleText} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Sexo</label>
                <select name="sexo" value={form.sexo} onChange={handleText} className={inputCls}>
                  <option value="">-</option>
                  <option value="M">Masculino</option>
                  <option value="F">Feminino</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>WhatsApp</label>
                <input name="whatsapp" value={form.whatsapp} onChange={handleText} className={inputCls} placeholder="(00) 00000-0000" />
              </div>
              <div>
                <label className={labelCls}>E-mail</label>
                <input name="email" type="email" value={form.email} onChange={handleText} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Supervisão</label>
                <select name="supervisao_id" value={form.supervisao_id} onChange={e => { handleText(e); setForm(f => ({ ...f, campo_id: '' })); }} className={inputCls}>
                  <option value="">Selecione...</option>
                  {supervisoes.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Campo</label>
                <select name="campo_id" value={form.campo_id} onChange={handleText} className={inputCls}>
                  <option value="">Selecione...</option>
                  {camposFiltrados.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-4">
            <h3 className="font-bold text-[#123b63] mb-4">🎟️ Inscrição e Pagamento</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Valor pago (R$)</label>
                <input name="valor_pago" type="number" min="0" step="0.01" value={form.valor_pago} onChange={handleText} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Status pagamento</label>
                <select name="status_pagamento" value={form.status_pagamento} onChange={handleText} className={inputCls}>
                  <option value="pendente">Pendente</option>
                  <option value="pago">Pago</option>
                  <option value="isento">Isento</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Forma de pagamento</label>
                <select name="forma_pagamento" value={form.forma_pagamento} onChange={handleText} className={inputCls}>
                  <option value="">-</option>
                  <option value="pix">PIX</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                  <option value="transferencia">Transferência</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>Serviços</label>
                <div className="flex flex-wrap gap-4 mt-1">
                  {evento.permite_hospedagem  && <CheckItem name="hospedagem"  label="Hospedagem"  checked={form.hospedagem}  onChange={handleCheck} />}
                  {evento.permite_alimentacao && <CheckItem name="alimentacao" label="Alimentação"  checked={form.alimentacao} onChange={handleCheck} />}
                  {evento.permite_brinde      && <CheckItem name="brinde"      label="Brinde"       checked={form.brinde}      onChange={handleCheck} />}
                </div>
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>Observações</label>
                <textarea name="observacoes" value={form.observacoes} onChange={handleText} rows={3} className={inputCls + ' resize-y'} />
              </div>
            </div>
          </div>

          <div className="flex gap-3">
            <button type="submit" disabled={salvando}
              className="bg-[#123b63] text-white px-6 py-2.5 rounded-lg text-sm font-semibold hover:bg-[#0f2a45] transition disabled:opacity-50">
              {salvando ? 'Salvando...' : '✅ Salvar Inscrição'}
            </button>
            <button type="button" disabled={salvando} onClick={e => salvar(e, true)}
              className="bg-[#F39C12] text-white px-6 py-2.5 rounded-lg text-sm font-semibold hover:bg-[#D68910] transition disabled:opacity-50">
              ✅ Salvar e Adicionar Nova
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA CHECK-IN
// ═══════════════════════════════════════════════════════════════
function TabCheckin({ eventoId, evento, inscricoes, loading, nomeSup, nomeCampo, supabase, onRefresh }: {
  eventoId: string; evento: Evento; inscricoes: Inscricao[]; loading: boolean;
  nomeSup: (id: string | null) => string;
  nomeCampo: (id: string | null) => string;
  supabase: ReturnType<typeof createClient>;
  onRefresh: () => void;
}) {
  const [busca,       setBusca]       = useState('');
  const [salvando,    setSalvando]    = useState<string | null>(null);
  const [checkinAtivo, setCheckinAtivo] = useState(evento.checkin_ativo);
  const [togglingAtivo, setTogglingAtivo] = useState(false);
  const [linkCopiado, setLinkCopiado] = useState(false);

  async function toggleCheckinAtivo() {
    setTogglingAtivo(true);
    const novoValor = !checkinAtivo;
    await supabase.from('eventos').update({ checkin_ativo: novoValor }).eq('id', eventoId);
    setCheckinAtivo(novoValor);
    setTogglingAtivo(false);
  }

  function copiarLink() {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = origin ? `${origin}/eventos/${eventoId}/checkin` : `/eventos/${eventoId}/checkin`;
    navigator.clipboard.writeText(link).then(() => {
      setLinkCopiado(true);
      setTimeout(() => setLinkCopiado(false), 2500);
    });
  }

  const resultado = useMemo(() => {
    if (!busca.trim()) return [];
    const q = busca.toLowerCase();
    return inscricoes.filter(i =>
      (i.status_pagamento === 'pago' || i.status_pagamento === 'isento') &&
      (i.nome_inscrito.toLowerCase().includes(q) || matchCpf(i.cpf, busca))
    ).slice(0, 10);
  }, [inscricoes, busca]);

  async function fazerCheckin(inscricao: Inscricao) {
    if (inscricao.checkin_realizado) return;
    if (inscricao.status_pagamento !== 'pago' && inscricao.status_pagamento !== 'isento') return;
    setSalvando(inscricao.id);
    const now = new Date().toISOString();
    await supabase.from('evento_inscricoes').update({ checkin_realizado: true, checkin_at: now }).eq('id', inscricao.id);
    await supabase.from('evento_checkins').insert([{ evento_id: eventoId, inscricao_id: inscricao.id, metodo: 'manual' }]);
    // Envia link do certificado automaticamente (sem esperar)
    if (evento.gerar_certificado && inscricao.email) {
      fetch(`/api/eventos/${eventoId}/certificados/enviar-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inscricao_id: inscricao.id }),
      }).catch(() => { /* silencioso — não bloqueia o checkin */ });
    }
    setSalvando(null);
    onRefresh();
  }

  if (loading) return <LoadingSkeleton />;

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Card modo mobile + toggle ativo */}
      <div className="bg-gradient-to-r from-[#0D2B4E] to-[#123b63] rounded-xl p-5">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <p className="text-white font-bold text-base">📱 Modo Check-in Mobile</p>
            <p className="text-white/60 text-xs mt-0.5">Tela otimizada para celular com câmera e scanner QR Code</p>
          </div>
          <button
            onClick={copiarLink}
            className="flex-shrink-0 bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white font-bold py-3 px-5 rounded-xl text-sm transition">
            {linkCopiado ? '✅ Link copiado!' : '📋 Copiar link'}
          </button>
        </div>
        <div className="flex items-center gap-3 bg-white/10 rounded-lg px-4 py-3">
          <span className="text-white text-sm font-semibold flex-1">
            Check-in mobile {checkinAtivo ? '🟢 Ativo' : '🔴 Inativo'}
          </span>
          <button
            onClick={toggleCheckinAtivo}
            disabled={togglingAtivo}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition disabled:opacity-50 ${
              checkinAtivo
                ? 'bg-red-500 hover:bg-red-400 text-white'
                : 'bg-emerald-500 hover:bg-emerald-400 text-white'
            }`}>
            {togglingAtivo ? '...' : checkinAtivo ? 'Desativar' : 'Ativar'}
          </button>
        </div>
      </div>

      {/* Gestão de Setores: Plenárias e Restaurantes / Refeitórios */}
      <GerenciadorLocaisCheckin eventoId={eventoId} />

      {/* Operação Desktop: Check-in Manual e Histórico Recente */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div>
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-4">
            <h3 className="font-bold text-[#123b63] mb-4 flex items-center gap-2">✅ Check-in Manual (desktop)</h3>
            <input type="text" placeholder="🔍 Buscar por nome ou CPF..." value={busca}
              onChange={e => setBusca(e.target.value)}
              className={inputCls} />
          </div>

          {busca.trim() && resultado.length === 0 && (
            <EmptyState icon="🔍" title="Nenhum inscrito encontrado" desc="Verifique o nome ou CPF digitado." />
          )}

          {resultado.map(ins => {
            const pagCfg = STATUS_PAG_CFG[ins.status_pagamento] ?? STATUS_PAG_CFG.pendente;
            return (
              <div key={ins.id} className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 mb-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-bold text-gray-900">{ins.nome_inscrito}</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500 mt-1">
                      {ins.cpf && <span>CPF: {ins.cpf}</span>}
                      <span>{nomeSup(ins.supervisao_id)}</span>
                      <span>{nomeCampo(ins.campo_id)}</span>
                      <span className={`font-semibold px-1.5 py-0.5 rounded-full ${pagCfg.cls}`}>{pagCfg.label}</span>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    {ins.checkin_realizado ? (
                      <div className="text-emerald-600 text-sm font-semibold">
                        ✅ Check-in feito<br />
                        <span className="text-xs text-gray-400">{fmtDT(ins.checkin_at)}</span>
                      </div>
                    ) : (
                      <button
                        onClick={() => fazerCheckin(ins)}
                        disabled={salvando === ins.id}
                        className="bg-[#123b63] text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-[#0f2a45] transition disabled:opacity-50"
                      >
                        {salvando === ins.id ? 'Aguarde...' : '✅ Realizar Check-in'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Últimos check-ins */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
          <h3 className="font-bold text-gray-700 mb-4">Últimos Check-ins</h3>
          {inscricoes.filter(i => i.checkin_realizado).length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-4">Nenhum check-in realizado ainda.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {inscricoes
                .filter(i => i.checkin_realizado)
                .sort((a, b) => new Date(b.checkin_at!).getTime() - new Date(a.checkin_at!).getTime())
                .slice(0, 20)
                .map(ins => (
                  <div key={ins.id} className="flex items-center justify-between py-2 border-b border-gray-50">
                    <span className="text-sm font-medium text-gray-800">{ins.nome_inscrito}</span>
                    <span className="text-xs text-gray-400">{fmtDT(ins.checkin_at)}</span>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA ETIQUETAS
// ═══════════════════════════════════════════════════════════════
// ─── Modal de preview do crachá ───────────────────────────────
function BadgeModal({ ins, evento, nomeSup, nomeCampo, onClose, agoData }: {
  ins: Inscricao; evento: { id: string; nome: string; departamento: string; data_inicio: string; data_fim: string; local: string | null; cidade: string | null; banner_url: string | null };
  nomeSup: string; nomeCampo: string; onClose: () => void;
  agoData?: { matricula?: string | null; numero_cama?: string | null; tipo_cama?: string | null; hosp_status?: string | null; nome_alojamento?: string | null };
}) {
  const isAGO  = evento.departamento === 'AGO';
  const agoIns = { ...ins, ...(agoData ?? {}) } as EtiquetaInscricaoAGO;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl p-5 max-w-sm w-full" onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-3">
          <h3 className="font-bold text-[#123b63] text-sm">
            {isAGO ? 'Pré-visualização AGO — A4 (99,1×34 mm)' : 'Pré-visualização — A4 (99,1×34 mm)'}
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-xl leading-none">✕</button>
        </div>
        <div className="flex justify-center mb-3">
          {isAGO
            ? <EtiquetaPreviewAGO inscricao={agoIns} evento={evento} nomeSup={nomeSup} nomeCampo={nomeCampo} variant="a4" scale={0.92} />
            : <EtiquetaPreviewDepartamento inscricao={ins} evento={evento} nomeSup={nomeSup} nomeCampo={nomeCampo} variant="a4" scale={0.92} />
          }
        </div>
        <div className="border-t border-gray-100 pt-3">
          <p className="text-center text-xs text-gray-400 font-semibold mb-2">Térmica (100×30 mm)</p>
          <div className="flex justify-center">
            {isAGO
              ? <EtiquetaPreviewAGO  inscricao={agoIns} evento={evento} nomeSup={nomeSup} nomeCampo={nomeCampo} variant="thermal" scale={0.88} />
              : <EtiquetaPreviewDepartamento inscricao={ins} evento={evento} nomeSup={nomeSup} nomeCampo={nomeCampo} variant="thermal" scale={0.88} />
            }
          </div>
        </div>
        <p className="text-center text-xs text-gray-400 mt-3">Clique fora para fechar</p>
      </div>
    </div>
  );
}

function TabEtiquetas({ inscricoes, loading, nomeSup, nomeCampo, supabase, onRefresh, evento, eventoId }: {
  inscricoes: Inscricao[]; loading: boolean;
  nomeSup: (id: string | null) => string;
  nomeCampo: (id: string | null) => string;
  supabase: ReturnType<typeof createClient>;
  onRefresh: () => void;
  evento: { id: string; nome: string; departamento: string; data_inicio: string; data_fim: string; local: string | null; cidade: string | null; banner_url: string | null } | null;
  eventoId: string;
}) {
  const [busca,       setBusca]       = useState('');
  const [filtroImp,   setFiltroImp]   = useState<'todos' | 'impresso' | 'pendente'>('todos');
  const [filtroSup,   setFiltroSup]   = useState('');
  const [filtroHosp,  setFiltroHosp]  = useState(false);
  const [filtroAlim,  setFiltroAlim]  = useState(false);
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [salvando,    setSalvando]    = useState<Set<string>>(new Set());
  const [preview,     setPreview]     = useState<Inscricao | null>(null);
  const [pag,         setPag]         = useState(1);

  const inscricoesElegiveis = useMemo(
    () => inscricoes.filter(i => i.status_pagamento === 'pago' || i.status_pagamento === 'isento'),
    [inscricoes]
  );

  // AGO: mapa de dados extras (matricula, hospedagem) por inscricao.id
  type AgoExtra = { matricula: string | null; numero_cama: string | null; tipo_cama: string | null; hosp_status: string | null; nome_alojamento: string | null };
  const [agoDataMap, setAgoDataMap] = useState<Map<string, AgoExtra>>(new Map());

  useEffect(() => {
    if (evento?.departamento !== 'AGO' || inscricoesElegiveis.length === 0) return;
    let cancelled = false;
    async function loadAgo() {
      const inscIds    = inscricoesElegiveis.map(i => i.id);
      const ministroIds = [...new Set(inscricoesElegiveis.map(i => i.ministro_id).filter((x): x is string => !!x))];

      const [hospRes, membersRes] = await Promise.all([
        supabase.from('evento_hospedagens')
          .select('inscricao_id,numero_cama,tipo_cama,status,alojamento_id')
          .in('inscricao_id', inscIds),
        ministroIds.length > 0
          ? authenticatedFetch(`/api/v1/members/lookup?ids=${encodeURIComponent(ministroIds.join(','))}&limit=${ministroIds.length}`)
          : Promise.resolve(null),
      ]);

      type HospRow2 = { inscricao_id: string; numero_cama: string | null; tipo_cama: string | null; status: string; alojamento_id: string | null };
      const hospRows2 = (hospRes.data ?? []) as HospRow2[];

      const aloIds = [...new Set(
        hospRows2.map(h => h.alojamento_id).filter((x): x is string => x !== null)
      )];
      const aloRes = aloIds.length > 0
        ? await supabase.from('evento_alojamentos').select('id,nome').in('id', aloIds)
        : { data: [] as { id: string; nome: string }[] };

      if (cancelled) return;

      const hospMap   = new Map(hospRows2.map(h => [h.inscricao_id, h]));
      const aloMap    = new Map(((aloRes.data ?? []) as { id: string; nome: string }[]).map(a => [a.id, a.nome]));
      const membersJson = membersRes && 'ok' in membersRes && membersRes.ok
        ? await membersRes.json().catch(() => null as any)
        : null;
      const memberList = (membersJson?.data ?? []) as { id: string; matricula: string | null }[];
      const memberMap = new Map(memberList.map(m => [m.id, m.matricula]));

      const map = new Map<string, AgoExtra>();
      inscricoesElegiveis.forEach(ins => {
        const hosp = hospMap.get(ins.id);
        map.set(ins.id, {
          matricula:       ins.ministro_id ? (memberMap.get(ins.ministro_id) ?? null) : null,
          numero_cama:     hosp?.numero_cama     ?? null,
          tipo_cama:       hosp?.tipo_cama       ?? null,
          hosp_status:     hosp?.status          ?? null,
          nome_alojamento: hosp?.alojamento_id   ? (aloMap.get(hosp.alojamento_id) ?? null) : null,
        });
      });
      setAgoDataMap(map);
    }
    loadAgo();
    return () => { cancelled = true; };
  }, [evento, inscricoesElegiveis, supabase]);
  const POR_PAG = 48;

  // Supervisões únicas para filtro
  const supsUnicas = useMemo(() => {
    const map = new Map<string, string>();
    inscricoesElegiveis.forEach(i => { if (i.supervisao_id) map.set(i.supervisao_id, nomeSup(i.supervisao_id)); });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [inscricoesElegiveis, nomeSup]);

  // Filtragem
  const filtradas = useMemo(() => {
    let list = inscricoesElegiveis;
    if (busca.trim())         list = list.filter(i => i.nome_inscrito.toLowerCase().includes(busca.toLowerCase()));
    if (filtroImp === 'impresso')  list = list.filter(i => i.etiqueta_impressa);
    if (filtroImp === 'pendente')  list = list.filter(i => !i.etiqueta_impressa);
    if (filtroSup)            list = list.filter(i => i.supervisao_id === filtroSup);
    if (filtroHosp)           list = list.filter(i => i.hospedagem);
    if (filtroAlim)           list = list.filter(i => i.alimentacao);
    return list;
  }, [inscricoesElegiveis, busca, filtroImp, filtroSup, filtroHosp, filtroAlim]);

  const totalPags = Math.max(1, Math.ceil(filtradas.length / POR_PAG));
  const pagina = useMemo(() => filtradas.slice((pag - 1) * POR_PAG, pag * POR_PAG), [filtradas, pag]);

  // Reset pág ao mudar filtros
  useEffect(() => { setPag(1); }, [busca, filtroImp, filtroSup, filtroHosp, filtroAlim]);

  // Seleção
  const todosNaPaginaIds = pagina.map(i => i.id);
  const todosNaPaginaSelecionados = todosNaPaginaIds.length > 0 && todosNaPaginaIds.every(id => selecionados.has(id));

  function toggleSelecionarPagina() {
    setSelecionados(prev => {
      const next = new Set(prev);
      if (todosNaPaginaSelecionados) todosNaPaginaIds.forEach(id => next.delete(id));
      else todosNaPaginaIds.forEach(id => next.add(id));
      return next;
    });
  }

  function toggleItem(id: string) {
    setSelecionados(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  // Marcar como impressa individualmente
  async function marcar(ins: Inscricao) {
    setSalvando(prev => new Set(prev).add(ins.id));
    await supabase.from('evento_inscricoes').update({ etiqueta_impressa: !ins.etiqueta_impressa }).eq('id', ins.id);
    setSalvando(prev => { const n = new Set(prev); n.delete(ins.id); return n; });
    onRefresh();
  }

  // Marcar vários como impressos
  async function marcarSelecionados() {
    if (!selecionados.size) return;
    const ids = Array.from(selecionados);
    await supabase.from('evento_inscricoes').update({ etiqueta_impressa: true }).in('id', ids);
    setSelecionados(new Set());
    onRefresh();
  }

  // Abrir janela de impressão
  function abrirImpressao(idsParam?: string[], apenas?: 'pendentes') {
    let url = `/eventos/${eventoId}/etiquetas/print?mode=a4`;
    if (idsParam?.length) url += `&ids=${idsParam.join(',')}`;
    else if (apenas)      url += `&apenas=pendentes`;
    window.open(url, '_blank', 'width=1000,height=780');
  }

  if (loading) return <LoadingSkeleton />;

  const totalImpressos = inscricoesElegiveis.filter(i => i.etiqueta_impressa).length;
  const totalPendentes = inscricoesElegiveis.filter(i => !i.etiqueta_impressa).length;

  return (
    <div>
      {/* ── Banner de acesso rápido ── */}
      {preview && evento && (
        <BadgeModal
          ins={preview}
          evento={evento}
          nomeSup={nomeSup(preview.supervisao_id)}
          nomeCampo={nomeCampo(preview.campo_id)}
          onClose={() => setPreview(null)}
          agoData={agoDataMap.get(preview.id)}
        />
      )}

      {/* ── Stats rápidos ── */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-3 text-center">
          <p className="text-xl font-black text-[#123b63]">{inscricoesElegiveis.length}</p>
          <p className="text-xs text-gray-500">Total</p>
        </div>
        <div className="bg-emerald-50 rounded-xl border border-emerald-100 shadow-sm p-3 text-center">
          <p className="text-xl font-black text-emerald-700">{totalImpressos}</p>
          <p className="text-xs text-emerald-600">Impressos</p>
        </div>
        <div className="bg-amber-50 rounded-xl border border-amber-100 shadow-sm p-3 text-center">
          <p className="text-xl font-black text-amber-700">{totalPendentes}</p>
          <p className="text-xs text-amber-600">Pendentes</p>
        </div>
      </div>

      {/* ── Barra de ações de impressão em massa ── */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-3 mb-4 flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-400 font-semibold">Formato: CA4362 • 99,1×34 mm • 16 por página</span>

        <div className="flex-1" />

        {selecionados.size > 0 && (
          <>
            <button
              onClick={() => abrirImpressao(Array.from(selecionados))}
              className="flex items-center gap-1.5 bg-[#123b63] text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-[#0f2a45] transition">
              🖨️ Imprimir {selecionados.size} selecionado{selecionados.size !== 1 ? 's' : ''}
            </button>
            <button
              onClick={marcarSelecionados}
              className="text-xs px-3 py-2 rounded-lg border border-emerald-200 text-emerald-700 hover:bg-emerald-50 transition font-semibold">
              ✅ Marcar como impressos
            </button>
          </>
        )}

        {totalPendentes > 0 && selecionados.size === 0 && (
          <button
            onClick={() => abrirImpressao(undefined, 'pendentes')}
            className="flex items-center gap-1.5 bg-amber-500 text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-amber-600 transition">
            🖨️ Pendentes ({totalPendentes})
          </button>
        )}

        <button
          onClick={() => abrirImpressao()}
          className="flex items-center gap-1.5 bg-gray-700 text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-gray-800 transition">
          🖨️ Imprimir todos
        </button>
      </div>

      {/* ── Filtros ── */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-3 mb-4 flex flex-wrap gap-2 items-end">
        <input type="text" placeholder="🔍 Buscar nome..." value={busca}
          onChange={e => setBusca(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-xs flex-1 min-w-[240px] sm:min-w-[320px] md:min-w-[420px] focus:outline-none focus:ring-2 focus:ring-[#123b63]" />

        <select value={filtroImp} onChange={e => setFiltroImp(e.target.value as typeof filtroImp)}
          className="border border-gray-200 rounded-lg px-2 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#123b63]">
          <option value="todos">Todos</option>
          <option value="pendente">Não impressos</option>
          <option value="impresso">Impressos</option>
        </select>

        {supsUnicas.length > 0 && (
          <select value={filtroSup} onChange={e => setFiltroSup(e.target.value)}
            className="border border-gray-200 rounded-lg px-2 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#123b63]">
            <option value="">Toda supervisão</option>
            {supsUnicas.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
        )}

        <label className="flex items-center gap-1 text-xs text-gray-600 cursor-pointer select-none">
          <input type="checkbox" checked={filtroHosp} onChange={e => setFiltroHosp(e.target.checked)} className="rounded" />
          Hospedagem
        </label>
        <label className="flex items-center gap-1 text-xs text-gray-600 cursor-pointer select-none">
          <input type="checkbox" checked={filtroAlim} onChange={e => setFiltroAlim(e.target.checked)} className="rounded" />
          Alimentação
        </label>

        {(busca || filtroImp !== 'todos' || filtroSup || filtroHosp || filtroAlim) && (
          <button onClick={() => { setBusca(''); setFiltroImp('todos'); setFiltroSup(''); setFiltroHosp(false); setFiltroAlim(false); }}
            className="text-xs text-red-500 hover:text-red-700 underline">
            Limpar filtros
          </button>
        )}

        <span className="ml-auto text-xs text-gray-400">{filtradas.length} resultado{filtradas.length !== 1 ? 's' : ''}</span>
      </div>

      {filtradas.length === 0 ? (
        <EmptyState icon="🏷️" title="Nenhum crachá" desc="Nenhum inscrito corresponde aos filtros." />
      ) : (
        <>
          {/* ── Seleção em massa da página ── */}
          <div className="flex items-center gap-3 mb-3 px-1">
            <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
              <input type="checkbox" checked={todosNaPaginaSelecionados} onChange={toggleSelecionarPagina} className="rounded" />
              Selecionar página
            </label>
            {selecionados.size > 0 && (
              <button onClick={() => setSelecionados(new Set())} className="text-xs text-gray-400 hover:text-gray-600 underline">
                Limpar seleção ({selecionados.size})
              </button>
            )}
          </div>

          {/* ── Grid de crachás ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {pagina.map(ins => (
              <div key={ins.id}
                className={`relative rounded-xl border-2 transition-all ${
                  selecionados.has(ins.id) ? 'border-[#123b63] shadow-lg ring-2 ring-[#123b63]/20' :
                  ins.etiqueta_impressa    ? 'border-emerald-300' : 'border-gray-200'
                }`}
              >
                {/* Checkbox seleção */}
                <input type="checkbox"
                  checked={selecionados.has(ins.id)}
                  onChange={() => toggleItem(ins.id)}
                  className="absolute top-2 left-2 z-10 w-4 h-4 rounded accent-[#123b63]"
                />
                {/* Badge impresso */}
                {ins.etiqueta_impressa && (
                  <span className="absolute top-2 right-2 z-10 bg-emerald-500 text-white text-[9px] font-bold px-2 py-0.5 rounded-full">
                    ✓ IMPRESSO
                  </span>
                )}

                {/* Preview da etiqueta (clicável) */}
                <div className="cursor-pointer p-2 flex justify-center bg-gray-50 rounded-t-lg" onClick={() => setPreview(ins)}>
                  {evento ? (
                    evento.departamento === 'AGO'
                      ? <EtiquetaPreviewAGO
                          inscricao={{ ...ins, ...(agoDataMap.get(ins.id) ?? {}) } as EtiquetaInscricaoAGO}
                          evento={evento}
                          nomeSup={nomeSup(ins.supervisao_id)}
                          nomeCampo={nomeCampo(ins.campo_id)}
                          variant="a4"
                          scale={0.62}
                        />
                      : <EtiquetaPreviewDepartamento
                          inscricao={ins}
                          evento={evento}
                          nomeSup={nomeSup(ins.supervisao_id)}
                          nomeCampo={nomeCampo(ins.campo_id)}
                          variant="a4"
                          scale={0.62}
                        />
                  ) : (
                    <div className="w-full bg-gray-50 rounded-lg p-3">
                      <p className="font-bold text-gray-800 text-sm">{ins.nome_inscrito}</p>
                      <p className="text-xs text-gray-500">{nomeSup(ins.supervisao_id)}</p>
                    </div>
                  )}
                </div>

                {/* Ações */}
                <div className="border-t border-gray-100 px-3 py-2 flex gap-2">
                  <button
                    onClick={() => setPreview(ins)}
                    className="flex-1 text-xs py-1.5 rounded-lg font-medium bg-gray-100 text-gray-700 hover:bg-gray-200 transition">
                    👁 Ver
                  </button>
                  <button
                    onClick={() => window.open(`/eventos/${eventoId}/etiquetas/print?mode=thermal&ids=${ins.id}`, '_blank', 'width=520,height=420')}
                    className="flex-1 text-xs py-1.5 rounded-lg font-medium bg-purple-600 text-white hover:bg-purple-700 transition">
                    🏷️ Térmica
                  </button>
                  <button
                    onClick={() => abrirImpressao([ins.id])}
                    className="flex-1 text-xs py-1.5 rounded-lg font-medium bg-[#123b63] text-white hover:bg-[#0f2a45] transition">
                    🖨️ A4
                  </button>
                  <button
                    onClick={() => marcar(ins)}
                    disabled={salvando.has(ins.id)}
                    className={`flex-1 text-xs py-1.5 rounded-lg font-medium transition disabled:opacity-50 ${
                      ins.etiqueta_impressa
                        ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}>
                    {salvando.has(ins.id) ? '...' : ins.etiqueta_impressa ? '✅' : '○ Marcar'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* ── Paginação ── */}
          {totalPags > 1 && (
            <div className="flex items-center justify-center gap-2 mt-6">
              <button onClick={() => setPag(p => Math.max(1, p - 1))} disabled={pag === 1}
                className="px-3 py-1.5 rounded-lg border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition">
                ‹ Anterior
              </button>
              <span className="text-sm text-gray-500">
                Página <span className="font-bold text-[#123b63]">{pag}</span> de {totalPags}
              </span>
              <button onClick={() => setPag(p => Math.min(totalPags, p + 1))} disabled={pag === totalPags}
                className="px-3 py-1.5 rounded-lg border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition">
                Próxima ›
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA RELATÓRIOS
// ═══════════════════════════════════════════════════════════════

type RelTipo = 'resumo' | 'quorum_ministerial' | 'plenarias' | 'restaurantes' | 'supervisao' | 'campo' | 'tipo_inscricao' | 'hospedagem' | 'alimentacao' | 'presenca' | 'financeiro';

const REL_TABS: { id: RelTipo; label: string; icon: string; financeiro?: boolean }[] = [
  { id: 'resumo',          label: 'Resumo Geral',              icon: '📊' },
  { id: 'quorum_ministerial', label: 'Quórum Ministerial',     icon: '🏛️' },
  { id: 'plenarias',       label: 'Presenças por Plenária',   icon: '🏛️' },
  { id: 'restaurantes',    label: 'Consumo por Restaurante',  icon: '🍽️' },
  { id: 'supervisao',      label: 'Por Supervisão',            icon: '🏢' },
  { id: 'campo',           label: 'Por Campo',                 icon: '⛪' },
  { id: 'tipo_inscricao',  label: 'Por Tipo Inscrição',         icon: '🏷️' },
  { id: 'hospedagem',      label: 'Hospedagem',                icon: '🛏️' },
  { id: 'alimentacao',     label: 'Alimentação',               icon: '🍴' },
  { id: 'presenca',        label: 'Presença Geral',            icon: '📋' },
  { id: 'financeiro',      label: 'Financeiro',                icon: '💳', financeiro: true },
];

// CSV helper
function baixarCSV(nomeArq: string, colunas: string[], linhas: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [colunas.map(esc).join(','), ...linhas.map(r => r.map(esc).join(','))].join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a'); a.href = url; a.download = nomeArq; a.click();
  URL.revokeObjectURL(url);
}

function TabRelatorios({ inscricoes, quorumMinisterial, loading, supervisoes, campos, nomeSup, nomeCampo, podeVerFinanceiro, evento, eventoId }: {
  inscricoes: Inscricao[]; loading: boolean;
  quorumMinisterial?: QuorumMinisterialUnificadoResult | null;
  supervisoes: Supervisao[]; campos: Campo[];
  nomeSup: (id: string | null) => string;
  nomeCampo: (id: string | null) => string;
  podeVerFinanceiro: boolean;
  evento: Evento | null;
  eventoId: string;
}) {
  const [relTipo,      setRelTipo]      = useState<RelTipo>('resumo');
  const [modalExecPdfOpen, setModalExecPdfOpen] = useState(false);
  const [filtroSup,    setFiltroSup]    = useState('');
  const [filtroCampo,  setFiltroCampo]  = useState('');
  const [filtroPag,    setFiltroPag]    = useState('');
  const [filtroCheckin,setFiltroCheckin]= useState('');

  // Tabs visíveis (oculta financeiro se sem permissão)
  const relTabsVisiveis = REL_TABS.filter(t => !t.financeiro || podeVerFinanceiro);

  // Filtragem aplicada a todos os relatórios
  const filtradas = useMemo(() => {
    let list = inscricoes;
    if (filtroSup)     list = list.filter(i => i.supervisao_id === filtroSup);
    if (filtroCampo)   list = list.filter(i => i.campo_id === filtroCampo);
    if (filtroPag)     list = list.filter(i => i.status_pagamento === filtroPag);
    if (filtroCheckin === '1') list = list.filter(i => i.checkin_realizado);
    if (filtroCheckin === '0') list = list.filter(i => !i.checkin_realizado);
    return list;
  }, [inscricoes, filtroSup, filtroCampo, filtroPag, filtroCheckin]);

  // Agrupamentos para relatórios tabulares
  const porSup = useMemo(() => {
    const map = new Map<string, { nome: string; total: number; pagos: number; pendentes: number; isentos: number; checkins: number; valor: number }>();
    filtradas.forEach(i => {
      const k   = i.supervisao_id ?? '__sem__';
      const nom = nomeSup(i.supervisao_id);
      const cur = map.get(k) ?? { nome: nom, total: 0, pagos: 0, pendentes: 0, isentos: 0, checkins: 0, valor: 0 };
      cur.total++;
      if (i.status_pagamento === 'pago')     { cur.pagos++;     cur.valor += calcularValorFinanceiroInscricao(i, i.lote || null, i.lote_id ? filtradas.filter(o => o.lote_id === i.lote_id) : []); }
      if (i.status_pagamento === 'pendente')   cur.pendentes++;
      if (i.status_pagamento === 'isento')     cur.isentos++;
      if (i.checkin_realizado)                 cur.checkins++;
      map.set(k, cur);
    });
    return Array.from(map.values()).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [filtradas, nomeSup]);

  const porCampo = useMemo(() => {
    const map = new Map<string, { nome: string; sup: string; total: number; pagos: number; pendentes: number; checkins: number; hosp: number; alim: number }>();
    filtradas.forEach(i => {
      const k   = i.campo_id ?? '__sem__';
      const nom = nomeCampo(i.campo_id);
      const sup = nomeSup(i.supervisao_id);
      const cur = map.get(k) ?? { nome: nom, sup, total: 0, pagos: 0, pendentes: 0, checkins: 0, hosp: 0, alim: 0 };
      cur.total++;
      if (i.status_pagamento === 'pago')  cur.pagos++;
      if (i.status_pagamento === 'pendente') cur.pendentes++;
      if (i.checkin_realizado) cur.checkins++;
      if (i.hospedagem)        cur.hosp++;
      if (i.alimentacao)       cur.alim++;
      map.set(k, cur);
    });
    return Array.from(map.values()).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [filtradas, nomeSup, nomeCampo]);

  const porTipo = useMemo(() => {
    const map = new Map<string, { nome: string; total: number; pagos: number; pendentes: number; isentos: number; checkins: number; valor: number }>();
    filtradas.forEach(i => {
      const k   = i.tipo_inscricao || 'NÃO INFORMADO';
      const cur = map.get(k) ?? { nome: k, total: 0, pagos: 0, pendentes: 0, isentos: 0, checkins: 0, valor: 0 };
      cur.total++;
      if (i.status_pagamento === 'pago')     { cur.pagos++;     cur.valor += calcularValorFinanceiroInscricao(i, i.lote || null, i.lote_id ? filtradas.filter(o => o.lote_id === i.lote_id) : []); }
      if (i.status_pagamento === 'pendente')   cur.pendentes++;
      if (i.status_pagamento === 'isento')     cur.isentos++;
      if (i.checkin_realizado)                 cur.checkins++;
      map.set(k, cur);
    });
    return Array.from(map.values()).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [filtradas]);

  // Stats resumo (sobre filtradas)
  const resumo = useMemo(() => ({
    total:      filtradas.length,
    pagos:      filtradas.filter(i => i.status_pagamento === 'pago').length,
    pendentes:  filtradas.filter(i => i.status_pagamento === 'pendente').length,
    isentos:    filtradas.filter(i => i.status_pagamento === 'isento').length,
    cancelados: filtradas.filter(i => i.status_pagamento === 'cancelado').length,
    checkins:   filtradas.filter(i => i.checkin_realizado).length,
    etiquetas:  filtradas.filter(i => i.etiqueta_impressa).length,
    hospedagem: filtradas.filter(i => i.hospedagem).length,
    alimentacao:filtradas.filter(i => i.alimentacao).length,
    brindes:    filtradas.filter(i => i.brinde).length,
    valor:      filtradas.filter(i => i.status_pagamento === 'pago').reduce((s, i) => {
      const outras = i.lote_id ? filtradas.filter(o => o.lote_id === i.lote_id) : [];
      return s + calcularValorFinanceiroInscricao(i, i.lote || null, outras);
    }, 0),
  }), [filtradas]);

  // Exportar CSV conforme relatório ativo
  function exportarCSV() {
    const ev   = evento?.nome ?? eventoId;
    const safe = (s: string) => s.replace(/[^a-z0-9]/gi, '_').slice(0, 30);

    if (relTipo === 'resumo') {
      baixarCSV(`relatorio_resumo_${safe(ev)}.csv`,
        ['Indicador', 'Valor'],
        [
          ['Total inscritos', resumo.total],
          ['Pagos', resumo.pagos],
          ['Pendentes', resumo.pendentes],
          ['Isentos', resumo.isentos],
          ['Cancelados', resumo.cancelados],
          ['Check-ins', resumo.checkins],
          ['Etiquetas impressas', resumo.etiquetas],
          ['Hospedagem', resumo.hospedagem],
          ['Alimentação', resumo.alimentacao],
          ...(podeVerFinanceiro ? [['Valor arrecadado', fmtMoeda(resumo.valor)]] : []),
        ]);
    } else if (relTipo === 'supervisao') {
      const cols = ['Supervisão', 'Total', 'Pagos', 'Pendentes', 'Isentos', 'Check-ins', ...(podeVerFinanceiro ? ['Arrecadado'] : [])];
      baixarCSV(`relatorio_supervisao_${safe(ev)}.csv`, cols,
        porSup.map(r => [r.nome, r.total, r.pagos, r.pendentes, r.isentos, r.checkins, ...(podeVerFinanceiro ? [fmtMoeda(r.valor)] : [])]));
    } else if (relTipo === 'campo') {
      baixarCSV(`relatorio_campo_${safe(ev)}.csv`,
        ['Campo', 'Supervisão', 'Total', 'Pagos', 'Pendentes', 'Check-ins', 'Hospedagem', 'Alimentação'],
        porCampo.map(r => [r.nome, r.sup, r.total, r.pagos, r.pendentes, r.checkins, r.hosp, r.alim]));
    } else if (relTipo === 'quorum_ministerial' && quorumMinisterial) {
      const plenDatas = quorumMinisterial.plenarias_datas ?? [];
      const cols = [
        'Categoria Ministerial Oficial',
        'Inscritos Diretos',
        'Equipe de Apoio (Excl.)',
        'Isentos / Desc. 100%',
        'Duplicidades Deduplicadas',
        'Ministros Únicos Efetivados',
        'Credenciados',
        'Presentes (>=1 Plenária)',
        ...plenDatas.map(d => `Plenária ${d}`),
      ];
      baixarCSV(`relatorio_quorum_ministerial_${safe(ev)}.csv`, cols,
        quorumMinisterial.tabela_ministerial.map(r => [
          r.categoria,
          r.inscritos_diretos,
          r.redistribuidos_apoio,
          r.isentos_e_desconto_integral,
          r.duplicidades_deduplicadas,
          r.total_consolidado,
          r.confirmados,
          r.presentes_plenaria,
          ...plenDatas.map(d => r.presentes_por_plenaria?.[d] ?? 0),
        ]));
    } else if (relTipo === 'tipo_inscricao') {
      const cols = ['Tipo de Inscrição', 'Total', 'Pagos', 'Pendentes', 'Isentos', 'Check-ins', ...(podeVerFinanceiro ? ['Arrecadado'] : [])];
      baixarCSV(`relatorio_tipo_inscricao_${safe(ev)}.csv`, cols,
        porTipo.map(r => [r.nome, r.total, r.pagos, r.pendentes, r.isentos, r.checkins, ...(podeVerFinanceiro ? [fmtMoeda(r.valor)] : [])]));
    } else if (relTipo === 'hospedagem') {
      baixarCSV(`relatorio_hospedagem_${safe(ev)}.csv`,
        ['Nome', 'CPF', 'WhatsApp', 'Supervisão', 'Campo', 'Status Pagamento', 'Check-in'],
        filtradas.filter(i => i.hospedagem).map(i => [i.nome_inscrito, i.cpf, i.whatsapp, nomeSup(i.supervisao_id), nomeCampo(i.campo_id), i.status_pagamento, i.checkin_realizado ? 'Sim' : 'Não']));
    } else if (relTipo === 'alimentacao') {
      baixarCSV(`relatorio_alimentacao_${safe(ev)}.csv`,
        ['Nome', 'CPF', 'WhatsApp', 'Supervisão', 'Campo', 'Status Pagamento', 'Check-in'],
        filtradas.filter(i => i.alimentacao).map(i => [i.nome_inscrito, i.cpf, i.whatsapp, nomeSup(i.supervisao_id), nomeCampo(i.campo_id), i.status_pagamento, i.checkin_realizado ? 'Sim' : 'Não']));
    } else if (relTipo === 'presenca') {
      baixarCSV(`relatorio_presenca_${safe(ev)}.csv`,
        ['Nome', 'CPF', 'Supervisão', 'Campo', 'Check-in', 'Horário Check-in'],
        filtradas.map(i => [i.nome_inscrito, i.cpf, nomeSup(i.supervisao_id), nomeCampo(i.campo_id), i.checkin_realizado ? 'Sim' : 'Não', i.checkin_at ? fmtDT(i.checkin_at) : '-']));
    } else if (relTipo === 'financeiro' && podeVerFinanceiro) {
      baixarCSV(`relatorio_financeiro_${safe(ev)}.csv`,
        ['Nome', 'CPF', 'Valor Pago', 'Forma Pagamento', 'Status', 'Data Inscrição'],
        filtradas.map(i => [i.nome_inscrito, i.cpf, fmtMoeda(i.valor_pago), i.forma_pagamento ?? '-', i.status_pagamento, fmtData(i.created_at.slice(0, 10))]));
    }
  }

  function abrirImpressaoRelatorio() {
    try {
      const equipeSessaoAtual = getEquipeSession();
      const evNome = evento?.nome || '125ª AGO DA COMIEADEPA';
      const period = evento?.data_inicio ? `${fmtData(evento.data_inicio)} a ${fmtData(evento.data_fim)}` : '28/06/2026 a 02/07/2026';
      const city = evento?.cidade || 'Belém-PA';
      const dataEmissao = new Date().toLocaleDateString('pt-BR');

      const titulosMap: Record<string, string> = {
        resumo: 'Resumo Geral',
        supervisao: 'Relatório por Supervisão',
        campo: 'Relatório por Campo',
        quorum_ministerial: 'Relatório Executivo de Quórum Ministerial (Fonte Unificada)',
        tipo_inscricao: 'Relatório por Tipo de Inscrição (Operacional)',
        hospedagem: 'Lista de Hospedagem',
        alimentacao: 'Lista de Alimentação',
        presenca: 'Lista de Presença',
        financeiro: 'Relatório Financeiro',
      };
      
      const reportTitle = titulosMap[relTipo] || 'Relatório de Evento';

      let contentHtml = '';

      if (relTipo === 'resumo') {
        const rows = [
          ['Total Inscritos', resumo.total],
          ['Pagos', resumo.pagos],
          ['Pendentes', resumo.pendentes],
          ['Isentos', resumo.isentos],
          ['Cancelados', resumo.cancelados],
          ['Check-ins', `${resumo.checkins} / ${resumo.total}`],
          ['Etiquetas Impressas', resumo.etiquetas],
          ['Hospedagem', resumo.hospedagem],
          ['Alimentação', resumo.alimentacao],
          ['Brindes', resumo.brindes],
        ];

        if (podeVerFinanceiro) {
          rows.push(['Valor Arrecadado', fmtMoeda(resumo.valor)]);
        }

        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="text-align: left;">Indicador</th>
                <th style="text-align: right;">Valor</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(row => `
                <tr>
                  <td style="font-weight: bold;">${row[0]}</td>
                  <td style="text-align: right; font-weight: bold; color: #123b63;">${row[1]}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      } else if (relTipo === 'supervisao') {
        const totalTotal = porSup.reduce((s, r) => s + r.total, 0);
        const totalPagos = porSup.reduce((s, r) => s + r.pagos, 0);
        const totalPend = porSup.reduce((s, r) => s + r.pendentes, 0);
        const totalIsentos = porSup.reduce((s, r) => s + r.isentos, 0);
        const totalCheck = porSup.reduce((s, r) => s + r.checkins, 0);
        const totalValor = porSup.reduce((s, r) => s + r.valor, 0);

        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="text-align: left;">Supervisão</th>
                <th style="text-align: right;">Total</th>
                <th style="text-align: right;">Pagos</th>
                <th style="text-align: right;">Pendentes</th>
                <th style="text-align: right;">Isentos</th>
                <th style="text-align: right;">Check-ins</th>
                ${podeVerFinanceiro ? '<th style="text-align: right;">Arrecadado</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${porSup.map(r => `
                <tr>
                  <td>${r.nome}</td>
                  <td style="text-align: right;">${r.total}</td>
                  <td style="text-align: right;">${r.pagos}</td>
                  <td style="text-align: right;">${r.pendentes}</td>
                  <td style="text-align: right;">${r.isentos}</td>
                  <td style="text-align: right;">${r.checkins}</td>
                  ${podeVerFinanceiro ? `<td style="text-align: right;">${fmtMoeda(r.valor)}</td>` : ''}
                </tr>
              `).join('')}
              <tr class="total-row">
                <td>TOTAL</td>
                <td style="text-align: right;">${totalTotal}</td>
                <td style="text-align: right;">${totalPagos}</td>
                <td style="text-align: right;">${totalPend}</td>
                <td style="text-align: right;">${totalIsentos}</td>
                <td style="text-align: right;">${totalCheck}</td>
                ${podeVerFinanceiro ? `<td style="text-align: right;">${fmtMoeda(totalValor)}</td>` : ''}
              </tr>
            </tbody>
          </table>
        `;
      } else if (relTipo === 'campo') {
        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="text-align: left;">Campo</th>
                <th style="text-align: left;">Supervisão</th>
                <th style="text-align: right;">Total</th>
                <th style="text-align: right;">Pagos</th>
                <th style="text-align: right;">Pendentes</th>
                <th style="text-align: right;">Check-ins</th>
                <th style="text-align: right;">Hosp.</th>
                <th style="text-align: right;">Alim.</th>
              </tr>
            </thead>
            <tbody>
              ${porCampo.map(r => `
                <tr>
                  <td>${r.nome}</td>
                  <td>${r.sup}</td>
                  <td style="text-align: right;">${r.total}</td>
                  <td style="text-align: right;">${r.pagos}</td>
                  <td style="text-align: right;">${r.pendentes}</td>
                  <td style="text-align: right;">${r.checkins}</td>
                  <td style="text-align: right;">${r.hosp}</td>
                  <td style="text-align: right;">${r.alim}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      } else if (relTipo === 'quorum_ministerial' && quorumMinisterial) {
        const qm = quorumMinisterial;
        const plenDatas = qm.plenarias_datas ?? [];
        const itensMin = qm.tabela_ministerial;
        const sub = qm.destaques.subtotal_ministerial;
        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="text-align: left;">Categoria Ministerial Oficial</th>
                <th style="text-align: right;">Diretos</th>
                <th style="text-align: right;">Eq. Apoio (Excl.)</th>
                <th style="text-align: right;">Isentos / Desc. 100%</th>
                <th style="text-align: right;">Dup. Dedup.</th>
                <th style="text-align: right;">Únicos Efetivados</th>
                <th style="text-align: right;">Credenciados</th>
                <th style="text-align: right;">Pres. (≥1 Plen.)</th>
                ${plenDatas.map(d => `<th style="text-align: right;">Plen. ${d.slice(8, 10)}/${d.slice(5, 7)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${itensMin.map(r => `
                <tr>
                  <td style="font-weight: bold;">${r.categoria}</td>
                  <td style="text-align: right;">${r.inscritos_diretos}</td>
                  <td style="text-align: right;">+${r.redistribuidos_apoio}</td>
                  <td style="text-align: right;">${r.isentos_e_desconto_integral}</td>
                  <td style="text-align: right;">${r.duplicidades_deduplicadas}</td>
                  <td style="text-align: right; font-weight: bold;">${r.total_consolidado}</td>
                  <td style="text-align: right;">${r.confirmados}</td>
                  <td style="text-align: right;">${r.presentes_plenaria}</td>
                  ${plenDatas.map(d => `<td style="text-align: right;">${r.presentes_por_plenaria?.[d] ?? 0}</td>`).join('')}
                </tr>
              `).join('')}
              <tr class="total-row">
                <td>TOTAL MINISTERIAL (3 CATEGORIAS)</td>
                <td style="text-align: right;">${sub.diretos}</td>
                <td style="text-align: right;">${sub.redistribuidos_apoio}</td>
                <td style="text-align: right;">${sub.isentos_e_desconto_integral}</td>
                <td style="text-align: right;">${sub.duplicidades_deduplicadas}</td>
                <td style="text-align: right;">${sub.total}</td>
                <td style="text-align: right;">${sub.confirmados}</td>
                <td style="text-align: right;">${sub.presentes}</td>
                ${plenDatas.map(d => `<td style="text-align: right;">${sub.presentes_por_plenaria?.[d] ?? 0}</td>`).join('')}
              </tr>
            </tbody>
          </table>
        `;
      } else if (relTipo === 'tipo_inscricao') {
        const totalTotal = porTipo.reduce((s, r) => s + r.total, 0);
        const totalPagos = porTipo.reduce((s, r) => s + r.pagos, 0);
        const totalPend = porTipo.reduce((s, r) => s + r.pendentes, 0);
        const totalIsentos = porTipo.reduce((s, r) => s + r.isentos, 0);
        const totalCheck = porTipo.reduce((s, r) => s + r.checkins, 0);
        const totalValor = porTipo.reduce((s, r) => s + r.valor, 0);

        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="text-align: left;">Tipo de Inscrição</th>
                <th style="text-align: right;">Total</th>
                <th style="text-align: right;">Pagos</th>
                <th style="text-align: right;">Pendentes</th>
                <th style="text-align: right;">Isentos</th>
                <th style="text-align: right;">Check-ins</th>
                ${podeVerFinanceiro ? '<th style="text-align: right;">Arrecadado</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${porTipo.map(r => `
                <tr>
                  <td>${r.nome}</td>
                  <td style="text-align: right;">${r.total}</td>
                  <td style="text-align: right;">${r.pagos}</td>
                  <td style="text-align: right;">${r.pendentes}</td>
                  <td style="text-align: right;">${r.isentos}</td>
                  <td style="text-align: right;">${r.checkins}</td>
                  ${podeVerFinanceiro ? `<td style="text-align: right;">${fmtMoeda(r.valor)}</td>` : ''}
                </tr>
              `).join('')}
              <tr class="total-row">
                <td>TOTAL</td>
                <td style="text-align: right;">${totalTotal}</td>
                <td style="text-align: right;">${totalPagos}</td>
                <td style="text-align: right;">${totalPend}</td>
                <td style="text-align: right;">${totalIsentos}</td>
                <td style="text-align: right;">${totalCheck}</td>
                ${podeVerFinanceiro ? `<td style="text-align: right;">${fmtMoeda(totalValor)}</td>` : ''}
              </tr>
            </tbody>
          </table>
        `;
      } else if (relTipo === 'hospedagem') {
        const itemFiltrado = filtradas.filter(i => i.hospedagem);
        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="width: 40px;">#</th>
                <th style="text-align: left;">Nome</th>
                <th style="text-align: left;">CPF</th>
                <th style="text-align: left;">Supervisão</th>
                <th style="text-align: left;">Campo</th>
                <th style="text-align: center;">Check-in</th>
              </tr>
            </thead>
            <tbody>
              ${itemFiltrado.map((i, idx) => `
                <tr>
                  <td>${idx + 1}</td>
                  <td>${i.nome_inscrito}</td>
                  <td>${i.cpf || '-'}</td>
                  <td>${nomeSup(i.supervisao_id)}</td>
                  <td>${nomeCampo(i.campo_id)}</td>
                  <td style="text-align: center;">${i.checkin_realizado ? 'Sim' : 'Não'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      } else if (relTipo === 'alimentacao') {
        const itemFiltrado = filtradas.filter(i => i.alimentacao);
        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="width: 40px;">#</th>
                <th style="text-align: left;">Nome</th>
                <th style="text-align: left;">CPF</th>
                <th style="text-align: left;">Supervisão</th>
                <th style="text-align: left;">Campo</th>
                <th style="text-align: center;">Check-in</th>
              </tr>
            </thead>
            <tbody>
              ${itemFiltrado.map((i, idx) => `
                <tr>
                  <td>${idx + 1}</td>
                  <td>${i.nome_inscrito}</td>
                  <td>${i.cpf || '-'}</td>
                  <td>${nomeSup(i.supervisao_id)}</td>
                  <td>${nomeCampo(i.campo_id)}</td>
                  <td style="text-align: center;">${i.checkin_realizado ? 'Sim' : 'Não'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      } else if (relTipo === 'presenca') {
        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="width: 40px;">#</th>
                <th style="text-align: left;">Nome</th>
                <th style="text-align: left;">CPF</th>
                <th style="text-align: left;">Supervisão</th>
                <th style="text-align: left;">Campo</th>
                <th style="text-align: center;">Check-in</th>
                <th style="text-align: left;">Horário Check-in</th>
              </tr>
            </thead>
            <tbody>
              ${filtradas.map((i, idx) => `
                <tr>
                  <td>${idx + 1}</td>
                  <td>${i.nome_inscrito}</td>
                  <td>${i.cpf || '-'}</td>
                  <td>${nomeSup(i.supervisao_id)}</td>
                  <td>${nomeCampo(i.campo_id)}</td>
                  <td style="text-align: center;">${i.checkin_realizado ? 'Sim' : 'Não'}</td>
                  <td>${i.checkin_at ? fmtDT(i.checkin_at) : '-'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      } else if (relTipo === 'financeiro') {
        contentHtml = `
          <table>
            <thead>
              <tr>
                <th style="width: 40px;">#</th>
                <th style="text-align: left;">Nome</th>
                <th style="text-align: left;">CPF</th>
                <th style="text-align: right;">Valor Pago</th>
                <th style="text-align: left;">Forma Pagamento</th>
                <th style="text-align: left;">Status</th>
                <th style="text-align: left;">Data Inscrição</th>
              </tr>
            </thead>
            <tbody>
              ${filtradas.map((i, idx) => `
                <tr>
                  <td>${idx + 1}</td>
                  <td>${i.nome_inscrito}</td>
                  <td>${i.cpf || '-'}</td>
                  <td style="text-align: right;">${podeVerFinanceiro ? fmtMoeda(i.valor_pago) : '-'}</td>
                  <td>${i.forma_pagamento ?? '-'}</td>
                  <td>${STATUS_PAG_CFG[i.status_pagamento]?.label ?? i.status_pagamento}</td>
                  <td>${fmtData(i.created_at.slice(0, 10))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
 
      const logoUrl = '/img/logo_comieadepa.png';
      const userEmail = equipeSessaoAtual?.email || 'Operador do Sistema';
      const userNome = equipeSessaoAtual?.nome || '';
      const operatorText = userNome ? `${userNome} (${userEmail})` : userEmail;
      const hashProtocol = Math.random().toString(36).substring(2, 10).toUpperCase();
      const printTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const footerProtocolText = `Relatório emitido em ${dataEmissao} às ${printTime} por ${operatorText} — Hash de Autenticidade: SISCOM-${hashProtocol}`;

      const printWindow = window.open('', '_blank');
      if (!printWindow) {
        alert('Por favor, permita pop-ups para imprimir o relatório.');
        return;
      }

      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>${reportTitle} - ${evNome}</title>
          <style>
            body {
              font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
              color: #334155;
              margin: 30px;
              font-size: 12px;
              line-height: 1.5;
              display: flex;
              flex-direction: column;
              min-height: calc(100vh - 60px);
            }
            .header-container {
              display: flex;
              align-items: center;
              gap: 20px;
              margin-bottom: 15px;
            }
            .logo-img {
              width: 70px;
              height: auto;
              object-fit: contain;
            }
            .header {
              flex: 1;
            }
            .title-main {
              font-size: 18px;
              font-weight: bold;
              color: #123b63;
              margin: 0 0 5px 0;
            }
            .subtitle {
              font-size: 10px;
              color: #64748b;
              margin: 0;
            }
            .divider {
              border-bottom: 2px solid #123b63;
              margin: 10px 0 15px 0;
            }
            .report-title {
              font-size: 14px;
              font-weight: bold;
              color: #123b63;
              margin: 0 0 10px 0;
              text-transform: uppercase;
            }
            .metadata {
              font-size: 9px;
              color: #475569;
              margin-bottom: 20px;
            }
            .content-area {
              flex: 1;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin-top: 10px;
              font-size: 11px;
            }
            th {
              background-color: #123b63;
              color: #ffffff;
              font-weight: bold;
              padding: 8px 10px;
              border: 1px solid #e2e8f0;
            }
            td {
              padding: 6px 10px;
              border: 1px solid #e2e8f0;
            }
            tr:nth-child(even) {
              background-color: #f8fafc;
            }
            .total-row {
              background-color: #f1f5f9 !important;
              font-weight: bold;
            }
            .footer-protocol {
              margin-top: 40px;
              border-top: 1px dashed #cbd5e1;
              padding-top: 8px;
              font-size: 9px;
              color: #94a3b8;
              text-align: center;
            }
            @media print {
              body { margin: 20px; }
              .no-print { display: none; }
              .footer-protocol {
                position: fixed;
                bottom: 10px;
                left: 0;
                right: 0;
                margin-top: 0;
              }
            }
          </style>
        </head>
        <body>
          <div class="header-container">
            <img src="${logoUrl}" class="logo-img" alt="Logo" onerror="this.style.display='none'" />
            <div class="header">
              <h1 class="title-main">COMIEADEPA</h1>
              <p class="subtitle">Convenção Interestadual de Ministros e Igrejas Evangélicas Assembleia de Deus no Estado do Pará</p>
              <p class="subtitle">Rodovia Mário Covas, 2500, Coqueiro, Belém, PA | CNPJ: 04.760.047/0001-04</p>
            </div>
          </div>
          <div class="divider"></div>
          <div class="content-area">
            <h2 class="report-title">${reportTitle}</h2>
            <div class="metadata">
              <strong>Evento:</strong> ${evNome}<br>
              <strong>Período:</strong> ${period} | <strong>Local:</strong> ${city}<br>
              <strong>Data de Emissão:</strong> ${dataEmissao} | <strong>Total Registros:</strong> ${filtradas.length}
            </div>
            ${contentHtml}
          </div>
          <div class="footer-protocol">
            ${footerProtocolText}
          </div>
          <script>
            window.onload = function() {
              window.print();
            }
          </script>
        </body>
        </html>
      `);
      printWindow.document.close();
    } catch (err) {
      console.error('Erro ao abrir impressão de relatório:', err);
    }
  }

  // Campos filtrados por supervisão selecionada
  const camposFiltrados = useMemo(() =>
    filtroSup ? campos.filter(c => c.supervisao_id === filtroSup) : campos,
    [campos, filtroSup]);

  if (loading) return <LoadingSkeleton />;

  // ── Helpers visuais ──────────────────────────────────────────
  const thCls = 'text-left text-xs font-semibold text-gray-500 uppercase tracking-wide py-2.5 px-3 bg-gray-50 first:rounded-tl-lg last:rounded-tr-lg';
  const tdCls = 'py-2.5 px-3 text-sm text-gray-700 border-t border-gray-50';
  const tdNumCls = `${tdCls} text-right tabular-nums`;

  const filtrosAtivos = filtroSup || filtroCampo || filtroPag || filtroCheckin;

  return (
    <div className="space-y-4">
      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1 bg-gray-100 rounded-xl p-1">
        {relTabsVisiveis.map(t => (
          <button key={t.id} onClick={() => setRelTipo(t.id)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${relTipo === t.id ? 'bg-white text-[#123b63] shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* PRESENÇAS POR PLENÁRIA */}
      {relTipo === 'plenarias' && (
        <RelatorioPresencasPlenaria
          eventoId={eventoId}
          nomeSup={nomeSup}
          nomeCampo={nomeCampo}
        />
      )}

      {/* CONSUMO POR RESTAURANTE */}
      {relTipo === 'restaurantes' && (
        <RelatorioConsumoRestaurante
          eventoId={eventoId}
          nomeSup={nomeSup}
          nomeCampo={nomeCampo}
        />
      )}

      {/* Filtros para Relatórios de Inscrição Padrão */}
      {relTipo !== 'plenarias' && relTipo !== 'restaurantes' && (
        <>
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-3 flex flex-wrap gap-2 items-end">
            <div>
              <p className="text-[10px] font-semibold text-gray-400 uppercase mb-1">Supervisão</p>
              <select value={filtroSup} onChange={e => { setFiltroSup(e.target.value); setFiltroCampo(''); }}
                className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#123b63] min-w-[140px]">
                <option value="">Todas</option>
                {supervisoes.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
              </select>
            </div>
            <div>
              <p className="text-[10px] font-semibold text-gray-400 uppercase mb-1">Campo</p>
              <select value={filtroCampo} onChange={e => setFiltroCampo(e.target.value)}
                className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#123b63] min-w-[140px]">
                <option value="">Todos</option>
                {camposFiltrados.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </div>
            <div>
              <p className="text-[10px] font-semibold text-gray-400 uppercase mb-1">Pagamento</p>
              <select value={filtroPag} onChange={e => setFiltroPag(e.target.value)}
                className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#123b63]">
                <option value="">Todos</option>
                <option value="pago">Pago</option>
                <option value="pendente">Pendente</option>
                <option value="isento">Isento</option>
                <option value="cancelado">Cancelado</option>
              </select>
            </div>
            <div>
              <p className="text-[10px] font-semibold text-gray-400 uppercase mb-1">Check-in</p>
              <select value={filtroCheckin} onChange={e => setFiltroCheckin(e.target.value)}
                className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#123b63]">
                <option value="">Todos</option>
                <option value="1">Realizados</option>
                <option value="0">Não realizados</option>
              </select>
            </div>
            {filtrosAtivos && (
              <button onClick={() => { setFiltroSup(''); setFiltroCampo(''); setFiltroPag(''); setFiltroCheckin(''); }}
                className="text-xs text-red-500 hover:text-red-700 underline mt-4">
                Limpar filtros
              </button>
            )}
            <div className="ml-auto flex flex-wrap gap-2 mt-auto">
              <button
                type="button"
                onClick={() => setModalExecPdfOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D2B4E] text-white text-xs font-bold hover:bg-[#0a1e38] transition shadow-sm"
              >
                📄 Relatório Executivo (PDF)
              </button>
              <button onClick={exportarCSV}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition">
                📥 Exportar CSV
              </button>
              <button onClick={abrirImpressaoRelatorio}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 text-xs font-semibold hover:bg-gray-200 transition">
                🖨️ Imprimir
              </button>
            </div>
          </div>

          {/* Contador */}
          <p className="text-xs text-gray-400 px-1">
            {filtradas.length} registro{filtradas.length !== 1 ? 's' : ''}{filtrosAtivos ? ' (com filtros)' : ''}
          </p>
        </>
      )}

      {/* ── CONTEÚDO DO RELATÓRIO ───────────────────────────── */}

      {/* RESUMO GERAL */}
      {relTipo === 'resumo' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {[
            { label: 'Total Inscritos',    value: resumo.total,                      cor: 'text-[#123b63]', bg: 'bg-blue-50'   },
            { label: 'Pagos',              value: resumo.pagos,                      cor: 'text-emerald-700', bg: 'bg-emerald-50' },
            { label: 'Pendentes',          value: resumo.pendentes,                  cor: 'text-amber-700', bg: 'bg-amber-50'   },
            { label: 'Isentos',            value: resumo.isentos,                    cor: 'text-blue-700',  bg: 'bg-blue-50'    },
            { label: 'Cancelados',         value: resumo.cancelados,                 cor: 'text-red-700',   bg: 'bg-red-50'     },
            { label: 'Check-ins',          value: `${resumo.checkins} / ${resumo.total}`, cor: 'text-purple-700', bg: 'bg-purple-50' },
            { label: 'Etiquetas Impressas',value: resumo.etiquetas,                  cor: 'text-teal-700',  bg: 'bg-teal-50'    },
            { label: 'Hospedagem',         value: resumo.hospedagem,                 cor: 'text-sky-700',   bg: 'bg-sky-50'     },
            { label: 'Alimentação',        value: resumo.alimentacao,                cor: 'text-orange-700',bg: 'bg-orange-50'  },
            { label: 'Brindes',            value: resumo.brindes,                    cor: 'text-yellow-700',bg: 'bg-yellow-50'  },
            ...(podeVerFinanceiro ? [{ label: 'Valor Arrecadado', value: fmtMoeda(resumo.valor), cor: 'text-green-800', bg: 'bg-green-50' }] : []),
          ].map(({ label, value, cor, bg }) => (
            <div key={label} className={`${bg} rounded-xl border border-gray-100 shadow-sm p-4`}>
              <p className={`text-2xl font-black ${cor}`}>{value}</p>
              <p className="text-xs text-gray-500 mt-1">{label}</p>
            </div>
          ))}
        </div>
      )}

      {/* POR SUPERVISÃO */}
      {relTipo === 'supervisao' && (
        porSup.length === 0 ? <EmptyState icon="🏛️" title="Sem dados" desc="Nenhum inscrito com os filtros aplicados." /> : (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <table className="w-full">
              <thead><tr>
                <th className={thCls}>Supervisão</th>
                <th className={`${thCls} text-right`}>Total</th>
                <th className={`${thCls} text-right`}>Pagos</th>
                <th className={`${thCls} text-right`}>Pendentes</th>
                <th className={`${thCls} text-right`}>Isentos</th>
                <th className={`${thCls} text-right`}>Check-ins</th>
                {podeVerFinanceiro && <th className={`${thCls} text-right`}>Arrecadado</th>}
              </tr></thead>
              <tbody>
                {porSup.map(r => (
                  <tr key={r.nome} className="hover:bg-gray-50 transition">
                    <td className={`${tdCls} font-medium`}>{r.nome}</td>
                    <td className={tdNumCls}>{r.total}</td>
                    <td className={`${tdNumCls} text-emerald-700`}>{r.pagos}</td>
                    <td className={`${tdNumCls} text-amber-700`}>{r.pendentes}</td>
                    <td className={`${tdNumCls} text-blue-700`}>{r.isentos}</td>
                    <td className={`${tdNumCls} text-purple-700`}>{r.checkins}</td>
                    {podeVerFinanceiro && <td className={`${tdNumCls} text-green-700`}>{fmtMoeda(r.valor)}</td>}
                  </tr>
                ))}
                {/* Totais */}
                <tr className="bg-gray-50 font-bold border-t-2 border-gray-200">
                  <td className={`${tdCls} font-bold`}>TOTAL</td>
                  <td className={tdNumCls}>{porSup.reduce((s, r) => s + r.total, 0)}</td>
                  <td className={`${tdNumCls} text-emerald-700`}>{porSup.reduce((s, r) => s + r.pagos, 0)}</td>
                  <td className={`${tdNumCls} text-amber-700`}>{porSup.reduce((s, r) => s + r.pendentes, 0)}</td>
                  <td className={`${tdNumCls} text-blue-700`}>{porSup.reduce((s, r) => s + r.isentos, 0)}</td>
                  <td className={`${tdNumCls} text-purple-700`}>{porSup.reduce((s, r) => s + r.checkins, 0)}</td>
                  {podeVerFinanceiro && <td className={`${tdNumCls} text-green-700`}>{fmtMoeda(porSup.reduce((s, r) => s + r.valor, 0))}</td>}
                </tr>
              </tbody>
            </table>
          </div>
        )
      )}

      {/* POR CAMPO */}
      {relTipo === 'campo' && (
        porCampo.length === 0 ? <EmptyState icon="⛪" title="Sem dados" desc="Nenhum inscrito com os filtros aplicados." /> : (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <table className="w-full">
              <thead><tr>
                <th className={thCls}>Campo</th>
                <th className={thCls}>Supervisão</th>
                <th className={`${thCls} text-right`}>Total</th>
                <th className={`${thCls} text-right`}>Pagos</th>
                <th className={`${thCls} text-right`}>Pendentes</th>
                <th className={`${thCls} text-right`}>Check-ins</th>
                <th className={`${thCls} text-right`}>🛏</th>
                <th className={`${thCls} text-right`}>🍽</th>
              </tr></thead>
              <tbody>
                {porCampo.map(r => (
                  <tr key={r.nome} className="hover:bg-gray-50 transition">
                    <td className={`${tdCls} font-medium`}>{r.nome}</td>
                    <td className={`${tdCls} text-gray-500`}>{r.sup}</td>
                    <td className={tdNumCls}>{r.total}</td>
                    <td className={`${tdNumCls} text-emerald-700`}>{r.pagos}</td>
                    <td className={`${tdNumCls} text-amber-700`}>{r.pendentes}</td>
                    <td className={`${tdNumCls} text-purple-700`}>{r.checkins}</td>
                    <td className={`${tdNumCls} text-sky-700`}>{r.hosp}</td>
                    <td className={`${tdNumCls} text-orange-700`}>{r.alim}</td>
                  </tr>
                ))}
                <tr className="bg-gray-50 font-bold border-t-2 border-gray-200">
                  <td className={`${tdCls} font-bold`} colSpan={2}>TOTAL</td>
                  <td className={tdNumCls}>{porCampo.reduce((s, r) => s + r.total, 0)}</td>
                  <td className={`${tdNumCls} text-emerald-700`}>{porCampo.reduce((s, r) => s + r.pagos, 0)}</td>
                  <td className={`${tdNumCls} text-amber-700`}>{porCampo.reduce((s, r) => s + r.pendentes, 0)}</td>
                  <td className={`${tdNumCls} text-purple-700`}>{porCampo.reduce((s, r) => s + r.checkins, 0)}</td>
                  <td className={`${tdNumCls} text-sky-700`}>{porCampo.reduce((s, r) => s + r.hosp, 0)}</td>
                  <td className={`${tdNumCls} text-orange-700`}>{porCampo.reduce((s, r) => s + r.alim, 0)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )
      )}

      {/* POR TIPO DE INSCRIÇÃO */}
      {relTipo === 'tipo_inscricao' && (
        porTipo.length === 0 ? <EmptyState icon="🏷️" title="Sem dados" desc="Nenhum inscrito com os filtros aplicados." /> : (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <table className="w-full">
              <thead><tr>
                <th className={thCls}>Tipo de Inscrição</th>
                <th className={`${thCls} text-right`}>Total</th>
                <th className={`${thCls} text-right`}>Pagos</th>
                <th className={`${thCls} text-right`}>Pendentes</th>
                <th className={`${thCls} text-right`}>Isentos</th>
                <th className={`${thCls} text-right`}>Check-ins</th>
                {podeVerFinanceiro && <th className={`${thCls} text-right`}>Arrecadado</th>}
              </tr></thead>
              <tbody>
                {porTipo.map(r => (
                  <tr key={r.nome} className="hover:bg-gray-50 transition">
                    <td className={`${tdCls} font-medium`}>{r.nome}</td>
                    <td className={tdNumCls}>{r.total}</td>
                    <td className={`${tdNumCls} text-emerald-700`}>{r.pagos}</td>
                    <td className={`${tdNumCls} text-amber-700`}>{r.pendentes}</td>
                    <td className={`${tdNumCls} text-blue-700`}>{r.isentos}</td>
                    <td className={`${tdNumCls} text-purple-700`}>{r.checkins}</td>
                    {podeVerFinanceiro && <td className={`${tdNumCls} text-green-700`}>{fmtMoeda(r.valor)}</td>}
                  </tr>
                ))}
                {/* Totais */}
                <tr className="bg-gray-50 font-bold border-t-2 border-gray-200">
                  <td className={`${tdCls} font-bold`}>TOTAL</td>
                  <td className={tdNumCls}>{porTipo.reduce((s, r) => s + r.total, 0)}</td>
                  <td className={`${tdNumCls} text-emerald-700`}>{porTipo.reduce((s, r) => s + r.pagos, 0)}</td>
                  <td className={`${tdNumCls} text-amber-700`}>{porTipo.reduce((s, r) => s + r.pendentes, 0)}</td>
                  <td className={`${tdNumCls} text-blue-700`}>{porTipo.reduce((s, r) => s + r.isentos, 0)}</td>
                  <td className={`${tdNumCls} text-purple-700`}>{porTipo.reduce((s, r) => s + r.checkins, 0)}</td>
                  {podeVerFinanceiro && <td className={`${tdNumCls} text-green-700`}>{fmtMoeda(porTipo.reduce((s, r) => s + r.valor, 0))}</td>}
                </tr>
              </tbody>
            </table>
          </div>
        )
      )}

      {/* QUÓRUM MINISTERIAL OFICIAL (FONTE UNIFICADA — 3 CATEGORIAS OFICIAIS) */}
      {relTipo === 'quorum_ministerial' && (
        !quorumMinisterial ? (
          <EmptyState icon="🏛️" title="Carregando Quórum Ministerial" desc="Aguardando consolidação da fonte unificada oficial." />
        ) : (() => {
          const qm = quorumMinisterial;
          const plenDatas = qm.plenarias_datas ?? [];
          const itensMin = qm.tabela_ministerial;
          const itensNaoMin = qm.tabela.filter(it => !it.eh_ministerial);
          const sub = qm.destaques.subtotal_ministerial;
          return (
            <div className="space-y-4">
              {/* Cards das 3 Categorias Oficiais + Total Ministerial */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { label: 'Pastor Presidente', d: qm.destaques.pastores_presidentes, cls: 'bg-indigo-50 border-indigo-200 text-indigo-900' },
                  { label: 'Pastor Auxiliar', d: qm.destaques.pastores_auxiliares, cls: 'bg-blue-50 border-blue-200 text-blue-900' },
                  { label: 'Pastor Jubilado', d: qm.destaques.pastores_jubilados, cls: 'bg-emerald-50 border-emerald-200 text-emerald-900' },
                  { label: 'Total Ministerial (3 Cat.)', d: sub, cls: 'bg-[#0D2B4E] border-[#0D2B4E] text-white' },
                ].map(({ label, d, cls }) => (
                  <div key={label} className={`rounded-xl border shadow-sm p-4 ${cls}`}>
                    <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">{label}</p>
                    <p className="text-3xl font-black mt-1">{d.total}</p>
                    <p className="text-[11px] opacity-80 mt-1">
                      {d.diretos} diretos + {d.redistribuidos_apoio} apoio · {d.confirmados} cred. · {d.presentes} plen.
                    </p>
                  </div>
                ))}
              </div>

              {/* Tabela Oficial das 3 Categorias Ministeriais */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
                <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#0D2B4E]">Quórum Ministerial Oficial (Fonte Unificada)</h3>
                    <p className="text-xs text-gray-500">
                      Base efetivada (pagas, isentas e desconto integral) deduplicada logicamente · Pendentes desconsiderados: {qm.total_pendentes_desconsiderados} · Duplicidades deduplicadas: {qm.total_duplicidades_deduplicadas}
                    </p>
                  </div>
                </div>
                <table className="w-full min-w-[900px]">
                  <thead>
                    <tr>
                      <th className={thCls}>Categoria Ministerial Oficial</th>
                      <th className={`${thCls} text-right`}>Diretos</th>
                      <th className={`${thCls} text-right`}>Eq. Apoio (Excl.)</th>
                      <th className={`${thCls} text-right`}>Isentos / Desc. 100%</th>
                      <th className={`${thCls} text-right`}>Dup. Dedup.</th>
                      <th className={`${thCls} text-right`}>Únicos Efetivados</th>
                      <th className={`${thCls} text-right`}>Credenciados</th>
                      <th className={`${thCls} text-right`}>Pres. (≥1 Plen.)</th>
                      {plenDatas.map(d => (
                        <th key={d} className={`${thCls} text-right`}>Plen. {d.slice(8, 10)}/{d.slice(5, 7)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {itensMin.map(r => (
                      <tr key={r.categoria} className="hover:bg-gray-50 transition">
                        <td className={`${tdCls} font-bold text-[#0D2B4E]`}>{r.categoria}</td>
                        <td className={tdNumCls}>{r.inscritos_diretos}</td>
                        <td className={`${tdNumCls} text-amber-700 font-semibold`}>{r.redistribuidos_apoio > 0 ? `+${r.redistribuidos_apoio}` : '0'}</td>
                        <td className={`${tdNumCls} text-blue-700`}>{r.isentos_e_desconto_integral}</td>
                        <td className={`${tdNumCls} text-gray-500`}>{r.duplicidades_deduplicadas}</td>
                        <td className={`${tdNumCls} font-black text-[#0D2B4E]`}>{r.total_consolidado}</td>
                        <td className={`${tdNumCls} text-purple-700 font-semibold`}>{r.confirmados}</td>
                        <td className={`${tdNumCls} text-emerald-700 font-semibold`}>{r.presentes_plenaria}</td>
                        {plenDatas.map(d => (
                          <td key={d} className={tdNumCls}>{r.presentes_por_plenaria?.[d] ?? 0}</td>
                        ))}
                      </tr>
                    ))}
                    <tr className="bg-indigo-50/70 font-bold border-t-2 border-indigo-200">
                      <td className={`${tdCls} font-black text-[#0D2B4E]`}>TOTAL MINISTERIAL (3 CATEGORIAS)</td>
                      <td className={tdNumCls}>{sub.diretos}</td>
                      <td className={`${tdNumCls} text-amber-700`}>{sub.redistribuidos_apoio}</td>
                      <td className={`${tdNumCls} text-blue-700`}>{sub.isentos_e_desconto_integral}</td>
                      <td className={`${tdNumCls} text-gray-600`}>{sub.duplicidades_deduplicadas}</td>
                      <td className={`${tdNumCls} font-black text-[#0D2B4E]`}>{sub.total}</td>
                      <td className={`${tdNumCls} text-purple-700`}>{sub.confirmados}</td>
                      <td className={`${tdNumCls} text-emerald-700`}>{sub.presentes}</td>
                      {plenDatas.map(d => (
                        <td key={d} className={tdNumCls}>{sub.presentes_por_plenaria?.[d] ?? 0}</td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Demais Categorias Não Ministeriais (fora do Quórum Ministerial) */}
              {itensNaoMin.length > 0 && (
                <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-x-auto">
                  <div className="px-4 py-2.5 border-b border-gray-100">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500">
                      Demais Categorias do Evento (Não Compõem o Quórum Ministerial)
                    </h4>
                  </div>
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={thCls}>Categoria</th>
                        <th className={`${thCls} text-right`}>Diretos</th>
                        <th className={`${thCls} text-right`}>Apoio</th>
                        <th className={`${thCls} text-right`}>Únicos Efetivados</th>
                        <th className={`${thCls} text-right`}>Credenciados</th>
                        <th className={`${thCls} text-right`}>Pres. Plenária</th>
                      </tr>
                    </thead>
                    <tbody>
                      {itensNaoMin.map(r => (
                        <tr key={r.categoria} className="hover:bg-gray-50">
                          <td className={`${tdCls} font-medium text-gray-700`}>{r.categoria}</td>
                          <td className={tdNumCls}>{r.inscritos_diretos}</td>
                          <td className={tdNumCls}>{r.redistribuidos_apoio}</td>
                          <td className={`${tdNumCls} font-semibold`}>{r.total_consolidado}</td>
                          <td className={tdNumCls}>{r.confirmados}</td>
                          <td className={tdNumCls}>{r.presentes_plenaria}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Divergências Cadastrais Sinalizadas (sem alterar members) */}
              {qm.divergencias_cadastrais.length > 0 && (
                <details className="bg-amber-50/70 border border-amber-200 rounded-xl p-4">
                  <summary className="cursor-pointer text-xs font-bold text-amber-900 select-none">
                    ⚠️ Divergências Cadastrais e Duplicidades Sinalizadas para Conferência ({qm.divergencias_cadastrais.length})
                  </summary>
                  <p className="text-[11px] text-amber-800 mt-1 mb-3">
                    Sinalização exclusivamente analítica para auditoria da Secretaria. Nenhum registro de cadastro oficial (members), inscrição ou pagamento foi alterado.
                  </p>
                  <div className="overflow-x-auto bg-white rounded-lg border border-amber-200">
                    <table className="w-full text-xs">
                      <thead className="bg-amber-100/60 text-amber-950">
                        <tr>
                          <th className="px-3 py-2 text-left">Tipo</th>
                          <th className="px-3 py-2 text-left">Nome</th>
                          <th className="px-3 py-2 text-left">CPF</th>
                          <th className="px-3 py-2 text-left">Inscrição</th>
                          <th className="px-3 py-2 text-left">Quórum Atribuído</th>
                          <th className="px-3 py-2 text-left">Detalhe</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-100">
                        {qm.divergencias_cadastrais.map((div, idx) => (
                          <tr key={`${div.inscricao_id}-${div.tipo}-${idx}`}>
                            <td className="px-3 py-1.5 font-mono text-[10px] text-amber-900 whitespace-nowrap">{div.tipo}</td>
                            <td className="px-3 py-1.5 font-medium text-gray-800 whitespace-nowrap">{div.nome_inscrito}</td>
                            <td className="px-3 py-1.5 text-gray-500 whitespace-nowrap">{div.cpf_final ?? '—'}</td>
                            <td className="px-3 py-1.5 text-gray-600 whitespace-nowrap">{div.tipo_inscricao ?? '—'}</td>
                            <td className="px-3 py-1.5 font-semibold text-indigo-800 whitespace-nowrap">{div.categoria_atribuida ?? '—'}</td>
                            <td className="px-3 py-1.5 text-gray-600">{div.detalhe}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}

              <p className="text-[11px] text-gray-500 px-1">
                * Nota metodológica: Quórum composto exclusivamente pelas 3 categorias ministeriais oficiais (PASTOR PRESIDENTE, PASTOR AUXILIAR — incluindo Evangelistas enquadrados — e PASTOR JUBILADO). Os números refletem contagem fática de ministros únicos efetivados, credenciados e presentes por plenária, sem presumir elegibilidade estatutária para votação.
              </p>
            </div>
          );
        })()
      )}

      {/* HOSPEDAGEM */}
      {relTipo === 'hospedagem' && (() => {
        const lista = filtradas.filter(i => i.hospedagem);
        return lista.length === 0 ? <EmptyState icon="🛏️" title="Sem hospedagem" desc="Nenhum inscrito com hospedagem nos filtros aplicados." /> : (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <table className="w-full">
              <thead><tr>
                <th className={thCls}>Nome</th>
                <th className={thCls}>CPF</th>
                <th className={thCls}>WhatsApp</th>
                <th className={thCls}>Supervisão</th>
                <th className={thCls}>Campo</th>
                <th className={thCls}>Pagamento</th>
                <th className={`${thCls} text-center`}>Check-in</th>
              </tr></thead>
              <tbody>
                {lista.map(i => (
                  <tr key={i.id} className="hover:bg-gray-50 transition">
                    <td className={`${tdCls} font-medium`}>{i.nome_inscrito}</td>
                    <td className={tdCls}>{i.cpf ?? '-'}</td>
                    <td className={tdCls}>{i.whatsapp ?? '-'}</td>
                    <td className={tdCls}>{nomeSup(i.supervisao_id)}</td>
                    <td className={tdCls}>{nomeCampo(i.campo_id)}</td>
                    <td className={tdCls}>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${STATUS_PAG_CFG[i.status_pagamento]?.cls ?? ''}`}>
                        {STATUS_PAG_CFG[i.status_pagamento]?.label ?? i.status_pagamento}
                      </span>
                    </td>
                    <td className={`${tdCls} text-center`}>{i.checkin_realizado ? '✅' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })()}

      {/* ALIMENTAÇÃO */}
      {relTipo === 'alimentacao' && (() => {
        const lista = filtradas.filter(i => i.alimentacao);
        return lista.length === 0 ? <EmptyState icon="🍽️" title="Sem alimentação" desc="Nenhum inscrito com alimentação nos filtros aplicados." /> : (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <table className="w-full">
              <thead><tr>
                <th className={thCls}>Nome</th>
                <th className={thCls}>CPF</th>
                <th className={thCls}>WhatsApp</th>
                <th className={thCls}>Supervisão</th>
                <th className={thCls}>Campo</th>
                <th className={thCls}>Pagamento</th>
                <th className={`${thCls} text-center`}>Check-in</th>
              </tr></thead>
              <tbody>
                {lista.map(i => (
                  <tr key={i.id} className="hover:bg-gray-50 transition">
                    <td className={`${tdCls} font-medium`}>{i.nome_inscrito}</td>
                    <td className={tdCls}>{i.cpf ?? '-'}</td>
                    <td className={tdCls}>{i.whatsapp ?? '-'}</td>
                    <td className={tdCls}>{nomeSup(i.supervisao_id)}</td>
                    <td className={tdCls}>{nomeCampo(i.campo_id)}</td>
                    <td className={tdCls}>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${STATUS_PAG_CFG[i.status_pagamento]?.cls ?? ''}`}>
                        {STATUS_PAG_CFG[i.status_pagamento]?.label ?? i.status_pagamento}
                      </span>
                    </td>
                    <td className={`${tdCls} text-center`}>{i.checkin_realizado ? '✅' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })()}

      {/* LISTA DE PRESENÇA */}
      {relTipo === 'presenca' && (
        filtradas.length === 0 ? <EmptyState icon="📋" title="Sem inscritos" desc="Nenhum inscrito com os filtros aplicados." /> : (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <table className="w-full">
              <thead><tr>
                <th className={thCls}>#</th>
                <th className={thCls}>Nome</th>
                <th className={thCls}>CPF</th>
                <th className={thCls}>Supervisão</th>
                <th className={thCls}>Campo</th>
                <th className={`${thCls} text-center`}>Check-in</th>
                <th className={thCls}>Horário</th>
              </tr></thead>
              <tbody>
                {filtradas.map((i, idx) => (
                  <tr key={i.id} className="hover:bg-gray-50 transition">
                    <td className={`${tdCls} text-gray-400`}>{idx + 1}</td>
                    <td className={`${tdCls} font-medium`}>{i.nome_inscrito}</td>
                    <td className={tdCls}>{i.cpf ?? '-'}</td>
                    <td className={tdCls}>{nomeSup(i.supervisao_id)}</td>
                    <td className={tdCls}>{nomeCampo(i.campo_id)}</td>
                    <td className={`${tdCls} text-center`}>
                      {i.checkin_realizado
                        ? <span className="text-xs bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full font-semibold">Sim</span>
                        : <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">Não</span>}
                    </td>
                    <td className={`${tdCls} text-gray-500`}>{i.checkin_at ? fmtDT(i.checkin_at) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* FINANCEIRO */}
      {relTipo === 'financeiro' && podeVerFinanceiro && (
        filtradas.length === 0 ? <EmptyState icon="💳" title="Sem dados" desc="Nenhum inscrito com os filtros aplicados." /> : (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <table className="w-full">
              <thead><tr>
                <th className={thCls}>Nome</th>
                <th className={thCls}>CPF</th>
                <th className={`${thCls} text-right`}>Valor Pago</th>
                <th className={thCls}>Forma Pgto</th>
                <th className={thCls}>Status</th>
                <th className={thCls}>Inscrição</th>
              </tr></thead>
              <tbody>
                {filtradas.map(i => (
                  <tr key={i.id} className="hover:bg-gray-50 transition">
                    <td className={`${tdCls} font-medium`}>{i.nome_inscrito}</td>
                    <td className={tdCls}>{i.cpf ?? '-'}</td>
                    <td className={`${tdNumCls} ${i.status_pagamento === 'pago' ? 'text-emerald-700' : 'text-gray-500'}`}>
                      {(() => {
                        const val = i.lote_id ? (i.valor_final ?? i.valor_original ?? i.valor_pago ?? 0) : (i.valor_pago ?? i.valor_final ?? 0);
                        if (i.lote_id) {
                          return (
                            <div 
                              className="flex flex-col items-end text-right cursor-help" 
                              title={`Pago em lote\nLote: ${i.lote?.codigo || '—'}\nValor individual: ${val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}\nValor total do lote: ${(i.lote?.valor_total ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}\nQuantidade de inscrições: ${i.lote_id ? filtradas.filter(x => x.lote_id === i.lote_id).length : 0}`}
                            >
                              <span className="font-semibold text-emerald-700">{val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
                              <span className="text-[10px] text-gray-500 block">Pago em lote 🏷️</span>
                            </div>
                          );
                        }
                        return formatarValorUI(i, i.lote || null, i.lote_id ? filtradas.filter(o => o.lote_id === i.lote_id) : []);
                      })()}
                    </td>
                    <td className={`${tdCls} text-gray-500`}>
                      {i.lote_id ? (i.forma_pagamento ? (i.forma_pagamento.toLowerCase().includes('lote') ? i.forma_pagamento : `${i.forma_pagamento}/lote`) : 'ASAAS/lote') : (i.forma_pagamento ?? '-')}
                    </td>
                    <td className={tdCls}>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${STATUS_PAG_CFG[i.status_pagamento]?.cls ?? ''}`}>
                        {STATUS_PAG_CFG[i.status_pagamento]?.label ?? i.status_pagamento}
                      </span>
                    </td>
                    <td className={`${tdCls} text-gray-500`}>{fmtData(i.created_at.slice(0, 10))}</td>
                  </tr>
                ))}
                <tr className="bg-gray-50 font-bold border-t-2 border-gray-200">
                  <td className={`${tdCls} font-bold`} colSpan={2}>TOTAL ARRECADADO</td>
                  <td className={`${tdNumCls} text-emerald-700 font-bold`}>
                    {fmtMoeda(filtradas.filter(i => i.status_pagamento === 'pago').reduce((s, i) => {
                      const outras = i.lote_id ? filtradas.filter(o => o.lote_id === i.lote_id) : [];
                      return s + calcularValorFinanceiroInscricao(i, i.lote || null, outras);
                    }, 0))}
                  </td>
                  <td colSpan={3} />
                </tr>
              </tbody>
            </table>
          </div>
        )
      )}
      <ModalRelatorioExecutivoPDF
        eventoId={eventoId}
        isOpen={modalExecPdfOpen}
        onClose={() => setModalExecPdfOpen(false)}
      />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA FINANCEIRO
// ═══════════════════════════════════════════════════════════════
function TabFinanceiro({ inscricoes, loading, stats, supervisoes, campos, nomeSup, nomeCampo, supabase, eventoId, onRefresh, evento }: {
  inscricoes: Inscricao[]; loading: boolean;
  stats: { total: number; pagos: number; pendentes: number; isentos: number; arrecadado: number };
  supervisoes: Supervisao[]; campos: Campo[];
  nomeSup: (id: string | null) => string;
  nomeCampo: (id: string | null) => string;
  supabase: any;
  eventoId: string;
  onRefresh: () => void;
  evento: any;
}) {
  const [busca,       setBusca]       = useState('');
  const [filtroSup,   setFiltroSup]   = useState('');
  const [filtroCampo, setFiltroCampo] = useState('');
  const [filtroPag,   setFiltroPag]   = useState('');
  const [salvando,       setSalvando]       = useState<string | null>(null);
  const [confirmarIns,   setConfirmarIns]   = useState<Inscricao | null>(null);
  const [erroModal,      setErroModal]      = useState<string | null>(null);
  const [ordensComplementares, setOrdensComplementares] = useState<any[]>([]);
  const [carregandoOrdens, setCarregandoOrdens] = useState(false);
  const [modalConciliacaoOpen, setModalConciliacaoOpen] = useState(false);

  // Estados da sub-aba de Fechamentos de Caixa
  const [subTab, setSubTab] = useState<'transacoes' | 'fechamentos' | 'descontos'>('transacoes');
  const [autorizacoesDesconto, setAutorizacoesDesconto] = useState<any[]>([]);
  const [carregandoDescontos, setCarregandoDescontos] = useState(false);
  const [filtroStatusDesconto, setFiltroStatusDesconto] = useState<string>('todos');

  async function carregarAutorizacoesDesconto() {
    setCarregandoDescontos(true);
    try {
      const res = await fetch(`/api/eventos/${eventoId}/descontos?limit=200`);
      if (res.ok) {
        const json = await res.json();
        setAutorizacoesDesconto(json.autorizacoes || []);
      }
    } catch (e) {
      console.error('Erro ao buscar autorizações de desconto:', e);
    } finally {
      setCarregandoDescontos(false);
    }
  }
  const [sessoesCaixa, setSessoesCaixa] = useState<any[]>([]);
  const [carregandoSessoes, setCarregandoSessoes] = useState(false);

  async function carregarSessoesCaixa() {
    setCarregandoSessoes(true);
    try {
      const { data, error } = await supabase
        .from('evento_caixa_sessoes')
        .select('*')
        .eq('evento_id', eventoId)
        .in('status', ['aberto', 'fechado', 'conferido'])
        .order('created_at', { ascending: false });

      if (error) throw error;
      setSessoesCaixa(data || []);
    } catch (err) {
      console.error('Erro ao carregar sessões de caixa:', err);
    } finally {
      setCarregandoSessoes(false);
    }
  }

  useEffect(() => {
    if (subTab === 'descontos') {
      carregarAutorizacoesDesconto();
    }
    if (subTab === 'fechamentos' && supabase) {
      carregarSessoesCaixa();
    }
  }, [subTab, eventoId]);

  // Estados do Modal "Enviar Cobrança"
  const [enviarCobIns, setEnviarCobIns] = useState<Inscricao | null>(null);
  const [enviarCobLoading, setEnviarCobLoading] = useState(false);
  const [enviarCobErro, setEnviarCobErro] = useState<string | null>(null);
  const [enviarCobSucesso, setEnviarCobSucesso] = useState<string | null>(null);

  const fmtDataExibicao = (d: string | null) => {
    if (!d) return '';
    const parts = d.split('-');
    if (parts.length !== 3) return d;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  };

  async function handleEnviarCobranca() {
    if (!enviarCobIns) return;
    setEnviarCobLoading(true);
    setEnviarCobErro(null);
    setEnviarCobSucesso(null);
    try {
      const res = await fetch(`/api/eventos/${eventoId}/financeiro/enviar-cobranca`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ inscricao_id: enviarCobIns.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao enviar cobrança.');
      }
      if (data.emailWarning) {
        setEnviarCobSucesso(`Cobrança gerada (${data.tipo}), mas o e-mail não pôde ser enviado: ${data.message || ''}`);
      } else {
        setEnviarCobSucesso(`Cobrança enviada por e-mail com sucesso! Tipo: ${data.tipo === 'reutilizada' ? 'Reutilizada' : 'Gerada nova'}.`);
      }
      onRefresh();
    } catch (err: any) {
      setEnviarCobErro(err.message || 'Erro ao processar requisição.');
    } finally {
      setEnviarCobLoading(false);
    }
  }

  useEffect(() => {
    if (supabase && eventoId) {
      carregarOrdensComplementares();
    }
  }, [eventoId, inscricoes]);

  async function carregarOrdensComplementares() {
    setCarregandoOrdens(true);
    try {
      const { data, error } = await supabase
        .from('evento_ordens_pagamento')
        .select(`
          *,
          evento_inscricoes (
            id,
            nome_inscrito
          )
        `)
        .eq('evento_id', eventoId)
        .eq('tipo_ordem', 'complemento')
        .eq('status', 'pendente');

      if (!error && data) {
        setOrdensComplementares(data);
      }
    } catch (err) {
      console.error('Erro ao carregar ordens complementares:', err);
    } finally {
      setCarregandoOrdens(false);
    }
  }

  const camposFiltrados = useMemo(() =>
    filtroSup ? campos.filter(c => c.supervisao_id === filtroSup) : campos,
    [campos, filtroSup]
  );

  const filtradas = useMemo(() => {
    return inscricoes.filter(i => {
      const normBusca = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (busca && !normBusca(i.nome_inscrito).includes(normBusca(busca)) &&
          !matchCpf(i.cpf, busca) && !(i.whatsapp || '').includes(busca)) return false;
      if (filtroSup   && i.supervisao_id !== filtroSup)    return false;
      if (filtroCampo && i.campo_id      !== filtroCampo)  return false;
      if (filtroPag   && i.status_pagamento !== filtroPag) return false;
      return true;
    });
  }, [inscricoes, busca, filtroSup, filtroCampo, filtroPag]);

  async function confirmarBaixaManual() {
    if (!confirmarIns) return;
    const ins = confirmarIns;
    setSalvando(ins.id);
    setErroModal(null);
    try {
      const res = await fetch(`/api/eventos/inscricao/${ins.id}/baixa-manual`, { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setErroModal(body.error ?? res.statusText);
        return;
      }
      setConfirmarIns(null);
      onRefresh();
    } catch {
      setErroModal('Erro de conexão. Tente novamente.');
    } finally {
      setSalvando(null);
    }
  }

  if (loading) return <LoadingSkeleton />;

  return (
    <div>
      {/* Cards de resumo */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        {[
          { label: 'Total inscritos', value: stats.total,                    color: 'border-[#123b63]', text: 'text-[#123b63]' },
          { label: 'Pagos',           value: stats.pagos,                    color: 'border-emerald-500', text: 'text-emerald-700' },
          { label: 'Pendentes',       value: stats.pendentes,                color: 'border-yellow-500', text: 'text-yellow-700' },
          { label: 'Isentos',         value: stats.isentos,                  color: 'border-blue-500',   text: 'text-blue-700'   },
        ].map(c => (
          <div key={c.label} className={`bg-white rounded-xl p-4 shadow-sm border-l-4 ${c.color}`}>
            <p className="text-xs text-gray-500 mb-1">{c.label}</p>
            <p className={`text-2xl font-bold ${c.text}`}>{c.value}</p>
          </div>
        ))}
      </div>
      <div className="bg-white rounded-xl p-4 shadow-sm border-l-4 border-[#F39C12] mb-6">
        <p className="text-xs text-gray-500 mb-1">Total Arrecadado</p>
        <p className="text-3xl font-bold text-[#F39C12]">{fmtMoeda(stats.arrecadado)}</p>
      </div>

      {/* Seletor de Sub-abas */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-gray-200 mb-6 gap-4">
        <div className="flex gap-6">
          <button
            onClick={() => setSubTab('transacoes')}
            className={`pb-3 text-sm font-semibold border-b-2 transition ${
              subTab === 'transacoes' ? 'border-[#123b63] text-[#123b63]' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            💳 Transações / Inscrições
          </button>
          <button
            onClick={() => setSubTab('fechamentos')}
            className={`pb-3 text-sm font-semibold border-b-2 transition ${
              subTab === 'fechamentos' ? 'border-[#123b63] text-[#123b63]' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            🔒 Fechamentos de Caixa (Operadores)
          </button>
          <button
            onClick={() => setSubTab('descontos')}
            className={`pb-3 text-sm font-semibold border-b-2 transition ${
              subTab === 'descontos' ? 'border-purple-600 text-purple-700 font-bold' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            🛡️ Autorizações de Desconto
          </button>
        </div>

        <div className="pb-3 sm:pb-2">
          <button
            type="button"
            onClick={() => setModalConciliacaoOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-[#0D2B4E] text-white hover:bg-[#0a1e38] transition shadow-sm"
          >
            ⚖️ Conciliar pagamentos Asaas
          </button>
        </div>
      </div>

      {subTab === 'transacoes' && (
        <>
          {/* Tabela */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto">
            <div className="p-4 border-b border-gray-100 flex flex-wrap items-center gap-2">
              <input
            type="text" value={busca} onChange={e => setBusca(e.target.value)}
            placeholder="Buscar nome, CPF, WhatsApp..."
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white min-w-[200px] flex-1"
          />
          <select value={filtroSup} onChange={e => { setFiltroSup(e.target.value); setFiltroCampo(''); }}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white">
            <option value="">Todas supervisões</option>
            {supervisoes.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
          </select>
          <select value={filtroCampo} onChange={e => setFiltroCampo(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white">
            <option value="">Todos campos</option>
            {camposFiltrados.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <select value={filtroPag} onChange={e => setFiltroPag(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white">
            <option value="">Pagamento</option>
            <option value="pago">Pago</option>
            <option value="pendente">Pendente</option>
            <option value="isento">Isento</option>
            <option value="cancelado">Cancelado</option>
          </select>
          {(busca || filtroSup || filtroCampo || filtroPag) && (
            <button onClick={() => { setBusca(''); setFiltroSup(''); setFiltroCampo(''); setFiltroPag(''); }}
              className="text-sm text-gray-500 hover:text-gray-700 px-2 py-1.5 rounded border border-gray-300 bg-white">
              Limpar
            </button>
          )}
          <span className="text-xs text-gray-400 ml-1">{filtradas.length} resultado(s)</span>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50">
              {['Nome', 'Supervisão', 'Campo', 'Valor', 'Status', 'Forma Pagamento', 'Ações'].map(h => (
                <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-600 whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtradas.map(ins => {
              const pagCfg = STATUS_PAG_CFG[ins.status_pagamento] ?? STATUS_PAG_CFG.pendente;
              return (
                <tr key={ins.id} className="border-b border-gray-50 hover:bg-gray-50 transition">
                  <td className="px-4 py-3 font-medium text-gray-800 whitespace-nowrap">{ins.nome_inscrito}</td>
                  <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{nomeSup(ins.supervisao_id)}</td>
                  <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{nomeCampo(ins.campo_id)}</td>
                  <td className="px-4 py-3 font-medium text-gray-800 whitespace-nowrap">
                    {(() => {
                      const val = ins.lote_id ? (ins.valor_final ?? ins.valor_original ?? ins.valor_pago ?? 0) : (ins.valor_pago ?? ins.valor_final ?? 0);
                      if (ins.lote_id) {
                        return (
                          <div 
                            className="flex flex-col text-left cursor-help" 
                            title={`Pago em lote\nLote: ${ins.lote?.codigo || '—'}\nValor individual: ${val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}\nValor total do lote: ${(ins.lote?.valor_total ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}\nQuantidade de inscrições: ${ins.lote_id ? filtradas.filter(x => x.lote_id === ins.lote_id).length : 0}`}
                          >
                            <span className="font-semibold text-emerald-600">{val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
                            <span className="text-[10px] text-gray-500 block">Pago em lote 🏷️</span>
                          </div>
                        );
                      }
                      return formatarValorUI(ins, ins.lote || null, ins.lote_id ? filtradas.filter(o => o.lote_id === ins.lote_id) : []);
                    })()}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${pagCfg.cls}`}>{pagCfg.label}</span>
                  </td>
                  <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                    {ins.lote_id ? (ins.forma_pagamento ? (ins.forma_pagamento.toLowerCase().includes('lote') ? ins.forma_pagamento : `${ins.forma_pagamento}/lote`) : 'ASAAS/lote') : (ins.forma_pagamento || '-')}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex flex-wrap items-center gap-2 min-w-[140px] md:min-w-[180px]">
                      {ins.status_pagamento !== 'pago' && ins.status_pagamento !== 'isento' && (
                        <>
                          <button
                            onClick={() => { setErroModal(null); setConfirmarIns(ins); }}
                            disabled={salvando === ins.id}
                            title="Efetivar pagamento manual"
                            className="p-1.5 bg-emerald-100 text-emerald-700 hover:bg-emerald-200 rounded transition disabled:opacity-50 inline-flex items-center justify-center"
                          >
                            <DollarSign className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => { setEnviarCobErro(null); setEnviarCobSucesso(null); setEnviarCobIns(ins); }}
                            title="Enviar 2ª via por e-mail"
                            className="p-1.5 bg-blue-100 text-blue-700 hover:bg-blue-200 rounded transition inline-flex items-center justify-center"
                          >
                            <Mail className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      {ins.invoice_url && (
                        <>
                          <a
                            href={ins.invoice_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Abrir fatura"
                            className="p-1.5 bg-purple-100 text-purple-700 hover:bg-purple-200 rounded transition inline-flex items-center justify-center"
                          >
                            <Eye className="w-4 h-4" />
                          </a>
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(ins.invoice_url || '');
                              alert('Link da cobrança copiado com sucesso!');
                            }}
                            title="Copiar link da cobrança"
                            className="p-1.5 bg-amber-100 text-amber-700 hover:bg-amber-200 rounded transition inline-flex items-center justify-center"
                          >
                            <Link className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtradas.length === 0 && (
          <p className="text-sm text-gray-400 text-center py-8">Nenhum registro encontrado.</p>
        )}
      </div>

      {/* Modal de confirmação de baixa manual */}
      {confirmarIns && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm mx-4 overflow-hidden">
            {/* Cabeçalho */}
            <div className="bg-[#123b63] px-6 py-4 flex items-center gap-3">
              <span className="text-2xl">💳</span>
              <h2 className="text-white font-bold text-base">Confirmar Baixa Manual</h2>
            </div>
            {/* Corpo */}
            <div className="px-6 py-5">
              <p className="text-gray-600 text-sm mb-1">Você está confirmando pagamento para:</p>
              <p className="font-bold text-[#123b63] text-lg mb-1">{confirmarIns.nome_inscrito}</p>
              <div className="flex flex-wrap gap-2 mt-3 mb-1">
                <span className="text-xs px-2 py-1 bg-gray-100 text-gray-600 rounded-full">
                  {formatarValorUI(confirmarIns, confirmarIns.lote || null, confirmarIns.lote_id ? inscricoes.filter(o => o.lote_id === confirmarIns.lote_id) : [])}
                </span>
                {confirmarIns.forma_pagamento && (
                  <span className="text-xs px-2 py-1 bg-blue-50 text-blue-600 rounded-full capitalize">
                    {confirmarIns.forma_pagamento}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-400 mt-3">O status será alterado para <strong>Pago</strong>.</p>
              {erroModal && (
                <p className="mt-3 text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{erroModal}</p>
              )}
            </div>
            {/* Rodapé */}
            <div className="px-6 pb-5 flex gap-3 justify-end">
              <button
                onClick={() => { setConfirmarIns(null); setErroModal(null); }}
                disabled={salvando === confirmarIns.id}
                className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 transition disabled:opacity-50">
                Cancelar
              </button>
              <button
                onClick={confirmarBaixaManual}
                disabled={salvando === confirmarIns.id}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition disabled:opacity-50 flex items-center gap-2">
                {salvando === confirmarIns.id ? (
                  <><span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Salvando...</>
                ) : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Enviar Cobrança */}
      {enviarCobIns && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
            {/* Cabeçalho */}
            <div className="bg-[#123b63] px-6 py-4 flex items-center gap-3">
              <span className="text-xl">📧</span>
              <h2 className="text-white font-bold text-base">Enviar cobrança ao inscrito</h2>
            </div>
            {/* Corpo */}
            <div className="px-6 py-5">
              <div className="space-y-3 text-sm text-gray-700">
                <div>
                  <span className="block text-xs font-semibold text-gray-400 uppercase">Nome</span>
                  <span className="font-bold text-gray-950">{enviarCobIns.nome_inscrito}</span>
                </div>
                <div>
                  <span className="block text-xs font-semibold text-gray-400 uppercase">E-mail</span>
                  <span className="font-medium text-gray-900">{enviarCobIns.email || <em className="text-red-500 font-normal">Não cadastrado (obrigatório)</em>}</span>
                </div>
                <div>
                  <span className="block text-xs font-semibold text-gray-400 uppercase">Evento</span>
                  <span className="font-medium text-gray-900">{evento?.nome || '-'}</span>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <span className="block text-xs font-semibold text-gray-400 uppercase">Valor</span>
                    <span className="font-bold text-[#123b63]">
                      {formatarValorUI(enviarCobIns, enviarCobIns.lote || null, enviarCobIns.lote_id ? inscricoes.filter(o => o.lote_id === enviarCobIns.lote_id) : [])}
                    </span>
                  </div>
                  <div>
                    <span className="block text-xs font-semibold text-gray-400 uppercase">Status atual</span>
                    <span className="font-bold capitalize text-amber-600">{enviarCobIns.status_pagamento}</span>
                  </div>
                </div>
                {enviarCobIns.asaas_due_date && (
                  <div>
                    <span className="block text-xs font-semibold text-gray-400 uppercase">Vencimento atual</span>
                    <span className="font-medium text-gray-900">{fmtDataExibicao(enviarCobIns.asaas_due_date)}</span>
                  </div>
                )}
              </div>

              <div className="mt-5 p-3 bg-blue-50 border border-blue-105 rounded-lg text-xs text-blue-900 leading-relaxed">
                <strong>Mensagem informativa:</strong> O sistema reenviará a cobrança atual se ela ainda estiver válida. Caso esteja vencida, uma nova cobrança será gerada automaticamente.
              </div>

              {enviarCobErro && (
                <p className="mt-3 text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{enviarCobErro}</p>
              )}

              {enviarCobSucesso && (
                <p className="mt-3 text-xs text-emerald-600 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">{enviarCobSucesso}</p>
              )}
            </div>
            {/* Rodapé */}
            <div className="px-6 pb-5 flex gap-3 justify-end">
              <button
                onClick={() => { setEnviarCobIns(null); setEnviarCobErro(null); setEnviarCobSucesso(null); }}
                disabled={enviarCobLoading}
                className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 transition disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={handleEnviarCobranca}
                disabled={enviarCobLoading || !enviarCobIns.email}
                className="px-4 py-2 rounded-lg bg-[#123b63] text-white text-sm font-semibold hover:bg-[#0f3052] transition disabled:opacity-50 flex items-center gap-2"
              >
                {enviarCobLoading ? (
                  <><span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Enviando...</>
                ) : 'Enviar cobrança'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Seção de Cobranças Complementares Pendentes */}
      <div className="mt-8 bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="p-4 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
          <h3 className="font-bold text-[#123b63] text-sm flex items-center gap-2">
            <span>📨</span> Cobranças complementares pendentes
          </h3>
          <span className="text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-semibold">
            {ordensComplementares.length} pendente(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          {carregandoOrdens ? (
            <div className="p-6 text-center text-sm text-gray-500">
              <span className="animate-spin inline-block mr-2">⏳</span> Carregando cobranças complementares...
            </div>
          ) : ordensComplementares.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-6">Nenhuma cobrança complementar pendente encontrada.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/50">
                  <th className="text-left px-4 py-2 text-xs font-semibold text-gray-600">Inscrito</th>
                  <th className="text-left px-4 py-2 text-xs font-semibold text-gray-600">Valor</th>
                  <th className="text-left px-4 py-2 text-xs font-semibold text-gray-600">Status</th>
                  <th className="text-left px-4 py-2 text-xs font-semibold text-gray-600">Ações</th>
                </tr>
              </thead>
              <tbody>
                {ordensComplementares.map((ordem) => (
                  <tr key={ordem.id} className="border-b border-gray-50 hover:bg-gray-50 transition">
                    <td className="px-4 py-3 font-medium text-gray-800">
                      {ordem.evento_inscricoes?.nome_inscrito || 'Inscrito não identificado'}
                    </td>
                    <td className="px-4 py-3 text-gray-800 font-semibold">{fmtMoeda(ordem.valor)}</td>
                    <td className="px-4 py-3">
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
                        {ordem.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {ordem.invoice_url ? (
                        <a
                          href={ordem.invoice_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded transition"
                        >
                          🔗 Abrir Fatura
                        </a>
                      ) : (
                        <span className="text-xs text-gray-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      </>
      )}

      <ModalConciliacaoAsaas
        eventoId={eventoId}
        isOpen={modalConciliacaoOpen}
        onClose={() => setModalConciliacaoOpen(false)}
        onConcluido={() => {
          onRefresh();
          carregarOrdensComplementares();
        }}
      />

      {/* SE FOR TAB AUTORIZAÇÕES DE DESCONTO */}
      {subTab === 'descontos' && (() => {
        const filtrados = autorizacoesDesconto.filter(a => {
          if (filtroStatusDesconto !== 'todos' && a.status !== filtroStatusDesconto) return false;
          if (busca) {
            const b = busca.toLowerCase();
            return (a.nome_inscrito || '').toLowerCase().includes(b) ||
                   (a.operador_nome || '').toLowerCase().includes(b) ||
                   (a.supervisor_nome || '').toLowerCase().includes(b) ||
                   (a.modalidade_nome || '').toLowerCase().includes(b);
          }
          return true;
        });

        const totalDesconto = filtrados.reduce((acc, a) => acc + (a.status === 'autorizado' ? Number(a.valor_desconto || 0) : 0), 0);
        const totalFinal = filtrados.reduce((acc, a) => acc + (a.status === 'autorizado' ? Number(a.valor_final || 0) : Number(a.valor_original || 0)), 0);
        const totalUtilizados = filtrados.filter(a => a.utilizado).length;

        function imprimirRelatorioDescontos() {
          const win = window.open('', '_blank');
          if (!win) return;
          const rowsHtml = filtrados.map(a => `
            <tr>
              <td>${a.nome_inscrito}</td>
              <td>${a.modalidade_nome}</td>
              <td>${a.status.toUpperCase()}</td>
              <td style="text-align: right;">R$ ${Number(a.valor_original).toFixed(2)}</td>
              <td style="text-align: right; color: #16a34a; font-weight: bold;">R$ ${Number(a.valor_desconto).toFixed(2)}</td>
              <td style="text-align: right; font-weight: bold;">R$ ${Number(a.valor_final).toFixed(2)}</td>
              <td>${a.operador_nome || '-'}</td>
              <td>${a.supervisor_nome || '-'}</td>
              <td>${new Date(a.solicitado_em).toLocaleString('pt-BR')}</td>
              <td>${a.utilizado ? 'SIM' : 'NÃO'}</td>
            </tr>
          `).join('');

          win.document.write(`
            <!DOCTYPE html>
            <html>
              <head>
                <title>Relatório de Autorizações de Desconto — ${evento?.nome || 'Evento'}</title>
                <style>
                  body { font-family: sans-serif; font-size: 11px; padding: 20px; color: #111; }
                  h1 { font-size: 16px; margin-bottom: 4px; }
                  p { margin: 2px 0 16px 0; color: #666; font-size: 11px; }
                  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
                  th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; }
                  th { background: #f4f4f4; font-size: 10px; text-transform: uppercase; }
                  .totais { margin-top: 16px; font-size: 12px; font-weight: bold; }
                </style>
              </head>
              <body>
                <h1>Relatório de Autorizações de Desconto</h1>
                <p>Evento: ${evento?.nome || '-'} | Gerado em: ${new Date().toLocaleString('pt-BR')}</p>
                <table>
                  <thead>
                    <tr>
                      <th>Inscrito</th>
                      <th>Modalidade</th>
                      <th>Situação</th>
                      <th style="text-align: right;">Valor Orig.</th>
                      <th style="text-align: right;">Desconto</th>
                      <th style="text-align: right;">Valor Final</th>
                      <th>Operador</th>
                      <th>Supervisor</th>
                      <th>Data/Hora</th>
                      <th>Utilizado</th>
                    </tr>
                  </thead>
                  <tbody>${rowsHtml}</tbody>
                </table>
                <div class="totais">
                  Total de Solicitações: ${filtrados.length} | Desconto Total Concedido: R$ ${totalDesconto.toFixed(2)} | Inscrições Concluídas: ${totalUtilizados}
                </div>
                <script>window.print();</script>
              </body>
            </html>
          `);
          win.document.close();
        }

        return (
          <div className="space-y-4">
            {/* Cards de Resumo */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                <span className="text-xs text-gray-500 block">Total de Solicitações</span>
                <span className="text-xl font-bold text-gray-800">{filtrados.length}</span>
              </div>
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                <span className="text-xs text-gray-500 block">Descontos Autorizados</span>
                <span className="text-xl font-bold text-emerald-600">{fmtMoeda(totalDesconto)}</span>
              </div>
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                <span className="text-xs text-gray-500 block">Receita Final Efetiva</span>
                <span className="text-xl font-bold text-[#F39C12]">{fmtMoeda(totalFinal)}</span>
              </div>
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                <span className="text-xs text-gray-500 block">Utilizados na Inscrição</span>
                <span className="text-xl font-bold text-purple-600">{totalUtilizados} <span className="text-xs text-gray-400 font-normal">inscritos</span></span>
              </div>
            </div>

            {/* Barra de Filtros e Ações */}
            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <input
                  type="text"
                  value={busca}
                  onChange={e => setBusca(e.target.value)}
                  placeholder="Buscar por inscrito, modalidade ou operador..."
                  className="px-3 py-1.5 border border-gray-300 rounded-lg text-xs w-full sm:w-64 focus:outline-none focus:ring-1 focus:ring-purple-500"
                />
                <select
                  value={filtroStatusDesconto}
                  onChange={e => setFiltroStatusDesconto(e.target.value)}
                  className="px-3 py-1.5 border border-gray-300 rounded-lg text-xs bg-white text-gray-700"
                >
                  <option value="todos">Todos os Status</option>
                  <option value="pendente">Pendentes</option>
                  <option value="autorizado">Autorizados</option>
                  <option value="negado">Negados</option>
                  <option value="cancelado">Cancelados</option>
                </select>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                <a
                  href={`/eventos/${eventoId}/supervisor-descontos`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 bg-purple-50 text-purple-700 border border-purple-200 rounded-lg text-xs font-bold hover:bg-purple-100 transition flex items-center gap-1.5"
                >
                  <span>📱</span> Abrir Supervisor Mobile
                </a>
                <button
                  type="button"
                  onClick={imprimirRelatorioDescontos}
                  className="px-3 py-1.5 bg-[#123b63] text-white rounded-lg text-xs font-bold hover:bg-[#0d2b4e] transition flex items-center gap-1.5"
                >
                  <span>🖨️</span> Imprimir Relatório
                </button>
              </div>
            </div>

            {/* Tabela de Autorizações */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto">
              {carregandoDescontos ? (
                <div className="p-8 text-center text-sm text-gray-500">
                  <span className="animate-spin inline-block mr-2">⏳</span> Carregando autorizações de desconto...
                </div>
              ) : filtrados.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-8">Nenhuma autorização de desconto encontrada.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50 text-gray-600 font-semibold">
                      <th className="text-left px-3 py-2.5">Inscrito</th>
                      <th className="text-left px-3 py-2.5">Modalidade</th>
                      <th className="text-center px-3 py-2.5">Status</th>
                      <th className="text-right px-3 py-2.5">Valor Original</th>
                      <th className="text-right px-3 py-2.5">Desconto</th>
                      <th className="text-right px-3 py-2.5">Valor Final</th>
                      <th className="text-left px-3 py-2.5">Operador</th>
                      <th className="text-left px-3 py-2.5">Supervisor</th>
                      <th className="text-left px-3 py-2.5">Data / Hora</th>
                      <th className="text-center px-3 py-2.5">Efetivado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filtrados.map(item => (
                      <tr key={item.id} className="hover:bg-gray-50/80 transition">
                        <td className="px-3 py-2 font-bold text-gray-800 uppercase">{item.nome_inscrito}</td>
                        <td className="px-3 py-2 text-gray-600">{item.modalidade_nome}</td>
                        <td className="px-3 py-2 text-center">
                          <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] uppercase ${
                            item.status === 'pendente' ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                            item.status === 'autorizado' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' :
                            item.status === 'negado' ? 'bg-red-100 text-red-800 border border-red-300' :
                            'bg-gray-100 text-gray-600'
                          }`}>
                            {item.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-medium text-gray-700">{fmtMoeda(item.valor_original)}</td>
                        <td className="px-3 py-2 text-right font-bold text-emerald-600">
                          {item.status === 'autorizado' ? `−${fmtMoeda(item.valor_desconto)}` : '-'}
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-gray-900">
                          {item.status === 'autorizado' ? fmtMoeda(item.valor_final) : fmtMoeda(item.valor_original)}
                        </td>
                        <td className="px-3 py-2 text-gray-600">{item.operador_nome || '-'}</td>
                        <td className="px-3 py-2 text-gray-600">
                          <div>
                            <span className="font-semibold block">{item.supervisor_nome || '-'}</span>
                            {item.justificativa_supervisor && (
                              <span className="text-[10px] text-gray-400 block">{item.justificativa_supervisor}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                          {new Date(item.solicitado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ({new Date(item.solicitado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })})
                        </td>
                        <td className="px-3 py-2 text-center">
                          {item.utilizado ? (
                            <span className="text-emerald-600 font-bold text-xs" title="Inscrição finalizada com este desconto">✓ Sim</span>
                          ) : item.status === 'autorizado' ? (
                            <span className="text-amber-500 text-xs" title="Aguardando finalização pelo operador">Não</span>
                          ) : (
                            <span className="text-gray-400 text-xs">-</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        );
      })()}
      
{/* SE FOR TAB FECHAMENTOS */}
      {subTab === 'fechamentos' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto">
          {carregandoSessoes ? (
            <div className="p-8 text-center text-sm text-gray-500">
              <span className="animate-spin inline-block mr-2">⏳</span> Carregando fechamentos de caixa...
            </div>
          ) : sessoesCaixa.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">Nenhum fechamento de caixa registrado.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50">
                  {['Operador', 'Status', 'Abertura', 'Fechamento', 'Esperado', 'Informado', 'Divergência', 'Ações'].map(h => (
                    <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-600 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sessoesCaixa.map((sessao) => {
                  const dataAbertura = new Date(sessao.data_abertura).toLocaleString('pt-BR');
                  const dataFechamento = sessao.data_fechamento ? new Date(sessao.data_fechamento).toLocaleString('pt-BR') : 'Aberto';
                  
                  const isAberto = sessao.status === 'aberto';
                  const esperado = Number(sessao.saldo_dinheiro_esperado || 0);
                  const informado = sessao.saldo_dinheiro_informado !== null ? Number(sessao.saldo_dinheiro_informado) : null;
                  const divergente = sessao.divergencia_dinheiro !== null ? Number(sessao.divergencia_dinheiro) : null;

                  return (
                    <tr key={sessao.id} className="border-b border-gray-50 hover:bg-gray-50 transition text-xs">
                      <td className="px-4 py-3 font-semibold text-gray-800 whitespace-nowrap">{sessao.operador_nome}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isAberto ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">
                            🟢 Em Operação
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-800">
                            🔒 Fechado
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{dataAbertura}</td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{dataFechamento}</td>
                      <td className="px-4 py-3 font-medium text-gray-800 whitespace-nowrap">{fmtMoeda(esperado)}</td>
                      <td className="px-4 py-3 font-medium text-gray-800 whitespace-nowrap">
                        {informado !== null ? fmtMoeda(informado) : <span className="text-gray-400 font-normal italic">Não fechado</span>}
                      </td>
                      <td className="px-4 py-3 font-bold whitespace-nowrap">
                        {divergente !== null ? (
                          <span className={divergente < 0 ? 'text-red-600' : divergente > 0 ? 'text-emerald-600' : 'text-gray-500'}>
                            {divergente > 0 ? '+' : ''}{fmtMoeda(divergente)}
                          </span>
                        ) : (
                          <span className="text-gray-400 font-normal">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          onClick={() => window.open(`/eventos/${eventoId}/caixa/${sessao.id}/print`, '_blank')}
                          title={isAberto ? "Imprimir parcial do caixa" : "Re-imprimir fechamento de caixa"}
                          className={`px-3 py-1 font-semibold rounded text-xs transition inline-flex items-center gap-1 ${
                            isAberto ? 'bg-amber-100 text-amber-800 hover:bg-amber-200' : 'bg-blue-100 text-blue-700 hover:bg-blue-200'
                          }`}
                        >
                          🖨️ {isAberto ? 'Parcial' : 'Re-imprimir'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA EQUIPE
// ═══════════════════════════════════════════════════════════════
function TabEquipe({ eventoId, evento, equipe, supabase: _supabase, onRefresh }: {
  eventoId: string; evento: Evento; equipe: Equipe[];
  supabase: ReturnType<typeof createClient>;
  onRefresh: () => void;
}) {
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [funcao, setFuncao] = useState<'operador' | 'checkin' | 'checkin_refeitorio' | 'hospedagem' | 'checkin_hospedagem'>('checkin');
  const [localId, setLocalId] = useState<string>('');
  const [locais, setLocais] = useState<Array<{ id: string; nome: string; tipo: 'plenaria' | 'refeitorio'; ativo: boolean }>>([]);
  const [senha, setSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [acaoId, setAcaoId] = useState<string | null>(null);
  const [removerConfirm, setRemoverConfirm] = useState<Equipe | null>(null);
  const [removendo, setRemovendo] = useState(false);
  const [editando, setEditando] = useState<Equipe | null>(null);
  const [editNome, setEditNome] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editFuncao, setEditFuncao] = useState<'operador' | 'checkin' | 'checkin_refeitorio' | 'hospedagem' | 'checkin_hospedagem'>('checkin');
  const [editLocalId, setEditLocalId] = useState<string>('');
  const [editSenha, setEditSenha] = useState('');
  const [editConfirmarSenha, setEditConfirmarSenha] = useState('');
  const [resetando, setResetando] = useState<Equipe | null>(null);
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarNovaSenha, setConfirmarNovaSenha] = useState('');
  const [linkCopiado, setLinkCopiado] = useState<'operador' | 'checkin_credenciamento' | 'checkin_plenaria' | 'checkin_refeitorio' | 'hospedagem' | 'checkin_hospedagem' | null>(null);
  const [reenviandoId, setReenviandoId] = useState<string | null>(null);
  const timeoutsRef = useRef<number[]>([]);

  useEffect(() => () => {
    timeoutsRef.current.forEach(t => clearTimeout(t));
    timeoutsRef.current = [];
  }, []);

  const carregarLocais = useCallback(async () => {
    try {
      const res = await fetch(`/api/eventos/${eventoId}/locais-checkin`);
      if (res.ok) {
        const json = await res.json();
        setLocais(json.locais || []);
      }
    } catch {
      // Falha silenciosa no carregamento de locais auxiliares
    }
  }, [eventoId]);

  useEffect(() => {
    carregarLocais();
  }, [carregarLocais]);

  const scheduleClear = useCallback((fn: () => void, ms = 5000) => {
    const id = window.setTimeout(fn, ms);
    timeoutsRef.current.push(id);
  }, []);

  const mostrarErro = useCallback((msg: string) => {
    setErro(msg);
    setSucesso(null);
    scheduleClear(() => setErro(null));
  }, [scheduleClear]);

  const mostrarSucesso = useCallback((msg: string) => {
    setSucesso(msg);
    setErro(null);
    scheduleClear(() => setSucesso(null));
  }, [scheduleClear]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const operadorUrl = origin ? `${origin}/eventos/${eventoId}/operador` : `/eventos/${eventoId}/operador`;
  const checkinPlenariaUrl = origin ? `${origin}/eventos/${eventoId}/checkin/plenaria` : `/eventos/${eventoId}/checkin/plenaria`;
  const checkinRefeitorioUrl = origin ? `${origin}/eventos/${eventoId}/checkin/refeitorio` : `/eventos/${eventoId}/checkin/refeitorio`;
  const hospedagemUrl = origin ? `${origin}/eventos/${eventoId}/hospedagem` : `/eventos/${eventoId}/hospedagem`;
  const checkinHospedagemUrl = origin ? `${origin}/eventos/${eventoId}/hospedagem/mapa` : `/eventos/${eventoId}/hospedagem/mapa`;

  async function registrarCopiaLink(funcaoEquipe: 'operador' | 'checkin_credenciamento' | 'checkin_plenaria' | 'checkin_refeitorio' | 'hospedagem' | 'checkin_hospedagem', url: string) {
    try {
      await fetch('/api/v1/audit-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          acao: 'copiar_link_equipe',
          modulo: 'eventos',
          area: 'evento_equipe',
          tabela_afetada: 'evento_equipe',
          descricao: `Link de acesso da equipe copiado (${funcaoEquipe}).`,
          dados_novos: { eventoId, funcao: funcaoEquipe, url },
          status: 'sucesso',
        }),
      });
    } catch {
      // Auditoria nao deve bloquear a copia.
    }
  }

  async function copiarAcesso(funcaoEquipe: 'operador' | 'checkin_credenciamento' | 'checkin_plenaria' | 'checkin_refeitorio' | 'hospedagem' | 'checkin_hospedagem', url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopiado(funcaoEquipe);
      scheduleClear(() => setLinkCopiado(null), 2500);
      void registrarCopiaLink(funcaoEquipe, url);
    } catch {
      mostrarErro('Nao foi possivel copiar o link.');
    }
  }

  async function reenviarAcesso(eq: Equipe) {
    setReenviandoId(eq.id);
    setErro(null);
    setSucesso(null);
    try {
      const res = await fetch(`/api/eventos/${eventoId}/equipe/acesso`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ equipe_id: eq.id }),
      });
      const json = await res.json();
      if (!res.ok) {
        mostrarErro(json.error || 'Erro ao reenviar acesso.');
        return;
      }
      mostrarSucesso((eq.tipo === 'operador' || eq.tipo === 'hospedagem')
        ? 'Acesso reenviado. A senha antiga nao foi exibida; redefina se necessario.'
        : 'Acesso sem senha reenviado por e-mail.');
    } catch {
      mostrarErro('Erro ao reenviar acesso.');
    } finally {
      setReenviandoId(null);
    }
  }

  if (evento.status === 'realizado' || evento.status === 'cancelado') {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-8 text-center max-w-md mx-auto">
        <span className="text-4xl mb-4 block">🔒</span>
        <p className="font-bold text-amber-800">Acesso encerrado</p>
        <p className="text-sm text-amber-600 mt-1">Evento finalizado. Acesso da equipe foi encerrado.</p>
      </div>
    );
  }

  async function adicionar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    if (!nome.trim()) return mostrarErro('Nome obrigatorio.');
    if (!email.trim()) return mostrarErro('E-mail obrigatorio.');
    if (funcao === 'operador' || funcao === 'hospedagem') {
      if (senha.length < 8) return mostrarErro('Senha deve ter no minimo 8 caracteres.');
      if (senha !== confirmarSenha) return mostrarErro('As senhas nao coincidem.');
    }

    setSalvando(true);
    try {
      const res = await fetch(`/api/eventos/${eventoId}/equipe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: nome.trim(),
          email: email.trim(),
          funcao,
          local_id: (funcao === 'checkin' || funcao === 'checkin_refeitorio') && localId ? localId : null,
          senha: funcao === 'operador' || funcao === 'hospedagem' ? senha : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        mostrarErro((json.detail ? `${json.error}: ${json.detail}` : json.error) || 'Erro ao cadastrar membro.');
        return;
      }
      setNome('');
      setEmail('');
      setFuncao('checkin');
      setLocalId('');
      setSenha('');
      setConfirmarSenha('');
      onRefresh();
      mostrarSucesso(json.email_enviado === false
        ? 'Membro cadastrado, mas o e-mail de acesso nao foi enviado.'
        : 'Membro cadastrado e e-mail de acesso enviado.');
    } catch {
      mostrarErro('Erro ao cadastrar membro.');
    } finally {
      setSalvando(false);
    }
  }

  function abrirEdicao(eq: Equipe) {
    setEditando(eq);
    setEditNome(eq.nome || '');
    setEditEmail(eq.email);
    setEditFuncao(eq.tipo);
    setEditLocalId(eq.local_id || '');
    setEditSenha('');
    setEditConfirmarSenha('');
  }

  async function salvarEdicao(e: React.FormEvent) {
    e.preventDefault();
    if (!editando) return;
    setErro(null);
    setSucesso(null);

    if (!editNome.trim()) return mostrarErro('Nome obrigatorio.');
    if (!editEmail.trim()) return mostrarErro('E-mail obrigatorio.');

    const mudandoParaFuncaoComSenha =
      (editando.tipo !== 'operador' && editFuncao === 'operador')
      || (editando.tipo !== 'hospedagem' && editFuncao === 'hospedagem');
    if (mudandoParaFuncaoComSenha && editSenha.length < 8) {
      return mostrarErro('Defina uma senha com no minimo 8 caracteres.');
    }
    if (editSenha && editSenha.length < 8) {
      return mostrarErro('Senha deve ter no minimo 8 caracteres.');
    }
    if (editSenha && editSenha !== editConfirmarSenha) {
      return mostrarErro('As senhas nao coincidem.');
    }

    setSalvando(true);
    try {
      const res = await fetch(`/api/eventos/${eventoId}/equipe`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          equipe_id: editando.id,
          nome: editNome.trim(),
          email: editEmail.trim(),
          funcao: editFuncao,
          local_id: (editFuncao === 'checkin' || editFuncao === 'checkin_refeitorio') ? (editLocalId || null) : null,
          senha: editSenha || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        mostrarErro(json.error || 'Erro ao editar membro.');
        return;
      }
      onRefresh();
      setEditando(null);
      mostrarSucesso('Dados atualizados com sucesso.');
    } catch {
      mostrarErro('Erro ao editar membro.');
    } finally {
      setSalvando(false);
    }
  }

  async function alterarStatus(eq: Equipe, ativo: boolean) {
    setAcaoId(eq.id);
    setErro(null);
    setSucesso(null);
    try {
      const res = await fetch(`/api/eventos/${eventoId}/equipe`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ equipe_id: eq.id, ativo }),
      });
      const json = await res.json();
      if (!res.ok) {
        mostrarErro(json.error || 'Erro ao atualizar status.');
        return;
      }
      onRefresh();
      mostrarSucesso(ativo ? 'Membro reativado.' : 'Membro desativado.');
    } catch {
      mostrarErro('Erro ao atualizar status.');
    } finally {
      setAcaoId(null);
    }
  }

  async function removerConfirmado() {
    if (!removerConfirm) return;
    setRemovendo(true);
    try {
      const res = await fetch(`/api/eventos/${eventoId}/equipe`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ equipe_id: removerConfirm.id }),
      });
      const json = await res.json();
      if (!res.ok) {
        mostrarErro(json.error || 'Erro ao remover membro.');
        return;
      }
      onRefresh();
      setRemoverConfirm(null);
      mostrarSucesso('Membro removido.');
    } catch {
      mostrarErro('Erro ao remover membro.');
    } finally {
      setRemovendo(false);
    }
  }

  async function redefinirSenha(e: React.FormEvent) {
    e.preventDefault();
    if (!resetando) return;
    setErro(null);
    setSucesso(null);
    if (novaSenha.length < 8) return mostrarErro('Senha deve ter no minimo 8 caracteres.');
    if (novaSenha !== confirmarNovaSenha) return mostrarErro('As senhas nao coincidem.');

    setSalvando(true);
    try {
      const res = await fetch(`/api/eventos/${eventoId}/equipe/senha`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ equipe_id: resetando.id, senha: novaSenha }),
      });
      const json = await res.json();
      if (!res.ok) {
        mostrarErro(json.error || 'Erro ao redefinir senha.');
        return;
      }
      setResetando(null);
      setNovaSenha('');
      setConfirmarNovaSenha('');
      mostrarSucesso(json.email_enviado === false
        ? 'Senha atualizada, mas o e-mail de acesso nao foi enviado.'
        : 'Senha atualizada e e-mail de acesso enviado.');
    } catch {
      mostrarErro('Erro ao redefinir senha.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="max-w-5xl">
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-6">
        <h3 className="font-bold text-[#123b63] mb-1">Acessos da equipe</h3>
        <p className="text-xs text-gray-500 mb-4">
          Use estes links para repassar o acesso correto aos operadores e equipe de check-in.
        </p>
        <div className="grid gap-3">
          {([
            { key: 'operador' as const, titulo: 'Operador', url: operadorUrl, desc: 'Entra com e-mail e senha definidos pelo administrador.' },
            { key: 'supervisor_descontos' as any, titulo: 'Supervisor de Descontos (Mobile)', url: typeof window !== 'undefined' ? `${window.location.origin}/eventos/${eventoId}/supervisor-descontos` : `/eventos/${eventoId}/supervisor-descontos`, desc: 'Painel mobile para autorizar ou negar solicitações de desconto em tempo real.' },
            { key: 'checkin_plenaria' as const, titulo: 'Plenária', url: checkinPlenariaUrl, desc: 'Leitura de QR Code para presença em plenária.' },
            { key: 'checkin_refeitorio' as const, titulo: 'Refeitório', url: checkinRefeitorioUrl, desc: 'Leitura de QR Code para débito de refeições.' },
            ...(evento?.departamento === 'AGO' || (evento as any)?.formato === 'AGO' || evento?.permite_hospedagem ? [
              { key: 'hospedagem' as const, titulo: 'Hospedagem', url: hospedagemUrl, desc: 'Entra com e-mail e senha para operar somente a area de hospedagem.' },
              { key: 'checkin_hospedagem' as const, titulo: 'Check-in de Hospedagem', url: checkinHospedagemUrl, desc: 'Acessa com e-mail cadastrado para check-in/check-out de hospedagem.' }
            ] : [])
          ]).map(item => (
            <div key={item.key} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
              <div className="flex items-start justify-between gap-3 mb-2">
                <div>
                  <p className="text-sm font-bold text-gray-800">{item.titulo}</p>
                  <p className="text-xs text-gray-500">{item.desc}</p>
                </div>
                {linkCopiado === item.key && (
                  <span className="shrink-0 text-xs font-semibold text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-full">
                    Link copiado!
                  </span>
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  readOnly
                  value={item.url}
                  className="flex-1 min-w-0 border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-700 bg-white font-mono"
                />
                <button
                  type="button"
                  onClick={() => copiarAcesso(item.key, item.url)}
                  className="px-3 py-2 rounded-lg text-xs font-semibold bg-white border border-gray-200 text-gray-700 hover:bg-gray-100 transition"
                >
                  Copiar link
                </button>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-lg text-xs font-semibold bg-[#123b63] text-white hover:bg-[#0f2a45] transition text-center"
                >
                  Abrir
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Adicionar */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-6">
        <h3 className="font-bold text-[#123b63] mb-4">➕ Adicionar membro</h3>
        {erro && <div className="mb-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</div>}
        {sucesso && <div className="mb-3 text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{sucesso}</div>}
        <form onSubmit={adicionar} className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Nome</label>
            <input type="text" placeholder="Nome completo" value={nome}
              onChange={e => setNome(e.target.value)}
              className={inputCls} required />
          </div>
          <div>
            <label className={labelCls}>E-mail</label>
            <input type="email" placeholder="email@exemplo.com" value={email}
              onChange={e => setEmail(e.target.value)}
              className={inputCls} required />
          </div>
          <div>
            <label className={labelCls}>Funcao</label>
            <select value={funcao} onChange={e => {
              setFuncao(e.target.value as 'operador' | 'checkin' | 'checkin_refeitorio' | 'hospedagem' | 'checkin_hospedagem');
              setLocalId('');
            }}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white w-full">
              <option value="checkin">Check-in</option>
              <option value="checkin_refeitorio">Refeitório</option>
              <option value="checkin_hospedagem">Check-in de Hospedagem</option>
              <option value="hospedagem">Hospedagem</option>
              <option value="operador">Operador</option>
              <option value="supervisor_descontos">Supervisor de Descontos</option>
            </select>
          </div>

          {funcao === 'checkin' && (
            <div>
              <label className={labelCls}>Plenária de Atuação <span className="text-gray-400 font-normal">(Opcional)</span></label>
              <select
                value={localId}
                onChange={e => setLocalId(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white w-full">
                <option value="">Nenhuma / Sem vínculo inicial</option>
                {locais.filter(l => l.tipo === 'plenaria' && l.ativo).map(l => (
                  <option key={l.id} value={l.id}>{l.nome}</option>
                ))}
              </select>
              {locais.filter(l => l.tipo === 'plenaria' && l.ativo).length === 0 && (
                <p className="text-xs text-gray-400 mt-1">Nenhuma plenária ativa cadastrada neste evento.</p>
              )}
            </div>
          )}

          {funcao === 'checkin_refeitorio' && (
            <div>
              <label className={labelCls}>Restaurante / Refeitório <span className="text-gray-400 font-normal">(Opcional)</span></label>
              <select
                value={localId}
                onChange={e => setLocalId(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white w-full">
                <option value="">Nenhum / Sem vínculo inicial</option>
                {locais.filter(l => l.tipo === 'refeitorio' && l.ativo).map(l => (
                  <option key={l.id} value={l.id}>{l.nome}</option>
                ))}
              </select>
              {locais.filter(l => l.tipo === 'refeitorio' && l.ativo).length === 0 && (
                <p className="text-xs text-gray-400 mt-1">Nenhum restaurante ativo cadastrado neste evento.</p>
              )}
            </div>
          )}
          {(funcao === 'operador' || funcao === 'hospedagem') && (
            <div>
              <label className={labelCls}>Senha</label>
              <input type="password" value={senha}
                onChange={e => setSenha(e.target.value)}
                className={inputCls} placeholder="Minimo 8 caracteres" required />
            </div>
          )}
          {(funcao === 'operador' || funcao === 'hospedagem') && (
            <div className="sm:col-span-2">
              <label className={labelCls}>Confirmar senha</label>
              <input type="password" value={confirmarSenha}
                onChange={e => setConfirmarSenha(e.target.value)}
                className={inputCls} placeholder="Repita a senha" required />
            </div>
          )}
          <div className="sm:col-span-2">
            <button type="submit" disabled={salvando}
              className="bg-[#123b63] text-white px-5 py-2 rounded-lg text-sm font-semibold hover:bg-[#0f2a45] transition disabled:opacity-50">
              {salvando ? 'Salvando...' : 'Adicionar membro'}
            </button>
          </div>
        </form>
        <p className="mt-3 text-xs text-gray-500">
          O e-mail de acesso e enviado automaticamente apos o cadastro. Senhas de operador/hospedagem so aparecem no momento da criacao ou redefinicao.
        </p>
      </div>

      {/* Lista */}
      {equipe.length === 0 ? (
        <EmptyState icon="👤" title="Nenhum membro cadastrado" desc="Adicione membros para o evento acima." />
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50">
                {['Nome', 'E-mail', 'Funcao', 'Local Vinculado', 'Status', 'Ultimo acesso', 'Acoes'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-600">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {equipe.map(eq => (
                <tr key={eq.id} className="border-b border-gray-50 hover:bg-gray-50 transition">
                  <td className="px-4 py-3 text-gray-800">{eq.nome || '-'}</td>
                  <td className="px-4 py-3 text-gray-800">{eq.email}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${eq.tipo === 'operador' || eq.tipo === 'hospedagem' ? 'bg-[#123b63]/10 text-[#123b63]' : 'bg-gray-100 text-gray-600'}`}>
                      {eq.tipo === 'operador'
                        ? 'Operador'
                        : eq.tipo === 'checkin_refeitorio'
                          ? 'Refeitório'
                        : eq.tipo === 'hospedagem'
                          ? 'Hospedagem'
                          : eq.tipo === 'checkin_hospedagem'
                            ? 'Check-in Hospedagem'
                            : 'Check-in'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {eq.local_id ? (
                      (() => {
                        const loc = locais.find(l => l.id === eq.local_id);
                        if (!loc) return <span className="text-gray-400 text-xs">—</span>;
                        return (
                          <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded-md ${
                            loc.tipo === 'plenaria'
                              ? 'bg-blue-50 text-blue-800 border border-blue-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}>
                            <span>{loc.tipo === 'plenaria' ? '🏛️' : '🍽️'}</span>
                            <span className="truncate max-w-[150px]">{loc.nome}</span>
                            {!loc.ativo && <span className="text-[10px] text-red-500 font-bold">(inativo)</span>}
                          </span>
                        );
                      })()
                    ) : (
                      <span className="text-gray-400 text-xs">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${eq.ativo ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}>
                      {eq.ativo ? 'Ativo' : 'Inativo'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">
                    {eq.ultimo_acesso_em ? fmtDT(eq.ultimo_acesso_em) : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1 items-center">
                      <button
                        onClick={() => abrirEdicao(eq)}
                        title="Editar membro"
                        className="p-1.5 rounded-lg bg-sky-100 text-sky-700 hover:bg-sky-200 transition">
                        <Pencil size={14} />
                      </button>
                      {(eq.tipo === 'operador' || eq.tipo === 'hospedagem') && (
                        <button
                          onClick={() => { setResetando(eq); setNovaSenha(''); setConfirmarNovaSenha(''); }}
                          title="Redefinir senha"
                          className="p-1.5 rounded-lg bg-amber-100 text-amber-700 hover:bg-amber-200 transition">
                          <KeyRound size={14} />
                        </button>
                      )}
                      <button
                        onClick={() => reenviarAcesso(eq)}
                        disabled={reenviandoId === eq.id || !eq.ativo}
                        title={reenviandoId === eq.id ? 'Enviando...' : 'Reenviar acesso'}
                        className="p-1.5 rounded-lg bg-emerald-100 text-emerald-700 hover:bg-emerald-200 transition disabled:opacity-50">
                        <Mail size={14} />
                      </button>
                      <button
                        onClick={() => alterarStatus(eq, !eq.ativo)}
                        disabled={acaoId === eq.id}
                        title={eq.ativo ? 'Desativar' : 'Reativar'}
                        className="p-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200 transition disabled:opacity-50">
                        {eq.ativo ? <PowerOff size={14} /> : <Power size={14} className="text-emerald-600" />}
                      </button>
                      <button
                        onClick={() => setRemoverConfirm(eq)}
                        title="Remover membro"
                        className="p-1.5 rounded-lg bg-red-100 text-red-600 hover:bg-red-200 transition">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {removerConfirm && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setRemoverConfirm(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-3">
              <div>
                <h3 className="text-base font-bold text-[#123b63]">Remover membro</h3>
                <p className="text-xs text-gray-500 mt-1">Esta acao remove o acesso do membro.</p>
              </div>
              <button
                onClick={() => setRemoverConfirm(null)}
                className="text-gray-400 hover:text-gray-700 text-xl font-bold leading-none"
                aria-label="Fechar"
              >
                ×
              </button>
            </div>
            <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700">
              {removerConfirm.nome || removerConfirm.email}
            </div>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setRemoverConfirm(null)}
                className="flex-1 px-4 py-2 text-sm rounded-lg border border-gray-300 bg-gray-50 text-gray-700 hover:bg-gray-100 transition"
              >
                Cancelar
              </button>
              <button
                onClick={removerConfirmado}
                disabled={removendo}
                className="flex-1 px-4 py-2 text-sm rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 transition disabled:opacity-50"
              >
                {removendo ? 'Removendo...' : 'Remover'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editando && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setEditando(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-3">
              <div>
                <h3 className="text-base font-bold text-[#123b63]">Editar membro</h3>
                <p className="text-xs text-gray-500 mt-1">Atualize os dados do membro.</p>
              </div>
              <button
                onClick={() => setEditando(null)}
                className="text-gray-400 hover:text-gray-700 text-xl font-bold leading-none"
                aria-label="Fechar"
              >
                ×
              </button>
            </div>
            <form onSubmit={salvarEdicao} className="space-y-3">
              <div>
                <label className={labelCls}>Nome</label>
                <input
                  type="text"
                  value={editNome}
                  onChange={e => setEditNome(e.target.value)}
                  className={inputCls}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>E-mail</label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={e => setEditEmail(e.target.value)}
                  className={inputCls}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>Funcao</label>
                <select
                  value={editFuncao}
                  onChange={e => {
                    const novaFuncao = e.target.value as 'operador' | 'checkin' | 'checkin_refeitorio' | 'hospedagem' | 'checkin_hospedagem';
                    setEditFuncao(novaFuncao);
                    if (novaFuncao !== 'checkin' && novaFuncao !== 'checkin_refeitorio') {
                      setEditLocalId('');
                    }
                  }}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white w-full"
                >
                  <option value="checkin">Check-in</option>
                  <option value="checkin_refeitorio">Refeitório</option>
                  <option value="checkin_hospedagem">Check-in de Hospedagem</option>
                  <option value="hospedagem">Hospedagem</option>
                  <option value="operador">Operador</option>
              <option value="supervisor_descontos">Supervisor de Descontos</option>
                </select>
              </div>

              {editFuncao === 'checkin' && (
                <div>
                  <label className={labelCls}>Plenária de Atuação</label>
                  <select
                    value={editLocalId}
                    onChange={e => setEditLocalId(e.target.value)}
                    className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white w-full">
                    <option value="">Nenhuma / Desvincular plenária</option>
                    {locais.filter(l => l.tipo === 'plenaria' && (l.ativo || l.id === editLocalId)).map(l => (
                      <option key={l.id} value={l.id}>
                        {l.nome} {!l.ativo ? '(Inativo)' : ''}
                      </option>
                    ))}
                  </select>
                  {locais.filter(l => l.tipo === 'plenaria' && (l.ativo || l.id === editLocalId)).length === 0 && (
                    <p className="text-xs text-gray-400 mt-1">Nenhuma plenária disponível.</p>
                  )}
                </div>
              )}

              {editFuncao === 'checkin_refeitorio' && (
                <div>
                  <label className={labelCls}>Restaurante / Refeitório</label>
                  <select
                    value={editLocalId}
                    onChange={e => setEditLocalId(e.target.value)}
                    className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white w-full">
                    <option value="">Nenhum / Desvincular restaurante</option>
                    {locais.filter(l => l.tipo === 'refeitorio' && (l.ativo || l.id === editLocalId)).map(l => (
                      <option key={l.id} value={l.id}>
                        {l.nome} {!l.ativo ? '(Inativo)' : ''}
                      </option>
                    ))}
                  </select>
                  {locais.filter(l => l.tipo === 'refeitorio' && (l.ativo || l.id === editLocalId)).length === 0 && (
                    <p className="text-xs text-gray-400 mt-1">Nenhum restaurante disponível.</p>
                  )}
                </div>
              )}
              {(editFuncao === 'operador' || editFuncao === 'hospedagem') && (
                <div>
                  <label className={labelCls}>Nova senha (opcional)</label>
                  <input
                    type="password"
                    value={editSenha}
                    onChange={e => setEditSenha(e.target.value)}
                    className={inputCls}
                    placeholder="Minimo 8 caracteres"
                  />
                </div>
              )}
              {(editFuncao === 'operador' || editFuncao === 'hospedagem') && (
                <div>
                  <label className={labelCls}>Confirmar senha</label>
                  <input
                    type="password"
                    value={editConfirmarSenha}
                    onChange={e => setEditConfirmarSenha(e.target.value)}
                    className={inputCls}
                    placeholder="Repita a senha"
                  />
                </div>
              )}
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditando(null)}
                  className="flex-1 px-4 py-2 text-sm rounded-lg border border-gray-300 bg-gray-50 text-gray-700 hover:bg-gray-100 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 px-4 py-2 text-sm rounded-lg bg-[#123b63] text-white font-semibold hover:bg-[#0f2a45] transition disabled:opacity-50"
                >
                  {salvando ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resetando && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setResetando(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-3">
              <div>
                <h3 className="text-base font-bold text-[#123b63]">Redefinir senha</h3>
                <p className="text-xs text-gray-500 mt-1">Atualize a senha do membro da equipe.</p>
              </div>
              <button
                onClick={() => setResetando(null)}
                className="text-gray-400 hover:text-gray-700 text-xl font-bold leading-none"
                aria-label="Fechar"
              >
                ×
              </button>
            </div>
            <form onSubmit={redefinirSenha} className="space-y-3">
              <div>
                <label className={labelCls}>Nova senha</label>
                <input
                  type="password"
                  value={novaSenha}
                  onChange={e => setNovaSenha(e.target.value)}
                  className={inputCls}
                  placeholder="Minimo 8 caracteres"
                  required
                />
              </div>
              <div>
                <label className={labelCls}>Confirmar senha</label>
                <input
                  type="password"
                  value={confirmarNovaSenha}
                  onChange={e => setConfirmarNovaSenha(e.target.value)}
                  className={inputCls}
                  placeholder="Repita a senha"
                  required
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetando(null)}
                  className="flex-1 px-4 py-2 text-sm rounded-lg border border-gray-300 bg-gray-50 text-gray-700 hover:bg-gray-100 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 px-4 py-2 text-sm rounded-lg bg-[#123b63] text-white font-semibold hover:bg-[#0f2a45] transition disabled:opacity-50"
                >
                  {salvando ? 'Salvando...' : 'Atualizar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA CONFIGURAÇÕES
// ═══════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════
// ABA COMUNICAÇÃO
// ═══════════════════════════════════════════════════════════════
type Notificacao = {
  id: string;
  tipo: 'email' | 'whatsapp';
  status: 'pendente' | 'enviado' | 'erro';
  gatilho: string;
  assunto: string | null;
  mensagem: string;
  erro: string | null;
  enviado_em: string | null;
  created_at: string;
  inscricao_id: string;
  evento_inscricoes: { nome_inscrito: string; email: string | null; whatsapp: string | null };
};

const GATILHO_LABEL: Record<string, string> = {
  inscricao_criada:     '📋 Inscrição criada',
  pagamento_confirmado: '💳 Pagamento confirmado',
  checkin_realizado:    '✅ Check-in realizado',
  manual:               '✍️ Manual',
};

const STATUS_NOTIF_CFG = {
  pendente: { label: 'Pendente', cls: 'bg-yellow-100 text-yellow-700' },
  enviado:  { label: 'Enviado',  cls: 'bg-green-100  text-green-700'  },
  erro:     { label: 'Erro',     cls: 'bg-red-100    text-red-700'    },
};

function TabComunicacao({ eventoId, supabase }: { eventoId: string; supabase: ReturnType<typeof createClient> }) {
  const [notifs,       setNotifs]       = useState<Notificacao[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [filtroStatus, setFiltroStatus] = useState('');
  const [filtroTipo,   setFiltroTipo]   = useState('');
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [enviando,     setEnviando]     = useState<string | null>(null);
  const [enviandoLote, setEnviandoLote] = useState(false);
  const [preview,      setPreview]      = useState<Notificacao | null>(null);
  const [total,        setTotal]        = useState(0);
  const [page,         setPage]         = useState(1);
  const [loteResult,   setLoteResult]   = useState<{ enviados: number; erros: number } | null>(null);

  // Busca por inscrito
  const [buscaInscrito,   setBuscaInscrito]   = useState('');
  const [buscandoInscrito, setBuscandoInscrito] = useState(false);
  const [resultadosBusca,  setResultadosBusca]  = useState<{ id: string; nome_inscrito: string; cpf: string | null; email: string | null; whatsapp: string | null; status_pagamento: string }[]>([]);
  const [reenvioMsg,       setReenvioMsg]       = useState<string | null>(null);

  async function buscarInscrito() {
    if (!buscaInscrito.trim()) return;
    setBuscandoInscrito(true);
    setResultadosBusca([]);
    setReenvioMsg(null);

    const cpfVariants = getCpfSearchVariants(buscaInscrito);
    const orClauses = [
      `nome_inscrito.ilike.%${buscaInscrito}%`,
      `email.ilike.%${buscaInscrito}%`,
      `whatsapp.ilike.%${buscaInscrito}%`,
    ];
    for (const v of cpfVariants) {
      orClauses.push(`cpf.ilike.%${v}%`);
    }

    const { data } = await supabase
      .from('evento_inscricoes')
      .select('id,nome_inscrito,cpf,email,whatsapp,status_pagamento')
      .eq('evento_id', eventoId)
      .or(orClauses.join(','))
      .limit(10);
    setResultadosBusca((data ?? []) as typeof resultadosBusca);
    setBuscandoInscrito(false);
  }

  async function reenviarConfirmacao(ins: typeof resultadosBusca[number]) {
    setReenvioMsg(null);
    const res = await fetch(`/api/eventos/${eventoId}/notificacoes/reenviar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inscricao_id: ins.id }),
    });
    if (res.ok) {
      setReenvioMsg(`✅ Confirmação reenviada para ${ins.nome_inscrito}`);
    } else {
      setReenvioMsg(`❌ Erro ao reenviar para ${ins.nome_inscrito}`);
    }
  }

  const fetchNotifs = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), per_page: '50' });
    if (filtroStatus) params.set('status', filtroStatus);
    if (filtroTipo)   params.set('tipo',   filtroTipo);
    const res  = await fetch(`/api/eventos/${eventoId}/notificacoes?${params}`);
    const json = await res.json();
    setNotifs(json.notificacoes ?? []);
    setTotal(json.total ?? 0);
    setLoading(false);
  }, [eventoId, filtroStatus, filtroTipo, page]);

  useEffect(() => { fetchNotifs(); }, [fetchNotifs]);

  async function enviarUm(id: string) {
    setEnviando(id);
    try {
      await fetch(`/api/eventos/${eventoId}/notificacoes/${id}/enviar`, { method: 'POST' });
      await fetchNotifs();
    } finally {
      setEnviando(null);
    }
  }

  async function enviarLote() {
    if (selecionados.size === 0) return;
    setEnviandoLote(true);
    setLoteResult(null);
    const res  = await fetch(`/api/eventos/${eventoId}/notificacoes/enviar-lote`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ ids: [...selecionados] }),
    });
    const json = await res.json();
    setLoteResult({ enviados: json.enviados ?? 0, erros: json.erros ?? 0 });
    setSelecionados(new Set());
    await fetchNotifs();
    setEnviandoLote(false);
  }

  const toggleSelect = (id: string) =>
    setSelecionados(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () =>
    setSelecionados(s => s.size === notifs.length ? new Set() : new Set(notifs.map(n => n.id)));

  const statsCounts = useMemo(() => ({
    total:    total,
    pendente: notifs.filter(n => n.status === 'pendente').length,
    enviado:  notifs.filter(n => n.status === 'enviado').length,
    erro:     notifs.filter(n => n.status === 'erro').length,
  }), [notifs, total]);

  return (
    <div className="space-y-5">
      {/* Busca por inscrito */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h3 className="font-bold text-[#123b63] mb-3">🔍 Reenviar confirmação por inscrito</h3>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Nome, CPF, e-mail ou WhatsApp..."
            value={buscaInscrito}
            onChange={e => setBuscaInscrito(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && buscarInscrito()}
            className={inputCls + ' flex-1'}
          />
          <button
            onClick={buscarInscrito}
            disabled={buscandoInscrito}
            className="px-4 py-2 text-sm font-semibold bg-[#123b63] text-white rounded-lg hover:bg-[#0f2a45] transition disabled:opacity-50">
            {buscandoInscrito ? '⏳' : 'Buscar'}
          </button>
        </div>
        {reenvioMsg && (
          <p className={`mt-2 text-sm font-semibold ${reenvioMsg.startsWith('✅') ? 'text-emerald-700' : 'text-red-600'}`}>{reenvioMsg}</p>
        )}
        {resultadosBusca.length > 0 && (
          <div className="mt-3 space-y-2">
            {resultadosBusca.map(ins => (
              <div key={ins.id} className="flex items-center justify-between gap-3 border border-gray-100 rounded-lg px-4 py-2">
                <div>
                  <p className="text-sm font-medium text-gray-800">{ins.nome_inscrito}</p>
                  <p className="text-xs text-gray-500">{ins.cpf ?? ''} {ins.email ?? ''} {ins.whatsapp ?? ''}</p>
                </div>
                <button
                  onClick={() => reenviarConfirmacao(ins)}
                  className="text-xs px-3 py-1.5 bg-emerald-100 text-emerald-700 rounded font-semibold hover:bg-emerald-200 transition">
                  📤 Reenviar
                </button>
              </div>
            ))}
          </div>
        )}
        {!buscandoInscrito && buscaInscrito.trim() && resultadosBusca.length === 0 && (
          <p className="mt-2 text-sm text-gray-500">Nenhum inscrito encontrado.</p>
        )}
      </div>

      {/* Header com stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Total',    value: statsCounts.total,    color: 'text-[#123b63]' },
          { label: 'Enviados', value: statsCounts.enviado,  color: 'text-emerald-600' },
          { label: 'Pendentes',value: statsCounts.pendente, color: 'text-yellow-600' },
          { label: 'Erros',    value: statsCounts.erro,     color: 'text-red-600' },
        ].map(s => (
          <div key={s.label} className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 text-center">
            <p className="text-xs text-gray-400 mb-1">{s.label}</p>
            <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Aviso simulação */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-3 flex items-start gap-3">
        <span className="text-lg mt-0.5">⚠️</span>
        <div>
          <p className="text-sm font-semibold text-amber-800">Modo simulação ativo</p>
          <p className="text-xs text-amber-700 mt-0.5">E-mails e WhatsApp não são enviados de verdade ainda. Configure <code className="bg-amber-100 px-1 rounded">SIMULATE_EMAIL=false</code> e <code className="bg-amber-100 px-1 rounded">SIMULATE_WHATSAPP=false</code> nos services quando pronto.</p>
        </div>
      </div>

      {/* Filtros + ações em lote */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className={labelCls}>Status</label>
            <select className={inputCls + ' w-36'} value={filtroStatus} onChange={e => { setFiltroStatus(e.target.value); setPage(1); }}>
              <option value="">Todos</option>
              <option value="pendente">Pendente</option>
              <option value="enviado">Enviado</option>
              <option value="erro">Erro</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Tipo</label>
            <select className={inputCls + ' w-36'} value={filtroTipo} onChange={e => { setFiltroTipo(e.target.value); setPage(1); }}>
              <option value="">Todos</option>
              <option value="email">E-mail</option>
              <option value="whatsapp">WhatsApp</option>
            </select>
          </div>
          <button onClick={fetchNotifs} className="px-4 py-2 text-xs font-semibold bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition">
            🔄 Atualizar
          </button>
          {selecionados.size > 0 && (
            <button
              onClick={enviarLote}
              disabled={enviandoLote}
              className="ml-auto px-4 py-2 text-xs font-semibold bg-[#123b63] text-white rounded-lg hover:bg-[#0f2a45] transition disabled:opacity-50">
              {enviandoLote ? '⏳ Enviando…' : `📤 Enviar selecionados (${selecionados.size})`}
            </button>
          )}
        </div>

        {loteResult && (
          <div className={`mt-3 px-4 py-2 rounded-lg text-sm font-semibold ${loteResult.erros > 0 ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
            {loteResult.enviados} enviados · {loteResult.erros} erros
          </div>
        )}
      </div>

      {/* Lista */}
      {loading ? (
        <LoadingSkeleton />
      ) : notifs.length === 0 ? (
        <EmptyState icon="📭" title="Nenhuma notificação" desc="As notificações são criadas automaticamente quando inscrições são realizadas." />
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          {/* Thead */}
          <div className="px-4 py-3 border-b border-gray-100 flex items-center gap-3 bg-gray-50">
            <input type="checkbox" checked={selecionados.size === notifs.length && notifs.length > 0}
              onChange={toggleAll} className="w-4 h-4 accent-[#123b63]" />
            <span className="text-xs font-semibold text-gray-500 flex-1">Destinatário / Gatilho</span>
            <span className="text-xs font-semibold text-gray-500 w-24 text-center">Tipo</span>
            <span className="text-xs font-semibold text-gray-500 w-24 text-center">Status</span>
            <span className="text-xs font-semibold text-gray-500 w-32 text-right">Ações</span>
          </div>

          {notifs.map(n => {
            const stCfg = STATUS_NOTIF_CFG[n.status] ?? STATUS_NOTIF_CFG.pendente;
            return (
              <div key={n.id} className="flex items-center gap-3 px-4 py-3 border-b border-gray-50 hover:bg-gray-50/50 transition last:border-0">
                <input type="checkbox" checked={selecionados.has(n.id)} onChange={() => toggleSelect(n.id)}
                  className="w-4 h-4 accent-[#123b63] flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-gray-900 truncate">{n.evento_inscricoes.nome_inscrito}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{GATILHO_LABEL[n.gatilho] ?? n.gatilho}</p>
                  {n.assunto && <p className="text-xs text-gray-500 italic truncate mt-0.5">{n.assunto}</p>}
                  {n.erro && <p className="text-xs text-red-500 mt-0.5 truncate">⚠️ {n.erro}</p>}
                  {n.enviado_em && <p className="text-xs text-emerald-600 mt-0.5">✅ {fmtDT(n.enviado_em)}</p>}
                </div>
                <div className="w-24 text-center flex-shrink-0">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${n.tipo === 'email' ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {n.tipo === 'email' ? '✉️ E-mail' : '💬 WA'}
                  </span>
                </div>
                <div className="w-24 text-center flex-shrink-0">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${stCfg.cls}`}>{stCfg.label}</span>
                </div>
                <div className="w-32 flex justify-end gap-1.5 flex-shrink-0">
                  <button onClick={() => setPreview(n)}
                    className="text-xs px-2.5 py-1 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200 transition">
                    👁️
                  </button>
                  <button
                    onClick={() => enviarUm(n.id)}
                    disabled={enviando === n.id}
                    className="text-xs px-2.5 py-1 rounded-lg bg-[#123b63] text-white hover:bg-[#0f2a45] transition disabled:opacity-50">
                    {enviando === n.id ? '⏳' : '📤'}
                  </button>
                </div>
              </div>
            );
          })}

          {/* Paginação */}
          {total > 50 && (
            <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between">
              <p className="text-xs text-gray-400">{total} notificações no total</p>
              <div className="flex gap-2">
                <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
                  className="text-xs px-3 py-1 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-40 transition">← Anterior</button>
                <span className="text-xs text-gray-500 self-center">Página {page}</span>
                <button onClick={() => setPage(p => p + 1)} disabled={notifs.length < 50}
                  className="text-xs px-3 py-1 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-40 transition">Próxima →</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal preview da mensagem */}
      {preview && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setPreview(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-4">
              <div>
                <h3 className="font-bold text-[#123b63] text-base">👁️ Visualizar mensagem</h3>
                <p className="text-xs text-gray-500 mt-0.5">{preview.evento_inscricoes.nome_inscrito} · {GATILHO_LABEL[preview.gatilho]}</p>
              </div>
              <button onClick={() => setPreview(null)} className="text-gray-400 hover:text-gray-700 text-xl font-bold leading-none">×</button>
            </div>
            {preview.assunto && (
              <div className="bg-gray-50 rounded-lg px-4 py-2 mb-3">
                <p className="text-xs text-gray-400 mb-0.5 font-semibold">ASSUNTO</p>
                <p className="text-sm font-semibold text-gray-800">{preview.assunto}</p>
              </div>
            )}
            <div className="bg-[#0D2B4E]/5 rounded-xl p-4">
              <p className="text-xs text-gray-400 mb-2 font-semibold">MENSAGEM</p>
              <pre className="text-sm text-gray-700 whitespace-pre-wrap font-sans leading-relaxed">{preview.mensagem}</pre>
            </div>
            <div className="flex justify-between items-center mt-4">
              <p className="text-xs text-gray-400">Criado em {fmtDT(preview.created_at)}</p>
              <button
                onClick={() => { setPreview(null); enviarUm(preview.id); }}
                className="text-xs px-4 py-2 rounded-lg bg-[#123b63] text-white hover:bg-[#0f2a45] transition">
                📤 Enviar agora
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA CONFIGURAÇÕES
// ═══════════════════════════════════════════════════════════════
function TabConfiguracoes({ evento, nomeSup, nomeCampo, podeEditar }: {
  evento: Evento;
  nomeSup: (id: string | null) => string;
  nomeCampo: (id: string | null) => string;
  podeEditar: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  // ── Cupons ───────────────────────────────────────────────
  const [cupons, setCupons] = useState<any[]>([]);
  const [addCupom, setAddCupom] = useState({
    id: '',
    codigo: '',
    tipo_desconto: 'percentual',
    valor: '',
    limite_usos: '',
    validade_inicio: '',
    validade_fim: '',
    ativo: true,
    aplicar_todos_tipos: true,
    tipos_permitidos: [] as string[],
    observacoes: '',
  });
  const [addCupErro,    setAddCupErro]    = useState('');
  const [salvandoCup,   setSalvandoCup]   = useState(false);
  const [modoEdicaoCup, setModoEdicaoCup] = useState(false);

  const isAGO = evento.departamento === 'AGO';
  const confAgo = (evento as any)?.configuracoes_ago as Record<string, any> | null;

  const [usarTipos,     setUsarTipos]     = useState(evento?.usar_tipos_inscricao ?? false);
  const [salvandoFlag,  setSalvandoFlag]  = useState(false);
  const [tipos,         setTipos]         = useState<Array<{
    id?: string;
    nome: string;
    valor: string;
    inclui_alimentacao: boolean;
    inclui_hospedagem: boolean;
    cortesia?: boolean;
    limite_vagas?: number | null;
    quantidade_refeicoes?: number;
    administrativo?: boolean;
    ativo: boolean;
    ordem: number;
    desconto_codigo?: string;
    desconto_valor?: string;
    desconto_ativo?: boolean;
  }>>([]);
  const [loadingTipos,  setLoadingTipos]  = useState(true);
  const [erroTipos,     setErroTipos]     = useState<string | null>(null);
  const [salvandoTipos, setSalvandoTipos] = useState(false);
  const [tiposMsg,      setTiposMsg]      = useState('');

  // ── Alojamentos AGO ───────────────────────────────────────────
  type AlojCfg = { id: string; nome: string; publico: string; total_vagas: number; camas_inferiores: number; camas_superiores: number; ativo: boolean; vagas_livres?: number };
  const [alojamentos, setAlojamentos] = useState<AlojCfg[]>([]);

  // ── Página pública ─────────────────────────────────────────────
  const [copiado, setCopiado] = useState(false);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const urlPublica = origin ? `${origin}/inscricao/${evento.slug}` : `/inscricao/${evento.slug}`;
  const editarHref = `/eventos/${evento.id}/editar`;
  const handleEditar = () => router.push(editarHref);

  useEffect(() => {
    fetch(`/api/eventos/${evento.id}/cupons`)
      .then(r => r.json())
      .then(j => setCupons(j.cupons ?? []))
      .catch(() => {});

    setLoadingTipos(true);
    setErroTipos(null);
    fetch(`/api/eventos/${evento.id}/tipos-inscricao`)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(j => {
        const t = (j.tipos ?? []) as Array<{
          id?: string;
          nome: string;
          valor: number;
          inclui_alimentacao: boolean;
          inclui_hospedagem: boolean;
          cortesia?: boolean;
          limite_vagas?: number | null;
          quantidade_refeicoes?: number;
          administrativo?: boolean;
          ativo: boolean;
          ordem: number;
        }>;
        const descontosTipos = confAgo?.descontos_tipos || {};

        if (t.length > 0) {
          setTipos(t.map((x, i) => {
            const descInfo = descontosTipos[x.nome] || {};
            return {
              ...x,
              valor: String(x.valor ?? ''),
              ativo: x.ativo ?? true,
              inclui_alimentacao: !!x.inclui_alimentacao,
              inclui_hospedagem: !!x.inclui_hospedagem,
              cortesia: !!x.cortesia,
              limite_vagas: x.limite_vagas,
              quantidade_refeicoes: x.quantidade_refeicoes,
              administrativo: !!x.administrativo,
              ordem: x.ordem ?? (i + 1),
              desconto_codigo: descInfo.desconto_codigo || '',
              desconto_valor: descInfo.desconto_valor !== undefined ? String(descInfo.desconto_valor) : '',
              desconto_ativo: descInfo.desconto_ativo !== false,
            };
          }));
        } else {
          if (evento.departamento === 'AGO') {
            setTipos([]);
          } else {
            setTipos([
              { nome: 'Plenárias',                              valor: '', inclui_alimentacao: false, inclui_hospedagem: false, ativo: true, ordem: 1, desconto_codigo: '', desconto_valor: '', desconto_ativo: true },
              { nome: 'Plenárias + Alimentação',                valor: '', inclui_alimentacao: true,  inclui_hospedagem: false, ativo: true, ordem: 2, desconto_codigo: '', desconto_valor: '', desconto_ativo: true },
              { nome: 'Plenárias + Alimentação + Hospedagem',   valor: '', inclui_alimentacao: true,  inclui_hospedagem: true,  ativo: true, ordem: 3, desconto_codigo: '', desconto_valor: '', desconto_ativo: true },
            ]);
          }
        }
      })
      .catch(err => {
        setErroTipos(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        setLoadingTipos(false);
      });

    if (evento.departamento === 'AGO' && evento.permite_hospedagem) {
      fetch(`/api/eventos/${evento.id}/alojamentos`)
        .then(r => r.json())
        .then(j => setAlojamentos(j.alojamentos ?? []))
        .catch(() => {});
    }
  }, [evento.id, evento.departamento, evento.permite_hospedagem]);

  async function salvarTipos() {
    setSalvandoTipos(true); setTiposMsg('');
    const payload = tipos.map(t => ({ ...t, valor: parseFloat(t.valor) || 0 }));
    const res = await fetch(`/api/eventos/${evento.id}/tipos-inscricao`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipos: payload }),
    });

    if (res.ok) {
      // Salvar configurações de desconto por tipo no JSON configuracoes_ago do evento
      const descontosTiposNovos: Record<string, any> = {};
      tipos.forEach(t => {
        if (t.desconto_codigo && t.desconto_codigo.trim()) {
          descontosTiposNovos[t.nome] = {
            desconto_codigo: t.desconto_codigo.trim().toUpperCase(),
            desconto_valor: parseFloat(t.desconto_valor || '0') || 0,
            desconto_ativo: t.desconto_ativo !== false
          };
        }
      });

      const configOriginal = (evento as any)?.configuracoes_ago || {};
      const novoConfig = {
        ...configOriginal,
        descontos_tipos: descontosTiposNovos
      };

      const { error: updErr } = await supabase
        .from('eventos')
        .update({ configuracoes_ago: novoConfig })
        .eq('id', evento.id);

      if (!updErr) {
        (evento as any).configuracoes_ago = novoConfig;
      }
    }

    setSalvandoTipos(false);
    setTiposMsg(res.ok ? '✅ Tipos de inscrição salvos!' : '❌ Erro ao salvar.');
    setTimeout(() => setTiposMsg(''), 3000);
  }

  async function toggleUsarTipos(novoValor: boolean) {
    setSalvandoFlag(true);
    setUsarTipos(novoValor);
    await supabase.from('eventos').update({ usar_tipos_inscricao: novoValor }).eq('id', evento.id);
    setSalvandoFlag(false);
  }

  function resetCupomForm() {
    setAddCupom({
      id: '',
      codigo: '',
      tipo_desconto: 'percentual',
      valor: '',
      limite_usos: '',
      validade_inicio: '',
      validade_fim: '',
      ativo: true,
      aplicar_todos_tipos: true,
      tipos_permitidos: [],
      observacoes: '',
    });
    setAddCupErro('');
    setModoEdicaoCup(false);
  }

  async function salvarCupom() {
    setAddCupErro('');
    if (!addCupom.codigo.trim()) { setAddCupErro('Código é obrigatório.'); return; }
    const valorNum = parseFloat(addCupom.valor);
    if (isNaN(valorNum) || valorNum <= 0) { setAddCupErro('Valor deve ser maior que zero.'); return; }

    setSalvandoCup(true);
    const method = modoEdicaoCup ? 'PUT' : 'POST';
    const res = await fetch(`/api/eventos/${evento.id}/cupons`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: addCupom.id || undefined,
        codigo: addCupom.codigo.trim().toUpperCase(),
        tipo_desconto: addCupom.tipo_desconto,
        valor: valorNum,
        limite_usos: addCupom.limite_usos ? parseInt(addCupom.limite_usos) : null,
        validade_inicio: addCupom.validade_inicio ? new Date(addCupom.validade_inicio).toISOString() : null,
        validade_fim: addCupom.validade_fim ? new Date(addCupom.validade_fim).toISOString() : null,
        ativo: addCupom.ativo,
        aplicar_todos_tipos: addCupom.aplicar_todos_tipos,
        tipos_permitidos: addCupom.tipos_permitidos,
        observacoes: addCupom.observacoes,
      }),
    });
    const j = await res.json();
    setSalvandoCup(false);
    if (!res.ok) {
      setAddCupErro(j.error || 'Erro ao salvar cupom.');
      return;
    }
    resetCupomForm();
    fetch(`/api/eventos/${evento.id}/cupons`).then(r => r.json()).then(j2 => setCupons(j2.cupons ?? []));
  }

  function editarCupom(c: any) {
    setAddCupom({
      id: c.id,
      codigo: c.codigo,
      tipo_desconto: c.tipo_desconto,
      valor: String(c.valor),
      limite_usos: c.limite_usos ? String(c.limite_usos) : '',
      validade_inicio: c.validade_inicio ? new Date(c.validade_inicio).toISOString().slice(0, 16) : '',
      validade_fim: c.validade_fim ? new Date(c.validade_fim).toISOString().slice(0, 16) : '',
      ativo: c.ativo,
      aplicar_todos_tipos: c.aplicar_todos_tipos,
      tipos_permitidos: Array.isArray(c.tipos_permitidos) ? c.tipos_permitidos : [],
      observacoes: c.observacoes || '',
    });
    setAddCupErro('');
    setModoEdicaoCup(true);
  }

  async function toggleCupom(c: any) {
    await fetch(`/api/eventos/${evento.id}/cupons`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...c,
        ativo: !c.ativo
      }),
    });
    setCupons(prev => prev.map(x => x.id === c.id ? { ...x, ativo: !c.ativo } : x));
  }

  async function excluirCupom(id: string) {
    if (!confirm('Deseja realmente excluir este cupom?')) return;
    const res = await fetch(`/api/eventos/${evento.id}/cupons?id=${id}`, {
      method: 'DELETE'
    });
    if (res.ok) {
      fetch(`/api/eventos/${evento.id}/cupons`).then(r => r.json()).then(j2 => setCupons(j2.cupons ?? []));
    } else {
      const j = await res.json();
      alert(j.error || 'Erro ao excluir cupom.');
    }
  }

  function copiarLink() {
    navigator.clipboard.writeText(urlPublica).then(() => {
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    });
  }

  const STATUS_EV_LABEL: Record<string, string> = {
    programado: '🔵 Programado', realizado: '✅ Realizado', cancelado: '🔴 Cancelado',
  };
  const PUBLICO_LABEL: Record<string, string> = {
    feminino: '👩 Feminino', masculino_geral: '👨 Masculino (Geral)',
    presidentes: '👨 Presidentes', jubilados: '👨 Jubilados', misto: '👥 Misto',
  };
  const card = 'bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden';
  const hd   = 'px-6 py-4 border-b border-gray-100 flex items-center justify-between';
  const hdT  = 'font-bold text-[#123b63] text-sm';

  return (
    <div className="max-w-4xl mx-auto space-y-6">

      {/* ══ 1. DADOS DO EVENTO ══════════════════════════════════════ */}
      <div className={card}>
        <div className={hd}>
          <h3 className={hdT}>📋 Dados do Evento</h3>
          {podeEditar && (
            <button type="button" onClick={handleEditar}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 transition">
              ✏️ Editar
            </button>
          )}
        </div>
        <div className="p-6">
          {evento.banner_url && (
            <div className="mb-5 rounded-lg overflow-hidden border border-gray-100 h-36 bg-gray-50">
              <img src={evento.banner_url} alt={evento.nome} className="w-full h-full object-cover" />
            </div>
          )}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-4">
            {([
              ['Nome',         evento.nome],
              ['Departamento', evento.departamento],
              ['Status',       STATUS_EV_LABEL[evento.status] ?? evento.status],
              ['Inscrições',   evento.inscricoes_abertas ? '🟢 Abertas' : '🔴 Fechadas'],
              ['Data início',  fmtData(evento.data_inicio)],
              ['Data fim',     fmtData(evento.data_fim)],
              ['Local',        [evento.local, evento.cidade].filter(Boolean).join(' — ') || '—'],
              ['Supervisão',   nomeSup(evento.supervisao_id)],
              ['Campo',        nomeCampo(evento.campo_id)],
              ['Público-alvo', evento.publico_alvo || '—'],
            ] as [string,string][]).map(([label, val]) => (
              <div key={label}>
                <dt className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">{label}</dt>
                <dd className="text-sm text-gray-900 mt-0.5">{val}</dd>
              </div>
            ))}
          </dl>
          {evento.descricao && (
            <div className="mt-5 pt-4 border-t border-gray-100">
              <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Descrição</p>
              <p className="text-sm text-gray-700 leading-relaxed">{evento.descricao}</p>
            </div>
          )}
        </div>
      </div>

      {/* ══ 2. INSCRIÇÕES E VALORES ═════════════════════════════════ */}
      <div className={card}>
        <div className={hd}>
          <div className="flex items-center gap-2">
            <h3 className={hdT}>🎟️ Inscrições e Valores {isAGO ? '— Categorias Oficiais AGO' : ''}</h3>
            {isAGO && (
              <span className="text-[11px] font-semibold bg-blue-100 text-[#123b63] px-2 py-0.5 rounded-full">
                {tipos.length} categoria(s)
              </span>
            )}
          </div>
          {podeEditar && (
            <button type="button" onClick={handleEditar}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 transition">
              ✏️ {isAGO ? 'Editar Categorias na AGO' : 'Editar limites'}
            </button>
          )}
        </div>
        {isAGO ? (
          <div className="p-6 space-y-4">
            {loadingTipos ? (
              <div className="py-8 text-center text-sm text-gray-500 animate-pulse">
                Carregando categorias oficiais da AGO...
              </div>
            ) : erroTipos ? (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
                <p className="font-semibold">⚠️ Não foi possível carregar as categorias no momento:</p>
                <p className="text-xs mt-1 text-amber-700">{erroTipos}</p>
              </div>
            ) : tipos.length === 0 ? (
              <div className="p-6 text-center border-2 border-dashed border-gray-200 rounded-xl space-y-3">
                <p className="text-sm font-medium text-gray-600">Nenhuma categoria configurada para esta AGO no banco de dados.</p>
                {podeEditar && (
                  <button type="button" onClick={handleEditar}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#123b63] text-white text-xs font-semibold rounded-lg hover:bg-[#0f2a45] transition">
                    ✏️ Configurar Categorias Oficiais
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto border border-gray-100 rounded-xl shadow-xs">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-100 text-gray-600 font-semibold uppercase tracking-wider text-[10px]">
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Categoria</th>
                      <th className="px-4 py-3 text-right">Valor</th>
                      <th className="px-4 py-3 text-center">Alimentação</th>
                      <th className="px-4 py-3 text-center">Hospedagem</th>
                      <th className="px-4 py-3 text-right">Limite de Vagas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {tipos.map((cat, idx) => {
                      const valorNum = parseFloat(cat.valor) || 0;
                      return (
                        <tr key={cat.id || idx} className={`hover:bg-gray-50/80 transition ${!cat.ativo ? "opacity-50 bg-gray-50/50" : ""}`}>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${cat.ativo ? "bg-emerald-100 text-emerald-800" : "bg-gray-200 text-gray-600"}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${cat.ativo ? "bg-emerald-600" : "bg-gray-500"}`} />
                              {cat.ativo ? "Ativo" : "Inativo"}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-semibold text-gray-900 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{cat.nome}</span>
                              {cat.administrativo && (
                                <span className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-mono font-normal" title="Categoria administrativa gerenciada automaticamente">
                                  🔒 Automática
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {cat.cortesia ? (
                              <span className="font-semibold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 text-[11px]">
                                🎁 Cortesia
                              </span>
                            ) : valorNum === 0 && (cat.nome.toUpperCase().includes("CAMPO MISSION") || cat.nome.toUpperCase().includes("MISSIONÁRIO")) ? (
                              <span className="font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 text-[11px]" title="Valor especial definido nas regras de Campo Missionário">
                                🌐 Regra CM
                              </span>
                            ) : (
                              <span className="font-mono font-bold text-gray-900 text-xs">
                                R$ {valorNum.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center whitespace-nowrap">
                            {cat.inclui_alimentacao ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                                🍽️ {cat.quantidade_refeicoes ? `${cat.quantidade_refeicoes} ref.` : "Sim"}
                              </span>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center whitespace-nowrap">
                            {cat.inclui_hospedagem ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-sky-700 font-semibold bg-sky-50 px-2 py-0.5 rounded border border-sky-100">
                                🏨 Sim
                              </span>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap font-mono text-gray-700">
                            {cat.limite_vagas ? `${cat.limite_vagas} vagas` : <span className="text-gray-400 font-sans">Sem limite</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex items-center justify-between text-[11px] text-gray-500 pt-1">
              <span>* Categorias oficiais e valores consultados diretamente de <code>evento_tipos_inscricao</code>.</span>
              {podeEditar && (
                <button type="button" onClick={handleEditar} className="text-[#123b63] font-semibold hover:underline">
                  Alterar valores ou categorias na edição do evento →
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="p-6 space-y-5">
          {/* Toggle: valor único ou tipos de inscrição */}
          <div className="flex items-center justify-between gap-4 bg-gray-50 rounded-xl px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-gray-800">
                {usarTipos ? '🎫 Usando tipos de inscrição' : '💵 Valor único de inscrição'}
              </p>
              <p className="text-xs text-gray-400 mt-0.5">
                {usarTipos
                  ? 'Inscritos escolhem o tipo (Plenárias, Alimentação, Hospedagem).'
                  : 'Todos os inscritos pagam o mesmo valor base.'}
              </p>
            </div>
            {podeEditar && (
              <button
                onClick={() => toggleUsarTipos(!usarTipos)}
                disabled={salvandoFlag}
                className={`shrink-0 px-4 py-2 rounded-lg text-xs font-semibold transition ${usarTipos ? 'bg-[#123b63] text-white hover:bg-[#0f2a45]' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'} disabled:opacity-50`}
              >
                {salvandoFlag ? '...' : usarTipos ? '✓ Ativo' : 'Ativar tipos'}
              </button>
            )}
          </div>

          {/* Valor base (apenas quando NÃO usa tipos) */}
          {!usarTipos && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {([
                { label: 'Valor da inscrição', value: fmtMoeda(evento.valor_inscricao) },
                { label: 'Limite de vagas',    value: evento.limite_vagas ? String(evento.limite_vagas) : 'Ilimitado' },
                { label: 'Limite hospedagem',  value: evento.limite_hospedagem ? String(evento.limite_hospedagem) : 'Ilimitado' },
                { label: 'Limite brindes',     value: evento.limite_brindes ? String(evento.limite_brindes) : 'Ilimitado' },
              ] as {label:string;value:string}[]).map(item => (
                <div key={item.label} className="bg-gray-50 rounded-lg p-3">
                  <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">{item.label}</p>
                  <p className="text-sm font-bold text-gray-900 mt-0.5">{item.value}</p>
                </div>
              ))}
            </div>
          )}

          {/* Limites (apenas quando usa tipos) */}
          {usarTipos && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {([
                { label: 'Limite de vagas',   value: evento.limite_vagas ? String(evento.limite_vagas) : 'Ilimitado' },
                { label: 'Limite hospedagem', value: evento.limite_hospedagem ? String(evento.limite_hospedagem) : 'Ilimitado' },
                { label: 'Limite brindes',    value: evento.limite_brindes ? String(evento.limite_brindes) : 'Ilimitado' },
              ] as {label:string;value:string}[]).map(item => (
                <div key={item.label} className="bg-gray-50 rounded-lg p-3">
                  <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">{item.label}</p>
                  <p className="text-sm font-bold text-gray-900 mt-0.5">{item.value}</p>
                </div>
              ))}
            </div>
          )}

          {/* Serviços */}
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-2">Serviços incluídos</p>
            <div className="flex flex-wrap gap-2">
              {([
                { label: '🏨 Hospedagem',  ok: evento.permite_hospedagem },
                { label: '🍽️ Alimentação', ok: evento.permite_alimentacao },
                { label: '🎁 Brinde',      ok: evento.permite_brinde },
                { label: '🎓 Certificado', ok: evento.gerar_certificado },
              ] as {label:string;ok:boolean}[]).map(s => (
                <span key={s.label}
                  className={`text-xs font-semibold px-3 py-1 rounded-full ${s.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-400'}`}>
                  {s.ok ? s.label : `${s.label} (desativado)`}
                </span>
              ))}
            </div>
          </div>

          {/* Editor de tipos de inscrição */}
          {usarTipos && (
            <div>
              <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-3">Tipos de inscrição</p>
              <div className="space-y-2">
                {tipos.map((t, i) => (
                  <div key={i}
                    className={`border rounded-xl p-3 transition ${t.ativo ? 'border-gray-200 bg-white' : 'border-gray-100 bg-gray-50 opacity-60'}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Ativo */}
                      <label className="flex items-center gap-1 cursor-pointer shrink-0">
                        <input type="checkbox" checked={!!t.ativo}
                          onChange={e => setTipos(prev => prev.map((x, j) => j===i ? {...x, ativo: e.target.checked} : x))}
                          className="accent-[#123b63]" disabled={!podeEditar} />
                        <span className="text-xs font-semibold text-gray-600">Ativo</span>
                      </label>
                      {/* Nome */}
                      <input value={t.nome}
                        onChange={e => setTipos(prev => prev.map((x, j) => j===i ? {...x, nome: e.target.value} : x))}
                        className="flex-1 min-w-[160px] border border-gray-300 rounded-lg px-3 py-1.5 text-sm"
                        placeholder="Nome" disabled={!podeEditar || !t.ativo} />
                      {/* Valor */}
                      <div className="flex items-center gap-1 w-28">
                        <span className="text-xs text-gray-400 shrink-0">R$</span>
                        <input type="number" min="0" step="0.01" value={t.valor}
                          onChange={e => setTipos(prev => prev.map((x, j) => j===i ? {...x, valor: e.target.value} : x))}
                          className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                          placeholder="0.00" disabled={!podeEditar || !t.ativo} />
                      </div>
                      {/* Inclui Alimentação */}
                      <label className="flex items-center gap-1 cursor-pointer shrink-0">
                        <input type="checkbox" checked={!!t.inclui_alimentacao}
                          onChange={e => setTipos(prev => prev.map((x, j) => j===i ? {...x, inclui_alimentacao: e.target.checked} : x))}
                          className="accent-[#123b63]" disabled={!podeEditar || !t.ativo} />
                        <span className="text-xs text-gray-600">🍽️ Aliment.</span>
                      </label>
                      {/* Inclui Hospedagem */}
                      <label className="flex items-center gap-1 cursor-pointer shrink-0">
                        <input type="checkbox" checked={!!t.inclui_hospedagem}
                          onChange={e => setTipos(prev => prev.map((x, j) => j===i ? {...x, inclui_hospedagem: e.target.checked} : x))}
                          className="accent-[#123b63]" disabled={!podeEditar || !t.ativo} />
                        <span className="text-xs text-gray-600">🏨 Hosp.</span>
                      </label>
                      
                      {/* Desconto do Tipo de Inscrição */}
                      <div className="flex flex-wrap items-center gap-2 border-t sm:border-t-0 sm:border-l pt-2 sm:pt-0 sm:pl-3 border-gray-200 w-full sm:w-auto">
                        <div className="flex items-center gap-1 w-28">
                          <span className="text-[10px] font-bold text-gray-400 shrink-0">CUPOM</span>
                          <input type="text" value={t.desconto_codigo || ''}
                            onChange={e => setTipos(prev => prev.map((x, j) => j===i ? {...x, desconto_codigo: e.target.value.toUpperCase()} : x))}
                            className="w-full border border-gray-300 rounded-lg px-2 py-1 text-xs font-mono uppercase"
                            placeholder="PP50" disabled={!podeEditar || !t.ativo} />
                        </div>
                        <div className="flex items-center gap-1 w-24">
                          <span className="text-[10px] font-bold text-gray-400 shrink-0">R$ Desc</span>
                          <input type="number" min="0" step="0.01" value={t.desconto_valor || ''}
                            onChange={e => setTipos(prev => prev.map((x, j) => j===i ? {...x, desconto_valor: e.target.value} : x))}
                            className="w-full border border-gray-300 rounded-lg px-2 py-1 text-xs"
                            placeholder="0.00" disabled={!podeEditar || !t.ativo} />
                        </div>
                        <label className="flex items-center gap-1 cursor-pointer shrink-0">
                          <input type="checkbox" checked={t.desconto_ativo !== false}
                            onChange={e => setTipos(prev => prev.map((x, j) => j===i ? {...x, desconto_ativo: e.target.checked} : x))}
                            className="accent-[#123b63]" disabled={!podeEditar || !t.ativo} />
                          <span className="text-[10px] font-semibold text-gray-500">Ativo</span>
                        </label>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {podeEditar && (
                <div className="flex items-center gap-3 pt-3">
                  <button onClick={salvarTipos} disabled={salvandoTipos}
                    className="px-4 py-2 bg-[#123b63] text-white text-sm font-semibold rounded-lg hover:bg-[#0f2a45] disabled:opacity-50 transition">
                    {salvandoTipos ? 'Salvando...' : '💾 Salvar Tipos'}
                  </button>
                  {tiposMsg && <span className="text-sm font-medium">{tiposMsg}</span>}
                </div>
              )}
            </div>
          )}
          </div>
        )}
      </div>

      {/* ══ 4. CUPONS DE DESCONTO ════════════════════════════════════ */}
      <div className={card}>
        <div className={hd}>
          <h3 className={hdT}>🏷️ Cupons de Desconto</h3>
          <span className="text-xs text-gray-400">{cupons.filter(c => c.ativo).length} ativo(s)</span>
        </div>
        <div className="p-6">
          {cupons.length === 0 ? (
            <p className="text-sm text-gray-400 mb-4">Nenhum cupom criado ainda.</p>
          ) : (
            <div className="mb-5 overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="text-gray-500 border-b border-gray-100">
                    <th className="pb-2 font-semibold">Código</th>
                    <th className="pb-2 font-semibold">Tipo</th>
                    <th className="pb-2 font-semibold text-right">Valor</th>
                    <th className="pb-2 font-semibold text-right">Limite</th>
                    <th className="pb-2 font-semibold text-right">Usados</th>
                    <th className="pb-2 font-semibold">Validade</th>
                    <th className="pb-2 font-semibold text-center">Status</th>
                    <th className="pb-2 font-semibold text-center">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {cupons.map(c => (
                    <tr key={c.id}>
                      <td className="py-2 font-mono font-bold text-[#123b63]">{c.codigo}</td>
                      <td className="py-2">{c.tipo_desconto === 'percentual' ? 'Percentual' : 'Fixo'}</td>
                      <td className="py-2 text-right font-semibold">{c.tipo_desconto === 'percentual' ? `${c.valor}%` : fmtMoeda(c.valor)}</td>
                      <td className="py-2 text-right">{c.limite_usos ?? 'Ilimitado'}</td>
                      <td className="py-2 text-right">{c.usos_atuais}</td>
                      <td className="py-2 text-xs">
                        {c.validade_inicio || c.validade_fim ? (
                          <>
                            {c.validade_inicio ? `De ${new Date(c.validade_inicio).toLocaleDateString('pt-BR')}` : ''}
                            {c.validade_fim ? ` até ${new Date(c.validade_fim).toLocaleDateString('pt-BR')}` : ''}
                          </>
                        ) : 'Permanente'}
                      </td>
                      <td className="py-2 text-center">
                        <button onClick={() => toggleCupom(c)} disabled={!podeEditar}
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full transition ${c.ativo ? 'bg-emerald-100 text-emerald-700 hover:bg-red-100 hover:text-red-700' : 'bg-gray-100 text-gray-500 hover:bg-emerald-100 hover:text-emerald-700'}`}>
                          {c.ativo ? 'Ativo' : 'Inativo'}
                        </button>
                      </td>
                      <td className="py-2 text-center space-x-2">
                        <button onClick={() => editarCupom(c)} disabled={!podeEditar}
                          className="text-xs text-[#123b63] font-bold hover:underline">
                          ✏️ Editar
                        </button>
                        <button onClick={() => excluirCupom(c.id)} disabled={!podeEditar}
                          className="text-xs text-red-600 font-bold hover:underline">
                          ❌ Excluir
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {podeEditar && (
            <div className="border-t border-gray-100 pt-4 space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-bold text-gray-700">
                  {modoEdicaoCup ? '✏️ Editar cupom' : '➕ Criar novo cupom'}
                </p>
                {modoEdicaoCup && (
                  <button onClick={resetCupomForm} className="text-xs text-gray-500 font-semibold hover:underline">
                    Cancelar Edição
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {/* Código */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Código</label>
                  <input value={addCupom.codigo} onChange={e => setAddCupom(x => ({...x, codigo: e.target.value.toUpperCase()}))}
                    placeholder="CODIGO" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono uppercase" />
                </div>

                {/* Tipo de desconto */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Tipo de Desconto</label>
                  <div className="flex gap-4 mt-2">
                    <label className="flex items-center gap-1.5 text-xs text-gray-700 font-medium cursor-pointer">
                      <input type="radio" name="tipo_desconto" value="fixo" checked={addCupom.tipo_desconto === 'fixo'}
                        onChange={() => setAddCupom(x => ({...x, tipo_desconto: 'fixo'}))}
                        className="accent-[#123b63]" />
                      Valor Fixo (R$)
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-gray-700 font-medium cursor-pointer">
                      <input type="radio" name="tipo_desconto" value="percentual" checked={addCupom.tipo_desconto === 'percentual'}
                        onChange={() => setAddCupom(x => ({...x, tipo_desconto: 'percentual'}))}
                        className="accent-[#123b63]" />
                      Percentual (%)
                    </label>
                  </div>
                </div>

                {/* Valor */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Valor</label>
                  <input type="number" min="0" step="0.01" value={addCupom.valor}
                    onChange={e => setAddCupom(x => ({...x, valor: e.target.value}))}
                    placeholder={addCupom.tipo_desconto === 'percentual' ? 'Ex: 10 (%)' : 'Ex: 20.00'}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>

                {/* Limite de usos */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Quantidade máxima de usos</label>
                  <input type="number" min="1" step="1" value={addCupom.limite_usos}
                    onChange={e => setAddCupom(x => ({...x, limite_usos: e.target.value}))}
                    placeholder="Ilimitado se vazio"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>

                {/* Validade início */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Validade início</label>
                  <input type="datetime-local" value={addCupom.validade_inicio}
                    onChange={e => setAddCupom(x => ({...x, validade_inicio: e.target.value}))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>

                {/* Validade fim */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Validade fim</label>
                  <input type="datetime-local" value={addCupom.validade_fim}
                    onChange={e => setAddCupom(x => ({...x, validade_fim: e.target.value}))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
              </div>

              {/* Aplica para */}
              <div className="border border-gray-150 rounded-xl p-3 bg-gray-50/50">
                <label className="block text-xs font-semibold text-gray-500 mb-2">Aplica para</label>
                <div className="flex gap-4 mb-2">
                  <label className="flex items-center gap-1.5 text-xs text-gray-700 font-medium cursor-pointer">
                    <input type="checkbox" checked={addCupom.aplicar_todos_tipos}
                      onChange={e => setAddCupom(x => ({...x, aplicar_todos_tipos: e.target.checked}))}
                      className="rounded accent-[#123b63]" />
                    Todos os tipos
                  </label>
                </div>

                {!addCupom.aplicar_todos_tipos && (
                  <div className="mt-2 p-2 bg-white rounded-lg border border-gray-200 max-h-40 overflow-y-auto space-y-1.5">
                    {tipos.map(t => (
                      <label key={t.id} className="flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer">
                        <input type="checkbox"
                          checked={addCupom.tipos_permitidos.includes(t.id || '')}
                          onChange={() => {
                            const id = t.id || '';
                            const prev = addCupom.tipos_permitidos;
                            const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
                            setAddCupom(x => ({...x, tipos_permitidos: next}));
                          }}
                          className="rounded accent-[#123b63]"
                        />
                        <span>{t.nome} ({fmtMoeda(parseFloat(t.valor) || 0)})</span>
                      </label>
                    ))}
                    {tipos.length === 0 && <p className="text-xs text-gray-400">Nenhum tipo de inscrição configurado.</p>}
                  </div>
                )}
              </div>

              {/* Observações */}
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Observações internas</label>
                <input value={addCupom.observacoes} onChange={e => setAddCupom(x => ({...x, observacoes: e.target.value}))}
                  placeholder="Anotações internas..." className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
              </div>

              {/* Ativo */}
              <div className="flex items-center gap-2">
                <input type="checkbox" id="cupom_ativo" checked={addCupom.ativo}
                  onChange={e => setAddCupom(x => ({...x, ativo: e.target.checked}))}
                  className="rounded accent-[#123b63] cursor-pointer" />
                <label htmlFor="cupom_ativo" className="text-xs font-semibold text-gray-700 cursor-pointer">Ativo</label>
              </div>

              {addCupErro && <p className="text-red-600 text-xs">{addCupErro}</p>}

              <button onClick={salvarCupom} disabled={salvandoCup || !addCupom.codigo || !addCupom.valor}
                className="px-4 py-2 bg-[#F39C12] text-white text-sm font-semibold rounded-lg hover:bg-[#d68910] disabled:opacity-50 transition">
                {salvandoCup ? 'Salvando...' : (modoEdicaoCup ? '💾 Salvar Alterações' : '➕ Criar Cupom')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ══ 3. COMUNICAÇÃO ══════════════════════════════════════════ */}
      <div className={card}>
        <div className={hd}>
          <h3 className={hdT}>📣 Comunicação</h3>
          {podeEditar && (
            <button type="button" onClick={handleEditar}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 transition">
              ✏️ Editar
            </button>
          )}
        </div>
        <div className="p-6 space-y-5">
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Link do grupo WhatsApp</p>
            {evento.link_whatsapp ? (
              <div className="flex items-center gap-2 flex-wrap">
                <a href={evento.link_whatsapp} target="_blank" rel="noopener noreferrer"
                  className="text-sm text-[#123b63] underline break-all flex-1 min-w-0 truncate">{evento.link_whatsapp}</a>
                <button onClick={() => navigator.clipboard.writeText(evento.link_whatsapp!)}
                  className="flex-shrink-0 text-xs px-2.5 py-1 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200 transition">
                  📋 Copiar
                </button>
              </div>
            ) : (
              <p className="text-sm text-gray-400 italic">Não configurado
                {podeEditar && <button type="button" onClick={handleEditar} className="ml-2 text-[#123b63] underline">→ Editar</button>}
              </p>
            )}
          </div>
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Mensagem de confirmação</p>
            {evento.mensagem_confirmacao ? (
              <pre className="text-sm text-gray-700 bg-gray-50 rounded-lg p-4 whitespace-pre-wrap font-sans leading-relaxed border border-gray-200 max-h-40 overflow-y-auto">
                {evento.mensagem_confirmacao}
              </pre>
            ) : (
              <p className="text-sm text-gray-400 italic">Não configurada
                {podeEditar && <button type="button" onClick={handleEditar} className="ml-2 text-[#123b63] underline">→ Editar</button>}
              </p>
            )}
          </div>
          <div className="bg-gray-50 rounded-lg px-4 py-3 flex items-center justify-between">
            <p className="text-xs text-gray-600">Histórico de notificações enviadas (e-mail / WhatsApp)</p>
            <span className="text-xs text-gray-400 font-semibold">Aba 📣 Comunicação</span>
          </div>
        </div>
      </div>



      {/* ══ 5. CONFIGURAÇÕES ESPECÍFICAS AGO (condicional) ═════════ */}
      {isAGO && (
        <div className={card}>
          <div className={hd}>
            <div className="flex items-center gap-2">
              <h3 className={hdT}>🏛️ Configurações Especializadas da AGO</h3>
              <span className="text-[11px] font-semibold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                Ativo
              </span>
            </div>
            {podeEditar && (
              <button type="button" onClick={handleEditar}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 transition">
                ✏️ Editar Configurações AGO
              </button>
            )}
          </div>

          <div className="p-6 space-y-6">
            {/* 1. Hospedagem & Setores */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
                  🏨 Hospedagem e Setores Cadastrados
                </h4>
                <span className="text-[11px] text-gray-500">
                  {confAgo?.setores?.length || 0} setor(es) configurado(s)
                </span>
              </div>

              {/* Badges de Grupos */}
              {confAgo?.grupos && (
                <div className="bg-gray-50 rounded-xl p-3 mb-4 border border-gray-100">
                  <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-2">Grupos de Hospedagem Ativos</p>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(confAgo.grupos).map(([grpKey, grpVal]: [string, any]) => {
                      const isGrpAtivo = grpVal?.ativo !== false;
                      return (
                        <span key={grpKey} className={`inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg font-medium border ${isGrpAtivo ? "bg-white border-gray-200 text-gray-800 shadow-2xs" : "bg-gray-100 border-transparent text-gray-400"}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${isGrpAtivo ? "bg-sky-500" : "bg-gray-300"}`} />
                          {grpVal?.nome || grpKey}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Tabela de Setores */}
              {Array.isArray(confAgo?.setores) && confAgo.setores.length > 0 ? (
                <div className="overflow-x-auto border border-gray-100 rounded-xl shadow-xs">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-100 text-gray-600 font-semibold uppercase tracking-wider text-[10px]">
                        <th className="px-4 py-2.5">Setor</th>
                        <th className="px-4 py-2.5">Grupo</th>
                        <th className="px-4 py-2.5">Tipo Leito</th>
                        <th className="px-4 py-2.5 text-right">Capacidade</th>
                        <th className="px-4 py-2.5 text-right">Leitos Inf.</th>
                        <th className="px-4 py-2.5 text-right">Vagas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {confAgo.setores.map((setor: any, sIdx: number) => (
                        <tr key={setor.id || sIdx} className="hover:bg-gray-50 transition">
                          <td className="px-4 py-2.5 font-semibold text-gray-900">{setor.nome || `Setor ${sIdx + 1}`}</td>
                          <td className="px-4 py-2.5 text-gray-600">{setor.grupo || "—"}</td>
                          <td className="px-4 py-2.5 text-gray-600 capitalize">{setor.tipos_leito?.join(", ") || setor.tipo || "—"}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-gray-800">{setor.leitos ?? setor.capacidade ?? "—"}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-sky-700">{setor.leitos_inferiores ?? "—"}</td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#123b63]">{setor.leitos ?? setor.vagas ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-gray-400 bg-gray-50 p-3 rounded-lg border border-gray-100">Nenhum setor de hospedagem registrado em configuracoes_ago.</p>
              )}
            </div>

            {/* 2. Plenárias */}
            <div className="pt-4 border-t border-gray-100">
              <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                📜 Controle de Frequência em Plenárias
              </h4>
              <div className="bg-gray-50 rounded-xl p-4 border border-gray-100">
                {confAgo?.plenarias_datas && Array.isArray(confAgo.plenarias_datas) && confAgo.plenarias_datas.length > 0 ? (
                  <div>
                    <p className="text-xs text-gray-600 mb-2 font-medium">Dias de Plenária com registro de presença obrigatório:</p>
                    <div className="flex flex-wrap gap-2">
                      {confAgo.plenarias_datas.map((dataStr: string, pIdx: number) => (
                        <span key={pIdx} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white border border-gray-200 text-xs font-semibold text-gray-800 font-mono shadow-2xs">
                          📅 {fmtData(dataStr)}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-gray-500">Nenhuma data de plenária cadastrada.</p>
                )}
              </div>
            </div>

            {/* 3. Regras de Campo Missionário */}
            <div className="pt-4 border-t border-gray-100">
              <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                🌐 Desconto / Regras para Campo Missionário
              </h4>
              <div className="bg-gray-50 rounded-xl p-4 border border-gray-100">
                {confAgo?.campo_missionario?.ativo ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Pastor Presidente (CM)</span>
                      <span className="text-sm font-bold font-mono text-[#123b63] mt-1 block">
                        R$ {Number(confAgo.campo_missionario.valor_pastor_presidente_campo_missionario || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Esposa de Pastor Presidente (CM)</span>
                      <span className="text-sm font-bold font-mono text-[#123b63] mt-1 block">
                        R$ {Number(confAgo.campo_missionario.valor_esposa_campo_missionario || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-gray-500 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-gray-400" />
                    Regra de valor diferenciado para Campo Missionário desativada.
                  </div>
                )}
              </div>
            </div>

            {/* 4. Alojamentos físicos (se houver) */}
            {evento.permite_hospedagem && alojamentos.length > 0 && (
              <div className="pt-4 border-t border-gray-100">
                <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  🛏️ Alojamentos Físicos Vinculados
                </h4>
                <div className="overflow-x-auto border border-gray-100 rounded-xl shadow-xs">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-100">
                        <th className="text-left px-4 py-2 font-semibold text-gray-500">Alojamento</th>
                        <th className="text-left px-4 py-2 font-semibold text-gray-500">Público</th>
                        <th className="text-right px-4 py-2 font-semibold text-gray-500">Vagas</th>
                        <th className="text-right px-4 py-2 font-semibold text-gray-500">Livres</th>
                        <th className="text-center px-4 py-2 font-semibold text-gray-500">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {alojamentos.map(a => (
                        <tr key={a.id} className={`hover:bg-gray-50 transition ${!a.ativo ? "opacity-50" : ""}`}>
                          <td className="px-4 py-2 font-medium text-gray-900">{a.nome}</td>
                          <td className="px-4 py-2 text-gray-600">{PUBLICO_LABEL[a.publico] ?? a.publico}</td>
                          <td className="px-4 py-2 text-right font-mono">{a.total_vagas}</td>
                          <td className="px-4 py-2 text-right font-mono text-emerald-700">{a.vagas_livres ?? "—"}</td>
                          <td className="px-4 py-2 text-center">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${a.ativo ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-500"}`}>
                              {a.ativo ? "Ativo" : "Inativo"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══ 6. PÁGINA PÚBLICA ═══════════════════════════════════════ */}
      <div className={card}>
        <div className={hd}>
          <h3 className={hdT}>🌐 Página Pública de Inscrição</h3>
          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${evento.inscricoes_abertas ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
            {evento.inscricoes_abertas ? 'Abertas' : 'Fechadas'}
          </span>
        </div>
        <div className="p-6 space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            <input readOnly value={urlPublica}
              className="flex-1 min-w-0 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-gray-50 font-mono" />
            <button onClick={copiarLink}
              className={`flex-shrink-0 px-4 py-2 rounded-lg text-sm font-semibold transition ${copiado ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
              {copiado ? '✅ Copiado!' : '📋 Copiar'}
            </button>
            <a href={urlPublica} target="_blank" rel="noopener noreferrer"
              className="flex-shrink-0 px-4 py-2 rounded-lg bg-[#123b63] text-white text-sm font-semibold hover:bg-[#0f2a45] transition">
              🌐 Abrir
            </a>
          </div>
          <p className="text-xs text-gray-400">
            Slug: <code className="bg-gray-100 px-1.5 py-0.5 rounded text-gray-700 font-mono">{evento.slug}</code>
          </p>
        </div>
      </div>

      {/* ══ 7. INTEGRAÇÕES ══════════════════════════════════════════ */}
      <div className={card}>
        <div className={hd}>
          <h3 className={hdT}>🔌 Integrações</h3>
        </div>
        <div className="p-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-gray-50 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-lg">💬</span>
                <p className="text-xs font-bold text-gray-700">WhatsApp</p>
              </div>
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${evento.link_whatsapp ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
                {evento.link_whatsapp ? 'Grupo configurado' : 'Não configurado'}
              </span>
            </div>
            <div className="bg-gray-50 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-lg">✉️</span>
                <p className="text-xs font-bold text-gray-700">Mensagem de Confirmação</p>
              </div>
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${evento.mensagem_confirmacao ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
                {evento.mensagem_confirmacao ? 'Configurada' : 'Não configurada'}
              </span>
            </div>
            <div className="bg-gray-50 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-lg">💳</span>
                <p className="text-xs font-bold text-gray-700">ASAAS (Pagamentos)</p>
              </div>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-blue-100 text-blue-700">
                Verificar no painel
              </span>
            </div>
          </div>
        </div>
      </div>

    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// Componentes auxiliares compartilhados
// ═══════════════════════════════════════════════════════════════
function EmptyState({ icon, title, desc }: { icon: string; title: string; desc: string }) {
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 py-14 flex flex-col items-center justify-center text-center">
      <span className="text-5xl mb-3">{icon}</span>
      <p className="text-base font-semibold text-gray-700 mb-1">{title}</p>
      <p className="text-sm text-gray-400">{desc}</p>
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="space-y-4">
      {[1, 2, 3].map(i => (
        <div key={i} className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 animate-pulse">
          <div className="h-4 bg-gray-200 rounded w-1/3 mb-3" />
          <div className="h-3 bg-gray-200 rounded w-2/3" />
        </div>
      ))}
    </div>
  );
}

function CheckItem({ name, label, checked, onChange }: {
  name: string; label: string; checked: boolean;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" name={name} checked={checked} onChange={onChange}
        className="w-4 h-4 accent-[#123b63] cursor-pointer" />
      <span className="text-sm text-gray-700">{label}</span>
    </label>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA RELATÓRIOS AGO
// ═══════════════════════════════════════════════════════════════
interface RelatoriosAGOData {
  status_evento: string;
  encerrado_em: string | null;
  total_inscritos: number;
  total_credenciados: number;
  total_presentes: number;
  total_ausentes_plenaria: number;
  frequencia_media: number | null;
  total_ausentes_consolidado: number | null;
  refeicoes_consumidas: number;
  refeicoes_restantes: number;
}

function TabRelatoriosAGO({ eventoId }: { eventoId: string; evento: Evento }) {
  const [data, setData] = useState<RelatoriosAGOData | null>(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [modalPdfOpen, setModalPdfOpen] = useState(false);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/eventos/${eventoId}/relatorios-ago`)
      .then(r => r.json())
      .then((d: RelatoriosAGOData) => { setData(d); setLoading(false); })
      .catch(() => { setErro('Erro ao carregar indicadores.'); setLoading(false); });
  }, [eventoId]);

  if (loading) return <div className="text-center py-16 text-gray-400 text-sm">Carregando indicadores...</div>;
  if (erro || !data) return <div className="text-center py-16 text-red-500 text-sm">{erro ?? 'Sem dados.'}</div>;

  const encerrado = data.status_evento === 'encerrado';

  const cards = [
    { label: 'Inscritos',          value: data.total_inscritos,            icon: '👥', color: 'text-[#0D2B4E]',   bg: 'bg-[#0D2B4E]/10' },
    { label: 'Credenciados',       value: data.total_credenciados,         icon: '✅', color: 'text-emerald-700', bg: 'bg-emerald-100' },
    { label: 'Presentes plenária', value: data.total_presentes,            icon: '🏛️', color: 'text-blue-700',    bg: 'bg-blue-100' },
    { label: 'Ausentes plenária',  value: data.total_ausentes_plenaria,    icon: '🚨', color: 'text-red-700',     bg: 'bg-red-100' },
    { label: 'Freq. média',        value: data.frequencia_media != null ? `${data.frequencia_media}%` : '—', icon: '📈', color: 'text-purple-700', bg: 'bg-purple-100' },
    { label: 'Refeições servidas', value: data.refeicoes_consumidas,       icon: '🍽️', color: 'text-amber-700',   bg: 'bg-amber-100' },
    { label: 'Refeições restantes',value: data.refeicoes_restantes,        icon: '🥗', color: 'text-gray-600',    bg: 'bg-gray-100' },
  ];

  return (
    <div className="space-y-6">
      {encerrado && (
        <div className="flex items-center gap-3 bg-red-50 border border-red-200 rounded-xl px-5 py-3">
          <span className="text-2xl">🔒</span>
          <div>
            <p className="text-red-700 font-black text-sm">AGO Encerrada</p>
            {data.encerrado_em && <p className="text-red-500 text-xs">Encerrada em {new Date(data.encerrado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</p>}
          </div>
          {data.total_ausentes_consolidado != null && (
            <span className="ml-auto bg-red-100 text-red-700 text-xs font-black px-3 py-1 rounded-full">
              {data.total_ausentes_consolidado} ausente{data.total_ausentes_consolidado !== 1 ? 's' : ''} consolidado{data.total_ausentes_consolidado !== 1 ? 's' : ''}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {cards.map(c => (
          <div key={c.label} className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm flex items-start gap-3">
            <div className={`w-10 h-10 rounded-xl ${c.bg} flex items-center justify-center text-lg flex-shrink-0`}>{c.icon}</div>
            <div>
              <p className={`font-black text-xl leading-tight ${c.color}`}>{c.value}</p>
              <p className="text-[10px] text-gray-400 uppercase tracking-wide mt-0.5">{c.label}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Ações e Relatórios Oficiais */}
      <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-black text-gray-800">Documentação e Relatórios Oficiais</h3>
          <p className="text-xs text-gray-400 mt-0.5">Emita demonstrativos executivos timbrados em PDF para presidência e plenária ministerial.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setModalPdfOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black bg-gradient-to-r from-[#0D2B4E] to-[#123b63] text-white hover:from-[#0a1e38] hover:to-[#0d2b4e] transition shadow-md shadow-blue-900/10"
          >
            📄 Gerar Relatório Executivo (PDF)
          </button>
          <a
            href={`/eventos/${eventoId}/relatorios/frequencia-ago`}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 transition"
          >
            📊 Frequência Detalhada
          </a>
          <a
            href={`/eventos/${eventoId}/ausentes`}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 transition"
          >
            🚨 Página de Ausentes
          </a>
        </div>
      </div>

      <ModalRelatorioExecutivoPDF
        eventoId={eventoId}
        isOpen={modalPdfOpen}
        onClose={() => setModalPdfOpen(false)}
      />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ABA AUSENTES
// ═══════════════════════════════════════════════════════════════
interface AusenteItem {
  id: string | null;
  inscricao_id: string;
  nome: string;
  cpf: string | null;
  campo: string | null;
  supervisao: string | null;
  categoria: string | null;
  percentual_frequencia: number;
  faltas: number;
  selecionado_para_advertencia: boolean;
}

function TabAusentes({ eventoId, podeEditar }: { eventoId: string; evento: Evento; podeEditar: boolean }) {
  const [ausentes, setAusentes] = useState<AusenteItem[]>([]);
  const [encerrado, setEncerrado] = useState(false);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [salvando, setSalvando] = useState(false);
  const [filtroNome, setFiltroNome] = useState('');
  const [filtroCampo, setFiltroCampo] = useState('');

  const fetchAusentes = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/eventos/${eventoId}/ausentes`);
      const d = await r.json() as { encerrado: boolean; ausentes: AusenteItem[] };
      setAusentes(d.ausentes ?? []);
      setEncerrado(d.encerrado ?? false);
      // Inicializa selecionados com os já marcados no banco
      const jaMarc = new Set<string>(
        d.ausentes.filter(a => a.selecionado_para_advertencia && a.id).map(a => a.id as string)
      );
      setSelecionados(jaMarc);
    } catch { setErro('Erro ao carregar ausentes.'); }
    finally { setLoading(false); }
  }, [eventoId]);

  useEffect(() => { void fetchAusentes(); }, [fetchAusentes]);

  const filtrados = ausentes.filter(a =>
    (!filtroNome  || a.nome.toLowerCase().includes(filtroNome.toLowerCase())) &&
    (!filtroCampo || (a.campo ?? '').toLowerCase().includes(filtroCampo.toLowerCase()))
  );

  const toggleSel = (id: string | null) => {
    if (!id) return;
    setSelecionados(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleSalvar = async () => {
    if (!encerrado) return;
    setSalvando(true);
    try {
      const ids = [...selecionados];
      // Marca os selecionados
      if (ids.length > 0) {
        await fetch(`/api/eventos/${eventoId}/ausentes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids, selecionado: true }),
        });
      }
      // Desmarca os não-selecionados
      const naoSel = ausentes.filter(a => a.id && !selecionados.has(a.id)).map(a => a.id as string);
      if (naoSel.length > 0) {
        await fetch(`/api/eventos/${eventoId}/ausentes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: naoSel, selecionado: false }),
        });
      }
      await fetchAusentes();
    } finally { setSalvando(false); }
  };

  if (loading) return <div className="text-center py-16 text-gray-400 text-sm">Carregando ausentes...</div>;
  if (erro) return <div className="text-center py-16 text-red-500 text-sm">{erro}</div>;

  return (
    <div className="space-y-4">
      {!encerrado && (
        <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-700 font-semibold">
          ⚠️ A AGO ainda não foi encerrada — dados calculados em tempo real.
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          placeholder="Filtrar por nome..."
          value={filtroNome}
          onChange={e => setFiltroNome(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63] w-48"
        />
        <input
          type="text"
          placeholder="Filtrar por campo..."
          value={filtroCampo}
          onChange={e => setFiltroCampo(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63] w-48"
        />
        <span className="ml-auto text-xs text-gray-500 self-center">{filtrados.length} ausente{filtrados.length !== 1 ? 's' : ''}</span>
      </div>

      {/* Tabela */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                {encerrado && podeEditar && <th className="px-3 py-3 text-left text-xs font-bold text-gray-500">Advertência</th>}
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500">Nome</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500">Campo</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500">Supervisão</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500">Categoria</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">Faltas</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">Freq.%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtrados.length === 0 ? (
                <tr>
                  <td colSpan={encerrado && podeEditar ? 7 : 6} className="px-4 py-10 text-center text-gray-400 text-sm">
                    Nenhum ausente encontrado.
                  </td>
                </tr>
              ) : filtrados.map((a, idx) => (
                <tr key={a.inscricao_id} className={idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'}>
                  {encerrado && podeEditar && (
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        checked={a.id ? selecionados.has(a.id) : false}
                        onChange={() => toggleSel(a.id)}
                        className="w-4 h-4 accent-red-600 cursor-pointer"
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 font-semibold text-gray-900">{a.nome}</td>
                  <td className="px-4 py-3 text-gray-600">{a.campo ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{a.supervisao ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{a.categoria ?? '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <span className="bg-red-100 text-red-700 text-xs font-bold px-2 py-0.5 rounded-full">{a.faltas}</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${a.percentual_frequencia === 0 ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                      {a.percentual_frequencia}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {encerrado && podeEditar && (
        <div className="flex justify-end gap-3">
          <span className="text-xs text-gray-500 self-center">{selecionados.size} selecionado{selecionados.size !== 1 ? 's' : ''} para advertência</span>
          <button
            onClick={handleSalvar}
            disabled={salvando}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold bg-red-700 text-white hover:bg-red-800 transition disabled:opacity-50"
          >
            {salvando ? 'Salvando...' : '📋 Salvar Seleção'}
          </button>
        </div>
      )}
    </div>
  );
}

// ─── TabHomologacao ───────────────────────────────────────────────────────────

type HomologacaoStatus = 'pendente_analise' | 'regular' | 'ausente' | 'ausencia_justificada' | 'dispensado';

interface HomologacaoRecord {
  id: string;
  nome: string;
  matricula: string | null;
  campo: string | null;
  supervisao: string | null;
  categoria: string | null;
  total_plenarias: number;
  presencas: number;
  faltas: number;
  percentual_frequencia: number;
  status: HomologacaoStatus;
  motivo_justificativa: string | null;
  observacao_justificativa: string | null;
  usuario_responsavel_nome: string | null;
  homologado_em: string | null;
  historico_registrado: boolean;
}

interface HomologacaoStats {
  total: number;
  iniciado: boolean;
  finalizado: boolean;
  pendente_analise: number;
  regular: number;
  ausente: number;
  ausencia_justificada: number;
  dispensado: number;
}

const STATUS_HMLG_CFG: Record<HomologacaoStatus, { label: string; cls: string; bg: string }> = {
  pendente_analise:    { label: 'Pendente',    cls: 'bg-yellow-100 text-yellow-800', bg: 'bg-yellow-50'  },
  regular:             { label: 'Regular',     cls: 'bg-green-100  text-green-800',  bg: 'bg-green-50'   },
  ausente:             { label: 'Ausente',     cls: 'bg-red-100    text-red-800',    bg: 'bg-red-50'     },
  ausencia_justificada:{ label: 'Justificado', cls: 'bg-blue-100   text-blue-800',   bg: 'bg-blue-50'    },
  dispensado:          { label: 'Dispensado',  cls: 'bg-purple-100 text-purple-800', bg: 'bg-purple-50'  },
};

function TabHomologacao({ eventoId, podeEditar }: { eventoId: string; podeEditar: boolean }) {
  const [records, setRecords]     = useState<HomologacaoRecord[]>([]);
  const [stats,   setStats]       = useState<HomologacaoStats | null>(null);
  const [loading, setLoading]     = useState(true);
  const [erro, setErro]           = useState<string | null>(null);
  const [filtroNome,   setFiltroNome]   = useState('');
  const [filtroCampo,  setFiltroCampo]  = useState('');
  const [filtroStatus, setFiltroStatus] = useState<string>('');
  const [iniciando,    setIniciando]    = useState(false);
  const [finalizando,  setFinalizando]  = useState(false);
  const [confirmFinal, setConfirmFinal] = useState(false);
  const [modal, setModal] = useState<{
    record: HomologacaoRecord;
    novoStatus: HomologacaoStatus;
  } | null>(null);
  const [motivo, setMotivo]           = useState('');
  const [observacao, setObservacao]   = useState('');
  const [salvandoModal, setSalvandoModal] = useState(false);

  const fetchData = async () => {
    setLoading(true);
    setErro(null);
    try {
      const res = await authenticatedFetch(`/api/eventos/${eventoId}/homologacao`);
      if (!res.ok) { setErro('Erro ao carregar dados.'); return; }
      const data = await res.json();
      setRecords(data.records ?? []);
      setStats(data.stats ?? null);
    } catch {
      setErro('Erro de rede.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void fetchData(); }, [eventoId]);

  const handleIniciar = async () => {
    setIniciando(true);
    setErro(null);
    try {
      const res = await authenticatedFetch(`/api/eventos/${eventoId}/homologacao`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'iniciar' }),
      });
      const data = await res.json();
      if (!res.ok) { setErro(data.error ?? 'Erro ao iniciar.'); return; }
      await fetchData();
    } catch {
      setErro('Erro de rede.');
    } finally {
      setIniciando(false);
    }
  };

  const handleAtualizar = async (
    id: string,
    novoStatus: HomologacaoStatus,
    motivoVal?: string,
    obsVal?: string
  ) => {
    setSalvandoModal(true);
    setErro(null);
    try {
      const res = await authenticatedFetch(`/api/eventos/${eventoId}/homologacao/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: novoStatus, motivo_justificativa: motivoVal, observacao_justificativa: obsVal }),
      });
      const data = await res.json();
      if (!res.ok) { setErro(data.error ?? 'Erro ao atualizar.'); return; }
      setModal(null);
      setMotivo('');
      setObservacao('');
      await fetchData();
    } catch {
      setErro('Erro de rede.');
    } finally {
      setSalvandoModal(false);
    }
  };

  const handleFinalizar = async () => {
    setFinalizando(true);
    setErro(null);
    try {
      const res = await authenticatedFetch(`/api/eventos/${eventoId}/homologacao/finalizar`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) { setErro(data.error ?? 'Erro ao finalizar.'); return; }
      setConfirmFinal(false);
      await fetchData();
    } catch {
      setErro('Erro de rede.');
    } finally {
      setFinalizando(false);
    }
  };

  const filtrados = records.filter(r => {
    if (filtroNome   && !r.nome.toLowerCase().includes(filtroNome.toLowerCase()))   return false;
    if (filtroCampo  && !(r.campo ?? '').toLowerCase().includes(filtroCampo.toLowerCase())) return false;
    if (filtroStatus && r.status !== filtroStatus) return false;
    return true;
  });

  if (loading) return <div className="flex items-center justify-center py-20 text-gray-400">Carregando...</div>;

  // Evento não encerrado
  if (stats && !stats.iniciado && !loading) {
    return (
      <div className="space-y-6">
        {erro && <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">{erro}</div>}
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-center">
          <div className="text-4xl mb-3">⚖️</div>
          <h3 className="text-lg font-black text-amber-900 mb-2">Homologação não iniciada</h3>
          <p className="text-sm text-amber-700 mb-5">
            Inicie a homologação para classificar a frequência de cada ministro.<br />
            O evento precisa estar <strong>encerrado</strong> antes de iniciar.
          </p>
          {podeEditar && (
            <button
              onClick={handleIniciar}
              disabled={iniciando}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold bg-amber-700 text-white hover:bg-amber-800 transition disabled:opacity-50"
            >
              {iniciando ? '⏳ Iniciando...' : '⚖️ Iniciar Homologação'}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {erro && <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">{erro}</div>}

      {/* Cards de stats */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {([ 
            { key: 'pendente_analise', label: 'Pendentes', icon: '⏳', cls: 'border-yellow-200 bg-yellow-50' },
            { key: 'regular',          label: 'Regulares', icon: '✅', cls: 'border-green-200 bg-green-50' },
            { key: 'ausente',          label: 'Ausentes',  icon: '❌', cls: 'border-red-200 bg-red-50' },
            { key: 'ausencia_justificada', label: 'Justificados', icon: '📄', cls: 'border-blue-200 bg-blue-50' },
            { key: 'dispensado',       label: 'Dispensados', icon: '🔵', cls: 'border-purple-200 bg-purple-50' },
          ] as { key: keyof HomologacaoStats; label: string; icon: string; cls: string }[]).map(card => (
            <div key={card.key} className={`border rounded-xl p-4 text-center ${card.cls}`}>
              <div className="text-2xl mb-1">{card.icon}</div>
              <div className="text-2xl font-black text-gray-900">{stats[card.key] as number}</div>
              <div className="text-xs text-gray-600 font-semibold">{card.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Badge finalizado ou botão finalizar */}
      {podeEditar && stats && (
        <div className="flex items-center justify-between flex-wrap gap-3">
          {stats.finalizado ? (
            <span className="inline-flex items-center gap-2 bg-green-100 text-green-800 text-sm font-bold px-4 py-2 rounded-full">
              ✅ Homologação Finalizada — Histórico registrado
            </span>
          ) : (
            <button
              onClick={() => setConfirmFinal(true)}
              disabled={stats.pendente_analise > 0}
              title={stats.pendente_analise > 0 ? `${stats.pendente_analise} registro(s) pendentes de análise` : ''}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-[#123b63] text-white hover:bg-[#0f3154] transition disabled:opacity-40 disabled:cursor-not-allowed"
            >
              🏁 Finalizar Homologação
            </button>
          )}
          <span className="text-xs text-gray-500">{stats.total} ministro{stats.total !== 1 ? 's' : ''} no total</span>
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-wrap gap-3">
        <input
          value={filtroNome}
          onChange={e => setFiltroNome(e.target.value)}
          placeholder="Filtrar por nome…"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-[180px] focus:outline-none focus:ring-2 focus:ring-[#123b63]"
        />
        <input
          value={filtroCampo}
          onChange={e => setFiltroCampo(e.target.value)}
          placeholder="Filtrar por campo…"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-[160px] focus:outline-none focus:ring-2 focus:ring-[#123b63]"
        />
        <select
          value={filtroStatus}
          onChange={e => setFiltroStatus(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
        >
          <option value="">Todos os status</option>
          <option value="pendente_analise">Pendente</option>
          <option value="regular">Regular</option>
          <option value="ausente">Ausente</option>
          <option value="ausencia_justificada">Justificado</option>
          <option value="dispensado">Dispensado</option>
        </select>
      </div>

      {/* Tabela */}
      <div className="overflow-x-auto rounded-xl border border-gray-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 text-left border-b border-gray-200">
              <th className="px-4 py-3 font-semibold text-gray-600">Nome</th>
              <th className="px-3 py-3 font-semibold text-gray-600">Matrícula</th>
              <th className="px-3 py-3 font-semibold text-gray-600">Campo</th>
              <th className="px-3 py-3 font-semibold text-gray-600">Supervisão</th>
              <th className="px-3 py-3 font-semibold text-gray-600">Categoria</th>
              <th className="px-3 py-3 font-semibold text-gray-600 text-center">Pres.</th>
              <th className="px-3 py-3 font-semibold text-gray-600 text-center">Falt.</th>
              <th className="px-3 py-3 font-semibold text-gray-600 text-center">%</th>
              <th className="px-3 py-3 font-semibold text-gray-600">Status</th>
              {podeEditar && !stats?.finalizado && (
                <th className="px-3 py-3 font-semibold text-gray-600 text-center">Ações</th>
              )}
            </tr>
          </thead>
          <tbody>
            {filtrados.length === 0 && (
              <tr>
                <td colSpan={podeEditar && !stats?.finalizado ? 10 : 9} className="text-center py-10 text-gray-400">
                  Nenhum registro encontrado.
                </td>
              </tr>
            )}
            {filtrados.map((r, idx) => {
              const cfg = STATUS_HMLG_CFG[r.status];
              return (
                <tr key={r.id} className={`border-b border-gray-100 ${idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/40'}`}>
                  <td className="px-4 py-3 font-semibold text-gray-900">
                    {r.nome}
                    {r.motivo_justificativa && (
                      <div className="text-xs text-gray-500 font-normal mt-0.5">{r.motivo_justificativa}</div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-gray-600 text-xs">{r.matricula ?? '—'}</td>
                  <td className="px-3 py-3 text-gray-600 text-xs">{r.campo ?? '—'}</td>
                  <td className="px-3 py-3 text-gray-600 text-xs">{r.supervisao ?? '—'}</td>
                  <td className="px-3 py-3 text-gray-600 text-xs">{r.categoria ?? '—'}</td>
                  <td className="px-3 py-3 text-center">
                    <span className="bg-green-100 text-green-700 text-xs font-bold px-2 py-0.5 rounded-full">{r.presencas}</span>
                  </td>
                  <td className="px-3 py-3 text-center">
                    <span className="bg-red-100 text-red-700 text-xs font-bold px-2 py-0.5 rounded-full">{r.faltas}</span>
                  </td>
                  <td className="px-3 py-3 text-center">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${r.percentual_frequencia >= 100 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                      {r.percentual_frequencia}%
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${cfg.cls}`}>{cfg.label}</span>
                  </td>
                  {podeEditar && !stats?.finalizado && (
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1 justify-center flex-wrap">
                        {r.status !== 'regular' && (
                          <button
                            onClick={() => handleAtualizar(r.id, 'regular')}
                            className="text-xs px-2 py-1 rounded-lg bg-green-100 text-green-700 hover:bg-green-200 font-semibold transition"
                          >✅</button>
                        )}
                        {r.status !== 'ausente' && (
                          <button
                            onClick={() => handleAtualizar(r.id, 'ausente')}
                            className="text-xs px-2 py-1 rounded-lg bg-red-100 text-red-700 hover:bg-red-200 font-semibold transition"
                          >❌</button>
                        )}
                        {r.status !== 'ausencia_justificada' && (
                          <button
                            onClick={() => { setModal({ record: r, novoStatus: 'ausencia_justificada' }); setMotivo(''); setObservacao(''); }}
                            className="text-xs px-2 py-1 rounded-lg bg-blue-100 text-blue-700 hover:bg-blue-200 font-semibold transition"
                          >📄</button>
                        )}
                        {r.status !== 'dispensado' && (
                          <button
                            onClick={() => { setModal({ record: r, novoStatus: 'dispensado' }); setMotivo(''); setObservacao(''); }}
                            className="text-xs px-2 py-1 rounded-lg bg-purple-100 text-purple-700 hover:bg-purple-200 font-semibold transition"
                          >🔵</button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Modal justificativa / dispensar */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-7 space-y-4">
            <div className="text-center">
              <span className="text-4xl block mb-2">{modal.novoStatus === 'ausencia_justificada' ? '📄' : '🔵'}</span>
              <h3 className="text-lg font-black text-gray-900">
                {modal.novoStatus === 'ausencia_justificada' ? 'Justificar Ausência' : 'Dispensar'}
              </h3>
              <p className="text-sm text-gray-500 mt-1">{modal.record.nome}</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">
                Motivo <span className="text-red-500">*</span>
              </label>
              <input
                value={motivo}
                onChange={e => setMotivo(e.target.value)}
                placeholder="Ex: Doença, viagem a serviço…"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Observação (opcional)</label>
              <textarea
                value={observacao}
                onChange={e => setObservacao(e.target.value)}
                rows={3}
                placeholder="Detalhes adicionais…"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63] resize-none"
              />
            </div>
            {erro && <p className="text-red-600 text-xs">{erro}</p>}
            <div className="flex gap-3">
              <button
                onClick={() => { setModal(null); setErro(null); }}
                className="flex-1 py-2 rounded-xl text-sm font-semibold border border-gray-300 hover:bg-gray-50 transition"
              >Cancelar</button>
              <button
                onClick={() => handleAtualizar(modal.record.id, modal.novoStatus, motivo, observacao)}
                disabled={salvandoModal || !motivo.trim()}
                className="flex-1 py-2 rounded-xl text-sm font-bold bg-[#123b63] text-white hover:bg-[#0f3154] transition disabled:opacity-50"
              >
                {salvandoModal ? 'Salvando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal confirmar finalização */}
      {confirmFinal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-7">
            <div className="text-center mb-5">
              <span className="text-5xl block mb-3">🏁</span>
              <h2 className="text-xl font-black text-gray-900 mb-2">Finalizar Homologação?</h2>
              <p className="text-sm text-gray-500">
                Esta ação irá registrar no <strong>Histórico Ministerial</strong> de cada ministro e
                sincronizar a lista de <strong>ausentes para advertência</strong>.
              </p>
              {stats && stats.ausente > 0 && (
                <p className="text-sm text-red-600 font-semibold mt-2">
                  ⚠️ {stats.ausente} ministro{stats.ausente !== 1 ? 's' : ''} serão marcados para advertência.
                </p>
              )}
            </div>
            {erro && <p className="text-red-600 text-xs text-center mb-3">{erro}</p>}
            <div className="flex gap-3">
              <button
                onClick={() => { setConfirmFinal(false); setErro(null); }}
                className="flex-1 py-2 rounded-xl text-sm font-semibold border border-gray-300 hover:bg-gray-50 transition"
              >Cancelar</button>
              <button
                onClick={handleFinalizar}
                disabled={finalizando}
                className="flex-1 py-2 rounded-xl text-sm font-bold bg-[#123b63] text-white hover:bg-[#0f3154] transition disabled:opacity-50"
              >
                {finalizando ? '⏳ Finalizando...' : '🏁 Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── TabDeliberacoes ──────────────────────────────────────────────────────────

const TIPOS_DELIB = [
  { value: 'consagracao',          label: 'Consagração' },
  { value: 'ordenacao',            label: 'Ordenação' },
  { value: 'separacao_ministerio', label: 'Separação ao Ministério' },
  { value: 'recebimento',          label: 'Recebimento' },
  { value: 'transferencia',        label: 'Transferência' },
  { value: 'jubilacao',            label: 'Jubilação' },
  { value: 'mudanca_cargo',        label: 'Mudança de Cargo' },
  { value: 'aprovacao_candidato',  label: 'Aprovação de Candidato' },
  { value: 'exclusao',             label: 'Exclusão' },
  { value: 'observacao_geral',     label: 'Observação Geral' },
] as const;


const STATUS_DELIB_CFG: Record<string, { label: string; cls: string }> = {
  rascunho: { label: 'Rascunho', cls: 'bg-yellow-100 text-yellow-800' },
  aprovado: { label: 'Aprovado', cls: 'bg-blue-100 text-blue-800' },
  aplicado: { label: 'Aplicado', cls: 'bg-green-100 text-green-800' },
};

interface DeliberacaoRecord {
  id: string;
  ministro_id: string | null;
  ministro_nome: string;
  ministro_matricula: string | null;
  ministro_campo: string | null;
  ministro_supervisao: string | null;
  tipo: string;
  data_deliberacao: string | null;
  situacao_anterior: string | null;
  situacao_nova: string | null;
  observacao: string | null;
  numero_ata: string | null;
  status: 'rascunho' | 'aprovado' | 'aplicado';
  aprovado_em: string | null;
  aprovado_por_nome: string | null;
  aplicado_em: string | null;
  aplicado_por_nome: string | null;
  created_by_nome: string | null;
  created_at: string;
}

interface DelibStats { total: number; rascunho: number; aprovado: number; aplicado: number }
interface MemberHit  { id: string; name: string | null; matricula: string | null; campo: string | null; supervisao: string | null; cargo_ministerial: string | null }

const FORM_VAZIO = {
  ministroSearch:    '',
  ministroSelecionado: null as MemberHit | null,
  tipo:              '' as string,
  data_deliberacao:  '',
  situacao_anterior: '',
  situacao_nova:     '',
  observacao:        '',
  numero_ata:        '',
};

function fmtTipoDelib(tipo: string) {
  return TIPOS_DELIB.find(t => t.value === tipo)?.label ?? tipo;
}

function fmtDate(d: string | null) {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

function exportarCSV(records: DeliberacaoRecord[], eventoNome: string) {
  const headers = ['Nome','Matrícula','Campo','Supervisão','Tipo','Data','Sit. Anterior','Sit. Nova','Nº Ata','Status','Observação'];
  const rows = records.map(r => [
    r.ministro_nome,
    r.ministro_matricula ?? '',
    r.ministro_campo ?? '',
    r.ministro_supervisao ?? '',
    fmtTipoDelib(r.tipo),
    fmtDate(r.data_deliberacao),
    r.situacao_anterior ?? '',
    r.situacao_nova ?? '',
    r.numero_ata ?? '',
    STATUS_DELIB_CFG[r.status]?.label ?? r.status,
    r.observacao ?? '',
  ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `deliberacoes-ago-${eventoNome.replace(/\s+/g, '-').toLowerCase()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function exportarImpressao(records: DeliberacaoRecord[], eventoNome: string) {
  const linhas = records.map(r => `
    <tr>
      <td>${r.ministro_nome}</td>
      <td>${r.ministro_matricula ?? '—'}</td>
      <td>${r.ministro_campo ?? '—'}</td>
      <td>${fmtTipoDelib(r.tipo)}</td>
      <td>${fmtDate(r.data_deliberacao)}</td>
      <td>${r.situacao_anterior ?? '—'}</td>
      <td>${r.situacao_nova ?? '—'}</td>
      <td>${r.numero_ata ?? '—'}</td>
      <td>${STATUS_DELIB_CFG[r.status]?.label ?? r.status}</td>
    </tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>Deliberações AGO — ${eventoNome}</title>
    <style>
      body { font-family: Arial, sans-serif; font-size: 11px; padding: 20px; }
      h2 { font-size: 14px; margin-bottom: 4px; }
      h3 { font-size: 11px; color: #555; margin-bottom: 12px; }
      table { width: 100%; border-collapse: collapse; }
      th, td { border: 1px solid #ccc; padding: 4px 6px; }
      th { background: #163b66; color: #fff; font-weight: bold; }
      tr:nth-child(even) { background: #f5f5f5; }
      @media print { button { display: none; } }
    </style></head><body>
    <button onclick="window.print()">🖨️ Imprimir</button>
    <h2>Deliberações AGO</h2><h3>${eventoNome}</h3>
    <table><thead><tr>
      <th>Nome</th><th>Matrícula</th><th>Campo</th><th>Tipo</th>
      <th>Data</th><th>Sit. Anterior</th><th>Sit. Nova</th><th>Nº Ata</th><th>Status</th>
    </tr></thead><tbody>${linhas}</tbody></table>
    </body></html>`;
  const w = window.open('', '_blank');
  if (w) { w.document.write(html); w.document.close(); }
}

function TabDeliberacoes({ eventoId, evento, podeEditar }: { eventoId: string; evento: Evento | null; podeEditar: boolean }) {
  const [records,  setRecords]  = useState<DeliberacaoRecord[]>([]);
  const [stats,    setStats]    = useState<DelibStats>({ total: 0, rascunho: 0, aprovado: 0, aplicado: 0 });
  const [loading,  setLoading]  = useState(true);
  const [erro,     setErro]     = useState<string | null>(null);

  // Filtros
  const [filtroNome,   setFiltroNome]   = useState('');
  const [filtroTipo,   setFiltroTipo]   = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');
  const [filtroCampo,  setFiltroCampo]  = useState('');

  // Modal criar/editar
  const [modalAberto,  setModalAberto]  = useState(false);
  const [editando,     setEditando]     = useState<DeliberacaoRecord | null>(null);
  const [form,         setForm]         = useState(FORM_VAZIO);
  const [buscaMembro,  setBuscaMembro]  = useState('');
  const [resultsMembro,setResultsMembro] = useState<MemberHit[]>([]);
  const [buscandoMembro, setBuscandoMembro] = useState(false);
  const [salvandoModal,  setSalvandoModal]  = useState(false);
  const [erroModal,      setErroModal]      = useState<string | null>(null);

  // Confirmações de ação
  const [confirmAprovar, setConfirmAprovar] = useState<DeliberacaoRecord | null>(null);
  const [confirmAplicar, setConfirmAplicar] = useState<DeliberacaoRecord | null>(null);
  const [confirmExcluir, setConfirmExcluir] = useState<DeliberacaoRecord | null>(null);
  const [agindo, setAgindo] = useState(false);

  const eventoNome = evento?.nome ?? 'AGO';

  const fetchData = async () => {
    setLoading(true);
    setErro(null);
    try {
      const res = await authenticatedFetch(`/api/eventos/${eventoId}/deliberacoes`);
      if (!res.ok) { setErro('Erro ao carregar deliberações.'); return; }
      const data = await res.json();
      setRecords(data.records ?? []);
      setStats(data.stats ?? { total: 0, rascunho: 0, aprovado: 0, aplicado: 0 });
    } catch { setErro('Erro de rede.'); }
    finally   { setLoading(false); }
  };

  useEffect(() => { void fetchData(); }, [eventoId]);

  // Autocomplete de membros
  const buscarMembro = async (termo: string) => {
    if (!termo.trim() || termo.length < 2) { setResultsMembro([]); return; }
    setBuscandoMembro(true);
    try {
      const res = await authenticatedFetch(`/api/v1/members/lookup?search=${encodeURIComponent(termo)}&limit=8`);
      if (res.ok) {
        const data = await res.json();
        setResultsMembro((data.data ?? []) as MemberHit[]);
      }
    } catch { /* ignore */ }
    finally { setBuscandoMembro(false); }
  };

  useEffect(() => {
    const t = setTimeout(() => void buscarMembro(buscaMembro), 300);
    return () => clearTimeout(t);
  }, [buscaMembro]);

  const abrirCriar = () => {
    setEditando(null);
    setForm(FORM_VAZIO);
    setBuscaMembro('');
    setResultsMembro([]);
    setErroModal(null);
    setModalAberto(true);
  };

  const abrirEditar = (r: DeliberacaoRecord) => {
    setEditando(r);
    setForm({
      ministroSearch:      r.ministro_nome,
      ministroSelecionado: r.ministro_id ? {
        id: r.ministro_id, name: r.ministro_nome, matricula: r.ministro_matricula,
        campo: r.ministro_campo, supervisao: r.ministro_supervisao, cargo_ministerial: null,
      } : null,
      tipo:              r.tipo,
      data_deliberacao:  r.data_deliberacao ?? '',
      situacao_anterior: r.situacao_anterior ?? '',
      situacao_nova:     r.situacao_nova ?? '',
      observacao:        r.observacao ?? '',
      numero_ata:        r.numero_ata ?? '',
    });
    setBuscaMembro(r.ministro_nome);
    setResultsMembro([]);
    setErroModal(null);
    setModalAberto(true);
  };

  const selecionarMembro = (m: MemberHit) => {
    setForm(f => ({
      ...f,
      ministroSelecionado: m,
      ministroSearch: m.name ?? '',
    }));
    setBuscaMembro(m.name ?? '');
    setResultsMembro([]);
  };

  const handleSalvar = async () => {
    if (!form.tipo) { setErroModal('Selecione o tipo.'); return; }
    const nome = form.ministroSelecionado?.name ?? form.ministroSearch.trim();
    if (!nome) { setErroModal('Informe o nome do ministro.'); return; }

    setSalvandoModal(true);
    setErroModal(null);
    try {
      const payload = {
        ministro_id:         form.ministroSelecionado?.id ?? null,
        ministro_nome:       nome,
        ministro_matricula:  form.ministroSelecionado?.matricula ?? null,
        ministro_campo:      form.ministroSelecionado?.campo ?? null,
        ministro_supervisao: form.ministroSelecionado?.supervisao ?? null,
        tipo:                form.tipo,
        data_deliberacao:    form.data_deliberacao || null,
        situacao_anterior:   form.situacao_anterior || null,
        situacao_nova:       form.situacao_nova || null,
        observacao:          form.observacao || null,
        numero_ata:          form.numero_ata || null,
      };

      let res: Response;
      if (editando) {
        res = await authenticatedFetch(`/api/eventos/${eventoId}/deliberacoes/${editando.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } else {
        res = await authenticatedFetch(`/api/eventos/${eventoId}/deliberacoes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }
      const data = await res.json();
      if (!res.ok) { setErroModal(data.error ?? 'Erro ao salvar.'); return; }
      setModalAberto(false);
      await fetchData();
    } catch { setErroModal('Erro de rede.'); }
    finally  { setSalvandoModal(false); }
  };

  const handleAprovar = async () => {
    if (!confirmAprovar) return;
    setAgindo(true);
    try {
      const res = await authenticatedFetch(`/api/eventos/${eventoId}/deliberacoes/${confirmAprovar.id}/aprovar`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) { setErro(data.error ?? 'Erro ao aprovar.'); }
      else { setConfirmAprovar(null); await fetchData(); }
    } catch { setErro('Erro de rede.'); }
    finally  { setAgindo(false); }
  };

  const handleAplicar = async () => {
    if (!confirmAplicar) return;
    setAgindo(true);
    try {
      const res = await authenticatedFetch(`/api/eventos/${eventoId}/deliberacoes/${confirmAplicar.id}/aplicar`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) { setErro(data.error ?? 'Erro ao aplicar.'); }
      else { setConfirmAplicar(null); await fetchData(); }
    } catch { setErro('Erro de rede.'); }
    finally  { setAgindo(false); }
  };

  const handleExcluir = async () => {
    if (!confirmExcluir) return;
    setAgindo(true);
    try {
      const res = await authenticatedFetch(`/api/eventos/${eventoId}/deliberacoes/${confirmExcluir.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) { setErro(data.error ?? 'Erro ao excluir.'); }
      else { setConfirmExcluir(null); await fetchData(); }
    } catch { setErro('Erro de rede.'); }
    finally  { setAgindo(false); }
  };

  const filtrados = records.filter(r => {
    if (filtroNome   && !r.ministro_nome.toLowerCase().includes(filtroNome.toLowerCase()))   return false;
    if (filtroTipo   && r.tipo !== filtroTipo)                                                return false;
    if (filtroStatus && r.status !== filtroStatus)                                            return false;
    if (filtroCampo  && !(r.ministro_campo ?? '').toLowerCase().includes(filtroCampo.toLowerCase())) return false;
    return true;
  });

  if (loading) return <div className="flex items-center justify-center py-20 text-gray-400">Carregando...</div>;

  return (
    <div className="space-y-6">
      {erro && <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">{erro}</div>}

      {/* Cards de stats + ações */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex flex-wrap gap-3 flex-1">
          {([
            { key: 'rascunho', label: 'Rascunhos', icon: '📝', cls: 'border-yellow-200 bg-yellow-50' },
            { key: 'aprovado', label: 'Aprovadas',  icon: '✅', cls: 'border-blue-200 bg-blue-50' },
            { key: 'aplicado', label: 'Aplicadas',  icon: '🏆', cls: 'border-green-200 bg-green-50' },
          ] as { key: keyof DelibStats; label: string; icon: string; cls: string }[]).map(c => (
            <div key={c.key} className={`border rounded-xl px-4 py-3 text-center ${c.cls}`}>
              <div className="text-xl mb-0.5">{c.icon}</div>
              <div className="text-2xl font-black text-gray-900">{stats[c.key]}</div>
              <div className="text-xs text-gray-600 font-semibold">{c.label}</div>
            </div>
          ))}
        </div>
        <div className="flex gap-2 flex-wrap">
          {podeEditar && (
            <button
              onClick={abrirCriar}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold bg-[#123b63] text-white hover:bg-[#0f3154] transition"
            >
              ➕ Nova Deliberação
            </button>
          )}
          {records.length > 0 && (
            <>
              <button
                onClick={() => exportarCSV(filtrados, eventoNome)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border border-gray-300 hover:bg-gray-50 transition"
              >📊 Excel</button>
              <button
                onClick={() => exportarImpressao(filtrados, eventoNome)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border border-gray-300 hover:bg-gray-50 transition"
              >🖨️ PDF</button>
            </>
          )}
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap gap-3">
        <input
          value={filtroNome} onChange={e => setFiltroNome(e.target.value)}
          placeholder="Filtrar por ministro…"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-[180px] focus:outline-none focus:ring-2 focus:ring-[#123b63]"
        />
        <input
          value={filtroCampo} onChange={e => setFiltroCampo(e.target.value)}
          placeholder="Filtrar por campo…"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-[150px] focus:outline-none focus:ring-2 focus:ring-[#123b63]"
        />
        <select
          value={filtroTipo} onChange={e => setFiltroTipo(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
        >
          <option value="">Todos os tipos</option>
          {TIPOS_DELIB.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <select
          value={filtroStatus} onChange={e => setFiltroStatus(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
        >
          <option value="">Todos os status</option>
          <option value="rascunho">Rascunho</option>
          <option value="aprovado">Aprovado</option>
          <option value="aplicado">Aplicado</option>
        </select>
      </div>

      {/* Tabela */}
      {filtrados.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <div className="text-4xl mb-3">📜</div>
          <p className="text-sm">Nenhuma deliberação encontrada.</p>
          {podeEditar && records.length === 0 && (
            <button onClick={abrirCriar} className="mt-4 px-5 py-2 rounded-xl text-sm font-bold bg-[#123b63] text-white hover:bg-[#0f3154] transition">
              ➕ Criar primeira deliberação
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-left border-b border-gray-200">
                <th className="px-4 py-3 font-semibold text-gray-600">Ministro</th>
                <th className="px-3 py-3 font-semibold text-gray-600">Campo</th>
                <th className="px-3 py-3 font-semibold text-gray-600">Tipo</th>
                <th className="px-3 py-3 font-semibold text-gray-600">Data</th>
                <th className="px-3 py-3 font-semibold text-gray-600">Sit. Anterior</th>
                <th className="px-3 py-3 font-semibold text-gray-600">Sit. Nova</th>
                <th className="px-3 py-3 font-semibold text-gray-600">Nº Ata</th>
                <th className="px-3 py-3 font-semibold text-gray-600">Status</th>
                {podeEditar && <th className="px-3 py-3 font-semibold text-gray-600 text-center">Ações</th>}
              </tr>
            </thead>
            <tbody>
              {filtrados.map((r, idx) => (
                <tr key={r.id} className={`border-b border-gray-100 ${idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/40'}`}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-gray-900">{r.ministro_nome}</div>
                    {r.ministro_matricula && <div className="text-xs text-gray-500">{r.ministro_matricula}</div>}
                  </td>
                  <td className="px-3 py-3 text-gray-600 text-xs">{r.ministro_campo ?? '—'}</td>
                  <td className="px-3 py-3">
                    <span className="inline-block bg-gray-100 text-gray-700 text-xs font-semibold px-2 py-0.5 rounded-full">
                      {fmtTipoDelib(r.tipo)}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-gray-600 text-xs whitespace-nowrap">{fmtDate(r.data_deliberacao)}</td>
                  <td className="px-3 py-3 text-gray-600 text-xs max-w-[140px] truncate" title={r.situacao_anterior ?? ''}>{r.situacao_anterior ?? '—'}</td>
                  <td className="px-3 py-3 text-gray-600 text-xs max-w-[140px] truncate" title={r.situacao_nova ?? ''}>{r.situacao_nova ?? '—'}</td>
                  <td className="px-3 py-3 text-gray-600 text-xs">{r.numero_ata ?? '—'}</td>
                  <td className="px-3 py-3">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${STATUS_DELIB_CFG[r.status]?.cls ?? ''}`}>
                      {STATUS_DELIB_CFG[r.status]?.label ?? r.status}
                    </span>
                    {r.aplicado_por_nome && (
                      <div className="text-xs text-gray-400 mt-0.5">por {r.aplicado_por_nome}</div>
                    )}
                  </td>
                  {podeEditar && (
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1 justify-center flex-wrap">
                        {r.status === 'rascunho' && (
                          <>
                            <button onClick={() => abrirEditar(r)} title="Editar" className="text-xs px-2 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold transition">✏️</button>
                            <button onClick={() => setConfirmAprovar(r)} title="Aprovar" className="text-xs px-2 py-1 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-700 font-semibold transition">✅ Aprovar</button>
                            <button onClick={() => setConfirmExcluir(r)} title="Excluir" className="text-xs px-2 py-1 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 font-semibold transition">🗑️</button>
                          </>
                        )}
                        {r.status === 'aprovado' && (
                          <button onClick={() => setConfirmAplicar(r)} title="Aplicar" className="text-xs px-2 py-1 rounded-lg bg-green-100 hover:bg-green-200 text-green-700 font-semibold transition">🏆 Aplicar</button>
                        )}
                        {r.status === 'aplicado' && (
                          <span className="text-xs text-green-600 font-semibold">✓ Aplicado</span>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Modal Criar/Editar ──────────────────────────────── */}
      {modalAberto && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl p-7 my-8 space-y-5">
            <h3 className="text-lg font-black text-gray-900">
              {editando ? '✏️ Editar Deliberação' : '➕ Nova Deliberação'}
            </h3>

            {/* Busca de membro */}
            <div className="relative">
              <label className="block text-xs font-semibold text-gray-600 mb-1">
                Ministro <span className="text-red-500">*</span>
              </label>
              <input
                value={buscaMembro}
                onChange={e => { setBuscaMembro(e.target.value); setForm(f => ({ ...f, ministroSelecionado: null, ministroSearch: e.target.value })); }}
                placeholder="Digite o nome para buscar…"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
              />
              {form.ministroSelecionado && (
                <div className="mt-1 flex items-center gap-2 text-xs text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-1.5">
                  <span>✅</span>
                  <span className="font-semibold">{form.ministroSelecionado.name}</span>
                  {form.ministroSelecionado.matricula && <span className="text-gray-500">— {form.ministroSelecionado.matricula}</span>}
                  {form.ministroSelecionado.campo && <span className="text-gray-500">— {form.ministroSelecionado.campo}</span>}
                  <button onClick={() => { setForm(f => ({ ...f, ministroSelecionado: null })); setBuscaMembro(''); }} className="ml-auto text-red-400 hover:text-red-600">✕</button>
                </div>
              )}
              {buscandoMembro && <div className="text-xs text-gray-400 mt-1">Buscando…</div>}
              {resultsMembro.length > 0 && !form.ministroSelecionado && (
                <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                  {resultsMembro.map(m => (
                    <button
                      key={m.id}
                      onClick={() => selecionarMembro(m)}
                      className="w-full text-left px-4 py-2.5 hover:bg-gray-50 border-b border-gray-100 last:border-0"
                    >
                      <div className="font-semibold text-sm text-gray-900">{m.name}</div>
                      <div className="text-xs text-gray-500">{[m.matricula, m.campo].filter(Boolean).join(' — ')}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Tipo <span className="text-red-500">*</span></label>
                <select
                  value={form.tipo}
                  onChange={e => setForm(f => ({ ...f, tipo: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
                >
                  <option value="">Selecione…</option>
                  {TIPOS_DELIB.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Data</label>
                <input
                  type="date"
                  value={form.data_deliberacao}
                  onChange={e => setForm(f => ({ ...f, data_deliberacao: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Situação Anterior</label>
                <input
                  value={form.situacao_anterior}
                  onChange={e => setForm(f => ({ ...f, situacao_anterior: e.target.value }))}
                  placeholder="Ex: Evangelista"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Situação Nova</label>
                <input
                  value={form.situacao_nova}
                  onChange={e => setForm(f => ({ ...f, situacao_nova: e.target.value }))}
                  placeholder="Ex: Pastor"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Número da Ata</label>
                <input
                  value={form.numero_ata}
                  onChange={e => setForm(f => ({ ...f, numero_ata: e.target.value }))}
                  placeholder="Ex: 12/2026"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Observação</label>
              <textarea
                value={form.observacao}
                onChange={e => setForm(f => ({ ...f, observacao: e.target.value }))}
                rows={3}
                placeholder="Detalhes adicionais da deliberação…"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#123b63] resize-none"
              />
            </div>

            {erroModal && <p className="text-red-600 text-sm">{erroModal}</p>}

            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setModalAberto(false)}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold border border-gray-300 hover:bg-gray-50 transition"
              >Cancelar</button>
              <button
                onClick={handleSalvar}
                disabled={salvandoModal}
                className="flex-1 py-2.5 rounded-xl text-sm font-bold bg-[#123b63] text-white hover:bg-[#0f3154] transition disabled:opacity-50"
              >
                {salvandoModal ? 'Salvando...' : editando ? '💾 Salvar' : '➕ Criar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Confirmar Aprovação ─────────────────────── */}
      {confirmAprovar && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-7 text-center space-y-4">
            <span className="text-5xl block">✅</span>
            <h3 className="text-lg font-black text-gray-900">Aprovar Deliberação?</h3>
            <p className="text-sm text-gray-500">
              <strong>{fmtTipoDelib(confirmAprovar.tipo)}</strong> — {confirmAprovar.ministro_nome}
            </p>
            <p className="text-xs text-gray-400">A deliberação passará para <strong>Aprovado</strong>. A alteração no cadastro só ocorre ao <em>Aplicar</em>.</p>
            {erro && <p className="text-red-600 text-xs">{erro}</p>}
            <div className="flex gap-3">
              <button onClick={() => setConfirmAprovar(null)} className="flex-1 py-2 rounded-xl text-sm font-semibold border border-gray-300 hover:bg-gray-50">Cancelar</button>
              <button onClick={handleAprovar} disabled={agindo} className="flex-1 py-2 rounded-xl text-sm font-bold bg-blue-600 text-white hover:bg-blue-700 transition disabled:opacity-50">
                {agindo ? 'Aprovando...' : '✅ Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Confirmar Aplicação ──────────────────────── */}
      {confirmAplicar && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-7 text-center space-y-4">
            <span className="text-5xl block">🏆</span>
            <h3 className="text-lg font-black text-gray-900">Aplicar Deliberação?</h3>
            <p className="text-sm text-gray-500">
              <strong>{fmtTipoDelib(confirmAplicar.tipo)}</strong> — {confirmAplicar.ministro_nome}
            </p>
            <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              ⚠️ Esta ação irá registrar no <strong>Histórico Ministerial</strong>
              {confirmAplicar.ministro_id ? ' e atualizar o cadastro do ministro' : ''}.
              Não pode ser desfeita.
            </p>
            {erro && <p className="text-red-600 text-xs">{erro}</p>}
            <div className="flex gap-3">
              <button onClick={() => setConfirmAplicar(null)} className="flex-1 py-2 rounded-xl text-sm font-semibold border border-gray-300 hover:bg-gray-50">Cancelar</button>
              <button onClick={handleAplicar} disabled={agindo} className="flex-1 py-2 rounded-xl text-sm font-bold bg-green-600 text-white hover:bg-green-700 transition disabled:opacity-50">
                {agindo ? 'Aplicando...' : '🏆 Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Confirmar Exclusão ────────────────────────── */}
      {confirmExcluir && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-7 text-center space-y-4">
            <span className="text-5xl block">🗑️</span>
            <h3 className="text-lg font-black text-gray-900">Excluir Deliberação?</h3>
            <p className="text-sm text-gray-500">{fmtTipoDelib(confirmExcluir.tipo)} — {confirmExcluir.ministro_nome}</p>
            {erro && <p className="text-red-600 text-xs">{erro}</p>}
            <div className="flex gap-3">
              <button onClick={() => setConfirmExcluir(null)} className="flex-1 py-2 rounded-xl text-sm font-semibold border border-gray-300 hover:bg-gray-50">Cancelar</button>
              <button onClick={handleExcluir} disabled={agindo} className="flex-1 py-2 rounded-xl text-sm font-bold bg-red-600 text-white hover:bg-red-700 transition disabled:opacity-50">
                {agindo ? 'Excluindo...' : '🗑️ Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
