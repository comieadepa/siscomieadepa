import type { SupabaseClient } from '@supabase/supabase-js';
import { getOrCreateMemberFolder, listDocumentosDrive, getDriveClient } from '@/lib/google-drive';

export type TipoRegistroNormalizado = 'chegada' | 'progressao' | 'filiacao';
export type ModoHomologacao = 'homologacao' | 'regularizacao';

export interface HomologacaoRpcResponse {
  ok: boolean;
  http_status?: number;
  code?: string;
  error?: string;
  already_homologated?: boolean;
  idempotente?: boolean;
  ja_regularizado?: boolean;
  acao_membro?: 'criado' | 'atualizado' | 'nenhuma';
  processo_id?: string;
  tipo_registro?: TipoRegistroNormalizado;
  member_id?: string | null;
  matricula?: string | null;
  unique_id?: string | null;
  member_name?: string | null;
  cargo_ministerial?: string | null;
}

export interface ExecutarHomologacaoResult {
  ok: boolean;
  httpStatus: number;
  code?: string;
  error?: string;
  idempotente: boolean;
  acaoMembro: 'criado' | 'atualizado' | 'nenhuma';
  memberId: string | null;
  matricula: string | null;
  uniqueId: string | null;
  driveFolderId: string | null;
  warnings: string[];
  updatedProcess: Record<string, any> | null;
}

// ---------------------------------------------------------------------------
// Funções puras de domínio (espelho exato das regras SQL — 100% testáveis)
// ---------------------------------------------------------------------------

export function normalizarCpfDigitos(cpf: unknown): string | null {
  const digits = String(cpf ?? '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length < 11) return digits.padStart(11, '0');
  if (digits.length > 11) return digits.slice(0, 11);
  return digits;
}

export function variantesCpfBusca(cpf: unknown): string[] {
  const raw = String(cpf ?? '').trim();
  const norm = normalizarCpfDigitos(raw);
  const set = new Set<string>();
  if (raw) set.add(raw);
  if (norm) {
    set.add(norm);
    const semZeros = norm.replace(/^0+/, '');
    if (semZeros) set.add(semZeros);
    if (norm.length === 11) {
      set.add(`${norm.slice(0, 3)}.${norm.slice(3, 6)}.${norm.slice(6, 9)}-${norm.slice(9, 11)}`);
    }
  }
  return Array.from(set);
}

export function normalizarNomeComparacao(nome: unknown): string | null {
  const cleaned = String(nome ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  return cleaned || null;
}

const PREPOSICOES_NOME = new Set(['DA', 'DE', 'DO', 'DAS', 'DOS', 'E']);

export function nomesIdentidadeCompativel(nomeA: unknown, nomeB: unknown): boolean {
  const a = normalizarNomeComparacao(nomeA);
  const b = normalizarNomeComparacao(nomeB);
  if (!a || !b) return true;
  if (a === b) return true;

  const sigA = a.split(' ').filter((t) => t.length >= 2 && !PREPOSICOES_NOME.has(t));
  const sigB = b.split(' ').filter((t) => t.length >= 2 && !PREPOSICOES_NOME.has(t));

  if (sigA.length === 0 || sigB.length === 0) return true;

  const setB = new Set(sigB);
  let matches = 0;
  for (const tok of sigA) {
    if (setB.has(tok)) matches += 1;
  }

  const minLen = Math.min(sigA.length, sigB.length);
  if (minLen === 1) return matches === 1;

  return (sigA[0] === sigB[0] && matches >= 2) || (matches * 2 >= minLen && matches >= 2);
}

export function normalizarTipoRegistro(tipo: unknown): TipoRegistroNormalizado {
  const v = String(tipo ?? '').trim().toLowerCase();
  if (v === 'progressao' || v === 'existente' || v === 'ministro') return 'progressao';
  if (v === 'filiacao') return 'filiacao';
  return 'chegada';
}

export function cargoMinisterialRank(cargo: unknown): number {
  const c = String(cargo ?? '').trim().toUpperCase();
  if (['PASTOR', 'PASTOR ORDENADO', 'PR. PRESIDENTE', 'PRESIDENTE', 'VICE-PRESIDENTE'].includes(c)) return 4;
  if (c === 'EVANGELISTA CONSAGRADO') return 3;
  if (c === 'EVANGELISTA AUTORIZADO') return 2;
  if (c === 'EVANGELISTA') return 1;
  return 0;
}

export function resolverCargoMinisterial(
  cargoAtual: string | null | undefined,
  cargoPretendido: string | null | undefined
): string | null {
  const pretendido = String(cargoPretendido ?? '').trim().toUpperCase() || null;
  const atual = String(cargoAtual ?? '').trim() || null;
  if (!pretendido) return atual;
  if (!atual) return pretendido;
  return cargoMinisterialRank(pretendido) >= cargoMinisterialRank(atual) ? pretendido : atual;
}

export function gerarUniqueIdCanonica(uuid: string): string {
  return String(uuid).replace(/-/g, '').slice(0, 16).toUpperCase();
}

export function construirCamposConsagracao(
  cargoPretendido: string | null | undefined,
  dataConsagracao: string | null | undefined,
  localConsagracao: string | null | undefined
): Record<string, string | null> {
  const cargo = String(cargoPretendido ?? '').trim().toUpperCase();
  // Regra estrita: nunca inventar data ou categoria ausente
  const dataVal = String(dataConsagracao ?? '').trim() || null;
  const localVal = String(localConsagracao ?? '').trim() || null;

  if (!dataVal && !localVal) return {};

  const out: Record<string, string | null> = {};
  if (cargo === 'EVANGELISTA AUTORIZADO') {
    if (dataVal) out.ev_autorizado_data = dataVal;
    if (localVal) out.ev_autorizado_local = localVal;
  } else if (cargo === 'EVANGELISTA CONSAGRADO') {
    if (dataVal) out.ev_consagrado_data = dataVal;
    if (localVal) out.ev_consagrado_local = localVal;
  } else if (cargo === 'PASTOR' || cargo === 'PASTOR ORDENADO') {
    if (dataVal) out.orden_pastor_data = dataVal;
    if (localVal) out.orden_pastor_local = localVal;
  }
  return out;
}

export function construirCamposFiliacao(
  tipoRegistro: TipoRegistroNormalizado,
  proc: {
    origem_instituicao?: string | null;
    origem_cidade?: string | null;
    origem_uf?: string | null;
    origem_data_consagracao?: string | null;
  }
): { procedencia: string | null; procedencia_local: string | null; data_filiacao: string | null } {
  if (tipoRegistro !== 'filiacao') {
    return { procedencia: null, procedencia_local: null, data_filiacao: null };
  }
  const procedencia = String(proc.origem_instituicao ?? '').trim() || null;
  const cidade = String(proc.origem_cidade ?? '').trim();
  const uf = String(proc.origem_uf ?? '').trim();
  const procedencia_local = [cidade, uf].filter(Boolean).join(' / ') || null;
  const data_filiacao = String(proc.origem_data_consagracao ?? '').trim() || null;
  return { procedencia, procedencia_local, data_filiacao };
}

export function validarIdentidadeCandidatoEMembro(
  proc: {
    nome?: string | null;
    cpf?: string | null;
    data_nascimento?: string | null;
  },
  member: {
    id: string;
    name?: string | null;
    cpf?: string | null;
    matricula?: string | null;
    data_nascimento?: string | null;
    status?: string | null;
  }
): { ok: true } | { ok: false; code: string; error: string } {
  const statusLower = String(member.status ?? '').trim().toLowerCase();
  if (statusLower === 'deceased' || statusLower === 'falecido') {
    return {
      ok: false,
      code: 'CONFLITO_MINISTRO_FALECIDO',
      error: `O cadastro localizado (${member.name || '-'}, Matrícula: ${member.matricula || '-'}) consta como falecido.`,
    };
  }

  const cpfProc = normalizarCpfDigitos(proc.cpf);
  const cpfMem = normalizarCpfDigitos(member.cpf);
  if (cpfProc && cpfMem && cpfProc !== cpfMem) {
    return {
      ok: false,
      code: 'CONFLITO_IDENTIDADE_CPF',
      error: `Divergência de identidade: CPF do processo (${cpfProc}) difere do cadastro (${cpfMem}, Matrícula: ${member.matricula || '-'}).`,
    };
  }

  if (!nomesIdentidadeCompativel(proc.nome, member.name)) {
    return {
      ok: false,
      code: 'CONFLITO_IDENTIDADE_NOME',
      error: `Divergência de identidade: nome do processo ("${proc.nome || '-'}") incompatível com "${member.name || '-'}" (Matrícula: ${member.matricula || '-'}).`,
    };
  }

  const nascProc = String(proc.data_nascimento ?? '').slice(0, 10);
  const nascMem = String(member.data_nascimento ?? '').slice(0, 10);
  if (nascProc && nascMem && nascProc !== nascMem) {
    return {
      ok: false,
      code: 'CONFLITO_IDENTIDADE_NASCIMENTO',
      error: `Divergência de identidade: data de nascimento diverge (${nascProc} no processo vs ${nascMem} no cadastro de "${member.name || '-'}").`,
    };
  }

  return { ok: true };
}

export function preservarVinculoConsagracaoEmCustomFields(
  existingCustomFields: Record<string, any> | null | undefined,
  incomingCustomFields: Record<string, any> | null | undefined
): Record<string, any> {
  const existing = existingCustomFields && typeof existingCustomFields === 'object' ? existingCustomFields : {};
  const incoming = incomingCustomFields && typeof incomingCustomFields === 'object' ? incomingCustomFields : {};

  const merged: Record<string, any> = { ...incoming };

  if (existing.consagracao_processo_id && !merged.consagracao_processo_id) {
    merged.consagracao_processo_id = existing.consagracao_processo_id;
  }

  const existingList = Array.isArray(existing.consagracao_processos_ids)
    ? existing.consagracao_processos_ids
    : [];
  const incomingList = Array.isArray(merged.consagracao_processos_ids)
    ? merged.consagracao_processos_ids
    : [];

  const combinedSet = new Set<string>([
    ...existingList.map(String),
    ...incomingList.map(String),
    ...(merged.consagracao_processo_id ? [String(merged.consagracao_processo_id)] : []),
  ]);

  if (combinedSet.size > 0) {
    merged.consagracao_processos_ids = Array.from(combinedSet);
  }

  return merged;
}

// ---------------------------------------------------------------------------
// Sincronização pós-commit com Google Drive (preserva regras documentais)
// ---------------------------------------------------------------------------

async function sincronizarDocumentosDrivePosHomologacao(params: {
  supabase: SupabaseClient;
  processRecord: Record<string, any>;
  memberId: string;
  memberName: string;
  memberMatricula: string;
  usuarioId: string;
  usuarioEmail: string;
  modo: ModoHomologacao;
}): Promise<{ driveFolderId: string | null; warnings: string[] }> {
  const { supabase, processRecord, memberId, memberName, memberMatricula, usuarioId, usuarioEmail, modo } = params;
  const warnings: string[] = [];
  const processoId = String(processRecord.id);

  let ministerFolderId: string | null = null;

  try {
    ministerFolderId = await getOrCreateMemberFolder(memberId, memberName, memberMatricula);
  } catch (err: any) {
    warnings.push(`Pasta do ministro no Google Drive não pôde ser criada/localizada: ${err?.message || 'erro desconhecido'}`);
    return { driveFolderId: null, warnings };
  }

  if (ministerFolderId) {
    const { error: folderUpdateErr } = await supabase
      .from('consagracao_registros')
      .update({ drive_folder_id: ministerFolderId })
      .eq('id', processoId);

    if (folderUpdateErr) {
      warnings.push(`Falha ao gravar drive_folder_id no processo: ${folderUpdateErr.message}`);
    }
  }

  try {
    const { data: dbDocs } = await supabase
      .from('candidato_documentos')
      .select('*')
      .eq('candidato_id', processoId);

    const candidateYear =
      String(processRecord.data_processo || '').slice(0, 4) || String(new Date().getFullYear());

    const driveFiles = await listDocumentosDrive(
      'candidato_consagracao',
      processoId,
      processRecord.nome,
      processRecord.numero_processo || undefined,
      candidateYear
    ).catch((err: any) => {
      warnings.push(`Não foi possível listar documentos do candidato no Drive: ${err?.message || 'erro'}`);
      return [];
    });

    if (driveFiles.length > 0 && ministerFolderId) {
      const drive = getDriveClient();
      const processedFileIds = new Set<string>();

      for (const driveFile of driveFiles) {
        const driveFileId = driveFile.id;
        if (!driveFileId || processedFileIds.has(driveFileId)) continue;
        processedFileIds.add(driveFileId);

        const fileName = driveFile.name || '';
        const dbDoc = (dbDocs || []).find((d: any) => d.drive_file_id === driveFileId) || {};

        const tipoDoc = dbDoc.tipo_documento || fileName.match(/^\[([^\]]+)\]/)?.[1] || 'Outros';
        const cleanName = dbDoc.nome_arquivo || fileName.replace(/^\[[^\]]+\]\s*/, '') || fileName;

        // Mover arquivo no Google Drive preservando o mesmo drive_file_id
        try {
          const fileMeta = await drive.files.get({ fileId: driveFileId, fields: 'parents' });
          const currentParents = fileMeta.data.parents || [];
          if (!currentParents.includes(ministerFolderId)) {
            await drive.files.update({
              fileId: driveFileId,
              addParents: ministerFolderId,
              removeParents: currentParents.join(','),
              fields: 'id, parents',
            });
          }
        } catch (driveErr: any) {
          warnings.push(`Erro ao mover arquivo "${cleanName}" no Google Drive: ${driveErr?.message || 'erro'}`);
        }

        // Atualizar metadados na tabela candidato_documentos mantendo vínculo do processo
        const nowIso = new Date().toISOString();
        const { error: updateDocErr } = await supabase
          .from('candidato_documentos')
          .update({
            member_id: memberId,
            drive_folder_id: ministerFolderId,
            homologado_em: nowIso,
            homologado_por: usuarioId,
          })
          .eq('drive_file_id', driveFileId);

        if (updateDocErr) {
          warnings.push(`Falha ao atualizar vínculo do documento "${cleanName}": ${updateDocErr.message}`);
        }

        // Inserção idempotente no histórico (uq_member_history_dedup: member_id + origem + referencia_id)
        const originalBytes = dbDoc.arquivo_original_bytes || parseInt(driveFile.size || '0', 10) || 0;
        const optimizedBytes = dbDoc.arquivo_otimizado_bytes || originalBytes;
        const reduction = dbDoc.percentual_reducao || 0;

        let logDesc = `Documento [${tipoDoc}] "${cleanName}" vinculado a partir do processo de consagração.`;
        if (originalBytes && optimizedBytes && originalBytes > optimizedBytes) {
          logDesc += ` (PDF Otimizado: de ${(originalBytes / 1024).toFixed(1)} KB para ${(optimizedBytes / 1024).toFixed(1)} KB, -${reduction}%)`;
        }

        const { data: existsDocHist } = await supabase
          .from('member_history')
          .select('id')
          .eq('member_id', memberId)
          .eq('origem', 'consagracao')
          .eq('referencia_id', driveFileId)
          .maybeSingle();

        if (!existsDocHist) {
          const { error: docHistErr } = await supabase.from('member_history').insert({
            member_id: memberId,
            tipo: 'Documento adicionado',
            titulo: `Documento vinculado (${tipoDoc})`,
            descricao: logDesc,
            usuario_id: usuarioId,
            usuario_nome: usuarioEmail,
            ocorrencia: nowIso.split('T')[0],
            origem: 'consagracao',
            referencia_id: driveFileId,
          } as any);

          if (docHistErr && docHistErr.code !== '23505') {
            warnings.push(`Falha ao registrar histórico do documento "${cleanName}": ${docHistErr.message}`);
          }
        }
      }
    }

    // Registrar vínculo de pasta/documentação de forma idempotente
    const docRefId = `consagracao:${processoId}:documentacao`;
    const { data: existsLinkHist } = await supabase
      .from('member_history')
      .select('id')
      .eq('member_id', memberId)
      .eq('origem', 'consagracao')
      .eq('referencia_id', docRefId)
      .maybeSingle();

    if (!existsLinkHist && ministerFolderId) {
      const now = new Date();
      const suffix = modo === 'regularizacao' ? ' (Regularização)' : '';
      const processHistoryDesc =
        `Documentação do processo vinculada ao cadastro oficial do Ministro${suffix}.\n` +
        `- Data/Hora: ${now.toLocaleString('pt-BR')}\n` +
        `- Operador: ${usuarioEmail}\n` +
        `- Registro COMIEADEPA: ${memberMatricula || '—'}\n` +
        `- Pasta do Google Drive: ${ministerFolderId}`;

      const { error: linkHistErr } = await supabase.from('member_history').insert({
        member_id: memberId,
        tipo: 'consagracao',
        titulo: 'Documentação Vinculada (Consagração)',
        descricao: processHistoryDesc,
        origem: 'consagracao',
        referencia_id: docRefId,
        usuario_id: usuarioId,
        usuario_nome: usuarioEmail,
        ocorrencia: now.toISOString().split('T')[0],
      } as any);

      if (linkHistErr && linkHistErr.code !== '23505') {
        warnings.push(`Falha ao registrar histórico de vinculação documental: ${linkHistErr.message}`);
      }
    }
  } catch (err: any) {
    warnings.push(`Erro na sincronização documental pós-homologação: ${err?.message || 'erro desconhecido'}`);
  }

  return { driveFolderId: ministerFolderId, warnings };
}

// ---------------------------------------------------------------------------
// Serviço Unificado de Homologação (Normal + Regularização)
// ---------------------------------------------------------------------------

export async function executarHomologacaoUnificada(params: {
  supabase: SupabaseClient;
  processoId: string;
  usuarioId: string;
  usuarioEmail?: string | null;
  modo: ModoHomologacao;
  skipDriveSync?: boolean;
}): Promise<ExecutarHomologacaoResult> {
  const { supabase, processoId, usuarioId, modo, skipDriveSync = false } = params;
  const usuarioEmail = params.usuarioEmail || usuarioId;

  // 1. Execução ATÔMICA no banco via RPC (members + consagracao_registros + member_history)
  const { data: rpcRaw, error: rpcError } = await supabase.rpc('homologar_consagracao_atomica', {
    p_processo_id: processoId,
    p_usuario_id: usuarioId,
    p_usuario_email: usuarioEmail,
    p_modo: modo,
  });

  if (rpcError) {
    const errMsgLower = String(rpcError.message || '').toLowerCase();
    const isMissingFn =
      rpcError.code === 'PGRST202' ||
      rpcError.code === '42883' ||
      errMsgLower.includes('could not find the function') ||
      errMsgLower.includes('does not exist');

    return {
      ok: false,
      httpStatus: isMissingFn ? 503 : 500,
      code: isMissingFn ? 'MIGRATION_PENDENTE' : 'ERRO_RPC_HOMOLOGACAO',
      error: isMissingFn
        ? 'Função transacional homologar_consagracao_atomica não instalada no banco. Aplique a migration 20261201120000_consagracao_homologacao_atomica.sql antes de homologar.'
        : `Erro transacional ao homologar processo: ${rpcError.message}`,
      idempotente: false,
      acaoMembro: 'nenhuma',
      memberId: null,
      matricula: null,
      uniqueId: null,
      driveFolderId: null,
      warnings: [],
      updatedProcess: null,
    };
  }

  const rpc = (rpcRaw || {}) as HomologacaoRpcResponse;

  if (!rpc.ok) {
    return {
      ok: false,
      httpStatus: rpc.http_status || 400,
      code: rpc.code || 'HOMOLOGACAO_RECUSADA',
      error: rpc.error || 'Não foi possível homologar o processo.',
      idempotente: Boolean(rpc.already_homologated),
      acaoMembro: 'nenhuma',
      memberId: rpc.member_id || null,
      matricula: rpc.matricula || null,
      uniqueId: null,
      driveFolderId: null,
      warnings: [],
      updatedProcess: null,
    };
  }

  // 2. Buscar processo já commitado para retorno e sincronização documental
  const { data: committedProc } = await supabase
    .from('consagracao_registros')
    .select('*')
    .eq('id', processoId)
    .maybeSingle();

  let driveFolderId: string | null = committedProc?.drive_folder_id || null;
  let warnings: string[] = [];

  // 3. Sincronização documental externa (Google Drive) após commit atômico no BD
  if (!skipDriveSync && !rpc.idempotente && committedProc && rpc.member_id) {
    const driveSync = await sincronizarDocumentosDrivePosHomologacao({
      supabase,
      processRecord: committedProc,
      memberId: rpc.member_id,
      memberName: rpc.member_name || committedProc.nome || 'Ministro',
      memberMatricula: rpc.matricula || committedProc.matricula || '',
      usuarioId,
      usuarioEmail,
      modo,
    });
    driveFolderId = driveSync.driveFolderId || driveFolderId;
    warnings = driveSync.warnings;
  }

  // Releitura final se drive_folder_id foi atualizado
  let finalProc = committedProc;
  if (driveFolderId && committedProc && committedProc.drive_folder_id !== driveFolderId) {
    finalProc = { ...committedProc, drive_folder_id: driveFolderId };
  }

  return {
    ok: true,
    httpStatus: 200,
    idempotente: Boolean(rpc.idempotente),
    acaoMembro: rpc.acao_membro || 'nenhuma',
    memberId: rpc.member_id || null,
    matricula: rpc.matricula || null,
    uniqueId: rpc.unique_id || null,
    driveFolderId,
    warnings,
    updatedProcess: finalProc || null,
  };
}

// ---------------------------------------------------------------------------
// Pré-visualização de Regularização de Homologados Órfãos (com CPF normalizado)
// ---------------------------------------------------------------------------

export interface DivergenciaRegularizacao {
  campo: string;
  processo: string;
  ministro: string;
  bloqueante: boolean;
}

export async function listarElegiveisRegularizacao(supabase: SupabaseClient) {
  const { data: homologados, error } = await supabase
    .from('consagracao_registros')
    .select('id, numero_processo, nome, cpf, tipo_registro, categoria_registro, cargo_pretendido, data_nascimento, data_processo, member_id, matricula, homologado_em')
    .eq('status_processo', 'homologar')
    .order('numero_processo', { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  const rows = homologados || [];
  if (rows.length === 0) return [];

  // Coletar todas as variações possíveis de CPF + member_ids já vinculados
  const cpfVariantes = new Set<string>();
  const linkedMemberIds = new Set<string>();
  for (const r of rows) {
    if (r.member_id) linkedMemberIds.add(String(r.member_id));
    for (const v of variantesCpfBusca(r.cpf)) {
      cpfVariantes.add(v);
    }
  }

  const existingMembersMap = new Map<string, any>();
  const chunkSize = 100;

  const linkedIdsList = Array.from(linkedMemberIds);
  for (let i = 0; i < linkedIdsList.length; i += chunkSize) {
    const chunk = linkedIdsList.slice(i, i + chunkSize);
    const { data } = await supabase
      .from('members')
      .select('id, name, cpf, matricula, data_nascimento, status, cargo_ministerial')
      .in('id', chunk);
    for (const m of data || []) existingMembersMap.set(m.id, m);
  }

  const variantesList = Array.from(cpfVariantes);
  for (let i = 0; i < variantesList.length; i += chunkSize) {
    const chunk = variantesList.slice(i, i + chunkSize);
    const { data } = await supabase
      .from('members')
      .select('id, name, cpf, matricula, data_nascimento, status, cargo_ministerial')
      .in('cpf', chunk);
    for (const m of data || []) existingMembersMap.set(m.id, m);
  }

  const allMatchedMembers = Array.from(existingMembersMap.values());
  const membersByCpfNorm = new Map<string, any[]>();
  for (const m of allMatchedMembers) {
    const c = normalizarCpfDigitos(m.cpf);
    if (!c) continue;
    if (!membersByCpfNorm.has(c)) membersByCpfNorm.set(c, []);
    membersByCpfNorm.get(c)!.push(m);
  }

  // Buscar histórico ministerial dos membros encontrados para detectar histórico ausente/incompleto
  const historyByMemberId = new Map<string, any[]>();
  const allMemberIds = allMatchedMembers.map((m) => m.id);
  for (let i = 0; i < allMemberIds.length; i += chunkSize) {
    const chunk = allMemberIds.slice(i, i + chunkSize);
    const { data: histRows } = await supabase
      .from('member_history')
      .select('id, member_id, tipo, titulo, origem, referencia_id, descricao')
      .in('member_id', chunk);
    for (const h of histRows || []) {
      const mid = String(h.member_id);
      if (!historyByMemberId.has(mid)) historyByMemberId.set(mid, []);
      historyByMemberId.get(mid)!.push(h);
    }
  }

  const elegiveisIds = rows.map((r) => r.id);
  const docsCount: Record<string, number> = {};
  for (let i = 0; i < elegiveisIds.length; i += chunkSize) {
    const chunk = elegiveisIds.slice(i, i + chunkSize);
    const { data: dbDocs } = await supabase
      .from('candidato_documentos')
      .select('candidato_id')
      .in('candidato_id', chunk);

    for (const doc of dbDocs || []) {
      const cid = String(doc.candidato_id);
      docsCount[cid] = (docsCount[cid] || 0) + 1;
    }
  }

  const mapped = rows.map((r) => {
    const cpfNorm = normalizarCpfDigitos(r.cpf);
    const cpfMatches = cpfNorm ? membersByCpfNorm.get(cpfNorm) || [] : [];
    const linkedMember = r.member_id ? existingMembersMap.get(String(r.member_id)) || null : null;

    let ministroExistente: any = linkedMember;
    let conflitoIdentidade: string | null = null;

    if (!ministroExistente) {
      if (cpfMatches.length > 1) {
        conflitoIdentidade = `Múltiplos cadastros em ministros com o mesmo CPF (${cpfNorm}).`;
      } else if (cpfMatches.length === 1) {
        ministroExistente = cpfMatches[0];
      } else if (normalizarTipoRegistro(r.tipo_registro) === 'progressao') {
        conflitoIdentidade = 'Processo de progressão exige um ministro previamente cadastrado na Secretaria.';
      }
    }

    const divergencias: DivergenciaRegularizacao[] = [];
    if (ministroExistente) {
      const check = validarIdentidadeCandidatoEMembro(r, ministroExistente);
      if (!check.ok) {
        conflitoIdentidade = check.error;
      }

      const cpfMemNorm = normalizarCpfDigitos(ministroExistente.cpf);
      if (cpfNorm && cpfMemNorm && cpfNorm !== cpfMemNorm) {
        divergencias.push({
          campo: 'CPF',
          processo: String(r.cpf || '—'),
          ministro: String(ministroExistente.cpf || '—'),
          bloqueante: true,
        });
      }
      if (!nomesIdentidadeCompativel(r.nome, ministroExistente.name)) {
        divergencias.push({
          campo: 'Nome',
          processo: String(r.nome || '—'),
          ministro: String(ministroExistente.name || '—'),
          bloqueante: true,
        });
      }
      const nascProc = String(r.data_nascimento || '').slice(0, 10);
      const nascMem = String(ministroExistente.data_nascimento || '').slice(0, 10);
      if (nascProc && nascMem && nascProc !== nascMem) {
        divergencias.push({
          campo: 'Data de Nascimento',
          processo: nascProc,
          ministro: nascMem,
          bloqueante: true,
        });
      }

      const matProc = String(r.matricula || '').trim();
      const matMem = String(ministroExistente.matricula || '').trim();
      if (matMem && (!matProc || matProc !== matMem)) {
        divergencias.push({
          campo: 'Matrícula',
          processo: matProc || '(ausente)',
          ministro: matMem,
          bloqueante: false,
        });
      }
    }

    // Avaliar histórico ministerial
    let historicoStatus: 'completo' | 'incompleto' | 'ausente' = 'ausente';
    if (ministroExistente) {
      const mHist = historyByMemberId.get(String(ministroExistente.id)) || [];
      const consagEntries = mHist.filter(
        (h) =>
          h.referencia_id === `consagracao:${r.id}:homologacao` ||
          h.referencia_id === `consagracao:${r.id}:regularizacao_assistida` ||
          h.tipo === 'Consagração' ||
          h.tipo === 'consagracao'
      );
      if (consagEntries.length === 0) {
        historicoStatus = 'ausente';
        divergencias.push({
          campo: 'Histórico',
          processo: 'Sem registro de homologação',
          ministro: 'Ausente em member_history',
          bloqueante: false,
        });
      } else if (
        consagEntries.some((h) => String(h.descricao || '').includes('Registro COMIEADEPA: —')) &&
        !mHist.some((h) => h.referencia_id === `consagracao:${r.id}:regularizacao_assistida`)
      ) {
        historicoStatus = 'incompleto';
        divergencias.push({
          campo: 'Histórico',
          processo: 'Registro COMIEADEPA: —',
          ministro: `Matrícula ${ministroExistente.matricula || '—'} sem complemento`,
          bloqueante: false,
        });
      } else {
        historicoStatus = 'completo';
      }
    }

    const isOrfao = !r.member_id;
    const precisaAjuste = isOrfao || divergencias.length > 0 || Boolean(conflitoIdentidade);
    const bloqueado = Boolean(conflitoIdentidade) || divergencias.some((d) => d.bloqueante);

    let acaoRecomendada = 'Regularizado';
    if (bloqueado) {
      acaoRecomendada = 'Bloqueado (Resolver divergência de identidade)';
    } else if (isOrfao && ministroExistente) {
      acaoRecomendada = 'Vincular Ministro e Atualizar';
    } else if (isOrfao) {
      acaoRecomendada = 'Criar Novo Ministro';
    } else if (divergencias.length > 0) {
      acaoRecomendada = 'Sincronizar Matrícula / Complementar Histórico';
    }

    return {
      ...r,
      possui_documentos: (docsCount[r.id] || 0) > 0,
      existe_ministro_mesmo_cpf: Boolean(ministroExistente),
      conflito_identidade: conflitoIdentidade,
      divergencias,
      historico_status: historicoStatus,
      bloqueado_lote: bloqueado,
      pode_regularizar_individual: !bloqueado && precisaAjuste,
      precisa_ajuste: precisaAjuste,
      ministro_existente_info: ministroExistente
        ? {
            id: ministroExistente.id,
            name: ministroExistente.name,
            cpf: ministroExistente.cpf,
            matricula: ministroExistente.matricula,
            data_nascimento: ministroExistente.data_nascimento,
            cargo_ministerial: ministroExistente.cargo_ministerial,
            status: ministroExistente.status,
          }
        : null,
      status_previsto: acaoRecomendada,
      acao_recomendada: acaoRecomendada,
    };
  });

  // Retorna apenas processos homologados que possuem alguma pendência ou divergência
  return mapped.filter((item) => item.precisa_ajuste);
}

export async function regularizarProcessoIndividualAssistido(params: {
  supabase: SupabaseClient;
  processoId: string;
  usuarioId: string;
  usuarioEmail?: string | null;
}) {
  const { supabase, processoId, usuarioId } = params;
  const usuarioEmail = params.usuarioEmail || usuarioId;

  const { data: proc, error: procErr } = await supabase
    .from('consagracao_registros')
    .select('*')
    .eq('id', processoId)
    .maybeSingle();

  if (procErr || !proc) {
    return {
      ok: false,
      httpStatus: 404,
      code: 'PROCESSO_NAO_ENCONTRADO',
      error: procErr?.message || 'Processo de consagração não encontrado.',
    };
  }

  if (proc.status_processo !== 'homologar') {
    return {
      ok: false,
      httpStatus: 400,
      code: 'NAO_ELEGIVEL_REGULARIZACAO',
      error: 'Apenas processos com status Homologado podem ser regularizados nesta aba. Processos Deferidos devem seguir Processar → Homologar.',
    };
  }

  // Caso 1: Homologado órfão (member_id IS NULL) -> usa a engine atômica completa
  if (!proc.member_id) {
    return executarHomologacaoUnificada({
      supabase,
      processoId,
      usuarioId,
      usuarioEmail,
      modo: 'regularizacao',
    });
  }

  // Caso 2: Homologado já vinculado -> valida identidade e sincroniza apenas matrícula do processo e histórico
  const { data: member, error: memErr } = await supabase
    .from('members')
    .select('id, name, cpf, matricula, data_nascimento, status, cargo_ministerial')
    .eq('id', proc.member_id)
    .maybeSingle();

  if (memErr || !member) {
    return {
      ok: false,
      httpStatus: 404,
      code: 'MINISTRO_VINCULADO_NAO_ENCONTRADO',
      error: 'O ministro vinculado ao processo não foi encontrado na tabela oficial.',
    };
  }

  const check = validarIdentidadeCandidatoEMembro(proc, member);
  if (!check.ok) {
    return {
      ok: false,
      httpStatus: 409,
      code: check.code,
      error: check.error,
    };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const matOficial = String(member.matricula || '').trim();
  const matProc = String(proc.matricula || '').trim();

  // Preserva integralmente os dados oficiais de `members`; atualiza apenas `consagracao_registros.matricula`
  if (matOficial && matProc !== matOficial) {
    const { error: updErr } = await supabase
      .from('consagracao_registros')
      .update({
        matricula: matOficial,
        updated_at: nowIso,
      })
      .eq('id', processoId);

    if (updErr) {
      return {
        ok: false,
        httpStatus: 500,
        code: 'ERRO_ATUALIZAR_PROCESSO',
        error: `Erro ao sincronizar matrícula no processo: ${updErr.message}`,
      };
    }
  }

  // Complementar histórico ministerial de forma idempotente
  const refAssistida = `consagracao:${processoId}:regularizacao_assistida`;
  const { data: existsHist } = await supabase
    .from('member_history')
    .select('id')
    .eq('member_id', member.id)
    .eq('origem', 'consagracao')
    .eq('referencia_id', refAssistida)
    .maybeSingle();

  if (!existsHist) {
    await supabase.from('member_history').insert({
      member_id: member.id,
      tipo: 'consagracao',
      titulo: 'Regularização Assistida de Processo',
      descricao:
        `Vínculo e matrícula do processo regularizados pela Secretaria.\n` +
        `• Número do Processo: ${proc.numero_processo || '—'}\n` +
        `• Registro COMIEADEPA: ${matOficial || '—'}\n` +
        `• Operador: ${usuarioEmail}\n` +
        `• Data: ${now.toLocaleString('pt-BR')}`,
      origem: 'consagracao',
      referencia_id: refAssistida,
      usuario_id: usuarioId,
      usuario_nome: usuarioEmail,
      ocorrencia: nowIso.split('T')[0],
    } as any);
  }

  return {
    ok: true,
    httpStatus: 200,
    idempotente: Boolean(existsHist) && matProc === matOficial,
    acaoMembro: 'nenhuma' as const,
    memberId: member.id,
    matricula: matOficial || null,
    uniqueId: null,
    driveFolderId: proc.drive_folder_id || null,
    warnings: [],
    updatedProcess: { ...proc, matricula: matOficial || proc.matricula },
  };
}
