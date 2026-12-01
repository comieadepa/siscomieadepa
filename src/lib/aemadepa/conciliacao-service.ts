import { createServerClient } from '@/lib/supabase-server';
import { asaasFetch, getAsaasPayment } from '@/lib/asaas';
import { VALOR_CARTEIRINHA_AEMADEPA } from '@/lib/aemadepa/constants';
import { logDB } from '@/lib/audit';
import { obterDadosReciboAemadepa } from '@/lib/aemadepa/recibo-service';
import { enviarReciboAemadepaEmail } from '@/lib/aemadepa/recibo-email-service';

export const STATUS_ASAAS_CONFIRMADOS = new Set([
  'RECEIVED',
  'CONFIRMED',
]);

export const STATUS_LOCAIS_PAGOS = new Set([
  'pago',
  'em_impressao',
  'impressa',
  'entregue',
]);

export const STATUS_LOCAIS_PENDENTES = new Set([
  'aguardando_pagamento',
  'processando_cobranca',
]);

export interface ResultadoVerificacaoPagamentoAemadepa {
  ok: boolean;
  conciliado: boolean;
  jaPago: boolean;
  pagoNoAsaas: boolean;
  statusLocal: string;
  statusAsaas: string | null;
  asaasPaymentId: string | null;
  pagoEm: string | null;
  valor: number | null;
  mensagem: string;
  httpStatus?: number;
  solicitacaoId?: string;
  associadaId?: string;
  ministroId?: string;
  via?: number;
}

/**
 * Traduz status ASAAS para rótulo legível ao operador
 */
export function traduzirStatusAsaas(status: string | null | undefined): string {
  const map: Record<string, string> = {
    PENDING: 'Aguardando pagamento',
    AWAITING_RISK_ANALYSIS: 'Em análise de risco',
    CONFIRMED: 'Confirmado',
    RECEIVED: 'Recebido',
    RECEIVED_IN_CASH: 'Recebido em dinheiro',
    OVERDUE: 'Vencido',
    REFUNDED: 'Estornado',
    REFUND_REQUESTED: 'Estorno solicitado',
    DELETED: 'Removido/Cancelado',
    CANCELLED: 'Cancelado',
  };
  if (!status) return 'Desconhecido';
  return map[status.toUpperCase()] || status;
}

/**
 * Executa efeitos pós-baixa financeira (notificação administrativa + recibo automático)
 * com deduplicação estrita. Seguro para execução em after().
 */
export async function executarPosBaixaAemadepa(params: {
  solicitacaoId: string;
  associadaId: string;
  ministroId: string;
  via: number;
  valor: number;
  asaasPaymentId: string;
  pagoEm: string;
  origem: 'webhook' | 'verificacao_manual';
  operadorId?: string | null;
  operadorEmail?: string | null;
  eventoAsaas?: string;
}): Promise<void> {
  const asyncClient = createServerClient();

  void logDB({
    userId: params.operadorId || undefined,
    userEmail: params.operadorEmail || undefined,
    acao: 'baixa_financeira',
    modulo: 'secretaria',
    entidade: 'aemadepa_carteirinhas_solicitacoes',
    entidadeId: params.solicitacaoId,
    descricao:
      params.origem === 'webhook'
        ? `Pagamento de Carteirinha AEMADEPA (${params.via}ª Via) confirmado via ASAAS: R$ ${params.valor.toFixed(2)}`
        : `Pagamento de Carteirinha AEMADEPA (${params.via}ª Via) conciliado via verificação direta ASAAS: R$ ${params.valor.toFixed(2)}`,
    status: 'sucesso',
    detalhes: {
      solicitacaoId: params.solicitacaoId,
      associadaId: params.associadaId,
      ministroId: params.ministroId,
      via: params.via,
      valor: params.valor,
      asaasPaymentId: params.asaasPaymentId,
      origem: params.origem,
      event: params.eventoAsaas || null,
      pagoEm: params.pagoEm,
    },
  });

  // Notificação administrativa com deduplicação por solicitacao_id
  try {
    const { data: notifExiste } = await asyncClient
      .from('admin_notifications')
      .select('id')
      .eq('type', 'aemadepa_carteirinha')
      .contains('data', { solicitacao_id: params.solicitacaoId })
      .maybeSingle();

    if (!notifExiste) {
      const { data: associada } = await asyncClient
        .from('aemadepa_associadas')
        .select('nome')
        .eq('id', params.associadaId)
        .maybeSingle();

      const nomeAssociada = associada?.nome || 'Associada';

      await asyncClient.from('admin_notifications').insert({
        type: 'aemadepa_carteirinha',
        title: 'Nova Carteirinha AEMADEPA Pronta para Impressão',
        message: `Pagamento confirmado da ${params.via}ª via da carteirinha de ${nomeAssociada}. Disponível na fila de impressão da Secretaria.`,
        data: {
          solicitacao_id: params.solicitacaoId,
          associada_id: params.associadaId,
          ministro_id: params.ministroId,
          nome_associada: nomeAssociada,
          via: params.via,
          link: '/aemadepa',
        },
        is_read: false,
      });
    }
  } catch (notifErr: any) {
    console.error('[AEMADEPA CONCILIACAO] Falha ao registrar notificação administrativa:', notifErr?.message);
  }

  // Emissão e envio automático do Recibo Institucional AEMADEPA (com deduplicação dupla: observações + audit_logs)
  try {
    const [{ data: solAtualRec }, { data: reciboLogExiste }] = await Promise.all([
      asyncClient
        .from('aemadepa_carteirinhas_solicitacoes')
        .select('observacoes')
        .eq('id', params.solicitacaoId)
        .maybeSingle(),
      asyncClient
        .from('audit_logs')
        .select('id')
        .eq('tabela_afetada', 'aemadepa_recibo')
        .eq('resource_id', params.solicitacaoId)
        .eq('status', 'sucesso')
        .limit(1)
        .maybeSingle(),
    ]);

    const jaEnviado = Boolean(
      reciboLogExiste ||
      (solAtualRec?.observacoes && solAtualRec.observacoes.includes('[Recibo Automático Emitido em'))
    );

    if (!jaEnviado) {
      const resDadosRecibo = await obterDadosReciboAemadepa(params.solicitacaoId);
      if (resDadosRecibo.ok && resDadosRecibo.dados) {
        const resEnvio = await enviarReciboAemadepaEmail(resDadosRecibo.dados);
        const dataHoraStr = new Date().toLocaleString('pt-BR', { timeZone: 'America/Belem' });
        const msgHistorico = resEnvio.sucesso
          ? `[Recibo Automático Emitido em ${dataHoraStr}] Nº ${resDadosRecibo.dados.numeroRecibo} enviado para ${resEnvio.destinatario} (ID: ${resEnvio.messageId || 'simulado'})`
          : `[Recibo Automático - Tentativa em ${dataHoraStr}] Nº ${resDadosRecibo.dados.numeroRecibo} para ${resEnvio.destinatario}: ${resEnvio.erro}`;

        const obsBase = solAtualRec?.observacoes || '';
        const novasObs = obsBase ? `${obsBase}\n${msgHistorico}` : msgHistorico;

        await asyncClient
          .from('aemadepa_carteirinhas_solicitacoes')
          .update({ observacoes: novasObs, updated_at: new Date().toISOString() })
          .eq('id', params.solicitacaoId);

        void logDB({
          userId: params.operadorId || undefined,
          userEmail: params.operadorEmail || undefined,
          acao: 'enviar_email',
          modulo: 'secretaria',
          entidade: 'aemadepa_recibo',
          entidadeId: params.solicitacaoId,
          descricao: `Recibo automático ${resDadosRecibo.dados.numeroRecibo} processado (${params.origem}) para ${resEnvio.destinatario}`,
          status: resEnvio.sucesso ? 'sucesso' : 'erro',
          detalhes: {
            solicitacaoId: params.solicitacaoId,
            numeroRecibo: resDadosRecibo.dados.numeroRecibo,
            destinatario: resEnvio.destinatario,
            sucesso: resEnvio.sucesso,
            origem: params.origem,
          },
        });
      }
    }
  } catch (reciboErr: any) {
    console.error('[AEMADEPA CONCILIACAO] Falha ao emitir recibo automático:', reciboErr?.message);
  }
}

/**
 * Consulta diretamente a cobrança de uma solicitação AEMADEPA na API do ASAAS
 * e concilia automaticamente de forma idempotente quando o pagamento estiver confirmado.
 *
 * Garantias:
 * - Nunca gera nova cobrança no ASAAS.
 * - Preserva integralmente solicitações já pagas, em impressão, impressas ou entregues.
 * - Usa trava condicional atômica no UPDATE para evitar duplicidade com webhook concorrente.
 */
export async function verificarEConciliarPagamentoAemadepa(
  solicitacaoId: string,
  operador?: { userId?: string | null; userEmail?: string | null }
): Promise<ResultadoVerificacaoPagamentoAemadepa> {
  const supabase = createServerClient();

  // 1. Busca solicitação no banco
  const { data: solicitacao, error: solErr } = await supabase
    .from('aemadepa_carteirinhas_solicitacoes')
    .select(
      'id, associada_id, ministro_id, valor, via, forma_pagamento, asaas_payment_id, asaas_customer_id, status, pago_em, observacoes'
    )
    .eq('id', solicitacaoId)
    .maybeSingle();

  if (solErr || !solicitacao) {
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: 'desconhecido',
      statusAsaas: null,
      asaasPaymentId: null,
      pagoEm: null,
      valor: null,
      mensagem: 'Solicitação de carteirinha não encontrada.',
      httpStatus: 404,
    };
  }

  const valorEsperado = Number(solicitacao.valor || VALOR_CARTEIRINHA_AEMADEPA);

  // 2. Idempotência: se já está pago ou avançado na fila (em_impressao, impressa, entregue), preserva intacto
  if (STATUS_LOCAIS_PAGOS.has(solicitacao.status)) {
    return {
      ok: true,
      conciliado: false,
      jaPago: true,
      pagoNoAsaas: true,
      statusLocal: solicitacao.status,
      statusAsaas: null,
      asaasPaymentId: solicitacao.asaas_payment_id || null,
      pagoEm: solicitacao.pago_em || null,
      valor: valorEsperado,
      mensagem: 'Esta solicitação já consta como paga e liberada no sistema.',
      httpStatus: 200,
    };
  }

  // 3. Somente cobranças PIX/ASAAS podem ser verificadas no gateway
  const forma = solicitacao.forma_pagamento || 'pix_asaas';
  if (forma !== 'pix_asaas') {
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas: null,
      asaasPaymentId: solicitacao.asaas_payment_id || null,
      pagoEm: solicitacao.pago_em || null,
      valor: valorEsperado,
      mensagem: `Forma de pagamento "${forma}" não possui cobrança ASAAS para verificação.`,
      httpStatus: 422,
    };
  }

  if (solicitacao.status === 'cancelada') {
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas: null,
      asaasPaymentId: solicitacao.asaas_payment_id || null,
      pagoEm: solicitacao.pago_em || null,
      valor: valorEsperado,
      mensagem:
        'Solicitação cancelada não é reativada automaticamente. Encaminhe para análise administrativa.',
      httpStatus: 422,
    };
  }

  if (!STATUS_LOCAIS_PENDENTES.has(solicitacao.status)) {
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas: null,
      asaasPaymentId: solicitacao.asaas_payment_id || null,
      pagoEm: solicitacao.pago_em || null,
      valor: valorEsperado,
      mensagem: `Não é possível verificar pagamento para solicitação com status "${solicitacao.status}".`,
      httpStatus: 422,
    };
  }

  // 4. Consulta direta ao ASAAS (por asaas_payment_id ou fallback por externalReference; NUNCA cria cobrança)
  let paymentData: any = null;
  let asaasPaymentId = solicitacao.asaas_payment_id || null;

  if (asaasPaymentId) {
    try {
      paymentData = await getAsaasPayment(asaasPaymentId);
    } catch (err: any) {
      console.error('[AEMADEPA VERIFICAR PAGAMENTO] Erro ao consultar por paymentId:', err?.message);
      return {
        ok: false,
        conciliado: false,
        jaPago: false,
        pagoNoAsaas: false,
        statusLocal: solicitacao.status,
        statusAsaas: null,
        asaasPaymentId,
        pagoEm: null,
        valor: valorEsperado,
        mensagem: `Falha ao consultar cobrança no ASAAS: ${err?.message || 'erro de comunicação'}.`,
        httpStatus: 502,
      };
    }
  } else {
    try {
      const extRef = `aemadepa_carteirinha:${solicitacao.id}`;
      const listRes = await asaasFetch(
        `/payments?externalReference=${encodeURIComponent(extRef)}&limit=5`,
        { method: 'GET' }
      );
      const items = Array.isArray(listRes?.data) ? listRes.data : [];
      // Prioriza eventual cobrança já confirmada/recebida, depois a mais recente não deletada
      paymentData =
        items.find((p: any) => STATUS_ASAAS_CONFIRMADOS.has(String(p?.status || '').toUpperCase())) ||
        items.find((p: any) => !p?.deleted) ||
        items[0] ||
        null;
      if (paymentData?.id) {
        asaasPaymentId = String(paymentData.id);
      }
    } catch (err: any) {
      console.error('[AEMADEPA VERIFICAR PAGAMENTO] Erro ao buscar por externalReference:', err?.message);
      return {
        ok: false,
        conciliado: false,
        jaPago: false,
        pagoNoAsaas: false,
        statusLocal: solicitacao.status,
        statusAsaas: null,
        asaasPaymentId: null,
        pagoEm: null,
        valor: valorEsperado,
        mensagem: `Falha ao consultar cobrança no ASAAS: ${err?.message || 'erro de comunicação'}.`,
        httpStatus: 502,
      };
    }
  }

  if (!paymentData?.id) {
    return {
      ok: true,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas: null,
      asaasPaymentId: null,
      pagoEm: null,
      valor: valorEsperado,
      mensagem: 'Nenhuma cobrança localizada no ASAAS para esta solicitação.',
      httpStatus: 200,
    };
  }

  const statusAsaas = String(paymentData.status || '').toUpperCase();
  const valorAsaas = Number(paymentData.value || 0);
  const expectedExternalRef = `aemadepa_carteirinha:${solicitacao.id}`;
  const receivedExternalRef = String(paymentData.externalReference || '').trim();

  // 5. Validação rigorosa da identidade da cobrança (paymentId, externalReference, customer e deleted)
  if (paymentData.deleted === true) {
    return {
      ok: true,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas: 'DELETED',
      asaasPaymentId: String(paymentData.id),
      pagoEm: null,
      valor: valorAsaas || valorEsperado,
      mensagem: 'Cobrança consta como removida/cancelada no ASAAS.',
      httpStatus: 200,
    };
  }

  if (solicitacao.asaas_payment_id && String(paymentData.id) !== String(solicitacao.asaas_payment_id)) {
    void logDB({
      userId: operador?.userId || undefined,
      userEmail: operador?.userEmail || undefined,
      acao: 'erro_critico',
      modulo: 'secretaria',
      entidade: 'aemadepa_carteirinhas_solicitacoes',
      entidadeId: solicitacao.id,
      descricao: `Conciliação bloqueada por divergência de Payment ID no ASAAS: cadastrado ${solicitacao.asaas_payment_id}, retornado ${paymentData.id}`,
      status: 'erro',
      detalhes: { solicitacaoId: solicitacao.id, cadastrado: solicitacao.asaas_payment_id, retornado: paymentData.id },
    });
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas,
      asaasPaymentId: String(paymentData.id),
      pagoEm: null,
      valor: valorAsaas,
      mensagem: 'Identificador da cobrança retornado pelo ASAAS diverge da solicitação vinculada.',
      httpStatus: 422,
    };
  }

  if (receivedExternalRef && receivedExternalRef !== expectedExternalRef) {
    void logDB({
      userId: operador?.userId || undefined,
      userEmail: operador?.userEmail || undefined,
      acao: 'erro_critico',
      modulo: 'secretaria',
      entidade: 'aemadepa_carteirinhas_solicitacoes',
      entidadeId: solicitacao.id,
      descricao: `Conciliação bloqueada por divergência de externalReference: esperado ${expectedExternalRef}, retornado ${receivedExternalRef}`,
      status: 'erro',
      detalhes: { solicitacaoId: solicitacao.id, asaasPaymentId: paymentData.id, expectedExternalRef, receivedExternalRef },
    });
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas,
      asaasPaymentId: String(paymentData.id),
      pagoEm: null,
      valor: valorAsaas,
      mensagem: 'A cobrança localizada no ASAAS pertence a outra referência e não pode ser vinculada a este pedido.',
      httpStatus: 422,
    };
  }

  if (solicitacao.asaas_customer_id && paymentData.customer && String(paymentData.customer) !== String(solicitacao.asaas_customer_id)) {
    void logDB({
      userId: operador?.userId || undefined,
      userEmail: operador?.userEmail || undefined,
      acao: 'erro_critico',
      modulo: 'secretaria',
      entidade: 'aemadepa_carteirinhas_solicitacoes',
      entidadeId: solicitacao.id,
      descricao: `Conciliação bloqueada por divergência de pagador (customer) no ASAAS`,
      status: 'erro',
      detalhes: { solicitacaoId: solicitacao.id, asaasPaymentId: paymentData.id, expectedCustomer: solicitacao.asaas_customer_id, receivedCustomer: paymentData.customer },
    });
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas,
      asaasPaymentId: String(paymentData.id),
      pagoEm: null,
      valor: valorAsaas,
      mensagem: 'O pagador da cobrança no ASAAS diverge da associada vinculada à solicitação.',
      httpStatus: 422,
    };
  }

  // 6. Validação de billingType PIX para cobranças pix_asaas
  const billingTypeAsaas = String(paymentData.billingType || '').toUpperCase();
  if (billingTypeAsaas !== 'PIX') {
    void logDB({
      userId: operador?.userId || undefined,
      userEmail: operador?.userEmail || undefined,
      acao: 'erro_critico',
      modulo: 'secretaria',
      entidade: 'aemadepa_carteirinhas_solicitacoes',
      entidadeId: solicitacao.id,
      descricao: `Conciliação bloqueada por billingType incompatível: esperado PIX, retornado ${billingTypeAsaas || 'ausente'}`,
      status: 'erro',
      detalhes: {
        solicitacaoId: solicitacao.id,
        asaasPaymentId: paymentData.id,
        billingTypeAsaas,
        statusAsaas,
      },
    });
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas,
      asaasPaymentId: String(paymentData.id),
      pagoEm: null,
      valor: valorAsaas || valorEsperado,
      mensagem: `Cobrança no ASAAS possui modalidade "${billingTypeAsaas || 'desconhecida'}" (esperado: PIX). Encaminhe para análise administrativa.`,
      httpStatus: 422,
    };
  }

  // 7. Se NÃO está efetivamente pago no ASAAS (somente RECEIVED ou CONFIRMED), retorna status real sem alterar o banco
  if (!STATUS_ASAAS_CONFIRMADOS.has(statusAsaas)) {
    return {
      ok: true,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: false,
      statusLocal: solicitacao.status,
      statusAsaas,
      asaasPaymentId: String(paymentData.id),
      pagoEm: null,
      valor: valorAsaas || valorEsperado,
      mensagem: `Pagamento ainda não confirmado no ASAAS (status atual: ${traduzirStatusAsaas(statusAsaas)}).`,
      httpStatus: 200,
    };
  }

  // 8. Validação estrita do valor integral em centavos (zero tolerância)
  const valorAsaasCentavos = Math.round(valorAsaas * 100);
  const valorEsperadoCentavos = Math.round(valorEsperado * 100);
  if (valorEsperadoCentavos <= 0 || valorAsaasCentavos <= 0 || valorAsaasCentavos !== valorEsperadoCentavos) {
    void logDB({
      userId: operador?.userId || undefined,
      userEmail: operador?.userEmail || undefined,
      acao: 'erro_critico',
      modulo: 'secretaria',
      entidade: 'aemadepa_carteirinhas_solicitacoes',
      entidadeId: solicitacao.id,
      descricao: `Conciliação bloqueada por divergência de valor no ASAAS: recebido R$ ${valorAsaas.toFixed(2)}, esperado R$ ${valorEsperado.toFixed(2)}`,
      status: 'erro',
      detalhes: {
        solicitacaoId: solicitacao.id,
        asaasPaymentId: paymentData.id,
        valorAsaas,
        valorEsperado,
        statusAsaas,
      },
    });

    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: true,
      statusLocal: solicitacao.status,
      statusAsaas,
      asaasPaymentId: String(paymentData.id),
      pagoEm: null,
      valor: valorAsaas,
      mensagem: `Valor recebido no ASAAS (R$ ${valorAsaas.toFixed(2)}) diverge do valor da solicitação (R$ ${valorEsperado.toFixed(2)}).`,
      httpStatus: 422,
    };
  }

  // 7. Pagamento confirmado no ASAAS -> Conciliação atômica e idempotente
  const agoraIso = new Date().toISOString();
  const dataPagamentoReal =
    paymentData.paymentDate ||
    paymentData.confirmedDate ||
    paymentData.clientPaymentDate ||
    agoraIso;

  const dataHoraBr = new Date().toLocaleString('pt-BR', { timeZone: 'America/Belem' });
  const notaConciliacao = `[Conciliação Direta ASAAS em ${dataHoraBr}] Pagamento ${paymentData.id} confirmado (${statusAsaas}, data real: ${dataPagamentoReal})${operador?.userEmail ? ` por ${operador.userEmail}` : ''}.`;
  const novasObs = solicitacao.observacoes
    ? `${solicitacao.observacoes}\n${notaConciliacao}`
    : notaConciliacao;

  const { data: solAtualizada, error: updErr } = await supabase
    .from('aemadepa_carteirinhas_solicitacoes')
    .update({
      status: 'pago',
      asaas_payment_id: String(paymentData.id),
      forma_pagamento: 'pix_asaas',
      pago_em: dataPagamentoReal,
      conciliado_em: agoraIso,
      observacoes: novasObs,
      updated_at: agoraIso,
    })
    .eq('id', solicitacao.id)
    .in('status', ['aguardando_pagamento', 'processando_cobranca'])
    .select('id, status, pago_em')
    .maybeSingle();

  if (updErr) {
    console.error('[AEMADEPA VERIFICAR PAGAMENTO] Erro ao atualizar banco:', updErr.message);
    return {
      ok: false,
      conciliado: false,
      jaPago: false,
      pagoNoAsaas: true,
      statusLocal: solicitacao.status,
      statusAsaas,
      asaasPaymentId: String(paymentData.id),
      pagoEm: null,
      valor: valorAsaas,
      mensagem: `Erro ao registrar pagamento confirmado no banco: ${updErr.message}`,
      httpStatus: 500,
    };
  }

  // Se outra requisição (ex: webhook) concluiu concorrentemente a baixa
  if (!solAtualizada) {
    const { data: recheck } = await supabase
      .from('aemadepa_carteirinhas_solicitacoes')
      .select('status, pago_em')
      .eq('id', solicitacao.id)
      .maybeSingle();

    return {
      ok: true,
      conciliado: false,
      jaPago: true,
      pagoNoAsaas: true,
      statusLocal: recheck?.status || 'pago',
      statusAsaas,
      asaasPaymentId: String(paymentData.id),
      pagoEm: recheck?.pago_em || dataPagamentoReal,
      valor: valorAsaas,
      mensagem: 'Pagamento já havia sido confirmado simultaneamente no sistema.',
      httpStatus: 200,
    };
  }

  return {
    ok: true,
    conciliado: true,
    jaPago: false,
    pagoNoAsaas: true,
    statusLocal: 'pago',
    statusAsaas,
    asaasPaymentId: String(paymentData.id),
    pagoEm: solAtualizada.pago_em || dataPagamentoReal,
    valor: valorAsaas,
    mensagem: 'Pagamento confirmado no ASAAS e conciliado com sucesso! Carteirinha liberada para impressão.',
    httpStatus: 200,
    solicitacaoId: solicitacao.id,
    associadaId: solicitacao.associada_id,
    ministroId: solicitacao.ministro_id,
    via: Number(solicitacao.via || 1),
  };
}
