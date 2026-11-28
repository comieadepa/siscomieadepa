import { NextRequest, NextResponse } from 'next/server';
import { requireEventoPermission } from '@/lib/evento-guard';
import { getCpfSearchVariants } from '@/lib/cpf';

function isUUID(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventoId: string }> }
) {
  const { eventoId } = await params;
  const { searchParams } = new URL(request.url);
  const modo = (searchParams.get('modo') || '').trim();
  const areaGuard = modo === 'refeitorio' ? 'refeitorio' : 'checkin';
  const guard = await requireEventoPermission(request, eventoId, areaGuard);
  if (!guard.ok) return guard.response;

  const q = (searchParams.get('q') || '').trim();

  if (!q || q.length < 3) {
    return NextResponse.json({ ok: true, inscricoes: [] });
  }

  const supabase = guard.ctx.supabaseAdmin;

  // 1. Identificar possíveis membros vinculados (por CPF ou matrícula)
  const digitsOnly = q.replace(/\D/g, '');
  const candidateMemberIds = new Set<string>();

  // Se tem dígitos, busca em members por cpf ou matrícula
  if (digitsOnly.length >= 3) {
    const { data: mems } = await supabase
      .from('members')
      .select('id')
      .or(`cpf.ilike.%${digitsOnly}%,matricula.ilike.%${digitsOnly}%`)
      .limit(20);

    if (mems) {
      for (const m of mems) {
        if (m.id) candidateMemberIds.add(m.id);
      }
    }
  }

  // Se o termo pode ser token de credencial ou unique_id
  if (q.length >= 6) {
    const { data: memByUnique } = await supabase
      .from('members')
      .select('id')
      .eq('unique_id', q)
      .limit(5);

    if (memByUnique) {
      for (const m of memByUnique) {
        if (m.id) candidateMemberIds.add(m.id);
      }
    }

    const { data: qrTokens } = await supabase
      .from('credencial_qr_tokens')
      .select('ministro_id')
      .eq('token', q)
      .limit(5);

    if (qrTokens) {
      for (const qr of qrTokens) {
        if (qr.ministro_id) candidateMemberIds.add(qr.ministro_id);
      }
    }
  }

  // 2. Montar filtros OR na tabela evento_inscricoes
  const orClauses: string[] = [
    `nome_inscrito.ilike.%${q}%`,
    `email.ilike.%${q}%`,
    `qr_code.eq.${q}`
  ];

  if (isUUID(q)) {
    orClauses.push(`id.eq.${q}`);
  }

  const cpfVariants = getCpfSearchVariants(q);
  for (const v of cpfVariants) {
    if (v.replace(/\D/g, '').length >= 3 || v.length >= 3) {
      orClauses.push(`cpf.ilike.%${v}%`);
    }
  }

  if (candidateMemberIds.size > 0) {
    const idList = Array.from(candidateMemberIds).join(',');
    orClauses.push(`ministro_id.in.(${idList})`);
  }

  // 3. Executar consulta filtrada apenas para inscrições válidas (pago ou isento) do evento
  const { data: rows, error } = await supabase
    .from('evento_inscricoes')
    .select(`
      id, evento_id, ministro_id, nome_inscrito, cpf, email, telefone, whatsapp,
      supervisao_id, campo_id, status_pagamento, checkin_realizado, checkin_at,
      qr_code, tipo_inscricao, valor_final, valor_pago, alimentacao, hospedagem,
      refeicoes_total, refeicoes_utilizadas, quantidade_refeicoes_saldo,
      ministro_snapshot, created_at
    `)
    .eq('evento_id', eventoId)
    .in('status_pagamento', ['pago', 'isento'])
    .or(orClauses.join(','))
    .order('created_at', { ascending: false })
    .limit(25);

  if (error) {
    console.error('Erro na busca manual de participantes:', error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  // 4. Prevenir duplicatas de exibição priorizando a inscrição mais recente efetivada
  const uniqueByCpf = new Map<string, any>();
  const results: any[] = [];

  for (const row of rows || []) {
    const rawCpf = row.cpf || row.ministro_snapshot?.cpf;
    const cleanKey = rawCpf ? String(rawCpf).replace(/\D/g, '') : null;

    if (cleanKey && cleanKey.length >= 11) {
      if (!uniqueByCpf.has(cleanKey)) {
        uniqueByCpf.set(cleanKey, row);
        results.push(row);
      }
    } else {
      results.push(row);
    }
  }

  // 5. Enriquecer com foto_url do cadastro vinculado em members se existir
  const ministroIdsToFetch = results
    .map(r => r.ministro_id || r.ministro_snapshot?.ministro_id)
    .filter(Boolean);

  let fotoMap = new Map<string, string>();
  if (ministroIdsToFetch.length > 0) {
    const { data: membersData } = await supabase
      .from('members')
      .select('id, foto_url')
      .in('id', ministroIdsToFetch);

    if (membersData) {
      for (const m of membersData) {
        if (m.foto_url) {
          fotoMap.set(m.id, m.foto_url);
        }
      }
    }
  }

  const finalResults = results.map(r => {
    const mId = r.ministro_id || r.ministro_snapshot?.ministro_id;
    const foto = (mId && fotoMap.get(mId)) || null;
    return {
      ...r,
      foto_url: foto,
    };
  });

  return NextResponse.json({
    ok: true,
    inscricoes: finalResults,
  });
}
