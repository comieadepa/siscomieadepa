'use client';

import { useEffect, useState, useRef } from 'react';
import { createClient } from '@/lib/supabase-client';
import {
  REALTIME_SYSTEM_CHANNEL,
  REALTIME_PRESENCE_CHANNEL,
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  ActiveSessionData,
} from '@/lib/system-session-constants';
import { AlertTriangle, RefreshCw, LogOut, CheckCircle2 } from 'lucide-react';

// Chaves locais para controle de versão e prevenção de loop
const LOCAL_VERSION_KEY = 'siscom_app_version';
const LAST_RELOAD_TIME_KEY = 'siscom_last_force_reload_ts';
const LAST_TERMINATE_TIME_KEY = 'siscom_last_terminate_sessions_ts';
const DEVICE_SESSION_ID_KEY = 'siscom_device_session_id';
const LAST_HEARTBEAT_TS_KEY = 'siscom_last_device_heartbeat_ts';

// Intervalo mínimo entre checagens REST ao alternar abas (deduplicação de foco - 30 segundos)
const MIN_SYNC_THROTTLE_MS = 30000;
// Intervalo mínimo entre heartbeats para o mesmo sessionId entre abas (60 segundos)
const MIN_HEARTBEAT_DEDUP_MS = 60000;

/**
 * Retorna ou gera um ID de sessão estável para o dispositivo/navegador,
 * evitando duplicações por múltiplas abas abertas no mesmo navegador.
 */
export function getOrCreateDeviceSessionId(): string {
  if (typeof window === 'undefined') return 'sess_server';
  let id = localStorage.getItem(DEVICE_SESSION_ID_KEY);
  if (!id) {
    id = 's_' + Math.random().toString(36).substring(2, 10) + '_' + Date.now().toString(36);
    localStorage.setItem(DEVICE_SESSION_ID_KEY, id);
  }
  return id;
}

/**
 * Detecta dispositivo amigável
 */
function getDeviceInfo(): { device: string; browser: string } {
  if (typeof window === 'undefined') return { device: 'Servidor', browser: 'Node' };
  const ua = navigator.userAgent;
  let device = 'Desktop (Web)';
  if (/android/i.test(ua)) device = 'Mobile (Android)';
  else if (/ipad|iphone|ipod/i.test(ua)) device = 'Mobile (iOS)';
  else if (/windows/i.test(ua)) device = 'Desktop (Windows)';
  else if (/macintosh|mac os x/i.test(ua)) device = 'Desktop (macOS)';
  else if (/linux/i.test(ua)) device = 'Desktop (Linux)';

  let browser = 'Navegador Web';
  if (/edg/i.test(ua)) browser = 'Edge';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return { device, browser };
}

/**
 * Detecta módulo atual a partir da rota
 */
function getModuleFromPath(): string {
  if (typeof window === 'undefined') return 'inicio';
  const path = window.location.pathname;
  const segment = path.split('/')[1] || 'dashboard';
  return segment;
}

declare global {
  interface Window {
    __SISCOM_BUSY_OPERATIONS__?: Set<string>;
    __SISCOM_HAS_UNSAVED_CHANGES__?: () => boolean;
    siscomSetBusy?: (opId: string, isBusy: boolean) => void;
  }
}

if (typeof window !== 'undefined') {
  if (!window.__SISCOM_BUSY_OPERATIONS__) {
    window.__SISCOM_BUSY_OPERATIONS__ = new Set<string>();
  }
  window.siscomSetBusy = (opId: string, isBusy: boolean) => {
    if (!window.__SISCOM_BUSY_OPERATIONS__) {
      window.__SISCOM_BUSY_OPERATIONS__ = new Set<string>();
    }
    if (isBusy) {
      window.__SISCOM_BUSY_OPERATIONS__.add(opId);
    } else {
      window.__SISCOM_BUSY_OPERATIONS__.delete(opId);
    }
  };
}

export function SystemSessionListener() {
  const [countdown, setCountdown] = useState<number | null>(null);
  const [reloadNotice, setReloadNotice] = useState<{
    show: boolean;
    reason?: string;
    isDelayed?: boolean;
  }>({ show: false });

  const [terminatedNotice, setTerminatedNotice] = useState<boolean>(false);

  const countdownTimerRef = useRef<NodeJS.Timeout | null>(null);
  const delayedCheckTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isExecutingReloadRef = useRef(false);
  const isExecutingLogoutRef = useRef(false);
  const presenceChannelRef = useRef<any>(null);
  const lastSyncTimeRef = useRef<number>(0);
  const lastHeartbeatTimeRef = useRef<number>(0);

  // Verifica se o cliente tem operações críticas no momento
  const isCriticalOperationActive = () => {
    if (typeof window === 'undefined') return false;

    // 1. Operações registradas explicitamente
    if (window.__SISCOM_BUSY_OPERATIONS__ && window.__SISCOM_BUSY_OPERATIONS__.size > 0) {
      return true;
    }

    // 2. Formulários com callback de alterações não salvas
    if (typeof window.__SISCOM_HAS_UNSAVED_CHANGES__ === 'function') {
      try {
        if (window.__SISCOM_HAS_UNSAVED_CHANGES__()) return true;
      } catch {
        // ignore
      }
    }

    // 3. Detecção universal de operações críticas em andamento (balcão, check-in, pagamentos, inscrições):
    const dirtyInputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([readonly]), textarea')).filter(
      (el) => (el as HTMLInputElement).value && (el as HTMLInputElement).value.trim().length > 0 && !(el as HTMLInputElement).disabled
    );
    const openModals = document.querySelectorAll('.fixed.inset-0, [role="dialog"], [aria-modal="true"]');
    if (openModals.length > 0 && dirtyInputs.length > 0) {
      return true;
    }

    const busyButtons = document.querySelectorAll(
      'button:disabled, button[aria-busy="true"], [data-busy="true"], .animate-spin'
    );
    for (const btn of Array.from(busyButtons)) {
      const text = (btn.textContent || '').toLowerCase();
      if (
        text.includes('processando') ||
        text.includes('salvando') ||
        text.includes('confirmando') ||
        text.includes('carregando') ||
        text.includes('efetivando') ||
        text.includes('enviando')
      ) {
        return true;
      }
    }

    const hasActiveModalOrSpinner = document.querySelector(
      '[data-busy="true"], .modal-pagamento-ativo, .checkout-em-andamento, [data-checkout-status="busy"]'
    );
    if (hasActiveModalOrSpinner) return true;

    return false;
  };

  // Executa o recarregamento total mantendo autenticação e rota
  const triggerReload = () => {
    if (isExecutingReloadRef.current) return;
    isExecutingReloadRef.current = true;

    if (isCriticalOperationActive()) {
      setReloadNotice((prev) => ({ ...prev, isDelayed: true }));
      delayedCheckTimerRef.current = setTimeout(() => {
        isExecutingReloadRef.current = false;
        triggerReload();
      }, 4000);
      return;
    }

    try {
      const currentUrl = window.location.href;
      const url = new URL(currentUrl);
      url.searchParams.set('_v_ts', String(new Date().getTime()));
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  };

  // Iniciar contagem regressiva de 10 segundos
  const startReloadCountdown = (reason?: string) => {
    if (isExecutingReloadRef.current || isExecutingLogoutRef.current) return;

    setReloadNotice({ show: true, reason });
    setCountdown(10);

    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);

    let current = 10;
    countdownTimerRef.current = setInterval(() => {
      current -= 1;
      setCountdown(current);
      if (current <= 0) {
        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
        triggerReload();
      }
    }, 1000);
  };

  // Executa logout do usuário exigindo nova autenticação
  const triggerTermination = async (preserveUserId?: string | null) => {
    if (isExecutingLogoutRef.current) return;
    isExecutingLogoutRef.current = true;

    try {
      const supabase = createClient();
      const { data: authData } = await supabase.auth.getUser();
      const currentUserId = authData?.user?.id;

      if (preserveUserId && currentUserId && preserveUserId === currentUserId) {
        isExecutingLogoutRef.current = false;
        return;
      }

      setTerminatedNotice(true);

      await supabase.auth.signOut();
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        // ignore
      }

      setTimeout(() => {
        window.location.href = '/login?reason=session_terminated';
      }, 2500);
    } catch (err) {
      console.error('Erro ao encerrar sessão:', err);
      window.location.href = '/login?reason=session_terminated';
    }
  };

  // Envia heartbeat persistente e atualiza Presence
  const sendHeartbeat = async (options?: { force?: boolean }) => {
    try {
      const now = Date.now();
      // Deduplicação entre abas do mesmo dispositivo e limite local por aba
      if (!options?.force) {
        const lastLocal = lastHeartbeatTimeRef.current;
        const lastStorage = Number(localStorage.getItem(LAST_HEARTBEAT_TS_KEY)) || 0;
        if (now - lastLocal < MIN_HEARTBEAT_DEDUP_MS || now - lastStorage < MIN_HEARTBEAT_DEDUP_MS) {
          return;
        }
      }

      const supabase = createClient();
      const { data: authData } = await supabase.auth.getUser();
      if (!authData?.user) return;

      const user = authData.user;
      const sessionId = getOrCreateDeviceSessionId();
      const { device, browser } = getDeviceInfo();
      const currentModule = getModuleFromPath();
      const meta = (user.user_metadata || {}) as Record<string, string>;
      const userName = meta.nome || meta.name || meta.full_name || user.email?.split('@')[0] || 'Usuário';
      const role = meta.nivel || meta.role || user.app_metadata?.role || 'operador';

      const sessionPayload: ActiveSessionData = {
        sessionId,
        userId: user.id,
        userEmail: user.email || '',
        userName,
        role: String(role),
        device,
        browser,
        currentModule,
        loginAt: user.last_sign_in_at || new Date().toISOString(),
        lastActivityAt: new Date().toISOString(),
        isOnline: true,
      };

      // 1. Atualizar Presence se canal estiver ativo
      if (presenceChannelRef.current) {
        try {
          await presenceChannelRef.current.track(sessionPayload);
        } catch {
          // ignore
        }
      }

      // 2. Enviar heartbeat persistente para a API
      try {
        lastHeartbeatTimeRef.current = now;
        localStorage.setItem(LAST_HEARTBEAT_TS_KEY, String(now));
        await fetch('/api/configuracoes/sessoes/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sessionPayload),
        });
      } catch {
        // ignore
      }
    } catch {
      // heartbeats silenciosos não interrompem o uso
    }
  };

  // Checa versão e comandos pendentes via REST (ao montar, reconectar ou voltar à aba)
  const checkVersionAndSync = async (options?: { force?: boolean }) => {
    try {
      // Suspender se aba estiver oculta e não for forçado
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !options?.force) {
        return;
      }

      const now = Date.now();
      if (!options?.force && now - lastSyncTimeRef.current < MIN_SYNC_THROTTLE_MS) {
        return;
      }
      lastSyncTimeRef.current = now;

      const sessionId = getOrCreateDeviceSessionId();
      const res = await fetch(`/api/system-version?session_id=${encodeURIComponent(sessionId)}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (!data) return;

      // Se esta sessão específica ou o usuário foram bloqueados
      if (data.isBlocked) {
        await triggerTermination();
        return;
      }

      // Se houver comando de reload individual pendente
      if (data.individualReload) {
        startReloadCountdown('Atualização solicitada pelo administrador');
        return;
      }

      const localVersion = Number(localStorage.getItem(LOCAL_VERSION_KEY)) || 0;

      // Se houver comando global de encerramento
      if (data.terminateSessionsAt) {
        const lastTerminated = localStorage.getItem(LAST_TERMINATE_TIME_KEY);
        if (!lastTerminated || new Date(data.terminateSessionsAt) > new Date(lastTerminated)) {
          localStorage.setItem(LAST_TERMINATE_TIME_KEY, data.terminateSessionsAt);
          await triggerTermination(data.preserveUserId);
          return;
        }
      }

      // Se houver comando global de reload
      if (data.version > localVersion && data.forceReloadAt) {
        const lastReload = localStorage.getItem(LAST_RELOAD_TIME_KEY);
        if (!lastReload || new Date(data.forceReloadAt) > new Date(lastReload)) {
          localStorage.setItem(LOCAL_VERSION_KEY, String(data.version));
          localStorage.setItem(LAST_RELOAD_TIME_KEY, data.forceReloadAt);
          startReloadCountdown('Atualização disponível no servidor');
        }
      } else if (localVersion === 0 && data.version) {
        localStorage.setItem(LOCAL_VERSION_KEY, String(data.version));
      }
    } catch {
      // Falha na checagem em offline não interrompe a tela
    }
  };

  useEffect(() => {
    // 1. Verificação assíncrona imediata
    checkVersionAndSync();
    sendHeartbeat();

    // 2. Conectar canais Supabase Realtime (Broadcast e Presence)
    const supabase = createClient();
    const systemChannel = supabase.channel(REALTIME_SYSTEM_CHANNEL);
    const presenceChannel = supabase.channel(REALTIME_PRESENCE_CHANNEL);
    presenceChannelRef.current = presenceChannel;

    const mySessionId = getOrCreateDeviceSessionId();

    systemChannel
      .on('broadcast', { event: 'system:force_reload' }, (payload: any) => {
        const p = payload?.payload || {};
        const lastReload = localStorage.getItem(LAST_RELOAD_TIME_KEY);
        if (!lastReload || !p.timestamp || new Date(p.timestamp) > new Date(lastReload)) {
          if (p.timestamp) localStorage.setItem(LAST_RELOAD_TIME_KEY, p.timestamp);
          if (p.version) localStorage.setItem(LOCAL_VERSION_KEY, String(p.version));
          startReloadCountdown(p.reason);
        }
      })
      .on('broadcast', { event: 'system:terminate_sessions' }, (payload: any) => {
        const p = payload?.payload || {};
        const lastTerminated = localStorage.getItem(LAST_TERMINATE_TIME_KEY);
        if (!lastTerminated || !p.timestamp || new Date(p.timestamp) > new Date(lastTerminated)) {
          if (p.timestamp) localStorage.setItem(LAST_TERMINATE_TIME_KEY, p.timestamp);
          triggerTermination(p.preserveUserId);
        }
      })
      .on('broadcast', { event: 'system:individual_reload' }, async (payload: any) => {
        const p = payload?.payload || {};
        const { data: authData } = await supabase.auth.getUser();
        const currentUserId = authData?.user?.id;

        if (
          (p.targetSessionId && p.targetSessionId === mySessionId) ||
          (p.targetUserId && p.targetUserId === currentUserId)
        ) {
          startReloadCountdown('Atualização individual solicitada pelo administrador');
        }
      })
      .on('broadcast', { event: 'system:individual_terminate' }, async (payload: any) => {
        const p = payload?.payload || {};
        const { data: authData } = await supabase.auth.getUser();
        const currentUserId = authData?.user?.id;

        if (
          (p.targetSessionId && p.targetSessionId === mySessionId) ||
          (p.targetUserId && p.targetUserId === currentUserId)
        ) {
          triggerTermination();
        }
      })
      .subscribe();

    presenceChannel.subscribe((status: string) => {
      if (status === 'SUBSCRIBED') {
        sendHeartbeat({ force: true });
      }
    });

    // 3. Ouvir reconexão de rede (online) e retorno à aba (visibilitychange)
    const handleOnline = () => {
      // Reconexão de rede: sincroniza versão e presença imediatamente
      checkVersionAndSync({ force: true });
      sendHeartbeat({ force: true });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // Ao voltar à aba: sincronização leve respeitando deduplicação de foco (30s)
        checkVersionAndSync();
        sendHeartbeat();
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Heartbeat periódico a cada PRESENCE_HEARTBEAT_INTERVAL_MS (180s = 3 min) se a aba estiver visível
    const heartbeatInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        sendHeartbeat();
      }
    }, PRESENCE_HEARTBEAT_INTERVAL_MS);

    // Intervalo de segurança / fallback para checagem de versão (600s = 10 min) suspenso em abas ocultas
    const syncInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkVersionAndSync();
      }
    }, 600000);

    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearInterval(heartbeatInterval);
      clearInterval(syncInterval);
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      if (delayedCheckTimerRef.current) clearTimeout(delayedCheckTimerRef.current);
      supabase.removeChannel(systemChannel);
      supabase.removeChannel(presenceChannel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
              Sua sessão foi encerrada pelo administrador por motivo de manutenção ou segurança.
            </p>
            <p className="text-xs text-amber-400 mt-3 font-medium">
              Redirecionando para tela de login...
            </p>
          </div>
        </div>
      </div>
    );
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
                    setReloadNotice((prev) => ({ ...prev, isDelayed: true }));
                    return;
                  }
                  triggerReload();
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
    );
  }

  return null;
}
