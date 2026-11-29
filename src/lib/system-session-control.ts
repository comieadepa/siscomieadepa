import { createServerClient } from '@/lib/supabase-server'
import { REALTIME_SYSTEM_CHANNEL } from '@/lib/system-session-constants'

export interface SystemControlState {
  version: number
  forceReloadAt: string | null
  reloadReason: string | null
  terminateSessionsAt: string | null
  preserveUserId: string | null
  updatedBy: string
  updatedAt: string
}

export { REALTIME_SYSTEM_CHANNEL }

/**
 * Verifica se a sessão do usuário está válida de acordo com o timestamp de corte global.
 * Retorna false se o usuário não for o administrador preservado e a sessão for anterior ao corte.
 */
export function isUserSessionValid(params: {
  userId: string
  userCreatedAt?: string | null
  lastSignInAt?: string | null
  systemState: SystemControlState
}): boolean {
  const { userId, lastSignInAt, systemState } = params

  if (!systemState.terminateSessionsAt) {
    return true
  }

  // O administrador executor do comando de encerramento é sempre preservado
  if (systemState.preserveUserId && systemState.preserveUserId === userId) {
    return true
  }

  // Se houve comando de corte e o último login do usuário for anterior ao corte
  if (lastSignInAt) {
    const signInTime = new Date(lastSignInAt).getTime()
    const cutoffTime = new Date(systemState.terminateSessionsAt).getTime()
    if (signInTime < cutoffTime) {
      return false
    }
  } else {
    // Se não tiver registro de login mas houver corte ativo, exige nova autenticação
    return false
  }

  return true
}
export async function getSystemControlState(): Promise<SystemControlState> {
  try {
    const supabase = createServerClient()
    const { data, error } = await supabase
      .from('rate_limit_buckets')
      .select('key, tokens, last_refill')
      .like('key', 'sys_ctrl:%')

    if (error || !data || data.length === 0) {
      return {
        version: 1,
        forceReloadAt: null,
        reloadReason: null,
        terminateSessionsAt: null,
        preserveUserId: null,
        updatedBy: 'sistema',
        updatedAt: new Date().toISOString(),
      }
    }

    const map = new Map<string, { tokens: number; last_refill: string }>()
    for (const row of data) {
      map.set(row.key, { tokens: Number(row.tokens) || 0, last_refill: row.last_refill })
    }

    const versionRow = map.get('sys_ctrl:version')
    const forceReloadRow = map.get('sys_ctrl:force_reload')
    const terminateRow = map.get('sys_ctrl:terminate_sessions')
    const metaRow = map.get('sys_ctrl:meta')

    let reloadReason: string | null = null
    let preserveUserId: string | null = null
    let updatedBy = 'sistema'

    if (metaRow && metaRow.last_refill) {
      try {
        const parts = metaRow.last_refill.split(';')
        for (const p of parts) {
          const [k, v] = p.split('=')
          if (k === 'by') updatedBy = decodeURIComponent(v || '')
          if (k === 'reason') reloadReason = decodeURIComponent(v || '')
          if (k === 'preserve') preserveUserId = decodeURIComponent(v || '')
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
    }
  } catch (err) {
    console.error('Erro ao ler estado de controle:', err)
    return {
      version: 1,
      forceReloadAt: null,
      reloadReason: null,
      terminateSessionsAt: null,
      preserveUserId: null,
      updatedBy: 'sistema',
      updatedAt: new Date().toISOString(),
    }
  }
}

/**
 * Atualiza o estado para forçar reload geral
 */
export async function setForceReloadCommand(params: {
  reason?: string
  adminEmail: string
  adminId: string
}): Promise<SystemControlState> {
  const supabase = createServerClient()
  const currentState = await getSystemControlState()
  const nextVersion = currentState.version + 1
  const now = new Date().toISOString()
  const reason = params.reason || 'Atualização de versão do sistema'

  const metaStr = `by=${encodeURIComponent(params.adminEmail)};reason=${encodeURIComponent(reason)}`

  // Atualiza versão, force_reload e meta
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
  ])

  // Disparar broadcast Realtime no canal global
  try {
    const channel = supabase.channel(REALTIME_SYSTEM_CHANNEL)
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
          })
          setTimeout(async () => {
            await supabase.removeChannel(channel)
            resolve()
          }, 400)
        } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') {
          resolve()
        }
      })
    })
  } catch (realtimeErr) {
    console.warn('Erro ao emitir broadcast Realtime (fallback persistido em banco):', realtimeErr)
  }

  return {
    version: nextVersion,
    forceReloadAt: now,
    reloadReason: reason,
    terminateSessionsAt: currentState.terminateSessionsAt,
    preserveUserId: currentState.preserveUserId,
    updatedBy: params.adminEmail,
    updatedAt: now,
  }
}

/**
 * Atualiza o estado para encerrar todas as sessões (exceto a do administrador solicitante)
 */
export async function setTerminateSessionsCommand(params: {
  adminEmail: string
  adminId: string
}): Promise<SystemControlState> {
  const supabase = createServerClient()
  const currentState = await getSystemControlState()
  const nextVersion = currentState.version + 1
  const now = new Date().toISOString()

  const metaStr = `by=${encodeURIComponent(params.adminEmail)};preserve=${encodeURIComponent(params.adminId)}`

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
  ])

  // Disparar broadcast Realtime para deslogar imediatamente as abas ativas
  try {
    const channel = supabase.channel(REALTIME_SYSTEM_CHANNEL)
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
          })
          setTimeout(async () => {
            await supabase.removeChannel(channel)
            resolve()
          }, 400)
        } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') {
          resolve()
        }
      })
    })
  } catch (realtimeErr) {
    console.warn('Erro ao emitir broadcast Realtime de logout:', realtimeErr)
  }

  return {
    version: nextVersion,
    forceReloadAt: currentState.forceReloadAt,
    reloadReason: currentState.reloadReason,
    terminateSessionsAt: now,
    preserveUserId: params.adminId,
    updatedBy: params.adminEmail,
    updatedAt: now,
  }
}
