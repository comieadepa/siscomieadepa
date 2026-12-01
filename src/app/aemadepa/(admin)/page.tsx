'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import PageLayout from '@/components/PageLayout';
import ModalAemadepa, { MinistroAemadepaInfo, DadosEsposaForm } from '@/components/ModalAemadepa';
import CartaoAemadepa from '@/components/CartaoAemadepa';
import FichaAemadepa from '@/components/FichaAemadepa';
import PainelPedidosAemadepa, { PainelPedidosAemadepaHandle } from '@/components/PainelPedidosAemadepa';
import ModalFinanceiroAemadepa from '@/components/ModalFinanceiroAemadepa';
import { useRequireSupabaseAuth } from '@/hooks/useRequireSupabaseAuth';
import { authenticatedFetch } from '@/lib/api-client';
import { QRCodeSVG } from 'qrcode.react';
import {
  HeartHandshake,
  Search,
  UserPlus,
  RefreshCw,
  Printer,
  CreditCard,
  Edit,
  Users,
  CheckCircle2,
  AlertCircle,
  Clock,
  Sparkles,
  Phone,
  MapPin,
  Link as LinkIcon,
  Copy,
  ExternalLink,
  Share2,
  Check,
  X,
  DollarSign,
  FileText,
  RotateCcw,
} from 'lucide-react';
import { gerarRelatorioAssociadasPDF } from '@/lib/aemadepa/relatorio-associadas-pdf';

interface AssociadaAemadepa {
  id: string; // member_id do ministro
  ministroId: string;
  uniqueId?: string;
  ministroNome: string;
  ministroMatricula: string;
  ministroCpf: string;
  cargoMinisterial: string;
  campo: string;
  supervisao: string;
  // Dados da Esposa
  nomeEsposa: string;
  cpfEsposa: string;
  rgEsposa: string;
  orgaoEmissorEsposa: string;
  dataNascimentoEsposa: string;
  nacionalidadeEsposa: string;
  naturalidadeEsposa: string;
  nomePaiEsposa: string;
  nomeMaeEsposa: string;
  tituloEleitoralEsposa: string;
  foneEsposa: string;
  emailEsposa: string;
  tipoSanguineoEsposa: string;
  fotoEsposaUrl: string | null;
  numeroAemadepa: string;
  temEsposaCadastrada: boolean;
  statusMinistro: string;
  associadaId?: string;
  createdAt?: string;
  financeiro?: {
    status: string;
    formaPagamento?: string | null;
    via: number;
    pago: boolean;
    podeImprimir: boolean;
    motivoBloqueio?: string | null;
  };
}

export default function AemadepaPage() {
  const { loading: authLoading } = useRequireSupabaseAuth();

  const [loading, setLoading] = useState(true);
  const [associadas, setAssociadas] = useState<AssociadaAemadepa[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [filtroStatusEsposa, setFiltroStatusEsposa] = useState<'todos' | 'com_esposa' | 'sem_esposa'>('todos');
  const [filtroSupervisao, setFiltroSupervisao] = useState('TODOS');
  const [filtroCampo, setFiltroCampo] = useState('TODOS');
  const [paginaAtual, setPaginaAtual] = useState(1);
  const ITENS_POR_PAGINA = 20;
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [ordemAlfabeticaAssociadas, setOrdemAlfabeticaAssociadas] = useState(false);

  // Estado para modal de edição / cadastro AEMADEPA
  const [modalAemadepaAberto, setModalAemadepaAberto] = useState(false);
  const [ministroSelecionadoModal, setMinistroSelecionadoModal] = useState<MinistroAemadepaInfo | null>(null);
  const [dadosIniciaisModal, setDadosIniciaisModal] = useState<Partial<DadosEsposaForm> | null>(null);
  const [ministrosDisponiveis, setMinistrosDisponiveis] = useState<MinistroAemadepaInfo[]>([]);

  // Estados para Carteirinha e Ficha Cadastral AEMADEPA
  const [associadaCartao, setAssociadaCartao] = useState<AssociadaAemadepa | null>(null);
  const [pedidoCartaoAtivo, setPedidoCartaoAtivo] = useState<{ id: string; status: string } | null>(null);
  const [associadaFicha, setAssociadaFicha] = useState<AssociadaAemadepa | null>(null);
  const [associadaFinanceiroModal, setAssociadaFinanceiroModal] = useState<AssociadaAemadepa | null>(null);

  // Estado para Modal do Link Público de Cadastro e Cópia
  const [modalLinkPublicoAberto, setModalLinkPublicoAberto] = useState(false);
  const [linkCopiado, setLinkCopiado] = useState(false);
  const [copiandoLink, setCopiandoLink] = useState(false);
  const [erroCopia, setErroCopia] = useState<string | null>(null);

  // Aba ativa: associadas ou pedidos de carteirinhas
  const [abaAtiva, setAbaAtiva] = useState<'associadas' | 'pedidos'>('associadas');
  const painelPedidosRef = useRef<PainelPedidosAemadepaHandle>(null);

  // Função resiliente de cópia de link com fallback (clipboard API -> execCommand -> modal com input selecionável)
  const copiarLinkCadastro = useCallback(async (abrirModalAoFinal = false) => {
    if (copiandoLink) return;
    setCopiandoLink(true);
    setErroCopia(null);

    const url = typeof window !== 'undefined'
      ? `${window.location.origin}/aemadepa/cadastro`
      : 'https://www.siscomieadepa.org/aemadepa/cadastro';

    let copiadoComSucesso = false;

    // 1. Tentar API moderna navigator.clipboard
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(url);
        copiadoComSucesso = true;
      } catch {
        copiadoComSucesso = false;
      }
    }

    // 2. Fallback para document.execCommand('copy') caso a API moderna falhe ou seja bloqueada por permissão
    if (!copiadoComSucesso && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        textarea.style.top = '-9999px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const resultado = document.execCommand('copy');
        document.body.removeChild(textarea);
        if (resultado) {
          copiadoComSucesso = true;
        }
      } catch {
        copiadoComSucesso = false;
      }
    }

    setCopiandoLink(false);

    if (copiadoComSucesso) {
      setLinkCopiado(true);
      setTimeout(() => setLinkCopiado(false), 3000);
      if (abrirModalAoFinal) {
        setModalLinkPublicoAberto(true);
      }
    } else {
      // Se não conseguiu copiar automaticamente, abre o modal exibindo o campo selecionável com aviso claro
      setErroCopia('Acesso à área de transferência bloqueado pelo navegador. Por favor, utilize o atalho de cópia manual abaixo.');
      setModalLinkPublicoAberto(true);
    }
  }, [copiandoLink]);
  // Carrega associadas da tabela dedicada aemadepa_associadas com vínculo ministerial
  const carregarDados = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authenticatedFetch('/api/v1/secretaria/aemadepa');
      const payload = await res.json().catch(() => null as any);

      if (!res.ok) {
        throw new Error(payload?.error || 'Erro ao carregar dados das associadas AEMADEPA');
      }

      const rows: any[] = payload?.data || [];

      const listaMapeada: AssociadaAemadepa[] = rows.map((item: any) => {
        const m = item.members || {};
        const cfMinistro = m.custom_fields && typeof m.custom_fields === 'object' ? m.custom_fields : {};
        const nomeEsposa = String(item.nome || '').trim();
        const matriculaOficialMinistro = String(m.matricula || cfMinistro.matricula || '').trim();
        const numeroAemadepaPersistido = String(item.numero_aemadepa || '').trim();
        // Fallback resiliente: prioriza o número persistido; se nulo/vazio, utiliza a matrícula do esposo
        const numeroAemadepaEfetivo = numeroAemadepaPersistido || matriculaOficialMinistro;

        return {
          id: item.id, // ID da associada
          ministroId: item.ministro_id,
          uniqueId: m.unique_id || cfMinistro.unique_id || cfMinistro.uniqueId || undefined,
          ministroNome: String(m.name || cfMinistro.nome || '').trim(),
          ministroMatricula: matriculaOficialMinistro,
          ministroCpf: String(m.cpf || cfMinistro.cpf || '').trim(),
          cargoMinisterial: String(m.cargo_ministerial || cfMinistro.cargoMinisterial || 'PASTOR').trim(),
          campo: String(cfMinistro.campo || '').trim(),
          supervisao: String(cfMinistro.supervisao || '').trim(),
          // Esposa / Associada
          nomeEsposa: nomeEsposa,
          cpfEsposa: String(item.cpf || '').trim(),
          rgEsposa: String(item.rg || '').trim(),
          orgaoEmissorEsposa: String(item.orgao_emissor || '').trim(),
          dataNascimentoEsposa: String(item.data_nascimento || '').trim(),
          nacionalidadeEsposa: String(item.nacionalidade || 'BRASILEIRA').trim(),
          naturalidadeEsposa: String(item.naturalidade || '').trim(),
          nomePaiEsposa: String(item.nome_pai || '').trim(),
          nomeMaeEsposa: String(item.nome_mae || '').trim(),
          tituloEleitoralEsposa: String(item.titulo_eleitoral || '').trim(),
          foneEsposa: String(item.fone || '').trim(),
          emailEsposa: String(item.email || '').trim(),
          tipoSanguineoEsposa: String(item.tipo_sanguineo || '').trim(),
          fotoEsposaUrl: item.foto_url || null,
          createdAt: item.created_at ? String(item.created_at) : undefined,
          numeroAemadepa: numeroAemadepaEfetivo,
          temEsposaCadastrada: true,
          statusMinistro: String(m.status || 'active').toLowerCase(),
          associadaId: item.id,
          financeiro: item.financeiro,
        };
      });

      setAssociadas(listaMapeada);
    } catch (err: any) {
      console.error('Erro ao buscar dados AEMADEPA:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void carregarDados();
    // Carrega catálogo de ministros para cadastro de novas associadas
    authenticatedFetch('/api/v1/secretaria/aemadepa?scope=ministros')
      .then(res => res.json())
      .then(payload => {
        if (payload?.data && Array.isArray(payload.data)) {
          setMinistrosDisponiveis(payload.data);
        }
      })
      .catch(err => console.warn('Aviso ao carregar catálogo de ministros:', err));
  }, [carregarDados]);

  // Lista de ministros convertida para o Modal
  const todosMinistrosInfo: MinistroAemadepaInfo[] = useMemo(() => {
    return associadas.map(a => ({
      id: a.ministroId,
      nome: a.ministroNome,
      matricula: a.ministroMatricula,
      cpf: a.ministroCpf,
      cargo: a.cargoMinisterial,
      campo: a.campo,
      supervisao: a.supervisao,
    }));
  }, [associadas]);

  // Abre modal para editar / cadastrar
  const abrirModalEdicao = (item: AssociadaAemadepa) => {
    setMinistroSelecionadoModal({
      id: item.ministroId,
      nome: item.ministroNome,
      matricula: item.ministroMatricula,
      cpf: item.ministroCpf,
      cargo: item.cargoMinisterial,
      campo: item.campo,
      supervisao: item.supervisao,
    });

    setDadosIniciaisModal({
      associada_id: item.associadaId || item.id,
      nome: item.temEsposaCadastrada ? item.nomeEsposa : '',
      cpf: item.cpfEsposa,
      rg: item.rgEsposa,
      orgao_emissor: item.orgaoEmissorEsposa,
      data_nascimento: item.dataNascimentoEsposa,
      nacionalidade: item.nacionalidadeEsposa || 'BRASILEIRA',
      naturalidade: item.naturalidadeEsposa,
      nome_pai: item.nomePaiEsposa,
      nome_mae: item.nomeMaeEsposa,
      titulo_eleitoral: item.tituloEleitoralEsposa,
      fone: item.foneEsposa,
      email: item.emailEsposa,
      tipo_sanguineo: item.tipoSanguineoEsposa,
      foto_url: item.fotoEsposaUrl,
      numero_aemadepa: item.numeroAemadepa,
    });

    setModalAemadepaAberto(true);
  };

  const abrirModalNova = () => {
    setMinistroSelecionadoModal(null);
    setDadosIniciaisModal(null);
    setModalAemadepaAberto(true);
  };

  // Listas de supervisões e campos para filtros
  const supervisoesDisponiveis = useMemo(() => {
    const set = new Set<string>();
    associadas.forEach(a => {
      if (a.supervisao) set.add(a.supervisao);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [associadas]);

  const camposDisponiveis = useMemo(() => {
    const set = new Set<string>();
    associadas.forEach(a => {
      if (a.campo) set.add(a.campo);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [associadas]);

  // Métricas
  const totalMinistros = associadas.length;
  const totalComEsposa = useMemo(() => associadas.filter(a => a.temEsposaCadastrada).length, [associadas]);
  const totalSemEsposa = totalMinistros - totalComEsposa;
  const totalComMatricula = useMemo(() => associadas.filter(a => a.temEsposaCadastrada && a.numeroAemadepa).length, [associadas]);

  // Filtragem
  const associadasFiltradas = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const resultado = associadas.filter(item => {
      // Filtro status esposa
      if (filtroStatusEsposa === 'com_esposa' && !item.temEsposaCadastrada) return false;
      if (filtroStatusEsposa === 'sem_esposa' && item.temEsposaCadastrada) return false;

      // Filtro supervisão
      if (filtroSupervisao !== 'TODOS' && item.supervisao !== filtroSupervisao) return false;

      // Filtro campo
      if (filtroCampo !== 'TODOS' && item.campo !== filtroCampo) return false;

      // Busca textual
      if (q) {
        const matchEsposa = item.nomeEsposa.toLowerCase().includes(q);
        const matchMinistro = item.ministroNome.toLowerCase().includes(q);
        const matchMatriculaAemadepa = item.numeroAemadepa.toLowerCase().includes(q);
        const matchMatriculaMinistro = item.ministroMatricula.toLowerCase().includes(q);
        const matchCpfEsposa = item.cpfEsposa.toLowerCase().includes(q);
        const matchCampo = item.campo.toLowerCase().includes(q);
        return matchEsposa || matchMinistro || matchMatriculaAemadepa || matchMatriculaMinistro || matchCpfEsposa || matchCampo;
      }

      return true;
    });
    // Ordenação: A→Z pelo nome da esposa ou mais recentes primeiro
    if (ordemAlfabeticaAssociadas) {
      resultado.sort((a, b) => a.nomeEsposa.localeCompare(b.nomeEsposa, 'pt-BR'));
    } else {
      resultado.sort((a, b) => {
        const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return dateB - dateA;
      });
    }
    return resultado;
  }, [associadas, searchTerm, filtroStatusEsposa, filtroSupervisao, filtroCampo, ordemAlfabeticaAssociadas]);

  // Paginação
  const totalPaginas = Math.ceil(associadasFiltradas.length / ITENS_POR_PAGINA) || 1;
  const paginaSegura = Math.min(paginaAtual, totalPaginas);
  const associadasPaginadas = useMemo(() => {
    const start = (paginaSegura - 1) * ITENS_POR_PAGINA;
    return associadasFiltradas.slice(start, start + ITENS_POR_PAGINA);
  }, [associadasFiltradas, paginaSegura]);

  if (authLoading) {
    return <div className="p-8 text-center text-gray-500 font-semibold">Carregando permissões...</div>;
  }

  return (
    <PageLayout
      title="AEMADEPA"
      description="Associação das Esposas dos Ministros da Assembleia de Deus no Estado do Pará"
      activeMenu="aemadepa"
    >
      <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
        {/* Banner Institucional AEMADEPA */}
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-rose-700 via-pink-700 to-purple-800 text-white p-6 sm:p-8 shadow-xl">
          <div className="absolute top-0 right-0 -mt-8 -mr-8 w-64 h-64 bg-white/10 rounded-full blur-2xl pointer-events-none" />
          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 backdrop-blur-md text-xs font-semibold uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5 text-pink-200" />
                Gestão de Esposas
              </div>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                AEMADEPA
              </h2>
              <p className="text-rose-100 text-sm max-w-2xl leading-relaxed">
                Painel centralizado para cadastro, emissão de credenciais, impressão de fichas cadastrais e acompanhamento das esposas dos ministros vinculados à COMIEADEPA.
              </p>
            </div>

            <div className="flex flex-nowrap items-center gap-2.5 shrink-0 overflow-x-auto">
              <div className="flex items-center rounded-xl overflow-hidden border border-white/30 backdrop-blur-md shadow-sm bg-white/20 shrink-0">
                <button
                  type="button"
                  onClick={() => void copiarLinkCadastro(false)}
                  disabled={copiandoLink}
                  className="px-3.5 py-2.5 hover:bg-white/30 text-white font-bold text-sm transition flex items-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  title="Copiar link público de auto-cadastro para a área de transferência"
                >
                  {linkCopiado ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-300" />
                      <span className="text-emerald-100">Link Copiado!</span>
                    </>
                  ) : (
                    <>
                      <LinkIcon className="w-4 h-4" />
                      <span>{copiandoLink ? 'Copiando...' : 'Link de Cadastro'}</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setModalLinkPublicoAberto(true)}
                  className="px-2.5 py-2.5 hover:bg-white/30 text-white/80 hover:text-white border-l border-white/20 transition cursor-pointer text-xs font-semibold"
                  title="Ver QR Code e opções de compartilhamento do link de cadastro"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                onClick={abrirModalNova}
                className="px-4 py-2.5 bg-white text-rose-800 hover:bg-rose-50 font-bold text-sm rounded-xl shadow-md hover:shadow-lg transition flex items-center gap-2 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                Nova Esposa
              </button>
              <button
                onClick={() => void carregarDados()}
                disabled={loading}
                className="px-4 py-2.5 bg-rose-800/60 hover:bg-rose-800/80 text-white font-semibold text-sm rounded-xl border border-white/20 transition flex items-center gap-2 cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                title="Atualizar lista"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                Atualizar
              </button>
            </div>
          </div>
        </div>

        {/* Navegação por Abas: Associadas vs Pedidos de Carteirinhas */}
        <div className="flex items-center gap-2 border-b border-gray-200 pb-3">
          <button
            type="button"
            onClick={() => setAbaAtiva('associadas')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition cursor-pointer ${
              abaAtiva === 'associadas'
                ? 'bg-rose-700 text-white shadow-sm'
                : 'bg-white text-gray-700 hover:bg-gray-100 border border-gray-200'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Cadastros das Associadas ({associadas.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setAbaAtiva('pedidos')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition cursor-pointer ${
              abaAtiva === 'pedidos'
                ? 'bg-rose-700 text-white shadow-sm'
                : 'bg-white text-gray-700 hover:bg-gray-100 border border-gray-200'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Solicitações de Carteirinhas (Fila PIX & Entrega)</span>
          </button>
        </div>

        {abaAtiva === 'pedidos' ? (
          <PainelPedidosAemadepa
            ref={painelPedidosRef}
            onPagamentoConciliado={() => {
              void carregarDados();
            }}
            onImprimirCarteirinha={(assoc, ped) => {
              setPedidoCartaoAtivo(ped || null);
              setAssociadaCartao({
                id: assoc.id,
                associadaId: assoc.id,
                ministroId: assoc.id,
                uniqueId: assoc.uniqueId,
                ministroNome: assoc.ministroNome,
                ministroMatricula: assoc.ministroMatricula,
                ministroCpf: assoc.ministroCpf,
                cargoMinisterial: assoc.cargoMinisterial,
                campo: assoc.campo,
                supervisao: assoc.supervisao,
                nomeEsposa: assoc.nomeEsposa,
                cpfEsposa: assoc.cpfEsposa,
                rgEsposa: assoc.rgEsposa,
                orgaoEmissorEsposa: assoc.orgaoEmissorEsposa,
                dataNascimentoEsposa: assoc.dataNascimentoEsposa,
                nacionalidadeEsposa: assoc.nacionalidadeEsposa,
                naturalidadeEsposa: assoc.naturalidadeEsposa,
                nomePaiEsposa: assoc.nomePaiEsposa,
                nomeMaeEsposa: assoc.nomeMaeEsposa,
                tituloEleitoralEsposa: assoc.tituloEleitoralEsposa,
                foneEsposa: assoc.foneEsposa,
                emailEsposa: assoc.emailEsposa,
                tipoSanguineoEsposa: assoc.tipoSanguineoEsposa,
                fotoEsposaUrl: assoc.fotoEsposaUrl,
                numeroAemadepa: assoc.numeroAemadepa,
                temEsposaCadastrada: true,
                statusMinistro: 'active',
              });
            }}
          />
        ) : (
          <>
            {/* Cards de Métricas */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl p-5 shadow-sm border border-gray-200 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Total Ministros</p>
              <p className="text-2xl font-bold text-gray-800 mt-1">{totalMinistros}</p>
            </div>
            <div className="w-12 h-12 bg-gray-100 rounded-xl flex items-center justify-center text-gray-600">
              <Users className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-rose-100 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-rose-600 uppercase tracking-wider">Esposas Cadastradas</p>
              <p className="text-2xl font-bold text-rose-700 mt-1">{totalComEsposa}</p>
            </div>
            <div className="w-12 h-12 bg-rose-50 rounded-xl flex items-center justify-center text-rose-600">
              <HeartHandshake className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-amber-100 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-amber-600 uppercase tracking-wider">Sem Esposa Vinculada</p>
              <p className="text-2xl font-bold text-amber-700 mt-1">{totalSemEsposa}</p>
            </div>
            <div className="w-12 h-12 bg-amber-50 rounded-xl flex items-center justify-center text-amber-600">
              <AlertCircle className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-purple-100 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-purple-600 uppercase tracking-wider">Com No AEMADEPA</p>
              <p className="text-2xl font-bold text-purple-700 mt-1">{totalComMatricula}</p>
            </div>
            <div className="w-12 h-12 bg-purple-50 rounded-xl flex items-center justify-center text-purple-600">
              <CreditCard className="w-6 h-6" />
            </div>
          </div>
        </div>

        {/* Modal do Link Público de Cadastro */}
        {modalLinkPublicoAberto && (
          <div className="fixed inset-0 bg-black/75 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden border border-rose-100 my-6 animate-in fade-in zoom-in-95 duration-200 text-gray-800 flex flex-col">
              {/* Header */}
              <div className="bg-gradient-to-r from-rose-700 via-pink-700 to-purple-800 text-white px-6 py-4 flex items-center justify-between shadow-md">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-white/20 backdrop-blur-md rounded-xl flex items-center justify-center shadow-inner">
                    <LinkIcon className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h3 className="text-lg font-extrabold tracking-tight">Link Público de Cadastro</h3>
                    <p className="text-xs text-rose-100 mt-0.5">AEMADEPA — COMIEADEPA</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalLinkPublicoAberto(false)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer"
                  title="Fechar"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Body */}
              <div className="p-6 space-y-5 bg-slate-50/50">
                <p className="text-sm text-gray-600 leading-relaxed">
                  Compartilhe este link com as esposas dos ministros para que elas mesmas possam preencher o cadastro oficial da AEMADEPA pelo celular ou computador.
                </p>

                {/* Alerta de erro de cópia se o navegador bloqueou */}
                {erroCopia && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5 text-xs text-amber-800 animate-in fade-in">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{erroCopia}</span>
                  </div>
                )}

                {/* Card do Link com Botão Copiar Resiliente e Input Selecionável */}
                <div className="bg-white border border-rose-200 rounded-2xl p-4 shadow-xs space-y-2.5">
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide">
                    Endereço da Página Pública
                  </label>
                  <div className="flex items-center gap-2 bg-slate-50 border border-gray-200 rounded-xl p-1.5 focus-within:ring-2 focus-within:ring-rose-500 focus-within:border-transparent">
                    <input
                      type="text"
                      readOnly
                      value={typeof window !== 'undefined' ? `${window.location.origin}/aemadepa/cadastro` : 'https://www.siscomieadepa.org/aemadepa/cadastro'}
                      onClick={(e) => (e.target as HTMLInputElement).select()}
                      className="w-full bg-transparent px-2 text-xs font-mono text-gray-700 select-all border-none focus:outline-none"
                      aria-label="Link de cadastro AEMADEPA"
                    />
                    <button
                      type="button"
                      onClick={() => void copiarLinkCadastro(false)}
                      disabled={copiandoLink}
                      className={`px-3.5 py-2 rounded-lg text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 ${
                        linkCopiado
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                      }`}
                    >
                      {linkCopiado ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiandoLink ? 'Copiando...' : 'Copiar'}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* QR Code para projeção / leitura rápida */}
                <div className="bg-white border border-gray-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center gap-4 text-center sm:text-left">
                  <div className="p-2 bg-white rounded-xl border border-gray-200 shrink-0 shadow-xs">
                    <QRCodeSVG
                      value={typeof window !== 'undefined' ? `${window.location.origin}/aemadepa/cadastro` : 'https://www.siscomieadepa.org/aemadepa/cadastro'}
                      size={100}
                      level="H"
                    />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-gray-800 uppercase">QR Code para Divulgação</p>
                    <p className="text-xs text-gray-500">
                      As irmãs podem apontar a câmera do celular diretamente para este QR Code para abrir o formulário.
                    </p>
                  </div>
                </div>

                {/* Ações de Compartilhamento */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <a
                    href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                      `A paz do Senhor, irmã! Segue o link para preenchimento do cadastro oficial da AEMADEPA / COMIEADEPA: ${
                        typeof window !== 'undefined' ? `${window.location.origin}/aemadepa/cadastro` : 'https://www.siscomieadepa.org/aemadepa/cadastro'
                      }`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>Enviar no WhatsApp</span>
                  </a>

                  <a
                    href="/aemadepa/cadastro"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2.5 px-4 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Abrir Página</span>
                  </a>
                </div>
              </div>

              {/* Footer */}
              <div className="bg-white px-6 py-4 flex justify-end border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setModalLinkPublicoAberto(false)}
                  className="px-5 py-2 rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-100 font-semibold text-xs transition cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Barra de Filtros e Pesquisa */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-4">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            {/* Campo de Pesquisa */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => {
                  setSearchTerm(e.target.value);
                  setPaginaAtual(1);
                }}
                placeholder="Buscar por nome da esposa, ministro, matrícula ou campo..."
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
              />
            </div>

            {/* Filtros em Linha */}
            <div className="flex flex-wrap gap-2 items-center">
              {/* Filtro Status da Esposa */}
              <select
                value={filtroStatusEsposa}
                onChange={e => {
                  setFiltroStatusEsposa(e.target.value as any);
                  setPaginaAtual(1);
                }}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <option value="todos">Todas as Situações</option>
                <option value="com_esposa">Com Esposa Cadastrada</option>
                <option value="sem_esposa">Sem Esposa Vinculada</option>
              </select>

              {/* Filtro Supervisão */}
              {supervisoesDisponiveis.length > 0 && (
                <select
                  value={filtroSupervisao}
                  onChange={e => {
                    setFiltroSupervisao(e.target.value);
                    setPaginaAtual(1);
                  }}
                  className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-rose-500 max-w-[160px]"
                >
                  <option value="TODOS">Supervisão: Todas</option>
                  {supervisoesDisponiveis.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              )}

              {/* Filtro Campo */}
              {camposDisponiveis.length > 0 && (
                <select
                  value={filtroCampo}
                  onChange={e => {
                    setFiltroCampo(e.target.value);
                    setPaginaAtual(1);
                  }}
                  className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-rose-500 max-w-[160px]"
                >
                  <option value="TODOS">Campo: Todos</option>
                  {camposDisponiveis.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              )}

              {/* Botão Limpar Filtros */}
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setSearchTerm('');
                  setFiltroStatusEsposa('todos');
                  setFiltroSupervisao('TODOS');
                  setFiltroCampo('TODOS');
                  setOrdemAlfabeticaAssociadas(false);
                  setPaginaAtual(1);
                }}
                disabled={!searchTerm && filtroStatusEsposa === 'todos' && filtroSupervisao === 'TODOS' && filtroCampo === 'TODOS'}
                className="px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold text-xs rounded-lg transition flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                title="Restaurar todos os filtros"
              >
                <RotateCcw className="w-3.5 h-3.5 text-gray-500" />
                <span>Limpar</span>
              </button>

              {/* Botão Gerar PDF Institucional AEMADEPA */}
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  if (gerandoPdf || associadasFiltradas.length === 0) return;
                  setGerandoPdf(true);
                  try {
                    const dadosFormatados = associadasFiltradas.map(a => ({
                      nome: a.nomeEsposa || '—',
                      numeroAemadepa: a.numeroAemadepa || null,
                      ministroNome: a.ministroNome || '—',
                      ministroMatricula: a.ministroMatricula || null,
                      campo: a.campo || null,
                      supervisao: a.supervisao || null,
                      situacaoCadastral: a.temEsposaCadastrada ? 'Cadastrada' : 'Pendente',
                    }));

                    gerarRelatorioAssociadasPDF(dadosFormatados, {
                      busca: searchTerm,
                      situacao: filtroStatusEsposa,
                      supervisao: filtroSupervisao,
                      campo: filtroCampo,
                    });
                  } catch (err) {
                    console.error('Erro ao gerar PDF de associadas:', err);
                  } finally {
                    setGerandoPdf(false);
                  }
                }}
                disabled={gerandoPdf || associadasFiltradas.length === 0}
                className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-lg transition shadow-xs flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                title="Gerar e baixar relatório oficial em PDF com todos os registros filtrados"
              >
                <FileText className={`w-3.5 h-3.5 ${gerandoPdf ? 'animate-bounce' : ''}`} />
                <span>{gerandoPdf ? 'Gerando...' : 'Gerar PDF'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Tabela de Esposas */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <HeartHandshake className="w-5 h-5 text-rose-600" />
              <h3 className="font-bold text-gray-800 text-base">
                Relação de Esposas AEMADEPA
              </h3>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 bg-rose-50 text-rose-700 rounded-full">
              {associadasFiltradas.length} registro(s)
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-xs uppercase font-semibold text-gray-600">
                  <th className="px-4 py-3 text-center w-14">Foto</th>
                  <th className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <span>ASSOCIADA (ESPOSA)</span>
                      <input
                        type="checkbox"
                        title="Ordenar de A a Z"
                        checked={ordemAlfabeticaAssociadas}
                        onChange={e => { setOrdemAlfabeticaAssociadas(e.target.checked); setPaginaAtual(1); }}
                        className="cursor-pointer accent-rose-600 w-3.5 h-3.5"
                      />
                    </div>
                  </th>
                  <th className="px-4 py-3">No AEMADEPA</th>
                  <th className="px-4 py-3">Ministro Vinculado</th>
                  <th className="px-4 py-3">Campo / Região</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3 text-center w-36">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="text-center py-12 text-gray-400">
                      <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-rose-600" />
                      Carregando esposas da AEMADEPA...
                    </td>
                  </tr>
                ) : associadasPaginadas.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center py-12 text-gray-400">
                      Nenhuma esposa encontrada com os filtros aplicados.
                    </td>
                  </tr>
                ) : (
                  associadasPaginadas.map(item => (
                    <tr key={item.id} className="hover:bg-rose-50/30 transition">
                      {/* Foto da Esposa */}
                      <td className="px-4 py-3 text-center">
                        <div className="w-10 h-10 rounded-full overflow-hidden bg-rose-100 flex items-center justify-center mx-auto border border-rose-200">
                          {item.fotoEsposaUrl ? (
                            <img
                              src={item.fotoEsposaUrl}
                              alt={item.nomeEsposa}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-rose-400 text-sm font-bold">
                              {item.temEsposaCadastrada ? item.nomeEsposa.charAt(0).toUpperCase() : '—'}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Nome da Esposa */}
                      <td className="px-4 py-3">
                        {item.temEsposaCadastrada ? (
                          <div>
                            <p className="font-bold text-gray-900">{item.nomeEsposa}</p>
                            <div className="flex items-center gap-3 text-xs text-gray-500 mt-0.5">
                              {item.cpfEsposa && <span>CPF: {item.cpfEsposa}</span>}
                              {item.foneEsposa && (
                                <span className="flex items-center gap-1">
                                  <Phone className="w-3 h-3" /> {item.foneEsposa}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => abrirModalEdicao(item)}
                            className="text-xs font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 px-2 py-1 rounded-md border border-amber-200 inline-flex items-center gap-1 transition cursor-pointer"
                            title="Clique para cadastrar a esposa deste ministro"
                          >
                            <AlertCircle className="w-3 h-3" /> Cadastrar Esposa
                          </button>
                        )}
                      </td>

                      {/* No AEMADEPA */}
                      <td className="px-4 py-3 font-mono text-xs">
                        {item.numeroAemadepa ? (
                          <span className="font-bold text-purple-700 bg-purple-50 px-2 py-1 rounded border border-purple-200">
                            {item.numeroAemadepa}
                          </span>
                        ) : (
                          <span className="text-gray-400 italic">Pendente</span>
                        )}
                      </td>

                      {/* Ministro Vinculado */}
                      <td className="px-4 py-3">
                        <p className="font-semibold text-gray-800">{item.ministroNome}</p>
                        <p className="text-xs text-gray-500">
                          Matrícula: <strong>{item.ministroMatricula || '—'}</strong>
                          {item.cargoMinisterial && ` • ${item.cargoMinisterial}`}
                        </p>
                      </td>

                      {/* Campo / Supervisão */}
                      <td className="px-4 py-3 text-xs text-gray-600">
                        <div className="flex items-center gap-1 font-medium text-gray-800">
                          <MapPin className="w-3 h-3 text-rose-500" />
                          {item.campo || '—'}
                        </div>
                        {item.supervisao && (
                          <p className="text-[11px] text-gray-400 pl-4">{item.supervisao}</p>
                        )}
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3 text-center">
                        {item.temEsposaCadastrada ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-green-100 text-green-800">
                            <CheckCircle2 className="w-3 h-3" /> Cadastrada
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                            <Clock className="w-3 h-3" /> Pendente
                          </span>
                        )}
                      </td>

                      {/* Ações */}
                      <td className="px-4 py-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {/* Edição / Cadastro */}
                          <button
                            onClick={() => abrirModalEdicao(item)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                            title={item.temEsposaCadastrada ? "Editar dados da esposa" : "Cadastrar esposa"}
                          >
                            <Edit className="w-4 h-4" />
                          </button>

                          {/* Impressão de Ficha */}
                          <button
                            onClick={() => setAssociadaFicha(item)}
                            disabled={!item.temEsposaCadastrada}
                            className={`p-1.5 rounded-lg transition ${
                              item.temEsposaCadastrada
                                ? 'text-gray-600 hover:bg-gray-100 cursor-pointer'
                                : 'text-gray-300 cursor-not-allowed'
                            }`}
                            title={item.temEsposaCadastrada ? "Imprimir Ficha Cadastral AEMADEPA" : "Cadastre a esposa antes de emitir a ficha"}
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          {/* Botão Financeiro (Antes de Credencial) */}
                          <button
                            type="button"
                            onClick={() => setAssociadaFinanceiroModal(item)}
                            disabled={!item.temEsposaCadastrada}
                            className={`p-1.5 rounded-lg transition ${
                              item.temEsposaCadastrada
                                ? item.financeiro?.pago
                                  ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 cursor-pointer'
                                  : 'text-amber-700 bg-amber-50 hover:bg-amber-100 cursor-pointer'
                                : 'text-gray-300 opacity-40 cursor-not-allowed'
                            }`}
                            title={
                              !item.temEsposaCadastrada
                                ? "Cadastre a esposa antes de acessar o financeiro"
                                : item.financeiro?.pago
                                ? `Financeiro Regularizado (${item.financeiro.via}ª Via - ${item.financeiro.formaPagamento || 'Pago'})`
                                : "Financeiro Pendente (Clique para regularizar via PIX, À Vista ou Cortesia)"
                            }
                            aria-label="Financeiro da Associada"
                          >
                            <DollarSign className="w-4 h-4" />
                          </button>

                          {/* Emissão de Carteirinha (Condicionada a Foto e Quitação da Via) */}
                          <button
                            onClick={() => setAssociadaCartao(item)}
                            disabled={!item.temEsposaCadastrada || !item.financeiro?.podeImprimir}
                            className={`p-1.5 rounded-lg transition ${
                              item.temEsposaCadastrada && item.financeiro?.podeImprimir
                                ? 'text-purple-600 hover:bg-purple-50 cursor-pointer'
                                : 'text-gray-300 opacity-40 cursor-not-allowed'
                            }`}
                            title={
                              !item.temEsposaCadastrada
                                ? "Cadastre a esposa antes de emitir a carteirinha"
                                : !item.fotoEsposaUrl
                                ? "Credencial bloqueada (foto não cadastrada)"
                                : !item.financeiro?.pago
                                ? "Credencial bloqueada (regularização financeira pendente)"
                                : "Emitir Carteirinha AEMADEPA"
                            }
                            aria-label="Emitir Carteirinha AEMADEPA"
                          >
                            <CreditCard className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Paginação da Tabela */}
          <div className="px-5 py-3.5 border-t border-gray-200 bg-gray-50 flex items-center justify-between text-xs text-gray-600">
            <div>
              Mostrando {associadasFiltradas.length === 0 ? 0 : (paginaSegura - 1) * ITENS_POR_PAGINA + 1} até{' '}
              {Math.min(paginaSegura * ITENS_POR_PAGINA, associadasFiltradas.length)} de{' '}
              {associadasFiltradas.length} registro(s)
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setPaginaAtual(p => Math.max(1, p - 1));
                }}
                disabled={paginaSegura <= 1}
                className="px-3 py-1.5 rounded-md border border-gray-300 bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
              >
                Anterior
              </button>
              <span className="px-3 py-1 font-semibold text-gray-700">
                {paginaSegura} / {totalPaginas}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setPaginaAtual(p => Math.min(totalPaginas, p + 1));
                }}
                disabled={paginaSegura >= totalPaginas}
                className="px-3 py-1.5 rounded-md border border-gray-300 bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
              >
                Próxima
              </button>
            </div>
          </div>
        </div>
          </>
        )}

        {/* =========================================================================
            MODAIS EM ESCOPO COMPARTILHADO (Acessíveis tanto em 'associadas' quanto em 'pedidos')
           ========================================================================= */}

        {/* Modal de Cadastro / Edição da Associada AEMADEPA */}
        <ModalAemadepa
          isOpen={modalAemadepaAberto}
          onClose={() => setModalAemadepaAberto(false)}
          onSaved={() => void carregarDados()}
          ministro={ministroSelecionadoModal}
          dadosIniciais={dadosIniciaisModal}
          todosMinistros={ministrosDisponiveis.length > 0 ? ministrosDisponiveis : todosMinistrosInfo}
        />

        {/* Modal de Emissão da Carteirinha AEMADEPA */}
        {associadaCartao && (
          <CartaoAemadepa
            associada={{
              id: associadaCartao.ministroId,
              associadaId: associadaCartao.associadaId || associadaCartao.id,
              uniqueId: associadaCartao.uniqueId,
              nomeEsposa: associadaCartao.nomeEsposa,
              cpfEsposa: associadaCartao.cpfEsposa,
              rgEsposa: associadaCartao.rgEsposa,
              orgaoEmissorEsposa: associadaCartao.orgaoEmissorEsposa,
              dataNascimentoEsposa: associadaCartao.dataNascimentoEsposa,
              nacionalidadeEsposa: associadaCartao.nacionalidadeEsposa,
              naturalidadeEsposa: associadaCartao.naturalidadeEsposa,
              nomePaiEsposa: associadaCartao.nomePaiEsposa,
              nomeMaeEsposa: associadaCartao.nomeMaeEsposa,
              tituloEleitoralEsposa: associadaCartao.tituloEleitoralEsposa,
              foneEsposa: associadaCartao.foneEsposa,
              emailEsposa: associadaCartao.emailEsposa,
              tipoSanguineoEsposa: associadaCartao.tipoSanguineoEsposa,
              fotoEsposaUrl: associadaCartao.fotoEsposaUrl,
              numeroAemadepa: associadaCartao.numeroAemadepa,
              ministroNome: associadaCartao.ministroNome,
              ministroMatricula: associadaCartao.ministroMatricula,
              cargoMinisterial: associadaCartao.cargoMinisterial,
              campo: associadaCartao.campo,
              supervisao: associadaCartao.supervisao,
            }}
            pedidoId={pedidoCartaoAtivo?.id || (associadaCartao as any).solicitacaoAtiva?.id}
            statusPedido={pedidoCartaoAtivo?.status || (associadaCartao as any).solicitacaoAtiva?.status || associadaCartao.financeiro?.status}
            onClose={() => {
              setAssociadaCartao(null);
              setPedidoCartaoAtivo(null);
            }}
            onStatusAtualizado={() => {
              void carregarDados();
              void painelPedidosRef.current?.recarregar();
            }}
            onFotoAtualizada={(novaFotoUrl: string) => {
              setAssociadaCartao((prev) => (prev ? { ...prev, fotoEsposaUrl: novaFotoUrl } : null));
              void carregarDados();
              void painelPedidosRef.current?.recarregar();
            }}
          />
        )}

        {/* Modal de Emissão da Ficha Cadastral AEMADEPA */}
        {associadaFicha && (
          <FichaAemadepa
            associada={{
              id: associadaFicha.ministroId,
              uniqueId: associadaFicha.uniqueId,
              nomeEsposa: associadaFicha.nomeEsposa,
              cpfEsposa: associadaFicha.cpfEsposa,
              rgEsposa: associadaFicha.rgEsposa,
              orgaoEmissorEsposa: associadaFicha.orgaoEmissorEsposa,
              dataNascimentoEsposa: associadaFicha.dataNascimentoEsposa,
              nacionalidadeEsposa: associadaFicha.nacionalidadeEsposa,
              naturalidadeEsposa: associadaFicha.naturalidadeEsposa,
              nomePaiEsposa: associadaFicha.nomePaiEsposa,
              nomeMaeEsposa: associadaFicha.nomeMaeEsposa,
              tituloEleitoralEsposa: associadaFicha.tituloEleitoralEsposa,
              foneEsposa: associadaFicha.foneEsposa,
              emailEsposa: associadaFicha.emailEsposa,
              tipoSanguineoEsposa: associadaFicha.tipoSanguineoEsposa,
              fotoEsposaUrl: associadaFicha.fotoEsposaUrl,
              numeroAemadepa: associadaFicha.numeroAemadepa,
              ministroNome: associadaFicha.ministroNome,
              ministroMatricula: associadaFicha.ministroMatricula,
              cargoMinisterial: associadaFicha.cargoMinisterial,
              campo: associadaFicha.campo,
              supervisao: associadaFicha.supervisao,
            }}
            onClose={() => setAssociadaFicha(null)}
          />
        )}

        {/* Modal Financeiro & Credencial AEMADEPA */}
        {associadaFinanceiroModal && (
          <ModalFinanceiroAemadepa
            associadaId={associadaFinanceiroModal.associadaId || associadaFinanceiroModal.id}
            associadaNome={associadaFinanceiroModal.nomeEsposa}
            associadaCpf={associadaFinanceiroModal.cpfEsposa}
            ministroNome={associadaFinanceiroModal.ministroNome}
            temFoto={Boolean(associadaFinanceiroModal.fotoEsposaUrl)}
            onClose={() => setAssociadaFinanceiroModal(null)}
            onAtualizarStatus={() => {
              void carregarDados();
              void painelPedidosRef.current?.recarregar();
            }}
            onAbrirCredencial={() => {
              const assoc = associadaFinanceiroModal;
              setAssociadaFinanceiroModal(null);
              setAssociadaCartao(assoc);
            }}
          />
        )}
      </div>
    </PageLayout>
  );
}
