/**
 * POST /api/v1/secretaria/aemadepa/pedidos/[id]/verificar-pagamento
 *
 * Consulta diretamente o status da cobrança na API do ASAAS para uma solicitação
 * pendente da AEMADEPA e concilia automaticamente o pagamento quando confirmado.
 *
 * Garantias:
 * - Acesso restrito a operadores autorizados no módulo 'aemadepa' (requireModuleAccess).
 * - Idempotência estrita (trava atômica no UPDATE + preservação de pedidos já pagos/impressos/entregues).
 * - Nunca gera nova cobrança no ASAAS.
 * - Registra a data real de pagamento do ASAAS, libera impressão, registra auditoria
 *   e dispara notificação/recibo automático com deduplicação em background (after).
 */

import { NextRequest, NextResponse, after } from 'next/server';
import { requireModuleAccess } from '@/lib/auth/require-auth';
import {
  verificarEConciliarPagamentoAemadepa,
  executarPosBaixaAemadepa,
} from '@/lib/aemadepa/conciliacao-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireModuleAccess(request, 'aemadepa');
  if (!auth.ok) return auth.response;

  const { id: solicitacaoId } = await params;
  if (!solicitacaoId || typeof solicitacaoId !== 'string') {
    return NextResponse.json({ error: 'ID da solicitação inválido.' }, { status: 400 });
  }

  try {
    const operador = {
      userId: auth.ctx?.userId || null,
      userEmail: auth.ctx?.user?.email || null,
    };

    const resultado = await verificarEConciliarPagamentoAemadepa(solicitacaoId, operador);

    if (
      resultado.conciliado &&
      resultado.solicitacaoId &&
      resultado.associadaId &&
      resultado.ministroId &&
      resultado.asaasPaymentId &&
      resultado.pagoEm
    ) {
      const posBaixaPayload = {
        solicitacaoId: resultado.solicitacaoId,
        associadaId: resultado.associadaId,
        ministroId: resultado.ministroId,
        via: resultado.via || 1,
        valor: resultado.valor || 0,
        asaasPaymentId: resultado.asaasPaymentId,
        pagoEm: resultado.pagoEm,
        origem: 'verificacao_manual' as const,
        operadorId: operador.userId,
        operadorEmail: operador.userEmail,
        eventoAsaas: resultado.statusAsaas || undefined,
      };

      after(async () => {
        await executarPosBaixaAemadepa(posBaixaPayload);
      });
    }

    const statusHttp = resultado.httpStatus || (resultado.ok ? 200 : 400);
    return NextResponse.json(
      {
        ok: resultado.ok,
        conciliado: resultado.conciliado,
        jaPago: resultado.jaPago,
        pagoNoAsaas: resultado.pagoNoAsaas,
        statusLocal: resultado.statusLocal,
        statusAsaas: resultado.statusAsaas,
        asaasPaymentId: resultado.asaasPaymentId,
        pagoEm: resultado.pagoEm,
        valor: resultado.valor,
        mensagem: resultado.mensagem,
        ...(resultado.ok ? {} : { error: resultado.mensagem }),
      },
      { status: statusHttp }
    );
  } catch (err: any) {
    console.error('[AEMADEPA VERIFICAR PAGAMENTO] Erro inesperado:', err?.message);
    return NextResponse.json(
      { error: err?.message || 'Erro interno ao verificar pagamento no ASAAS.' },
      { status: 500 }
    );
  }
}
