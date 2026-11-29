import { NextRequest, NextResponse } from 'next/server';
import { upsertSessionHeartbeat } from '@/lib/system-session-control';
import { ActiveSessionData } from '@/lib/system-session-constants';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as ActiveSessionData | null;
    if (!body || !body.sessionId || !body.userId) {
      return NextResponse.json({ error: 'Dados de sessão inválidos' }, { status: 400 });
    }

    await upsertSessionHeartbeat(body);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Erro ao registrar heartbeat' }, { status: 500 });
  }
}
