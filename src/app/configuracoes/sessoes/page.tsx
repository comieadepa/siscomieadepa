'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect, useMemo, useRef } from 'react';
import PageLayout from '@/components/PageLayout';
import { authenticatedFetch } from '@/lib/api-client';
import { useUserRole } from '@/hooks/useUserRole';
import AccessRestricted from '@/components/AccessRestricted';
import { createClient } from '@/lib/supabase-client';
import {
  REALTIME_PRESENCE_CHANNEL,
  ActiveSessionData,
} from '@/lib/system-session-constants';
import { getOrCreateDeviceSessionId } from '@/components/SystemSessionListener';
import {
  RefreshCw,
  LogOut,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Radio,
  Server,
  Activity,
  History,
  Users,
  Search,
  Filter,
  Laptop,
  Smartphone,
  ShieldCheck,
  RotateCcw,
  UserX,
  Circle,
  Layers,
} from 'lucide-react';

interface SessionControlState {
  version: number;
  forceReloadAt: string | null;
  reloadReason: string | null;
  terminateSessionsAt: string | null;
  preserveUserId: string | null;
  updatedBy: string;
  updatedAt: string;
}

export default function SessoesConfigPage() {
  const { role, loading: roleLoading } = useUserRole();

  const [controlState, setControlState] = useState<SessionControlState | null>(null);
  const [sessions, setSessions] = useState<ActiveSessionData[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [mySessionId, setMySessionId] = useState<string>('');

  const [loadingState, setLoadingState] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Filtros e busca
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('todos');
  const [statusFilter, setStatusFilter] = useState('todos');

  // Modais de confirmação global
  const [reloadModalOpen, setReloadModalOpen] = useState(false);
  const [reloadReason, setReloadReason] = useState('');
  const [reloadConfirmText, setReloadConfirmText] = useState('');

  const [terminateModalOpen, setTerminateModalOpen] = useState(false);
  const [terminateConfirmText, setTerminateConfirmText] = useState('');

  // Modais de confirmação individual
  const [singleActionTarget, setSingleActionTarget] = useState<{
    action: 'reload_session' | 'terminate_session' | 'reload_user_sessions' | 'terminate_user_sessions';
    session?: ActiveSessionData;
  } | null>(null);

  const presenceChannelRef = useRef<any>(null);

  // Inicializa Session ID local
  useEffect(() => {
    if (typeof window !== 'undefined') {
      setMySessionId(getOrCreateDeviceSessionId());
    }
  }, []);

  // Buscar status e sessões ativas
  const fetchStatus = async () => {
    try {
      setLoadingState(true);
      setError(null);

      const response = await authenticatedFetch('/api/configuracoes/sessoes');

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new Error('Acesso restrito. Somente administradores têm permissão.');
        }
        throw new Error('Falha ao carregar estado da Central de Controle de Sessões.');
      }

      const data = await response.json();
      if (data.success) {
        if (data.state) setControlState(data.state);
        if (data.sessions) setSessions(data.sessions);
        if (data.currentUser?.id) setCurrentUserId(data.currentUser.id);
      }
    } catch (err: any) {
      setError(err.message || 'Erro ao consultar status.');
    } finally {
      setLoadingState(false);
    }
  };

  useEffect(() => {
    if (!roleLoading && (role === 'super' || role === 'administrador')) {
      fetchStatus();
    }
  }, [role, roleLoading]);

  // Integração com Supabase Realtime Presence
  useEffect(() => {
    if (roleLoading || (role !== 'super' && role !== 'administrador')) return;

    const supabase = createClient();
    // Reutiliza o canal de Presence já instanciado ou conecta novo
    let presenceChannel = supabase.getChannels().find(
      (c: any) => c.topic === `realtime:${REALTIME_PRESENCE_CHANNEL}`
    ) as any;

    if (!presenceChannel) {
      presenceChannel = supabase.channel(REALTIME_PRESENCE_CHANNEL);
    }
    presenceChannelRef.current = presenceChannel;

    const handleSync = () => {
      const state = presenceChannel.presenceState();
      const onlineSessionsMap = new Map<string, ActiveSessionData>();

      Object.values(state).forEach((presences: any) => {
        presences.forEach((p: any) => {
          if (p.sessionId) {
            onlineSessionsMap.set(p.sessionId, {
              sessionId: p.sessionId,
              userId: p.userId,
              userEmail: p.userEmail,
              userName: p.userName,
              role: p.role,
              device: p.device,
              browser: p.browser,
              currentModule: p.currentModule,
              loginAt: p.loginAt,
              lastActivityAt: p.lastActivityAt || new Date().toISOString(),
              isOnline: true,
            });
          }
        });
      });

      // Mescla Presence com as sessões persistentes
      setSessions((prev) => {
        const merged = new Map<string, ActiveSessionData>();
        prev.forEach((s) => merged.set(s.sessionId, { ...s, isOnline: false }));
        onlineSessionsMap.forEach((s, id) => merged.set(id, s));
        return Array.from(merged.values());
      });
    };

    presenceChannel.on('presence', { event: 'sync' }, handleSync);

    // Se já estiver inscrito, lê imediatamente o estado atual
    if (presenceChannel.state === 'joined') {
      handleSync();
    } else if (presenceChannel.state !== 'joining') {
      presenceChannel.subscribe();
    }

    return () => {
      // Remove apenas o listener deste componente, preservando o canal ativo no singleton
      presenceChannel.off('presence', { event: 'sync' }, handleSync);
    };
  }, [role, roleLoading]);

  // Executar Forçar Atualização Geral
  const handleForceReload = async () => {
    if (reloadConfirmText.trim().toUpperCase() !== 'CONFIRMAR') {
      setFeedback({
        type: 'error',
        message: 'Digite "CONFIRMAR" para autorizar a atualização geral.',
      });
      return;
    }

    try {
      setActionLoading(true);
      setFeedback(null);

      const response = await authenticatedFetch('/api/configuracoes/sessoes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'force_reload',
          confirmation: 'CONFIRMAR',
          reason: reloadReason.trim() || 'Atualização de versão do sistema',
        }),
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Erro ao disparar comando de atualização.');
      }

      setControlState(data.state);
      setFeedback({
        type: 'success',
        message: `Comando enviado! Versão global incrementada para v${data.state.version}. Todas as abas conectadas exibirão a contagem de 10s e recarregarão de forma segura.`,
      });
      setReloadModalOpen(false);
      setReloadConfirmText('');
      setReloadReason('');
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erro inesperado.' });
    } finally {
      setActionLoading(false);
    }
  };

  // Executar Encerrar Todas as Sessões
  const handleTerminateSessions = async () => {
    if (terminateConfirmText.trim().toUpperCase() !== 'CONFIRMAR') {
      setFeedback({
        type: 'error',
        message: 'Digite "CONFIRMAR" para autorizar a desconexão global.',
      });
      return;
    }

    try {
      setActionLoading(true);
      setFeedback(null);

      const response = await authenticatedFetch('/api/configuracoes/sessoes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'terminate_sessions',
          confirmation: 'CONFIRMAR',
        }),
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Erro ao disparar comando de encerramento.');
      }

      setControlState(data.state);
      setFeedback({
        type: 'success',
        message: `Comando executado! Todas as sessões foram invalidadas no sistema. Apenas a sua sessão atual foi mantida preservada.`,
      });
      setTerminateModalOpen(false);
      setTerminateConfirmText('');
      fetchStatus();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erro inesperado.' });
    } finally {
      setActionLoading(false);
    }
  };

  // Executar Ações Individuais
  const handleExecuteSingleAction = async () => {
    if (!singleActionTarget || !singleActionTarget.session) return;
    const { action, session } = singleActionTarget;

    try {
      setActionLoading(true);
      setFeedback(null);

      const payload: Record<string, string> = {
        action,
        targetSessionId: session.sessionId,
        targetUserId: session.userId,
        targetUserName: session.userName,
      };

      const response = await authenticatedFetch('/api/configuracoes/sessoes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Erro ao executar ação.');
      }

      setFeedback({
        type: 'success',
        message: data.message || 'Ação executada com sucesso!',
      });

      setSingleActionTarget(null);
      fetchStatus();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erro inesperado.' });
    } finally {
      setActionLoading(false);
    }
  };

  // Métricas de sessões
  const sessionMetrics = useMemo(() => {
    const online = sessions.filter((s) => s.isOnline).length;
    const uniqueUsers = new Set(sessions.map((s) => s.userId)).size;
    const inactive = sessions.filter((s) => !s.isOnline).length;
    return { online, uniqueUsers, inactive, total: sessions.length };
  }, [sessions]);

  // Sessões filtradas
  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      const matchSearch =
        s.userName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.userEmail.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.device.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.currentModule.toLowerCase().includes(searchTerm.toLowerCase());

      const matchRole = roleFilter === 'todos' || s.role.toLowerCase() === roleFilter.toLowerCase();
      const matchStatus =
        statusFilter === 'todos' ||
        (statusFilter === 'online' && s.isOnline) ||
        (statusFilter === 'inativo' && !s.isOnline);

      return matchSearch && matchRole && matchStatus;
    });
  }, [sessions, searchTerm, roleFilter, statusFilter]);

  if (roleLoading) {
    return (
      <PageLayout
        title="Controle de Sessões"
        description="Gerenciamento global de versão, sincronização em tempo real e segurança de sessões"
        activeMenu="configuracoes"
      >
        <div className="flex items-center justify-center p-12">
          <div className="flex items-center gap-3 text-gray-500">
            <RefreshCw className="w-5 h-5 animate-spin" />
            <span>Verificando permissões...</span>
          </div>
        </div>
      </PageLayout>
    );
  }

  if (role !== 'super' && role !== 'administrador') {
    return (
      <PageLayout
        title="Controle de Sessões"
        description="Gerenciamento global de versão e sessões"
        activeMenu="configuracoes"
      >
        <AccessRestricted message="Acesso restrito: funcionalidade exclusiva para administradores." />
      </PageLayout>
    );
  }

  return (
    <PageLayout
      title="Central de Controle de Sessões"
      description="Gerenciamento global de versão, sincronização em tempo real e segurança de sessões"
      activeMenu="configuracoes"
    >
      <div className="w-full max-w-7xl mx-auto space-y-7">
        {/* Header de Ações */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-gray-200/80 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="p-3 rounded-xl bg-gradient-to-br from-indigo-50 to-blue-50 border border-indigo-100 text-indigo-700 shadow-sm">
              <Activity className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Sincronização e Sessões Globais
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Envio de comandos em tempo real e corte de credenciais para os terminais de atendimento, plenária, balcão e secretaria.
              </p>
            </div>
          </div>

          <button
            onClick={fetchStatus}
            disabled={loadingState || actionLoading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-50 hover:bg-gray-100 text-gray-700 text-xs font-semibold rounded-xl border border-gray-200 shadow-sm transition active:scale-95"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingState ? 'animate-spin text-indigo-600' : ''}`} />
            Atualizar Status
          </button>
        </div>

        {/* Feedback Alertas */}
        {feedback && (
          <div
            className={`p-4 rounded-xl border flex items-start gap-3 animate-in fade-in ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 shrink-0 text-red-600 mt-0.5" />
            )}
            <div className="text-sm font-medium">{feedback.message}</div>
          </div>
        )}

        {error && (
          <div className="p-4 rounded-xl border bg-red-50 border-red-200 text-red-800 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 text-red-600 mt-0.5" />
            <div className="text-sm font-medium">{error}</div>
          </div>
        )}

        {/* Cards de Métricas do Sistema */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="bg-white border border-gray-200/80 rounded-2xl p-5 shadow-sm hover:border-indigo-200 transition">
            <div className="flex items-center justify-between text-gray-500 text-xs font-semibold uppercase tracking-wider">
              <span>Versão Global Ativa</span>
              <div className="w-8 h-8 rounded-lg bg-indigo-50 flex items-center justify-center text-indigo-600">
                <Server className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2.5">
              <span className="text-3xl font-black text-gray-900 font-mono tracking-tight">
                v{controlState?.version ?? 1}
              </span>
              <span className="text-xs text-emerald-700 font-bold bg-emerald-50 border border-emerald-200/70 px-2.5 py-0.5 rounded-full">
                Sincronizado
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-2">
              Identificador sequencial checado na reconexão e em abas secundárias.
            </p>
          </div>

          <div className="bg-white border border-gray-200/80 rounded-2xl p-5 shadow-sm hover:border-emerald-200 transition">
            <div className="flex items-center justify-between text-gray-500 text-xs font-semibold uppercase tracking-wider">
              <span>Canal Supabase Realtime</span>
              <div className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-600">
                <Radio className="w-4 h-4 animate-pulse" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-black text-emerald-600 tracking-tight">ATIVO & PRONTO</span>
            </div>
            <p className="text-xs text-gray-500 mt-2">
              Transmissão via WebSocket com canal Broadcast e Presence.
            </p>
          </div>

          <div className="bg-white border border-gray-200/80 rounded-2xl p-5 shadow-sm hover:border-amber-200 transition">
            <div className="flex items-center justify-between text-gray-500 text-xs font-semibold uppercase tracking-wider">
              <span>Último Comando Emitido</span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 flex items-center justify-center text-amber-600">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <span className="text-base font-bold text-gray-900 font-mono">
                {controlState?.updatedAt
                  ? new Date(controlState.updatedAt).toLocaleString('pt-BR')
                  : 'Nenhum recente'}
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-1 truncate">
              Executor: <span className="text-gray-800 font-semibold">{controlState?.updatedBy || 'sistema'}</span>
            </p>
          </div>
        </div>

        {/* Seção das Duas Ações Principais */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          {/* AÇÃO 1: FORÇAR ATUALIZAÇÃO GERAL */}
          <div className="bg-white border-2 border-indigo-100 rounded-2xl p-6 shadow-sm flex flex-col justify-between hover:shadow-md transition">
            <div className="space-y-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 shadow-sm shrink-0">
                  <RefreshCw className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-gray-900">1. Forçar Atualização Geral</h3>
                  <p className="text-xs text-indigo-600 font-medium">
                    Disparo global via Realtime com proteção de dados
                  </p>
                </div>
              </div>

              <div className="text-xs text-gray-600 space-y-2.5 bg-slate-50/80 p-4 rounded-xl border border-slate-100 leading-relaxed">
                <p className="flex items-start gap-2">
                  <span className="text-indigo-600 font-bold">•</span>
                  Envia comando em tempo real para todas as sessões autenticadas.
                </p>
                <p className="flex items-start gap-2">
                  <span className="text-indigo-600 font-bold">•</span>
                  Exibe aviso de atualização com contagem regressiva de 10 segundos.
                </p>
                <p className="flex items-start gap-2">
                  <span className="text-indigo-600 font-bold">•</span>
                  Recarrega completamente a aplicação garantindo a versão mais recente dos pacotes.
                </p>
                <p className="flex items-start gap-2">
                  <span className="text-indigo-600 font-bold">•</span>
                  <strong className="text-amber-800">Proteção Crítica:</strong> Preserva a autenticação e rota atual, e aguarda pagamentos, inscrições e check-ins em andamento antes de recarregar.
                </p>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between">
              <span className="text-xs text-gray-500 font-medium">
                Requer confirmação administrativa
              </span>
              <button
                type="button"
                onClick={() => {
                  setReloadConfirmText('');
                  setReloadReason('');
                  setReloadModalOpen(true);
                }}
                disabled={actionLoading}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-sm shadow-indigo-600/20 transition flex items-center gap-2 active:scale-95"
              >
                <RefreshCw className="w-4 h-4" />
                Disparar Atualização
              </button>
            </div>
          </div>

          {/* AÇÃO 2: ENCERRAR TODAS AS SESSÕES */}
          <div className="bg-white border-2 border-red-100 rounded-2xl p-6 shadow-sm flex flex-col justify-between hover:shadow-md transition">
            <div className="space-y-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shadow-sm shrink-0">
                  <LogOut className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-gray-900">2. Encerrar Todas as Sessões</h3>
                  <p className="text-xs text-red-600 font-medium">
                    Revogação global imediata com preservação do executor
                  </p>
                </div>
              </div>

              <div className="text-xs text-gray-600 space-y-2.5 bg-slate-50/80 p-4 rounded-xl border border-slate-100 leading-relaxed">
                <p className="flex items-start gap-2">
                  <span className="text-red-600 font-bold">•</span>
                  Revoga efetivamente o acesso de todos os usuários logados.
                </p>
                <p className="flex items-start gap-2">
                  <span className="text-red-600 font-bold">•</span>
                  Atinge sessões ativas e dispositivos temporariamente offline ao reconectarem.
                </p>
                <p className="flex items-start gap-2">
                  <span className="text-red-600 font-bold">•</span>
                  Invalida o acesso no backend exigindo nova autenticação com login e senha.
                </p>
                <p className="flex items-start gap-2">
                  <span className="text-red-600 font-bold">•</span>
                  <strong className="text-emerald-800">Proteção do Admin:</strong> A sua própria sessão administrativa continuará protegida e ativa.
                </p>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between">
              <span className="text-xs text-gray-500 font-medium">
                Ação crítica auditada
              </span>
              <button
                type="button"
                onClick={() => {
                  setTerminateConfirmText('');
                  setTerminateModalOpen(true);
                }}
                disabled={actionLoading}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-sm shadow-red-600/20 transition flex items-center gap-2 active:scale-95"
              >
                <LogOut className="w-4 h-4" />
                Encerrar Sessões
              </button>
            </div>
          </div>
        </div>

        {/* NOVA SEÇÃO: SESSÕES ATIVAS COM MONITORAMENTO EM TEMPO REAL */}
        <div className="bg-white border border-gray-200/80 rounded-2xl p-6 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-100 pb-5">
            <div>
              <div className="flex items-center gap-2.5">
                <Users className="w-5 h-5 text-indigo-600" />
                <h3 className="text-base font-bold text-gray-900">Sessões Ativas e Dispositivos Conectados</h3>
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Monitoramento por dispositivo único via Realtime Presence e heartbeat econômico com controle individual.
              </p>
            </div>

            {/* Badges de Indicadores */}
            <div className="flex items-center gap-3 text-xs">
              <div className="bg-emerald-50 border border-emerald-200/70 text-emerald-800 px-3 py-1.5 rounded-xl font-bold flex items-center gap-2">
                <Circle className="w-2.5 h-2.5 fill-emerald-500 text-emerald-500 animate-pulse" />
                <span>{sessionMetrics.online} Online</span>
              </div>
              <div className="bg-indigo-50 border border-indigo-200/70 text-indigo-800 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                <span>{sessionMetrics.uniqueUsers} Usuários Únicos</span>
              </div>
              <div className="bg-gray-100 border border-gray-200 text-gray-600 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                <span>{sessionMetrics.inactive} Inativas</span>
              </div>
            </div>
          </div>

          {/* Barra de Filtros e Busca */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar por usuário, e-mail ou módulo..."
                className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:border-indigo-500 focus:bg-white"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-gray-400 shrink-0" />
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="w-full py-2 px-3 bg-gray-50 border border-gray-200 rounded-xl text-xs text-gray-700 focus:outline-none focus:border-indigo-500 focus:bg-white"
              >
                <option value="todos">Todos os Perfis</option>
                <option value="super">Super Admin</option>
                <option value="administrador">Administrador</option>
                <option value="secretaria">Secretaria</option>
                <option value="financeiro">Financeiro</option>
                <option value="inscricao">Inscrição / Eventos</option>
                <option value="operador">Operador de Balcão</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-gray-400 shrink-0" />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full py-2 px-3 bg-gray-50 border border-gray-200 rounded-xl text-xs text-gray-700 focus:outline-none focus:border-indigo-500 focus:bg-white"
              >
                <option value="todos">Todos os Status</option>
                <option value="online">Apenas Online</option>
                <option value="inativo">Apenas Inativas</option>
              </select>
            </div>
          </div>

          {/* Tabela de Sessões */}
          <div className="overflow-x-auto border border-gray-100 rounded-xl">
            <table className="w-full text-left text-xs text-gray-600">
              <thead className="bg-gray-50/80 text-gray-700 font-bold uppercase text-[11px] tracking-wider border-b border-gray-100">
                <tr>
                  <th className="py-3 px-4">Status & Usuário</th>
                  <th className="py-3 px-4">Perfil</th>
                  <th className="py-3 px-4">Dispositivo & Navegador</th>
                  <th className="py-3 px-4">Módulo Atual</th>
                  <th className="py-3 px-4">Login / Atividade</th>
                  <th className="py-3 px-4 text-right">Ações Individuais</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredSessions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-gray-400">
                      Nenhuma sessão encontrada para os filtros aplicados.
                    </td>
                  </tr>
                ) : (
                  filteredSessions.map((s) => {
                    const isMyOwnSession = s.sessionId === mySessionId || (currentUserId && s.userId === currentUserId && s.sessionId === mySessionId);
                    const isMobile = s.device.toLowerCase().includes('mobile') || s.device.toLowerCase().includes('android') || s.device.toLowerCase().includes('ios');

                    return (
                      <tr
                        key={s.sessionId}
                        className={`hover:bg-gray-50/80 transition ${
                          isMyOwnSession ? 'bg-indigo-50/30' : ''
                        }`}
                      >
                        {/* Usuário e Status */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <div className="relative">
                              <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-gray-700 text-xs">
                                {s.userName.charAt(0).toUpperCase()}
                              </div>
                              <span
                                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                                  s.isOnline ? 'bg-emerald-500' : 'bg-gray-300'
                                }`}
                              />
                            </div>
                            <div>
                              <div className="font-bold text-gray-900 flex items-center gap-1.5">
                                <span>{s.userName}</span>
                                {isMyOwnSession && (
                                  <span className="bg-indigo-100 text-indigo-700 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                                    <ShieldCheck className="w-3 h-3" /> Sua Sessão
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-gray-400 block">{s.userEmail}</span>
                            </div>
                          </div>
                        </td>

                        {/* Perfil */}
                        <td className="py-3.5 px-4 font-semibold capitalize">
                          <span className="bg-gray-100 text-gray-700 px-2 py-0.5 rounded-lg text-[11px]">
                            {s.role}
                          </span>
                        </td>

                        {/* Dispositivo e Navegador */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            {isMobile ? (
                              <Smartphone className="w-4 h-4 text-gray-400 shrink-0" />
                            ) : (
                              <Laptop className="w-4 h-4 text-gray-400 shrink-0" />
                            )}
                            <div>
                              <span className="font-medium text-gray-800 block text-[11px]">{s.device}</span>
                              <span className="text-[10px] text-gray-400">{s.browser}</span>
                            </div>
                          </div>
                        </td>

                        {/* Módulo Atual */}
                        <td className="py-3.5 px-4">
                          <span className="bg-indigo-50/70 border border-indigo-100/80 text-indigo-700 px-2.5 py-1 rounded-lg font-mono text-[11px] font-semibold">
                            /{s.currentModule}
                          </span>
                        </td>

                        {/* Login e Atividade */}
                        <td className="py-3.5 px-4 text-[11px]">
                          <div className="text-gray-700">
                            Login: <span className="font-medium">{new Date(s.loginAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                          <div className="text-gray-400 text-[10px]">
                            Última: {new Date(s.lastActivityAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                          </div>
                        </td>

                        {/* Ações */}
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Atualizar Remoto */}
                            <button
                              type="button"
                              onClick={() =>
                                setSingleActionTarget({
                                  action: 'reload_session',
                                  session: s,
                                })
                              }
                              title="Forçar atualização remota desta sessão"
                              className="p-1.5 hover:bg-indigo-50 text-indigo-600 rounded-lg transition"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>

                            {/* Encerrar Individual */}
                            {!isMyOwnSession ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSingleActionTarget({
                                      action: 'terminate_session',
                                      session: s,
                                    })
                                  }
                                  title="Encerrar esta sessão individual"
                                  className="p-1.5 hover:bg-red-50 text-red-600 rounded-lg transition"
                                >
                                  <LogOut className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setSingleActionTarget({
                                      action: 'terminate_user_sessions',
                                      session: s,
                                    })
                                  }
                                  title="Encerrar todas as sessões deste usuário"
                                  className="p-1.5 hover:bg-rose-50 text-rose-700 rounded-lg transition"
                                >
                                  <UserX className="w-4 h-4" />
                                </button>
                              </>
                            ) : (
                              <span className="text-[10px] text-gray-400 font-semibold px-2 py-1 bg-gray-50 rounded">
                                Protegida
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Políticas de Segurança e Auditoria */}
        <div className="bg-white border border-gray-200/80 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center gap-2.5 text-gray-900 font-bold mb-4 text-sm">
            <History className="w-5 h-5 text-indigo-600" />
            <span>Políticas de Segurança e Auditoria</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-gray-600">
            <div className="bg-slate-50/70 p-4 rounded-xl border border-slate-100">
              <span className="font-bold text-gray-900 block mb-1">
                Trilha de Auditoria Audit_Logs
              </span>
              Cada clique, motivo informado, IP de origem, agente do navegador e timestamp exato são gravados de forma indelével na tabela de auditoria do sistema.
            </div>
            <div className="bg-slate-50/70 p-4 rounded-xl border border-slate-100">
              <span className="font-bold text-gray-900 block mb-1">
                Resiliência Multiplataforma (Desktop, Mobile e PWA)
              </span>
              Usuários em dispositivos móveis ou abas em segundo plano têm verificação automática no ciclo de visibilidade e retorno à conectividade, prevenindo loops de recarregamento.
            </div>
          </div>
        </div>
      </div>

      {/* MODAL 1: CONFIRMAR FORÇAR ATUALIZAÇÃO GERAL */}
      {reloadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white border border-gray-200 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-indigo-600">
              <RefreshCw className="w-6 h-6" />
              <h3 className="text-base font-bold text-gray-900">
                Confirmar Forçar Atualização Geral
              </h3>
            </div>

            <p className="text-xs text-gray-600">
              Esta ação enviará uma notificação global para todos os terminais conectados. Todas as sessões terão contagem regressiva de 10s e recarregarão completamente a aplicação.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Motivo da Atualização (Opcional - exibido aos operadores):
                </label>
                <input
                  type="text"
                  value={reloadReason}
                  onChange={(e) => setReloadReason(e.target.value)}
                  placeholder="Ex: Publicação de nova versão do check-in e balcão"
                  className="w-full bg-white border border-gray-300 rounded-xl px-3 py-2 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Digite <strong className="text-indigo-600">CONFIRMAR</strong> para prosseguir:
                </label>
                <input
                  type="text"
                  value={reloadConfirmText}
                  onChange={(e) => setReloadConfirmText(e.target.value)}
                  placeholder="CONFIRMAR"
                  className="w-full bg-white border border-gray-300 rounded-xl px-3 py-2 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 uppercase font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setReloadModalOpen(false)}
                disabled={actionLoading}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-medium rounded-xl transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleForceReload}
                disabled={actionLoading || reloadConfirmText.trim().toUpperCase() !== 'CONFIRMAR'}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl transition flex items-center gap-2"
              >
                {actionLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                Confirmar Atualização
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: CONFIRMAR ENCERRAR TODAS AS SESSÕES */}
      {terminateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white border border-gray-200 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-red-600">
              <ShieldAlert className="w-6 h-6" />
              <h3 className="text-base font-bold text-gray-900">
                Confirmar Encerramento Global de Sessões
              </h3>
            </div>

            <p className="text-xs text-gray-600">
              <strong className="text-red-600">Atenção:</strong> Todos os operadores, ministros e usuários conectados serão imediatamente desconectados e direcionados à tela de login. A sua sessão atual continuará protegida.
            </p>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Digite <strong className="text-red-600">CONFIRMAR</strong> para prosseguir:
              </label>
              <input
                type="text"
                value={terminateConfirmText}
                onChange={(e) => setTerminateConfirmText(e.target.value)}
                placeholder="CONFIRMAR"
                className="w-full bg-white border border-gray-300 rounded-xl px-3 py-2 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-red-600 focus:ring-1 focus:ring-red-600 uppercase font-mono"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setTerminateModalOpen(false)}
                disabled={actionLoading}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-medium rounded-xl transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleTerminateSessions}
                disabled={actionLoading || terminateConfirmText.trim().toUpperCase() !== 'CONFIRMAR'}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl transition flex items-center gap-2"
              >
                {actionLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                Confirmar Encerramento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: CONFIRMAÇÃO DE AÇÃO INDIVIDUAL OU POR USUÁRIO */}
      {singleActionTarget && singleActionTarget.session && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white border border-gray-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3">
              {singleActionTarget.action.includes('reload') ? (
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <RotateCcw className="w-5 h-5" />
                </div>
              ) : (
                <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center">
                  <LogOut className="w-5 h-5" />
                </div>
              )}
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  {singleActionTarget.action === 'reload_session' && 'Atualização Remota Individual'}
                  {singleActionTarget.action === 'terminate_session' && 'Encerrar Sessão do Dispositivo'}
                  {singleActionTarget.action === 'terminate_user_sessions' && 'Encerrar Todas as Sessões do Usuário'}
                </h3>
                <span className="text-xs text-gray-500">
                  {singleActionTarget.session.userName} ({singleActionTarget.session.userEmail})
                </span>
              </div>
            </div>

            <p className="text-xs text-gray-600 leading-relaxed">
              {singleActionTarget.action === 'reload_session' &&
                'A sessão selecionada neste dispositivo receberá um comando direto para recarregar a versão mais recente após verificar ausência de operações críticas em andamento.'}
              {singleActionTarget.action === 'terminate_session' &&
                'Esta sessão específica será bloqueada no backend e deslogada imediatamente. Os outros dispositivos do mesmo usuário continuarão conectados.'}
              {singleActionTarget.action === 'terminate_user_sessions' &&
                'Todas as sessões ativas deste usuário em todos os dispositivos serão invalidadas no backend e redirecionadas para o login.'}
            </p>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setSingleActionTarget(null)}
                disabled={actionLoading}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-medium rounded-xl transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleExecuteSingleAction}
                disabled={actionLoading}
                className={`px-4 py-2 text-white text-xs font-bold rounded-xl transition flex items-center gap-2 ${
                  singleActionTarget.action.includes('reload')
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {actionLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                Confirmar Ação
              </button>
            </div>
          </div>
        </div>
      )}
    </PageLayout>
  );
}
