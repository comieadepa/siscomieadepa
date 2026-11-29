import { NextRequest, NextResponse } from 'next/server';
import { getSystemControlState, isSessionBlocked } from '@/lib/system-session-control';
import { createServerClient } from '@/lib/supabase-server';

export const dynamic = 'force-dynamic';

/**
 * Endpoint público de verificação leve da versão do sistema.
 * Agora suporta checagem individual por session_id.
 */
export async function GET(request: NextRequest) {
  try {
    const sessionId = request.nextUrl.searchParams.get('session_id') || undefined;
    const state = await getSystemControlState();

    let isBlocked = false;
    let individualReload = false;

    if (sessionId) {
      isBlocked = await isSessionBlocked(sessionId);

      // Checa se há comando de reload individual pendente
      const supabase = createServerClient();
      const { data: cmdReload } = await supabase
        .from('rate_limit_buckets')
        .select('key')
        .eq('key', `cmd_reload_sess:${sessionId}`)
        .maybeSingle();

      if (cmdReload) {
        individualReload = true;
        // Consome comando de reload pendente
        await supabase.from('rate_limit_buckets').delete().eq('key', `cmd_reload_sess:${sessionId}`);
      }
    }

    return NextResponse.json({
      version: state.version,
      forceReloadAt: state.forceReloadAt,
      terminateSessionsAt: state.terminateSessionsAt,
      preserveUserId: state.preserveUserId,
      isBlocked,
      individualReload,
    });
  } catch (err: any) {
    return NextResponse.json(
      { version: 1, forceReloadAt: null, terminateSessionsAt: null, isBlocked: false, individualReload: false },
      { status: 200 }
    );
  }
}
