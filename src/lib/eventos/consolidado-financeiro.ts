export interface FinItem {
  count: number;
  total: number;
}

export interface InscricaoConsolidadoInput {
  id: string;
  nome_inscrito?: string | null;
  tipo_inscricao?: string | null;
  campo_id?: string | null;
  lote_id?: string | null;
  status_pagamento?: string | null;
  forma_pagamento?: string | null;
  asaas_payment_id?: string | null;
  caixa_sessao_id?: string | null;
  origem?: string | null;
  operador_id?: string | null;
  operador_nome?: string | null;
  valor_pago?: number | null;
  valor_final?: number | null;
  valor_original?: number | null;
  desconto_valor?: number | null;
  created_at?: string | null;
  ministro_snapshot?: Record<string, unknown> | null;
}

export interface LoteConsolidadoInput {
  id: string;
  status_pagamento?: string | null;
  valor_total?: number | null;
  asaas_payment_id?: string | null;
  caixa_sessao_id?: string | null;
}

export interface AutorizacaoDescontoInput {
  id: string;
  status?: string | null;
  utilizado?: boolean | null;
  inscricao_id?: string | null;
  nome_inscrito?: string | null;
  modalidade_nome?: string | null;
  valor_original?: number | null;
  valor_desconto?: number | null;
  valor_final?: number | null;
  supervisor_nome?: string | null;
  supervisor_email?: string | null;
  solicitante_nome?: string | null;
  solicitante_email?: string | null;
  deliberado_em?: string | null;
  solicitado_em?: string | null;
  created_at?: string | null;
}

export interface TipoInscricaoPrecoInput {
  nome: string;
  valor?: number | null;
}

export interface CampoDescontoInput {
  id: string;
  nome: string;
  is_campo_missionario?: boolean | null;
}

export interface ContextoDescontosInput {
  autorizacoes?: AutorizacaoDescontoInput[];
  tiposInscricao?: TipoInscricaoPrecoInput[];
  campos?: CampoDescontoInput[];
}

export interface ArrecadacaoPorTipoItem {
  tipo_inscricao: string;
  total_inscritos: number;
  pagos_individuais: number;
  pagos_lotes: number;
  total_pagas: number;
  isentos: number;
  pendentes: number;
  arrecadacao_individual: number;
  arrecadacao_lotes: number;
  arrecadacao_total: number;
  percentual: number;
}

export interface ArrecadacaoPorTipoResumo {
  categorias: ArrecadacaoPorTipoItem[];
  saldo_lotes_nao_individualizado: number;
  lotes_nao_individualizados_ids: string[];
  total_pagas: number;
  total_pagos_individuais: number;
  total_pagos_lotes: number;
  total_arrecadacao_individual: number;
  total_arrecadacao_lotes: number;
  total_arrecadacao_geral: number;
  reconciliado_em_centavos: boolean;
  diferenca_centavos: number;
}

export interface DescontoPorTipoItem {
  tipo_inscricao: string;
  beneficiarios_unicos: number;
  desconto_automatico: number;
  manual_parcial: number;
  manual_integral: number;
  total_descontos: number;
}

export interface DescontoPorCampoMissionarioItem {
  campo_id: string | null;
  campo_nome: string;
  beneficiarios_unicos: number;
  pagas: number;
  isentas: number;
  valor_bruto: number;
  desconto_automatico: number;
  valor_apos_desconto: number;
}

export interface DescontoPorSupervisorItem {
  supervisor: string;
  utilizados: number;
  parciais_count: number;
  parciais_total: number;
  integrais_count: number;
  integrais_total: number;
  total: number;
}

export interface IsencaoDiretaSemAutorizacaoItem {
  inscricao_id: string;
  nome_inscrito: string;
  categoria: string;
  campo_nome: string;
  operador: string;
  data: string | null;
  valor_original: number;
}

export interface DescontosEventoResumo {
  resumo: {
    descontos_automaticos_cm: {
      beneficiarios: number;
      total: number;
      pagas_count: number;
      pagas_total: number;
      isentas_count: number;
      isentas_total: number;
    };
    descontos_manuais_parciais: {
      beneficiarios: number;
      total: number;
    };
    descontos_manuais_integrais: {
      beneficiarios: number;
      total: number;
    };
    total_descontos_oficiais: {
      beneficiarios_unicos: number;
      total: number;
    };
    isencoes_diretas_sem_autorizacao: {
      beneficiarios: number;
      total: number;
    };
    renuncia_financeira_total: {
      beneficiarios_unicos: number;
      total: number;
    };
  };
  por_tipo: DescontoPorTipoItem[];
  por_campo_missionario: DescontoPorCampoMissionarioItem[];
  por_supervisor: DescontoPorSupervisorItem[];
  controle_autorizacoes: {
    utilizadas: FinItem;
    nao_utilizadas: FinItem;
    canceladas: FinItem;
    negadas: FinItem;
    pendentes: FinItem;
    total_solicitacoes: number;
  };
  isencoes: {
    institucionais: number;
    equipe_apoio: number;
    descontos_integrais_autorizados: FinItem;
    diretas_sem_autorizacao: {
      count: number;
      total: number;
      itens: IsencaoDiretaSemAutorizacaoItem[];
    };
    total_isencoes: number;
  };
  reconciliacao_pagas: {
    pagas: number;
    valor_bruto_pagas: number;
    descontos_automaticos_pagas: number;
    descontos_manuais_parciais: number;
    outras_diferencas_financeiras: number;
    arrecadacao_liquida: number;
    diferenca_centavos: number;
    reconciliado_em_centavos: boolean;
  };
  alertas: string[];
}

export interface ConsolidadoFinanceiroEvento {
  total_arrecadado: number;
  total_a_receber: number;
  total_pagos: number;
  total_lotes_pagos: number;
  total_isentos: number;
  total_pendentes: number;
  formas_pagamento: Array<{ forma: string; count: number; total: number }>;
  consolidado_detalhado: {
    asaas: {
      pix_online: FinItem;
      pix_balcao: FinItem;
      cartao_online: FinItem;
      lotes_asaas: FinItem;
      subtotal: FinItem;
    };
    balcao: {
      pix_caixa: FinItem;
      cartao_maquineta: FinItem;
      cartao_debito: FinItem;
      dinheiro: FinItem;
      sem_caixa: FinItem;
      lotes_caixa: FinItem;
      subtotal: FinItem;
    };
    nao_identificado: {
      individuais: FinItem;
      lotes_sem_vinculo: FinItem;
      subtotal: FinItem;
    };
  };
  arrecadacao_por_tipo: ArrecadacaoPorTipoResumo;
  descontos_evento?: DescontosEventoResumo;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const toCents = (n: number) => Math.round(n * 100);
const fromCents = (c: number) => Math.round(c) / 100;
const mkItem = (): FinItem => ({ count: 0, total: 0 });
const addItem = (item: FinItem, v: number) => {
  item.count++;
  item.total += v;
};
const roundItem = (item: FinItem): FinItem => ({
  count: item.count,
  total: round2(item.total),
});

function normText(s: string | null | undefined): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

function resolverPrecoTabelaRegularCents(
  catUpper: string,
  tipoPriceCentsMap: Map<string, number>
): number {
  const direto = tipoPriceCentsMap.get(catUpper);
  if (direto !== undefined && direto > 0) return direto;

  // Categoria especial de Campo Missionário (ex.: ESPOSA DE PASTOR PRESIDENTE CAMPO MISSIONÁRIO)
  // cujo preço cadastrado em evento_tipos_inscricao é 0: busca a categoria base equivalente.
  const catNorm = normText(catUpper);
  if (catNorm.includes('CAMPO MISSION')) {
    const baseNorm = catNorm
      .replace(/CAMPO\s+MISSIONARIO/g, '')
      .replace(/CAMPO\s+MISSION\w*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    for (const [k, v] of tipoPriceCentsMap.entries()) {
      if (v > 0 && normText(k) === baseNorm) {
        return v;
      }
    }
  }

  return direto ?? 0;
}

/**
 * Serviço financeiro centralizado para eventos:
 * - Contabiliza inscrições individuais pagas (!lote_id) uma única vez.
 * - Contabiliza lotes pagos (evento_lotes_inscricao) pelo registro pai, sem duplicar filhas.
 * - Separa ASAAS, Balcão e Origem Não Identificada.
 * - Apura Arrecadação por Tipo de Inscrição distribuindo lotes pagos sem rateios arbitrários
 *   e validando automaticamente a reconciliação em centavos contra o total arrecadado.
 * - Quando `contextoDescontos` é fornecido, apura a seção 6.2 — Descontos do Evento em centavos.
 */
export function calcularConsolidadoFinanceiroEvento(
  inscricoes: InscricaoConsolidadoInput[],
  lotes: LoteConsolidadoInput[],
  contextoDescontos?: ContextoDescontosInput
): ConsolidadoFinanceiroEvento {
  let totalArrecadadoCents = 0;
  let totalAReceberCents = 0;
  let totalPagos = 0;
  let totalLotesPagos = 0;
  let totalIsentos = 0;
  let totalPendentes = 0;

  const formasPagamentoMap = new Map<string, { count: number; total: number }>();
  const addForma = (forma: string, val: number) => {
    if (!formasPagamentoMap.has(forma)) formasPagamentoMap.set(forma, { count: 0, total: 0 });
    const f = formasPagamentoMap.get(forma)!;
    f.count++;
    f.total += val;
  };

  const asaas = {
    pix_online: mkItem(),
    pix_balcao: mkItem(),
    cartao_online: mkItem(),
    lotes_asaas: mkItem(),
  };
  const balcao = {
    pix_caixa: mkItem(),
    cartao_maquineta: mkItem(),
    cartao_debito: mkItem(),
    dinheiro: mkItem(),
    sem_caixa: mkItem(),
    lotes_caixa: mkItem(),
  };
  const naoIdentificado = {
    individuais: mkItem(),
    lotes_sem_vinculo: mkItem(),
  };

  type CatAcc = {
    tipo_inscricao: string;
    total_inscritos: number;
    pagos_individuais: number;
    pagos_lotes: number;
    total_pagas: number;
    isentos: number;
    pendentes: number;
    arrec_ind_cents: number;
    arrec_lote_cents: number;
  };
  const catMap = new Map<string, CatAcc>();
  const ensureCat = (raw: string | null | undefined): CatAcc => {
    const label = String(raw || '').trim() || 'NÃO INFORMADO';
    if (!catMap.has(label)) {
      catMap.set(label, {
        tipo_inscricao: label,
        total_inscritos: 0,
        pagos_individuais: 0,
        pagos_lotes: 0,
        total_pagas: 0,
        isentos: 0,
        pendentes: 0,
        arrec_ind_cents: 0,
        arrec_lote_cents: 0,
      });
    }
    return catMap.get(label)!;
  };

  const inscByLote = new Map<string, InscricaoConsolidadoInput[]>();
  const valorEfetivoPorInscricaoCents = new Map<string, number>();

  // 1. Inscrições individuais (sem lote_id) e indexação das filhas de lote
  for (const i of inscricoes) {
    const cat = ensureCat(i.tipo_inscricao);
    cat.total_inscritos++;

    if (i.lote_id) {
      if (!inscByLote.has(i.lote_id)) inscByLote.set(i.lote_id, []);
      inscByLote.get(i.lote_id)!.push(i);
    }

    if (i.status_pagamento === 'pago') {
      totalPagos++;
      cat.total_pagas++;
      if (i.lote_id) {
        cat.pagos_lotes++;
      } else {
        cat.pagos_individuais++;
      }
    } else if (i.status_pagamento === 'isento') {
      totalIsentos++;
      cat.isentos++;
    } else if (i.status_pagamento === 'pendente') {
      totalPendentes++;
      cat.pendentes++;
      if (!i.lote_id) {
        totalAReceberCents += toCents(Number(i.valor_final ?? i.valor_original ?? 0));
      }
    }

    if (i.lote_id || i.status_pagamento !== 'pago') continue;

    const val = Number(i.valor_pago ?? i.valor_final ?? 0);
    const valCents = toCents(val);
    const forma = (i.forma_pagamento || 'nao_informado').toLowerCase();
    totalArrecadadoCents += valCents;
    cat.arrec_ind_cents += valCents;
    valorEfetivoPorInscricaoCents.set(i.id, valCents);
    addForma(forma, val);

    const hasCaixa = Boolean(i.caixa_sessao_id);
    const hasAsaas = Boolean(i.asaas_payment_id && String(i.asaas_payment_id).trim());
    const origem = String(i.origem || '').toLowerCase();
    const hasOperador = Boolean(i.operador_id || i.operador_nome);

    if (hasCaixa) {
      if (forma === 'pix') addItem(balcao.pix_caixa, val);
      else if (forma === 'debito') addItem(balcao.cartao_debito, val);
      else if (forma === 'cartao' || forma === 'credito') addItem(balcao.cartao_maquineta, val);
      else if (forma === 'dinheiro') addItem(balcao.dinheiro, val);
      else addItem(naoIdentificado.individuais, val);
    } else if (hasAsaas && (forma === 'pix' || forma === 'cartao' || forma === 'credito')) {
      if (forma === 'pix') {
        if (origem === 'balcao') addItem(asaas.pix_balcao, val);
        else addItem(asaas.pix_online, val);
      } else {
        addItem(asaas.cartao_online, val);
      }
    } else if (origem === 'balcao' && hasOperador) {
      addItem(balcao.sem_caixa, val);
    } else {
      addItem(naoIdentificado.individuais, val);
    }
  }

  // 2. Lotes (contabilizados uma única vez pelo registro pai + composição exata por categoria)
  let saldoLotesNaoIndividualizadoCents = 0;
  const lotesNaoIndividualizadosIds: string[] = [];

  for (const l of lotes) {
    const val = Number(l.valor_total ?? 0);
    const valCents = toCents(val);
    if (l.status_pagamento === 'pendente') {
      totalAReceberCents += valCents;
      continue;
    }
    if (l.status_pagamento !== 'pago') continue;

    totalLotesPagos++;
    totalArrecadadoCents += valCents;
    addForma('lote', val);

    const hasAsaas = Boolean(l.asaas_payment_id && String(l.asaas_payment_id).trim());
    const hasCaixa = Boolean(l.caixa_sessao_id);

    if (hasAsaas) {
      addItem(asaas.lotes_asaas, val);
    } else if (hasCaixa) {
      addItem(balcao.lotes_caixa, val);
    } else {
      addItem(naoIdentificado.lotes_sem_vinculo, val);
    }

    // Distribuição exata por categoria (sem rateio arbitrário)
    const filhosAll = inscByLote.get(l.id) || [];
    const filhosPagos = filhosAll.filter(f => f.status_pagamento === 'pago');
    const filhosNaoCancel = filhosAll.filter(f => f.status_pagamento !== 'cancelado');

    const tryMatch = (
      lista: InscricaoConsolidadoInput[],
      getValCents: (f: InscricaoConsolidadoInput) => number
    ): Array<{ id: string; cat: string; cents: number }> | null => {
      if (lista.length === 0) return null;
      let sum = 0;
      const items: Array<{ id: string; cat: string; cents: number }> = [];
      for (const f of lista) {
        const c = getValCents(f);
        sum += c;
        items.push({ id: f.id, cat: String(f.tipo_inscricao || '').trim() || 'NÃO INFORMADO', cents: c });
      }
      return sum === valCents ? items : null;
    };

    const matched =
      tryMatch(filhosPagos, f => toCents(Number(f.valor_final ?? 0))) ||
      tryMatch(filhosPagos, f => toCents(Math.max(0, Number(f.valor_original ?? 0) - Number(f.desconto_valor ?? 0)))) ||
      tryMatch(filhosPagos, f => toCents(Number(f.valor_pago ?? 0))) ||
      tryMatch(filhosNaoCancel, f => toCents(Number(f.valor_final ?? 0)));

    if (matched) {
      for (const item of matched) {
        ensureCat(item.cat).arrec_lote_cents += item.cents;
        valorEfetivoPorInscricaoCents.set(item.id, item.cents);
      }
    } else {
      saldoLotesNaoIndividualizadoCents += valCents;
      lotesNaoIndividualizadosIds.push(l.id);
    }
  }

  const subtotalAsaas: FinItem = {
    count: asaas.pix_online.count + asaas.pix_balcao.count + asaas.cartao_online.count + asaas.lotes_asaas.count,
    total: round2(asaas.pix_online.total + asaas.pix_balcao.total + asaas.cartao_online.total + asaas.lotes_asaas.total),
  };
  const subtotalBalcao: FinItem = {
    count: balcao.pix_caixa.count + balcao.cartao_maquineta.count + balcao.cartao_debito.count + balcao.dinheiro.count + balcao.sem_caixa.count + balcao.lotes_caixa.count,
    total: round2(balcao.pix_caixa.total + balcao.cartao_maquineta.total + balcao.cartao_debito.total + balcao.dinheiro.total + balcao.sem_caixa.total + balcao.lotes_caixa.total),
  };
  const subtotalNaoIdentificado: FinItem = {
    count: naoIdentificado.individuais.count + naoIdentificado.lotes_sem_vinculo.count,
    total: round2(naoIdentificado.individuais.total + naoIdentificado.lotes_sem_vinculo.total),
  };

  const formas_pagamento = [...formasPagamentoMap.entries()]
    .map(([forma, v]) => ({ forma, count: v.count, total: round2(v.total) }))
    .sort((a, b) => b.total - a.total);

  // Consolidação por Tipo de Inscrição + validação automática em centavos
  let sumCatIndCents = 0;
  let sumCatLoteCents = 0;
  let sumCatPagas = 0;
  let sumCatPagosInd = 0;
  let sumCatPagosLote = 0;

  const categorias: ArrecadacaoPorTipoItem[] = [...catMap.values()]
    .map(c => {
      const catTotalCents = c.arrec_ind_cents + c.arrec_lote_cents;
      sumCatIndCents += c.arrec_ind_cents;
      sumCatLoteCents += c.arrec_lote_cents;
      sumCatPagas += c.total_pagas;
      sumCatPagosInd += c.pagos_individuais;
      sumCatPagosLote += c.pagos_lotes;
      return {
        tipo_inscricao: c.tipo_inscricao,
        total_inscritos: c.total_inscritos,
        pagos_individuais: c.pagos_individuais,
        pagos_lotes: c.pagos_lotes,
        total_pagas: c.total_pagas,
        isentos: c.isentos,
        pendentes: c.pendentes,
        arrecadacao_individual: fromCents(c.arrec_ind_cents),
        arrecadacao_lotes: fromCents(c.arrec_lote_cents),
        arrecadacao_total: fromCents(catTotalCents),
        percentual: totalArrecadadoCents > 0 ? round2((catTotalCents / totalArrecadadoCents) * 100) : 0,
      };
    })
    .sort((a, b) =>
      b.arrecadacao_total - a.arrecadacao_total ||
      b.total_pagas - a.total_pagas ||
      b.total_inscritos - a.total_inscritos ||
      a.tipo_inscricao.localeCompare(b.tipo_inscricao, 'pt-BR')
    );

  const totalCatLotesComSaldoCents = sumCatLoteCents + saldoLotesNaoIndividualizadoCents;
  const totalPorTipoCents = sumCatIndCents + totalCatLotesComSaldoCents;
  const diferencaCentavos = totalPorTipoCents - totalArrecadadoCents;

  // ── 3. SEÇÃO 6.2 — DESCONTOS DO EVENTO (QUANDO CONTEXTO FORNECIDO) ────────
  let descontosEvento: DescontosEventoResumo | undefined;
  if (contextoDescontos) {
    const autorizacoes = contextoDescontos.autorizacoes || [];
    const tiposInscricao = contextoDescontos.tiposInscricao || [];
    const camposList = contextoDescontos.campos || [];

    const campoMap = new Map(camposList.map(c => [c.id, c]));
    const tipoPriceCentsMap = new Map<string, number>();
    for (const t of tiposInscricao) {
      const k = String(t.nome || '').trim().toUpperCase();
      if (k) tipoPriceCentsMap.set(k, toCents(Number(t.valor ?? 0)));
    }

    const inscById = new Map(inscricoes.map(i => [i.id, i]));
    const autByInscId = new Map<string, AutorizacaoDescontoInput>();

    // 6.2.5 Controle de autorizações & 6.2.4 Por supervisor
    const ctrlUtil = { count: 0, cents: 0 };
    const ctrlNaoUtil = { count: 0, cents: 0 };
    const ctrlCanc = { count: 0, cents: 0 };
    const ctrlNeg = { count: 0, cents: 0 };
    const ctrlPend = { count: 0, cents: 0 };

    type SupAcc = {
      supervisor: string;
      utilizados: number;
      parciais_count: number;
      parciais_cents: number;
      integrais_count: number;
      integrais_cents: number;
    };
    const supMap = new Map<string, SupAcc>();
    const ensureSup = (nome: string): SupAcc => {
      if (!supMap.has(nome)) {
        supMap.set(nome, {
          supervisor: nome,
          utilizados: 0,
          parciais_count: 0,
          parciais_cents: 0,
          integrais_count: 0,
          integrais_cents: 0,
        });
      }
      return supMap.get(nome)!;
    };

    for (const a of autorizacoes) {
      const st = String(a.status || '').toLowerCase();
      const descCents = toCents(Number(a.valor_desconto ?? 0));
      const finalCents = toCents(Number(a.valor_final ?? 0));
      const insc = a.inscricao_id ? inscById.get(a.inscricao_id) : undefined;
      const isUtilizada = Boolean((a.utilizado || st === 'utilizado') && a.inscricao_id && insc);

      if (isUtilizada && a.inscricao_id) {
        autByInscId.set(a.inscricao_id, a);
        ctrlUtil.count++;
        ctrlUtil.cents += descCents;

        const supLabel = String(a.supervisor_nome || a.supervisor_email || 'Supervisor não identificado').trim();
        const sup = ensureSup(supLabel);
        sup.utilizados++;
        if (finalCents <= 0 || insc?.status_pagamento === 'isento') {
          sup.integrais_count++;
          sup.integrais_cents += descCents;
        } else {
          sup.parciais_count++;
          sup.parciais_cents += descCents;
        }
      } else if (st === 'cancelado') {
        ctrlCanc.count++;
        ctrlCanc.cents += descCents;
      } else if (st === 'negado' || st === 'recusado') {
        ctrlNeg.count++;
        ctrlNeg.cents += descCents;
      } else if (st === 'pendente') {
        ctrlPend.count++;
        ctrlPend.cents += descCents;
      } else if (st === 'autorizado') {
        ctrlNaoUtil.count++;
        ctrlNaoUtil.cents += descCents;
      }
    }

    // Acumuladores por categoria, campo missionário e isenções
    const cmBeneficiariosSet = new Set<string>();
    const oficiaisBeneficiariosSet = new Set<string>();
    const renunciaBeneficiariosSet = new Set<string>();

    let cmPagasCount = 0;
    let cmPagasCents = 0;
    let cmIsentasCount = 0;
    let cmIsentasCents = 0;

    let manualParcialCount = 0;
    let manualParcialCents = 0;
    let manualIntegralCount = 0;
    let manualIntegralCents = 0;

    let isencoesInstitucionais = 0;
    let isencoesEquipeApoio = 0;
    const isencoesDiretasItens: IsencaoDiretaSemAutorizacaoItem[] = [];
    let isencoesDiretasCents = 0;

    let brutoPagasCents = 0;
    let outrasDiferencasCents = 0;
    let pagasCountReconc = 0;

    const alertas: string[] = [];
    let descSemAutCount = 0;

    type DescTipoAcc = {
      tipo_inscricao: string;
      beneficiarios: Set<string>;
      auto_cents: number;
      parcial_cents: number;
      integral_cents: number;
    };
    const descTipoMap = new Map<string, DescTipoAcc>();
    const ensureDescTipo = (catLabel: string): DescTipoAcc => {
      if (!descTipoMap.has(catLabel)) {
        descTipoMap.set(catLabel, {
          tipo_inscricao: catLabel,
          beneficiarios: new Set<string>(),
          auto_cents: 0,
          parcial_cents: 0,
          integral_cents: 0,
        });
      }
      return descTipoMap.get(catLabel)!;
    };

    type DescCmCampoAcc = {
      campo_id: string | null;
      campo_nome: string;
      beneficiarios: Set<string>;
      pagas: number;
      isentas: number;
      bruto_cents: number;
      desc_cents: number;
      apos_desc_cents: number;
    };
    const descCmCampoMap = new Map<string, DescCmCampoAcc>();
    const ensureDescCmCampo = (campoId: string | null, campoNome: string): DescCmCampoAcc => {
      const key = campoId || campoNome;
      if (!descCmCampoMap.has(key)) {
        descCmCampoMap.set(key, {
          campo_id: campoId,
          campo_nome: campoNome,
          beneficiarios: new Set<string>(),
          pagas: 0,
          isentas: 0,
          bruto_cents: 0,
          desc_cents: 0,
          apos_desc_cents: 0,
        });
      }
      return descCmCampoMap.get(key)!;
    };

    for (const i of inscricoes) {
      const st = String(i.status_pagamento || '').toLowerCase();
      if (st !== 'pago' && st !== 'isento') continue;

      const catLabel = String(i.tipo_inscricao || '').trim() || 'NÃO INFORMADO';
      const catUpper = catLabel.toUpperCase();
      const catNorm = normText(catLabel);
      const campo = i.campo_id ? campoMap.get(i.campo_id) : undefined;
      const snap = (i.ministro_snapshot || {}) as Record<string, unknown>;
      const isCMField = Boolean(
        campo?.is_campo_missionario ||
        snap.is_campo_missionario ||
        snap.campo_missionario ||
        catNorm.includes('CAMPO MISSION')
      );

      const vOrigCents = toCents(Number(i.valor_original ?? 0));
      const vDescColCents = toCents(Number(i.desconto_valor ?? 0));
      const precoRegularCents = resolverPrecoTabelaRegularCents(catUpper, tipoPriceCentsMap);

      const aut = autByInscId.get(i.id);
      const snapAut = snap.desconto_autorizado_supervisor as
        | { valor_desconto?: number; valor_original?: number }
        | undefined;

      // 1) Desconto automático de Campo Missionário (preserva tarifa histórica gravada em valor_original!)
      let descAutoCmCents = 0;
      let valorBrutoCents = vOrigCents;
      if (
        precoRegularCents > 0 &&
        vOrigCents > 0 &&
        vOrigCents < precoRegularCents &&
        (isCMField || (catNorm === 'PASTOR PRESIDENTE' && !aut && !snapAut))
      ) {
        descAutoCmCents = precoRegularCents - vOrigCents;
        valorBrutoCents = precoRegularCents;
      }

      // 2) Desconto manual (Supervisor)
      let descManualCents = 0;
      if (aut) {
        descManualCents = toCents(Number(aut.valor_desconto ?? 0));
      } else if (snapAut && typeof snapAut.valor_desconto === 'number') {
        descManualCents = toCents(snapAut.valor_desconto);
      } else if (vDescColCents > 0) {
        descManualCents = vDescColCents;
        descSemAutCount++;
      }

      if (descAutoCmCents > 0) {
        cmBeneficiariosSet.add(i.id);
        oficiaisBeneficiariosSet.add(i.id);
        renunciaBeneficiariosSet.add(i.id);

        if (st === 'pago') {
          cmPagasCount++;
          cmPagasCents += descAutoCmCents;
        } else {
          cmIsentasCount++;
          cmIsentasCents += descAutoCmCents;
        }

        const dt = ensureDescTipo(catLabel);
        dt.beneficiarios.add(i.id);
        dt.auto_cents += descAutoCmCents;

        const campoNome = campo?.nome || (i.campo_id ? `Campo ${i.campo_id}` : 'Sem campo vinculado');
        const cmc = ensureDescCmCampo(i.campo_id || null, campoNome);
        cmc.beneficiarios.add(i.id);
        if (st === 'pago') cmc.pagas++;
        else cmc.isentas++;
        cmc.bruto_cents += valorBrutoCents;
        cmc.desc_cents += descAutoCmCents;
        cmc.apos_desc_cents += vOrigCents;
      }

      if (st === 'pago') {
        pagasCountReconc++;
        brutoPagasCents += valorBrutoCents;

        if (descManualCents > 0) {
          manualParcialCount++;
          manualParcialCents += descManualCents;
          oficiaisBeneficiariosSet.add(i.id);
          renunciaBeneficiariosSet.add(i.id);

          const dt = ensureDescTipo(catLabel);
          dt.beneficiarios.add(i.id);
          dt.parcial_cents += descManualCents;
        }

        const vEfetivoCents = valorEfetivoPorInscricaoCents.get(i.id) ?? 0;
        const esperadoCents = valorBrutoCents - descAutoCmCents - descManualCents;
        outrasDiferencasCents += esperadoCents - vEfetivoCents;
      } else if (st === 'isento') {
        if (descManualCents > 0) {
          manualIntegralCount++;
          manualIntegralCents += descManualCents;
          oficiaisBeneficiariosSet.add(i.id);
          renunciaBeneficiariosSet.add(i.id);

          const dt = ensureDescTipo(catLabel);
          dt.beneficiarios.add(i.id);
          dt.integral_cents += descManualCents;
        } else if (catNorm === 'EQUIPE DE APOIO') {
          isencoesEquipeApoio++;
        } else if (precoRegularCents <= 0 && vOrigCents <= 0) {
          isencoesInstitucionais++;
        } else {
          // Isenção direta sem autorização vinculada (valor_original já reflete eventual CM sem duplicar)
          isencoesDiretasCents += vOrigCents;
          renunciaBeneficiariosSet.add(i.id);
          isencoesDiretasItens.push({
            inscricao_id: i.id,
            nome_inscrito: String(i.nome_inscrito || '—').trim(),
            categoria: catLabel,
            campo_nome: campo?.nome || '—',
            operador: String(i.operador_nome || '—').trim(),
            data: i.created_at || null,
            valor_original: fromCents(vOrigCents),
          });
        }
      }
    }

    if (descSemAutCount > 0) {
      alertas.push(`${descSemAutCount} inscrição(ões) com desconto_valor > 0 sem autorização correspondente em evento_desconto_autorizacoes.`);
    }
    if (saldoLotesNaoIndividualizadoCents > 0) {
      alertas.push(`Saldo de lotes não individualizado: R$ ${fromCents(saldoLotesNaoIndividualizadoCents).toFixed(2)} (${lotesNaoIndividualizadosIds.length} lote(s)).`);
    }

    const totalAutoCmCents = cmPagasCents + cmIsentasCents;
    const totalOficiaisCents = totalAutoCmCents + manualParcialCents + manualIntegralCents;
    const totalRenunciaCents = totalOficiaisCents + isencoesDiretasCents;

    // Reconciliação em centavos das inscrições pagas
    // brutoPagas - cmPagas - manualParcial - outrasDiferencas === totalArrecadado
    const calculadoLiquidoCents =
      brutoPagasCents - cmPagasCents - manualParcialCents - outrasDiferencasCents;
    const difReconcPagasCents = calculadoLiquidoCents - totalArrecadadoCents;
    if (difReconcPagasCents !== 0) {
      alertas.push(`Divergência na reconciliação de pagas: ${difReconcPagasCents} centavo(s).`);
    }

    const porTipo: DescontoPorTipoItem[] = [...descTipoMap.values()]
      .map(d => {
        const tot = d.auto_cents + d.parcial_cents + d.integral_cents;
        return {
          tipo_inscricao: d.tipo_inscricao,
          beneficiarios_unicos: d.beneficiarios.size,
          desconto_automatico: fromCents(d.auto_cents),
          manual_parcial: fromCents(d.parcial_cents),
          manual_integral: fromCents(d.integral_cents),
          total_descontos: fromCents(tot),
        };
      })
      .sort((a, b) => b.total_descontos - a.total_descontos || a.tipo_inscricao.localeCompare(b.tipo_inscricao, 'pt-BR'));

    const porCampoMissionario: DescontoPorCampoMissionarioItem[] = [...descCmCampoMap.values()]
      .map(c => ({
        campo_id: c.campo_id,
        campo_nome: c.campo_nome,
        beneficiarios_unicos: c.beneficiarios.size,
        pagas: c.pagas,
        isentas: c.isentas,
        valor_bruto: fromCents(c.bruto_cents),
        desconto_automatico: fromCents(c.desc_cents),
        valor_apos_desconto: fromCents(c.apos_desc_cents),
      }))
      .sort((a, b) => b.desconto_automatico - a.desconto_automatico || a.campo_nome.localeCompare(b.campo_nome, 'pt-BR'));

    const porSupervisor: DescontoPorSupervisorItem[] = [...supMap.values()]
      .map(s => ({
        supervisor: s.supervisor,
        utilizados: s.utilizados,
        parciais_count: s.parciais_count,
        parciais_total: fromCents(s.parciais_cents),
        integrais_count: s.integrais_count,
        integrais_total: fromCents(s.integrais_cents),
        total: fromCents(s.parciais_cents + s.integrais_cents),
      }))
      .sort((a, b) => b.total - a.total || a.supervisor.localeCompare(b.supervisor, 'pt-BR'));

    isencoesDiretasItens.sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')));

    descontosEvento = {
      resumo: {
        descontos_automaticos_cm: {
          beneficiarios: cmBeneficiariosSet.size,
          total: fromCents(totalAutoCmCents),
          pagas_count: cmPagasCount,
          pagas_total: fromCents(cmPagasCents),
          isentas_count: cmIsentasCount,
          isentas_total: fromCents(cmIsentasCents),
        },
        descontos_manuais_parciais: {
          beneficiarios: manualParcialCount,
          total: fromCents(manualParcialCents),
        },
        descontos_manuais_integrais: {
          beneficiarios: manualIntegralCount,
          total: fromCents(manualIntegralCents),
        },
        total_descontos_oficiais: {
          beneficiarios_unicos: oficiaisBeneficiariosSet.size,
          total: fromCents(totalOficiaisCents),
        },
        isencoes_diretas_sem_autorizacao: {
          beneficiarios: isencoesDiretasItens.length,
          total: fromCents(isencoesDiretasCents),
        },
        renuncia_financeira_total: {
          beneficiarios_unicos: renunciaBeneficiariosSet.size,
          total: fromCents(totalRenunciaCents),
        },
      },
      por_tipo: porTipo,
      por_campo_missionario: porCampoMissionario,
      por_supervisor: porSupervisor,
      controle_autorizacoes: {
        utilizadas: { count: ctrlUtil.count, total: fromCents(ctrlUtil.cents) },
        nao_utilizadas: { count: ctrlNaoUtil.count, total: fromCents(ctrlNaoUtil.cents) },
        canceladas: { count: ctrlCanc.count, total: fromCents(ctrlCanc.cents) },
        negadas: { count: ctrlNeg.count, total: fromCents(ctrlNeg.cents) },
        pendentes: { count: ctrlPend.count, total: fromCents(ctrlPend.cents) },
        total_solicitacoes: autorizacoes.length,
      },
      isencoes: {
        institucionais: isencoesInstitucionais,
        equipe_apoio: isencoesEquipeApoio,
        descontos_integrais_autorizados: {
          count: manualIntegralCount,
          total: fromCents(manualIntegralCents),
        },
        diretas_sem_autorizacao: {
          count: isencoesDiretasItens.length,
          total: fromCents(isencoesDiretasCents),
          itens: isencoesDiretasItens,
        },
        total_isencoes: totalIsentos,
      },
      reconciliacao_pagas: {
        pagas: pagasCountReconc,
        valor_bruto_pagas: fromCents(brutoPagasCents),
        descontos_automaticos_pagas: fromCents(cmPagasCents),
        descontos_manuais_parciais: fromCents(manualParcialCents),
        outras_diferencas_financeiras: fromCents(outrasDiferencasCents),
        arrecadacao_liquida: fromCents(totalArrecadadoCents),
        diferenca_centavos: difReconcPagasCents,
        reconciliado_em_centavos: difReconcPagasCents === 0,
      },
      alertas,
    };
  }

  return {
    total_arrecadado: fromCents(totalArrecadadoCents),
    total_a_receber: fromCents(totalAReceberCents),
    total_pagos: totalPagos,
    total_lotes_pagos: totalLotesPagos,
    total_isentos: totalIsentos,
    total_pendentes: totalPendentes,
    formas_pagamento,
    consolidado_detalhado: {
      asaas: {
        pix_online: roundItem(asaas.pix_online),
        pix_balcao: roundItem(asaas.pix_balcao),
        cartao_online: roundItem(asaas.cartao_online),
        lotes_asaas: roundItem(asaas.lotes_asaas),
        subtotal: subtotalAsaas,
      },
      balcao: {
        pix_caixa: roundItem(balcao.pix_caixa),
        cartao_maquineta: roundItem(balcao.cartao_maquineta),
        cartao_debito: roundItem(balcao.cartao_debito),
        dinheiro: roundItem(balcao.dinheiro),
        sem_caixa: roundItem(balcao.sem_caixa),
        lotes_caixa: roundItem(balcao.lotes_caixa),
        subtotal: subtotalBalcao,
      },
      nao_identificado: {
        individuais: roundItem(naoIdentificado.individuais),
        lotes_sem_vinculo: roundItem(naoIdentificado.lotes_sem_vinculo),
        subtotal: subtotalNaoIdentificado,
      },
    },
    arrecadacao_por_tipo: {
      categorias,
      saldo_lotes_nao_individualizado: fromCents(saldoLotesNaoIndividualizadoCents),
      lotes_nao_individualizados_ids: lotesNaoIndividualizadosIds,
      total_pagas: sumCatPagas,
      total_pagos_individuais: sumCatPagosInd,
      total_pagos_lotes: sumCatPagosLote,
      total_arrecadacao_individual: fromCents(sumCatIndCents),
      total_arrecadacao_lotes: fromCents(totalCatLotesComSaldoCents),
      total_arrecadacao_geral: fromCents(totalPorTipoCents),
      reconciliado_em_centavos: diferencaCentavos === 0,
      diferenca_centavos: diferencaCentavos,
    },
    descontos_evento: descontosEvento,
  };
}
