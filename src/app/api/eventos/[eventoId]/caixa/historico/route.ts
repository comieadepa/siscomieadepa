import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { identificarOperadorCaixa } from '@/lib/eventos/operador-caixa';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventoId: string }> }
) {
  const { eventoId } = await params;
  const supabase = createServerClient();

  // 1. Identificar operador logado (equipe ou admin/super)
  const operador = await identificarOperadorCaixa(request, eventoId);
  if (!operador) {
    return NextResponse.json({ error: 'Operador não identificado ou sem permissão.' }, { status: 403 });
  }

  const searchParams = request.nextUrl.searchParams;
  const sessaoId = searchParams.get('sessaoId');
  const operadorFiltroId = searchParams.get('operadorId');
  const dataInicio = searchParams.get('dataInicio');
  const dataFim = searchParams.get('dataFim');
  const limit = Math.min(Number(searchParams.get('limit')) || 50, 100);

  // 2. Se for solicitado o detalhamento nominal de uma sessão específica
  if (sessaoId) {
    let querySessao = supabase
      .from('evento_caixa_sessoes')
      .select('*')
      .eq('evento_id', eventoId)
      .eq('id', sessaoId);

    // Se não for admin, operador só pode ver sua própria sessão
    if (!operador.isAdmin) {
      querySessao = querySessao.eq('operador_id', operador.equipeId);
    }

    const { data: sessao, error: sErr } = await querySessao.maybeSingle();
    if (sErr || !sessao) {
      return NextResponse.json(
        { error: 'Sessão de caixa não encontrada ou acesso não autorizado.' },
        { status: 404 }
      );
    }

    // Buscar inscrições desta sessão
    const { data: inscricoes } = await supabase
      .from('evento_inscricoes')
      .select(`
        id,
        nome_inscrito,
        cpf,
        tipo_inscricao,
        valor_original,
        desconto_valor,
        valor_final,
        valor_pago,
        status_pagamento,
        forma_pagamento,
        created_at,
        origem,
        caixa_sessao_id
      `)
      .eq('evento_id', eventoId)
      .eq('caixa_sessao_id', sessao.id)
      .order('created_at', { ascending: true });

    // Buscar complementos / ordens / parcelas mistas desta sessão
    const { data: ordens } = await supabase
      .from('evento_ordens_pagamento')
      .select(`
        id,
        valor,
        tipo_ordem,
        status,
        paid_at,
        created_at,
        metadata,
        evento_inscricoes!inner (
          id,
          nome_inscrito,
          caixa_sessao_id
        )
      `)
      .eq('evento_id', eventoId)
      .in('tipo_ordem', ['complemento', 'pagamento_misto'])
      .eq('status', 'pago')
      .eq('evento_inscricoes.caixa_sessao_id', sessao.id)
      .order('created_at', { ascending: true });

    // Buscar sangrias desta sessão
    const { data: sangrias } = await supabase
      .from('evento_caixa_sangrias')
      .select('*')
      .eq('caixa_sessao_id', sessao.id)
      .order('created_at', { ascending: true });

    // Consolidação financeira do demonstrativo da sessão
    const inscList = inscricoes || [];
    const ordList = ordens || [];
    const sangList = sangrias || [];

    let totalDinheiro = 0;
    let totalPix = 0;
    let totalCartao = 0;
    let totalCortesiasQtd = 0;
    let totalCortesiasValor = 0;
    let totalDescontosConcedidos = 0;

    inscList.forEach((ins: any) => {
      const forma = String(ins.forma_pagamento || '').toLowerCase();
      const status = String(ins.status_pagamento || '').toLowerCase();
      const valor = Number(ins.valor_pago || 0);
      const desc = Number(ins.desconto_valor || 0);

      totalDescontosConcedidos += desc;

      if (status === 'isento') {
        totalCortesiasQtd += 1;
        totalCortesiasValor += Number(ins.valor_original || valor || 0);
      } else if (forma === 'misto') {
        // Parcelas mistas são agregadas via ordList abaixo, prevenindo duplicidade
      } else {
        if (forma === 'dinheiro') {
          totalDinheiro += valor;
        } else if (forma === 'pix') {
          totalPix += valor;
        } else if (forma === 'cartao' || forma === 'credito' || forma === 'debito') {
          totalCartao += valor;
        }
      }
    });

    let complementosValor = 0;
    let mistoValor = 0;
    ordList.forEach((ord: any) => {
      const val = Number(ord.valor || 0);
      if (ord.tipo_ordem === 'complemento') {
        complementosValor += val;
      } else if (ord.tipo_ordem === 'pagamento_misto') {
        mistoValor += val;
      }
      const forma = String(ord.metadata?.forma_pagamento || 'pix').toLowerCase();
      if (forma === 'dinheiro') totalDinheiro += val;
      else if (forma === 'pix') totalPix += val;
      else totalCartao += val;
    });

    const saldoInicial = Number((sessao as any).saldo_inicial || 0);
    const totalSangrias = sangList.reduce((acc, s: any) => acc + Number(s.valor || 0), 0);
    const totalRecebido = totalDinheiro + totalPix + totalCartao;
    // Fórmula: saldo inicial + recebimentos em dinheiro - sangrias e saídas
    const saldoDinheiroEsperado = Math.max(0, (saldoInicial + totalDinheiro) - totalSangrias);

    return NextResponse.json({
      ok: true,
      sessao,
      totais: {
        saldoInicial,
        totalRecebido,
        totalDinheiro,
        totalPix,
        totalCartao,
        totalSangrias,
        saldoDinheiroEsperado,
        saldoDinheiroInformado: sessao.saldo_dinheiro_informado,
        divergenciaDinheiro: sessao.divergencia_dinheiro,
        conferido: sessao.saldo_dinheiro_informado !== null,
        totalInscricoes: inscList.length,
        totalCortesiasQtd,
        totalCortesiasValor,
        totalDescontosConcedidos,
        complementosValor,
      },
      inscricoes: inscList,
      ordens: ordList,
      sangrias: sangList,
    });
  }

  // 3. Listagem geral de histórico de caixas
  let query = supabase
    .from('evento_caixa_sessoes')
    .select('*')
    .eq('evento_id', eventoId)
    .order('data_abertura', { ascending: false })
    .limit(limit);

  // Regra de permissão: operadores comuns só veem seus próprios caixas
  if (!operador.isAdmin) {
    query = query.eq('operador_id', operador.equipeId);
  } else {
    // Admin pode filtrar por operador específico
    if (operadorFiltroId) {
      query = query.eq('operador_id', operadorFiltroId);
    }
  }

  if (dataInicio) {
    query = query.gte('data_abertura', dataInicio);
  }
  if (dataFim) {
    query = query.lte('data_abertura', dataFim);
  }

  const { data: sessoes, error: errSessoes } = await query;
  if (errSessoes) {
    return NextResponse.json({ error: 'Erro ao listar caixas: ' + errSessoes.message }, { status: 500 });
  }

  // 4. Agregar métricas para cada sessão (Qtd. Inscrições, Total Arrecadado, Total Sangrias, Saldo Líquido)
  const sessoesList = sessoes || [];
  const sessoesIds = sessoesList.map(s => s.id);

  let metricasPorSessao: Record<string, { qtdInscricoes: number; totalArrecadado: number; totalSangrias: number; saldoLiquidoDinheiro: number }> = {};
  sessoesList.forEach(s => {
    metricasPorSessao[s.id] = {
      qtdInscricoes: 0,
      totalArrecadado: 0,
      totalSangrias: 0,
      saldoLiquidoDinheiro: Number(s.saldo_dinheiro_esperado ?? ((Number((s as any).saldo_inicial || 0)) - 0)),
    };
  });

  if (sessoesIds.length > 0) {
    // Inscrições por sessão
    const { data: inscsSessoes } = await supabase
      .from('evento_inscricoes')
      .select('caixa_sessao_id, valor_pago, status_pagamento, forma_pagamento')
      .in('caixa_sessao_id', sessoesIds);

    (inscsSessoes || []).forEach((ins: any) => {
      const sId = ins.caixa_sessao_id;
      if (sId && metricasPorSessao[sId]) {
        metricasPorSessao[sId].qtdInscricoes += 1;
        const valor = Number(ins.valor_pago || 0);
        const forma = String(ins.forma_pagamento || '').toLowerCase();
        // Não soma valor de 'misto' aqui se houver ordens, pois será somado via ordens
        if (forma !== 'misto') {
          metricasPorSessao[sId].totalArrecadado += valor;
        }
      }
    });

    // Ordens por sessão (complementos e pagamentos mistos)
    const { data: ordsSessoes } = await supabase
      .from('evento_ordens_pagamento')
      .select('valor, status, tipo_ordem, metadata, evento_inscricoes!inner(caixa_sessao_id)')
      .in('status', ['pago'])
      .in('tipo_ordem', ['complemento', 'pagamento_misto'])
      .in('evento_inscricoes.caixa_sessao_id', sessoesIds);

    (ordsSessoes || []).forEach((ord: any) => {
      const sId = (ord.evento_inscricoes as any)?.caixa_sessao_id;
      if (sId && metricasPorSessao[sId]) {
        metricasPorSessao[sId].totalArrecadado += Number(ord.valor || 0);
      }
    });

    // Sangrias por sessão
    const { data: sangsSessoes } = await supabase
      .from('evento_caixa_sangrias')
      .select('caixa_sessao_id, valor, status')
      .in('caixa_sessao_id', sessoesIds)
      .eq('status', 'registrada');

    (sangsSessoes || []).forEach((sg: any) => {
      const sId = sg.caixa_sessao_id;
      if (sId && metricasPorSessao[sId]) {
        metricasPorSessao[sId].totalSangrias += Number(sg.valor || 0);
      }
    });
  }

  const sessoesEnriquecidas = sessoesList.map(s => {
    const met = metricasPorSessao[s.id] || {
      qtdInscricoes: 0,
      totalArrecadado: 0,
      totalSangrias: 0,
      saldoLiquidoDinheiro: Number(s.saldo_dinheiro_esperado ?? 0),
    };

    return {
      ...s,
      qtd_inscricoes: met.qtdInscricoes,
      total_arrecadado: met.totalArrecadado,
      total_sangrias: met.totalSangrias,
      saldo_liquido_dinheiro: Number(s.saldo_dinheiro_esperado ?? met.saldoLiquidoDinheiro),
    };
  });

  // 5. Buscar operadores para filtro caso o usuário seja admin
  let operadoresDisponiveis: any[] = [];
  if (operador.isAdmin) {
    const { data: ops } = await supabase
      .from('evento_equipe')
      .select('id, nome, email')
      .eq('evento_id', eventoId)
      .order('nome', { ascending: true });
    operadoresDisponiveis = ops || [];
  }

  return NextResponse.json({
    ok: true,
    isAdmin: operador.isAdmin,
    operadorAtual: {
      id: operador.equipeId,
      nome: operador.nome,
    },
    sessoes: sessoesEnriquecidas,
    operadoresDisponiveis,
  });
}
