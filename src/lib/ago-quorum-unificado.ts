// ─── Fonte Unificada de Classificação e Quórum Ministerial AGO ───────────────
// Módulo puro (somente leitura lógica) que padroniza:
//   - Lista de Inscritos
//   - Relatório Consolidado
//   - Relatório Executivo de Quórum Ministerial
//   - Frequência AGO
//
// Regras Institucionais Obrigatórias:
//   1. Exclusivamente 3 categorias ministeriais oficiais de quórum:
//        - PASTOR PRESIDENTE
//        - PASTOR AUXILIAR (inclui Evangelistas enquadrados como Pastor Auxiliar)
//        - PASTOR JUBILADO
//   2. Separa condição financeira, vínculo operacional e cargo ministerial oficial.
//   3. Considera no quórum apenas inscrições efetivadas (pago / isento / desconto integral).
//   4. Deduplica logicamente por identidade ministerial (sem alterar ou excluir registros físicos),
//      consolidando credenciamento (OR) e presenças por plenária (UNION).
//   5. Nunca promove EX-PRESIDENTE ou VICE-PRESIDENTE por correspondência parcial de texto.
//   6. Nunca vincula automaticamente nomes ambíguos quando sem CPF.
//   7. Sinaliza divergências cadastrais sem modificar a tabela `members`.

export type CategoriaMinisterialOficial =
  | 'PASTOR PRESIDENTE'
  | 'PASTOR AUXILIAR'
  | 'PASTOR JUBILADO';

export const CATEGORIAS_MINISTERIAIS_OFICIAIS: readonly CategoriaMinisterialOficial[] = [
  'PASTOR PRESIDENTE',
  'PASTOR AUXILIAR',
  'PASTOR JUBILADO',
] as const;

export type VinculoOperacional =
  | 'direto'
  | 'equipe_apoio'
  | 'direto_e_equipe_apoio';

export type CondicaoFinanceira =
  | 'pago'
  | 'isento'
  | 'desconto_integral'
  | 'pendente'
  | 'cancelado';

export type OrigemVinculoMembers =
  | 'ministro_id'
  | 'cpf'
  | 'matricula'
  | 'nome_unico_sem_cpf'
  | 'snapshot'
  | 'fallback_tipo'
  | 'nenhum';

export interface MemberOficialRow {
  id: string;
  name: string | null;
  cpf: string | null;
  matricula: string | number | null;
  status?: string | null;
  role?: string | null;
  cargo_ministerial: string | null;
  posicao_no_campo: string | null;
  pastor_presidente?: boolean | null;
  pastor_auxiliar?: boolean | null;
  jubilado: boolean | string | null;
  cpf_conjuge?: string | null;
  nome_conjuge?: string | null;
}

export interface InscricaoQuorumInput {
  id: string;
  nome_inscrito: string;
  cpf: string | null;
  tipo_inscricao: string | null;
  status_pagamento: string | null;
  checkin_realizado?: boolean | null;
  ministro_snapshot?: Record<string, unknown> | null;
  valor_original?: number | null;
  valor_final?: number | null;
  desconto_valor?: number | null;
  valor_pago?: number | null;
}

export interface CheckinQuorumInput {
  inscricao_id: string | null;
  tipo_checkin: string | null;
  data_plenaria: string | null;
}

export interface DivergenciaCadastral {
  tipo:
    | 'posicao_presidente_sem_flag'
    | 'categoria_ministerial_sem_vinculo_members'
    | 'inscricao_divergente_do_cargo'
    | 'nome_ambiguo_sem_cpf'
    | 'duplicidade_efetivada';
  inscricao_id: string;
  nome_inscrito: string;
  cpf_final: string | null;
  tipo_inscricao: string | null;
  categoria_atribuida: string | null;
  detalhe: string;
}

export interface InscricaoEnriquecidaMinisterial {
  inscricao_id: string;
  identidade_key: string;
  member_id: string | null;
  categoria_ministerial_oficial: CategoriaMinisterialOficial | null;
  categoria_consolidada: string;
  vinculo_operacional: VinculoOperacional;
  condicao_financeira: CondicaoFinanceira;
  efetivada: boolean;
  duplicidade_logica: boolean;
  credenciado_consolidado: boolean;
  presencas_plenaria_consolidado: string[];
  origem_vinculo_members: OrigemVinculoMembers;
  divergencia_cadastral: string | null;
}

export interface ItemQuorumMinisterialUnificado {
  categoria: string;
  eh_ministerial: boolean;
  inscritos_diretos: number;
  redistribuidos_apoio: number;
  diretos_com_apoio_duplicado: number;
  isentos_e_desconto_integral: number;
  duplicidades_deduplicadas: number;
  total_consolidado: number;
  confirmados: number;
  presentes_plenaria: number;
  presentes_por_plenaria: Record<string, number>;
}

export interface DestaqueCategoriaQuorum {
  diretos: number;
  redistribuidos_apoio: number;
  diretos_com_apoio_duplicado: number;
  isentos_e_desconto_integral: number;
  duplicidades_deduplicadas: number;
  total: number;
  confirmados: number;
  presentes: number;
  presentes_por_plenaria: Record<string, number>;
}

export interface QuorumMinisterialUnificadoResult {
  total_geral: number;
  total_efetivados_registros: number;
  total_duplicidades_deduplicadas: number;
  total_pendentes_desconsiderados: number;
  total_cancelados_desconsiderados: number;
  plenarias_datas: string[];
  destaques: {
    pastores_presidentes: DestaqueCategoriaQuorum;
    pastores_auxiliares: DestaqueCategoriaQuorum;
    pastores_jubilados: DestaqueCategoriaQuorum;
    subtotal_ministerial: DestaqueCategoriaQuorum;
  };
  tabela_ministerial: ItemQuorumMinisterialUnificado[];
  tabela: ItemQuorumMinisterialUnificado[];
  divergencias_cadastrais: DivergenciaCadastral[];
  por_inscricao: Record<string, InscricaoEnriquecidaMinisterial>;
}

/** Busca paginada segura (1.000 em 1.000) para eliminar truncamentos do PostgREST. */
export async function fetchAllPaginated<T>(
  builder: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  pageSize = 1000,
): Promise<T[]> {
  const result: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await builder(from, from + pageSize - 1);
    if (error) throw error;
    const rows = data ?? [];
    result.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return result;
}

export function normalizarTextoQuorum(valor: unknown): string {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function normalizarCpfQuorum(valor: unknown): string {
  const digits = String(valor ?? '').replace(/\D/g, '');
  return digits.length === 11 ? digits : '';
}

function mascararCpfFinal(cpf: string): string | null {
  return cpf.length === 11 ? `***${cpf.slice(-4)}` : null;
}

export function isExOuVicePresidente(textoNorm: string): boolean {
  return (
    textoNorm.includes('EX-PRES') ||
    textoNorm.includes('EX PRES') ||
    textoNorm.includes('EX- PRES') ||
    textoNorm.includes('VICE-PRES') ||
    textoNorm.includes('VICE PRES')
  );
}

export function posicaoIndicaPresidenteAtual(posicaoRaw: string | null | undefined): boolean {
  const pos = normalizarTextoQuorum(posicaoRaw);
  if (!pos || isExOuVicePresidente(pos)) return false;
  return (
    pos === 'PRESIDENTE' ||
    pos === 'PASTOR PRESIDENTE' ||
    pos === 'PR PRESIDENTE' ||
    pos === 'PR. PRESIDENTE' ||
    pos.startsWith('PRESIDENTE ') ||
    pos.includes('/ PRESIDENTE')
  );
}

export function isInscricaoEfetivada(statusPagamento: string | null | undefined): boolean {
  const st = String(statusPagamento ?? '').trim().toLowerCase();
  return st === 'pago' || st === 'isento';
}

export function classificarCondicaoFinanceira(ins: InscricaoQuorumInput): CondicaoFinanceira {
  const st = String(ins.status_pagamento ?? '').trim().toLowerCase();
  if (st === 'cancelado') return 'cancelado';
  if (st === 'pago') return 'pago';
  if (st === 'isento') {
    const orig = Number(ins.valor_original ?? 0);
    const desc = Number(ins.desconto_valor ?? 0);
    const fin = Number(ins.valor_final ?? 0);
    if (orig > 0 && (fin <= 0 || desc >= orig)) {
      return 'desconto_integral';
    }
    return 'isento';
  }
  return 'pendente';
}

export function isTipoEquipeApoio(tipoInscricao: string | null | undefined): boolean {
  return normalizarTextoQuorum(tipoInscricao) === 'EQUIPE DE APOIO';
}

function inferirCategoriaMinisterialPorTipo(
  tipoInscricao: string | null | undefined,
): CategoriaMinisterialOficial | null {
  const n = normalizarTextoQuorum(tipoInscricao);
  if (!n || n.includes('ESPOSA') || n.includes('VIUVA')) return null;
  if (n.includes('PASTOR JUBILADO')) return 'PASTOR JUBILADO';
  if (n.includes('PASTOR PRESIDENTE')) return 'PASTOR PRESIDENTE';
  if (n.includes('PASTOR AUXILIAR')) return 'PASTOR AUXILIAR';
  return null;
}

function isFlagTrue(val: unknown): boolean {
  return val === true || val === 'true' || val === 1 || val === '1';
}

function ehCategoriaMinisterial(cat: string): cat is CategoriaMinisterialOficial {
  return (
    cat === 'PASTOR PRESIDENTE' ||
    cat === 'PASTOR AUXILIAR' ||
    cat === 'PASTOR JUBILADO'
  );
}

function criarDestaqueVazio(plenariasDatas: string[]): DestaqueCategoriaQuorum {
  const presentes_por_plenaria: Record<string, number> = {};
  for (const d of plenariasDatas) presentes_por_plenaria[d] = 0;
  return {
    diretos: 0,
    redistribuidos_apoio: 0,
    diretos_com_apoio_duplicado: 0,
    isentos_e_desconto_integral: 0,
    duplicidades_deduplicadas: 0,
    total: 0,
    confirmados: 0,
    presentes: 0,
    presentes_por_plenaria,
  };
}

function criarItemVazio(
  categoria: string,
  ehMinisterial: boolean,
  plenariasDatas: string[],
): ItemQuorumMinisterialUnificado {
  const presentes_por_plenaria: Record<string, number> = {};
  for (const d of plenariasDatas) presentes_por_plenaria[d] = 0;
  return {
    categoria,
    eh_ministerial: ehMinisterial,
    inscritos_diretos: 0,
    redistribuidos_apoio: 0,
    diretos_com_apoio_duplicado: 0,
    isentos_e_desconto_integral: 0,
    duplicidades_deduplicadas: 0,
    total_consolidado: 0,
    confirmados: 0,
    presentes_plenaria: 0,
    presentes_por_plenaria,
  };
}

/**
 * Calcula a classificação unificada de participantes e o Quórum Ministerial Oficial
 * exclusivamente nas 3 categorias oficiais (PASTOR PRESIDENTE, PASTOR AUXILIAR, PASTOR JUBILADO).
 */
export function calcularQuorumMinisterialUnificado(params: {
  inscricoes: InscricaoQuorumInput[];
  checkins: CheckinQuorumInput[];
  members: MemberOficialRow[];
  plenariasDatasConfig?: string[];
}): QuorumMinisterialUnificadoResult {
  const { inscricoes, checkins, members, plenariasDatasConfig = [] } = params;

  // ── 1. Índices do cadastro oficial `members` ─────────────────────────
  const memberById = new Map<string, MemberOficialRow>();
  const memberByCpf = new Map<string, MemberOficialRow>();
  const memberByMatricula = new Map<string, MemberOficialRow>();
  const memberNomeCount = new Map<string, number>();
  const memberByNomeTemp = new Map<string, MemberOficialRow>();
  const conjugeByCpf = new Map<string, MemberOficialRow>();
  const conjugeNomeCount = new Map<string, number>();
  const conjugeByNomeTemp = new Map<string, MemberOficialRow>();

  for (const m of members) {
    if (m.id) memberById.set(m.id, m);
    const cpfM = normalizarCpfQuorum(m.cpf);
    if (cpfM) memberByCpf.set(cpfM, m);
    if (m.matricula !== null && m.matricula !== undefined && String(m.matricula).trim()) {
      memberByMatricula.set(String(m.matricula).trim(), m);
    }
    const nomeM = normalizarTextoQuorum(m.name);
    if (nomeM && nomeM.split(' ').length >= 2) {
      memberNomeCount.set(nomeM, (memberNomeCount.get(nomeM) ?? 0) + 1);
      memberByNomeTemp.set(nomeM, m);
    }
    const cpfC = normalizarCpfQuorum(m.cpf_conjuge);
    if (cpfC && cpfC !== cpfM) {
      conjugeByCpf.set(cpfC, m);
    }
    const nomeC = normalizarTextoQuorum(m.nome_conjuge);
    if (nomeC && nomeC.split(' ').length >= 2) {
      conjugeNomeCount.set(nomeC, (conjugeNomeCount.get(nomeC) ?? 0) + 1);
      conjugeByNomeTemp.set(nomeC, m);
    }
  }

  // Somente nomes estritamente únicos (count === 1) entram no índice de fallback sem CPF
  const memberByNomeUnico = new Map<string, MemberOficialRow>();
  for (const [nome, count] of memberNomeCount.entries()) {
    if (count === 1) {
      const m = memberByNomeTemp.get(nome);
      if (m) memberByNomeUnico.set(nome, m);
    }
  }
  const conjugeByNomeUnico = new Map<string, MemberOficialRow>();
  for (const [nome, count] of conjugeNomeCount.entries()) {
    if (count === 1) {
      const m = conjugeByNomeTemp.get(nome);
      if (m) conjugeByNomeUnico.set(nome, m);
    }
  }

  // ── 2. Índices de check-in e datas de plenária ───────────────────────
  const checkinAnySet = new Set<string>();
  const presencaPorInscricao = new Map<string, Set<string>>();
  const datasDetectadas = new Set<string>(plenariasDatasConfig.filter(Boolean));

  for (const ck of checkins) {
    if (!ck.inscricao_id) continue;
    checkinAnySet.add(ck.inscricao_id);
    if (ck.tipo_checkin === 'plenaria' && ck.data_plenaria) {
      datasDetectadas.add(ck.data_plenaria);
      if (!presencaPorInscricao.has(ck.inscricao_id)) {
        presencaPorInscricao.set(ck.inscricao_id, new Set());
      }
      presencaPorInscricao.get(ck.inscricao_id)!.add(ck.data_plenaria);
    }
  }
  const plenariasDatas = Array.from(datasDetectadas).sort();

  // ── 3. Classificação individual de cada inscrição ────────────────────
  const divergencias: DivergenciaCadastral[] = [];

  type RegistroClassificado = {
    ins: InscricaoQuorumInput;
    identidadeKey: string;
    member: MemberOficialRow | null;
    origemVinculo: OrigemVinculoMembers;
    categoriaMinisterial: CategoriaMinisterialOficial | null;
    categoriaConsolidada: string;
    ehEquipeApoio: boolean;
    condicaoFinanceira: CondicaoFinanceira;
    efetivada: boolean;
    credenciado: boolean;
    presencas: Set<string>;
    divergenciaTexto: string | null;
  };

  const classificados: RegistroClassificado[] = [];
  let totalPendentes = 0;
  let totalCancelados = 0;

  for (const ins of inscricoes) {
    const condFin = classificarCondicaoFinanceira(ins);
    const efetivada = condFin === 'pago' || condFin === 'isento' || condFin === 'desconto_integral';
    if (condFin === 'pendente') totalPendentes++;
    if (condFin === 'cancelado') totalCancelados++;

    const cpfLimpo = normalizarCpfQuorum(ins.cpf);
    const nomeNorm = normalizarTextoQuorum(ins.nome_inscrito);
    const snap = (ins.ministro_snapshot ?? null) as Record<string, unknown> | null;
    const tipoOrig = (ins.tipo_inscricao || '(SEM CATEGORIA)').trim().toUpperCase();
    const ehApoio = isTipoEquipeApoio(ins.tipo_inscricao);
    const tipoInferidoMin = inferirCategoriaMinisterialPorTipo(ins.tipo_inscricao);

    // Match hierárquico em `members`
    let member: MemberOficialRow | null = null;
    let origemVinculo: OrigemVinculoMembers = 'nenhum';
    let divergenciaTexto: string | null = null;

    const snapMemberId = typeof snap?.ministro_id === 'string' ? snap.ministro_id.trim() : '';
    const snapMatricula =
      snap?.matricula !== null && snap?.matricula !== undefined
        ? String(snap.matricula).trim()
        : '';

    if (snapMemberId && memberById.has(snapMemberId)) {
      member = memberById.get(snapMemberId)!;
      origemVinculo = 'ministro_id';
    } else if (cpfLimpo && memberByCpf.has(cpfLimpo)) {
      member = memberByCpf.get(cpfLimpo)!;
      origemVinculo = 'cpf';
    } else if (snapMatricula && memberByMatricula.has(snapMatricula)) {
      member = memberByMatricula.get(snapMatricula)!;
      origemVinculo = 'matricula';
    } else if (!cpfLimpo && nomeNorm) {
      const qtdNomes = memberNomeCount.get(nomeNorm) ?? 0;
      if (qtdNomes === 1 && memberByNomeUnico.has(nomeNorm)) {
        member = memberByNomeUnico.get(nomeNorm)!;
        origemVinculo = 'nome_unico_sem_cpf';
      } else if (qtdNomes > 1 && efetivada && (ehApoio || tipoInferidoMin)) {
        divergenciaTexto = `Nome ambíguo em members (${qtdNomes} homônimos) sem CPF informado; vínculo automático bloqueado.`;
        divergencias.push({
          tipo: 'nome_ambiguo_sem_cpf',
          inscricao_id: ins.id,
          nome_inscrito: ins.nome_inscrito,
          cpf_final: null,
          tipo_inscricao: ins.tipo_inscricao,
          categoria_atribuida: tipoInferidoMin,
          detalhe: divergenciaTexto,
        });
      }
    }

    // Classificação estrita em exclusivamente 3 categorias ministeriais oficiais
    let categoriaMinisterial: CategoriaMinisterialOficial | null = null;

    if (member) {
      const ehJub = isFlagTrue(member.jubilado) || isFlagTrue(snap?.is_pastor_jubilado);
      const ehPPFlag = isFlagTrue(member.pastor_presidente);
      const posPresidenteAtual = posicaoIndicaPresidenteAtual(member.posicao_no_campo);

      if (ehJub) {
        categoriaMinisterial = 'PASTOR JUBILADO';
      } else if (ehPPFlag) {
        categoriaMinisterial = 'PASTOR PRESIDENTE';
      } else {
        // Todos os demais ministros oficiais (incluindo Pastores Auxiliares,
        // Evangelistas Autorizados/Consagrados, Ex-Presidentes, Vice-Presidentes)
        // integram exclusivamente a categoria oficial PASTOR AUXILIAR.
        categoriaMinisterial = 'PASTOR AUXILIAR';

        if (posPresidenteAtual && efetivada) {
          const msg = `Posição no campo "${member.posicao_no_campo}" indica presidência, porém flag oficial pastor_presidente está desmarcada em members.`;
          divergenciaTexto = msg;
          divergencias.push({
            tipo: 'posicao_presidente_sem_flag',
            inscricao_id: ins.id,
            nome_inscrito: ins.nome_inscrito,
            cpf_final: mascararCpfFinal(cpfLimpo),
            tipo_inscricao: ins.tipo_inscricao,
            categoria_atribuida: 'PASTOR AUXILIAR',
            detalhe: msg,
          });
        }
      }

      if (
        efetivada &&
        !ehApoio &&
        tipoInferidoMin &&
        tipoInferidoMin !== categoriaMinisterial
      ) {
        const msg = `Inscrito como "${ins.tipo_inscricao}", mas cadastro oficial em members classifica como "${categoriaMinisterial}".`;
        if (!divergenciaTexto) divergenciaTexto = msg;
        divergencias.push({
          tipo: 'inscricao_divergente_do_cargo',
          inscricao_id: ins.id,
          nome_inscrito: ins.nome_inscrito,
          cpf_final: mascararCpfFinal(cpfLimpo),
          tipo_inscricao: ins.tipo_inscricao,
          categoria_atribuida: categoriaMinisterial,
          detalhe: msg,
        });
      }
    } else if (snap && (isFlagTrue(snap.is_pastor_jubilado) || isFlagTrue(snap.is_pastor_presidente) || isFlagTrue(snap.is_pastor_auxiliar))) {
      origemVinculo = 'snapshot';
      if (isFlagTrue(snap.is_pastor_jubilado)) categoriaMinisterial = 'PASTOR JUBILADO';
      else if (isFlagTrue(snap.is_pastor_presidente)) categoriaMinisterial = 'PASTOR PRESIDENTE';
      else categoriaMinisterial = 'PASTOR AUXILIAR';
    } else if (tipoInferidoMin) {
      origemVinculo = 'fallback_tipo';
      categoriaMinisterial = tipoInferidoMin;
      if (efetivada) {
        const msg = `Inscrito na categoria ministerial "${ins.tipo_inscricao}", mas sem registro correspondente localizado em members.`;
        divergenciaTexto = msg;
        divergencias.push({
          tipo: 'categoria_ministerial_sem_vinculo_members',
          inscricao_id: ins.id,
          nome_inscrito: ins.nome_inscrito,
          cpf_final: mascararCpfFinal(cpfLimpo),
          tipo_inscricao: ins.tipo_inscricao,
          categoria_atribuida: categoriaMinisterial,
          detalhe: msg,
        });
      }
    }

    // Categoria consolidada para tabela geral de participantes (nunca cria EVANGELISTA)
    let categoriaConsolidada: string;
    if (categoriaMinisterial) {
      categoriaConsolidada = categoriaMinisterial;
    } else if (ehApoio) {
      // Integrante da Equipe de Apoio não-ministro: verifica cônjuge oficial sem falso positivo
      let mEsposo: MemberOficialRow | undefined;
      if (cpfLimpo) mEsposo = conjugeByCpf.get(cpfLimpo);
      if (!mEsposo && !cpfLimpo && nomeNorm) mEsposo = conjugeByNomeUnico.get(nomeNorm);

      if (mEsposo) {
        if (isFlagTrue(mEsposo.jubilado)) {
          categoriaConsolidada = 'ESPOSA DE PASTOR JUBILADO';
        } else if (isFlagTrue(mEsposo.pastor_presidente)) {
          categoriaConsolidada = 'ESPOSA DE PASTOR PRESIDENTE';
        } else {
          categoriaConsolidada = 'ESPOSA DE PASTOR AUXILIAR';
        }
      } else {
        categoriaConsolidada = 'APOIO OPERACIONAL (NÃO MINISTERIAL)';
      }
    } else {
      categoriaConsolidada = tipoOrig;
    }

    // Identidade lógica canônica (prioridade: member.id -> CPF válido -> inscricao.id)
    const identidadeKey = member
      ? `M:${member.id}`
      : cpfLimpo
        ? `CPF:${cpfLimpo}`
        : `INS:${ins.id}`;

    const presencas = new Set<string>(presencaPorInscricao.get(ins.id) ?? []);
    const credenciado = !!(ins.checkin_realizado || checkinAnySet.has(ins.id));

    classificados.push({
      ins,
      identidadeKey,
      member,
      origemVinculo,
      categoriaMinisterial,
      categoriaConsolidada,
      ehEquipeApoio: ehApoio,
      condicaoFinanceira: condFin,
      efetivada,
      credenciado,
      presencas,
      divergenciaTexto,
    });
  }

  // ── 4. Deduplicação lógica sobre inscrições efetivadas ───────────────
  type GrupoPessoa = {
    identidadeKey: string;
    categoriaMinisterial: CategoriaMinisterialOficial | null;
    categoriaConsolidada: string;
    registros: RegistroClassificado[];
    temDireto: boolean;
    temApoio: boolean;
    temPago: boolean;
    credenciado: boolean;
    presencas: Set<string>;
  };

  const gruposEfetivados = new Map<string, GrupoPessoa>();
  const efetivados = classificados.filter((c) => c.efetivada);

  // Ordena para determinar o registro principal de forma determinística:
  // 1) inscrição direta paga, 2) direta isenta/desc, 3) com CPF, 4) com check-in, 5) ordem original
  const pesoRegistro = (r: RegistroClassificado) => {
    let p = 0;
    if (!r.ehEquipeApoio) p += 100;
    if (r.condicaoFinanceira === 'pago') p += 50;
    if (normalizarCpfQuorum(r.ins.cpf)) p += 20;
    if (r.credenciado) p += 10;
    return p;
  };

  for (const r of efetivados) {
    if (!gruposEfetivados.has(r.identidadeKey)) {
      gruposEfetivados.set(r.identidadeKey, {
        identidadeKey: r.identidadeKey,
        categoriaMinisterial: r.categoriaMinisterial,
        categoriaConsolidada: r.categoriaConsolidada,
        registros: [],
        temDireto: false,
        temApoio: false,
        temPago: false,
        credenciado: false,
        presencas: new Set<string>(),
      });
    }
    const g = gruposEfetivados.get(r.identidadeKey)!;
    g.registros.push(r);
    if (r.ehEquipeApoio) g.temApoio = true;
    else g.temDireto = true;
    if (r.condicaoFinanceira === 'pago') g.temPago = true;
    if (r.credenciado) g.credenciado = true;
    for (const d of r.presencas) g.presencas.add(d);

    // Se algum registro do grupo identificou categoria ministerial oficial, prevalece
    if (r.categoriaMinisterial && !g.categoriaMinisterial) {
      g.categoriaMinisterial = r.categoriaMinisterial;
      g.categoriaConsolidada = r.categoriaMinisterial;
    }
    // Se pessoa não-ministra tem inscrição direta + apoio, prevalece a categoria direta
    if (!g.categoriaMinisterial && !r.ehEquipeApoio) {
      g.categoriaConsolidada = r.categoriaConsolidada;
    }
  }

  // Marca registro principal vs duplicidade lógica e registra divergência de duplicidade
  const duplicidadePorInscricao = new Set<string>();
  const grupoPorInscricao = new Map<string, GrupoPessoa>();
  let totalDuplicidades = 0;

  for (const g of gruposEfetivados.values()) {
    g.registros.sort((a, b) => pesoRegistro(b) - pesoRegistro(a));
    for (let idx = 0; idx < g.registros.length; idx++) {
      const reg = g.registros[idx];
      grupoPorInscricao.set(reg.ins.id, g);
      if (idx > 0) {
        duplicidadePorInscricao.add(reg.ins.id);
        totalDuplicidades++;
      }
    }
    if (g.registros.length > 1 && g.categoriaMinisterial) {
      const principal = g.registros[0];
      const resumoRegs = g.registros
        .map((x) => `${x.ins.tipo_inscricao || 'N/A'}[${x.condicaoFinanceira}]`)
        .join(' + ');
      divergencias.push({
        tipo: 'duplicidade_efetivada',
        inscricao_id: principal.ins.id,
        nome_inscrito: principal.ins.nome_inscrito,
        cpf_final: mascararCpfFinal(normalizarCpfQuorum(principal.ins.cpf)),
        tipo_inscricao: principal.ins.tipo_inscricao,
        categoria_atribuida: g.categoriaMinisterial,
        detalhe: `${g.registros.length} registros efetivados deduplicados para 1 ministro único: ${resumoRegs}`,
      });
    }
  }

  // ── 5. Mapa `por_inscricao` para consumo unificado por todas as telas ─
  const porInscricao: Record<string, InscricaoEnriquecidaMinisterial> = {};
  for (const r of classificados) {
    const g = grupoPorInscricao.get(r.ins.id);
    const vinculo: VinculoOperacional = g
      ? g.temDireto && g.temApoio
        ? 'direto_e_equipe_apoio'
        : g.temApoio
          ? 'equipe_apoio'
          : 'direto'
      : r.ehEquipeApoio
        ? 'equipe_apoio'
        : 'direto';

    porInscricao[r.ins.id] = {
      inscricao_id: r.ins.id,
      identidade_key: r.identidadeKey,
      member_id: r.member?.id ?? null,
      categoria_ministerial_oficial: g ? g.categoriaMinisterial : r.categoriaMinisterial,
      categoria_consolidada: g ? g.categoriaConsolidada : r.categoriaConsolidada,
      vinculo_operacional: vinculo,
      condicao_financeira: r.condicaoFinanceira,
      efetivada: r.efetivada,
      duplicidade_logica: duplicidadePorInscricao.has(r.ins.id),
      credenciado_consolidado: g ? g.credenciado : r.credenciado,
      presencas_plenaria_consolidado: Array.from(g ? g.presencas : r.presencas).sort(),
      origem_vinculo_members: r.origemVinculo,
      divergencia_cadastral: r.divergenciaTexto,
    };
  }

  // ── 6. Agregação das tabelas de Quórum (sempre sobre pessoas únicas) ──
  const quorumMap = new Map<string, ItemQuorumMinisterialUnificado>();
  // Garante presença das 3 categorias ministeriais oficiais
  for (const catMin of CATEGORIAS_MINISTERIAIS_OFICIAIS) {
    quorumMap.set(catMin, criarItemVazio(catMin, true, plenariasDatas));
  }

  for (const g of gruposEfetivados.values()) {
    const cat = g.categoriaConsolidada;
    const isMin = ehCategoriaMinisterial(cat);
    if (!quorumMap.has(cat)) {
      quorumMap.set(cat, criarItemVazio(cat, isMin, plenariasDatas));
    }
    const item = quorumMap.get(cat)!;

    if (g.temApoio && !g.temDireto) {
      item.redistribuidos_apoio++;
    } else {
      item.inscritos_diretos++;
      if (g.temApoio && g.temDireto) {
        item.diretos_com_apoio_duplicado++;
      }
      if (!g.temPago) {
        item.isentos_e_desconto_integral++;
      }
    }

    if (g.registros.length > 1) {
      item.duplicidades_deduplicadas += g.registros.length - 1;
    }

    item.total_consolidado++;
    if (g.credenciado) item.confirmados++;
    if (g.presencas.size > 0) item.presentes_plenaria++;
    for (const d of g.presencas) {
      item.presentes_por_plenaria[d] = (item.presentes_por_plenaria[d] ?? 0) + 1;
    }
  }

  const toDestaque = (item: ItemQuorumMinisterialUnificado): DestaqueCategoriaQuorum => ({
    diretos: item.inscritos_diretos,
    redistribuidos_apoio: item.redistribuidos_apoio,
    diretos_com_apoio_duplicado: item.diretos_com_apoio_duplicado,
    isentos_e_desconto_integral: item.isentos_e_desconto_integral,
    duplicidades_deduplicadas: item.duplicidades_deduplicadas,
    total: item.total_consolidado,
    confirmados: item.confirmados,
    presentes: item.presentes_plenaria,
    presentes_por_plenaria: { ...item.presentes_por_plenaria },
  });

  const ppItem = quorumMap.get('PASTOR PRESIDENTE')!;
  const paItem = quorumMap.get('PASTOR AUXILIAR')!;
  const pjItem = quorumMap.get('PASTOR JUBILADO')!;

  const subtotalMin = criarDestaqueVazio(plenariasDatas);
  for (const it of [ppItem, paItem, pjItem]) {
    subtotalMin.diretos += it.inscritos_diretos;
    subtotalMin.redistribuidos_apoio += it.redistribuidos_apoio;
    subtotalMin.diretos_com_apoio_duplicado += it.diretos_com_apoio_duplicado;
    subtotalMin.isentos_e_desconto_integral += it.isentos_e_desconto_integral;
    subtotalMin.duplicidades_deduplicadas += it.duplicidades_deduplicadas;
    subtotalMin.total += it.total_consolidado;
    subtotalMin.confirmados += it.confirmados;
    subtotalMin.presentes += it.presentes_plenaria;
    for (const d of plenariasDatas) {
      subtotalMin.presentes_por_plenaria[d] =
        (subtotalMin.presentes_por_plenaria[d] ?? 0) + (it.presentes_por_plenaria[d] ?? 0);
    }
  }

  const tabelaMinisterial = [ppItem, paItem, pjItem];
  const tabelaCompleta = Array.from(quorumMap.values())
    .filter((it) => it.eh_ministerial || it.total_consolidado > 0)
    .sort((a, b) => {
      if (a.eh_ministerial !== b.eh_ministerial) return a.eh_ministerial ? -1 : 1;
      return b.total_consolidado - a.total_consolidado;
    });

  return {
    total_geral: gruposEfetivados.size,
    total_efetivados_registros: efetivados.length,
    total_duplicidades_deduplicadas: totalDuplicidades,
    total_pendentes_desconsiderados: totalPendentes,
    total_cancelados_desconsiderados: totalCancelados,
    plenarias_datas: plenariasDatas,
    destaques: {
      pastores_presidentes: toDestaque(ppItem),
      pastores_auxiliares: toDestaque(paItem),
      pastores_jubilados: toDestaque(pjItem),
      subtotal_ministerial: subtotalMin,
    },
    tabela_ministerial: tabelaMinisterial,
    tabela: tabelaCompleta,
    divergencias_cadastrais: divergencias,
    por_inscricao: porInscricao,
  };
}
