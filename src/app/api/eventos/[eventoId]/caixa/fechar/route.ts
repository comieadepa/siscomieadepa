import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { identificarOperadorCaixa } from '@/lib/eventos/operador-caixa';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ eventoId: string }> }
) {
  const { eventoId } = await params;
  let body: any = {};
  try {
    body = await request.json();
  } catch {}

  const { saldo_dinheiro_informado, observacoes } = body;

  const supabase = createServerClient();

  // 1. Identificar operador/equipe (suporta equipe operacional e acesso administrativo SUPER/ADMIN)
  const operador = await identificarOperadorCaixa(request, eventoId);
  if (!operador) {
    return NextResponse.json({ error: 'Operador não identificado.' }, { status: 403 });
  }

  const equipeId = operador.equipeId;

  // 2. Obter a sessão de caixa ativa
  const { data: sessao, error: sessaoErr } = await supabase
    .from('evento_caixa_sessoes')
    .select('*')
    .eq('evento_id', eventoId)
    .eq('operador_id', equipeId)
    .eq('status', 'aberto')
    .maybeSingle();

  if (sessaoErr || !sessao) {
    return NextResponse.json({ error: 'Nenhuma sessão de caixa aberta encontrada.' }, { status: 404 });
  }

  // 3. Buscar transações realizadas nesta sessão de caixa para consolidar o esperado
  const { data: inscricoes } = await supabase
    .from('evento_inscricoes')
    .select('valor_pago, status_pagamento, forma_pagamento')
    .eq('caixa_sessao_id', sessao.id)
    .eq('evento_id', eventoId)
    .eq('origem', 'balcao');

  const { data: ordens } = await supabase
    .from('evento_ordens_pagamento')
    .select(`
      valor,
      tipo_ordem,
      metadata,
      evento_inscricoes!inner (
        caixa_sessao_id
      )
    `)
    .eq('evento_id', eventoId)
    .in('tipo_ordem', ['complemento', 'pagamento_misto'])
    .eq('status', 'pago')
    .eq('evento_inscricoes.caixa_sessao_id', sessao.id);

  const { data: sangrias } = await supabase
    .from('evento_caixa_sangrias')
    .select('valor')
    .eq('caixa_sessao_id', sessao.id)
    .eq('status', 'registrada');

  // Cálculos consolidados
  // Considerar eventual saldo inicial registrado na sessão (ou 0 se não configurado)
  const saldoInicial = Number((sessao as any).saldo_inicial || 0);

  let dinheiroRecebido = 0;
  let complementosEmDinheiro = 0;

  if (inscricoes) {
    inscricoes.forEach((ins: any) => {
      const forma = String(ins.forma_pagamento || '').toLowerCase();
      const status = String(ins.status_pagamento || '').toLowerCase();
      // Se for pagamento misto, a parcela em dinheiro é computada via ordens_pagamento
      if (status === 'pago' && forma === 'dinheiro') {
        dinheiroRecebido += Number(ins.valor_pago || 0);
      }
    });
  }

  if (ordens) {
    ordens.forEach((ord: any) => {
      const forma = String(ord.metadata?.forma_pagamento || 'pix').toLowerCase();
      if (forma === 'dinheiro') {
        complementosEmDinheiro += Number(ord.valor || 0);
      }
    });
  }

  const totalSangrias = (sangrias || []).reduce((s, o) => s + Number(o.valor || 0), 0);
  // Fórmula oficial: saldo inicial + recebimentos em dinheiro - sangrias e saídas
  const saldoDinheiroEsperado = Math.max(0, (saldoInicial + dinheiroRecebido + complementosEmDinheiro) - totalSangrias);

  // Ponto 1: Quando não houver conferência física, NÃO preencher automaticamente saldo informado nem divergência zero.
  // Registrar como NULL no banco, preservando o saldo líquido calculado pelo sistema.
  const temConferenciaManual = saldo_dinheiro_informado !== undefined && saldo_dinheiro_informado !== null && String(saldo_dinheiro_informado).trim() !== '';
  const informadoVal = temConferenciaManual ? Number(saldo_dinheiro_informado) : null;
  const divergencia = temConferenciaManual ? informadoVal! - saldoDinheiroEsperado : null;

  // 4. Fechar a sessão no banco
  const { data: sessaoFechada, error: updateErr } = await supabase
    .from('evento_caixa_sessoes')
    .update({
      status: 'fechado',
      data_fechamento: new Date().toISOString(),
      saldo_dinheiro_esperado: saldoDinheiroEsperado,
      saldo_dinheiro_informado: informadoVal,
      divergencia_dinheiro: divergencia,
      observacoes: observacoes ? String(observacoes).trim() : null,
      updated_at: new Date().toISOString()
    })
    .eq('id', sessao.id)
    .select('*')
    .single();

  if (updateErr) {
    return NextResponse.json({ error: 'Erro ao fechar sessão de caixa: ' + updateErr.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, sessao: sessaoFechada });
}
