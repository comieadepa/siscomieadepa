import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { requireModuleAccess } from '@/lib/auth/require-auth';
import {
  normalizarCpfDigitos,
  preservarVinculoConsagracaoEmCustomFields,
  variantesCpfBusca,
} from '@/lib/consagracao-homologacao';

export async function POST(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null as any);
  const rows = Array.isArray(body?.rows) ? body.rows : null;
  const mode = body?.mode === 'insert' ? 'insert' : 'upsert';
  const onConflict = typeof body?.onConflict === 'string' ? body.onConflict : 'cpf';

  if (!rows || rows.length === 0) {
    return NextResponse.json({ error: 'Payload invalido.' }, { status: 400 });
  }

  // Normaliza CPF (somente 11 dígitos) e matricula vazia -> null (geração atômica no banco)
  const sanitizedRows: Record<string, any>[] = rows.map((row: Record<string, any>) => {
    const next = { ...row };
    if ('cpf' in next) {
      next.cpf = normalizarCpfDigitos(next.cpf);
    }
    if ('matricula' in next && typeof next.matricula === 'string' && !next.matricula.trim()) {
      next.matricula = null;
    }
    return next;
  });

  const supabase = createServerClient();

  if (mode === 'insert') {
    const { error } = await supabase.from('members').insert(sanitizedRows as any);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ inserted: sanitizedRows.length });
  }

  // Modo upsert por CPF: particiona existentes vs novos no servidor para:
  // 1) Compatibilidade com o trigger BEFORE INSERT de proteção contra duplicidade de CPF
  // 2) Preservar matrícula, unique_id e vínculos de consagração em custom_fields nos registros atualizados
  if (onConflict === 'cpf') {
    const variantes = Array.from(
      new Set(sanitizedRows.flatMap((r) => variantesCpfBusca(r.cpf)))
    );

    const existingByCpf = new Map<string, any>();
    const chunkSize = 100;
    for (let i = 0; i < variantes.length; i += chunkSize) {
      const chunk = variantes.slice(i, i + chunkSize);
      const { data: found, error: findErr } = await supabase
        .from('members')
        .select('id, cpf, matricula, unique_id, custom_fields')
        .in('cpf', chunk);

      if (findErr) {
        return NextResponse.json({ error: findErr.message }, { status: 500 });
      }
      for (const m of found || []) {
        const key = normalizarCpfDigitos(m.cpf);
        if (key && !existingByCpf.has(key)) {
          existingByCpf.set(key, m);
        }
      }
    }

    const toInsert: Record<string, any>[] = [];
    const seenNewCpfs = new Set<string>();
    let updatedCount = 0;

    for (const row of sanitizedRows) {
      const cpfKey = normalizarCpfDigitos(row.cpf);
      const existing = cpfKey ? existingByCpf.get(cpfKey) : null;

      if (existing) {
        const updatePayload: Record<string, any> = {
          ...row,
          matricula: row.matricula || existing.matricula || null,
          unique_id: row.unique_id || existing.unique_id || null,
          custom_fields: preservarVinculoConsagracaoEmCustomFields(
            existing.custom_fields as Record<string, any> | null,
            row.custom_fields as Record<string, any> | null
          ),
          updated_at: new Date().toISOString(),
        };
        delete updatePayload.id;

        const { error: updErr } = await supabase
          .from('members')
          .update(updatePayload as any)
          .eq('id', existing.id);

        if (updErr) {
          return NextResponse.json({ error: updErr.message }, { status: 500 });
        }
        updatedCount += 1;
      } else {
        // Evita duplicidade dentro do próprio lote importado
        if (cpfKey) {
          if (seenNewCpfs.has(cpfKey)) continue;
          seenNewCpfs.add(cpfKey);
        }
        toInsert.push(row);
      }
    }

    if (toInsert.length > 0) {
      const { error: insErr } = await supabase.from('members').insert(toInsert as any);
      if (insErr) {
        return NextResponse.json({ error: insErr.message }, { status: 500 });
      }
    }

    return NextResponse.json({
      inserted: toInsert.length + updatedCount,
      created: toInsert.length,
      updated: updatedCount,
    });
  }

  const { error } = await supabase
    .from('members')
    .upsert(sanitizedRows as any, { onConflict, ignoreDuplicates: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ inserted: sanitizedRows.length });
}
