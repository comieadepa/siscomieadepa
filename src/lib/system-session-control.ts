import { createServerClient } from '@/lib/supabase-server';
import { REALTIME_SYSTEM_CHANNEL, SESSION_ONLINE_TOLERANCE_MS, ActiveSessionData } from '@/lib/system-session-constants';

export interface SystemControlState {
  version: number;
  forceReloadAt: string | null;
  reloadReason: string | null;
  terminateSessionsAt: string | null;
  preserveUserId: string | null;
  updatedBy: string;
  updatedAt: string;
}

export { REALTIME_SYSTEM_CHANNEL };

/**
 * Lê o estado atual de controle de sessões e versão do sistema
 */
export async function getSystemControlState(): Promise<SystemControlState> {
  try {
    const supabase = createServerClient();
    const { data, error } = await supabase
      .from('rate_limit_buckets')
      .select('key, tokens, last_refill')
      .like('key', 'sys_ctrl:%');

    if (error || !data || data.length === 0) {
      return {
        version: 1,
        forceReloadAt: null,
        reloadReason: null,
        terminateSessionsAt: null,
        preserveUserId: null,
        updatedBy: 'sistema',
        updatedAt: new Date().toISOString(),
      };
    }

    const map = new Map<string, { tokens: number; last_refill: string }>();
    for (const row of data) {
      map.set(row.key, { tokens: Number(row.tokens) || 0, last_refill: row.last_refill });
    }

    const versionRow = map.get('sys_ctrl:version');
    const forceReloadRow = map.get('sys_ctrl:force_reload');
    const terminateRow = map.get('sys_ctrl:terminate_sessions');
    const metaRow = map.get('sys_ctrl:meta');

    let reloadReason: string | null = null;
    let preserveUserId: string | null = null;
    let updatedBy = 'sistema';

    if (metaRow && metaRow.last_refill) {
      try {
        const parts = metaRow.last_refill.split(';');
        for (const p of parts) {
          const [k, v] = p.split('=');
          if (k === 'by') updatedBy = decodeURIComponent(v || '');
          if (k === 'reason') reloadReason = decodeURIComponent(v || '');
          if (k === 'preserve') preserveUserId = decodeURIComponent(v || '');
        }
      } catch {
        // fallback silencioso
      }
    }

    return {
      version: versionRow ? versionRow.tokens : 1,
      forceReloadAt: forceReloadRow ? forceReloadRow.last_refill : null,
      reloadReason,
      terminateSessionsAt: terminateRow ? terminateRow.last_refill : null,
      preserveUserId,
      updatedBy,
      updatedAt: versionRow?.last_refill || new Date().toISOString(),
    };
  } catch (err) {
    console.error('Erro ao ler estado de controle:', err);
    return {
      version: 1,
      forceReloadAt: null,
      reloadReason: null,
      terminateSessionsAt: null,
      preserveUserId: null,
      updatedBy: 'sistema',
      updatedAt: new Date().toISOString(),
    };
  }
}

/**
 * Atualiza o estado para forçar reload geral
 */
export async function setForceReloadCommand(params: {
  reason?: string;
  adminEmail: string;
  adminId: string;
}): Promise<SystemControlState> {
  const supabase = createServerClient();
  const currentState = await getSystemControlState();
  const nextVersion = currentState.version + 1;
  const now = new Date().toISOString();
  const reason = params.reason || 'Atualização de versão do sistema';

  const metaStr = `by=${encodeURIComponent(params.adminEmail)};reason=${encodeURIComponent(reason)}`;

  await Promise.all([
    supabase.from('rate_limit_buckets').upsert({
      key: 'sys_ctrl:version',
      tokens: nextVersion,
      last_refill: now,
    }),
    supabase.from('rate_limit_buckets').upsert({
      key: 'sys_ctrl:force_reload',
      tokens: nextVersion,
      last_refill: now,
    }),
    supabase.from('rate_limit_buckets').upsert({
      key: 'sys_ctrl:meta',
      tokens: nextVersion,
      last_refill: metaStr,
    }),
  ]);

  try {
    const channel = supabase.channel(REALTIME_SYSTEM_CHANNEL);
    await new Promise<void>((resolve) => {
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.send({
            type: 'broadcast',
            event: 'system:force_reload',
            payload: {
              version: nextVersion,
              timestamp: now,
              reason,
              adminEmail: params.adminEmail,
            },
          });
          setTimeout(async () => {
            await supabase.removeChannel(channel);
            resolve();
          }, 400);
        } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') {
          resolve();
        }
      });
    });
  } catch (realtimeErr) {
    console.warn('Erro ao emitir broadcast Realtime (fallback persistido em banco):', realtimeErr);
  }

  return {
    version: nextVersion,
    forceReloadAt: now,
    reloadReason: reason,
    terminateSessionsAt: currentState.terminateSessionsAt,
    preserveUserId: currentState.preserveUserId,
    updatedBy: params.adminEmail,
    updatedAt: now,
  };
}

/**
 * Atualiza o estado para encerrar todas as sessões (exceto a do administrador solicitante)
 */
export async function setTerminateSessionsCommand(params: {
  adminEmail: string;
  adminId: string;
}): Promise<SystemControlState> {
  const supabase = createServerClient();
  const currentState = await getSystemControlState();
  const nextVersion = currentState.version + 1;
  const now = new Date().toISOString();

  const metaStr = `by=${encodeURIComponent(params.adminEmail)};preserve=${encodeURIComponent(params.adminId)}`;

  await Promise.all([
    supabase.from('rate_limit_buckets').upsert({
      key: 'sys_ctrl:version',
      tokens: nextVersion,
      last_refill: now,
    }),
    supabase.from('rate_limit_buckets').upsert({
      key: 'sys_ctrl:terminate_sessions',
      tokens: nextVersion,
      last_refill: now,
    }),
    supabase.from('rate_limit_buckets').upsert({
      key: 'sys_ctrl:meta',
      tokens: nextVersion,
      last_refill: metaStr,
    }),
  ]);

  try {
    const channel = supabase.channel(REALTIME_SYSTEM_CHANNEL);
    await new Promise<void>((resolve) => {
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.send({
            type: 'broadcast',
            event: 'system:terminate_sessions',
            payload: {
              version: nextVersion,
              timestamp: now,
              preserveUserId: params.adminId,
              adminEmail: params.adminEmail,
            },
          });
          setTimeout(async () => {
            await supabase.removeChannel(channel);
            resolve();
          }, 400);
        } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') {
          resolve();
        }
      });
    });
  } catch (realtimeErr) {
    console.warn('Erro ao emitir broadcast Realtime de logout:', realtimeErr);
  }

  return {
    version: nextVersion,
    forceReloadAt: currentState.forceReloadAt,
    reloadReason: currentState.reloadReason,
    terminateSessionsAt: now,
    preserveUserId: params.adminId,
    updatedBy: params.adminEmail,
    updatedAt: now,
  };
}

/**
 * Registra ou atualiza o heartbeat de uma sessão no banco persistente
 * Formato compacto delimitado por pipe (s|<sessId>|<userId>|<email>|<nome>|<role>|<device>|<browser>|<module>)
 * garantindo caber dentro do limite de 255 caracteres de rate_limit_buckets.key
 */
export async function upsertSessionHeartbeat(session: ActiveSessionData): Promise<void> {
  try {
    const supabase = createServerClient();
    const clean = (val: string | undefined | null, max: number) =>
      String(val || '').replace(/[|\n\r]/g, ' ').trim().slice(0, max);

    const sessId = clean(session.sessionId, 32);
    const userId = clean(session.userId, 36);
    const email = clean(session.userEmail, 45);
    const name = clean(session.userName, 35);
    const role = clean(session.role, 20);
    const device = clean(session.device, 25);
    const browser = clean(session.browser, 20);
    const mod = clean(session.currentModule, 20);

    const key = ['s', sessId, userId, email, name, role, device, browser, mod].join('|');

    await supabase.from('rate_limit_buckets').upsert({
      key,
      tokens: 1, // 1 = ativa
      last_refill: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Erro ao atualizar heartbeat de sessão:', err);
  }
}

/**
 * Consulta todas as sessões registradas nos rate_limit_buckets
 */
export async function getRegisteredSessions(): Promise<ActiveSessionData[]> {
  try {
    const supabase = createServerClient();
    const { data } = await supabase
      .from('rate_limit_buckets')
      .select('key, tokens, last_refill')
      .like('key', 's|%');

    if (!data) return [];

    const now = Date.now();
    const sessions: ActiveSessionData[] = [];

    for (const row of data) {
      try {
        const parts = row.key.split('|');
        if (parts.length >= 9) {
          const sessId = parts[1];
          const userId = parts[2];
          const email = parts[3];
          const name = parts[4];
          const role = parts[5];
          const device = parts[6];
          const browser = parts[7];
          const currentModule = parts[8];

          const lastActivityTime = new Date(row.last_refill).getTime();
          // Online se teve heartbeat na janela de tolerância (compatível com clientes em 60s ou 180s)
          const isOnline = row.tokens === 1 && now - lastActivityTime < (SESSION_ONLINE_TOLERANCE_MS || 300000);

          sessions.push({
            sessionId: sessId,
            userId,
            userEmail: email,
            userName: name,
            role,
            device,
            browser,
            currentModule,
            loginAt: row.last_refill,
            lastActivityAt: row.last_refill,
            isOnline,
          });
        }
      } catch {
        // ignora registro mal formatado
      }
    }

    return sessions;
  } catch (err) {
    console.error('Erro ao listar sessões registradas:', err);
    return [];
  }
}

/**
 * Força atualização de uma sessão individual específica ou de todas as sessões de um usuário
 */
export async function setIndividualReloadCommand(params: {
  targetSessionId?: string;
  targetUserId?: string;
  adminEmail: string;
}): Promise<void> {
  const supabase = createServerClient();
  const now = new Date().toISOString();

  // Persiste comando individual
  if (params.targetSessionId) {
    await supabase.from('rate_limit_buckets').upsert({
      key: `cmd_reload_sess:${params.targetSessionId}`,
      tokens: 1,
      last_refill: now,
    });
  }
  if (params.targetUserId) {
    await supabase.from('rate_limit_buckets').upsert({
      key: `cmd_reload_user:${params.targetUserId}`,
      tokens: 1,
      last_refill: now,
    });
  }

  // Emite evento Realtime direcionado
  try {
    const channel = supabase.channel(REALTIME_SYSTEM_CHANNEL);
    await new Promise<void>((resolve) => {
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.send({
            type: 'broadcast',
            event: 'system:individual_reload',
            payload: {
              targetSessionId: params.targetSessionId || null,
              targetUserId: params.targetUserId || null,
              timestamp: now,
              adminEmail: params.adminEmail,
            },
          });
          setTimeout(async () => {
            await supabase.removeChannel(channel);
            resolve();
          }, 400);
        } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') {
          resolve();
        }
      });
    });
  } catch (err) {
    console.warn('Erro ao disparar reload individual via Realtime:', err);
  }
}

/**
 * Encerra individualmente uma sessão específica ou todas as sessões de um usuário
 */
export async function setIndividualTerminateCommand(params: {
  targetSessionId?: string;
  targetUserId?: string;
  adminEmail: string;
}): Promise<void> {
  const supabase = createServerClient();
  const now = new Date().toISOString();

  if (params.targetSessionId) {
    await supabase.from('rate_limit_buckets').upsert({
      key: `blocked_sess:${params.targetSessionId}`,
      tokens: 0, // 0 = bloqueada
      last_refill: now,
    });
    // Remove também o heartbeat
    const { data: rows } = await supabase
      .from('rate_limit_buckets')
      .select('key')
      .like('key', `s|${params.targetSessionId}|%`);
    if (rows && rows.length > 0) {
      for (const r of rows) {
        await supabase.from('rate_limit_buckets').delete().eq('key', r.key);
      }
    }
  }

  if (params.targetUserId) {
    await supabase.from('rate_limit_buckets').upsert({
      key: `blocked_user:${params.targetUserId}`,
      tokens: 0,
      last_refill: now,
    });
  }

  try {
    const channel = supabase.channel(REALTIME_SYSTEM_CHANNEL);
    await new Promise<void>((resolve) => {
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.send({
            type: 'broadcast',
            event: 'system:individual_terminate',
            payload: {
              targetSessionId: params.targetSessionId || null,
              targetUserId: params.targetUserId || null,
              timestamp: now,
              adminEmail: params.adminEmail,
            },
          });
          setTimeout(async () => {
            await supabase.removeChannel(channel);
            resolve();
          }, 400);
        } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') {
          resolve();
        }
      });
    });
  } catch (err) {
    console.warn('Erro ao disparar encerramento individual via Realtime:', err);
  }
}

/**
 * Checa se uma sessão específica ou usuário foi bloqueado individualmente
 */
export async function isSessionBlocked(sessionId?: string, userId?: string): Promise<boolean> {
  try {
    const supabase = createServerClient();
    if (sessionId) {
      const { data: bSess } = await supabase
        .from('rate_limit_buckets')
        .select('key')
        .eq('key', `blocked_sess:${sessionId}`)
        .maybeSingle();
      if (bSess) return true;
    }

    if (userId) {
      const { data: bUser } = await supabase
        .from('rate_limit_buckets')
        .select('key')
        .eq('key', `blocked_user:${userId}`)
        .maybeSingle();
      if (bUser) return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Verifica se a sessão do usuário está válida de acordo com o timestamp de corte global e bloqueios individuais
 */
export function isUserSessionValid(params: {
  userId: string;
  userCreatedAt?: string | null;
  lastSignInAt?: string | null;
  systemState: SystemControlState;
}): boolean {
  const { userId, lastSignInAt, systemState } = params;

  if (!systemState.terminateSessionsAt) {
    return true;
  }

  if (systemState.preserveUserId && systemState.preserveUserId === userId) {
    return true;
  }

  if (lastSignInAt) {
    const signInTime = new Date(lastSignInAt).getTime();
    const cutoffTime = new Date(systemState.terminateSessionsAt).getTime();
    if (signInTime < cutoffTime) {
      return false;
    }
  } else {
    return false;
  }

  return true;
}
