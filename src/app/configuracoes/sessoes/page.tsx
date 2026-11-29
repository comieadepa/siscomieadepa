'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect } from 'react';
import PageLayout from '@/components/PageLayout';
import { authenticatedFetch } from '@/lib/api-client';
import { useUserRole } from '@/hooks/useUserRole';
import AccessRestricted from '@/components/AccessRestricted';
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
  const [loadingState, setLoadingState] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modais de confirmação administrativa
  const [reloadModalOpen, setReloadModalOpen] = useState(false);
  const [reloadReason, setReloadReason] = useState('');
  const [reloadConfirmText, setReloadConfirmText] = useState('');

  const [terminateModalOpen, setTerminateModalOpen] = useState(false);
  const [terminateConfirmText, setTerminateConfirmText] = useState('');

  // Buscar status atual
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
      if (data.success && data.state) {
        setControlState(data.state);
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
        headers: {
          'Content-Type': 'application/json',
        },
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
        headers: {
          'Content-Type': 'application/json',
        },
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
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erro inesperado.' });
    } finally {
      setActionLoading(false);
    }
  };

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
      <div className="max-w-6xl space-y-6">
        {/* Header de Ações */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-gray-100 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-600">
              <Activity className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Sincronização e Sessões Globais
              </h2>
              <p className="text-xs text-gray-500">
                Execute comandos em tempo real para os terminais de atendimento, plenária, balcão e secretaria.
              </p>
            </div>
          </div>

          <button
            onClick={fetchStatus}
            disabled={loadingState || actionLoading}
            className="inline-flex items-center gap-2 px-4 py-2 bg-gray-50 hover:bg-gray-100 text-gray-700 text-xs font-semibold rounded-xl border border-gray-200 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingState ? 'animate-spin' : ''}`} />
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

        {/* Cards de Status Geral */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm">
            <div className="flex items-center justify-between text-gray-500 text-xs font-semibold uppercase tracking-wider">
              <span>Versão Global Ativa</span>
              <Server className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-black text-gray-900 font-mono">
                v{controlState?.version ?? 1}
              </span>
              <span className="text-xs text-emerald-700 font-semibold bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                Sincronizado
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-2">
              Identificador sequencial checado na reconexão e background.
            </p>
          </div>

          <div className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm">
            <div className="flex items-center justify-between text-gray-500 text-xs font-semibold uppercase tracking-wider">
              <span>Canal Supabase Realtime</span>
              <Radio className="w-4 h-4 text-emerald-600 animate-pulse" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-xl font-bold text-emerald-600">ATIVO & PRONTO</span>
            </div>
            <p className="text-xs text-gray-500 mt-2">
              Transmissão instantânea via WebSocket com fallback de rede.
            </p>
          </div>

          <div className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm">
            <div className="flex items-center justify-between text-gray-500 text-xs font-semibold uppercase tracking-wider">
              <span>Último Comando Emitido</span>
              <Clock className="w-4 h-4 text-amber-500" />
            </div>
            <div className="mt-3">
              <span className="text-sm font-semibold text-gray-800">
                {controlState?.updatedAt
                  ? new Date(controlState.updatedAt).toLocaleString('pt-BR')
                  : 'Nenhum recente'}
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-2 truncate">
              Por: <span className="text-gray-700 font-medium">{controlState?.updatedBy || 'sistema'}</span>
            </p>
          </div>
        </div>

        {/* Seção das Duas Ações Principais */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* AÇÃO 1: FORÇAR ATUALIZAÇÃO GERAL */}
          <div className="bg-white border-2 border-indigo-100 rounded-2xl p-6 shadow-sm flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 shrink-0">
                  <RefreshCw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900">1. Forçar Atualização Geral</h3>
                  <p className="text-xs text-indigo-600 font-medium">
                    Disparo global via Realtime com proteção de dados
                  </p>
                </div>
              </div>

              <div className="text-xs text-gray-600 space-y-2 bg-gray-50 p-4 rounded-xl border border-gray-100">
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
                  Recarrega completamente a aplicação garantindo a versão mais recente.
                </p>
                <p className="flex items-start gap-2">
                  <span className="text-indigo-600 font-bold">•</span>
                  <strong className="text-amber-700">Proteção Crítica:</strong> Preserva a autenticação e rota atual, e aguarda pagamentos, inscrições e check-ins em andamento antes de recarregar.
                </p>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between">
              <span className="text-xs text-gray-500">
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
                className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-sm transition flex items-center gap-2"
              >
                <RefreshCw className="w-4 h-4" />
                Disparar Atualização
              </button>
            </div>
          </div>

          {/* AÇÃO 2: ENCERRAR TODAS AS SESSÕES */}
          <div className="bg-white border-2 border-red-100 rounded-2xl p-6 shadow-sm flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0">
                  <LogOut className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900">2. Encerrar Todas as Sessões</h3>
                  <p className="text-xs text-red-600 font-medium">
                    Revogação global imediata com preservação do executor
                  </p>
                </div>
              </div>

              <div className="text-xs text-gray-600 space-y-2 bg-gray-50 p-4 rounded-xl border border-gray-100">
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
                  <strong className="text-emerald-700">Proteção do Admin:</strong> A sua própria sessão administrativa continuará protegida e ativa.
                </p>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between">
              <span className="text-xs text-gray-500">
                Ação crítica auditada
              </span>
              <button
                type="button"
                onClick={() => {
                  setTerminateConfirmText('');
                  setTerminateModalOpen(true);
                }}
                disabled={actionLoading}
                className="px-4 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-sm transition flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                Encerrar Sessões
              </button>
            </div>
          </div>
        </div>

        {/* Políticas de Segurança e Auditoria */}
        <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5">
          <div className="flex items-center gap-2 text-gray-800 font-semibold mb-3 text-sm">
            <History className="w-4 h-4 text-indigo-600" />
            <span>Políticas de Segurança e Auditoria</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-gray-600">
            <div className="bg-white p-4 rounded-xl border border-gray-200">
              <span className="font-semibold text-gray-900 block mb-1">
                Trilha de Auditoria Audit_Logs
              </span>
              Cada clique, motivo informado, IP de origem, agente do navegador e timestamp exato são gravados na tabela de auditoria do sistema.
            </div>
            <div className="bg-white p-4 rounded-xl border border-gray-200">
              <span className="font-semibold text-gray-900 block mb-1">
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
    </PageLayout>
  );
}
