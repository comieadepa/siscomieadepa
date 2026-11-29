'use client'

import { useEffect, useState, useRef } from 'react'
import { createClient } from '@/lib/supabase-client'
import { REALTIME_SYSTEM_CHANNEL } from '@/lib/system-session-constants'
import { AlertTriangle, RefreshCw, LogOut, CheckCircle2 } from 'lucide-react'

// Chaves locais para controle de versão e prevenção de loop
const LOCAL_VERSION_KEY = 'siscom_app_version'
const LAST_RELOAD_TIME_KEY = 'siscom_last_force_reload_ts'
const LAST_TERMINATE_TIME_KEY = 'siscom_last_terminate_sessions_ts'

/**
 * Função utilitária global para que qualquer componente ou formulário
 * possa registrar se há operação crítica em andamento ou alterações não salvas.
 */
declare global {
  interface Window {
    __SISCOM_BUSY_OPERATIONS__?: Set<string>
    __SISCOM_HAS_UNSAVED_CHANGES__?: () => boolean
    siscomSetBusy?: (opId: string, isBusy: boolean) => void
  }
}

if (typeof window !== 'undefined') {
  if (!window.__SISCOM_BUSY_OPERATIONS__) {
    window.__SISCOM_BUSY_OPERATIONS__ = new Set<string>()
  }
  window.siscomSetBusy = (opId: string, isBusy: boolean) => {
    if (!window.__SISCOM_BUSY_OPERATIONS__) {
      window.__SISCOM_BUSY_OPERATIONS__ = new Set<string>()
    }
    if (isBusy) {
      window.__SISCOM_BUSY_OPERATIONS__.add(opId)
    } else {
      window.__SISCOM_BUSY_OPERATIONS__.delete(opId)
    }
  }
}

export function SystemSessionListener() {
  const [countdown, setCountdown] = useState<number | null>(null)
  const [reloadNotice, setReloadNotice] = useState<{
    show: boolean
    reason?: string
    isDelayed?: boolean
  }>({ show: false })

  const [terminatedNotice, setTerminatedNotice] = useState<boolean>(false)

  const countdownTimerRef = useRef<NodeJS.Timeout | null>(null)
  const delayedCheckTimerRef = useRef<NodeJS.Timeout | null>(null)
  const isExecutingReloadRef = useRef(false)
  const isExecutingLogoutRef = useRef(false)

  // Verifica se o cliente tem operações críticas no momento
  const isCriticalOperationActive = () => {
    if (typeof window === 'undefined') return false

    // 1. Operações registradas explicitamente
    if (window.__SISCOM_BUSY_OPERATIONS__ && window.__SISCOM_BUSY_OPERATIONS__.size > 0) {
      return true
    }

    // 2. Formulários com callback de alterações não salvas
    if (typeof window.__SISCOM_HAS_UNSAVED_CHANGES__ === 'function') {
      try {
        if (window.__SISCOM_HAS_UNSAVED_CHANGES__()) return true
      } catch {
        // ignore
      }
    }

    // 3. Detecção universal de operações críticas em andamento (balcão, check-in, pagamentos, inscrições):
    // - Inputs/textareas com texto digitado não enviado
    const dirtyInputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([readonly]), textarea')).filter(
      (el) => (el as HTMLInputElement).value && (el as HTMLInputElement).value.trim().length > 0 && !(el as HTMLInputElement).disabled
    )
    // Se houver modal ou formulário preenchido em tela
    const openModals = document.querySelectorAll('.fixed.inset-0, [role="dialog"], [aria-modal="true"]')
    if (openModals.length > 0 && dirtyInputs.length > 0) {
      return true
    }

    // - Botões em estado de carregamento/processamento ativo
    const busyButtons = document.querySelectorAll(
      'button:disabled, button[aria-busy="true"], [data-busy="true"], .animate-spin'
    )
    for (const btn of Array.from(busyButtons)) {
      const text = (btn.textContent || '').toLowerCase()
      if (
        text.includes('processando') ||
        text.includes('salvando') ||
        text.includes('confirmando') ||
        text.includes('carregando') ||
        text.includes('efetivando') ||
        text.includes('enviando')
      ) {
        return true
      }
    }

    // - Elementos marcadores de fluxo de pagamento
    const hasActiveModalOrSpinner = document.querySelector(
      '[data-busy="true"], .modal-pagamento-ativo, .checkout-em-andamento, [data-checkout-status="busy"]'
    )
    if (hasActiveModalOrSpinner) return true

    return false
  }

  // Executa o recarregamento total mantendo autenticação e rota
  const triggerReload = () => {
    if (isExecutingReloadRef.current) return
    isExecutingReloadRef.current = true

    // Aguardar se houver operação crítica em andamento
    if (isCriticalOperationActive()) {
      setReloadNotice((prev) => ({ ...prev, isDelayed: true }))
      // Tentar novamente a cada 4 segundos até a operação crítica finalizar
      delayedCheckTimerRef.current = setTimeout(() => {
        isExecutingReloadRef.current = false
        triggerReload()
      }, 4000)
      return
    }

    // Limpar estados temporários e forçar reload via window.location
    try {
      const currentUrl = window.location.href
      // Cache bust com timestamp para garantir download dos novos chunks
      const url = new URL(currentUrl)
      url.searchParams.set('_v_ts', String(new Date().getTime()))
      window.location.replace(url.toString())
    } catch {
      window.location.reload()
    }
  }

  // Iniciar contagem regressiva de 10 segundos
  const startReloadCountdown = (reason?: string) => {
    if (isExecutingReloadRef.current || isExecutingLogoutRef.current) return

    setReloadNotice({ show: true, reason })
    setCountdown(10)

    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current)

    let current = 10
    countdownTimerRef.current = setInterval(() => {
      current -= 1
      setCountdown(current)
      if (current <= 0) {
        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current)
        triggerReload()
      }
    }, 1000)
  }

  // Executa logout do usuário exigindo nova autenticação
  const triggerTermination = async (preserveUserId?: string | null) => {
    if (isExecutingLogoutRef.current) return
    isExecutingLogoutRef.current = true

    try {
      const supabase = createClient()
      const { data: authData } = await supabase.auth.getUser()
      const currentUserId = authData?.user?.id

      // Se este for o administrador preservado, ignorar
      if (preserveUserId && currentUserId && preserveUserId === currentUserId) {
        isExecutingLogoutRef.current = false
        return
      }

      setTerminatedNotice(true)

      // Desloga do Supabase localmente e no storage
      await supabase.auth.signOut()
      try {
        localStorage.clear()
        sessionStorage.clear()
      } catch {
        // ignore
      }

      setTimeout(() => {
        window.location.href = '/login?reason=session_terminated'
      }, 2500)
    } catch (err) {
      console.error('Erro ao encerrar sessão:', err)
      window.location.href = '/login?reason=session_terminated'
    }
  }

  // Checa versão via REST (usado ao montar, reconectar ou voltar à aba)
  const checkVersionAndSync = async () => {
    try {
      const res = await fetch('/api/system-version', { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      if (!data || !data.version) return

      const localVersion = Number(localStorage.getItem(LOCAL_VERSION_KEY)) || 0

      // Se houver comando de encerramento de sessão mais recente que o último registrado
      if (data.terminateSessionsAt) {
        const lastTerminated = localStorage.getItem(LAST_TERMINATE_TIME_KEY)
        if (!lastTerminated || new Date(data.terminateSessionsAt) > new Date(lastTerminated)) {
          localStorage.setItem(LAST_TERMINATE_TIME_KEY, data.terminateSessionsAt)
          await triggerTermination(data.preserveUserId)
          return
        }
      }

      // Se houver nova versão ou comando de reload persistente
      if (data.version > localVersion && data.forceReloadAt) {
        const lastReload = localStorage.getItem(LAST_RELOAD_TIME_KEY)
        if (!lastReload || new Date(data.forceReloadAt) > new Date(lastReload)) {
          localStorage.setItem(LOCAL_VERSION_KEY, String(data.version))
          localStorage.setItem(LAST_RELOAD_TIME_KEY, data.forceReloadAt)
          startReloadCountdown('Atualização disponível no servidor')
        }
      } else if (localVersion === 0) {
        // Inicializa versão local inicial
        localStorage.setItem(LOCAL_VERSION_KEY, String(data.version))
      }
    } catch {
      // Falha na checagem em offline não interrompe a tela
    }
  }

  useEffect(() => {
    // 1. Verificação assíncrona inicial com timeout para não disparar no ciclo síncrono
    const initTimer = setTimeout(() => {
      checkVersionAndSync()
    }, 1000)

    // 2. Conectar ao canal Supabase Realtime para notificações instantâneas
    const supabase = createClient()
    const channel = supabase.channel(REALTIME_SYSTEM_CHANNEL)

    channel
      .on('broadcast', { event: 'system:force_reload' }, (payload: any) => {
        const p = payload?.payload || {}
        const lastReload = localStorage.getItem(LAST_RELOAD_TIME_KEY)
        if (!lastReload || !p.timestamp || new Date(p.timestamp) > new Date(lastReload)) {
          if (p.timestamp) localStorage.setItem(LAST_RELOAD_TIME_KEY, p.timestamp)
          if (p.version) localStorage.setItem(LOCAL_VERSION_KEY, String(p.version))
          startReloadCountdown(p.reason)
        }
      })
      .on('broadcast', { event: 'system:terminate_sessions' }, (payload: any) => {
        const p = payload?.payload || {}
        const lastTerminated = localStorage.getItem(LAST_TERMINATE_TIME_KEY)
        if (!lastTerminated || !p.timestamp || new Date(p.timestamp) > new Date(lastTerminated)) {
          if (p.timestamp) localStorage.setItem(LAST_TERMINATE_TIME_KEY, p.timestamp)
          triggerTermination(p.preserveUserId)
        }
      })
      .subscribe()

    // 3. Ouvir reconexão de rede (online) e retorno à aba (visibilitychange)
    const handleVisibilityOrOnline = () => {
      if (document.visibilityState === 'visible' || navigator.onLine) {
        checkVersionAndSync()
      }
    }

    window.addEventListener('online', handleVisibilityOrOnline)
    document.addEventListener('visibilitychange', handleVisibilityOrOnline)

    // Intervalo de segurança periódico (a cada 2 minutos)
    const interval = setInterval(() => {
      checkVersionAndSync()
    }, 120000)

    return () => {
      clearTimeout(initTimer)
      window.removeEventListener('online', handleVisibilityOrOnline)
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline)
      clearInterval(interval)
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current)
      if (delayedCheckTimerRef.current) clearTimeout(delayedCheckTimerRef.current)
      supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Se a sessão foi encerrada pelo administrador
  if (terminatedNotice) {
    return (
      <div className="fixed inset-0 z-[999999] flex items-center justify-center bg-gray-950/90 backdrop-blur-md p-4 animate-in fade-in duration-200">
        <div className="max-w-md w-full bg-gray-900 border border-red-500/40 rounded-2xl p-6 text-center shadow-2xl space-y-4">
          <div className="mx-auto w-16 h-16 rounded-full bg-red-500/10 border border-red-500/30 flex items-center justify-center text-red-400">
            <LogOut className="w-8 h-8" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-white">Sessão Encerrada</h3>
            <p className="text-sm text-gray-300 mt-2">
              Todas as sessões do sistema foram invalidadas pelo administrador por motivo de segurança ou manutenção.
            </p>
            <p className="text-xs text-amber-400 mt-3 font-medium">
              Redirecionando para tela de login...
            </p>
          </div>
        </div>
      </div>
    )
  }

  // Se houver aviso de recarregamento com contagem regressiva
  if (reloadNotice.show) {
    return (
      <div className="fixed bottom-6 right-6 z-[999999] max-w-md w-[calc(100vw-3rem)] bg-gray-900/95 border-2 border-indigo-500/80 rounded-2xl shadow-2xl p-5 backdrop-blur-lg animate-in slide-in-from-bottom-5 duration-300">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shrink-0">
            <RefreshCw className="w-6 h-6 animate-spin" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <h4 className="text-base font-bold text-white flex items-center gap-2">
                Atualização do Sistema
                {countdown !== null && (
                  <span className="bg-indigo-600 text-white text-xs px-2 py-0.5 rounded-full font-mono font-bold animate-pulse">
                    {countdown}s
                  </span>
                )}
              </h4>
            </div>
            <p className="text-xs text-gray-300 mt-1">
              {reloadNotice.reason || 'Uma nova versão do SISCOMIEADEPA está sendo aplicada.'}
            </p>

            {reloadNotice.isDelayed ? (
              <div className="mt-2 text-xs text-amber-300 flex items-center gap-1.5 bg-amber-500/10 border border-amber-500/20 p-2 rounded-lg">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>Aguardando conclusão de operação em andamento antes de recarregar...</span>
              </div>
            ) : (
              <p className="text-[11px] text-gray-400 mt-2">
                Sua navegação e autenticação serão preservadas automaticamente.
              </p>
            )}

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  if (isCriticalOperationActive()) {
                    setReloadNotice((prev) => ({ ...prev, isDelayed: true }))
                    return
                  }
                  triggerReload()
                }}
                className="w-full bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold py-2 px-3 rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                Atualizar Agora
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return null
}
