'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import AdminSidebar from '@/components/AdminSidebar'
import { useAdminAuth } from '@/providers/AdminAuthProvider'
import AccessRestricted from '@/components/AccessRestricted'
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
} from 'lucide-react'

interface SessionControlState {
  version: number
  forceReloadAt: string | null
  reloadReason: string | null
  terminateSessionsAt: string | null
  preserveUserId: string | null
  updatedBy: string
  updatedAt: string
}

export default function SessoesControlPage() {
  const { adminUser, isLoading, isAuthenticated, isAdmin } = useAdminAuth()
  const router = useRouter()

  const [controlState, setControlState] = useState<SessionControlState | null>(null)
  const [loadingState, setLoadingState] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Modais de confirmação administrativa
  const [reloadModalOpen, setReloadModalOpen] = useState(false)
  const [reloadReason, setReloadReason] = useState('')
  const [reloadConfirmText, setReloadConfirmText] = useState('')

  const [terminateModalOpen, setTerminateModalOpen] = useState(false)
  const [terminateConfirmText, setTerminateConfirmText] = useState('')

  // Proteção da página
  useEffect(() => {
    if (!isLoading && (!isAuthenticated || !isAdmin)) {
      router.push('/admin/login')
    }
  }, [isLoading, isAuthenticated, isAdmin, router])

  // Buscar status atual
  const fetchStatus = async () => {
    try {
      setLoadingState(true)
      setError(null)

      const response = await fetch('/api/v1/admin/session-control', {
        headers: {
          'Content-Type': 'application/json',
        },
      })

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new Error('Acesso restrito. Somente administradores têm permissão.')
        }
        throw new Error('Falha ao carregar estado da Central de Controle.')
      }

      const data = await response.json()
      if (data.success && data.state) {
        setControlState(data.state)
      }
    } catch (err: any) {
      setError(err.message || 'Erro ao consultar status.')
    } finally {
      setLoadingState(false)
    }
  }

  useEffect(() => {
    if (isAuthenticated && isAdmin) {
      fetchStatus()
    }
  }, [isAuthenticated, isAdmin])

  // Executar Forçar Atualização Geral
  const handleForceReload = async () => {
    if (reloadConfirmText.trim().toUpperCase() !== 'CONFIRMAR') {
      setFeedback({
        type: 'error',
        message: 'Digite "CONFIRMAR" para autorizar a atualização geral.',
      })
      return
    }

    try {
      setActionLoading(true)
      setFeedback(null)

      const response = await fetch('/api/v1/admin/session-control', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'force_reload',
          confirmation: 'CONFIRMAR',
          reason: reloadReason.trim() || 'Atualização de versão do sistema',
        }),
      })

      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Erro ao disparar comando de atualização.')
      }

      setControlState(data.state)
      setFeedback({
        type: 'success',
        message: `Comando enviado! Versão global incrementada para v${data.state.version}. Todas as abas conectadas exibirão a contagem de 10s e recarregarão de forma segura.`,
      })
      setReloadModalOpen(false)
      setReloadConfirmText('')
      setReloadReason('')
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erro inesperado.' })
    } finally {
      setActionLoading(false)
    }
  }

  // Executar Encerrar Todas as Sessões
  const handleTerminateSessions = async () => {
    if (terminateConfirmText.trim().toUpperCase() !== 'CONFIRMAR') {
      setFeedback({
        type: 'error',
        message: 'Digite "CONFIRMAR" para autorizar a desconexão global.',
      })
      return
    }

    try {
      setActionLoading(true)
      setFeedback(null)

      const response = await fetch('/api/v1/admin/session-control', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'terminate_sessions',
          confirmation: 'CONFIRMAR',
        }),
      })

      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Erro ao disparar comando de encerramento.')
      }

      setControlState(data.state)
      setFeedback({
        type: 'success',
        message: `Comando executado! Todas as sessões foram invalidadas no sistema. Apenas a sua sessão atual foi mantida preservada.`,
      })
      setTerminateModalOpen(false)
      setTerminateConfirmText('')
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erro inesperado.' })
    } finally {
      setActionLoading(false)
    }
  }

  if (isLoading || loadingState) {
    return (
      <div className="flex h-screen bg-gray-900">
        <AdminSidebar />
        <div className="flex-1 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3">
            <RefreshCw className="w-8 h-8 text-indigo-400 animate-spin" />
            <div className="text-white text-base">Carregando Central de Controle de Sessões...</div>
          </div>
        </div>
      </div>
    )
  }

  if (!isAdmin) {
    return (
      <div className="flex h-screen bg-gray-900">
        <AdminSidebar />
        <div className="flex-1">
          <AccessRestricted />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen bg-gray-900 text-gray-100 overflow-hidden">
      <AdminSidebar />

      <main className="flex-1 overflow-y-auto p-6 md:p-8">
        <div className="max-w-6xl mx-auto space-y-8">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-800 pb-6">
            <div>
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-400">
                  <Activity className="w-6 h-6" />
                </div>
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    Central de Controle de Sessões
                  </h1>
                  <p className="text-sm text-gray-400 mt-0.5">
                    Gerenciamento global de versão, sincronização em tempo real e segurança de sessões
                  </p>
                </div>
              </div>
            </div>

            <button
              onClick={fetchStatus}
              disabled={loadingState || actionLoading}
              className="inline-flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-200 text-sm font-medium rounded-xl border border-gray-700 transition"
            >
              <RefreshCw className={`w-4 h-4 ${loadingState ? 'animate-spin' : ''}`} />
              Atualizar Status
            </button>
          </div>

          {/* Feedback Alertas */}
          {feedback && (
            <div
              className={`p-4 rounded-xl border flex items-start gap-3 animate-in fade-in ${
                feedback.type === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-300'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-400 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 shrink-0 text-red-400 mt-0.5" />
              )}
              <div className="text-sm">{feedback.message}</div>
            </div>
          )}

          {error && (
            <div className="p-4 rounded-xl border bg-red-500/10 border-red-500/30 text-red-300 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 text-red-400 mt-0.5" />
              <div className="text-sm">{error}</div>
            </div>
          )}

          {/* Cards de Status Geral */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-gray-800/80 border border-gray-700/60 rounded-2xl p-5 shadow-lg relative overflow-hidden">
              <div className="flex items-center justify-between text-gray-400 text-xs font-semibold uppercase tracking-wider">
                <span>Versão Global Ativa</span>
                <Server className="w-4 h-4 text-indigo-400" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-3xl font-black text-white font-mono">
                  v{controlState?.version ?? 1}
                </span>
                <span className="text-xs text-emerald-400 font-medium bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                  Sincronizado
                </span>
              </div>
              <p className="text-xs text-gray-400 mt-2">
                Identificador sequencial verificado em offline e background.
              </p>
            </div>

            <div className="bg-gray-800/80 border border-gray-700/60 rounded-2xl p-5 shadow-lg relative overflow-hidden">
              <div className="flex items-center justify-between text-gray-400 text-xs font-semibold uppercase tracking-wider">
                <span>Canal Supabase Realtime</span>
                <Radio className="w-4 h-4 text-emerald-400 animate-pulse" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-xl font-bold text-emerald-400">ATIVO & PRONTO</span>
              </div>
              <p className="text-xs text-gray-400 mt-2">
                Transmissão via WebSocket direto com reconexão resiliente.
              </p>
            </div>

            <div className="bg-gray-800/80 border border-gray-700/60 rounded-2xl p-5 shadow-lg relative overflow-hidden">
              <div className="flex items-center justify-between text-gray-400 text-xs font-semibold uppercase tracking-wider">
                <span>Último Comando Emitido</span>
                <Clock className="w-4 h-4 text-amber-400" />
              </div>
              <div className="mt-3">
                <span className="text-sm font-semibold text-gray-200">
                  {controlState?.updatedAt
                    ? new Date(controlState.updatedAt).toLocaleString('pt-BR')
                    : 'Nenhum recente'}
                </span>
              </div>
              <p className="text-xs text-gray-400 mt-2 truncate">
                Por: <span className="text-gray-300 font-medium">{controlState?.updatedBy || 'sistema'}</span>
              </p>
            </div>
          </div>

          {/* Seção das Duas Ações Principais */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* AÇÃO 1: FORÇAR ATUALIZAÇÃO GERAL */}
            <div className="bg-gradient-to-br from-gray-800/90 to-gray-850 border border-indigo-500/30 rounded-2xl p-6 shadow-xl flex flex-col justify-between relative overflow-hidden">
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400 shrink-0">
                    <RefreshCw className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-white">1. Forçar Atualização Geral</h3>
                    <p className="text-xs text-indigo-300">
                      Disparo global via Realtime com proteção de dados
                    </p>
                  </div>
                </div>

                <div className="text-sm text-gray-300 space-y-2 bg-gray-900/60 p-4 rounded-xl border border-gray-800">
                  <p className="flex items-start gap-2">
                    <span className="text-indigo-400 font-bold">•</span>
                    Envia comando em tempo real para todas as sessões autenticadas.
                  </p>
                  <p className="flex items-start gap-2">
                    <span className="text-indigo-400 font-bold">•</span>
                    Exibe aviso de atualização com contagem regressiva de 10 segundos.
                  </p>
                  <p className="flex items-start gap-2">
                    <span className="text-indigo-400 font-bold">•</span>
                    Recarrega completamente a aplicação garantindo a versão mais recente dos pacotes.
                  </p>
                  <p className="flex items-start gap-2">
                    <span className="text-indigo-400 font-bold">•</span>
                    <strong className="text-amber-300">Proteção Crítica:</strong> Preserva a autenticação e rota atual, e aguarda pagamentos, inscrições e check-ins em andamento antes de recarregar.
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-5 border-t border-gray-800 flex items-center justify-between">
                <span className="text-xs text-gray-400">
                  Requer confirmação administrativa
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setReloadConfirmText('')
                    setReloadReason('')
                    setReloadModalOpen(true)
                  }}
                  disabled={actionLoading}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold rounded-xl shadow-lg shadow-indigo-600/20 transition-all flex items-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" />
                  Disparar Atualização
                </button>
              </div>
            </div>

            {/* AÇÃO 2: ENCERRAR TODAS AS SESSÕES */}
            <div className="bg-gradient-to-br from-gray-800/90 to-gray-850 border border-red-500/30 rounded-2xl p-6 shadow-xl flex flex-col justify-between relative overflow-hidden">
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-red-600/20 border border-red-500/40 flex items-center justify-center text-red-400 shrink-0">
                    <LogOut className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-white">2. Encerrar Todas as Sessões</h3>
                    <p className="text-xs text-red-300">
                      Revogação global imediata com preservação do executor
                    </p>
                  </div>
                </div>

                <div className="text-sm text-gray-300 space-y-2 bg-gray-900/60 p-4 rounded-xl border border-gray-800">
                  <p className="flex items-start gap-2">
                    <span className="text-red-400 font-bold">•</span>
                    Revoga efetivamente o acesso de todos os usuários logados.
                  </p>
                  <p className="flex items-start gap-2">
                    <span className="text-red-400 font-bold">•</span>
                    Atinge sessões ativas e dispositivos temporariamente offline ao reconectarem.
                  </p>
                  <p className="flex items-start gap-2">
                    <span className="text-red-400 font-bold">•</span>
                    Invalida o acesso no backend exigindo nova autenticação com login e senha.
                  </p>
                  <p className="flex items-start gap-2">
                    <span className="text-red-400 font-bold">•</span>
                    <strong className="text-emerald-400">Proteção do Admin:</strong> A sua própria sessão administrativa ({adminUser?.email}) será mantida ativa para continuidade da gestão.
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-5 border-t border-gray-800 flex items-center justify-between">
                <span className="text-xs text-gray-400">
                  Ação crítica auditada
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTerminateConfirmText('')
                    setTerminateModalOpen(true)
                  }}
                  disabled={actionLoading}
                  className="px-5 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-sm font-semibold rounded-xl shadow-lg shadow-red-600/20 transition-all flex items-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  Encerrar Sessões
                </button>
              </div>
            </div>
          </div>

          {/* Histórico e Auditoria Informativa */}
          <div className="bg-gray-800/60 border border-gray-700/50 rounded-2xl p-6">
            <div className="flex items-center gap-2.5 text-gray-300 font-semibold mb-4">
              <History className="w-5 h-5 text-indigo-400" />
              <span>Políticas de Segurança e Auditoria</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-gray-400">
              <div className="bg-gray-900/40 p-4 rounded-xl border border-gray-800">
                <span className="font-semibold text-gray-200 block mb-1">
                  Trilha de Auditoria Audit_Logs
                </span>
                Cada clique, motivo informado, IP de origem, agente do navegador e timestamp exato são gravados de forma indelével na tabela de auditoria fiscal do sistema.
              </div>
              <div className="bg-gray-900/40 p-4 rounded-xl border border-gray-800">
                <span className="font-semibold text-gray-200 block mb-1">
                  Resiliência Multiplataforma (Desktop, Mobile e PWA)
                </span>
                Usuários em dispositivos móveis ou abas em segundo plano têm verificação automática no ciclo de visibilidade e retorno à conectividade, prevenindo loops de recarregamento.
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* MODAL 1: CONFIRMAR FORÇAR ATUALIZAÇÃO GERAL */}
      {reloadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-gray-900 border border-indigo-500/40 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-indigo-400">
              <RefreshCw className="w-6 h-6" />
              <h3 className="text-lg font-bold text-white">
                Confirmar Forçar Atualização Geral
              </h3>
            </div>

            <p className="text-sm text-gray-300">
              Esta ação enviará uma notificação global para todos os terminais conectados. Todas as sessões terão contagem regressiva de 10s e recarregarão completamente a aplicação.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-gray-300 mb-1">
                  Motivo da Atualização (Opcional - exibido aos operadores):
                </label>
                <input
                  type="text"
                  value={reloadReason}
                  onChange={(e) => setReloadReason(e.target.value)}
                  placeholder="Ex: Publicação de nova versão do check-in e balcão"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-300 mb-1">
                  Digite <strong className="text-indigo-400">CONFIRMAR</strong> para prosseguir:
                </label>
                <input
                  type="text"
                  value={reloadConfirmText}
                  onChange={(e) => setReloadConfirmText(e.target.value)}
                  placeholder="CONFIRMAR"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 uppercase font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-800">
              <button
                type="button"
                onClick={() => setReloadModalOpen(false)}
                disabled={actionLoading}
                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm font-medium rounded-xl transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleForceReload}
                disabled={actionLoading || reloadConfirmText.trim().toUpperCase() !== 'CONFIRMAR'}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition flex items-center gap-2"
              >
                {actionLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : null}
                Confirmar Atualização
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: CONFIRMAR ENCERRAR TODAS AS SESSÕES */}
      {terminateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-gray-900 border border-red-500/40 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-red-400">
              <ShieldAlert className="w-6 h-6" />
              <h3 className="text-lg font-bold text-white">
                Confirmar Encerramento Global de Sessões
              </h3>
            </div>

            <p className="text-sm text-gray-300">
              <strong className="text-red-400">Atenção:</strong> Todos os operadores, ministros e usuários conectados serão imediatamente desconectados e direcionados à tela de login. A sua sessão atual ({adminUser?.email}) continuará protegida.
            </p>

            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1">
                Digite <strong className="text-red-400">CONFIRMAR</strong> para prosseguir:
              </label>
              <input
                type="text"
                value={terminateConfirmText}
                onChange={(e) => setTerminateConfirmText(e.target.value)}
                placeholder="CONFIRMAR"
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-red-500 uppercase font-mono"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-800">
              <button
                type="button"
                onClick={() => setTerminateModalOpen(false)}
                disabled={actionLoading}
                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm font-medium rounded-xl transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleTerminateSessions}
                disabled={actionLoading || terminateConfirmText.trim().toUpperCase() !== 'CONFIRMAR'}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition flex items-center gap-2"
              >
                {actionLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : null}
                Confirmar Encerramento
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
