export interface FinItem {
  count: number;
  total: number;
}

export interface InscricaoConsolidadoInput {
  id: string;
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
}

export interface LoteConsolidadoInput {
  id: string;
  status_pagamento?: string | null;
  valor_total?: number | null;
  asaas_payment_id?: string | null;
  caixa_sessao_id?: string | null;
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
}

const round2 = (n: number) => Math.round(n * 100) / 100;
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
 */
export function calcularConsolidadoFinanceiroEvento(
  inscricoes: InscricaoConsolidadoInput[],
  lotes: LoteConsolidadoInput[]
): ConsolidadoFinanceiroEvento {
  let totalArrecadado = 0;
  let totalAReceber = 0;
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

  // 1. Inscrições individuais (sem lote_id)
  for (const i of inscricoes) {
    if (i.status_pagamento === 'pago') {
      totalPagos++;
    } else if (i.status_pagamento === 'isento') {
      totalIsentos++;
    } else if (i.status_pagamento === 'pendente') {
      totalPendentes++;
      if (!i.lote_id) {
        totalAReceber += Number(i.valor_final ?? i.valor_original ?? 0);
      }
    }

    if (i.lote_id || i.status_pagamento !== 'pago') continue;

    const val = Number(i.valor_pago ?? i.valor_final ?? 0);
    const forma = (i.forma_pagamento || 'nao_informado').toLowerCase();
    totalArrecadado += val;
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

  // 2. Lotes (contabilizados uma única vez pelo registro pai)
  for (const l of lotes) {
    const val = Number(l.valor_total ?? 0);
    if (l.status_pagamento === 'pendente') {
      totalAReceber += val;
      continue;
    }
    if (l.status_pagamento !== 'pago') continue;

    totalLotesPagos++;
    totalArrecadado += val;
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

  return {
    total_arrecadado: round2(totalArrecadado),
    total_a_receber: round2(totalAReceber),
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
  };
}
