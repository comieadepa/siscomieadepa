'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import PageLayout from '@/components/PageLayout';
import FichaMembro from '@/components/FichaMembro';
import { fetchConfiguracaoIgrejaFromSupabase } from '@/lib/igreja-config-utils';
import { useRequireSupabaseAuth } from '@/hooks/useRequireSupabaseAuth';
import { useMembers } from '@/hooks/useMembers';
import { createClient } from '@/lib/supabase-client';
import { loadOrgNomenclaturasFromSupabaseOrMigrate, type OrgNomenclaturasState } from '@/lib/org-nomenclaturas';
import { getCargosMinisteriais, type CargoMinisterial } from '@/lib/cargos-utils';
import { formatCpf, formatPhone } from '@/lib/mascaras';
import { normalizePayloadToUppercase } from '@/lib/uppercase-normalizer';
import { authenticatedFetch } from '@/lib/api-client';
import type { Member } from '@/types/supabase';
import DocumentosMinistro from '@/components/DocumentosMinistro';
import LoadingTransition from '@/components/LoadingTransition';
import jsPDF from 'jspdf';
import { Award, FileSpreadsheet } from 'lucide-react';

interface SimpleOption {
  id: string;
  nome: string;
  supervisao_id?: string | null;
  campo_id?: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  em_processo: 'Em Processo',
  deferir: 'Deferido',
  indeferir: 'Indeferido',
  homologar: 'Homologado'
};

const TIPO_REGISTRO_LABELS: Record<string, string> = {
  chegada: 'Candidato (Novo cadastro)',
  progressao: 'Progressão (já cadastrado)',
  filiacao: 'Filiação (consagrado em outra instituição)',
  novo: 'Candidato (Novo cadastro)',
  existente: 'Progressão (já cadastrado)',
  ministro: 'Progressão (já cadastrado)'
};

const TIPO_REGISTRO_OPTIONS: Array<{ value: 'chegada' | 'progressao' | 'filiacao'; label: string }> = [
  { value: 'chegada', label: TIPO_REGISTRO_LABELS.chegada },
  { value: 'progressao', label: TIPO_REGISTRO_LABELS.progressao },
  { value: 'filiacao', label: TIPO_REGISTRO_LABELS.filiacao },
];

const CATEGORIA_REGISTRO_OPTIONS = [
  'AUTORIZAÇÃO',
  'AUTORIZAÇÃO - NOVO APRESENTADOR',
  'CONSAGRAÇÃO',
  'ORDENAÇÃO',
  'ENTRADA NO PROBATÓRIO',
  'SAÍDA DO PROBATÓRIO',
  'INTEGRAÇÃO',
  'REINTEGRAÇÃO',
];

const DOCUMENTOS_OBRIGATORIOS_CANDIDATO = ['RG', 'CPF', 'COMPROVANTE DE RESIDENCIA'];

const DDDS_BRASIL_VALIDOS = new Set([
  '11', '12', '13', '14', '15', '16', '17', '18', '19',
  '21', '22', '24', '27', '28',
  '31', '32', '33', '34', '35', '37', '38',
  '41', '42', '43', '44', '45', '46', '47', '48', '49',
  '51', '53', '54', '55',
  '61', '62', '63', '64', '65', '66', '67', '68', '69',
  '71', '73', '74', '75', '77', '79',
  '81', '82', '83', '84', '85', '86', '87', '88', '89',
  '91', '92', '93', '94', '95', '96', '97', '98', '99',
]);

function formatDigitsTelefone(val: unknown): string {
  let digits = String(val || '').replace(/\D/g, '');
  if (!digits) return '';

  // Remove DDI 55 somente quando houver 12 ou 13 dígitos e os 2 dígitos seguintes formarem um DDD brasileiro válido.
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    const possivelDdd = digits.slice(2, 4);
    if (DDDS_BRASIL_VALIDOS.has(possivelDdd)) {
      digits = digits.slice(2);
    }
  }

  // Celular nacional com 11 dígitos: (DD) 9XXXX-XXXX
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }

  // Telefone fixo nacional com 10 dígitos: (DD) XXXX-XXXX
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }

  return '';
}

function formatarTelefoneInput(value: unknown): string {
  if (!value) return '';
  const formatted = formatDigitsTelefone(value);
  if (formatted) return formatted;
  return formatPhone(String(value));
}

function formatarTelefonePdf(value: unknown, memberFallback?: unknown): string {
  if (!value && !memberFallback) return '—';

  const regDigits = String(value || '').replace(/\D/g, '');
  const memberDigits = String(memberFallback || '').replace(/\D/g, '');

  // Se o telefone do registro estiver vazio, usa o fallback do membro
  if (!regDigits && memberDigits) {
    const formatted = formatDigitsTelefone(memberDigits);
    if (formatted) return formatted;
  }

  // Critério estrito de truncamento comprovado:
  // 1. regDigits tem exatamente 11 dígitos
  // 2. regDigits começa com "55"
  // 3. regDigits tem DDD brasileiro válido nos dígitos 2 e 3
  // 4. memberDigits tem 12 ou 13 dígitos começando com "55" e o prefixo coincide com regDigits
  if (
    regDigits.length === 11 &&
    regDigits.startsWith('55') &&
    DDDS_BRASIL_VALIDOS.has(regDigits.slice(2, 4)) &&
    (memberDigits.length === 12 || memberDigits.length === 13) &&
    memberDigits.startsWith('55') &&
    memberDigits.startsWith(regDigits)
  ) {
    const formatted = formatDigitsTelefone(memberDigits);
    if (formatted) return formatted;
  }

  // Se não foi truncamento comprovado, formata o valor de value
  const formatted = formatDigitsTelefone(regDigits);
  if (formatted) return formatted;

  // Valores fora do padrão não recebem máscara indevida
  return String(value || memberFallback || '').trim() || '—';
}

function normalizeDocumentoTipo(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

const normalizeTipoRegistro = (value: string) => {
  if (value === 'novo') return 'chegada';
  if (value === 'existente' || value === 'ministro') return 'progressao';
  if (value === 'chegada' || value === 'progressao' || value === 'filiacao') return value;
  return 'chegada';
};

const isConsagracaoTableMissing = (error: any) => {
  const message = String(error?.message || error || '').toLowerCase();
  const code = String(error?.code || '').toUpperCase();
  return code === 'PGRST205' || message.includes("could not find the table 'public.consagracao_registros'");
};

export default function ConsagracaoPage() {
  const { loading } = useRequireSupabaseAuth();
  const supabase = useMemo(() => createClient(), []);
  const { fetchMembers } = useMembers();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const suppressNextSearchRef = useRef(false);
  const suppressIndicadorSearchRef = useRef(false);

  // CSV Import
  const [csvRows, setCsvRows] = useState<any[]>([]);
  const [csvErro, setCsvErro] = useState('');
  const [certificadoEpiscopadoReg, setCertificadoEpiscopadoReg] = useState<any | null>(null);
  const [episcopadoTemplates, setEpiscopadoTemplates] = useState<any[]>([]);
  const [emitindoCertId, setEmitindoCertId] = useState<string | null>(null);
  const episcopadoImgCacheRef = useRef<Record<string, string>>({});
  const [episcopadoTemplateId, setEpiscopadoTemplateId] = useState<string>('');
  const [episcopadoModoCasal, setEpiscopadoModoCasal] = useState<boolean>(false);
  const [episcopadoPeriodo, setEpiscopadoPeriodo] = useState<string>('setembro de 2025');
  const [episcopadoDataEmissao, setEpiscopadoDataEmissao] = useState<string>(
    new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'America/Belem' })
  );
  const [csvSucesso, setCsvSucesso] = useState('');
  const [importing, setImporting] = useState(false);

  const [activeTab, setActiveTab] = useState('registros');
  const [ministryId] = useState<string>('single-tenant');
  const [loadingData, setLoadingData] = useState(true);

  const [nomenclaturas, setNomenclaturas] = useState<OrgNomenclaturasState | null>(null);
  const [supervisoes, setSupervisoes] = useState<SimpleOption[]>([]);
  const [campos, setCampos] = useState<SimpleOption[]>([]);
  const [congregacoes, setCongregacoes] = useState<SimpleOption[]>([]);
  const [cargosMinisteriais] = useState<CargoMinisterial[]>(() => getCargosMinisteriais());

  const [registros, setRegistros] = useState<any[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;
  const [showForm, setShowForm] = useState(false);
  const [editingRegistro, setEditingRegistro] = useState<any | null>(null);
  const [statusMensagem, setStatusMensagem] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [processModalOpen, setProcessModalOpen] = useState(false);
  const [modalPdfOpen, setModalPdfOpen] = useState(false);
  const [processRegistro, setProcessRegistro] = useState<any | null>(null);
  const [processandoStatus, setProcessandoStatus] = useState(false);
  const [processModalErro, setProcessModalErro] = useState('');
  const [consagracaoModuleReady, setConsagracaoModuleReady] = useState(true);
  const [candidatoDocumentos, setCandidatoDocumentos] = useState<any | null>(null);
  const [ministerDocsToShow, setMinisterDocsToShow] = useState<any | null>(null);
  const [documentosStatus, setDocumentosStatus] = useState<Record<string, { total: number; tipos: string[] }>>({});

  const [memberQuery, setMemberQuery] = useState('');
  const [memberResults, setMemberResults] = useState<Member[]>([]);
  const [memberOpen, setMemberOpen] = useState(false);

  const [indicadorQuery, setIndicadorQuery] = useState('');
  const [indicadorResults, setIndicadorResults] = useState<Member[]>([]);
  const [indicadorOpen, setIndicadorOpen] = useState(false);
  const [fotoBloqueada, setFotoBloqueada] = useState(false);

  // Estados para Impressão da Ficha
  const [configIgreja, setConfigIgreja] = useState({
    nome: 'Igreja/Ministério',
    endereco: '',
    cnpj: '',
    telefone: '',
    email: '',
    logo: ''
  });
  const [membroImprimindo, setMembroImprimindo] = useState<any | null>(null);
  const [fichaAcpStatus, setFichaAcpStatus] = useState<string>('');
  const [fichaAcpLoading, setFichaAcpLoading] = useState(false);

  useEffect(() => {
    fetchConfiguracaoIgrejaFromSupabase(supabase)
      .then(setConfigIgreja)
      .catch(() => null);
  }, [supabase]);

  const handleImprimirFicha = async (reg: any) => {
    setFichaAcpStatus('');
    setFichaAcpLoading(false);
    setMembroImprimindo(reg);
  };

  // Regiões customizadas
  const REGIOES_PADRAO = ['COMIEADEPA', 'MARABÁ', 'SANTARÉM', 'SEGUNDA CHAMADA'];
  const [regioesList, setRegioesList] = useState<string[]>(REGIOES_PADRAO);
  const [novaRegiao, setNovaRegiao] = useState('');
  const [showNovaRegiao, setShowNovaRegiao] = useState(false);

  // Filtros da aba Lista
  const [filtroCategoria, setFiltroCategoria] = useState('');
  const [filtroRegiao, setFiltroRegiao] = useState('');
  const [filtroSupervisao, setFiltroSupervisao] = useState('');
  const [filtroCampo, setFiltroCampo] = useState('');
  const [filtroBusca, setFiltroBusca] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');

  useEffect(() => {
    setCurrentPage(1);
  }, [filtroCategoria, filtroRegiao, filtroSupervisao, filtroCampo, filtroBusca, filtroStatus]);

  const todayIso = () => new Date().toISOString().slice(0, 10);

  const [formRegistro, setFormRegistro] = useState({
    tipo_registro: 'chegada',
    categoria_registro: '',
    member_id: '',
    numero_processo: '',
    data_processo: todayIso(),
    cpf: '',
    nome: '',
    data_nascimento: '',
    sexo: 'MASCULINO',
    rg: '',
    orgao_emissor: '',
    estado_civil: '',
    nacionalidade: '',
    naturalidade: '',
    uf: '',
    email: '',
    telefone: '',
    nome_pai: '',
    nome_mae: '',
    nome_conjuge: '',
    matricula: '',
    supervisao_id: '',
    campo_id: '',
    congregacao_id: '',
    cargo_ocupa: '',
    cargo_pretendido: '',
    pastor_solicitante: '',
    origem_instituicao: '',
    origem_cidade: '',
    origem_uf: '',
    origem_data_consagracao: '',
    data_autorizacao: '',
    status_processo: 'em_processo',
    observacoes: '',
    foto_url: '',
    // Endereço
    endereco: '',
    numero_endereco: '',
    bairro: '',
    complemento: '',
    cidade: '',
    uf_endereco: '',
    cep: '',
    // Formação e dados extras
    escolaridade: '',
    curso_teologico: '',
    cargo_anterior: '',
    mat_pr_solicitante: '',
    doc_pendente: false,
    data_registro: '',
    regiao: ''
  });

  // Regularização de Homologados
  const [candidatosReg, setCandidatosReg] = useState<any[]>([]);
  const [loadingReg, setLoadingReg] = useState(false);
  const [errosReg, setErrosReg] = useState<string[]>([]);
  const [sucessoReg, setSucessoReg] = useState('');
  const [executandoReg, setExecutandoReg] = useState(false);
  const [regularizandoId, setRegularizandoId] = useState<string | null>(null);

  const handleRegularizarIndividual = async (c: any) => {
    if (executandoReg || regularizandoId || c.bloqueado_lote) return;
    const confirmMsg =
      `Confirmar regularização assistida do processo ${c.numero_processo || '—'} (${c.nome})?\n\n` +
      `Ação recomendada: ${c.acao_recomendada || c.status_previsto}\n` +
      `Os dados oficiais já consolidados em Dados de Ministros serão preservados.`;
    if (!window.confirm(confirmMsg)) return;

    setRegularizandoId(c.id);
    setErrosReg([]);
    setSucessoReg('');
    try {
      const res = await authenticatedFetch('/api/v1/secretaria/consagracao/regularizar-homologados', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ processo_id: c.id }),
      });
      const payload = await res.json().catch(() => null as any);
      if (res.ok && payload?.ok) {
        setSucessoReg(
          `Processo ${c.numero_processo || ''} regularizado com sucesso (Matrícula: ${payload.matricula || '—'}).`
        );
        loadInitialData();
        carregarCandidatosRegularizacao();
      } else {
        setErrosReg([payload?.error || 'Erro ao regularizar processo individualmente.']);
      }
    } catch {
      setErrosReg(['Erro de conexão ao regularizar processo individualmente.']);
    } finally {
      setRegularizandoId(null);
    }
  };

  const carregarCandidatosRegularizacao = async () => {
    setLoadingReg(true);
    setErrosReg([]);
    setSucessoReg('');
    try {
      const res = await authenticatedFetch('/api/v1/secretaria/consagracao/regularizar-homologados');
      if (res.ok) {
        const payload = await res.json();
        setCandidatosReg(payload.data || []);
      } else {
        setErrosReg(['Falha ao carregar candidatos elegíveis.']);
      }
    } catch {
      setErrosReg(['Erro de conexão ao buscar candidatos elegíveis.']);
    } finally {
      setLoadingReg(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'regularizar') {
      carregarCandidatosRegularizacao();
    }
  }, [activeTab]);




  const loadInitialData = async () => {
    setLoadingData(true);
    try {
      const orgNomes = await loadOrgNomenclaturasFromSupabaseOrMigrate(supabase, { syncLocalStorage: false });
      setNomenclaturas(orgNomes);

      const [estruturaRes, registrosRes] = await Promise.all([
        authenticatedFetch('/api/v1/secretaria/estrutura'),
        authenticatedFetch('/api/v1/secretaria/consagracao')
      ]);

      if (estruturaRes.ok) {
        const estruturaJson = await estruturaRes.json().catch(() => null as any);
        setSupervisoes((estruturaJson?.supervisoes as SimpleOption[]) || []);
        setCampos((estruturaJson?.campos as SimpleOption[]) || []);
        setCongregacoes((estruturaJson?.congregacoes as SimpleOption[]) || []);
      }

      if (!registrosRes.ok) {
        const payload = await registrosRes.json().catch(() => null as any);
        if (isConsagracaoTableMissing(payload?.error)) {
          setConsagracaoModuleReady(false);
          setStatusMensagem('Módulo Consagração indisponível: tabela public.consagracao_registros não encontrada. Aplique as migrations de Consagração no Supabase.');
          setRegistros([]);
        }
      } else {
        const payload = await registrosRes.json().catch(() => null as any);
        setConsagracaoModuleReady(true);
        const rows = (payload?.data as any[]) || [];
        setRegistros(rows);
        void loadDocumentosStatus(rows);
      }
    } catch (err) {
      console.error('[consagracao] erro ao carregar dados iniciais:', err);
    } finally {
      setLoadingData(false);
    }
  };

  const loadDocumentosStatus = async (rows: any[]) => {
    const ids = rows.map((r) => String(r.id || '')).filter(Boolean);
    if (ids.length === 0) {
      setDocumentosStatus({});
      return;
    }

    const params = new URLSearchParams({ ids: ids.join(',') });
    const res = await authenticatedFetch(`/api/v1/secretaria/consagracao/documentos-status?${params.toString()}`);
    if (!res.ok) {
      setDocumentosStatus({});
      return;
    }
    const payload = await res.json().catch(() => null as any);
    setDocumentosStatus((payload?.data as Record<string, { total: number; tipos: string[] }>) || {});
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalPdfOpen) {
        setModalPdfOpen(false);
      }
    };
    if (modalPdfOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [modalPdfOpen]);

  useEffect(() => {
    if (!loading) {
      loadInitialData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  useEffect(() => {
    if (formRegistro.tipo_registro !== 'progressao') {
      setMemberQuery('');
      setMemberResults([]);
      setMemberOpen(false);
      setFotoBloqueada(false);
      return;
    }
  }, [formRegistro.tipo_registro]);

  useEffect(() => {
    let cancelled = false;
    const query = memberQuery.trim();

    if (suppressNextSearchRef.current) {
      suppressNextSearchRef.current = false;
      setMemberOpen(false);
      return;
    }
    if (query.length < 3) {
      setMemberResults([]);
      setMemberOpen(false);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await fetchMembers(1, 20, { status: 'active', search: query });
        const list = ((res as any)?.data || []) as Member[];
        if (!cancelled) {
          setMemberResults(list);
          setMemberOpen(true);
        }
      } catch {
        if (!cancelled) {
          setMemberResults([]);
          setMemberOpen(true);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [memberQuery, fetchMembers, formRegistro.tipo_registro]);

  useEffect(() => {
    let cancelled = false;
    const query = indicadorQuery.trim();

    if (suppressIndicadorSearchRef.current) {
      suppressIndicadorSearchRef.current = false;
      setIndicadorOpen(false);
      return;
    }
    if (query.length < 3) {
      setIndicadorResults([]);
      setIndicadorOpen(false);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await fetchMembers(1, 20, { status: 'active', search: query });
        const list = ((res as any)?.data || []) as Member[];
        if (!cancelled) {
          setIndicadorResults(list);
          setIndicadorOpen(true);
        }
      } catch {
        if (!cancelled) {
          setIndicadorResults([]);
          setIndicadorOpen(true);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [indicadorQuery, fetchMembers]);

  const handleSelectIndicador = (member: Member) => {
    const cf = ((member as any).custom_fields || {}) as Record<string, any>;
    const matricula = (member as any).matricula || cf.matricula || '';

    const normalizeText = (value: unknown) =>
      String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase();

    const findOptionIdByName = (options: SimpleOption[], rawName: unknown) => {
      const target = normalizeText(rawName);
      if (!target) return '';
      const found = options.find((opt) => normalizeText(opt.nome) === target);
      return found?.id || '';
    };

    const memberSupervisaoIdRaw =
      String((member as any).supervisao_id || cf.supervisao_id || '') ||
      findOptionIdByName(
        supervisoes,
        (member as any).supervisao || cf.supervisao || cf.regional || cf.divisao3
      );

    const memberCampoIdRaw =
      String((member as any).campo_id || cf.campo_id || '') ||
      findOptionIdByName(
        campos,
        (member as any).campo || cf.campo || cf.setor || cf.divisao2
      );

    const campoFromId = campos.find((c) => c.id === memberCampoIdRaw) || null;
    const memberSupervisaoId = memberSupervisaoIdRaw || campoFromId?.supervisao_id || '';
    const memberCampoId = memberCampoIdRaw || '';

    setFormRegistro((prev) => ({
      ...prev,
      pastor_solicitante: member.name || (member as any).nome || '',
      mat_pr_solicitante: matricula,
      supervisao_id: memberSupervisaoId,
      campo_id: memberCampoId,
    }));
    suppressIndicadorSearchRef.current = true;
    setIndicadorQuery(member.name || (member as any).nome || '');
    setIndicadorOpen(false);
  };

  const compressImage = (base64: string): Promise<string> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(base64);

        const maxSize = 480;
        const ratio = img.width / img.height;
        let width = maxSize;
        let height = maxSize;
        if (ratio > 1) {
          height = Math.round(maxSize / ratio);
        } else {
          width = Math.round(maxSize * ratio);
        }

        canvas.width = width;
        canvas.height = height;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.8);
        resolve(compressed);
      };
      img.src = base64;
    });
  };

  const handleFotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      const result = event.target?.result as string;
      const compressed = await compressImage(result);
      setFormRegistro((prev) => ({ ...prev, foto_url: compressed }));
      setFotoBloqueada(false);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const resetForm = () => {
    setFormRegistro({
      tipo_registro: 'chegada',
      categoria_registro: '',
      member_id: '',
      numero_processo: '',
      data_processo: todayIso(),
      cpf: '',
      nome: '',
      data_nascimento: '',
      sexo: 'MASCULINO',
      rg: '',
      orgao_emissor: '',
      estado_civil: '',
      nacionalidade: '',
      naturalidade: '',
      uf: '',
      email: '',
      telefone: '',
      nome_pai: '',
      nome_mae: '',
      nome_conjuge: '',
      matricula: '',
      supervisao_id: '',
      campo_id: '',
      congregacao_id: '',
      cargo_ocupa: '',
      cargo_pretendido: '',
      pastor_solicitante: '',
      origem_instituicao: '',
      origem_cidade: '',
      origem_uf: '',
      origem_data_consagracao: '',
      data_autorizacao: '',
      status_processo: 'em_processo',
      observacoes: '',
      foto_url: '',
      // Endereço
      endereco: '',
      numero_endereco: '',
      bairro: '',
      complemento: '',
      cidade: '',
      uf_endereco: '',
      cep: '',
      // Formação e dados extras
      escolaridade: '',
      curso_teologico: '',
      cargo_anterior: '',
      mat_pr_solicitante: '',
      doc_pendente: false,
      data_registro: '',
      regiao: ''
    });
    setEditingRegistro(null);
    setMemberQuery('');
    setMemberResults([]);
    setMemberOpen(false);
    setIndicadorQuery('');
    setIndicadorResults([]);
    setIndicadorOpen(false);
    setFotoBloqueada(false);
  };

  // ─── CSV IMPORT ─────────────────────────────────────────────
  const parseCsvDate = (raw: string): string => {
    if (!raw) return '';
    // "Apr 1, 1978 12:00 am" or "Jan 10, 1980 12:00 am"
    const meses: Record<string, string> = {
      Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
      Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12'
    };
    const m = raw.match(/(\w+)\s+(\d+),\s*(\d{4})/);
    if (m) {
      const mes = meses[m[1]] || '01';
      const dia = m[2].padStart(2, '0');
      return `${m[3]}-${mes}-${dia}`;
    }
    // ISO or dd/mm/yyyy
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
    const dmy = raw.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2,'0')}-${dmy[1].padStart(2,'0')}`;
    return '';
  };

  const handleCsvConsagracao = (file: File) => {
    setCsvErro('');
    setCsvSucesso('');
    setCsvRows([]);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (lines.length < 2) { setCsvErro('Arquivo vazio ou sem dados.'); return; }
        const sep = lines[0].includes(';') ? ';' : ',';
        const headers = lines[0].split(sep).map(h => h.trim().replace(/^"|"$/g, '').toUpperCase());
        const idx = (...names: string[]) => {
          for (const n of names) {
            const i = headers.findIndex(h => h.replace(/[\s_]+/g, ' ').includes(n.toUpperCase()));
            if (i >= 0) return i;
          }
          return -1;
        };
        const colNprocesso = idx('NPROCESSO', 'NUM PROCESSO', 'NUMERO PROCESSO');
        const colAno       = idx('ANO DO PROCESSO', 'ANO');
        const colNome      = idx('NOME CANDIDATO', 'NOME');
        const colCpf       = idx('CPF');
        const colRg        = idx('RG');
        const colSexo      = idx('SEXO');
        const colNasc      = idx('DNASCIMENTO', 'DATA NASCIMENTO', 'DATA DE NASCIMENTO');
        const colEstCivil  = idx('ESTADO CIVIL');
        const colMae       = idx('MÃE', 'MAE', 'NOME MAE');
        const colPai       = idx('PAI', 'NOME PAI');
        const colNat       = idx('NATURALIDADE');
        const colEmail     = idx('EMAIL');
        const colCelular   = idx('CELULAR', 'TELEFONE');
        const colMatricula = idx('MATRICULA');
        const colCargo     = idx('CARGO PR', 'CARGO PRETENDIDO');
        const colCargAnt   = idx('CARGO ANTERIOR');
        const colCampo     = idx('CAMPO');
        const colSup       = idx('SUPERVISAO', 'SUPERVISÃO');
        const colIndicacao = idx('INDICAÇÃO', 'INDICACAO');
        const colMatPr     = idx('MAT PR SOLICITANTE');
        const colCateg     = idx('CATEGORIA DO REGISTRO');
        const colRegiao    = idx('REGIÃO', 'REGIAO');
        const colStatus    = idx('STATUS');
        const colDataProc  = idx('DATA DO PROCESSO');
        const colDataReg   = idx('DATA DE REGISTRO', 'DATA REGISTRO');
        const colEndereco  = idx('ENDEREÇO', 'ENDERECO');
        const colNumEnd    = idx('NUM ENDEREÇO', 'NUM ENDERECO');
        const colCompl     = idx('COMPLEMENTO END', 'COMPLEMENTO');
        const colBairro    = idx('BAIRRO END', 'BAIRRO');
        const colCidade    = idx('CIDADE END', 'CIDADE');
        const colUfEnd     = idx('UF END');
        const colCep       = idx('CEP END', 'CEP');
        const colEscol     = idx('ESCOLARIDADE');
        const colCurso     = idx('CURSO TEOLOGICO', 'CURSO TEOLÓGICO');
        const colDoc       = idx('DOC PENDENTE');

        const rows: any[] = [];
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(sep).map(c => c.trim().replace(/^"|"$/g, ''));
          if (cols.every(c => !c)) continue;
          const get = (ci: number) => ci >= 0 ? (cols[ci] || '') : '';
          const nome = get(colNome).toUpperCase();
          if (!nome) continue; // pula linhas sem nome
          const ano = get(colAno) || String(new Date().getFullYear());
          const nproc = get(colNprocesso);
          rows.push({
            numero_processo: nproc ? (nproc.includes('/') ? nproc : `${nproc}/${ano}`) : '',
            nome,
            cpf: get(colCpf),
            rg: get(colRg),
            sexo: get(colSexo).toUpperCase() || 'MASCULINO',
            data_nascimento: parseCsvDate(get(colNasc)),
            estado_civil: get(colEstCivil).toUpperCase(),
            nome_mae: get(colMae).toUpperCase(),
            nome_pai: get(colPai).toUpperCase(),
            naturalidade: get(colNat).toUpperCase(),
            email: get(colEmail).toLowerCase(),
            telefone: get(colCelular),
            matricula: get(colMatricula),
            cargo_pretendido: get(colCargo).toUpperCase(),
            cargo_anterior: get(colCargAnt).toUpperCase(),
            campo: get(colCampo),
            supervisao: get(colSup),
            pastor_solicitante: get(colIndicacao).toUpperCase(),
            mat_pr_solicitante: get(colMatPr),
            categoria_registro: get(colCateg).toUpperCase(),
            regiao: get(colRegiao).toUpperCase(),
            status_processo: (() => {
              const s = get(colStatus).toLowerCase();
              if (s.includes('indeferido')) return 'indeferir';
              // Importação CSV não pode homologar diretamente (evita homologados órfãos sem efetivação ministerial)
              if (s.includes('homolog') || (s.includes('deferido') && !s.includes('in'))) return 'deferir';
              return 'em_processo';
            })(),
            status_csv_era_homologado: get(colStatus).toLowerCase().includes('homolog'),
            data_processo: parseCsvDate(get(colDataProc)),
            data_registro: parseCsvDate(get(colDataReg)),
            endereco: get(colEndereco).toUpperCase(),
            numero_endereco: get(colNumEnd),
            complemento: get(colCompl).toUpperCase(),
            bairro: get(colBairro).toUpperCase(),
            cidade: get(colCidade).toUpperCase(),
            uf_endereco: get(colUfEnd).toUpperCase().slice(0, 2),
            cep: get(colCep),
            escolaridade: get(colEscol).toUpperCase(),
            curso_teologico: get(colCurso).toUpperCase(),
            doc_pendente: ['sim','yes','true','1'].includes(get(colDoc).toLowerCase()),
          });
        }
        setCsvRows(rows);
      } catch { setCsvErro('Erro ao ler o arquivo. Verifique o formato.'); }
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handleImportarCsvConsagracao = async () => {
    if (csvRows.length === 0 || !ministryId) return;
    setImporting(true);
    setCsvErro('');
    setCsvSucesso('');
    let importados = 0;
    const erros: string[] = [];
    for (const row of csvRows) {
      const { campo, supervisao, status_csv_era_homologado, ...rest } = row;
      void status_csv_era_homologado;
      // Resolve campo_id / supervisao_id por nome (best-effort)
      const campoFound = campos.find(c => c.nome.toUpperCase() === (campo || '').toUpperCase());
      const supFound = supervisoes.find(s => s.nome.toUpperCase() === (supervisao || '').toUpperCase());
      const payload: Record<string, any> = {
        ...rest,
        categoria_registro: rest.categoria_registro || null,
        regiao: rest.regiao || null,
        status_processo: rest.status_processo === 'homologar' ? 'deferir' : (rest.status_processo || 'em_processo'),
        campo_id: campoFound?.id || null,
        supervisao_id: supFound?.id || campoFound?.supervisao_id || null,
        tipo_registro: 'chegada',
      };
      // Limpar strings vazias para null
      for (const k of Object.keys(payload)) {
        if (payload[k] === '') payload[k] = null;
      }
      const res = await authenticatedFetch('/api/v1/secretaria/consagracao', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null as any);
        const msg = errJson?.error || 'Erro ao importar registro.';
        erros.push(`${row.nome}: ${msg}`);
      } else {
        importados++;
      }
    }
    setImporting(false);
    if (erros.length > 0) setCsvErro(`${erros.length} erro(s): ${erros.slice(0, 3).join('; ')}`);
    if (importados > 0) {
      setCsvSucesso(`${importados} registro(s) importado(s) com sucesso!`);
      setCsvRows([]);
      if (csvInputRef.current) csvInputRef.current.value = '';
      loadInitialData();
    }
  };
  // ──────────────────────────────────────────────────────────────



  const handleSelectMember = (member: Member) => {
    const cf = ((member as any).custom_fields || {}) as Record<string, any>;
    const fotoUrl = (member as any).foto_url || cf.fotoUrl || '';
    const cargoOcupa =
      (member as any).cargo_ministerial ||
      cf.cargoMinisterial ||
      (member as any).occupation ||
      cf.qualFuncao ||
      cf.cargo ||
      '';
    const processDate = new Date().toISOString().slice(0, 10);

    const normalizeText = (value: unknown) =>
      String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase();

    const findOptionIdByName = (options: SimpleOption[], rawName: unknown) => {
      const target = normalizeText(rawName);
      if (!target) return '';
      const found = options.find((opt) => normalizeText(opt.nome) === target);
      return found?.id || '';
    };

    const memberSupervisaoIdRaw =
      String((member as any).supervisao_id || cf.supervisao_id || '') ||
      findOptionIdByName(
        supervisoes,
        (member as any).supervisao || cf.supervisao || cf.regional || cf.divisao3
      );

    const memberCampoIdRaw =
      String((member as any).campo_id || cf.campo_id || '') ||
      findOptionIdByName(
        campos,
        (member as any).campo || cf.campo || cf.setor || cf.divisao2
      );

    const memberCongregacaoIdRaw =
      String((member as any).congregacao_id || cf.congregacao_id || '') ||
      findOptionIdByName(
        congregacoes,
        (member as any).congregacao || cf.congregacao || cf.igreja || cf.divisao1
      );

    const campoFromId = campos.find((c) => c.id === memberCampoIdRaw) || null;
    const congregacaoFromId = congregacoes.find((c) => c.id === memberCongregacaoIdRaw) || null;
    const campoFromCongregacao = congregacaoFromId?.campo_id
      ? campos.find((c) => c.id === congregacaoFromId.campo_id) || null
      : null;

    const memberSupervisaoId =
      memberSupervisaoIdRaw ||
      campoFromId?.supervisao_id ||
      congregacaoFromId?.supervisao_id ||
      campoFromCongregacao?.supervisao_id ||
      '';

    const memberCampoId =
      memberCampoIdRaw ||
      congregacaoFromId?.campo_id ||
      '';

    const memberCongregacaoId = memberCongregacaoIdRaw || '';

    suppressNextSearchRef.current = true;
    setMemberQuery(member.name || (member as any).nome || '');
    setMemberOpen(false);
    setFotoBloqueada(Boolean(fotoUrl));
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.nome;
      delete next.member_id;
      return next;
    });

    setFormRegistro((prev) => ({
      ...prev,
      member_id: member.id,
      nome: member.name || (member as any).nome || prev.nome,
      cpf: formatCpf((member as any).cpf || cf.cpf || prev.cpf || ''),
      data_nascimento: (member as any).birth_date || (member as any).data_nascimento || prev.data_nascimento,
      sexo: (member as any).gender || (member as any).sexo || prev.sexo,
      rg: (member as any).rg || cf.rg || prev.rg,
      estado_civil: (member as any).estado_civil || cf.estadoCivil || prev.estado_civil,
      nacionalidade: (member as any).nacionalidade || cf.nacionalidade || prev.nacionalidade,
      naturalidade: (member as any).naturalidade || cf.naturalidade || prev.naturalidade,
      uf: (member as any).uf || cf.uf || prev.uf,
      email: (member as any).email || cf.email || prev.email,
      telefone: formatarTelefoneInput((member as any).celular || (member as any).phone || cf.celular || prev.telefone || ''),
      nome_pai: (member as any).nome_pai || cf.nomePai || prev.nome_pai,
      nome_mae: (member as any).nome_mae || cf.nomeMae || prev.nome_mae,
      nome_conjuge: (member as any).nome_conjuge || cf.nomeConjuge || prev.nome_conjuge,
      matricula: (member as any).matricula || cf.matricula || prev.matricula,
      data_processo: prev.data_processo || processDate,
      supervisao_id: memberSupervisaoId || '',
      campo_id: memberCampoId || '',
      congregacao_id: memberCongregacaoId || '',
      cargo_ocupa: cargoOcupa || prev.cargo_ocupa,
      pastor_solicitante: prev.pastor_solicitante,
      foto_url: fotoUrl || prev.foto_url
    }));
  };

  const syncMemberProgressStatus = async (
    memberId: string,
    processStatus: string,
    cargoPretendido: string,
    cargoOcupa: string
  ) => {
    if (!memberId) return;

    const memberRes = await authenticatedFetch(`/api/v1/members/${memberId}`);
    if (!memberRes.ok) {
      const payload = await memberRes.json().catch(() => null as any);
      console.error('Erro ao carregar membro para sincronizar status de consagração:', payload?.error || 'Falha');
      return;
    }

    const existingMember = await memberRes.json().catch(() => null as any);
    const currentCustomFields =
      existingMember?.custom_fields && typeof existingMember.custom_fields === 'object'
        ? (existingMember.custom_fields as Record<string, any>)
        : {};

    const nextCustomFields = {
      ...currentCustomFields,
      consagracaoStatus: processStatus === 'em_processo' ? 'em_processo' : null,
      consagracaoCargoPretendido: cargoPretendido || null,
      consagracaoCargoOcupado: cargoOcupa || null,
      consagracaoAtualizadoEm: new Date().toISOString(),
    };

    const updateRes = await authenticatedFetch(`/api/v1/members/${memberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ custom_fields: nextCustomFields }),
    });

    if (!updateRes.ok) {
      const payload = await updateRes.json().catch(() => null as any);
      console.error('Erro ao sincronizar status de consagração no membro:', payload?.error || 'Falha');
    }
  };

  const handleSaveRegistro = async () => {
    if (!consagracaoModuleReady) {
      setStatusMensagem('Não foi possível salvar: a tabela de Consagração não existe no banco. Aplique as migrations do módulo.');
      return;
    }

    if (!ministryId) {
      setStatusMensagem('Erro ao salvar: ministério não identificado para este usuário. Recarregue a página ou verifique o vínculo de acesso.');
      return;
    }

    const tipoRegistro = normalizeTipoRegistro(formRegistro.tipo_registro);
    const nextErrors: Record<string, string> = {};

    if (!formRegistro.nome.trim()) {
      nextErrors.nome = 'Nome completo é obrigatório.';
    }

    if (!formRegistro.cargo_pretendido) {
      nextErrors.cargo_pretendido = 'Selecione o cargo pretendido.';
    }

    if (tipoRegistro === 'progressao') {
      if (!formRegistro.member_id) {
        nextErrors.member_id = 'Selecione um ministro da busca para progressão.';
      }
      if (!formRegistro.cargo_ocupa) {
        nextErrors.cargo_ocupa = 'Informe o cargo que ocupa.';
      }
    }

    if (tipoRegistro === 'filiacao' && !formRegistro.origem_instituicao.trim()) {
      nextErrors.origem_instituicao = 'Instituição de origem é obrigatória para filiação.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setStatusMensagem('Preencha os campos obrigatórios destacados em vermelho.');
      return;
    }

    if (formRegistro.status_processo === 'homologar') {
      setStatusMensagem('A homologação não pode ser feita pela edição do cadastro. Salve como Em Processo ou Deferido e utilize Processar → Homologar.');
      return;
    }

    setFieldErrors({});

    const payload = {
            member_id: tipoRegistro === 'progressao' ? formRegistro.member_id || null : null,
      tipo_registro: tipoRegistro,
      regiao: formRegistro.regiao || null,
      categoria_registro: formRegistro.categoria_registro || null,
      numero_processo: formRegistro.numero_processo || null,
      data_processo: formRegistro.data_processo || null,
      cpf: formRegistro.cpf || null,
      nome: formRegistro.nome,
      data_nascimento: formRegistro.data_nascimento || null,
      sexo: formRegistro.sexo || null,
      rg: formRegistro.rg || null,
      orgao_emissor: formRegistro.orgao_emissor || null,
      estado_civil: formRegistro.estado_civil || null,
      nacionalidade: formRegistro.nacionalidade || null,
      naturalidade: formRegistro.naturalidade || null,
      uf: formRegistro.uf || null,
      email: formRegistro.email || null,
      telefone: formRegistro.telefone || null,
      nome_pai: formRegistro.nome_pai || null,
      nome_mae: formRegistro.nome_mae || null,
      nome_conjuge: formRegistro.nome_conjuge || null,
      matricula: formRegistro.matricula || null,
      supervisao_id: formRegistro.supervisao_id || null,
      campo_id: formRegistro.campo_id || null,
      congregacao_id: formRegistro.congregacao_id || null,
      cargo_ocupa: formRegistro.cargo_ocupa || null,
      cargo_pretendido: formRegistro.cargo_pretendido || null,
      pastor_solicitante: formRegistro.pastor_solicitante || null,
      origem_instituicao: formRegistro.origem_instituicao || null,
      origem_cidade: formRegistro.origem_cidade || null,
      origem_uf: formRegistro.origem_uf || null,
      origem_data_consagracao: formRegistro.origem_data_consagracao || null,
      data_autorizacao: formRegistro.data_autorizacao || null,
      status_processo: formRegistro.status_processo || 'em_processo',
      observacoes: formRegistro.observacoes || null,
      foto_url: formRegistro.foto_url || null,
      // Endereço
      endereco: formRegistro.endereco || null,
      numero_endereco: formRegistro.numero_endereco || null,
      bairro: formRegistro.bairro || null,
      complemento: formRegistro.complemento || null,
      cidade: formRegistro.cidade || null,
      uf_endereco: formRegistro.uf_endereco || null,
      cep: formRegistro.cep || null,
      // Formação e dados extras
      escolaridade: formRegistro.escolaridade || null,
      curso_teologico: formRegistro.curso_teologico || null,
      cargo_anterior: formRegistro.cargo_anterior || null,
      mat_pr_solicitante: formRegistro.mat_pr_solicitante || null,
      doc_pendente: formRegistro.doc_pendente ?? false,
      data_registro: formRegistro.data_registro || null
    };

    const normalizedPayload = normalizePayloadToUppercase(payload);
    if (typeof normalizedPayload.email === 'string') {
      normalizedPayload.email = normalizedPayload.email.toLowerCase();
    }

    if (editingRegistro) {
      const res = await authenticatedFetch('/api/v1/secretaria/consagracao', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingRegistro.id,
          ...normalizedPayload,
          updated_at: new Date().toISOString(),
        }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null as any);
        if (isConsagracaoTableMissing(payload?.error)) {
          setConsagracaoModuleReady(false);
          setStatusMensagem('Módulo Consagração indisponível: tabela public.consagracao_registros não encontrada. Aplique as migrations de Consagração no Supabase.');
          return;
        }
        setStatusMensagem(`Erro ao atualizar registro: ${payload?.error || 'Falha ao atualizar registro.'}`);
        return;
      }
    } else {
      const res = await authenticatedFetch('/api/v1/secretaria/consagracao', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalizedPayload),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null as any);
        if (isConsagracaoTableMissing(payload?.error)) {
          setConsagracaoModuleReady(false);
          setStatusMensagem('Módulo Consagração indisponível: tabela public.consagracao_registros não encontrada. Aplique as migrations de Consagração no Supabase.');
          return;
        }
        setStatusMensagem(`Erro ao criar registro: ${payload?.error || 'Falha ao criar registro.'}`);
        return;
      }
    }

    if (tipoRegistro === 'progressao' && formRegistro.member_id) {
      await syncMemberProgressStatus(
        formRegistro.member_id,
        formRegistro.status_processo || 'em_processo',
        formRegistro.cargo_pretendido,
        formRegistro.cargo_ocupa
      );
    }

    setStatusMensagem('Registro salvo.');
    resetForm();
    setShowForm(false);
    setActiveTab('registros');
    const registrosRes = await authenticatedFetch('/api/v1/secretaria/consagracao');
    if (registrosRes.ok) {
      const payload = await registrosRes.json().catch(() => null as any);
      const rows = (payload?.data as any[]) || [];
      setRegistros(rows);
      void loadDocumentosStatus(rows);
    }
  };

  const handleDeleteRegistro = async (id: string) => {
    if (!consagracaoModuleReady) {
      setStatusMensagem('Módulo Consagração indisponível: tabela de registros não encontrada no banco.');
      return;
    }

    const res = await authenticatedFetch('/api/v1/secretaria/consagracao', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => null as any);
      if (isConsagracaoTableMissing(payload?.error)) {
        setConsagracaoModuleReady(false);
        setStatusMensagem('Módulo Consagração indisponível: tabela public.consagracao_registros não encontrada. Aplique as migrations de Consagração no Supabase.');
        return;
      }
      setStatusMensagem('Erro ao remover registro.');
      return;
    }
    setRegistros((prev) => {
      const next = prev.filter((r) => r.id !== id);
      void loadDocumentosStatus(next);
      return next;
    });
  };

  const handleUpdateStatus = async (status: string) => {
    if (!consagracaoModuleReady) {
      setStatusMensagem('Módulo Consagração indisponível: tabela de registros não encontrada no banco.');
      return;
    }

    if (!processRegistro || processandoStatus) return;

    if (status === 'homologar') {
      const confirmResult = window.confirm(
        'Tem certeza que deseja homologar este processo? Esta ação efetivará o cadastro ministerial oficial, gerará matrícula/histórico e encerrará o processo definitivamente.'
      );
      if (!confirmResult) return;
    }

    setProcessandoStatus(true);
    setProcessModalErro('');

    try {
      const res = await authenticatedFetch('/api/v1/secretaria/consagracao', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: processRegistro.id,
          status_processo: status,
          updated_at: new Date().toISOString(),
        }),
      });
      const payload = await res.json().catch(() => null as any);

      if (!res.ok) {
        if (isConsagracaoTableMissing(payload?.error)) {
          setConsagracaoModuleReady(false);
          setStatusMensagem('Módulo Consagração indisponível: tabela public.consagracao_registros não encontrada. Aplique as migrations de Consagração no Supabase.');
          return;
        }
        const errMsg = payload?.error || `Erro ao atualizar status (HTTP ${res.status}).`;
        setProcessModalErro(errMsg);
        setStatusMensagem(`Erro ao atualizar status: ${errMsg}`);
        return;
      }

      const updatedRow = payload?.data || { ...processRegistro, status_processo: status };
      setRegistros((prev) =>
        prev.map((r) => (r.id === processRegistro.id ? { ...r, ...updatedRow } : r))
      );

      const tipoProcesso = normalizeTipoRegistro(processRegistro.tipo_registro || '');
      const memberIdParaSync = updatedRow.member_id || processRegistro.member_id;
      if (tipoProcesso === 'progressao' && memberIdParaSync && (status === 'em_processo' || status === 'indeferir')) {
        await syncMemberProgressStatus(
          memberIdParaSync,
          status,
          processRegistro.cargo_pretendido || '',
          processRegistro.cargo_ocupa || ''
        );
      }

      if (status === 'homologar') {
        const hom = payload?.homologacao;
        const warnings = Array.isArray(payload?.warnings) ? payload.warnings : [];
        const acaoLabel = hom?.acao_membro === 'criado' ? 'criado' : 'atualizado';
        const matLabel = hom?.matricula || updatedRow?.matricula || '—';
        const avisoSuffix = warnings.length > 0 ? ` Avisos Drive: ${warnings.join(' | ')}` : '';
        setStatusMensagem(
          `Processo ${processRegistro.numero_processo || ''} homologado com sucesso! Ministro ${acaoLabel} no cadastro oficial (Matrícula: ${matLabel}).${avisoSuffix}`
        );
      } else if (status === 'deferir') {
        setStatusMensagem(
          `Processo ${processRegistro.numero_processo || ''} deferido (aprovação intermediária). Para efetivar em Dados de Ministros e encerrar, execute Homologar.`
        );
      } else {
        setStatusMensagem(`Status do processo ${processRegistro.numero_processo || ''} atualizado para ${STATUS_LABELS[status] || status}.`);
      }

      setProcessModalOpen(false);
      setProcessRegistro(null);
      setProcessModalErro('');
    } catch (err: any) {
      const msg = err?.message || 'Erro de conexão ao atualizar status.';
      setProcessModalErro(msg);
      setStatusMensagem(`Erro ao atualizar status: ${msg}`);
    } finally {
      setProcessandoStatus(false);
    }
  };

  if (loading || loadingData) return <LoadingTransition mensagem="Carregando Secretaria..." subtitulo="SISCOMIEADEPA" fullScreen={true} />;

  const labelCongregacao = nomenclaturas?.divisaoPrincipal?.opcao1 || 'Congregação';
  const labelCampo = nomenclaturas?.divisaoSecundaria?.opcao1 || 'Campo';
  const labelSupervisao = nomenclaturas?.divisaoTerciaria?.opcao1 || 'Supervisão';
  void labelCongregacao; void labelCampo; void labelSupervisao;

  const emProcessoCount = registros.filter((r) => r.status_processo === 'em_processo').length;
  const deferidosCount = registros.filter((r) => r.status_processo === 'deferir').length;
  const homologadosCount = registros.filter((r) => r.status_processo === 'homologar').length;
  const isProgressao = formRegistro.tipo_registro === 'progressao';
  const isFiliacao = formRegistro.tipo_registro === 'filiacao';
  const statusIsError = /(erro|preencha|obrigat|nao foi possivel|não foi possível|não é permitido|não pode|divergência|conflito|bloquead)/i.test(statusMensagem);

  const registrosFiltrados = registros.filter(r => {
    if (filtroCategoria && r.categoria_registro !== filtroCategoria) return false;
    if (filtroRegiao && r.regiao !== filtroRegiao) return false;
    if (filtroSupervisao && r.supervisao_id !== filtroSupervisao) return false;
    if (filtroCampo && r.campo_id !== filtroCampo) return false;
    if (filtroStatus && r.status_processo !== filtroStatus) return false;
    if (filtroBusca) {
      const q = filtroBusca.toLowerCase();
      const qDigits = filtroBusca.replace(/\D/g, '');
      const cpfDigits = String(r.cpf || '').replace(/\D/g, '');
      return (
        [(r.nome || ''), (r.cpf || ''), (r.numero_processo || ''), (r.cargo_pretendido || '')]
          .some(v => v.toLowerCase().includes(q)) ||
        (qDigits.length >= 3 && cpfDigits.includes(qDigits))
      );
    }
    return true;
  });

  const LINHAS_POR_PAGINA = 25;
  const getSupervisaoNome = (id: string) => supervisoes.find((s) => s.id === id)?.nome || 'Todas as Supervisões';
  const getCampoNome = (id: string) => campos.find((c) => c.id === id)?.nome || 'Todos os Campos';

  const filtrosAplicadosImpressao = [
    filtroCategoria ? `Categoria: ${filtroCategoria}` : null,
    filtroRegiao ? `Região: ${filtroRegiao}` : null,
    filtroSupervisao ? `Supervisão: ${getSupervisaoNome(filtroSupervisao)}` : null,
    filtroCampo ? `Campo: ${getCampoNome(filtroCampo)}` : null,
    filtroStatus ? `Status: ${STATUS_LABELS[filtroStatus] || filtroStatus}` : null,
    filtroBusca.trim() ? `Busca: ${filtroBusca.trim()}` : null,
  ].filter((item): item is string => Boolean(item));

  const filtrosResumoImpressao = filtrosAplicadosImpressao.join(' | ');

  const paginasImpressao = (() => {
    const pages: any[][] = [];
    for (let i = 0; i < registrosFiltrados.length; i += LINHAS_POR_PAGINA) {
      pages.push(registrosFiltrados.slice(i, i + LINHAS_POR_PAGINA));
    }
    return pages.length > 0 ? pages : [[]];
  })();

  const handlePrintRegistros = async () => {
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const marginX = 10;
    const marginY = 10;
    const contentWidth = pageWidth - marginX * 2;
    const rowHeight = 5;
    const headerHeight = 6;
    const columnWidths = [22, 18, 57, 28, 40, 42, 33, 37];
    const headers = ['Nº Processo', 'Data', 'Nome', 'CPF', 'Categoria', 'Tipo', 'Telefone', 'Documentação'];

    const toText = (value: unknown) => {
      if (value === null || value === undefined) return '—';
      const s = String(value).trim();
      return s ? s : '—';
    };
    const fitText = (value: unknown, maxWidth: number) => {
      const textVal = toText(value);
      const raw = textVal.replace(/\s+/g, ' ').trim() || '—';
      try {
        if (pdf.getTextWidth(raw) <= maxWidth - 2) return raw;
        let cut = raw;
        while (cut.length > 1 && pdf.getTextWidth(`${cut}…`) > maxWidth - 2) {
          cut = cut.slice(0, -1);
        }
        return `${cut}…`;
      } catch {
        return raw;
      }
    };

    const loadLogoDataUrl = async () => {
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error('Falha ao carregar logo'));
          image.src = '/img/logo_comieadepa.png';
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0);
        return canvas.toDataURL('image/png');
      } catch {
        return null;
      }
    };

    const logoDataUrl = await loadLogoDataUrl();

    paginasImpressao.forEach((pagina, pageIndex) => {
      if (pageIndex > 0) {
        pdf.addPage();
      }

      const isFirstPage = pageIndex === 0;
      let currentY = marginY;

      if (isFirstPage) {
        if (logoDataUrl) {
          pdf.addImage(logoDataUrl, 'PNG', marginX, currentY, 18, 18);
        }

        const centerStartX = marginX + 20;
        const centerWidth = contentWidth - 20;

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.text('COMIEADEPA - CONVENÇÃO INTERESTADUAL DE MINISTROS E IGREJAS', centerStartX + centerWidth / 2, currentY + 4, { align: 'center' });
        pdf.text('EVANGÉLICAS ASSEMBLEIA DE DEUS NO PARÁ', centerStartX + centerWidth / 2, currentY + 8, { align: 'center' });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.text('Emails: comieadepa@bol.com.br / Site: www.comieadepa.org', centerStartX + centerWidth / 2, currentY + 12, { align: 'center' });
        pdf.text('RODOVIA DO MÁRIO COVAS, 2500, 67115-000 / COQUEIRO, ANANINDEUA - PA', centerStartX + centerWidth / 2, currentY + 15.5, { align: 'center' });
        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(0, 102, 204);
        pdf.text('PRESIDENTE: PR. OCELIO NAUAR', centerStartX + centerWidth / 2, currentY + 19, { align: 'center' });
        pdf.setTextColor(0, 0, 0);

        currentY += 22;
        pdf.setDrawColor(0, 0, 0);
        pdf.setLineWidth(0.35);
        pdf.line(marginX, currentY, pageWidth - marginX, currentY);

        currentY += 6;
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12);
        pdf.text('Lista de Candidatos - Consagração', pageWidth / 2, currentY, { align: 'center' });

        currentY += 5;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.text(
          `Emitido em ${new Date().toLocaleString('pt-BR')} | Total: ${registrosFiltrados.length} registro(s) | Página ${pageIndex + 1} de ${paginasImpressao.length}`,
          pageWidth / 2,
          currentY,
          { align: 'center' }
        );

        if (filtrosAplicadosImpressao.length > 0) {
          currentY += 4;
          const filtrosLinhas = pdf.splitTextToSize(filtrosResumoImpressao, contentWidth);
          pdf.text(filtrosLinhas, marginX, currentY);
          currentY += filtrosLinhas.length * 3 + 3;
        } else {
          currentY += 6;
        }
      } else {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.text('Lista de Candidatos - Consagração', pageWidth / 2, currentY + 4, { align: 'center' });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.text(`Página ${pageIndex + 1} de ${paginasImpressao.length}`, pageWidth / 2, currentY + 8, { align: 'center' });
        currentY += 12;
      }

      let currentX = marginX;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(0, 0, 0);
      headers.forEach((header, idx) => {
        const width = columnWidths[idx];
        pdf.setFillColor(255, 255, 255);
        pdf.rect(currentX, currentY, width, headerHeight, 'S');
        pdf.text(fitText(header, width), currentX + 1, currentY + 3.9);
        currentX += width;
      });

      currentY += headerHeight;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);

      const rows = pagina.length ? pagina : [null];
      rows.forEach((reg, rowIndex) => {
        const doc = reg ? getDocumentacaoStatus(String(reg.id || '')) : { label: '—' };
        const dataProc = reg?.data_processo ? new Date(`${reg.data_processo}T00:00:00`).toLocaleDateString('pt-BR') : '—';
        const values = reg
          ? [
              reg.numero_processo || '—',
              dataProc,
              reg.nome || '—',
              reg.cpf ? formatCpf(reg.cpf) : '—',
              reg.categoria_registro || '—',
              TIPO_REGISTRO_LABELS[reg.tipo_registro] || reg.tipo_registro || '—',
              formatarTelefonePdf(reg.telefone, reg.member_celular),
              doc.label,
            ]
          : ['Nenhum registro encontrado.', '', '', '', '', '', '', ''];

        currentX = marginX;
        columnWidths.forEach((width, colIndex) => {
          const isZebra = rowIndex % 2 === 1;
          if (isZebra) {
            pdf.setFillColor(249, 250, 251);
            pdf.rect(currentX, currentY, width, rowHeight, 'F');
          }
          pdf.rect(currentX, currentY, width, rowHeight);
          const value = colIndex === 0 && !reg ? (colIndex === 0 ? 'Nenhum registro encontrado.' : '') : values[colIndex];
          pdf.text(fitText(value, width), currentX + 1, currentY + 3.6);
          currentX += width;
        });
        currentY += rowHeight;
      });

      pdf.setFontSize(7);
      pdf.text('Gerado automaticamente pelo módulo Consagração', marginX, pageHeight - 5);
    });

    const dataArquivo = new Date().toISOString().slice(0, 10);
    pdf.save(`consagracao-registros-${dataArquivo}.pdf`);
  };

  const handlePrintRegistrosComEsposa = async () => {
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const marginX = 10;
    const marginY = 10;
    const contentWidth = pageWidth - marginX * 2;
    const rowHeight = 5;
    const headerHeight = 6;
    // Larguras ajustadas proporcionalmente totalizando 277mm:
    // Nº Processo (22), Data (18), Nome (50), CPF (26), Categoria (32), Nome da Esposa (48), Telefone (29), Pastor Indicante (52) = 277mm
    const columnWidths = [22, 18, 50, 26, 32, 48, 29, 52];
    const headers = ['Nº Processo', 'Data', 'Nome', 'CPF', 'Categoria', 'Nome da Esposa', 'Telefone', 'Pastor Indicante'];

    const toText = (value: unknown) => {
      if (value === null || value === undefined) return '—';
      const s = String(value).trim();
      return s ? s : '—';
    };
    const fitText = (value: unknown, maxWidth: number) => {
      const textVal = toText(value);
      const raw = textVal.replace(/\s+/g, ' ').trim() || '—';
      try {
        if (pdf.getTextWidth(raw) <= maxWidth - 2) return raw;
        let cut = raw;
        while (cut.length > 1 && pdf.getTextWidth(`${cut}…`) > maxWidth - 2) {
          cut = cut.slice(0, -1);
        }
        return `${cut}…`;
      } catch {
        return raw;
      }
    };

    const loadLogoDataUrl = async () => {
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error('Falha ao carregar logo'));
          image.src = '/img/logo_comieadepa.png';
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0);
        return canvas.toDataURL('image/png');
      } catch {
        return null;
      }
    };

    const logoDataUrl = await loadLogoDataUrl();

    paginasImpressao.forEach((pagina, pageIndex) => {
      if (pageIndex > 0) {
        pdf.addPage();
      }

      const isFirstPage = pageIndex === 0;
      let currentY = marginY;

      if (isFirstPage) {
        if (logoDataUrl) {
          pdf.addImage(logoDataUrl, 'PNG', marginX, currentY, 18, 18);
        }

        const centerStartX = marginX + 20;
        const centerWidth = contentWidth - 20;

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.text('COMIEADEPA - CONVENÇÃO INTERESTADUAL DE MINISTROS E IGREJAS', centerStartX + centerWidth / 2, currentY + 4, { align: 'center' });
        pdf.text('EVANGÉLICAS ASSEMBLEIA DE DEUS NO PARÁ', centerStartX + centerWidth / 2, currentY + 8, { align: 'center' });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.text('Emails: comieadepa@bol.com.br / Site: www.comieadepa.org', centerStartX + centerWidth / 2, currentY + 12, { align: 'center' });
        pdf.text('RODOVIA DO MÁRIO COVAS, 2500, 67115-000 / COQUEIRO, ANANINDEUA - PA', centerStartX + centerWidth / 2, currentY + 15.5, { align: 'center' });
        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(0, 102, 204);
        pdf.text('PRESIDENTE: PR. OCELIO NAUAR', centerStartX + centerWidth / 2, currentY + 19, { align: 'center' });
        pdf.setTextColor(0, 0, 0);

        currentY += 22;
        pdf.setDrawColor(0, 0, 0);
        pdf.setLineWidth(0.35);
        pdf.line(marginX, currentY, pageWidth - marginX, currentY);

        currentY += 6;
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12);
        pdf.text('Lista de Candidatos - Consagração (com Esposa)', pageWidth / 2, currentY, { align: 'center' });

        currentY += 5;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.text(
          `Emitido em ${new Date().toLocaleString('pt-BR')} | Total: ${registrosFiltrados.length} registro(s) | Página ${pageIndex + 1} de ${paginasImpressao.length}`,
          pageWidth / 2,
          currentY,
          { align: 'center' }
        );

        if (filtrosAplicadosImpressao.length > 0) {
          currentY += 4;
          const filtrosLinhas = pdf.splitTextToSize(filtrosResumoImpressao, contentWidth);
          pdf.text(filtrosLinhas, marginX, currentY);
          currentY += filtrosLinhas.length * 3 + 3;
        } else {
          currentY += 6;
        }
      } else {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.text('Lista de Candidatos - Consagração (com Esposa)', pageWidth / 2, currentY + 4, { align: 'center' });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.text(`Página ${pageIndex + 1} de ${paginasImpressao.length}`, pageWidth / 2, currentY + 8, { align: 'center' });
        currentY += 12;
      }

      let currentX = marginX;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(0, 0, 0);
      headers.forEach((header, idx) => {
        const width = columnWidths[idx];
        pdf.setFillColor(255, 255, 255);
        pdf.rect(currentX, currentY, width, headerHeight, 'S');
        pdf.text(fitText(header, width), currentX + 1, currentY + 3.9);
        currentX += width;
      });

      currentY += headerHeight;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);

      const rows = pagina.length ? pagina : [null];
      rows.forEach((reg, rowIndex) => {
        const dataProc = reg?.data_processo ? new Date(`${reg.data_processo}T00:00:00`).toLocaleDateString('pt-BR') : '—';
        const values = reg
          ? [
              reg.numero_processo || '—',
              dataProc,
              reg.nome || '—',
              reg.cpf ? formatCpf(reg.cpf) : '—',
              reg.categoria_registro || '—',
              reg.nome_conjuge || '—',
              formatarTelefonePdf(reg.telefone, reg.member_celular),
              reg.pastor_solicitante || '—',
            ]
          : ['Nenhum registro encontrado.', '', '', '', '', '', '', ''];

        currentX = marginX;
        columnWidths.forEach((width, colIndex) => {
          const isZebra = rowIndex % 2 === 1;
          if (isZebra) {
            pdf.setFillColor(249, 250, 251);
            pdf.rect(currentX, currentY, width, rowHeight, 'F');
          }
          pdf.rect(currentX, currentY, width, rowHeight);
          const value = colIndex === 0 && !reg ? (colIndex === 0 ? 'Nenhum registro encontrado.' : '') : values[colIndex];
          pdf.text(fitText(value, width), currentX + 1, currentY + 3.6);
          currentX += width;
        });
        currentY += rowHeight;
      });

      pdf.setFontSize(7);
      pdf.text('Gerado automaticamente pelo módulo Consagração', marginX, pageHeight - 5);
    });

    const dataArquivo = new Date().toISOString().slice(0, 10);
    pdf.save(`consagracao-registros-com-esposa-${dataArquivo}.pdf`);
  };

  const handlePrintListaFrequencia = async () => {
    try {
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const marginX = 10;
    const marginY = 10;
    const contentWidth = pageWidth - marginX * 2;
    const rowHeight = 7;
    const headerHeight = 6.5;
    // Nº (12), Nº Processo (24), Nome (68), CPF (28), Categoria (38), Assinatura (107) = 277mm
    const columnWidths = [12, 24, 68, 28, 38, 107];
    const headers = ['Nº', 'Nº Processo', 'Nome', 'CPF', 'Categoria', 'Assinatura'];

    // Converte caracteres Unicode não suportados pela fonte helvetica (Latin-1) para ASCII seguro
    const toAsciiSafe = (s: string): string =>
      s.replace(/[\u2013\u2014]/g, '-')   // en-dash, em-dash -> '-'
       .replace(/[\u2026]/g, '...')        // ellipsis -> '...'
       .replace(/[\u00C0-\u00FF]/g, (c) => {
         const map: Record<string, string> = {
           'À':'A','Á':'A','Â':'A','Ã':'A','Ä':'A','Å':'A','Æ':'AE',
           'Ç':'C','È':'E','É':'E','Ê':'E','Ë':'E',
           'Ì':'I','Í':'I','Î':'I','Ï':'I',
           'Ð':'D','Ñ':'N',
           'Ò':'O','Ó':'O','Ô':'O','Õ':'O','Ö':'O','Ø':'O',
           'Ù':'U','Ú':'U','Û':'U','Ü':'U','Ý':'Y',
           'à':'a','á':'a','â':'a','ã':'a','ä':'a','å':'a','æ':'ae',
           'ç':'c','è':'e','é':'e','ê':'e','ë':'e',
           'ì':'i','í':'i','î':'i','ï':'i',
           'ñ':'n',
           'ò':'o','ó':'o','ô':'o','õ':'o','ö':'o','ø':'o',
           'ù':'u','ú':'u','û':'u','ü':'u','ý':'y','ÿ':'y',
         };
         return map[c] ?? c;
       });

    const toText = (value: unknown): string => {
      if (value === null || value === undefined) return '-';
      const s = toAsciiSafe(String(value).trim());
      return s || '-';
    };
    const fitText = (value: unknown, maxWidth: number) => {
      const textVal = toText(value);
      const raw = textVal.replace(/\s+/g, ' ').trim() || '-';
      try {
        if (pdf.getTextWidth(raw) <= maxWidth - 2) return raw;
        let cut = raw;
        while (cut.length > 1 && pdf.getTextWidth(`${cut}...`) > maxWidth - 2) {
          cut = cut.slice(0, -1);
        }
        return `${cut}...`;
      } catch {
        return raw;
      }
    };

    const loadLogoDataUrl = async () => {
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error('Falha ao carregar logo'));
          image.src = '/img/logo_comieadepa.png';
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0);
        return canvas.toDataURL('image/png');
      } catch {
        return null;
      }
    };

    const logoDataUrl = await loadLogoDataUrl();

    // Agrupa os registros filtrados (de todas as páginas da listagem) respeitando a altura da linha de assinatura
    const todosRegistros = paginasImpressao.flat();
    const totalCandidatos = todosRegistros.length;
    const rowsPerPageFirst = 21;
    const rowsPerPageNext = 24;
    const paginasFreq: any[][] = [];
    if (todosRegistros.length === 0) {
      paginasFreq.push([]);
    } else {
      let cursor = 0;
      paginasFreq.push(todosRegistros.slice(0, rowsPerPageFirst));
      cursor = rowsPerPageFirst;
      while (cursor < todosRegistros.length) {
        paginasFreq.push(todosRegistros.slice(cursor, cursor + rowsPerPageNext));
        cursor += rowsPerPageNext;
      }
    }

    let seq = 0;
    paginasFreq.forEach((pagina, pageIndex) => {
      if (pageIndex > 0) {
        pdf.addPage();
      }

      const isFirstPage = pageIndex === 0;
      let currentY = marginY;

      if (isFirstPage) {
        if (logoDataUrl) {
          pdf.addImage(logoDataUrl, 'PNG', marginX, currentY, 18, 18);
        }

        const centerStartX = marginX + 20;
        const centerWidth = contentWidth - 20;

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.text('COMIEADEPA - CONVENCAO INTERESTADUAL DE MINISTROS E IGREJAS', centerStartX + centerWidth / 2, currentY + 4, { align: 'center' });
        pdf.text('EVANGELICAS ASSEMBLEIA DE DEUS NO PARA', centerStartX + centerWidth / 2, currentY + 8, { align: 'center' });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.text('Emails: comieadepa@bol.com.br / Site: www.comieadepa.org', centerStartX + centerWidth / 2, currentY + 12, { align: 'center' });
        pdf.text('RODOVIA DO MARIO COVAS, 2500, 67115-000 / COQUEIRO, ANANINDEUA - PA', centerStartX + centerWidth / 2, currentY + 15.5, { align: 'center' });
        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(0, 102, 204);
        pdf.setFontSize(11);
        pdf.text('LISTA DE FREQUENCIA - CONSAGRACAO', centerStartX + centerWidth / 2, currentY + 21, { align: 'center' });
        pdf.setTextColor(0, 0, 0);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.5);
        pdf.text(`Data: ____/____/______`, marginX, currentY + 26.5);
        pdf.text(`Total de candidatos: ${totalCandidatos}`, pageWidth - marginX, currentY + 26.5, { align: 'right' });

        currentY += 29;
      }

      // Cabecalho da tabela (repetido em todas as paginas)
      pdf.setFillColor(243, 244, 246);
      pdf.setDrawColor(180, 180, 180);
      pdf.rect(marginX, currentY, contentWidth, headerHeight, 'FD');

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.5);
      let colX = marginX;
      headers.forEach((header, idx) => {
        const w = columnWidths[idx];
        pdf.line(colX, currentY, colX, currentY + headerHeight);
        pdf.text(header, colX + 1.5, currentY + 4.3);
        colX += w;
      });
      pdf.line(marginX + contentWidth, currentY, marginX + contentWidth, currentY + headerHeight);
      currentY += headerHeight;

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);

      pagina.forEach((item: any) => {
        seq += 1;
        pdf.rect(marginX, currentY, contentWidth, rowHeight);

        const safeSeq = String(seq);
        const safeProcesso = String(item?.numero_processo ?? '').trim() || '-';
        const safeNome = toAsciiSafe(String(item?.nome ?? '').trim()) || '-';
        const safeCpf = item?.cpf ? (formatCpf(item.cpf) || '-') : '-';
        const safeCategoria = toAsciiSafe(String(item?.categoria ?? '').trim()) || '-';

        const cells = [
          safeSeq,
          safeProcesso,
          safeNome,
          safeCpf,
          safeCategoria,
          '',
        ];

        let cellX = marginX;
        cells.forEach((cellValue, idx) => {
          const w = columnWidths[idx];
          pdf.line(cellX, currentY, cellX, currentY + rowHeight);
          if (idx === 5) {
            // Linha guia para assinatura manual
            pdf.setDrawColor(210, 210, 210);
            pdf.line(cellX + 3, currentY + rowHeight - 1.5, cellX + w - 3, currentY + rowHeight - 1.5);
            pdf.setDrawColor(180, 180, 180);
          } else {
            pdf.text(fitText(cellValue, w), cellX + 1.5, currentY + 4.6);
          }
          cellX += w;
        });
        pdf.line(marginX + contentWidth, currentY, marginX + contentWidth, currentY + rowHeight);
        currentY += rowHeight;
      });

      // Rodape com paginacao e total de candidatos
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 100, 100);
      pdf.text(`Total de candidatos listados: ${totalCandidatos}`, marginX, pageHeight - 6);
      pdf.text(`Pagina ${pageIndex + 1} de ${paginasFreq.length}`, pageWidth - marginX, pageHeight - 6, { align: 'right' });
      pdf.setTextColor(0, 0, 0);
    });

      const dataArquivo = new Date().toISOString().slice(0, 10);
      pdf.save(`consagracao-lista-frequencia-${dataArquivo}.pdf`);
    } catch (err: unknown) {
      const msg = err instanceof Error
        ? err.message
        : (typeof err === 'string' ? err : JSON.stringify(err));
      console.error('[Consagracao] Erro ao gerar Lista de frequencia PDF:', err);
      alert(`Nao foi possivel gerar a Lista de frequencia: ${msg || 'erro inesperado'}`);
    }
  };

  const getDocumentacaoStatus = (registroId: string) => {
    const info = documentosStatus[registroId] || { total: 0, tipos: [] };
    const tiposNormalizados = info.tipos.map(normalizeDocumentoTipo);
    const obrigatoriosOk = DOCUMENTOS_OBRIGATORIOS_CANDIDATO.every((obrigatorio) =>
      tiposNormalizados.some((tipo) => tipo.includes(obrigatorio))
    );

    if (info.total === 0) {
      return { label: 'Pendente', className: 'bg-red-100 text-red-700' };
    }
    if (obrigatoriosOk) {
      return { label: 'Completa', className: 'bg-green-100 text-green-700' };
    }
    return { label: 'Parcial', className: 'bg-yellow-100 text-yellow-700' };
  };

  return (
    <PageLayout
      title="Consagração"
      description="Separação de ministros: chegadas, progressão e filiação"
      activeMenu="consagracao"
    >
      <div className="w-full max-w-7xl mx-auto">

        {/* Abas */}
        <div className="mb-6 border-b border-gray-300">
          <div className="flex gap-4">
            <button
              onClick={() => setActiveTab('registros')}
              className={`px-6 py-3 font-semibold border-b-2 transition ${
                activeTab === 'registros'
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-gray-600 hover:text-gray-800'
              }`}
            >
              📋 Registros ({registros.length})
            </button>
            <button
              onClick={() => setActiveTab('importar')}
              className={`px-6 py-3 font-semibold border-b-2 transition ${
                activeTab === 'importar'
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-gray-600 hover:text-gray-800'
              }`}
            >
              📥 Importar CSV
            </button>
            <button
              onClick={() => setActiveTab('regularizar')}
              className={`px-6 py-3 font-semibold border-b-2 transition ${
                activeTab === 'regularizar'
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-gray-600 hover:text-gray-800'
              }`}
            >
              🛠️ Regularizar Homologados
            </button>
          </div>
        </div>

        {/* Alerta global */}
        {statusMensagem && (
          <div className={`mb-4 px-4 py-3 rounded border text-sm ${statusIsError ? 'bg-red-50 border-red-200 text-red-700' : 'bg-blue-50 border-blue-200 text-blue-700'}`}>
            {statusMensagem}
          </div>
        )}

        {/* ABA: CADASTRO */}
        {activeTab === 'cadastro' && showForm && (
        <div className="bg-white rounded-lg shadow-md p-6">

          {/* Cabeçalho */}
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-bold text-gray-800">
              {editingRegistro ? 'Editar Registro' : 'Novo Registro de Processo'}
            </h2>
            <div className="flex items-center gap-3">
              {showForm && formRegistro.numero_processo && (
                <span className="inline-flex items-center px-3 py-1 bg-orange-400 text-white rounded font-bold text-sm">
                  {formRegistro.numero_processo}
                </span>
              )}
            </div>
          </div>

          {showForm && (
              <div className="max-w-6xl mx-auto">
                <div className="grid grid-cols-1 lg:grid-cols-[2fr,1fr] gap-6">
                  <div className="space-y-4">
                    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 space-y-4">
                      <h4 className="text-sm font-semibold text-teal-700 border-b border-gray-100 pb-2">Dados do Processo</h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(130px,auto)_1fr_1fr_1fr] gap-4 items-start">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Nº do Processo</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg bg-gray-100 text-gray-600 font-bold focus:outline-none"
                            value={formRegistro.numero_processo || 'GERADO AO SALVAR'}
                            readOnly
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Tipo de Registro</label>
                          <select
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.tipo_registro}
                            onChange={(e) => {
                              const value = normalizeTipoRegistro(e.target.value);
                              setFormRegistro((prev) => {
                                const leavingProgressao = prev.tipo_registro === 'progressao' && value !== 'progressao';
                                return {
                                  ...prev,
                                  tipo_registro: value,
                                  member_id: value === 'progressao' ? prev.member_id : '',
                                  cargo_ocupa: value === 'progressao' ? prev.cargo_ocupa : '',
                                  origem_instituicao: value === 'filiacao' ? prev.origem_instituicao : '',
                                  origem_cidade: value === 'filiacao' ? prev.origem_cidade : '',
                                  origem_uf: value === 'filiacao' ? prev.origem_uf : '',
                                  origem_data_consagracao: value === 'filiacao' ? prev.origem_data_consagracao : '',
                                  foto_url: leavingProgressao ? '' : prev.foto_url
                                };
                              });
                              if (value !== 'progressao') {
                                setMemberQuery('');
                                setMemberResults([]);
                                setMemberOpen(false);
                                setFotoBloqueada(false);
                                setFieldErrors({});
                              }
                            }}
                          >
                            {TIPO_REGISTRO_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Categoria do Registro</label>
                          <select
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.categoria_registro}
                            onChange={(e) => setFormRegistro({ ...formRegistro, categoria_registro: e.target.value })}
                          >
                            <option value="">Selecione</option>
                            {CATEGORIA_REGISTRO_OPTIONS.map((categoria) => (
                              <option key={categoria} value={categoria}>{categoria}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Região</label>
                          <div className="flex items-stretch gap-1">
                            <select
                              className="flex-1 min-w-0 px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                              value={formRegistro.regiao}
                              onChange={(e) => {
                                setFormRegistro({ ...formRegistro, regiao: e.target.value });
                              }}
                            >
                              <option value="">- Região -</option>
                              {regioesList.map((r) => (
                                <option key={r} value={r}>{r}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => setShowNovaRegiao(v => !v)}
                              className="flex-shrink-0 px-3 py-2 bg-teal-500 hover:bg-teal-600 text-white rounded-lg font-bold text-sm"
                              title="Adicionar nova região"
                            >+</button>
                          </div>
                          {showNovaRegiao && (
                            <div className="flex gap-1 mt-1">
                              <input
                                className="flex-1 px-2 py-1.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                                placeholder="Nova região..."
                                value={novaRegiao}
                                onChange={e => setNovaRegiao(e.target.value.toUpperCase())}
                                onKeyDown={e => {
                                  if (e.key === 'Enter' && novaRegiao.trim()) {
                                    setRegioesList(prev => [...prev, novaRegiao.trim()]);
                                    setFormRegistro(prev => ({ ...prev, regiao: novaRegiao.trim() }));
                                    setNovaRegiao('');
                                    setShowNovaRegiao(false);
                                  }
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (!novaRegiao.trim()) return;
                                  setRegioesList(prev => [...prev, novaRegiao.trim()]);
                                  setFormRegistro(prev => ({ ...prev, regiao: novaRegiao.trim() }));
                                  setNovaRegiao('');
                                  setShowNovaRegiao(false);
                                }}
                                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg"
                              >OK</button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 space-y-4">
                      <h4 className="text-sm font-semibold text-teal-700 border-b border-gray-100 pb-2">Dados Pessoais</h4>
                      <div className="grid grid-cols-1 gap-4">
                        <div className="relative">
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Nome Completo</label>
                          <input
                            className={`mt-1 w-full px-3 py-2 border-2 rounded-lg focus:outline-none focus:ring-2 ${fieldErrors.nome || fieldErrors.member_id ? 'border-red-500 focus:ring-red-400' : 'border-teal-500 focus:ring-blue-500'}`}
                            value={formRegistro.nome}
                            autoComplete="off"
                            name="consagracao_nome_completo"
                            onChange={(e) => {
                              const value = e.target.value;
                              setFieldErrors((prev) => {
                                const next = { ...prev };
                                delete next.nome;
                                delete next.member_id;
                                return next;
                              });
                              setFormRegistro((prev) => ({
                                ...prev,
                                nome: value,
                                member_id: value !== prev.nome ? '' : prev.member_id,
                              }));
                              setMemberQuery(value);
                              if (!value) {
                                setMemberResults([]);
                                setMemberOpen(false);
                                setFotoBloqueada(false);
                              }
                            }}
                            placeholder="Digite o nome para buscar no cadastro (a partir de 3 letras)"
                          />
                          {memberOpen && memberResults.length > 0 && (
                            <div className="absolute z-20 mt-2 w-full bg-white border rounded-lg shadow-lg max-h-60 overflow-auto">
                              {memberResults.map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => handleSelectMember(m)}
                                  className="w-full px-4 py-2 text-left hover:bg-blue-50 text-sm"
                                >
                                  <div className="font-semibold text-gray-800">{m.name}</div>
                                  <div className="text-xs text-gray-500">CPF: {(m as any).cpf || '-'}</div>
                                </button>
                              ))}
                            </div>
                          )}
                          <p className="mt-1 text-xs text-gray-500">
                            Selecione um ministro para preenchimento automático, ou preencha manualmente.
                          </p>
                          {(fieldErrors.nome || fieldErrors.member_id) && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.member_id || fieldErrors.nome}</p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">CPF</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.cpf}
                            onChange={(e) => setFormRegistro({ ...formRegistro, cpf: formatCpf(e.target.value) })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Data de Nascimento</label>
                          <input
                            type="date"
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.data_nascimento}
                            onChange={(e) => setFormRegistro({ ...formRegistro, data_nascimento: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Sexo</label>
                          <select
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.sexo}
                            onChange={(e) => setFormRegistro({ ...formRegistro, sexo: e.target.value })}
                          >
                            <option value="MASCULINO">Masculino</option>
                            <option value="FEMININO">Feminino</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Filiação: Pai</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.nome_pai}
                            onChange={(e) => setFormRegistro({ ...formRegistro, nome_pai: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Filiação: Mãe</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.nome_mae}
                            onChange={(e) => setFormRegistro({ ...formRegistro, nome_mae: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Estado Civil</label>
                          <select
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.estado_civil}
                            onChange={(e) => setFormRegistro({ ...formRegistro, estado_civil: e.target.value })}
                          >
                            <option value="">Selecione</option>
                            <option value="SOLTEIRO">Solteiro(a)</option>
                            <option value="CASADO">Casado(a)</option>
                            <option value="DIVORCIADO">Divorciado(a)</option>
                            <option value="VIUVO">Viúvo(a)</option>
                            <option value="UNIAO ESTAVEL">União Estável</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="md:col-span-2">
                          <label className="block text-sm font-semibold text-gray-700 mb-1">RG / Órgão Emissor</label>
                          <div className="flex gap-2 mt-1">
                            <input
                              className="flex-1 px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                              value={formRegistro.rg}
                              onChange={(e) => setFormRegistro({ ...formRegistro, rg: e.target.value })}
                              placeholder="RG"
                            />
                            <input
                              className="w-36 px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                              value={formRegistro.orgao_emissor}
                              onChange={(e) => setFormRegistro({ ...formRegistro, orgao_emissor: e.target.value })}
                              placeholder="Órgão emissor"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Cônjuge</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.nome_conjuge}
                            onChange={(e) => setFormRegistro({ ...formRegistro, nome_conjuge: e.target.value })}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Nacionalidade</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.nacionalidade}
                            onChange={(e) => setFormRegistro({ ...formRegistro, nacionalidade: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Naturalidade/UF</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.naturalidade}
                            onChange={(e) => setFormRegistro({ ...formRegistro, naturalidade: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Email</label>
                          <input
                            type="email"
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.email}
                            onChange={(e) => setFormRegistro({ ...formRegistro, email: e.target.value })}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Endereço */}
                    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 space-y-4">
                      <h4 className="text-sm font-semibold text-teal-700 border-b border-gray-100 pb-2">Endereço</h4>
                      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto] gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Logradouro</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.endereco}
                            onChange={(e) => setFormRegistro({ ...formRegistro, endereco: e.target.value })}
                            placeholder="Rua, Av., Travessa..."
                          />
                        </div>
                        <div className="w-24">
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Número</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.numero_endereco}
                            onChange={(e) => setFormRegistro({ ...formRegistro, numero_endereco: e.target.value })}
                            placeholder="Nº"
                          />
                        </div>
                        <div className="w-36">
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Complemento</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.complemento}
                            onChange={(e) => setFormRegistro({ ...formRegistro, complemento: e.target.value })}
                            placeholder="Apto, Bloco..."
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Bairro</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.bairro}
                            onChange={(e) => setFormRegistro({ ...formRegistro, bairro: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Cidade</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.cidade}
                            onChange={(e) => setFormRegistro({ ...formRegistro, cidade: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">UF</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.uf_endereco}
                            onChange={(e) => setFormRegistro({ ...formRegistro, uf_endereco: e.target.value.toUpperCase().slice(0, 2) })}
                            maxLength={2}
                            placeholder="PA"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">CEP</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.cep}
                            onChange={(e) => setFormRegistro({ ...formRegistro, cep: e.target.value })}
                            placeholder="00000-000"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 space-y-4">
                      <h4 className="text-sm font-semibold text-teal-700 border-b border-gray-100 pb-2">Contato e Estrutura Ministerial</h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Telefone</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.telefone}
                            onChange={(e) => setFormRegistro({ ...formRegistro, telefone: formatPhone(e.target.value) })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Matrícula</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-gray-300 rounded-lg bg-gray-50 text-gray-500"
                            value={formRegistro.matricula}
                            readOnly
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Data do Processo</label>
                          <input
                            type="date"
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.data_processo}
                            onChange={(e) => setFormRegistro({ ...formRegistro, data_processo: e.target.value })}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="md:col-span-2 relative">
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Indicação</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.pastor_solicitante}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFormRegistro({ ...formRegistro, pastor_solicitante: val });
                              setIndicadorQuery(val);
                              if (!val) {
                                setIndicadorResults([]);
                                setIndicadorOpen(false);
                              }
                            }}
                            placeholder="Nome do pastor que indica o ministro (digite para buscar)"
                            autoComplete="off"
                          />
                          {indicadorOpen && indicadorResults.length > 0 && (
                            <div className="absolute z-20 mt-2 w-full bg-white border rounded-lg shadow-lg max-h-60 overflow-auto">
                              {indicadorResults.map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => handleSelectIndicador(m)}
                                  className="w-full px-4 py-2 text-left hover:bg-blue-50 text-sm"
                                >
                                  <div className="font-semibold text-gray-800">{m.name}</div>
                                  <div className="text-xs text-gray-500">Matrícula: {m.matricula || (m.custom_fields && (m.custom_fields as any).matricula) || '-'}</div>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Matrícula do Solicitante (Pastor)</label>
                          <input
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.mat_pr_solicitante}
                            onChange={(e) => setFormRegistro({ ...formRegistro, mat_pr_solicitante: e.target.value })}
                            placeholder="Matrícula do pastor indicante"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Supervisão</label>
                          <select
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.supervisao_id}
                            onChange={(e) => { setFormRegistro({ ...formRegistro, supervisao_id: e.target.value, campo_id: '' }); }}
                          >
                            <option value="">Selecione</option>
                            {supervisoes.map((s) => (
                              <option key={s.id} value={s.id}>{s.nome}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Campo</label>
                          <select
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.campo_id}
                            onChange={(e) => setFormRegistro({ ...formRegistro, campo_id: e.target.value })}
                          >
                            <option value="">Selecione</option>
                            {campos
                              .filter(c => !formRegistro.supervisao_id || c.supervisao_id === formRegistro.supervisao_id)
                              .map((c) => (
                                <option key={c.id} value={c.id}>{c.nome}</option>
                              ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Cargo que ocupa</label>
                          {isProgressao ? (
                            <select
                              className={`mt-1 w-full px-3 py-2 border-2 rounded-lg focus:outline-none focus:ring-2 ${fieldErrors.cargo_ocupa ? 'border-red-500 focus:ring-red-400' : 'border-teal-500 focus:ring-blue-500'}`}
                              value={formRegistro.cargo_ocupa}
                              onChange={(e) => {
                                setFieldErrors((prev) => {
                                  const next = { ...prev };
                                  delete next.cargo_ocupa;
                                  return next;
                                });
                                setFormRegistro({ ...formRegistro, cargo_ocupa: e.target.value });
                              }}
                            >
                              <option value="">Selecione</option>
                              {cargosMinisteriais.filter((c) => c.ativo).map((cargo) => (
                                <option key={cargo.id} value={cargo.nome}>{cargo.nome}</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              className="mt-1 w-full px-3 py-2 border-2 border-gray-300 rounded-lg bg-gray-50 text-gray-500"
                              value="Não se aplica"
                              readOnly
                            />
                          )}
                          {isProgressao && fieldErrors.cargo_ocupa && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.cargo_ocupa}</p>
                          )}
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Cargo pretendido</label>
                          <select
                            className={`mt-1 w-full px-3 py-2 border-2 rounded-lg focus:outline-none focus:ring-2 ${fieldErrors.cargo_pretendido ? 'border-red-500 focus:ring-red-400' : 'border-teal-500 focus:ring-blue-500'}`}
                            value={formRegistro.cargo_pretendido}
                            onChange={(e) => {
                              setFieldErrors((prev) => {
                                const next = { ...prev };
                                delete next.cargo_pretendido;
                                return next;
                              });
                              setFormRegistro({ ...formRegistro, cargo_pretendido: e.target.value });
                            }}
                          >
                            <option value="">Selecione</option>
                            <option value="Evangelista Autorizado">Evangelista Autorizado</option>
                            <option value="Evangelista Consagrado">Evangelista Consagrado</option>
                            <option value="Pastor">Pastor</option>
                          </select>
                          {fieldErrors.cargo_pretendido && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.cargo_pretendido}</p>
                          )}
                        </div>
                      </div>
                    </div>

                    {isFiliacao && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-4 shadow-sm">
                        <h4 className="text-sm font-semibold text-amber-900 border-b border-amber-200 pb-2">Dados de Origem para Filiação</h4>
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                          <div className="md:col-span-2">
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Instituição de origem *</label>
                            <input
                              className={`mt-1 w-full px-3 py-2 border-2 rounded-lg focus:outline-none focus:ring-2 ${fieldErrors.origem_instituicao ? 'border-red-500 focus:ring-red-400' : 'border-amber-400 focus:ring-amber-500'}`}
                              value={formRegistro.origem_instituicao}
                              onChange={(e) => {
                                setFieldErrors((prev) => {
                                  const next = { ...prev };
                                  delete next.origem_instituicao;
                                  return next;
                                });
                                setFormRegistro({ ...formRegistro, origem_instituicao: e.target.value });
                              }}
                            />
                            {fieldErrors.origem_instituicao && (
                              <p className="mt-1 text-xs text-red-600">{fieldErrors.origem_instituicao}</p>
                            )}
                          </div>
                          <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Cidade de origem</label>
                            <input
                              className="mt-1 w-full px-3 py-2 border-2 border-amber-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                              value={formRegistro.origem_cidade}
                              onChange={(e) => setFormRegistro({ ...formRegistro, origem_cidade: e.target.value })}
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">UF de origem</label>
                            <input
                              className="mt-1 w-full px-3 py-2 border-2 border-amber-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                              value={formRegistro.origem_uf}
                              onChange={(e) => setFormRegistro({ ...formRegistro, origem_uf: e.target.value.toUpperCase().slice(0, 2) })}
                              maxLength={2}
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Data da consagração de origem</label>
                            <input
                              type="date"
                              className="mt-1 w-full px-3 py-2 border-2 border-amber-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                              value={formRegistro.origem_data_consagracao}
                              onChange={(e) => setFormRegistro({ ...formRegistro, origem_data_consagracao: e.target.value })}
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Formação e Dados Complementares */}
                    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 space-y-4">
                      <h4 className="text-sm font-semibold text-teal-700 border-b border-gray-100 pb-2">Formação e Dados Complementares</h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Escolaridade</label>
                          <select
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.escolaridade}
                            onChange={(e) => setFormRegistro({ ...formRegistro, escolaridade: e.target.value })}
                          >
                            <option value="">Selecione</option>
                            {['FUNDAMENTAL INCOMPLETO','FUNDAMENTAL COMPLETO','MÉDIO INCOMPLETO','MÉDIO COMPLETO','SUPERIOR INCOMPLETO','SUPERIOR COMPLETO','PÓS-GRADUAÇÃO','MESTRADO','DOUTORADO'].map(e => (
                              <option key={e} value={e}>{e}</option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Curso Teológico</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.curso_teologico}
                            onChange={(e) => setFormRegistro({ ...formRegistro, curso_teologico: e.target.value })}
                            placeholder="Nome da instituição / curso"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Data de Registro</label>
                          <input
                            type="date"
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.data_registro}
                            onChange={(e) => setFormRegistro({ ...formRegistro, data_registro: e.target.value })}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Cargo Anterior</label>
                          <input
                            className="w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.cargo_anterior}
                            onChange={(e) => setFormRegistro({ ...formRegistro, cargo_anterior: e.target.value })}
                            placeholder="Cargo exercido anteriormente"
                          />
                        </div>
                        <div className="flex items-center gap-3 pt-6">
                          <input
                            id="doc_pendente"
                            type="checkbox"
                            className="w-4 h-4 accent-teal-500 cursor-pointer"
                            checked={formRegistro.doc_pendente}
                            onChange={(e) => setFormRegistro({ ...formRegistro, doc_pendente: e.target.checked })}
                          />
                          <label htmlFor="doc_pendente" className="text-sm font-semibold text-gray-700 cursor-pointer">
                            Documentação Pendente?
                          </label>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 space-y-4">
                      <h4 className="text-sm font-semibold text-teal-700 border-b border-gray-100 pb-2">Andamento e Observações</h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Data Autorização</label>
                          <input
                            type="date"
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.data_autorizacao}
                            onChange={(e) => setFormRegistro({ ...formRegistro, data_autorizacao: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-700 mb-1">Status do Processo</label>
                          <select
                            className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={formRegistro.status_processo === 'homologar' ? 'deferir' : formRegistro.status_processo}
                            onChange={(e) => setFormRegistro({ ...formRegistro, status_processo: e.target.value })}
                          >
                            <option value="em_processo">Em Processo</option>
                            <option value="deferir">Deferido (Aprovação Intermediária)</option>
                            <option value="indeferir">Indeferido</option>
                          </select>
                          <p className="mt-1 text-[11px] text-gray-500">
                            Para efetivar o cadastro ministerial e encerrar o processo, utilize <strong>Processar → Homologar</strong> na listagem.
                          </p>
                        </div>
                      </div>

                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-1">Observações</label>
                        <textarea
                          className="mt-1 w-full px-3 py-2 border-2 border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                          rows={3}
                          value={formRegistro.observacoes}
                          onChange={(e) => setFormRegistro({ ...formRegistro, observacoes: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4">
                      <h4 className="text-sm font-semibold text-teal-700 border-b border-gray-100 pb-2 mb-3">Foto do Candidato</h4>
                      <div className="w-full h-48 rounded border-2 border-dashed border-gray-300 flex items-center justify-center bg-white">
                        {formRegistro.foto_url ? (
                          <img src={formRegistro.foto_url} alt="Foto" className="max-h-44 object-contain" />
                        ) : (
                          <span className="text-xs text-gray-500">Sem foto</span>
                        )}
                      </div>
                      <div className="mt-3 space-y-2">
                        <button
                          className={`w-full px-3 py-2 rounded-lg text-sm font-semibold ${
                            fotoBloqueada
                              ? 'bg-gray-200 text-gray-500 cursor-not-allowed'
                              : 'bg-teal-500 text-white hover:bg-teal-600'
                          }`}
                          onClick={() => !fotoBloqueada && fileInputRef.current?.click()}
                          disabled={fotoBloqueada}
                        >
                          {fotoBloqueada ? 'Foto já cadastrada' : 'Abrir Foto'}
                        </button>
                        {!fotoBloqueada && formRegistro.foto_url && (
                          <button
                            className="w-full px-3 py-2 rounded-lg text-sm font-semibold bg-red-100 text-red-700 hover:bg-red-200"
                            onClick={() => setFormRegistro((prev) => ({ ...prev, foto_url: '' }))}
                          >
                            Remover Foto
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex gap-3 justify-end mt-6">
                  <button
                    className="px-4 py-2 rounded-lg border-2 border-gray-300 text-gray-600 hover:text-gray-800"
                    onClick={() => {
                      resetForm();
                      setShowForm(false);
                      setActiveTab('registros');
                    }}
                  >
                    Cancelar
                  </button>
                  <button
                    className={`px-4 py-2 rounded-lg text-white font-semibold transition shadow-md ${ministryId && consagracaoModuleReady ? 'bg-teal-500 hover:bg-teal-600' : 'bg-gray-400 cursor-not-allowed'}`}
                    onClick={handleSaveRegistro}
                    disabled={!ministryId || !consagracaoModuleReady}
                    title={!consagracaoModuleReady ? 'Aplique as migrations do módulo de Consagração no Supabase' : (!ministryId ? 'Sem ministério associado ao usuário' : 'Salvar registro')}
                  >
                    Salvar
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ABA: REGISTROS */}
        {activeTab === 'registros' && (
        <>
        <style jsx global>{`
          @media screen {
            .print-only {
              display: none;
            }
          }

          @media print {
            aside,
            nav,
            header,
            [role='navigation'] {
              display: none !important;
            }

            .screen-only {
              display: none !important;
              visibility: hidden !important;
            }

            .print-only {
              display: block !important;
              position: absolute;
              top: 0;
              left: 0;
              width: 100%;
              background: white;
              z-index: 9999;
            }

            .print-page {
              page-break-after: always;
              break-after: page;
              min-height: calc(210mm - 24mm);
              padding: 0;
              box-sizing: border-box;
              background: white;
            }

            .print-page:last-child {
              page-break-after: auto;
              break-after: auto;
            }

            .print-page table {
              width: 100%;
              border-collapse: collapse;
              font-size: 9px;
            }

            .print-page thead {
              display: table-header-group;
            }

            .print-page tr {
              page-break-inside: avoid;
              break-inside: avoid;
            }

            @page {
              size: A4 landscape;
              margin: 12mm;
            }
          }
        `}</style>

        <div className="screen-only space-y-4">

          {/* Cards resumo */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white p-4 rounded-lg shadow border-l-4 border-teal-500">
              <p className="text-gray-600 text-sm">Em Processo</p>
              <p className="text-2xl font-bold text-teal-700">{emProcessoCount}</p>
            </div>
            <div className="bg-white p-4 rounded-lg shadow border-l-4 border-green-500">
              <p className="text-gray-600 text-sm">Deferidos</p>
              <p className="text-2xl font-bold text-green-600">{deferidosCount}</p>
            </div>
            <div className="bg-white p-4 rounded-lg shadow border-l-4 border-purple-500">
              <p className="text-gray-600 text-sm">Homologados</p>
              <p className="text-2xl font-bold text-purple-600">{homologadosCount}</p>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow-md p-6">

            {/* Filtros */}
            <div className="flex flex-wrap items-center gap-3 mb-5">
              {/* Categoria */}
              <select
                value={filtroCategoria}
                onChange={e => setFiltroCategoria(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Todas as Categorias</option>
                {CATEGORIA_REGISTRO_OPTIONS.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              {/* Região */}
              <select
                value={filtroRegiao}
                onChange={e => setFiltroRegiao(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Todas as Regiões</option>
                {regioesList.map(r => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>

              {/* Supervisão */}
              <select
                value={filtroSupervisao}
                onChange={e => setFiltroSupervisao(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Todas as Supervisões</option>
                {supervisoes.map(s => (
                  <option key={s.id} value={s.id}>{s.nome}</option>
                ))}
              </select>

              {/* Campo */}
              <select
                value={filtroCampo}
                onChange={e => setFiltroCampo(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Todos os Campos</option>
                {campos
                  .filter(c => !filtroSupervisao || c.supervisao_id === filtroSupervisao)
                  .map(c => (
                    <option key={c.id} value={c.id}>{c.nome}</option>
                  ))}
              </select>

              {/* Status */}
              <select
                value={filtroStatus}
                onChange={e => setFiltroStatus(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Todos os Status</option>
                <option value="em_processo">Em Processo</option>
                <option value="deferir">Deferido</option>
                <option value="indeferir">Indeferido</option>
                <option value="homologar">Homologado</option>
              </select>

              {/* Busca */}
              <input
                type="text"
                placeholder="Buscar por nome, CPF ou processo..."
                value={filtroBusca}
                onChange={e => setFiltroBusca(e.target.value)}
                className="flex-1 min-w-[200px] border border-gray-300 rounded-lg px-4 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              <button
                onClick={() => { setFiltroCategoria(''); setFiltroRegiao(''); setFiltroSupervisao(''); setFiltroCampo(''); setFiltroBusca(''); setFiltroStatus(''); }}
                className="px-4 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-700 text-sm font-semibold rounded-lg transition"
              >
                Limpar
              </button>

              <button
                type="button"
                onClick={() => {
                  const esc = (v: string) => {
                    const s = String(v ?? '');
                    return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
                  };
                  const ordenados = [...registrosFiltrados].sort((a, b) =>
                    String(a.nome_completo || a.nome || '').localeCompare(
                      String(b.nome_completo || b.nome || ''),
                      'pt-BR'
                    )
                  );
                  const linhas = [
                    'NOME DO CANDIDATO;NATURALIDADE;CATEGORIA',
                    ...ordenados.map((r) => {
                      const nome = String(r.nome_completo || r.nome || '').trim();
                      const nat = String(r.naturalidade || '').trim();
                      const cat = String(r.categoria || r.cargo_pretendido || '').trim();
                      return `${esc(nome)};${esc(nat)};${esc(cat)}`;
                    }),
                  ];
                  const csv = '\uFEFF' + linhas.join('\r\n');
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'candidatos_consagracao.csv';
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }}
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition inline-flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Exportar CSV</span>
              </button>

              <button
                onClick={() => setModalPdfOpen(true)}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition"
              >
                Gerar PDF
              </button>

              <button
                className={`text-white px-4 py-1.5 rounded-lg transition font-semibold text-sm ${consagracaoModuleReady ? 'bg-teal-600 hover:bg-teal-700' : 'bg-gray-400 cursor-not-allowed'}`}
                onClick={() => {
                  setStatusMensagem('');
                  resetForm();
                  setShowForm(true);
                  setActiveTab('cadastro');
                }}
                disabled={!consagracaoModuleReady}
                title={!consagracaoModuleReady ? 'Aplique as migrations do módulo de Consagração no Supabase' : 'Novo Registro'}
              >
                + Novo Registro
              </button>

              <span className="text-sm text-gray-500 font-medium ml-auto">
                {registrosFiltrados.length} registro(s)
              </span>
            </div>

            {/* Tabela */}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800 w-12">Foto</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800 whitespace-nowrap">Nº Processo</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800 whitespace-nowrap">Data Proc.</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800">Nome</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800">Categoria</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800">Região</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800">Tipo</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800">Status</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800">Documentação</th>
                    <th className="px-3 py-3 text-center font-semibold bg-gray-200 text-gray-800">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {registrosFiltrados.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-gray-500">Nenhum registro encontrado.</td>
                    </tr>
                  )}
                  {(() => {
                    const startIndex = (currentPage - 1) * itemsPerPage;
                    const endIndex = startIndex + itemsPerPage;
                    const registrosPaginados = registrosFiltrados.slice(startIndex, endIndex);
                    return registrosPaginados.map((reg) => (
                      <tr
                        key={reg.id}
                        className={`border-b border-gray-200 transition-colors ${
                          reg.status_processo === 'indeferir'
                            ? 'bg-red-50 hover:bg-red-100 text-red-900 border-red-200'
                            : reg.status_processo === 'homologar'
                            ? 'opacity-70 grayscale bg-gray-50 text-gray-500'
                            : 'hover:bg-gray-50 text-gray-700'
                        }`}
                      >
                      <td className="px-3 py-2">
                        <div className="w-9 h-9 rounded-full overflow-hidden border border-gray-200 bg-gray-100 flex items-center justify-center">
                          {reg.foto_url ? (
                            <img src={reg.foto_url} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <span className="text-[8px] text-gray-400 text-center leading-tight">SEM FOTO</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-xs font-bold text-gray-700 whitespace-nowrap">{reg.numero_processo || '—'}</td>
                      <td className="px-3 py-2 text-xs text-gray-700 whitespace-nowrap">{reg.data_processo ? new Date(reg.data_processo + 'T00:00:00').toLocaleDateString('pt-BR') : '—'}</td>
                      <td className="px-3 py-2 text-xs font-semibold text-gray-800 uppercase">{reg.nome}</td>
                      <td className="px-3 py-2 text-xs text-gray-600">{reg.categoria_registro || '—'}</td>
                      <td className="px-3 py-2 text-xs text-gray-600">{reg.regiao || '—'}</td>
                      <td className="px-3 py-2 text-xs text-gray-600">{TIPO_REGISTRO_LABELS[reg.tipo_registro] || reg.tipo_registro || '—'}</td>
                      <td className="px-3 py-2 text-center">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                          reg.status_processo === 'em_processo' ? 'bg-teal-100 text-teal-700' :
                          reg.status_processo === 'deferir' ? 'bg-green-100 text-green-700' :
                          reg.status_processo === 'indeferir' ? 'bg-red-100 text-red-700' :
                          reg.status_processo === 'homologar' ? 'bg-purple-100 text-purple-700' :
                          'bg-gray-100 text-gray-600'
                        }`}>
                          {STATUS_LABELS[reg.status_processo] || reg.status_processo}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {(() => {
                          const doc = getDocumentacaoStatus(String(reg.id || ''));
                          return (
                            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${doc.className}`}>
                              {doc.label}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <div className="relative group">
                            <button
                              className="px-2 py-1 bg-indigo-50 text-indigo-700 rounded hover:bg-indigo-100 transition text-xs font-semibold"
                              onClick={() => setCandidatoDocumentos(reg)}
                              title="Documentos"
                              aria-label="Documentos"
                            >
                              📁
                            </button>
                            <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-900 px-2 py-1 text-[10px] font-medium text-white opacity-0 group-hover:opacity-100 transition">
                              Documentos
                            </span>
                          </div>
                          <div className="relative group">
                            <button
                              className="px-2 py-1 bg-teal-50 text-teal-700 rounded hover:bg-teal-100 transition text-xs font-semibold"
                              onClick={() => handleImprimirFicha(reg)}
                              title="Imprimir Ficha"
                              aria-label="Imprimir Ficha"
                            >
                              🖨️
                            </button>
                            <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-900 px-2 py-1 text-[10px] font-medium text-white opacity-0 group-hover:opacity-100 transition">
                              Imprimir Ficha
                            </span>
                          </div>
                          {reg.status_processo !== 'homologar' && (
                            <>
                              <div className="relative group">
                                <button
                                  className="px-2 py-1 bg-blue-50 text-blue-700 rounded hover:bg-blue-100 transition text-xs font-semibold"
                                  onClick={() => {
                                    setEditingRegistro(reg);
                                    setFormRegistro({
                                      tipo_registro: normalizeTipoRegistro(reg.tipo_registro || ''),
                                      categoria_registro: reg.categoria_registro || '',
                                      regiao: reg.regiao || '',
                                      member_id: reg.member_id || '',
                                      numero_processo: reg.numero_processo || '',
                                      data_processo: reg.data_processo || '',
                                      nome: reg.nome || '',
                                      data_nascimento: reg.data_nascimento || '',
                                      sexo: reg.sexo || 'MASCULINO',
                                      rg: reg.rg || '',
                                      orgao_emissor: reg.orgao_emissor || '',
                                      estado_civil: reg.estado_civil || '',
                                      nacionalidade: reg.nacionalidade || '',
                                      naturalidade: reg.naturalidade || '',
                                      uf: reg.uf || '',
                                      email: reg.email || '',
                                      cpf: reg.cpf ? formatCpf(reg.cpf) : '',
                                      telefone: reg.telefone ? formatPhone(reg.telefone) : '',
                                      nome_pai: reg.nome_pai || '',
                                      nome_mae: reg.nome_mae || '',
                                      nome_conjuge: reg.nome_conjuge || '',
                                      matricula: reg.matricula || '',
                                      supervisao_id: reg.supervisao_id || '',
                                      campo_id: reg.campo_id || '',
                                      congregacao_id: reg.congregacao_id || '',
                                      cargo_ocupa: reg.cargo_ocupa || '',
                                      cargo_pretendido: reg.cargo_pretendido || '',
                                      pastor_solicitante: reg.pastor_solicitante || '',
                                      origem_instituicao: reg.origem_instituicao || '',
                                      origem_cidade: reg.origem_cidade || '',
                                      origem_uf: reg.origem_uf || '',
                                      origem_data_consagracao: reg.origem_data_consagracao || '',
                                      data_autorizacao: reg.data_autorizacao || '',
                                      status_processo: reg.status_processo || 'em_processo',
                                      observacoes: reg.observacoes || '',
                                      foto_url: reg.foto_url || '',
                                      endereco: reg.endereco || '',
                                      numero_endereco: reg.numero_endereco || '',
                                      bairro: reg.bairro || '',
                                      complemento: reg.complemento || '',
                                      cidade: reg.cidade || '',
                                      uf_endereco: reg.uf_endereco || '',
                                      cep: reg.cep || '',
                                      escolaridade: reg.escolaridade || '',
                                      curso_teologico: reg.curso_teologico || '',
                                      cargo_anterior: reg.cargo_anterior || '',
                                      mat_pr_solicitante: reg.mat_pr_solicitante || '',
                                      doc_pendente: reg.doc_pendente ?? false,
                                      data_registro: reg.data_registro || ''
                                    });
                                    setShowForm(true);
                                    setActiveTab('cadastro');
                                  }}
                                  title="Editar"
                                  aria-label="Editar"
                                >
                                  ✏️
                                </button>
                                <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-900 px-2 py-1 text-[10px] font-medium text-white opacity-0 group-hover:opacity-100 transition">
                                  Editar
                                </span>
                              </div>
                              <div className="relative group">
                                <button
                                  className="px-2 py-1 bg-emerald-50 text-emerald-700 rounded hover:bg-emerald-100 transition text-xs font-semibold"
                                  onClick={() => {
                                    setProcessModalErro('');
                                    setProcessRegistro(reg);
                                    setProcessModalOpen(true);
                                  }}
                                  title="Processar"
                                  aria-label="Processar"
                                >
                                  ⚙️
                                </button>
                                <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-900 px-2 py-1 text-[10px] font-medium text-white opacity-0 group-hover:opacity-100 transition">
                                  Processar
                                </span>
                              </div>
                              <div className="relative group">
                                <button
                                  className="px-2 py-1 bg-amber-50 text-amber-700 rounded hover:bg-amber-100 transition text-xs font-semibold inline-flex items-center justify-center disabled:opacity-50"
                                  disabled={emitindoCertId === reg.id}
                                  onClick={async () => {
                                    if (emitindoCertId) return;
                                    setEmitindoCertId(reg.id);
                                    try {
                                      let list = episcopadoTemplates;
                                      if (list.length === 0) {
                                        const res = await authenticatedFetch('/api/v1/secretaria/certificados-templates');
                                        if (res.ok) {
                                          const json = await res.json();
                                          const rawList = json?.templates || json?.data || (Array.isArray(json) ? json : []);
                                          list = rawList.map((t: any) => {
                                            const td = typeof t.template_data === 'string'
                                              ? (() => { try { return JSON.parse(t.template_data); } catch { return {}; } })()
                                              : (t.template_data || {});
                                            const els = Array.isArray(t.elementos) && t.elementos.length > 0
                                              ? t.elementos
                                              : (Array.isArray(td?.elementos) ? td.elementos : []);
                                            const bg = (t.backgroundUrl && String(t.backgroundUrl).trim())
                                              || (td?.backgroundUrl && String(td.backgroundUrl).trim())
                                              || t.preview_url
                                              || '';
                                            return {
                                              ...td,
                                              ...t,
                                              id: t.id,
                                              nome: t.name || t.nome || td?.nome || 'Modelo',
                                              elementos: els,
                                              backgroundUrl: bg,
                                            };
                                          });
                                          setEpiscopadoTemplates(list);
                                        }
                                      }
                                      const tpl = list.find((t: any) => String(t.nome || '').toUpperCase().includes('CURSO EPISCOPADO')) || list[0];
                                      if (!tpl) return;

                                      const loadImgB64 = async (src: string) => {
                                        if (src.startsWith('data:image/')) return src;
                                        if (episcopadoImgCacheRef.current[src]) return episcopadoImgCacheRef.current[src];
                                        const r = await fetch(src);
                                        if (!r.ok) return '';
                                        const b = await r.blob();
                                        const b64 = await new Promise<string>(resolve => {
                                          const rd = new FileReader();
                                          rd.onloadend = () => resolve(String(rd.result || ''));
                                          rd.readAsDataURL(b);
                                        });
                                        if (b64) episcopadoImgCacheRef.current[src] = b64;
                                        return b64;
                                      };

                                      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                                      if (tpl.backgroundUrl) {
                                        try {
                                          const b64Bg = await loadImgB64(tpl.backgroundUrl);
                                          if (b64Bg) {
                                            const fmtBg = b64Bg.includes('image/jpeg') ? 'JPEG' : 'PNG';
                                            doc.addImage(b64Bg, fmtBg, 0, 0, 297, 210);
                                          }
                                        } catch {
                                          // segue sem fundo se bloqueado
                                        }
                                      }

                                      const nomeCand = reg.nome_completo || reg.nome || '';
                                      const nomeEsp = reg.nome_conjuge || reg.nome_esposa || reg.esposa || '';
                                      const dataAtualBelem = (() => {
                                        const d = new Date();
                                        const dia = Number(d.toLocaleDateString('en-US', { day: 'numeric', timeZone: 'America/Belem' }));
                                        const mes = d.toLocaleDateString('pt-BR', { month: 'long', timeZone: 'America/Belem' }).toLowerCase();
                                        const ano = d.toLocaleDateString('en-US', { year: 'numeric', timeZone: 'America/Belem' });
                                        return `Belém - PA, ${dia} de ${mes} de ${ano}.`;
                                      })();
                                      const substituir = (txt: string) =>
                                        String(txt || '')
                                          .replace(/\{consagracao_nome\}/g, nomeCand)
                                          .replace(/\{consagracao_esposa\}/g, nomeEsp)
                                          .replace(/\{consagracao_processo\}/g, reg.numero_processo || reg.processo || '')
                                          .replace(/\{consagracao_categoria\}/g, reg.cargo_pretendido || reg.categoria || '')
                                          .replace(/\{consagracao_igreja\}/g, reg.igreja_nome || reg.igreja || '')
                                          .replace(/\{consagracao_campo\}/g, reg.campo_nome || reg.campo || '')
                                          .replace(/\{consagracao_regiao\}/g, reg.regiao_nome || reg.regiao || '')
                                          .replace(/\{consagracao_supervisao\}/g, reg.supervisao_nome || reg.supervisao || '')
                                          .replace(/\{consagracao_curso_periodo\}/g, episcopadoPeriodo)
                                          .replace(/\{consagracao_certificado_data\}/g, episcopadoDataEmissao)
                                          .replace(/\{data_atual\}/g, dataAtualBelem);

                                      for (const el of tpl.elementos || []) {
                                        const xMm = (Number(el.x || 0) / 840) * 297;
                                        const yMm = (Number(el.y || 0) / 595) * 210;
                                        const wMm = (Number(el.largura || 200) / 840) * 297;
                                        const hMm = (Number(el.altura || 60) / 595) * 210;

                                        if (el.tipo === 'imagem') {
                                          const imgSrc = el.imagemUrl || el.url || el.src;
                                          if (imgSrc) {
                                            try {
                                              const b64Img = await loadImgB64(imgSrc);
                                              if (b64Img) {
                                                const fmt = b64Img.includes('image/jpeg') ? 'JPEG' : 'PNG';
                                                doc.addImage(b64Img, fmt, xMm, yMm, wMm, hMm);
                                              }
                                            } catch {
                                              // ignora falha de CORS
                                            }
                                          }
                                        } else if (el.tipo === 'texto' && el.texto) {
                                          const fontPt = Number(el.fontSize || 16);
                                          doc.setFont('helvetica', el.negrito ? 'bold' : 'normal');
                                          doc.setFontSize(fontPt);
                                          const hex = String(el.cor || '#111827').replace('#', '');
                                          if (hex.length === 6) {
                                            doc.setTextColor(
                                              parseInt(hex.slice(0, 2), 16),
                                              parseInt(hex.slice(2, 4), 16),
                                              parseInt(hex.slice(4, 6), 16)
                                            );
                                          } else {
                                            doc.setTextColor(17, 24, 39);
                                          }
                                          const align = (el.alinhamento || 'left') as 'left' | 'center' | 'right';
                                          const drawX = align === 'center' ? xMm + wMm / 2 : align === 'right' ? xMm + wMm : xMm;
                                          doc.text(substituir(el.texto), drawX, yMm + hMm / 2 + fontPt * 0.12, { align });
                                        }
                                      }
                                      window.open(URL.createObjectURL(doc.output('blob')), '_blank');
                                    } finally {
                                      setEmitindoCertId(null);
                                    }
                                  }}
                                  title="Certificado do Curso de Episcopado"
                                  aria-label="Certificado do Curso de Episcopado"
                                >
                                  {emitindoCertId === reg.id ? <span className="text-[11px]">⏳</span> : <Award className="w-3.5 h-3.5" />}
                                </button>
                                <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-900 px-2 py-1 text-[10px] font-medium text-white opacity-0 group-hover:opacity-100 transition z-10">
                                  Certificado do Curso de Episcopado
                                </span>
                              </div>
                              <div className="relative group">
                                <button
                                  className="px-2 py-1 bg-red-50 text-red-700 rounded hover:bg-red-100 transition text-xs font-semibold"
                                  onClick={() => handleDeleteRegistro(reg.id)}
                                  title="Excluir"
                                  aria-label="Excluir"
                                >
                                  🗑️
                                </button>
                                <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-900 px-2 py-1 text-[10px] font-medium text-white opacity-0 group-hover:opacity-100 transition">
                                  Excluir
                                </span>
                              </div>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ));
                  })()}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {(() => {
              const totalPages = Math.ceil(registrosFiltrados.length / itemsPerPage);
              return (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-gray-200 pt-4 mt-4">
                  <span className="text-xs sm:text-sm text-gray-500 font-medium">
                    Página {currentPage} de {totalPages || 1}
                  </span>
                  <div className="flex items-center gap-1">
                    {/* Anterior */}
                    <button
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="px-3 py-1 rounded bg-gray-200 text-gray-700 hover:bg-gray-300 disabled:opacity-40 disabled:cursor-not-allowed text-sm"
                    >
                      ‹
                    </button>

                    {/* Páginas com ellipsis */}
                    {(() => {
                      const pages: (number | string)[] = [];
                      if (totalPages <= 7) {
                        for (let i = 1; i <= totalPages; i++) pages.push(i);
                      } else {
                        pages.push(1);
                        if (currentPage > 4) pages.push('...');
                        const start = Math.max(2, currentPage - 2);
                        const end = Math.min(totalPages - 1, currentPage + 2);
                        for (let i = start; i <= end; i++) pages.push(i);
                        if (currentPage < totalPages - 3) pages.push('...');
                        pages.push(totalPages);
                      }
                      return pages.map((p, idx) =>
                        p === '...' ? (
                          <span key={`ellipsis-${idx}`} className="px-2 py-1 text-gray-400 select-none">…</span>
                        ) : (
                          <button
                            key={p}
                            onClick={() => setCurrentPage(p as number)}
                            className={`px-3 py-1 rounded text-sm ${
                              currentPage === p
                                ? 'bg-teal-600 text-white font-bold'
                                : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                            }`}
                          >
                            {p}
                          </button>
                        )
                      );
                    })()}

                    {/* Próximo */}
                    <button
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                      disabled={currentPage === totalPages || totalPages === 0}
                      className="px-3 py-1 rounded bg-gray-200 text-gray-700 hover:bg-gray-300 disabled:opacity-40 disabled:cursor-not-allowed text-sm"
                    >
                      ›
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        <div className="print-only">
          {paginasImpressao.map((pagina, index) => (
            <section className="print-page" key={`print-page-${index}`}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', borderBottom: '2px solid #000', paddingBottom: '10px', marginBottom: '10px' }}>
                <img src="/img/logo_comieadepa.png" alt="COMIEADEPA" style={{ width: '65px', height: 'auto', flexShrink: 0 }} />
                <div style={{ textAlign: 'center', padding: '0 8px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 'bold', lineHeight: 1.4 }}>COMIEADEPA - CONVENÇÃO INTERESTADUAL DE MINISTROS E IGREJAS<br />EVANGÉLICAS ASSEMBLEIA DE DEUS NO PARÁ</div>
                  <div style={{ fontSize: '9px', color: '#333', marginTop: '3px' }}>Emails: comieadepa@bol.com.br / Site: www.comieadepa.org</div>
                  <div style={{ fontSize: '9px', fontWeight: 'bold', marginTop: '2px' }}>RODOVIA DO MÁRIO COVAS, 2500, 67115-000 / COQUEIRO, ANANINDEUA - PA</div>
                  <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#0066cc', marginTop: '6px' }}>PRESIDENTE: PR. OCELIO NAUAR</div>
                </div>
              </div>

              <h1 style={{ fontSize: '14px', margin: '8px 0 6px', textAlign: 'center', borderBottom: '1px solid #000', paddingBottom: '6px' }}>Lista de Candidatos - Consagração</h1>
              <div style={{ fontSize: '12px', color: '#374151', marginBottom: '6px', textAlign: 'center' }}>
                Emitido em {new Date().toLocaleString('pt-BR')} | Total: {registrosFiltrados.length} registro(s) | Página {index + 1} de {paginasImpressao.length}
              </div>
              {filtrosAplicadosImpressao.length > 0 && (
                <div style={{ fontSize: '11px', color: '#4b5563', marginBottom: '14px' }}>{filtrosResumoImpressao}</div>
              )}

              <table>
                <thead>
                  <tr>
                    <th style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'left', background: '#e5e7eb', fontWeight: 700 }}>Nº Processo</th>
                    <th style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'left', background: '#e5e7eb', fontWeight: 700 }}>Data Proc.</th>
                    <th style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'left', background: '#e5e7eb', fontWeight: 700 }}>Nome</th>
                    <th style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'left', background: '#e5e7eb', fontWeight: 700 }}>CPF</th>
                    <th style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'left', background: '#e5e7eb', fontWeight: 700 }}>Categoria</th>
                    <th style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'left', background: '#e5e7eb', fontWeight: 700 }}>Tipo</th>
                    <th style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'left', background: '#e5e7eb', fontWeight: 700 }}>Telefone</th>
                    <th style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'left', background: '#e5e7eb', fontWeight: 700 }}>Documentação</th>
                  </tr>
                </thead>
                <tbody>
                  {pagina.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ border: '1px solid #d1d5db', padding: '6px 8px', textAlign: 'center' }}>Nenhum registro encontrado.</td>
                    </tr>
                  )}
                  {pagina.map((reg, idx) => {
                    const doc = getDocumentacaoStatus(String(reg.id || ''));
                    const dataProc = reg.data_processo ? new Date(`${reg.data_processo}T00:00:00`).toLocaleDateString('pt-BR') : '—';
                    return (
                      <tr key={`print-row-${index}-${idx}`}>
                        <td style={{ border: '1px solid #d1d5db', padding: '6px 8px' }}>{reg.numero_processo || '—'}</td>
                        <td style={{ border: '1px solid #d1d5db', padding: '6px 8px' }}>{dataProc}</td>
                        <td style={{ border: '1px solid #d1d5db', padding: '6px 8px' }}>{reg.nome || '—'}</td>
                        <td style={{ border: '1px solid #d1d5db', padding: '6px 8px' }}>{reg.cpf ? formatCpf(reg.cpf) : '—'}</td>
                        <td style={{ border: '1px solid #d1d5db', padding: '6px 8px' }}>{reg.categoria_registro || '—'}</td>
                        <td style={{ border: '1px solid #d1d5db', padding: '6px 8px' }}>{TIPO_REGISTRO_LABELS[reg.tipo_registro] || reg.tipo_registro || '—'}</td>
                        <td style={{ border: '1px solid #d1d5db', padding: '6px 8px' }}>{formatarTelefonePdf(reg.telefone, reg.member_celular)}</td>
                        <td style={{ border: '1px solid #d1d5db', padding: '6px 8px' }}>{doc.label}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ))}
        </div>
        </>
        )}

        {/* ABA: IMPORTAR CSV */}
        {activeTab === 'importar' && (
        <div className="bg-white rounded-lg shadow-md p-6 space-y-4">
          <h2 className="text-lg font-bold text-gray-800">Importar CSV de Consagração</h2>
          <p className="text-xs text-gray-500 leading-relaxed">
            Colunas reconhecidas (case-insensitive, separador <strong>;</strong> ou <strong>,</strong>):<br />
            <span className="font-mono">
              NPROCESSO, ANO DO PROCESSO, NOME CANDIDATO, CPF, RG, SEXO, DNASCIMENTO, ESTADO CIVIL, MAE, PAI, NATURALIDADE, EMAIL, CELULAR, MATRICULA,
              CARGO PR, CARGO ANTERIOR, MAT PR SOLICITANTE, CAMPO, SUPERVISAO, INDICAÇÃO, CATEGORIA DO REGISTRO, REGIÃO, STATUS,
              DATA DO PROCESSO, DATA DE REGISTRO, ENDEREÇO, NUM ENDEREÇO, COMPLEMENTO END, BAIRRO END, CIDADE END, UF END, CEP END,
              ESCOLARIDADE, CURSO TEOLOGICO, DOC PENDENTE
            </span>
          </p>
          <div
            className="border-2 border-dashed border-gray-300 rounded-lg p-10 text-center cursor-pointer hover:border-blue-400 transition-colors"
            onClick={() => csvInputRef.current?.click()}
            onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) handleCsvConsagracao(f); }}
          >
            <p className="text-gray-400 text-3xl mb-2">📂</p>
            <p className="text-gray-500 text-sm">Clique ou arraste o arquivo CSV aqui</p>
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,.txt"
              className="hidden"
              onChange={e => { const f = e.target.files?.[0]; if (f) handleCsvConsagracao(f); }}
            />
          </div>
          {csvErro && <p className="text-red-600 text-sm bg-red-50 border border-red-200 rounded-lg px-4 py-3">{csvErro}</p>}
          {csvSucesso && <p className="text-green-700 text-sm bg-green-50 border border-green-200 rounded-lg px-4 py-3">{csvSucesso}</p>}
          {csvRows.length > 0 && (
            <div className="space-y-3">
              {csvRows.some((r) => r.status_csv_era_homologado) && (
                <div className="text-amber-800 text-xs bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">
                  ⚠️ Linhas marcadas como <strong>Homologado</strong> no CSV foram ajustadas automaticamente para <strong>Deferido</strong>. A homologação oficial deve ser feita após a importação via <strong>Processar → Homologar</strong> para efetivar o cadastro ministerial e gerar matrícula.
                </div>
              )}
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-700">{csvRows.length} registro(s) lidos — pré-visualização:</p>
                <div className="flex gap-2">
                  <button
                    onClick={() => { setCsvRows([]); setCsvErro(''); setCsvSucesso(''); if (csvInputRef.current) csvInputRef.current.value = ''; }}
                    className="px-4 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50 transition"
                  >Cancelar</button>
                  <button
                    onClick={handleImportarCsvConsagracao}
                    disabled={importing}
                    className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition disabled:opacity-60"
                  >
                    {importing ? 'Importando...' : `Importar ${csvRows.length} registros`}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto max-h-80 border border-gray-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-gray-200">
                      {['Nº Processo','Nome','CPF','RG','Status','Categoria','Região','Campo','Supervisão','Cargo Pretendido'].map(h => (
                        <th key={h} className="px-3 py-2 text-left font-semibold text-gray-800 whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {csvRows.map((r, i) => (
                      <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                        <td className="px-3 py-2 font-bold text-gray-700 whitespace-nowrap">{r.numero_processo || '—'}</td>
                        <td className="px-3 py-2 text-gray-700">{r.nome || '—'}</td>
                        <td className="px-3 py-2 text-gray-500">{r.cpf || '—'}</td>
                        <td className="px-3 py-2 text-gray-500">{r.rg || '—'}</td>
                        <td className="px-3 py-2">
                          <span className={`px-1.5 py-0.5 rounded text-xs font-semibold ${
                            r.status_processo === 'deferir' ? 'bg-green-100 text-green-700' :
                            r.status_processo === 'indeferir' ? 'bg-red-100 text-red-700' :
                            r.status_processo === 'homologar' ? 'bg-purple-100 text-purple-700' :
                            'bg-yellow-100 text-yellow-700'
                          }`}>{r.status_processo}</span>
                        </td>
                        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{r.categoria_registro || '—'}</td>
                        <td className="px-3 py-2 text-gray-500">{r.regiao || '—'}</td>
                        <td className="px-3 py-2 text-gray-500">{r.campo || '—'}</td>
                        <td className="px-3 py-2 text-gray-500">{r.supervisao || '—'}</td>
                        <td className="px-3 py-2 text-gray-500">{r.cargo_pretendido || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        )}

        {/* ABA: REGULARIZAR HOMOLOGADOS */}
        {activeTab === 'regularizar' && (
        <div className="bg-white rounded-lg shadow-md p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-gray-800">Regularizar Homologados Legados</h2>
              <p className="text-xs text-gray-500 max-w-2xl mt-1">
                Localiza processos homologados antigos que ficaram órfãos (sem cadastro ministerial, históricos ou documentos vinculados). 
                Esta rotina criará ou associará o ministro oficial, moverá os documentos para o Google Drive e gerará o Registro COMIEADEPA e históricos de forma automatizada e idempotente.
              </p>
            </div>
            <button
              onClick={carregarCandidatosRegularizacao}
              disabled={loadingReg || executandoReg}
              className="px-4 py-2 text-sm font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition"
            >
              🔄 Recarregar Lista
            </button>
          </div>

          {errosReg.length > 0 && (
            <div className="text-red-600 text-sm bg-red-50 border border-red-200 rounded-lg px-4 py-3 space-y-1">
              {errosReg.map((err, idx) => <p key={idx}>{err}</p>)}
            </div>
          )}

          {sucessoReg && (
            <div className={`text-sm rounded-lg px-4 py-3 border ${
              sucessoReg.includes('Regularizando')
                ? 'bg-blue-50 border-blue-200 text-blue-800'
                : 'bg-green-50 border-green-200 text-green-800'
            }`}>
              {sucessoReg}
            </div>
          )}

          {candidatosReg.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
                <span className="text-sm font-semibold text-amber-900">
                  ⚠️ Encontrado(s) {candidatosReg.length} processo(s) elegível(is) para regularização.
                </span>
                <button
                  onClick={async () => {
                    const confirmResult = window.confirm(
                      `Deseja iniciar a regularização em lote de ${candidatosReg.length} processo(s)? Esta ação executará a homologação completa com geração de registros, pastas de drive e históricos.`
                    );
                    if (!confirmResult) return;

                    setExecutandoReg(true);
                    setErrosReg([]);
                    setSucessoReg('Regularizando homologados...');

                    try {
                      const res = await authenticatedFetch('/api/v1/secretaria/consagracao/regularizar-homologados', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                      });
                      const payload = await res.json();
                      if (res.ok && payload.ok) {
                        setSucessoReg(
                          `Regularização concluída! Sucesso: ${payload.regularizados || 0}, Ignorados: ${payload.ignorados || 0}, Erros: ${payload.erros || 0}.`
                        );
                        if (payload.erros_detalhes && payload.erros_detalhes.length > 0) {
                          setErrosReg(payload.erros_detalhes);
                        }
                        // Recarrega registros principal e lista de regularização
                        loadInitialData();
                        carregarCandidatosRegularizacao();
                      } else {
                        setSucessoReg('');
                        setErrosReg([payload.error || 'Erro ao executar rotina de regularização.']);
                      }
                    } catch (fetchErr) {
                      console.error('[regularizar_homologados] Falha catastrófica:', fetchErr);
                      setSucessoReg('');
                      setErrosReg(['Erro de conexão ou timeout durante a execução da rotina.']);
                    } finally {
                      setExecutandoReg(false);
                    }
                  }}
                  disabled={executandoReg}
                  className="px-5 py-2 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-bold text-sm rounded-lg shadow transition disabled:opacity-50"
                >
                  {executandoReg ? 'Processando Regularização...' : 'Executar Regularização em Lote'}
                </button>
              </div>

              <div className="overflow-x-auto border border-gray-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-gray-100 border-b border-gray-200 text-gray-700">
                      <th className="px-3 py-2 text-left font-semibold">Dados do Processo</th>
                      <th className="px-3 py-2 text-left font-semibold">Cadastro Oficial do Ministro</th>
                      <th className="px-3 py-2 text-left font-semibold">Divergências</th>
                      <th className="px-3 py-2 text-left font-semibold">Ação Recomendada</th>
                      <th className="px-3 py-2 text-right font-semibold">Ação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {candidatosReg.map((c, i) => {
                      const mInfo = c.ministro_existente_info;
                      const divs = Array.isArray(c.divergencias) ? c.divergencias : [];
                      return (
                        <tr key={c.id || i} className="border-b border-gray-150 hover:bg-gray-50 text-gray-700 align-top">
                          <td className="px-3 py-2.5 space-y-0.5">
                            <div className="font-bold text-gray-900">{c.numero_processo || '—'} • <span className="uppercase">{c.nome}</span></div>
                            <div className="text-gray-600">CPF: {c.cpf || '—'} | Nasc.: {c.data_nascimento || '—'}</div>
                            <div className="text-gray-600">Matrícula Proc.: <strong>{c.matricula || '(ausente)'}</strong> | Cargo: {c.cargo_pretendido || '—'}</div>
                          </td>
                          <td className="px-3 py-2.5 space-y-0.5">
                            {mInfo ? (
                              <>
                                <div className="font-semibold text-gray-900 uppercase">{mInfo.name}</div>
                                <div className="text-gray-600">CPF: {mInfo.cpf || '—'} | Nasc.: {mInfo.data_nascimento || '—'}</div>
                                <div className="text-gray-600">Matrícula Oficial: <strong>{mInfo.matricula || '—'}</strong> | Cargo: {mInfo.cargo_ministerial || '—'}</div>
                              </>
                            ) : (
                              <span className="text-gray-400 italic">Não localizado no cadastro oficial</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 space-y-1">
                            {c.conflito_identidade && (
                              <div className="px-2 py-1 rounded bg-red-50 border border-red-200 text-red-700 font-semibold">
                                🚫 {c.conflito_identidade}
                              </div>
                            )}
                            {divs.map((d: any, idx: number) => (
                              <div
                                key={idx}
                                className={`px-2 py-0.5 rounded border ${
                                  d.bloqueante
                                    ? 'bg-red-50 border-red-200 text-red-700'
                                    : 'bg-amber-50 border-amber-200 text-amber-800'
                                }`}
                              >
                                <strong>{d.campo}:</strong> {d.processo} → {d.ministro}
                              </div>
                            ))}
                            {!c.conflito_identidade && divs.length === 0 && (
                              <span className="text-gray-400">Sem divergências</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className={`inline-block px-2 py-0.5 rounded font-bold ${
                              c.bloqueado_lote
                                ? 'bg-red-100 text-red-800'
                                : c.existe_ministro_mesmo_cpf
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-blue-100 text-blue-800'
                            }`}>
                              {c.acao_recomendada || c.status_previsto}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleRegularizarIndividual(c)}
                              disabled={Boolean(c.bloqueado_lote) || executandoReg || regularizandoId === c.id}
                              title={c.bloqueado_lote ? (c.conflito_identidade || 'Bloqueado por divergência de identidade') : 'Executar regularização assistida'}
                              className="px-3 py-1.5 rounded bg-teal-600 hover:bg-teal-700 text-white font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition"
                            >
                              {regularizandoId === c.id ? 'Processando...' : 'Regularizar'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        )}
      </div>


      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFotoUpload}
      />

      {candidatoDocumentos && (
        <DocumentosMinistro
          memberId={String(candidatoDocumentos.id)}
          memberName={String(candidatoDocumentos.nome || 'Candidato')}
          matricula={String(candidatoDocumentos.numero_processo || 'SEM-PROCESSO')}
          entityType="candidato_consagracao"
          entityId={String(candidatoDocumentos.id)}
          titulo="Documentos do Candidato"
          subtitulo={`${String(candidatoDocumentos.nome || 'Candidato')} • ${String(candidatoDocumentos.cargo_pretendido || 'Cargo não informado')} • Processo ${String(candidatoDocumentos.numero_processo || '—')}`}
          anoReferencia={String(candidatoDocumentos.data_processo || '').slice(0, 4) || String(new Date().getFullYear())}
          onChanged={() => void loadDocumentosStatus(registros)}
          onClose={() => setCandidatoDocumentos(null)}
          isHomologado={candidatoDocumentos.status_processo === 'homologar'}
          onOpenMinisterDocuments={candidatoDocumentos.member_id ? () => {
            setMinisterDocsToShow(candidatoDocumentos);
            setCandidatoDocumentos(null);
          } : undefined}
        />
      )}

      {ministerDocsToShow && (
        <DocumentosMinistro
          memberId={String(ministerDocsToShow.member_id)}
          memberName={String(ministerDocsToShow.nome || 'Ministro')}
          matricula={String(ministerDocsToShow.numero_processo || 'SEM-PROCESSO')}
          entityType="ministro"
          entityId={String(ministerDocsToShow.member_id)}
          titulo="Documentos do Ministro"
          subtitulo={`${String(ministerDocsToShow.nome || 'Ministro')} • ${String(ministerDocsToShow.cargo_pretendido || 'Cargo não informado')} • Cadastro Oficial`}
          onClose={() => setMinisterDocsToShow(null)}
        />
      )}

      {processModalOpen && processRegistro && (() => {
        const currentStatus = processRegistro.status_processo || 'em_processo';
        const showDeferir = currentStatus === 'em_processo';
        const showIndeferir = currentStatus === 'em_processo' || currentStatus === 'deferir';
        const showEmProcesso = currentStatus === 'deferir' || currentStatus === 'indeferir';
        const showHomologar = currentStatus === 'em_processo' || currentStatus === 'deferir';

        return (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-lg font-semibold text-gray-800">Alterar Registro - Processos</h3>
                <button
                  className="text-gray-500 hover:text-gray-800 disabled:opacity-50"
                  disabled={processandoStatus}
                  onClick={() => {
                    setProcessModalOpen(false);
                    setProcessModalErro('');
                  }}
                >
                  X
                </button>
              </div>
              <p className="text-xs text-gray-600 mb-4 leading-relaxed">
                <strong>Deferir</strong> registra aprovação intermediária (mantém o processo aberto).{' '}
                <strong>Homologar</strong> efetiva o ministro em <em>Dados de Ministros</em>, gera matrícula/histórico e encerra o processo.
              </p>
              {processModalErro && (
                <div className="mb-4 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {processModalErro}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                {showDeferir && (
                  <button
                    className="px-4 py-3 bg-green-100 text-green-700 rounded-lg font-semibold hover:bg-green-200 disabled:opacity-50"
                    disabled={processandoStatus}
                    onClick={() => handleUpdateStatus('deferir')}
                  >
                    Deferir
                  </button>
                )}
                {showIndeferir && (
                  <button
                    className="px-4 py-3 bg-red-100 text-red-700 rounded-lg font-semibold hover:bg-red-200 disabled:opacity-50"
                    disabled={processandoStatus}
                    onClick={() => handleUpdateStatus('indeferir')}
                  >
                    Indeferir
                  </button>
                )}
                {showEmProcesso && (
                  <button
                    className="px-4 py-3 bg-blue-100 text-blue-700 rounded-lg font-semibold hover:bg-blue-200 disabled:opacity-50"
                    disabled={processandoStatus}
                    onClick={() => handleUpdateStatus('em_processo')}
                  >
                    Em Processo
                  </button>
                )}
                {showHomologar && (
                  <button
                    className="px-4 py-3 bg-emerald-100 text-emerald-700 rounded-lg font-semibold hover:bg-emerald-200 disabled:opacity-50"
                    disabled={processandoStatus}
                    onClick={() => handleUpdateStatus('homologar')}
                  >
                    {processandoStatus ? 'Homologando...' : 'Homologar'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal de Seleção de Tipo de Relatório PDF */}
      {modalPdfOpen && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4"
          onClick={() => setModalPdfOpen(false)}
        >
          <div
            className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden border border-gray-100 animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabeçalho */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-150 bg-gradient-to-r from-blue-700 to-blue-800 text-white">
              <div className="flex items-center gap-2.5">
                <span className="text-xl">📄</span>
                <div>
                  <h3 className="text-base font-bold leading-tight">Gerar Relatório em PDF</h3>
                  <p className="text-xs text-blue-150">Selecione o formato de listagem desejado</p>
                </div>
              </div>
              <button
                type="button"
                className="text-white/80 hover:text-white hover:bg-white/10 rounded-lg p-1.5 transition text-lg leading-none"
                onClick={() => setModalPdfOpen(false)}
                title="Fechar (Esc)"
              >
                ✕
              </button>
            </div>

            {/* Conteúdo com as 3 opções */}
            <div className="p-6 space-y-3">
              {/* Opção 1: Lista sem esposa (Ativa) */}
              <button
                type="button"
                onClick={() => {
                  setModalPdfOpen(false);
                  handlePrintRegistros();
                }}
                className="w-full text-left p-4 rounded-xl border-2 border-blue-200 bg-blue-50/60 hover:bg-blue-100/70 hover:border-blue-400 transition flex items-start gap-3.5 group cursor-pointer shadow-xs"
              >
                <div className="p-2 rounded-lg bg-blue-600 text-white flex-shrink-0 group-hover:scale-105 transition">
                  <span className="text-lg">📋</span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-blue-950">Lista sem esposa</span>
                    <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-600 text-white">
                      Disponível
                    </span>
                  </div>
                  <p className="text-xs text-blue-900/80 mt-1">
                    Relatório oficial em formato paisagem com os filtros aplicados na tela.
                  </p>
                </div>
              </button>

              {/* Opção 2: Lista com esposa (Habilitada) */}
              <button
                type="button"
                onClick={() => {
                  setModalPdfOpen(false);
                  handlePrintRegistrosComEsposa();
                }}
                className="w-full text-left p-4 rounded-xl border-2 border-teal-200 bg-teal-50/60 hover:bg-teal-100/70 hover:border-teal-400 transition flex items-start gap-3.5 group cursor-pointer shadow-xs"
              >
                <div className="p-2 rounded-lg bg-teal-600 text-white flex-shrink-0 group-hover:scale-105 transition">
                  <span className="text-lg">👥</span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-teal-950">Lista com esposa</span>
                    <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-teal-600 text-white">
                      Disponível
                    </span>
                  </div>
                  <p className="text-xs text-teal-900/80 mt-1">
                    Relatório em formato paisagem com Nome da Esposa e Pastor Indicante.
                  </p>
                </div>
              </button>

              {/* Opção 3: Lista de frequência (Habilitada) */}
              <button
                type="button"
                onClick={() => {
                  setModalPdfOpen(false);
                  handlePrintListaFrequencia();
                }}
                className="w-full text-left p-4 rounded-xl border-2 border-amber-200 bg-amber-50/60 hover:bg-amber-100/70 hover:border-amber-400 transition flex items-start gap-3.5 group cursor-pointer shadow-xs"
              >
                <div className="p-2 rounded-lg bg-amber-600 text-white flex-shrink-0 group-hover:scale-105 transition">
                  <span className="text-lg">📝</span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-amber-950">Lista de frequência</span>
                    <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-600 text-white">
                      Disponível
                    </span>
                  </div>
                  <p className="text-xs text-amber-900/80 mt-1">
                    Planilha em formato paisagem com campo amplo de assinatura para controle presencial.
                  </p>
                </div>
              </button>
            </div>

            {/* Rodapé */}
            <div className="px-6 py-3.5 bg-gray-50 border-t border-gray-150 flex justify-end">
              <button
                type="button"
                onClick={() => setModalPdfOpen(false)}
                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 font-semibold text-sm rounded-lg transition"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Impressão - Ficha do Ministro */}
      {membroImprimindo && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-white rounded-lg shadow-2xl max-w-4xl w-full my-8 flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="flex justify-between items-center px-6 py-4 border-b-2 border-teal-500 bg-gradient-to-r from-teal-600 to-teal-700 flex-shrink-0">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <span>🖨️</span> Comissão - Dados do Candidato
              </h2>
              <button
                onClick={() => setMembroImprimindo(null)}
                className="text-white hover:text-gray-100 text-2xl"
              >
                ✕
              </button>
            </div>

            {/* Conteúdo da Ficha com scroll */}
            <div className="flex-1 overflow-y-auto p-6">
              <FichaMembro
                isCandidato={true}
                membro={{
                  matricula: membroImprimindo.matricula || '',
                  id: membroImprimindo.member_id || membroImprimindo.id,
                  uniqueId: membroImprimindo.unique_id || '',
                  numeroProcesso: membroImprimindo.numero_processo || '',
                  tipoRegistro: membroImprimindo.tipo_registro || '',
                  categoriaRegistro: membroImprimindo.categoria_registro || '',
                  nome: membroImprimindo.nome || '',
                  cpf: formatCpf(membroImprimindo.cpf || ''),
                  tipoCadastro: 'ministro',
                  status: membroImprimindo.status || '',
                  dataNascimento: membroImprimindo.data_nascimento || '',
                  sexo: membroImprimindo.sexo || '',
                  tipoSanguineo: membroImprimindo.tipo_sanguineo || '',
                  escolaridade: membroImprimindo.escolaridade || '',
                  estadoCivil: membroImprimindo.estado_civil || '',
                  rg: membroImprimindo.rg || '',
                  nacionalidade: membroImprimindo.nacionalidade || '',
                  naturalidade: membroImprimindo.naturalidade || '',
                  uf: membroImprimindo.uf || '',
                  cep: membroImprimindo.cep || '',
                  logradouro: membroImprimindo.endereco || '',
                  numero: membroImprimindo.numero_endereco || '',
                  bairro: membroImprimindo.bairro || '',
                  complemento: membroImprimindo.complemento || '',
                  cidade: membroImprimindo.cidade || '',
                  nomeConjuge: membroImprimindo.nome_conjuge || '',
                  cpfConjuge: membroImprimindo.cpf_conjuge || '',
                  dataNascimentoConjuge: membroImprimindo.data_nascimento_conjuge || '',
                  nomePai: membroImprimindo.nome_pai || '',
                  nomeMae: membroImprimindo.nome_mae || '',
                  email: membroImprimindo.email || '',
                  celular: membroImprimindo.telefone || '',
                  whatsapp: membroImprimindo.whatsapp || '',
                  qualFuncao: membroImprimindo.qual_funcao || '',
                  setorDepartamento: membroImprimindo.setor_departamento || '',
                  cargo: membroImprimindo.cargo_pretendido || membroImprimindo.cargo_ocupa || '',
                  numero_cgadb: (membroImprimindo as any).numero_cgadb || '',
                  posicaoNoCampo: (membroImprimindo as any).posicaoNoCampo || '',
                  casaDoPastorAcp: fichaAcpLoading ? 'carregando' : (fichaAcpStatus || undefined),
                  supervisao: supervisoes.find(s => s.id === membroImprimindo.supervisao_id)?.nome || '',
                  campo: campos.find(c => c.id === membroImprimindo.campo_id)?.nome || '',
                  cursoTeologico: membroImprimindo.curso_teologico || '',
                  instituicaoTeologica: (membroImprimindo as any).instituicaoTeologica || '',
                  profissao: (membroImprimindo as any).profissao || '',
                  dataBatismoAguas: membroImprimindo.data_batismo_aguas || '',
                  dataConsagracao: membroImprimindo.data_consagracao || '',
                  data_filiacao: (membroImprimindo as any).data_filiacao || '',
                  ev_autorizado_data: (membroImprimindo as any).ev_autorizado_data || '',
                  ev_autorizado_local: (membroImprimindo as any).ev_autorizado_local || '',
                  ev_consagrado_data: (membroImprimindo as any).ev_consagrado_data || '',
                  ev_consagrado_local: (membroImprimindo as any).ev_consagrado_local || '',
                  cons_missionario_data: (membroImprimindo as any).cons_missionario_data || '',
                  cons_missionario_local: (membroImprimindo as any).cons_missionario_local || '',
                  orden_pastor_data: (membroImprimindo as any).orden_pastor_data || '',
                  orden_pastor_local: (membroImprimindo as any).orden_pastor_local || '',
                  conjuge_rg: (membroImprimindo as any).conjuge_rg || '',
                  conjuge_naturalidade: (membroImprimindo as any).conjuge_naturalidade || '',
                  conjuge_nome_pai: (membroImprimindo as any).conjuge_nome_pai || '',
                  conjuge_nome_mae: (membroImprimindo as any).conjuge_nome_mae || '',
                  conjuge_tipo_sanguineo: (membroImprimindo as any).conjuge_tipo_sanguineo || '',
                  conjuge_titulo_eleitoral: (membroImprimindo as any).conjuge_titulo_eleitoral || '',
                  conjuge_fone: (membroImprimindo as any).conjuge_fone || '',
                  conjuge_email: (membroImprimindo as any).conjuge_email || '',
                  qtd_filhos: (membroImprimindo as any).qtd_filhos ?? 0,
                  observacoes: (membroImprimindo as any).observacoes || '',
                  orgaoEmissor: membroImprimindo.orgao_emissor || '',
                  uf_rg: (membroImprimindo as any).uf_rg || '',
                }}
                dadosIgreja={(() => {
                  return {
                    nomeIgreja: configIgreja.nome || 'Igreja',
                    endereco: configIgreja.endereco || '',
                    telefone: configIgreja.telefone || '',
                    email: configIgreja.email || '',
                    cnpj: (configIgreja as any).cnpj || '',
                    logoUrl: configIgreja.logo || undefined
                  };
                })()}
                fotoUrl={membroImprimindo.foto_url || undefined}
              />
            </div>

            {/* Botão de Fechar */}
            <div className="flex gap-4 px-6 py-4 border-t border-gray-300 bg-gray-50 flex-shrink-0">
              <button
                onClick={() => setMembroImprimindo(null)}
                className="flex-1 px-4 py-2 bg-gray-500 text-white rounded-lg hover:bg-gray-600 transition font-semibold text-sm"
              >
                ✕ Fechar
              </button>
            </div>
          </div>
        </div>
      )}
      {certificadoEpiscopadoReg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 w-full max-w-2xl overflow-hidden flex flex-col">
            <div className="bg-[#123b63] px-5 py-4 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Award className="w-5 h-5 text-amber-300" />
                <div>
                  <h3 className="text-sm font-bold">Certificado do Curso de Episcopado</h3>
                  <p className="text-[11px] text-blue-100">Pré-visualização vinculada ao candidato selecionado</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCertificadoEpiscopadoReg(null)}
                className="text-white/80 hover:text-white text-sm font-bold px-2 py-1"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gray-50 border border-gray-200 rounded-xl p-3.5 text-xs">
                <div>
                  <span className="text-gray-500 block">Candidato</span>
                  <span className="font-bold text-gray-900">{certificadoEpiscopadoReg.nome_completo || certificadoEpiscopadoReg.nome || '-'}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">Esposa</span>
                  <span className="font-semibold text-gray-800">{certificadoEpiscopadoReg.nome_conjuge || certificadoEpiscopadoReg.nome_esposa || certificadoEpiscopadoReg.esposa || 'Não cadastrada'}</span>
                </div>
                <div>
                  <label className="text-gray-500 block mb-1">Modelo de Certificado</label>
                  <select
                    value={episcopadoTemplateId}
                    onChange={e => setEpiscopadoTemplateId(e.target.value)}
                    className="w-full border border-gray-300 rounded px-2 py-1 text-xs bg-white text-gray-800"
                  >
                    <option value="">Selecione o modelo...</option>
                    {episcopadoTemplates.map((t: any) => (
                      <option key={t.id} value={t.id}>{t.nome}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-gray-500 block mb-1">Emissão</label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setEpiscopadoModoCasal(false)}
                      className={`flex-1 py-1 px-2 rounded border text-xs font-semibold ${!episcopadoModoCasal ? 'bg-[#123b63] text-white border-[#123b63]' : 'bg-white text-gray-700 border-gray-300'}`}
                    >
                      Individual
                    </button>
                    <button
                      type="button"
                      disabled={!(certificadoEpiscopadoReg.nome_conjuge || certificadoEpiscopadoReg.nome_esposa || certificadoEpiscopadoReg.esposa)}
                      onClick={() => setEpiscopadoModoCasal(true)}
                      className={`flex-1 py-1 px-2 rounded border text-xs font-semibold disabled:opacity-40 ${episcopadoModoCasal ? 'bg-[#123b63] text-white border-[#123b63]' : 'bg-white text-gray-700 border-gray-300'}`}
                    >
                      Casal
                    </button>
                  </div>
                </div>
                <div>
                  <label className="text-gray-500 block mb-1">Período do Curso</label>
                  <input
                    type="text"
                    value={episcopadoPeriodo}
                    onChange={e => setEpiscopadoPeriodo(e.target.value)}
                    className="w-full border border-gray-300 rounded px-2 py-1 text-xs bg-white text-gray-800"
                  />
                </div>
                <div>
                  <label className="text-gray-500 block mb-1">Data de Emissão</label>
                  <input
                    type="text"
                    value={episcopadoDataEmissao}
                    onChange={e => setEpiscopadoDataEmissao(e.target.value)}
                    className="w-full border border-gray-300 rounded px-2 py-1 text-xs bg-white text-gray-800"
                  />
                </div>
              </div>

              {(() => {
                const tpl = episcopadoTemplates.find((t: any) => t.id === episcopadoTemplateId);
                const nomeCand = certificadoEpiscopadoReg.nome_completo || certificadoEpiscopadoReg.nome || '';
                const nomeEsp = episcopadoModoCasal ? (certificadoEpiscopadoReg.nome_conjuge || certificadoEpiscopadoReg.nome_esposa || certificadoEpiscopadoReg.esposa || '') : '';
                const substituir = (txt: string) =>
                  String(txt || '')
                    .replace(/\{consagracao_nome\}/g, nomeCand)
                    .replace(/\{consagracao_esposa\}/g, nomeEsp)
                    .replace(/\{consagracao_processo\}/g, certificadoEpiscopadoReg.numero_processo || certificadoEpiscopadoReg.processo || '')
                    .replace(/\{consagracao_categoria\}/g, certificadoEpiscopadoReg.cargo_pretendido || certificadoEpiscopadoReg.categoria || '')
                    .replace(/\{consagracao_igreja\}/g, certificadoEpiscopadoReg.igreja_nome || certificadoEpiscopadoReg.igreja || '')
                    .replace(/\{consagracao_campo\}/g, certificadoEpiscopadoReg.campo_nome || certificadoEpiscopadoReg.campo || '')
                    .replace(/\{consagracao_regiao\}/g, certificadoEpiscopadoReg.regiao_nome || certificadoEpiscopadoReg.regiao || '')
                    .replace(/\{consagracao_supervisao\}/g, certificadoEpiscopadoReg.supervisao_nome || certificadoEpiscopadoReg.supervisao || '')
                    .replace(/\{consagracao_curso_periodo\}/g, episcopadoPeriodo)
                    .replace(/\{consagracao_certificado_data\}/g, episcopadoDataEmissao);

                if (!tpl) {
                  return (
                    <div className="border-2 border-dashed border-gray-300 rounded-xl p-8 text-center bg-slate-50/70">
                      <Award className="w-10 h-10 text-amber-500 mx-auto mb-2 opacity-80" />
                      <p className="text-sm font-bold text-gray-800">Selecione o modelo CURSO EPISCOPADO</p>
                      <p className="text-xs text-gray-500 mt-1">Os placeholders serão preenchidos automaticamente na pré-visualização.</p>
                    </div>
                  );
                }

                return (
                  <div className="border border-gray-200 rounded-xl p-3 bg-gray-50">
                    <div className="relative w-full aspect-[297/210] bg-white overflow-hidden rounded border border-gray-200">
                      {tpl.backgroundUrl && (
                        <img src={tpl.backgroundUrl} alt={tpl.nome} className="w-full h-full object-contain" />
                      )}
                      {(tpl.elementos || []).map((el: any) => {
                        const baseStyle: React.CSSProperties = {
                          position: 'absolute',
                          left: `${(Number(el.x || 0) / 840) * 100}%`,
                          top: `${(Number(el.y || 0) / 595) * 100}%`,
                          width: el.largura ? `${(Number(el.largura) / 840) * 100}%` : undefined,
                          height: el.altura ? `${(Number(el.altura) / 595) * 100}%` : undefined,
                        };
                        if (el.tipo === 'imagem') {
                          const imgSrc = el.imagemUrl || el.url || el.src;
                          if (!imgSrc) return null;
                          return (
                            <img
                              key={el.id}
                              src={imgSrc}
                              alt="Elemento"
                              style={{ ...baseStyle, objectFit: 'contain' }}
                            />
                          );
                        }
                        return (
                          <div
                            key={el.id}
                            style={{
                              ...baseStyle,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: el.alinhamento === 'center' ? 'center' : el.alinhamento === 'right' ? 'flex-end' : 'flex-start',
                              fontSize: `${Math.max(7, Math.round(Number(el.fontSize || 14) * 0.65))}px`,
                              color: el.cor || '#111827',
                              fontWeight: el.negrito ? 'bold' : 'normal',
                              fontStyle: el.italico ? 'italic' : 'normal',
                              textAlign: el.alinhamento || 'left',
                            }}
                          >
                            {substituir(el.texto || '')}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="px-5 py-3.5 bg-gray-50 border-t border-gray-200 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setCertificadoEpiscopadoReg(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 transition"
              >
                Fechar
              </button>
              <button
                type="button"
                disabled={!episcopadoTemplateId}
                onClick={async () => {
                  const tpl = episcopadoTemplates.find((t: any) => t.id === episcopadoTemplateId);
                  if (!tpl) return;
                  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                  if (tpl.backgroundUrl) {
                    try {
                      const res = await fetch(tpl.backgroundUrl);
                      const blob = await res.blob();
                      const b64 = await new Promise<string>(r => {
                        const rd = new FileReader();
                        rd.onloadend = () => r(String(rd.result || ''));
                        rd.readAsDataURL(blob);
                      });
                      if (b64) doc.addImage(b64, 'PNG', 0, 0, 297, 210);
                    } catch {
                      // segue sem fundo se bloqueado por CORS
                    }
                  }
                  const nomeCand = certificadoEpiscopadoReg.nome_completo || certificadoEpiscopadoReg.nome || '';
                  const nomeEsp = episcopadoModoCasal ? (certificadoEpiscopadoReg.nome_conjuge || certificadoEpiscopadoReg.nome_esposa || certificadoEpiscopadoReg.esposa || '') : '';
                  const substituir = (txt: string) =>
                    String(txt || '')
                      .replace(/\{consagracao_nome\}/g, nomeCand)
                      .replace(/\{consagracao_esposa\}/g, nomeEsp)
                      .replace(/\{consagracao_processo\}/g, certificadoEpiscopadoReg.numero_processo || certificadoEpiscopadoReg.processo || '')
                      .replace(/\{consagracao_categoria\}/g, certificadoEpiscopadoReg.cargo_pretendido || certificadoEpiscopadoReg.categoria || '')
                      .replace(/\{consagracao_igreja\}/g, certificadoEpiscopadoReg.igreja_nome || certificadoEpiscopadoReg.igreja || '')
                      .replace(/\{consagracao_campo\}/g, certificadoEpiscopadoReg.campo_nome || certificadoEpiscopadoReg.campo || '')
                      .replace(/\{consagracao_regiao\}/g, certificadoEpiscopadoReg.regiao_nome || certificadoEpiscopadoReg.regiao || '')
                      .replace(/\{consagracao_supervisao\}/g, certificadoEpiscopadoReg.supervisao_nome || certificadoEpiscopadoReg.supervisao || '')
                      .replace(/\{consagracao_curso_periodo\}/g, episcopadoPeriodo)
                      .replace(/\{consagracao_certificado_data\}/g, episcopadoDataEmissao);
                  for (const el of tpl.elementos || []) {
                    const xMm = (Number(el.x || 0) / 840) * 297;
                    const yMm = (Number(el.y || 0) / 595) * 210;
                    const wMm = (Number(el.largura || 200) / 840) * 297;
                    const hMm = (Number(el.altura || 60) / 595) * 210;

                    if (el.tipo === 'imagem') {
                      const imgSrc = el.imagemUrl || el.url || el.src;
                      if (imgSrc) {
                        try {
                          let b64Img = imgSrc;
                          if (!String(imgSrc).startsWith('data:image/')) {
                            const rImg = await fetch(imgSrc);
                            if (!rImg.ok) throw new Error(`Falha ao carregar imagem (${rImg.status})`);
                            const bImg = await rImg.blob();
                            b64Img = await new Promise<string>(r => {
                              const rd = new FileReader();
                              rd.onloadend = () => r(String(rd.result || ''));
                              rd.readAsDataURL(bImg);
                            });
                          }
                          if (b64Img) {
                            const fmt = String(b64Img).includes('image/jpeg') ? 'JPEG' : 'PNG';
                            doc.addImage(b64Img, fmt, xMm, yMm, wMm, hMm);
                          }
                        } catch (err) {
                          console.error('[EPISCOPADO PDF] Erro ao carregar elemento de imagem:', err);
                        }
                      }
                    } else if (el.tipo === 'texto' && el.texto) {
                      const fontPt = Number(el.fontSize || 16);
                      doc.setFont('helvetica', el.negrito ? 'bold' : 'normal');
                      doc.setFontSize(fontPt);
                      const hex = String(el.cor || '#111827').replace('#', '');
                      if (hex.length === 6) {
                        doc.setTextColor(
                          parseInt(hex.slice(0, 2), 16),
                          parseInt(hex.slice(2, 4), 16),
                          parseInt(hex.slice(4, 6), 16)
                        );
                      } else {
                        doc.setTextColor(17, 24, 39);
                      }
                      const align = (el.alinhamento || 'left') as 'left' | 'center' | 'right';
                      const drawX = align === 'center' ? xMm + wMm / 2 : align === 'right' ? xMm + wMm : xMm;
                      doc.text(substituir(el.texto), drawX, yMm + hMm / 2 + fontPt * 0.12, { align });
                    }
                  }
                  window.open(URL.createObjectURL(doc.output('blob')), '_blank');
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#123b63] text-white hover:bg-[#0f2a45] transition disabled:opacity-45 disabled:cursor-not-allowed"
              >
                Imprimir Certificado
              </button>
            </div>
          </div>
        </div>
      )}
    </PageLayout>
  );
}

