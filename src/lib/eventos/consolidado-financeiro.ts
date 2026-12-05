export interface FinItem {
  count: number;
  total: number;
}

export interface InscricaoConsolidadoInput {
  id: string;
  tipo_inscricao?: string | null;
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
}

export interface LoteConsolidadoInput {
  id: string;
  status_pagamento?: string | null;
  valor_total?: number | null;
  asaas_payment_id?: string | null;
  caixa_sessao_id?: string | null;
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

/**
 * Serviço financeiro centralizado para eventos:
 * - Contabiliza inscrições individuais pagas (!lote_id) uma única vez.
 * - Contabiliza lotes pagos (evento_lotes_inscricao) pelo registro pai, sem duplicar filhas.
 * - Separa ASAAS, Balcão e Origem Não Identificada.
 * - Apura Arrecadação por Tipo de Inscrição distribuindo lotes pagos sem rateios arbitrários
 *   e validando automaticamente a reconciliação em centavos contra o total arrecadado.
 */
export function calcularConsolidadoFinanceiroEvento(
  inscricoes: InscricaoConsolidadoInput[],
  lotes: LoteConsolidadoInput[]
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
    ): Array<{ cat: string; cents: number }> | null => {
      if (lista.length === 0) return null;
      let sum = 0;
      const items: Array<{ cat: string; cents: number }> = [];
      for (const f of lista) {
        const c = getValCents(f);
        sum += c;
        items.push({ cat: String(f.tipo_inscricao || '').trim() || 'NÃO INFORMADO', cents: c });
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
  };
}
