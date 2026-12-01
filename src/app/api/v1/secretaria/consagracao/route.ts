import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { requireModuleAccess } from '@/lib/auth/require-auth';
import { logDB } from '@/lib/audit';
import {
  executarHomologacaoUnificada,
  normalizarCpfDigitos,
  variantesCpfBusca,
} from '@/lib/consagracao-homologacao';

const ALLOWED_STATUSES = new Set(['em_processo', 'deferir', 'indeferir', 'homologar']);

export async function GET(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const year = searchParams.get('year');
  const fieldsParam = searchParams.get('fields');
  const fields = fieldsParam
    ? fieldsParam.split(',').map((value) => value.trim()).filter(Boolean).join(',')
    : '*';

  const supabase = createServerClient();
  let query = supabase.from('consagracao_registros').select(fields).order('created_at', { ascending: false });

  if (year) {
    query = query.like('numero_processo', `%/${year}`);
  }

  if (id) {
    const { data, error } = await query.eq('id', id).maybeSingle();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ data });
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows = (data as any[]) || [];
  if (rows.length === 0) {
    return NextResponse.json({ data: [] });
  }

  // Recuperação segura e enriquecimento com celular original de members
  // 1. Prioridade: member_id vinculado
  // 2. Fallback: CPF normalizado com correspondência estrita e única
  try {
    const memberIds = Array.from(
      new Set(rows.map((r) => r.member_id).filter(Boolean))
    );
    const candidateCpfs = Array.from(
      new Set(
        rows
          .filter((r) => !r.member_id && r.cpf)
          .flatMap((r) => variantesCpfBusca(r.cpf))
      )
    );

    const memberPhoneMap = new Map<string, string | null>();
    const cpfPhoneMap = new Map<string, string | null>();
    const cpfCountMap = new Map<string, number>();

    const chunkSize = 100;
    for (let i = 0; i < memberIds.length; i += chunkSize) {
      const chunk = memberIds.slice(i, i + chunkSize);
      const { data: mData } = await supabase
        .from('members')
        .select('id, celular, phone')
        .in('id', chunk);

      if (mData) {
        for (const m of mData) {
          memberPhoneMap.set(m.id, m.celular || m.phone || null);
        }
      }
    }

    for (let i = 0; i < candidateCpfs.length; i += chunkSize) {
      const chunk = candidateCpfs.slice(i, i + chunkSize);
      const { data: mData } = await supabase
        .from('members')
        .select('id, cpf, celular, phone')
        .in('cpf', chunk);

      if (mData) {
        for (const m of mData) {
          const c = normalizarCpfDigitos(m.cpf);
          if (!c) continue;
          cpfCountMap.set(c, (cpfCountMap.get(c) || 0) + 1);
          cpfPhoneMap.set(c, m.celular || m.phone || null);
        }
      }
    }

    const enriched = rows.map((reg) => {
      let memberCelular: string | null = null;
      if (reg.member_id && memberPhoneMap.has(reg.member_id)) {
        memberCelular = memberPhoneMap.get(reg.member_id) || null;
      } else if (reg.cpf) {
        const c = normalizarCpfDigitos(reg.cpf);
        if (c && cpfCountMap.get(c) === 1) {
          memberCelular = cpfPhoneMap.get(c) || null;
        }
      }
      return {
        ...reg,
        member_celular: memberCelular,
      };
    });

    return NextResponse.json({ data: enriched });
  } catch (enrichError) {
    console.error('Erro ao enriquecer telefones de consagração:', enrichError);
    return NextResponse.json({ data: rows });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null as any);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Payload inválido.' }, { status: 400 });
  }

  // Bloquear criação ou importação CSV já marcada como Homologado (evita homologados órfãos)
  if (body.status_processo === 'homologar') {
    return NextResponse.json(
      {
        error:
          'Não é permitido cadastrar ou importar um processo diretamente como Homologado. Salve como Em Processo ou Deferido e execute a homologação pelo fluxo oficial (Processar → Homologar).',
        code: 'HOMOLOGACAO_DIRETA_BLOQUEADA',
      },
      { status: 400 }
    );
  }

  if (body.status_processo && !ALLOWED_STATUSES.has(String(body.status_processo))) {
    return NextResponse.json({ error: 'Status de processo inválido.' }, { status: 400 });
  }

  const insertPayload: Record<string, any> = {
    ...body,
    status_processo: body.status_processo || 'em_processo',
  };

  if (insertPayload.cpf) {
    insertPayload.cpf = normalizarCpfDigitos(insertPayload.cpf);
  }

  const supabase = createServerClient();

  if (!insertPayload.numero_processo) {
    const year = new Date().getFullYear();
    const { data: existing } = await supabase
      .from('consagracao_registros')
      .select('numero_processo')
      .like('numero_processo', `%/${year}`);

    let next = 1;
    if (existing && existing.length > 0) {
      const numeros = existing
        .map((item: any) => {
          const raw = String(item?.numero_processo || '');
          const base = raw.split('/')[0];
          const parsed = parseInt(base, 10);
          return Number.isFinite(parsed) ? parsed : 0;
        })
        .filter((value: number) => value > 0);
      next = (numeros.length ? Math.max(...numeros) : 0) + 1;
    }
    insertPayload.numero_processo = `${next}/${year}`;
  }

  const { data, error } = await supabase
    .from('consagracao_registros')
    .insert([insertPayload])
    .select('*')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null as any);
  const id = body?.id as string | undefined;
  if (!id) {
    return NextResponse.json({ error: 'Id inválido.' }, { status: 400 });
  }

  const updates = { ...body } as Record<string, any>;
  delete updates.id;

  const supabase = createServerClient();

  // 1. Buscar o registro atual do processo
  const { data: processRecord, error: fetchError } = await supabase
    .from('consagracao_registros')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (fetchError || !processRecord) {
    return NextResponse.json({ error: fetchError?.message || 'Processo não encontrado.' }, { status: 404 });
  }

  // 2. Bloquear QUALQUER alteração em processos já homologados
  if (processRecord.status_processo === 'homologar') {
    return NextResponse.json(
      { error: 'Processo já homologado. Nenhuma alteração é permitida.', code: 'JA_HOMOLOGADO' },
      { status: 409 }
    );
  }

  const statusProcesso = updates.status_processo as string | undefined;
  if (statusProcesso && !ALLOWED_STATUSES.has(statusProcesso)) {
    return NextResponse.json({ error: 'Status de processo inválido.' }, { status: 400 });
  }

  // Identifica se o PATCH veio do formulário de edição (com outros campos além de status_processo/updated_at)
  const nonStatusKeys = Object.keys(updates).filter(
    (k) => k !== 'status_processo' && k !== 'updated_at'
  );
  const isFormEdit = nonStatusKeys.length > 0;

  if ('cpf' in updates && updates.cpf) {
    updates.cpf = normalizarCpfDigitos(updates.cpf);
  }

  // 3. Impedir homologação direta via formulário de edição
  if (statusProcesso === 'homologar' && isFormEdit) {
    return NextResponse.json(
      {
        error:
          'A homologação não pode ser feita pela edição do cadastro. Salve os dados primeiro e utilize o botão Processar → Homologar.',
        code: 'HOMOLOGACAO_DIRETA_BLOQUEADA',
      },
      { status: 400 }
    );
  }

  // 4. Transição para HOMOLOGAR via engine atômica unificada
  if (statusProcesso === 'homologar') {
    const result = await executarHomologacaoUnificada({
      supabase,
      processoId: id,
      usuarioId: auth.ctx.user.id,
      usuarioEmail: auth.ctx.user.email || auth.ctx.user.id,
      modo: 'homologacao',
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          code: result.code,
          member_id: result.memberId,
          matricula: result.matricula,
        },
        { status: result.httpStatus }
      );
    }

    void logDB({
      userId: auth.ctx.user.id,
      userEmail: auth.ctx.user.email || undefined,
      acao: 'homologar_consagracao',
      modulo: 'secretaria',
      entidade: 'consagracao_registros',
      entidadeId: id,
      status: result.warnings.length > 0 ? 'aviso' : 'sucesso',
      descricao: `Processo ${processRecord.numero_processo || id} (${processRecord.nome}) homologado. Ministro ${result.acaoMembro} (Matrícula: ${result.matricula || '-'}).`,
      detalhes: {
        processo_id: id,
        member_id: result.memberId,
        matricula: result.matricula,
        acao_membro: result.acaoMembro,
        warnings: result.warnings,
      },
      request,
    });

    return NextResponse.json({
      data: result.updatedProcess,
      homologacao: {
        acao_membro: result.acaoMembro,
        member_id: result.memberId,
        matricula: result.matricula,
        unique_id: result.uniqueId,
        drive_folder_id: result.driveFolderId,
      },
      warnings: result.warnings,
    });
  }

  // 5. Demais transições de status (deferir, indeferir, em_processo) + atualização normal de campos
  const statusChanged = Boolean(statusProcesso && statusProcesso !== processRecord.status_processo);
  const updatePayload: Record<string, any> = {
    ...updates,
    updated_at: new Date().toISOString(),
  };

  const { data: updatedProcess, error: updateError } = await supabase
    .from('consagracao_registros')
    .update(updatePayload)
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  // Registrar histórico intermediário se houver ministro já vinculado (ex.: Progressão)
  // Nota: Deferido é aprovação intermediária — não cria nem altera cadastro em members.
  if (statusChanged && updatedProcess?.member_id) {
    const descMap: Record<string, string> = {
      deferir: `Processo de consagração ${updatedProcess.numero_processo || ''} deferido (aprovação intermediária).`.trim(),
      indeferir: `Processo de consagração ${updatedProcess.numero_processo || ''} indeferido.`.trim(),
      em_processo: `Processo de consagração ${updatedProcess.numero_processo || ''} retornado para Em Processo.`.trim(),
    };
    const descricao = descMap[statusProcesso || ''];
    if (descricao) {
      await supabase.from('member_history').insert({
        member_id: updatedProcess.member_id,
        tipo: 'consagracao',
        titulo:
          statusProcesso === 'deferir'
            ? 'Processo de Consagração Deferido'
            : statusProcesso === 'indeferir'
            ? 'Processo de Consagração Indeferido'
            : 'Processo Retornado para Em Processo',
        descricao,
        origem: 'consagracao',
        usuario_id: auth.ctx.user.id,
        usuario_nome: auth.ctx.user.email || auth.ctx.user.id,
        ocorrencia: new Date().toISOString().split('T')[0],
      } as any);
    }
  }

  return NextResponse.json({ data: updatedProcess });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireModuleAccess(request, 'secretaria');
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null as any);
  const id = body?.id as string | undefined;
  if (!id) {
    return NextResponse.json({ error: 'Id inválido.' }, { status: 400 });
  }

  const supabase = createServerClient();

  const { data: existing } = await supabase
    .from('consagracao_registros')
    .select('id, status_processo')
    .eq('id', id)
    .maybeSingle();

  if (existing?.status_processo === 'homologar') {
    return NextResponse.json(
      { error: 'Processo já homologado não pode ser excluído.' },
      { status: 400 }
    );
  }

  const { error } = await supabase.from('consagracao_registros').delete().eq('id', id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
