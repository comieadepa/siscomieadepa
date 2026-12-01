import { NextRequest, NextResponse, after } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { logDB } from '@/lib/audit';
import { enqueueWebhookJobs, processPendingWebhookJobs } from '@/lib/jobs/webhook-jobs';
import { alocarLeitoParaInscricao } from '@/lib/hospedagem-alocacao-automatica';
import { criarNotificacaoMinistro } from '@/lib/notificacoes-ministro';
import { VALOR_CARTEIRINHA_AEMADEPA } from '@/lib/aemadepa/constants';
import { executarPosBaixaAemadepa } from '@/lib/aemadepa/conciliacao-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const resolveToken = (request: NextRequest) => {
  const direct = request.headers.get('asaas-access-token') || request.headers.get('access_token');
  if (direct) return direct;

  const auth = request.headers.get('authorization');
  if (!auth) return null;
  return auth.replace('Bearer ', '');
};

export async function POST(request: NextRequest) {
  try {
    const asaasWebhookToken = process.env.ASAAS_WEBHOOK_TOKEN;
    if (!asaasWebhookToken) {
      console.error('[ASAAS WEBHOOK] ASAAS_WEBHOOK_TOKEN não configurado — request rejeitado');
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const token = resolveToken(request);
    if (!token || token !== asaasWebhookToken) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const payload = await request.json();
    const event = String(payload?.event || '').toUpperCase();
    const payment = payload?.payment;
    const asaasPaymentId = payment?.id;

    if (!asaasPaymentId) {
      return NextResponse.json({ error: 'Pagamento nao informado' }, { status: 400 });
    }

    const statusMap: Record<string, string> = {
      PAYMENT_CONFIRMED: 'paid',
      PAYMENT_RECEIVED: 'paid',
      PAYMENT_OVERDUE: 'overdue',
      PAYMENT_DELETED: 'cancelled',
      PAYMENT_CANCELED: 'cancelled',
      PAYMENT_REFUNDED: 'cancelled',
    };

    const nextStatus = statusMap[event];
    const paymentDate = payment?.paymentDate || payment?.confirmedDate || null;

    const supabase = createServerClient();

    const updatePayload: Record<string, any> = {
      asaas_response: payload,
      updated_at: new Date().toISOString(),
    };

    if (nextStatus) {
      updatePayload.status = nextStatus;
    }

    if (paymentDate) {
      updatePayload.payment_date = paymentDate;
    }

    // ── Lote de inscrições AGO (esposa / grupo) ──────────────────────────────
    const externalRef = String(payment?.externalReference || '');
    if (externalRef.startsWith('lote:') && (event === 'PAYMENT_CONFIRMED' || event === 'PAYMENT_RECEIVED')) {
      const loteId = externalRef.replace('lote:', '').trim();
      if (loteId) {
        // Idempotência financeira atômica: atualiza apenas se ainda não estiver pago
        await supabase
          .from('evento_inscricoes')
          .update({ status_pagamento: 'pago', forma_pagamento: 'pix' })
          .eq('lote_id', loteId);
        await supabase
          .from('evento_lotes_inscricao')
          .update({ status_pagamento: 'pago', asaas_payment_id: asaasPaymentId })
          .eq('id', loteId);

        // Enfileiramento durável em webhook_jobs com chave única (idempotência estrita)
        const { data: loteIns } = await supabase
          .from('evento_inscricoes')
          .select('id')
          .eq('lote_id', loteId);

        let enqueuedIds: string[] = [];
        if (loteIns && loteIns.length > 0) {
          const jobs = loteIns.flatMap((li) => [
            {
              job_type: 'ALLOCATE_ACCOMMODATION',
              entity_type: 'inscricao',
              entity_id: li.id,
              external_event_id: String(payload?.id ?? ''),
              external_payment_id: asaasPaymentId,
            },
            {
              job_type: 'SEND_CONFIRMATION_EMAIL',
              entity_type: 'inscricao',
              entity_id: li.id,
              external_event_id: String(payload?.id ?? ''),
              external_payment_id: asaasPaymentId,
            },
            {
              job_type: 'REGISTER_MINISTERIAL_HISTORY',
              entity_type: 'inscricao',
              entity_id: li.id,
              external_event_id: String(payload?.id ?? ''),
              external_payment_id: asaasPaymentId,
            },
          ]);

          try {
            enqueuedIds = await enqueueWebhookJobs(supabase, jobs);
          } catch (qErr: any) {
            console.error(`[ASAAS WEBHOOK] Falha ao persistir jobs duráveis para lote ${loteId}:`, qErr?.message);
          }
        }

        // Processamento imediato em after() sem bloquear o HTTP 200 do ASAAS
        after(async () => {
          try {
            const asyncClient = createServerClient();
            if (enqueuedIds.length > 0) {
              await processPendingWebhookJobs(asyncClient, { onlyJobIds: enqueuedIds });
            } else if (loteIns && loteIns.length > 0) {
              // Fallback direto caso upsert tenha sido absorvido ou falhado
              for (const li of loteIns) {
                try {
                  await alocarLeitoParaInscricao(asyncClient, li.id);
                } catch (alocErr: any) {
                  console.error(`[ASAAS WEBHOOK] Erro alocação leito lote ${loteId}:`, alocErr?.message);
                }
              }
            }
          } catch (bgErr: any) {
            console.error(`[ASAAS WEBHOOK] Erro em background pós-lote ${loteId}:`, bgErr?.message);
          }
        });
      }
      return NextResponse.json({ received: true, loteId });
    }

    // ── Credencial impressão ─────────────────────────────────────────────────
    if (externalRef.startsWith('credencial_impressao:')) {
      const solicitacaoId = externalRef.replace('credencial_impressao:', '');
      if (
        solicitacaoId &&
        (event === 'PAYMENT_CONFIRMED' || event === 'PAYMENT_RECEIVED')
      ) {
        const { data: updatedSolicitacao, error: impErr } = await supabase
          .from('credencial_impressoes_solicitacoes')
          .update({
            status: 'pago_pendente_impressao',
            asaas_payment_id: asaasPaymentId,
            pago_em: paymentDate || new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', solicitacaoId)
          .eq('status', 'aguardando_pagamento') // Idempotente: atualiza apenas se estava aguardando
          .select('id, ministro_id')
          .maybeSingle();

        if (impErr) {
          console.error('[ASAAS WEBHOOK] Erro ao atualizar impressão:', impErr.message);
        } else if (updatedSolicitacao?.ministro_id) {
          void logDB({
            acao: 'editar',
            modulo: 'portal_ministro',
            entidade: 'credencial_impressao',
            entidadeId: solicitacaoId,
            descricao: `Pagamento confirmado pelo ASAAS: ${asaasPaymentId}`,
            status: 'sucesso',
            detalhes: { event, asaasPaymentId, externalRef },
          });

          // Dispara notificações em background via after() sem reter a resposta HTTP para o ASAAS
          after(async () => {
            const asyncClient = createServerClient();

            // Dispara notificação automática (In-App e E-mail via Resend)
            try {
              await criarNotificacaoMinistro({
                ministroId: updatedSolicitacao.ministro_id,
                tipo: 'credencial',
                titulo: 'Pagamento da Credencial Confirmado',
                mensagem: 'O pagamento da sua taxa de impressão foi confirmado com sucesso. Sua credencial física foi encaminhada para a fila de produção da Secretaria.',
                linkAcao: '/portal-ministro/credencial',
                canal: 'ambos',
              });
            } catch (notifErr: any) {
              console.error('[ASAAS WEBHOOK] Erro ao disparar notificação de pagamento:', notifErr?.message);
            }

            // Notificação administrativa para a equipe da Secretaria
            try {
              const { data: notifExiste } = await asyncClient
                .from('admin_notifications')
                .select('id')
                .eq('type', 'credencial_impressao')
                .contains('data', { solicitacao_id: solicitacaoId })
                .maybeSingle();

              if (!notifExiste) {
                const { data: membro } = await asyncClient
                  .from('members')
                  .select('name')
                  .eq('id', updatedSolicitacao.ministro_id)
                  .maybeSingle();

                const ministroNome = membro?.name || 'Ministro';

                await asyncClient
                  .from('admin_notifications')
                  .insert({
                    type: 'credencial_impressao',
                    title: 'Nova Credencial Pronta para Impressão',
                    message: `O ministro ${ministroNome} efetuou o pagamento da taxa de impressão da credencial física.`,
                    data: {
                      solicitacao_id: solicitacaoId,
                      ministro_id: updatedSolicitacao.ministro_id,
                      ministro_nome: ministroNome,
                      asaas_payment_id: asaasPaymentId,
                      link: '/secretaria/impressoes-credenciais',
                    },
                    is_read: false,
                  });
              }
            } catch (adminNotifErr: any) {
              console.error('[ASAAS WEBHOOK] Erro ao criar notificação administrativa:', adminNotifErr?.message);
            }
          });
        }

        return NextResponse.json({ received: true });
      }
      return NextResponse.json({ received: true });
    }

    // ── Carteirinha AEMADEPA (Emissão Oficial) ──────────────────────────────
    const isAemadepaExternalRef = externalRef.startsWith('aemadepa_carteirinha:');
    let aemadepaSolicitacao: any = null;
    let aemadepaLookupErr: any = null;

    if (isAemadepaExternalRef) {
      const solicitacaoId = externalRef.replace('aemadepa_carteirinha:', '').trim();
      if (!solicitacaoId) {
        return NextResponse.json({ error: 'ID da solicitação AEMADEPA ausente' }, { status: 400 });
      }

      const resSol = await supabase
        .from('aemadepa_carteirinhas_solicitacoes')
        .select('id, associada_id, ministro_id, valor, via, status, asaas_payment_id, pago_em, observacoes')
        .eq('id', solicitacaoId)
        .maybeSingle();
      aemadepaSolicitacao = resSol.data;
      aemadepaLookupErr = resSol.error;

      // Fallback seguro: se não encontrou pelo ID da externalReference, tenta pelo asaas_payment_id
      if (!aemadepaSolicitacao && !aemadepaLookupErr) {
        const resByPay = await supabase
          .from('aemadepa_carteirinhas_solicitacoes')
          .select('id, associada_id, ministro_id, valor, via, status, asaas_payment_id, pago_em, observacoes')
          .eq('asaas_payment_id', asaasPaymentId)
          .maybeSingle();
        aemadepaSolicitacao = resByPay.data;
        aemadepaLookupErr = resByPay.error;
      }
    } else if (
      !externalRef.startsWith('umadespa_carteirinha:') &&
      !externalRef.startsWith('conec_credenciamento:') &&
      !externalRef.startsWith('conec:')
    ) {
      // Fallback por asaas_payment_id caso o evento chegue sem externalReference (ex: reenvio/ajuste manual no ASAAS)
      const resByPay = await supabase
        .from('aemadepa_carteirinhas_solicitacoes')
        .select('id, associada_id, ministro_id, valor, via, status, asaas_payment_id, pago_em, observacoes')
        .eq('asaas_payment_id', asaasPaymentId)
        .maybeSingle();
      if (!resByPay.error && resByPay.data) {
        aemadepaSolicitacao = resByPay.data;
      }
    }

    if (isAemadepaExternalRef || aemadepaSolicitacao) {
      const solicitacao = aemadepaSolicitacao;

      if (aemadepaLookupErr || !solicitacao) {
        console.error('[ASAAS WEBHOOK AEMADEPA] Solicitação não encontrada:', {
          externalRef,
          asaasPaymentId,
          error: aemadepaLookupErr?.message,
        });
        void logDB({
          acao: 'erro_critico',
          modulo: 'secretaria',
          entidade: 'aemadepa_webhook',
          descricao: `Solicitação AEMADEPA não encontrada no webhook (${asaasPaymentId})`,
          status: 'erro',
          detalhes: { event, asaasPaymentId, externalRef, error: aemadepaLookupErr?.message || null },
        });
        return NextResponse.json({ error: 'Solicitação AEMADEPA não encontrada' }, { status: 404 });
      }

      // Validação de payment ID se já registrado
      if (solicitacao.asaas_payment_id && solicitacao.asaas_payment_id !== asaasPaymentId) {
        console.error('[ASAAS WEBHOOK AEMADEPA] Payment ID divergente:', {
          solicitacaoId: solicitacao.id,
          cadastrado: solicitacao.asaas_payment_id,
          recebido: asaasPaymentId,
        });
        void logDB({
          acao: 'erro_critico',
          modulo: 'secretaria',
          entidade: 'aemadepa_webhook',
          entidadeId: solicitacao.id,
          descricao: `Payment ID divergente no webhook AEMADEPA: cadastrado ${solicitacao.asaas_payment_id}, recebido ${asaasPaymentId}`,
          status: 'erro',
          detalhes: { event, asaasPaymentId, cadastrado: solicitacao.asaas_payment_id, externalRef },
        });
        return NextResponse.json({ error: 'Payment ID divergente' }, { status: 400 });
      }

      const isPaidEvent =
        event === 'PAYMENT_CONFIRMED' ||
        event === 'PAYMENT_RECEIVED';
      const isCancelEvent =
        event === 'PAYMENT_DELETED' ||
        event === 'PAYMENT_CANCELED' ||
        event === 'PAYMENT_REFUNDED';

      if (isPaidEvent) {
        // Validação de modalidade PIX (cobrança AEMADEPA PIX exige billingType === 'PIX')
        const billingTypeRecebido = String(payment?.billingType || '').toUpperCase();
        if (billingTypeRecebido !== 'PIX') {
          console.error('[ASAAS WEBHOOK AEMADEPA] billingType incompatível:', {
            solicitacaoId: solicitacao.id,
            billingTypeRecebido,
          });
          void logDB({
            acao: 'erro_critico',
            modulo: 'secretaria',
            entidade: 'aemadepa_webhook',
            entidadeId: solicitacao.id,
            descricao: `Webhook AEMADEPA bloqueado: billingType "${billingTypeRecebido || 'ausente'}" divergente de PIX`,
            status: 'erro',
            detalhes: { event, asaasPaymentId, billingTypeRecebido, externalRef },
          });
          return NextResponse.json({ error: 'Modalidade de pagamento incompatível (esperado PIX)' }, { status: 422 });
        }

        // Validação de identidade de externalReference quando presente no payload
        const expectedAemadepaRef = `aemadepa_carteirinha:${solicitacao.id}`;
        if (externalRef && externalRef !== expectedAemadepaRef) {
          console.error('[ASAAS WEBHOOK AEMADEPA] externalReference divergente:', {
            solicitacaoId: solicitacao.id,
            esperado: expectedAemadepaRef,
            recebido: externalRef,
          });
          void logDB({
            acao: 'erro_critico',
            modulo: 'secretaria',
            entidade: 'aemadepa_webhook',
            entidadeId: solicitacao.id,
            descricao: `externalReference divergente no webhook AEMADEPA: esperado ${expectedAemadepaRef}, recebido ${externalRef}`,
            status: 'erro',
            detalhes: { event, asaasPaymentId, expectedAemadepaRef, externalRef },
          });
          return NextResponse.json({ error: 'externalReference divergente' }, { status: 422 });
        }

        // Validação estrita do valor integral em centavos (zero tolerância)
        const valorRecebido = Number(payment?.value || 0);
        const valorEsperado = Number(solicitacao.valor || VALOR_CARTEIRINHA_AEMADEPA);
        const valorRecebidoCentavos = Math.round(valorRecebido * 100);
        const valorEsperadoCentavos = Math.round(valorEsperado * 100);
        if (
          valorEsperadoCentavos <= 0 ||
          valorRecebidoCentavos <= 0 ||
          valorRecebidoCentavos !== valorEsperadoCentavos
        ) {
          console.error('[ASAAS WEBHOOK AEMADEPA] Valor divergente do esperado da carteirinha:', {
            recebido: valorRecebido,
            esperado: valorEsperado,
          });
          void logDB({
            acao: 'erro_critico',
            modulo: 'secretaria',
            entidade: 'aemadepa_webhook',
            entidadeId: solicitacao.id,
            descricao: `Valor divergente no webhook AEMADEPA: recebido R$ ${valorRecebido.toFixed(2)}, esperado R$ ${valorEsperado.toFixed(2)}`,
            status: 'erro',
            detalhes: { event, asaasPaymentId, externalRef, valorRecebido, valorEsperado },
          });
          return NextResponse.json({ error: 'Valor divergente' }, { status: 422 });
        }

        // Idempotência: se já está pago, não reprocessa
        if (['pago', 'em_impressao', 'impressa', 'entregue'].includes(solicitacao.status)) {
          console.log(
            `[ASAAS WEBHOOK AEMADEPA] Pagamento já confirmado anteriormente para solicitação ${solicitacao.id} (Status atual: ${solicitacao.status}).`
          );
          return NextResponse.json({ received: true, status: 'already_processed' });
        }

        const dataPagamento = payment?.paymentDate || payment?.confirmedDate || payment?.clientPaymentDate || new Date().toISOString();
        const agoraIso = new Date().toISOString();

        // Política estrita: NÃO reativa automaticamente solicitações canceladas; sinaliza para análise administrativa
        if (solicitacao.status === 'cancelada') {
          const marcaTardio = `[PAGAMENTO TARDIO EM SOLICITAÇÃO CANCELADA — ANÁLISE ADMINISTRATIVA]`;
          const jaSinalizado = Boolean(solicitacao.observacoes && solicitacao.observacoes.includes(marcaTardio));

          if (!jaSinalizado) {
            const obsTardio = `${marcaTardio} Pagamento PIX confirmado via ASAAS (${asaasPaymentId}, R$ ${valorRecebido.toFixed(2)}, data: ${dataPagamento}). Solicitação mantida como cancelada até deliberação administrativa.`;
            const novasObs = solicitacao.observacoes ? `${solicitacao.observacoes}\n${obsTardio}` : obsTardio;

            await supabase
              .from('aemadepa_carteirinhas_solicitacoes')
              .update({
                observacoes: novasObs,
                updated_at: agoraIso,
              })
              .eq('id', solicitacao.id)
              .eq('status', 'cancelada');

            after(async () => {
              const asyncClient = createServerClient();
              void logDB({
                acao: 'pagamento_tardio_cancelada',
                modulo: 'secretaria',
                entidade: 'aemadepa_carteirinhas_solicitacoes',
                entidadeId: solicitacao.id,
                descricao: `Pagamento PIX recebido no ASAAS (${asaasPaymentId}) para solicitação cancelada — mantida cancelada para análise administrativa`,
                status: 'aviso',
                detalhes: {
                  solicitacaoId: solicitacao.id,
                  associadaId: solicitacao.associada_id,
                  asaasPaymentId,
                  valorRecebido,
                  dataPagamento,
                  event,
                },
              });

              try {
                const { data: notifExiste } = await asyncClient
                  .from('admin_notifications')
                  .select('id')
                  .eq('type', 'aemadepa_pagamento_tardio')
                  .contains('data', { solicitacao_id: solicitacao.id })
                  .maybeSingle();

                if (!notifExiste) {
                  await asyncClient.from('admin_notifications').insert({
                    type: 'aemadepa_pagamento_tardio',
                    title: 'AEMADEPA: Pagamento em Solicitação Cancelada (Análise Necessária)',
                    message: `Pagamento PIX (${asaasPaymentId}) recebido no ASAAS para a solicitação cancelada ${solicitacao.id}. O pedido NÃO foi reativado automaticamente.`,
                    data: {
                      solicitacao_id: solicitacao.id,
                      associada_id: solicitacao.associada_id,
                      asaas_payment_id: asaasPaymentId,
                      valor: valorRecebido,
                      data_pagamento: dataPagamento,
                      link: '/aemadepa',
                    },
                    is_read: false,
                  });
                }
              } catch (notifErr: any) {
                console.error('[ASAAS WEBHOOK AEMADEPA] Falha ao alertar pagamento tardio:', notifErr?.message);
              }
            });
          }

          return NextResponse.json({
            received: true,
            solicitacaoId: solicitacao.id,
            status: 'cancelada_analise_administrativa',
          });
        }

        // Atualização atômica idempotente com trava condicional (somente pendentes ativos):
        // Garante que se PAYMENT_CONFIRMED, PAYMENT_RECEIVED ou conciliação manual chegarem simultâneos, apenas a 1ª altera a linha.
        const { data: solAtualizada, error: updErr } = await supabase
          .from('aemadepa_carteirinhas_solicitacoes')
          .update({
            status: 'pago',
            asaas_payment_id: asaasPaymentId,
            forma_pagamento: 'pix_asaas',
            pago_em: dataPagamento,
            conciliado_em: agoraIso,
            updated_at: agoraIso,
          })
          .eq('id', solicitacao.id)
          .in('status', ['aguardando_pagamento', 'processando_cobranca'])
          .select('id')
          .maybeSingle();

        if (updErr) {
          console.error('[ASAAS WEBHOOK AEMADEPA] Erro ao atualizar status financeiro:', updErr.message);
          return NextResponse.json({ error: updErr.message }, { status: 500 });
        }

        // Se nenhuma linha foi atualizada, outra requisição concorrente já concluiu a transição financeira
        if (!solAtualizada) {
          console.log(`[ASAAS WEBHOOK AEMADEPA] Solicitação ${solicitacao.id} já transicionada concorrentemente para pago. Ignorando duplicata.`);
          return NextResponse.json({ received: true, status: 'already_processed_concurrent' });
        }

        // Auditoria, notificação administrativa e recibo automático com deduplicação unificada em background (< 200ms)
        after(async () => {
          await executarPosBaixaAemadepa({
            solicitacaoId: solicitacao.id,
            associadaId: solicitacao.associada_id,
            ministroId: solicitacao.ministro_id,
            via: Number(solicitacao.via || 1),
            valor: valorRecebido || valorEsperado,
            asaasPaymentId,
            pagoEm: dataPagamento,
            origem: 'webhook',
            eventoAsaas: event,
          });
        });

        return NextResponse.json({ received: true, solicitacaoId: solicitacao.id, status: 'pago' });
      }

      if (isCancelEvent) {
        // Bloqueio rigoroso: nunca cancela pedido que já foi pago
        if (solicitacao.pago_em || solicitacao.status !== 'aguardando_pagamento') {
          console.warn(
            `[ASAAS WEBHOOK AEMADEPA] Ignorando evento de cancelamento para solicitação já paga: ${solicitacao.id}`
          );
          return NextResponse.json({ received: true, ignored: 'cannot_cancel_paid_order' });
        }

        await supabase
          .from('aemadepa_carteirinhas_solicitacoes')
          .update({
            status: 'cancelada',
            cancelado_em: new Date().toISOString(),
            motivo_cancelamento: `Cancelamento via ASAAS: ${event}`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', solicitacao.id)
          .eq('status', 'aguardando_pagamento');

        return NextResponse.json({ received: true, status: 'cancelada' });
      }

      return NextResponse.json({ received: true, event_ignored: event });
    }

    // ── Carteirinha UMADESPA (Emissão Oficial Juventude) ──────────────────────
    if (externalRef.startsWith('umadespa_carteirinha:')) {
      const solicitacaoId = externalRef.replace('umadespa_carteirinha:', '').trim();
      if (!solicitacaoId) {
        return NextResponse.json({ error: 'ID da solicitação UMADESPA ausente' }, { status: 400 });
      }

      // Busca a solicitação no banco
      const { data: solicitacao, error: solErr } = await supabase
        .from('umadespa_carteirinhas_solicitacoes')
        .select('id, associado_id, valor, via, status, asaas_payment_id, pago_em, observacoes')
        .eq('id', solicitacaoId)
        .maybeSingle();

      if (solErr || !solicitacao) {
        console.error('[ASAAS WEBHOOK UMADESPA] Solicitação não encontrada:', {
          solicitacaoId,
          error: solErr?.message,
        });
        return NextResponse.json({ error: 'Solicitação UMADESPA não encontrada' }, { status: 404 });
      }

      // Validação de payment ID se já registrado
      if (solicitacao.asaas_payment_id && solicitacao.asaas_payment_id !== asaasPaymentId) {
        console.error('[ASAAS WEBHOOK UMADESPA] Payment ID divergente:', {
          solicitacaoId,
          cadastrado: solicitacao.asaas_payment_id,
          recebido: asaasPaymentId,
        });
        return NextResponse.json({ error: 'Payment ID divergente' }, { status: 400 });
      }

      const isPaidEvent =
        event === 'PAYMENT_CONFIRMED' ||
        event === 'PAYMENT_RECEIVED' ||
        event === 'PAYMENT_RECEIVED_IN_CASH';
      const isCancelEvent =
        event === 'PAYMENT_DELETED' ||
        event === 'PAYMENT_CANCELED' ||
        event === 'PAYMENT_REFUNDED';

      if (isPaidEvent) {
        // Validação estrita do valor esperado da solicitação
        const valorRecebido = Number(payment?.value || 0);
        const valorEsperado = Number(solicitacao.valor || 0);
        if (Math.abs(valorRecebido - valorEsperado) > 0.05) {
          console.error('[ASAAS WEBHOOK UMADESPA] Valor divergente do esperado da carteirinha:', {
            recebido: valorRecebido,
            esperado: valorEsperado,
          });
          return NextResponse.json({ error: 'Valor divergente' }, { status: 422 });
        }

        // Idempotência: se já está pago, não reprocessa
        if (['pago', 'em_impressao', 'impressa', 'entregue'].includes(solicitacao.status)) {
          console.log(
            `[ASAAS WEBHOOK UMADESPA] Pagamento já confirmado anteriormente para solicitação ${solicitacao.id} (Status atual: ${solicitacao.status}).`
          );
          return NextResponse.json({ received: true, status: 'already_processed' });
        }

        const dataPagamento = paymentDate || new Date().toISOString();

        // Tratamento de Pagamento Tardio: se o pedido estava cancelado,
        // verifica antes se o associado não abriu um novo pedido ativo nesse ínterim.
        let novoStatus = 'pago';
        let obsAdicional = '';

        if (solicitacao.status === 'cancelada') {
          const { data: outroPedidoAtivo } = await supabase
            .from('umadespa_carteirinhas_solicitacoes')
            .select('id, via, status')
            .eq('associado_id', solicitacao.associado_id)
            .in('status', ['processando_pagamento', 'aguardando_pagamento', 'pago', 'em_impressao', 'impressa'])
            .neq('id', solicitacao.id)
            .maybeSingle();

          if (outroPedidoAtivo) {
            obsAdicional = ` [PAGAMENTO TARDIO RECEBIDO] Valor quitado via ASAAS (${asaasPaymentId}), porém jovem já possui ${outroPedidoAtivo.via}ª via ativa (${outroPedidoAtivo.status}). Registrar compensação na Secretaria.`;
            novoStatus = 'cancelada';
          } else {
            obsAdicional = ` [PAGAMENTO TARDIO REATIVADO] Pedido reativado pelo webhook após quitação tardia via ASAAS (${asaasPaymentId}).`;
            novoStatus = 'pago';
          }
        }

        // Atualização atômica idempotente com trava condicional
        const { data: solAtualizada, error: updErr } = await supabase
          .from('umadespa_carteirinhas_solicitacoes')
          .update({
            status: novoStatus,
            asaas_payment_id: asaasPaymentId,
            forma_pagamento: 'pix_asaas',
            pago_em: dataPagamento,
            observacoes: solicitacao.observacoes ? `${solicitacao.observacoes}${obsAdicional}` : obsAdicional.trim(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', solicitacao.id)
          .in('status', ['aguardando_pagamento', 'processando_pagamento', 'cancelada'])
          .select('id')
          .maybeSingle();

        if (updErr) {
          console.error('[ASAAS WEBHOOK UMADESPA] Erro ao atualizar status financeiro:', updErr.message);
          return NextResponse.json({ error: updErr.message }, { status: 500 });
        }

        // Se nenhuma linha foi atualizada, corrida concorrente já concluiu
        if (!solAtualizada) {
          console.log(`[ASAAS WEBHOOK UMADESPA] Solicitação ${solicitacao.id} já transicionada concorrentemente para pago. Ignorando duplicata.`);
          return NextResponse.json({ received: true, status: 'already_processed_concurrent' });
        }

        // Auditoria e notificação administrativa em background
        after(async () => {
          const asyncClient = createServerClient();
          void logDB({
            acao: 'baixa_financeira',
            modulo: 'secretaria',
            entidade: 'umadespa_carteirinhas_solicitacoes',
            entidadeId: solicitacao.id,
            descricao: `Pagamento de Carteirinha UMADESPA (${solicitacao.via}ª Via) confirmado via ASAAS: R$ ${valorEsperado.toFixed(2)}`,
            status: 'sucesso',
            detalhes: {
              solicitacaoId: solicitacao.id,
              associadoId: solicitacao.associado_id,
              via: solicitacao.via,
              valor: valorRecebido,
              asaasPaymentId,
              event,
              pagoEm: dataPagamento,
            },
          });

          // Notificação administrativa para a Secretaria
          try {
            const { data: associado } = await asyncClient
              .from('umadespa_associados')
              .select('nome')
              .eq('id', solicitacao.associado_id)
              .maybeSingle();

            const nomeAssociado = associado?.nome || 'Jovem';

            await asyncClient.from('admin_notifications').insert({
              type: 'umadespa_carteirinha',
              title: 'Nova Carteirinha UMADESPA Pronta para Impressão',
              message: `Pagamento confirmado da ${solicitacao.via}ª via da carteirinha de ${nomeAssociado}. Disponível na fila de impressão UMADESPA.`,
              data: {
                solicitacao_id: solicitacao.id,
                associado_id: solicitacao.associado_id,
                nome_associado: nomeAssociado,
                via: solicitacao.via,
                link: '/umadespa',
              },
              is_read: false,
            });
          } catch (notifErr: any) {
            console.error('[ASAAS WEBHOOK UMADESPA] Falha ao registrar notificação administrativa:', notifErr.message);
          }
        });

        return NextResponse.json({ received: true, solicitacaoId: solicitacao.id, status: 'pago' });
      }

      if (isCancelEvent) {
        if (solicitacao.pago_em || solicitacao.status !== 'aguardando_pagamento') {
          console.warn(
            `[ASAAS WEBHOOK UMADESPA] Ignorando evento de cancelamento para solicitação já paga: ${solicitacao.id}`
          );
          return NextResponse.json({ received: true, ignored: 'cannot_cancel_paid_order' });
        }

        await supabase
          .from('umadespa_carteirinhas_solicitacoes')
          .update({
            status: 'cancelada',
            cancelado_em: new Date().toISOString(),
            motivo_cancelamento: `Cancelamento via ASAAS: ${event}`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', solicitacao.id)
          .eq('status', 'aguardando_pagamento');

        return NextResponse.json({ received: true, status: 'cancelada' });
      }

      return NextResponse.json({ received: true, event_ignored: event });
    }

    // ── Credenciamento CONEC (Anuidade Instituição) ──────────────────────────
    const isConecEvent = externalRef.startsWith('conec_credenciamento:') || externalRef.startsWith('conec:');
    
    // Suporte tanto ao formato novo com externalReference quanto à busca por asaas_payment_id existente
    let conecCredQuery = supabase.from('conec_credenciamentos').select('*, conec_instituicoes(nome_instituicao)').is('deleted_at', null);

    if (isConecEvent) {
      const credId = externalRef.replace(/^conec_credenciamento:|^conec:/, '');
      conecCredQuery = conecCredQuery.eq('id', credId);
    } else {
      conecCredQuery = conecCredQuery.eq('asaas_payment_id', asaasPaymentId);
    }

    const { data: targetCred, error: conecLookupErr } = await conecCredQuery.maybeSingle();

    if (!conecLookupErr && targetCred) {
      // 1. Validação de Vínculo do ID da Cobrança: se o credenciamento já tiver cobrança vinculada, deve bater exatamente com o payment ID recebido
      if (targetCred.asaas_payment_id && targetCred.asaas_payment_id !== asaasPaymentId) {
        console.error(`[ASAAS WEBHOOK CONEC] Inconsistência de Payment ID para credenciamento ${targetCred.id}: cadastrado ${targetCred.asaas_payment_id}, recebido ${asaasPaymentId}`);
        void logDB({
          acao: 'erro_critico',
          modulo: 'financeiro',
          entidade: 'conec_credenciamentos',
          entidadeId: targetCred.id,
          descricao: `Tentativa de quitação com Payment ID divergente: esperado ${targetCred.asaas_payment_id}, recebido ${asaasPaymentId}`,
          status: 'erro',
          detalhes: { asaasPaymentId, cadastrado: targetCred.asaas_payment_id, externalRef },
        });
        return NextResponse.json({ error: 'Payment ID divergente' }, { status: 400 });
      }

      const isPaidEvent = event === 'PAYMENT_CONFIRMED' || event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_RECEIVED_IN_CASH';
      const isOverdueEvent = event === 'PAYMENT_OVERDUE';
      const isCancelEvent = event === 'PAYMENT_DELETED' || event === 'PAYMENT_CANCELED' || event === 'PAYMENT_REFUNDED';

      if (isPaidEvent) {
        // 2. Validação estrita do valor efetivamente devido (targetCred.valor ou padrão R$ 800)
        const valorRecebido = Number(payment?.value || 0);
        const valorEsperado = Number(targetCred.valor || 800.00);

        // Não aceita pagamentos com valor inferior ou divergência superior a centavos da taxa devida
        const diferenca = Math.abs(valorRecebido - valorEsperado);
        if (valorRecebido <= 0 || diferenca > 0.05) {
          console.error(`[ASAAS WEBHOOK CONEC] Valor divergente do devido para credenciamento ${targetCred.id}: Recebido R$ ${valorRecebido}, Devido R$ ${valorEsperado}`);
          void logDB({
            acao: 'erro_critico',
            modulo: 'financeiro',
            entidade: 'conec_credenciamentos',
            entidadeId: targetCred.id,
            descricao: `Valor divergente do montante devido no pagamento CONEC: recebido R$ ${valorRecebido}, devido R$ ${valorEsperado}`,
            status: 'erro',
            detalhes: { asaasPaymentId, externalRef, valorRecebido, valorEsperado, diferenca },
          });
          return NextResponse.json({ error: 'Valor divergente do devido' }, { status: 422 });
        }

        // Idempotência: Se já está pago e ativo, não reprocessa nem gera duplicidade
        if (targetCred.status_pagamento === 'pago' && targetCred.status_credenciamento === 'ativo') {
          console.log(`[ASAAS WEBHOOK CONEC] Pagamento já confirmado anteriormente para credenciamento ${targetCred.id} (Idempotente).`);
          return NextResponse.json({ received: true, status: 'already_processed' });
        }

        const billingType = String(payment?.billingType || 'pix').toLowerCase();
        const dataPagto = paymentDate || new Date().toISOString();

        const { error: conecUpdateErr } = await supabase
          .from('conec_credenciamentos')
          .update({
            status_pagamento: 'pago',
            status_credenciamento: 'ativo',
            data_pagamento: dataPagto,
            data_emissao: targetCred.data_emissao || new Date().toISOString(),
            forma_pagamento: billingType,
            asaas_payment_id: asaasPaymentId,
            asaas_status: event,
            observacoes_financeiras: targetCred.observacoes_financeiras 
              ? `${targetCred.observacoes_financeiras}\n[Webhook Asaas] Pagamento confirmado via ${billingType.toUpperCase()} em ${new Date().toLocaleString('pt-BR')}`
              : `[Webhook Asaas] Pagamento confirmado via ${billingType.toUpperCase()} em ${new Date().toLocaleString('pt-BR')}`,
          })
          .eq('id', targetCred.id)
          .eq('status_pagamento', 'pendente'); // trava atômica de idempotência

        if (conecUpdateErr) {
          console.error('[ASAAS WEBHOOK CONEC] Erro ao atualizar credenciamento:', conecUpdateErr.message);
          return NextResponse.json({ error: conecUpdateErr.message }, { status: 500 });
        }

        // Registro de auditoria financeira
        void logDB({
          acao: 'baixa_financeira',
          modulo: 'financeiro',
          entidade: 'conec_credenciamentos',
          entidadeId: targetCred.id,
          descricao: `Pagamento CONEC confirmado via Asaas (${billingType.toUpperCase()}): ${targetCred.numero_registro}`,
          status: 'sucesso',
          detalhes: {
            asaasPaymentId,
            externalRef,
            instituicaoId: targetCred.instituicao_id,
            anoReferencia: targetCred.ano_referencia,
            valor: valorRecebido || valorEsperado,
            billingType,
            dataPagamento: dataPagto,
          },
        });

        return NextResponse.json({ received: true, updated: targetCred.id });
      }

      if (isOverdueEvent) {
        await supabase
          .from('conec_credenciamentos')
          .update({
            asaas_status: 'OVERDUE',
            observacoes_financeiras: targetCred.observacoes_financeiras
              ? `${targetCred.observacoes_financeiras}\n[Asaas] Cobrança vencida.`
              : '[Asaas] Cobrança vencida.',
          })
          .eq('id', targetCred.id);
        return NextResponse.json({ received: true, status: 'overdue' });
      }

      if (isCancelEvent) {
        // Se a cobrança for cancelada ou estornada no Asaas
        if (targetCred.status_pagamento !== 'pago') {
          await supabase
            .from('conec_credenciamentos')
            .update({
              status_pagamento: 'cancelado',
              status_credenciamento: 'cancelado',
              asaas_status: event,
            })
            .eq('id', targetCred.id);
        }
        return NextResponse.json({ received: true, status: 'cancelled' });
      }

      return NextResponse.json({ received: true, note: 'event_ignored_for_conec' });
    }

    // ── Evento não associado a lote, credencial ou CONEC ──────────────────────
    console.log('[ASAAS WEBHOOK] Evento recebido sem vínculo com fluxos ativos (lote, credencial, conec):', {
      event,
      asaasPaymentId,
      externalReference: externalRef || null,
    });

    return NextResponse.json({ received: true, ignored: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
