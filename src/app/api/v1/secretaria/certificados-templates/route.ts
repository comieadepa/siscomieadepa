import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { requireModuleAccess } from '@/lib/auth/require-auth';

export async function GET(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  const supabase = createServerClient();
  const targetMinistryId = (auth.ctx as any).ministryId || auth.ctx.userId;
  let { data, error } = await supabase
    .from('certificados_templates')
    .select('template_key,name,template_data,is_active,created_at,updated_at')
    .eq('ministry_id', targetMinistryId)
    .order('updated_at', { ascending: false });

  if (!error && (!data || data.length === 0)) {
    const fallback = await supabase
      .from('certificados_templates')
      .select('template_key,name,template_data,is_active,created_at,updated_at')
      .order('updated_at', { ascending: false });
    data = fallback.data;
    error = fallback.error;
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const templates = (data ?? [])
    .map((row: any) => {
      const t = row?.template_data;
      if (!t) return null;
      return {
        ...t,
        id: t.id || row.template_key,
        nome: t.nome || row.name,
        ativo: row.is_active === true,
      };
    })
    .filter(Boolean);

  return NextResponse.json({ data: templates });
}
