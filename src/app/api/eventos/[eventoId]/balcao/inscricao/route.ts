import { NextRequest, NextResponse } from 'next/server';
import { requireEventoPermission } from '@/lib/evento-guard';
import { normalizePayloadUppercase } from '@/lib/text';
import { logDB } from '@/lib/audit';
import {
  calcularPrioridadeHospedagem,
  resolveCamaInferiorAutomatica,
  resolveGrupoHospedagemAGO,
} from '@/lib/hospedagem-helpers';
import { createOrFindAsaasCustomer, createEventoPayment } from '@/lib/asaas';
import { cleanCpf } from '@/lib/cpf';
import { generateQRCodeToken } from '@/lib/qrcode-token';
import { parseCampoMissionarioConfig } from '@/lib/ago-regras';
import { avaliarElegibilidadeAemadepa } from '@/lib/aemadepa/eventos-integracao';
import { alocarLeitoParaInscricao } from '@/lib/hospedagem-alocacao-automatica';
import {
  verificarInscricaoConfirmadaPorCpf,
  MSG_INSCRICAO_CONFIRMADA,
} from '@/lib/evento-duplicidade-service';

const VENCIMENTO_DIAS = 3;

function dueDateFromNow(dias = VENCIMENTO_DIAS): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

async function incrementarCupom(
  supabase: Awaited<ReturnType<typeof import('@/lib/supabase-server').createServerClient>>,
  eventoId: string,
  codigo: string
) {
  const { data: cup } = await supabase
    .from('evento_cupons')
    .select('id, usados, usos_atuais')
    .eq('evento_id', eventoId)
    .ilike('codigo', codigo.trim())
    .maybeSingle();
  if (cup) {
    await supabase
      .from('evento_cupons')
      .update({ 
        usados: (cup.usados || 0) + 1,
        usos_atuais: (cup.usos_atuais || 0) + 1,
        updated_at: new Date().toISOString()
      })
      .eq('id', cup.id);
  }
}

function normalizePhoneCompare(value: string | null | undefined): string {
  return String(value || '').replace(/\D/g, '');
}

async function sincronizarFichaMembroPorInscricao(
  supabase: Awaited<ReturnType<typeof import('@/lib/supabase-server').createServerClient>>,
  payload: {
    cpf?: string | null;
    email?: string | null;
    whatsapp?: string | null;
    campoId?: string | null;
  },
) {
  const cpf = String(payload.cpf || '').replace(/\D/g, '');
  if (cpf.length !== 11) return;

  const { data: membro, error: membroErr } = await supabase
    .from('members')
    .select('id,email,whatsapp,custom_fields')
    .eq('cpf', cpf)
    .maybeSingle();

  if (membroErr || !membro) return;

  const updates: Record<string, unknown> = {};
  const emailNovo = String(payload.email || '').trim() || null;
  const whatsappNovo = String(payload.whatsapp || '').trim() || null;

  const emailAtualNorm = String((membro as any).email || '').trim().toLowerCase();
  const emailNovoNorm = String(emailNovo || '').toLowerCase();
  if (emailNovo && emailNovoNorm !== emailAtualNorm) {
    updates.email = emailNovo;
  }

  const whatsappAtualNorm = normalizePhoneCompare((membro as any).whatsapp || null);
  const whatsappNovoNorm = normalizePhoneCompare(whatsappNovo);
  if (whatsappNovo && whatsappNovoNorm && whatsappNovoNorm !== whatsappAtualNorm) {
    updates.whatsapp = whatsappNovo;
  }

  const campoId = String(payload.campoId || '').trim();
  if (campoId) {
    const { data: campoRow } = await supabase
      .from('campos')
      .select('nome')
      .eq('id', campoId)
      .maybeSingle();
    const campoNome = String((campoRow as { nome?: string | null } | null)?.nome || '').trim();
    if (campoNome) {
      const cfAtual = ((membro as any).custom_fields && typeof (membro as any).custom_fields === 'object')
        ? ((membro as any).custom_fields as Record<string, unknown>)
        : {};
      const campoAtual = String(cfAtual.campo || '').trim();
      if (campoAtual !== campoNome) {
        updates.custom_fields = {
          ...cfAtual,
          campo: campoNome,
        };
      }
    }
  }

  if (Object.keys(updates).length === 0) return;

  await supabase
    .from('members')
    .update(updates)
    .eq('id', (membro as any).id);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ eventoId: string }> }
) {
  const { eventoId } = await params;

  const guard = await requireEventoPermission(request, eventoId, 'inscricoes');
  if (!guard.ok) return guard.response;

  const supabase = guard.ctx.supabaseAdmin;
  const operadorEmail = guard.ctx.user?.email ?? undefined;

  // Identificar operador da equipe e caixa ativo
  let equipeId: string | null = guard.ctx.equipe?.id || null;
  let operadorNome: string | null = null;

  if (equipeId) {
    const { data: eq } = await supabase
      .from('evento_equipe')
      .select('nome')
      .eq('id', equipeId)
      .maybeSingle();
    if (eq) {
      operadorNome = eq.nome;
    }
  } else if (guard.ctx.user?.email) {
    const { data: eq } = await supabase
      .from('evento_equipe')
      .select('id, nome')
      .eq('evento_id', eventoId)
      .eq('email', guard.ctx.user.email)
      .eq('ativo', true)
      .maybeSingle();
    if (eq) {
      equipeId = eq.id;
      operadorNome = eq.nome;
    }
  }

  let caixaSessaoId: string | null = null;
  if (equipeId) {
    let { data: sessao } = await supabase
      .from('evento_caixa_sessoes')
      .select('id, operador_nome, data_abertura')
      .eq('evento_id', eventoId)
      .eq('operador_id', equipeId)
      .eq('status', 'aberto')
      .maybeSingle();

    if (sessao) {
      const dataAbertura = new Date(sessao.data_abertura);
      const hoje = new Date();
      const mesmoDia = 
        dataAbertura.getDate() === hoje.getDate() &&
        dataAbertura.getMonth() === hoje.getMonth() &&
        dataAbertura.getFullYear() === hoje.getFullYear();

      if (!mesmoDia) {
        // Fechar caixa anterior
        await supabase
          .from('evento_caixa_sessoes')
          .update({
            status: 'fechado',
            data_fechamento: sessao.data_abertura,
            observacoes: 'Fechado automaticamente pelo sistema de renovação diária na venda.'
          })
          .eq('id', sessao.id);
        
        sessao = null;
      }
    }

    if (sessao) {
      caixaSessaoId = sessao.id;
      if (!operadorNome) {
        operadorNome = sessao.operador_nome;
      }
    } else {
      // Auto-abrir caixa se não existir
      const { data: novaSessao, error: insertError } = await supabase
        .from('evento_caixa_sessoes')
        .insert({
          evento_id: eventoId,
          operador_id: equipeId,
          operador_nome: operadorNome || guard.ctx.user?.email || 'Operador',
          status: 'aberto',
          data_abertura: new Date().toISOString()
        })
        .select('id')
        .single();
      
      if (!insertError && novaSessao) {
        caixaSessaoId = novaSessao.id;
      }
    }
  } else {
    const isGlobalOrDeptAdmin = guard.ctx.role === 'admin_evento' || guard.ctx.source === 'global' || guard.ctx.source === 'departamento';
    if (!isGlobalOrDeptAdmin) {
      return NextResponse.json({ error: 'Operador não identificado para o caixa operacional.' }, { status: 403 });
    }
  }

  const operadorId = equipeId || guard.ctx.user?.id || undefined;
  const dbOperadorNome = operadorNome || guard.ctx.user?.email || 'Operador';

  try {
    const body = await request.json() as Record<string, unknown>;
    const {
      nome_inscrito,
      cpf,
      email,
      whatsapp,
      sexo,
      data_nascimento,
      supervisao_id,
      campo_id,
      hospedagem,
      brinde,
      tipo_inscricao,
      equipe_apoio,
      cupom_codigo,
      valor_original,
      desconto_valor,
      desconto_autorizacao_id,
      valor_final,
      forma_pagamento,
      observacoes,
      qr_code,
      hosp_necessidade_especial,
      hosp_descricao_necessidade,
      hosp_observacoes,
      incluir_esposa,
      esposa,
      participantes,
      visitante,
      pagamento_misto_detalhe,
    } = body;

    const hospPossuiComorbidade = !!(body as any).hosp_possui_comorbidade;
    const hospDescricaoComorbidade = ((body as any).hosp_descricao_comorbidade as string)?.trim() || null;
    let hospCamaInferiorAuto = false;
    let grupoHospedagemAuto: string | null = null;

    if (!nome_inscrito || !String(nome_inscrito).trim() || (!supervisao_id && !visitante)) {
      return NextResponse.json({ error: 'Nome e Supervisão são obrigatórios.' }, { status: 400 });
    }

    // Busca dados completos do evento
    const { data: evento } = await supabase
      .from('eventos')
      .select('id,nome,slug,departamento,configuracoes_ago,inscricoes_abertas,status')
      .eq('id', eventoId)
      .single();

    if (!evento) {
      return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
    }

    let tipoNome = tipo_inscricao ? String(tipo_inscricao).trim() : null;
    const norm = (v: string | null | undefined) =>
      String(v || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const ehTipoEsposaOuViuva = (tipo: string | null | undefined) => {
      const n = norm(tipo);
      return n.includes('esposa') || n.includes('viuva');
    };
    const ehTipoPastorPresidente = (tipo: string | null | undefined) => {
      const n = norm(tipo);
      return n.includes('pastor presidente') && !ehTipoEsposaOuViuva(n);
    };
    const ehTipoPastorAuxiliar = (tipo: string | null | undefined) => {
      const n = norm(tipo);
      return n.includes('pastor auxiliar') && !ehTipoEsposaOuViuva(n);
    };
    const ehTipoPastorJubilado = (tipo: string | null | undefined) => {
      const n = norm(tipo);
      return n.includes('pastor jubilado') && !ehTipoEsposaOuViuva(n);
    };
    const ehTipoEsposaJubilado = (tipo: string | null | undefined) => {
      const n = norm(tipo);
      return n.includes('esposa') && n.includes('pastor jubilado');
    };
    const ehTipoVisitante = (tipo: string | null | undefined) => {
      const n = norm(tipo);
      return n.includes('visitante');
    };
    const normalizarSexo = (valor: unknown): 'M' | 'F' | '' => {
      const raw = String(valor ?? '').trim().toUpperCase();
      if (raw.startsWith('M')) return 'M';
      if (raw.startsWith('F')) return 'F';
      return '';
    };
    let incluiAlimentacao = false;
    let quantidadeRefeicoes = 0;
    if (tipoNome) {
      const { data: tipo } = await supabase
        .from('evento_tipos_inscricao')
        .select('nome, valor, inclui_alimentacao, quantidade_refeicoes')
        .eq('evento_id', eventoId)
        .ilike('nome', tipoNome)
        .eq('ativo', true)
        .maybeSingle();
      if (tipo) {
        // Proteção: tipo encontrado mas valor NULL → erro explícito (não usar valor do corpo da requisição sem validar)
        if (tipo.valor === null || tipo.valor === undefined) {
          return NextResponse.json(
            { error: `Tipo de inscrição sem valor configurado: "${tipo.nome}". Corrija a configuração do evento.` },
            { status: 500 },
          );
        }
        tipoNome = tipo.nome;
        incluiAlimentacao = !!tipo.inclui_alimentacao;
        quantidadeRefeicoes = incluiAlimentacao ? Math.max(0, Number(tipo.quantidade_refeicoes ?? 0)) : 0;
      }
    }

    if (tipoNome === 'Equipe de Apoio') {
      const { data: tipoEquipeDb } = await supabase
        .from('evento_tipos_inscricao')
        .select('inclui_alimentacao, quantidade_refeicoes')
        .eq('evento_id', eventoId)
        .ilike('nome', 'Equipe de Apoio%')
        .eq('ativo', true)
        .maybeSingle();
      incluiAlimentacao = true;
      quantidadeRefeicoes = tipoEquipeDb && tipoEquipeDb.inclui_alimentacao !== false
        ? Math.max(0, Number(tipoEquipeDb.quantidade_refeicoes ?? 0))
        : ((evento as any).departamento === 'AGO' ? 15 : 0);
    }

    if ((evento as any).departamento === 'AGO') {
      hospCamaInferiorAuto = resolveCamaInferiorAutomatica({
        sexo: sexo ? String(sexo) : null,
        data_nascimento: data_nascimento ? String(data_nascimento) : null,
        tipo_inscricao: tipoNome,
        hosp_necessidade_especial: !!hosp_necessidade_especial,
        hosp_possui_comorbidade: hospPossuiComorbidade,
      });
      grupoHospedagemAuto = resolveGrupoHospedagemAGO({
        sexo: sexo ? String(sexo) : null,
        data_nascimento: data_nascimento ? String(data_nascimento) : null,
        tipo_inscricao: tipoNome,
        hosp_necessidade_especial: !!hosp_necessidade_especial,
        hosp_possui_comorbidade: hospPossuiComorbidade,
      });
    }

    // Determina forma e status de pagamento
    const formaStr = String(forma_pagamento ?? '');
    let vFinal = tipoNome === 'Equipe de Apoio' ? 0 : (typeof valor_final === 'number' ? valor_final : 0);
    let vOriginal = tipoNome === 'Equipe de Apoio' ? 0 : (typeof valor_original === 'number' ? valor_original : 0);
    let vDesconto = tipoNome === 'Equipe de Apoio' ? 0 : (typeof desconto_valor === 'number' ? desconto_valor : 0);

    // ── Bloqueio de Isenção Direta pelo Operador (Exclusividade via Supervisor ou Gratuidade Regulamentar) ──
    // Se o valor original for R$ 0,00 pelas regras do evento (ex: viúvas, pastores jubilados, equipe de apoio),
    // trata-se de Gratuidade Regulamentar legítima.
    // Se o valor original for > R$ 0,00, a isenção/desconto integral ou parcial exige autorização do Supervisor.
    const temDescontoAutorizado = !!(desconto_autorizacao_id);
    const isGratuidadeRegulamentar = vOriginal <= 0 || tipoNome === 'Equipe de Apoio';
    if (formaStr === 'isento' && !isGratuidadeRegulamentar && !temDescontoAutorizado) {
      return NextResponse.json({
        error: 'A concessão de isenção direta foi descontinuada no Balcão. Para inscrições com valor superior a R$ 0,00, a gratuidade ou desconto deve ser autorizado pelo Supervisor.'
      }, { status: 400 });
    }
    let isGratuito = tipoNome === 'Equipe de Apoio' || vFinal <= 0 || formaStr === 'isento' || formaStr === 'equipe_apoio';
    let isAsaas = formaStr === 'asaas' && !isGratuito;
    let isMisto = formaStr === 'misto' && !isGratuito;
    let isPresencial = !isAsaas && !isGratuito;

    // ── Validação Rigorosa de Pagamento Misto Presencial ──
    const parcelasMistas: { forma: 'dinheiro' | 'pix' | 'cartao'; valor: number }[] = [];
    if (isMisto) {
      if (vFinal <= 0) {
        return NextResponse.json({ error: 'Pagamento misto não é aplicável a inscrições gratuitas.' }, { status: 400 });
      }
      if (!pagamento_misto_detalhe || typeof pagamento_misto_detalhe !== 'object') {
        return NextResponse.json({ error: 'Detalhamento do pagamento misto é obrigatório.' }, { status: 400 });
      }

      const pDet = pagamento_misto_detalhe as Record<string, unknown>;
      const vDinheiro = Math.round(Number(pDet.dinheiro || 0) * 100) / 100;
      const vPix = Math.round(Number(pDet.pix || 0) * 100) / 100;
      const vCartao = Math.round(Number(pDet.cartao || 0) * 100) / 100;

      if (vDinheiro < 0 || vPix < 0 || vCartao < 0) {
        return NextResponse.json({ error: 'Os valores do pagamento misto não podem ser negativos.' }, { status: 400 });
      }

      if (vDinheiro > 0) parcelasMistas.push({ forma: 'dinheiro', valor: vDinheiro });
      if (vPix > 0) parcelasMistas.push({ forma: 'pix', valor: vPix });
      if (vCartao > 0) parcelasMistas.push({ forma: 'cartao', valor: vCartao });

      if (parcelasMistas.length < 2) {
        return NextResponse.json({
          error: 'O pagamento misto exige ao menos 2 formas de pagamento distintas com valores positivos.',
        }, { status: 400 });
      }

      const somaCentavos = Math.round((vDinheiro + vPix + vCartao) * 100);
      const esperadoCentavos = Math.round(vFinal * 100);
      if (somaCentavos !== esperadoCentavos) {
        return NextResponse.json({
          error: `A soma das parcelas mistas (R$ ${(somaCentavos / 100).toFixed(2)}) não corresponde ao valor devido (R$ ${(esperadoCentavos / 100).toFixed(2)}).`,
        }, { status: 400 });
      }
    }

    let statusPag: 'isento' | 'pendente' | 'pago' = 'pendente';
    let formaPagSalva: string | null = null;
    const recalcularPagamento = () => {
      statusPag = isGratuito ? 'isento'
        : isAsaas ? 'pendente'
        : 'pago';
      formaPagSalva = isGratuito ? (tipoNome === 'Equipe de Apoio' ? 'isento' : (formaStr === 'equipe_apoio' ? 'equipe_apoio' : null))
        : formaStr === 'pix_manual' ? 'pix'
        : formaStr === 'asaas' ? 'pix'
        : formaStr === 'misto' ? 'misto'
        : formaStr;
    };
    recalcularPagamento();

    // CPF limpo
    const cpfLimpo = cpf ? String(cpf).replace(/\D/g, '') : null;

    // Blindagem de Duplicação de Hospedagem (Exceção de CPF na 126ª AGO)
    // Se o participante já tiver hospedagem concedida/solicitada em outra inscrição do mesmo evento,
    // não duplicar alocação de leito nem gerar leito duplo.
    let permitirHospedagemNova = !!hospedagem;
    if (permitirHospedagemNova && cpfLimpo && (evento as any).departamento === 'AGO') {
      const { data: hospExistente } = await supabase
        .from('evento_hospedagens')
        .select('id, inscricao_id, evento_inscricoes!inner(cpf)')
        .eq('evento_id', eventoId)
        .eq('evento_inscricoes.cpf', cpfLimpo)
        .limit(1);

      if (hospExistente && hospExistente.length > 0) {
        permitirHospedagemNova = false;
      }
    }

    // ── Validação Anti-Duplicidade por CPF no Balcão (Regra Definitiva) ──
    const checkCpfBalcao = await verificarInscricaoConfirmadaPorCpf(supabase, eventoId, String(cpf ?? ''), tipoNome);
    if (!checkCpfBalcao.permitido) {
      return NextResponse.json(
        { error: checkCpfBalcao.mensagem || MSG_INSCRICAO_CONFIRMADA },
        { status: 409 },
      );
    }

    // ── Resolução AEMADEPA Balcão ──
    const resolverAemadepa = async (cpfParaValidar: string | null | undefined) => {
      const cpfNorm = String(cpfParaValidar || '').replace(/\D/g, '');
      if (cpfNorm.length !== 11) return null;

      const { data: assoc, error: aemErr } = await supabase
        .from('aemadepa_associadas')
        .select('id, nome, cpf, data_nascimento, ministro_id, custom_fields')
        .eq('cpf', cpfNorm)
        .maybeSingle();

      if (aemErr) {
        throw new Error(`Falha ao consultar AEMADEPA no balcão: ${aemErr.message}`);
      }

      if (!assoc) return null;

      let ministroRow: any = null;
      let isCampoMissionarioAssoc = false;

      if (assoc.ministro_id) {
        const { data: mRow } = await supabase
          .from('members')
          .select('id, name, status, pastor_presidente, pastor_auxiliar, jubilado, congregacao_id, congregacoes!congregacao_id(campo_id), custom_fields')
          .eq('id', assoc.ministro_id)
          .maybeSingle();
        ministroRow = mRow;

        if (mRow) {
          const campoIdFk = (mRow.congregacoes as any)?.campo_id || null;
          let campoIdM = campoIdFk;
          if (!campoIdM && mRow.custom_fields) {
            const cf = mRow.custom_fields as Record<string, any>;
            const cNome = cf.campo || cf.Campo || null;
            if (typeof cNome === 'string' && cNome.trim()) {
              const { data: cRow } = await supabase
                .from('campos')
                .select('id, is_campo_missionario')
                .ilike('nome', cNome.trim())
                .maybeSingle();
              if (cRow) {
                campoIdM = cRow.id;
                isCampoMissionarioAssoc = !!cRow.is_campo_missionario;
              }
            }
          }
          if (campoIdM && !isCampoMissionarioAssoc) {
            const { data: cRow } = await supabase
              .from('campos')
              .select('is_campo_missionario')
              .eq('id', campoIdM)
              .maybeSingle();
            if (cRow) isCampoMissionarioAssoc = !!cRow.is_campo_missionario;
          }
        }
      }

      const elegibilidade = avaliarElegibilidadeAemadepa({
        associada: assoc,
        ministro: ministroRow ? {
          id: ministroRow.id,
          name: ministroRow.name,
          status: ministroRow.status,
          pastor_presidente: ministroRow.pastor_presidente,
          pastor_auxiliar: ministroRow.pastor_auxiliar,
          jubilado: ministroRow.jubilado,
          is_campo_missionario: isCampoMissionarioAssoc,
        } : null,
      });

      return {
        associada: assoc,
        elegibilidade,
        isCampoMissionario: isCampoMissionarioAssoc,
      };
    };

    const aemadepaTitular = (evento as any).departamento === 'AGO' && cpfLimpo
      ? await resolverAemadepa(cpfLimpo)
      : null;

    const resolverVinculoEsposaJubilado = async (cpfParaValidar: string | null | undefined) => {
      const cpfNorm = String(cpfParaValidar || '').replace(/\D/g, '');
      if (cpfNorm.length !== 11) return null;

      const { data: rows, error: vincErr } = await supabase
        .from('members')
        .select('id,name,cpf,jubilado,status,estado_civil,nome_conjuge,cpf_conjuge')
        .eq('jubilado', true)
        .in('status', ['active', 'ativo'])
        .eq('cpf_conjuge', cpfNorm)
        .neq('cpf', cpfNorm)
        .limit(10);

      if (vincErr) {
        throw new Error(`Falha ao validar cpf_conjuge de jubilado no balcao: ${vincErr.message}`);
      }

      const match = (rows ?? []).find((r) => {
        const titularCpf = String((r as any).cpf ?? '').replace(/\D/g, '');
        if (titularCpf && titularCpf === cpfNorm) return false;
        const cpfConjuge = String((r as any).cpf_conjuge ?? '').replace(/\D/g, '');
        const nomeConjuge = String((r as any).nome_conjuge ?? '').trim();
        const estadoCivilNorm = String((r as any).estado_civil ?? '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim();
        return cpfConjuge === cpfNorm
          && cpfConjuge.length === 11
          && !!nomeConjuge
          && estadoCivilNorm.includes('casad');
      }) as { id?: string | null; name?: string | null } | undefined;

      if (!match) return null;
      return {
        ministroId: String(match.id || ''),
        ministroNome: match.name ? String(match.name) : null,
      };
    };

    let vinculoEsposaJubiladoTitular: { ministroId: string; ministroNome: string | null } | null = null;

    // Snapshot ministerial (AGO)
    // Snapshot ministerial (AGO)
    let ministroSnapshot: Record<string, unknown> | null = null;
    if (cpfLimpo && (evento as any).departamento === 'AGO') {
      const cpfFormatado = cpfLimpo.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
      
      // ETAPA A: Busca simples por CPF na tabela members sem joins e sem campo_id
      const { data: membro, error: queryError } = await supabase
        .from('members')
        .select('id,name,cpf,matricula,data_nascimento,status,cargo_ministerial,pastor_presidente,pastor_auxiliar,jubilado,supervisao_id,congregacao_id,custom_fields')
        .or(`cpf.eq.${cpfLimpo},cpf.eq.${cpfFormatado}`)
        .maybeSingle();

      if (queryError) {
        console.error('[DEBUG BALCAO MEMBER QUERY ERROR]:', {
          code: queryError.code,
          message: queryError.message,
          details: queryError.details,
          hint: queryError.hint,
        });
        return NextResponse.json(
          { error: `Erro ao buscar ministro no banco: ${queryError.message}` },
          { status: 500 }
        );
      }

      if (membro) {
        let isCampoMissionario = false;
        let campoNome: string | null = null;

        // ETAPA B: Consultas separadas de dados correlacionados
        const customFieldsObj = (() => {
          try {
            const cf = (membro as any).custom_fields;
            if (!cf) return {};
            return typeof cf === 'string' ? JSON.parse(cf) : cf;
          } catch { return {}; }
        })();

        // Resolve campoIdSnapshot através de custom_fields ou tabela congregacoes
        let campoIdSnapshot = String(customFieldsObj?.campo_id ?? customFieldsObj?.campoId ?? '').trim() || null;

        // Se não achou nos custom_fields, tenta resolver via congregação
        if (!campoIdSnapshot && (membro as any).congregacao_id) {
          const { data: congData } = await supabase
            .from('congregacoes')
            .select('campo_id')
            .eq('id', (membro as any).congregacao_id)
            .maybeSingle();
          if (congData?.campo_id) {
            campoIdSnapshot = String(congData.campo_id).trim() || null;
          }
        }

        const campoNomeViaCf = customFieldsObj?.campo || null;
        if (!campoIdSnapshot && campo_id) {
          campoIdSnapshot = String(campo_id).trim() || null;
        }
        
        const supervisaoIdSnapshot = String((membro as any).supervisao_id ?? supervisao_id ?? '').trim() || null;

        // Busca dados do campo associado
        let campoData: any = null;
        if (campoIdSnapshot) {
          const { data } = await supabase
            .from('campos')
            .select('id,nome,is_campo_missionario')
            .eq('id', campoIdSnapshot)
            .maybeSingle();
          campoData = data;
        } else if (campoNomeViaCf) {
          // Prioriza resolução estrita dentro da supervisão
          if (supervisaoIdSnapshot) {
            const { data: exatoSup } = await supabase
              .from('campos')
              .select('id,nome,is_campo_missionario')
              .eq('supervisao_id', supervisaoIdSnapshot)
              .ilike('nome', campoNomeViaCf.trim())
              .limit(1);
            if (exatoSup && exatoSup.length > 0) {
              campoData = exatoSup[0];
            } else {
              // Correspondência inequívoca por prefixo na mesma supervisão (apenas se houver exatamente 1 campo correspondente)
              const { data: prefixoSup } = await supabase
                .from('campos')
                .select('id,nome,is_campo_missionario')
                .eq('supervisao_id', supervisaoIdSnapshot)
                .ilike('nome', campoNomeViaCf.trim() + '%')
                .limit(2);
              if (prefixoSup && prefixoSup.length === 1) {
                campoData = prefixoSup[0];
              }
            }
          }

          if (!campoData && !supervisaoIdSnapshot) {
            const { data } = await supabase
              .from('campos')
              .select('id,nome,is_campo_missionario')
              .ilike('nome', campoNomeViaCf.trim())
              .maybeSingle();
            campoData = data;
          }
        }

        if (campoData) {
          campoNome = campoData.nome ?? null;
          isCampoMissionario = !!campoData.is_campo_missionario;

          // Se a flag não estiver marcada no campo, confere os custom_fields do campo
          if (!isCampoMissionario && campoData.custom_fields) {
            try {
              const cCf = typeof campoData.custom_fields === 'string'
                ? JSON.parse(campoData.custom_fields)
                : campoData.custom_fields;
              if (cCf?.is_campo_missionario || cCf?.campo_missionario || cCf?.missionario) {
                isCampoMissionario = true;
              }
            } catch {}
          }
        }

        // Validação adicional por custom_fields do membro
        if (!isCampoMissionario) {
          const cfKeys = Object.keys(customFieldsObj).map(k => k.toLowerCase());
          const temChaveCm = cfKeys.some(k => k.includes('missionario') || k.includes('campo_missionario') || k.includes('campomissionario'));
          const temValorCm = Object.entries(customFieldsObj).some(([k, v]) => {
            const kl = k.toLowerCase();
            if (kl.includes('campo') || kl.includes('categoria') || kl.includes('tipo')) {
              return String(v).toLowerCase().includes('missionario');
            }
            return false;
          });
          if (temChaveCm || temValorCm) {
            isCampoMissionario = true;
          }
        }

        ministroSnapshot = {
          ministro_id:        (membro as any).id,
          nome:               (membro as any).name,
          cpf:                (membro as any).cpf,
          matricula:          (membro as any).matricula ?? null,
          campo:              campoNome,
          campo_id:           campoIdSnapshot,
          supervisao_id:      supervisaoIdSnapshot,
          status_ministerial: (membro as any).status ?? null,
          cargo:              (membro as any).cargo_ministerial ?? null,
          is_pastor_presidente:  !!((membro as any).pastor_presidente),
          is_pastor_auxiliar:    !!((membro as any).pastor_auxiliar),
          is_pastor_jubilado:    !!((membro as any).jubilado),
          is_campo_missionario:  isCampoMissionario,
        };

        console.log('[DEBUG BALCAO MEMBER]:', {
          encontrado: true,
          cpfLimpo,
          nome: (membro as any).name,
          campoIdSnapshot,
          is_campo_missionario: isCampoMissionario,
          is_pastor_presidente: !!((membro as any).pastor_presidente),
          status: (membro as any).status
        });
      } else {
        console.log('[DEBUG BALCAO MEMBER NOT FOUND]:', { cpfLimpo });
      }
    }

    const confAgo = (evento as any).configuracoes_ago as Record<string, unknown> | null;
    const cmConfig = parseCampoMissionarioConfig(confAgo);
    const statusMinistro = String(ministroSnapshot?.status_ministerial ?? '').toLowerCase();
    const ministroAtivo = statusMinistro === 'active' || statusMinistro === 'ativo';

    // Regra flexível de elegibilidade do Campo Missionário
    const isPP = !!ministroSnapshot?.is_pastor_presidente;
    const isCM = !!ministroSnapshot?.is_campo_missionario;
    const cargoEhPastor = String(ministroSnapshot?.cargo ?? '').toUpperCase().includes('PASTOR');

    // FIX: identificação restrita do tipo Campo Missionário.
    // Evita falso positivo com "Pastor Presidente Campo Missionário" que continha "CAMPO MISSIONÁRIO" como substring.
    const nTipoNorm = norm(tipoNome);
    const ehCategoriaCampoMissionario =
      nTipoNorm === 'campo missionario'
      || (nTipoNorm.includes('campo mission') && !nTipoNorm.includes('pastor presidente'));

    // FIX: fallback seguro — libera CM apenas quando o campo do ministro é realmente missionário.
    const campoMissionarioEnabled =
      !!cmConfig?.enabled
      || !!(confAgo as any)?.habilitar_desconto_campo_missionario
      || !!(confAgo as any)?.campo_missionario?.enabled
      || (ehCategoriaCampoMissionario && ministroAtivo && (isPP || cargoEhPastor) && isCM);

    // Aprovado se a regra backend passar, OU se o ministro localizado é Pastor/Pastor Presidente
    let fluxoCampoMissionarioEspecial =
      (evento as any).departamento === 'AGO'
      && campoMissionarioEnabled
      && ministroAtivo
      && (isPP || cargoEhPastor)
      && isCM;

    if (ehCategoriaCampoMissionario) {
      if (fluxoCampoMissionarioEspecial) {
        console.log('[CAMPO_MISSIONARIO_APPROVED]: Inscrição Campo Missionário aprovada com sucesso.', {
          cpf: cpfLimpo,
          membroId: ministroSnapshot?.ministro_id ?? null,
          pastorPresidente: isPP,
          cargo: ministroSnapshot?.cargo ?? null,
          campoMissionarioDetectado: isCM,
          ministroAtivo
        });
      } else {
        const motivo = !campoMissionarioEnabled 
          ? 'Desconto de Campo Missionário desabilitado no evento'
          : !ministroAtivo 
            ? 'Ministro inativo ou sem cadastro ativo'
            : 'Ministro não possui cargo de Pastor ou Pastor Presidente';

        console.error('[CAMPO_MISSIONARIO_422_ORIGEM]', {
          etapa: 'validacao_campo_missionario_AGO',
          cpfLimpo,
          tipoInscricaoNome: tipoNome,
          tipoInscricaoId: tipo_inscricao ?? null,
          membroId: ministroSnapshot?.ministro_id ?? null,
          pastor_presidente: isPP,
          cargo_ministerial: ministroSnapshot?.cargo ?? null,
          status: ministroSnapshot?.status_ministerial ?? null,
          campoResolvido: ministroSnapshot?.campo ?? null,
          campoMissionarioDetectado: isCM,
          fluxoCampoMissionarioEspecial,
          payloadBody: body,
          motivo
        });

        return NextResponse.json(
          { error: 'Inscrição não permitida para esta modalidade. Requisitos ministeriais de Campo Missionário não atendidos.' },
          { status: 422 },
        );
      }
    }

    if ((evento as any).departamento === 'AGO' && !!ministroSnapshot?.is_pastor_jubilado) {
      const { data: tipoJubilado } = await supabase
        .from('evento_tipos_inscricao')
        .select('nome, valor, inclui_alimentacao, quantidade_refeicoes')
        .eq('evento_id', eventoId)
        .ilike('nome', 'Pastor Jubilado%')
        .eq('ativo', true)
        .maybeSingle();

      if (tipoJubilado) {
        tipoNome = tipoJubilado.nome;
        incluiAlimentacao = !!tipoJubilado.inclui_alimentacao;
        quantidadeRefeicoes = incluiAlimentacao ? Math.max(0, Number(tipoJubilado.quantidade_refeicoes ?? 0)) : 0;
        vOriginal = Number(tipoJubilado.valor ?? 0);
        vFinal = 0;
        isGratuito = true;
        isAsaas = false;
        isPresencial = false;
        recalcularPagamento();
      }
    } else if ((evento as any).departamento === 'AGO' && cpfLimpo && normalizarSexo(sexo) !== 'M') {
      // Avalia vínculo conjugal com pastor jubilado apenas se NÃO for pastor titular jubilado nem sexo masculino
      vinculoEsposaJubiladoTitular = await resolverVinculoEsposaJubilado(cpfLimpo);

      if (vinculoEsposaJubiladoTitular) {
        const { data: tipoEsposaJubilado } = await supabase
          .from('evento_tipos_inscricao')
          .select('nome, inclui_alimentacao, quantidade_refeicoes')
          .eq('evento_id', eventoId)
          .eq('ativo', true)
          .ilike('nome', '%Esposa%Pastor Jubilado%')
          .maybeSingle();

        if (!tipoEsposaJubilado) {
          return NextResponse.json(
            { error: 'Categoria Esposa de Pastor Jubilado não está disponível para este evento.' },
            { status: 400 },
          );
        }

        tipoNome = tipoEsposaJubilado.nome;
        incluiAlimentacao = !!tipoEsposaJubilado.inclui_alimentacao;
        quantidadeRefeicoes = incluiAlimentacao ? Math.max(0, Number(tipoEsposaJubilado.quantidade_refeicoes ?? 0)) : 0;
        vOriginal = 0;
        vFinal = 0;
        isGratuito = true;
        isAsaas = false;
        isPresencial = false;
        recalcularPagamento();
      }
    }

    if (fluxoCampoMissionarioEspecial && Array.isArray(participantes) && participantes.length > 0) {
      return NextResponse.json(
        { error: 'Campo Missionário permite inscrição apenas do Pastor Presidente e, opcionalmente, sua esposa.' },
        { status: 400 },
      );
    }

    if (ministroSnapshot) {
      const statusTitular = String(ministroSnapshot.status_ministerial ?? '').toLowerCase();
      const titularAtivo = statusTitular === 'active' || statusTitular === 'ativo';
      const titularEhPP = !!ministroSnapshot.is_pastor_presidente;
      const titularEhPA = !!ministroSnapshot.is_pastor_auxiliar;
      const titularEhJub = !!ministroSnapshot.is_pastor_jubilado;
      const sexoTitularNorm = normalizarSexo(sexo);
      const titularPodePA = titularEhPA || (titularAtivo && sexoTitularNorm === 'M' && !titularEhPP && !titularEhJub);

      if (titularAtivo && ehTipoVisitante(tipoNome)) {
        return NextResponse.json(
          { error: 'Ministro ativo não pode se inscrever como Visitante.' },
          { status: 400 },
        );
      }

      if (titularAtivo && ehTipoPastorPresidente(tipoNome) && !titularEhPP) {
        return NextResponse.json(
          { error: 'Categoria Pastor Presidente exige flag ministerial de Pastor Presidente ativa.' },
          { status: 400 },
        );
      }

      if (titularAtivo && ehTipoPastorAuxiliar(tipoNome) && !titularPodePA) {
        return NextResponse.json(
          { error: 'Categoria Pastor Auxiliar não é compatível com o perfil ministerial informado.' },
          { status: 400 },
        );
      }

      if (titularAtivo && titularEhJub && !ehTipoPastorJubilado(tipoNome)) {
        return NextResponse.json(
          { error: 'Ministro jubilado ativo deve usar categoria de Pastor Jubilado.' },
          { status: 400 },
        );
      }
    }

    const nTipo = norm(tipoNome);
    const solicitouEsposaJubilado = ehTipoEsposaJubilado(tipoNome);
    const solicitouViuva = ehTipoEsposaOuViuva(tipoNome) && nTipo.includes('viuva');
    const solicitouEsposaPres = nTipo.includes('esposa') && nTipo.includes('pastor presidente');
    const solicitouEsposaAux = ehTipoEsposaOuViuva(tipoNome) && nTipo.includes('auxiliar');
    
    if ((evento as any).departamento === 'AGO') {
      const sexoTitularNorm = normalizarSexo(sexo);

      // Para categorias de gratuidade restrita (Viúva e Esposa de Jubilado), exige comprovação AEMADEPA / vínculo
      if (solicitouViuva || solicitouEsposaJubilado) {
        if (!aemadepaTitular && !vinculoEsposaJubiladoTitular) {
          return NextResponse.json(
            { error: 'Inscrição na categoria de Viúva ou Esposa de Pastor Jubilado exige cadastro oficial na AEMADEPA.' },
            { status: 400 },
          );
        }
      }

      // Para sexo feminino sem cadastro na AEMADEPA, são permitidas: Esposa de Pastor Presidente, Esposa de Pastor Auxiliar, Visitante e Juventude.
      if (sexoTitularNorm === 'F' && !aemadepaTitular && (solicitouViuva || solicitouEsposaJubilado)) {
        return NextResponse.json(
          { error: 'Inscrição na categoria de Viúva ou Esposa de Pastor Jubilado exige cadastro oficial na AEMADEPA.' },
          { status: 400 },
        );
      }

      if (aemadepaTitular) {
        const catAem = aemadepaTitular.elegibilidade.categoriaAemadepa;
        const regAem = aemadepaTitular.elegibilidade.cadastroRegularizado;
        const gratAem = aemadepaTitular.elegibilidade.elegivelGratuidade;
        const isCMAem = aemadepaTitular.isCampoMissionario;

        if (catAem === 'esposa_presidente') {
          if (!solicitouEsposaPres) {
            return NextResponse.json(
              { error: 'Associada cadastrada como Esposa de Pastor Presidente deve se inscrever nessa categoria.' },
              { status: 400 },
            );
          }
          if (!isCMAem && norm(tipoNome).includes('campo mission')) {
            return NextResponse.json(
              { error: 'A categoria de Campo Missionário é restrita a associadas vinculadas a pastores de campos missionários.' },
              { status: 400 },
            );
          }
          if (isCMAem) {
            const valorCmEsposa = cmConfig
              ? (typeof cmConfig.valor_esposa === 'number' ? cmConfig.valor_esposa : parseFloat(String(cmConfig.valor_esposa)) || 0)
              : 0;
            if (valorCmEsposa > 0) {
              vOriginal = valorCmEsposa;
              vFinal = Math.max(0, vOriginal - vDesconto);
              recalcularPagamento();
            }
          }
        } else if (catAem === 'esposa_auxiliar') {
          if (!solicitouEsposaAux) {
            return NextResponse.json(
              { error: 'Associada cadastrada como Esposa de Pastor Auxiliar deve se inscrever nessa categoria.' },
              { status: 400 },
            );
          }
        } else if (catAem === 'esposa_jubilado') {
          if (!solicitouEsposaJubilado) {
            return NextResponse.json(
              { error: 'Associada cadastrada como Esposa de Pastor Jubilado deve se inscrever nessa categoria.' },
              { status: 400 },
            );
          }
          if (!regAem || !gratAem) {
            return NextResponse.json(
              { error: `Cadastro AEMADEPA requer regularização (${aemadepaTitular.elegibilidade.motivoIrregularidade || 'dados inconsistentes'}). Gratuidade automática não autorizada.` },
              { status: 400 },
            );
          }
          vOriginal = 0;
          vFinal = 0;
          isGratuito = true;
          isAsaas = false;
          isPresencial = false;
          recalcularPagamento();
        } else if (catAem === 'esposa_falecido') {
          if (!solicitouViuva) {
            return NextResponse.json(
              { error: 'Associada cadastrada como Viúva deve se inscrever nessa categoria.' },
              { status: 400 },
            );
          }
          if (!regAem || !gratAem) {
            return NextResponse.json(
              { error: `Cadastro AEMADEPA requer regularização (${aemadepaTitular.elegibilidade.motivoIrregularidade || 'dados inconsistentes'}). Gratuidade automática não autorizada.` },
              { status: 400 },
            );
          }
          vOriginal = 0;
          vFinal = 0;
          isGratuito = true;
          isAsaas = false;
          isPresencial = false;
          recalcularPagamento();
        }
      }
    }

    const esposaJubiladoManualSemVinculo =
      (evento as any).departamento === 'AGO'
      && ehTipoEsposaJubilado(tipoNome)
      && !vinculoEsposaJubiladoTitular
      && !aemadepaTitular;

    const tipoNorm = norm(tipoNome);
    const tipoEhCampoMissionarioExclusivo =
      tipoNorm === 'campo missionario'
      || tipoNorm === 'pastor presidente campo missionario';

    if (tipoEhCampoMissionarioExclusivo && fluxoCampoMissionarioEspecial) {
      console.log("DEBUG BLOQUEIO CM", {
        tipoNome,
        tipoNorm,
        tipoEhCampoMissionarioExclusivo,
        isPP,
        cargoEhPastor,
        isCM,
        ministroAtivo
      });

      if (!(tipoNome && (ehTipoPastorPresidente(tipoNome) || tipoNome === 'CAMPO MISSIONÁRIO'))) {
        return NextResponse.json(
          { error: 'Campo Missionário exige categoria Pastor Presidente ou Campo Missionário para o titular.' },
          { status: 400 },
        );
      }
    }

    if (fluxoCampoMissionarioEspecial) {
      const valorCmPastor = cmConfig
        ? (typeof cmConfig.valor_pastor_presidente === 'number' ? cmConfig.valor_pastor_presidente : parseFloat(String(cmConfig.valor_pastor_presidente)) || 0)
        : 0;
      if (valorCmPastor > 0 && (ehTipoPastorPresidente(tipoNome) || tipoNome === 'CAMPO MISSIONÁRIO' || /campo\s*mission/i.test(tipoNome ?? ''))) {
        vOriginal = valorCmPastor;
        vFinal = Math.max(0, vOriginal - vDesconto);
      }

      isGratuito = vFinal <= 0 || formaStr === 'isento';
      isAsaas = formaStr === 'asaas' && !isGratuito;
      isPresencial = !isAsaas && !isGratuito;
      recalcularPagamento();
    }

    // REGRA CAMPO MISSIONÁRIO BALCÃO (ESPOSA):
    // Se selecionou categoria de Esposa de Pastor Presidente de Campo Missionário,
    // o valor original deve ser o valor especial configurado para esposa de CM.
    const nTipoNormBalcao = norm(tipoNome);
    if ((evento as any).departamento === 'AGO' && nTipoNormBalcao.includes('campo mission') && nTipoNormBalcao.includes('esposa')) {
      const valorCmEsposa = cmConfig
        ? (typeof cmConfig.valor_esposa === 'number' ? cmConfig.valor_esposa : parseFloat(String(cmConfig.valor_esposa)) || 0)
        : 0;
      if (valorCmEsposa > 0) {
        vOriginal = valorCmEsposa;
        vFinal = Math.max(0, vOriginal - vDesconto);
        isGratuito = formaStr === 'isento';
        isAsaas = formaStr === 'asaas' && !isGratuito;
        isPresencial = !isAsaas && !isGratuito;
        recalcularPagamento();
      } else {
        return NextResponse.json(
          { error: 'O valor da inscrição de Esposa de Pastor Presidente de Campo Missionário não está configurado neste evento.' },
          { status: 400 },
        );
      }
    }

    // QR code
    const qrFinal = qr_code ? String(qr_code) : generateQRCodeToken();
    const cupomCodigo = cupom_codigo
      ? String(cupom_codigo).trim().toUpperCase()
      : null;
    let cupomId: string | null = null;
    let autorizacaoDescontoObj: any = null;

    // Regra: Não acumular cupom e desconto autorizado nesta primeira versão
    if (cupomCodigo && desconto_autorizacao_id) {
      return NextResponse.json(
        { error: "Não é permitido acumular cupom de desconto e desconto autorizado por supervisor." },
        { status: 400 }
      );
    }

    // ── Bloqueio de Efetivação se houver Solicitação de Desconto Pendente ──
    const operacaoIdCheck = (body as any).operacao_id ? String((body as any).operacao_id).trim() : null;
    if (operacaoIdCheck) {
      const { data: pendenteOp } = await supabase
        .from('evento_desconto_autorizacoes')
        .select('id, status')
        .eq('evento_id', eventoId)
        .eq('operacao_id', operacaoIdCheck)
        .eq('status', 'pendente')
        .maybeSingle();

      if (pendenteOp) {
        return NextResponse.json(
          { error: 'Existe uma solicitação de desconto pendente de deliberação para esta operação. Aguarde a resposta do supervisor ou cancele a solicitação antes de efetivar.' },
          { status: 409 }
        );
      }
    } else if (cpfLimpo) {
      const { data: pendenteCpf } = await supabase
        .from('evento_desconto_autorizacoes')
        .select('id, status')
        .eq('evento_id', eventoId)
        .eq('cpf', cpfLimpo)
        .eq('status', 'pendente')
        .maybeSingle();

      if (pendenteCpf) {
        return NextResponse.json(
          { error: 'Existe uma solicitação de desconto pendente para este participante. Aguarde o supervisor ou cancele a solicitação para efetivar a inscrição.' },
          { status: 409 }
        );
      }
    }

    // ── Validação e Aplicação de Desconto Autorizado pelo Supervisor ──
    if (desconto_autorizacao_id) {
      const { data: autRow, error: autErr } = await supabase
        .from("evento_desconto_autorizacoes")
        .select("*")
        .eq("id", desconto_autorizacao_id)
        .eq("evento_id", eventoId)
        .single();

      if (autErr || !autRow) {
        return NextResponse.json({ error: "Autorização de desconto não encontrada para este evento." }, { status: 404 });
      }

      // Validar status e se já foi utilizado
      if (autRow.status !== "autorizado") {
        return NextResponse.json({
          error: `A solicitação de desconto informada não está autorizada (status atual: ${autRow.status}).`
        }, { status: 400 });
      }

      if (autRow.utilizado) {
        return NextResponse.json({
          error: "Esta autorização de desconto já foi utilizada em outra inscrição."
        }, { status: 409 });
      }

      // Invalidar autorização caso sejam alterados inscrito, modalidade ou valor original
      const nomeInscritoNorm = String(nome_inscrito || "").trim().toUpperCase();
      const nomeAutNorm = String(autRow.nome_inscrito || "").trim().toUpperCase();
      if (nomeInscritoNorm !== nomeAutNorm) {
        return NextResponse.json({
          error: `Autorização inválida: o nome do inscrito (${nomeInscritoNorm}) difere do nome autorizado (${nomeAutNorm}).`
        }, { status: 400 });
      }

      const modalidadeReqNorm = String(tipoNome || "").trim().toUpperCase();
      const modalidadeAutNorm = String(autRow.modalidade_nome || "").trim().toUpperCase();
      if (modalidadeReqNorm !== modalidadeAutNorm) {
        return NextResponse.json({
          error: `Autorização inválida: a modalidade (${modalidadeReqNorm}) difere da modalidade autorizada (${modalidadeAutNorm}).`
        }, { status: 400 });
      }

      const vOriginalAut = Math.round(Number(autRow.valor_original) * 100) / 100;
      const vDescontoAut = Math.min(Math.round(Number(autRow.valor_desconto) * 100) / 100, vOriginalAut);
      const vLiquidoEsperado = Math.max(0, Math.round((vOriginalAut - vDescontoAut) * 100) / 100);
      const vOriginalReq = Math.round(Number(vOriginal) * 100) / 100;
      const vFinalReq = Math.round(Number(vFinal) * 100) / 100;

      const originalConfere = Math.abs(vOriginalAut - vOriginalReq) <= 0.01;
      const liquidoEnviadoComoOriginal =
        Math.abs(vOriginalReq - vLiquidoEsperado) <= 0.01 &&
        Math.abs(vFinalReq - vLiquidoEsperado) <= 0.01;

      if (!originalConfere && !liquidoEnviadoComoOriginal) {
        return NextResponse.json({
          error: `Autorização inválida: o valor original da inscrição (R$ ${vOriginalReq.toFixed(2)}) difere do valor autorizado (R$ ${vOriginalAut.toFixed(2)}).`
        }, { status: 400 });
      }

      vOriginal = vOriginalAut;
      vDesconto = vDescontoAut;
      vFinal = vLiquidoEsperado;
      isGratuito = vFinal <= 0 || formaStr === 'isento';
      isAsaas = formaStr === 'asaas' && !isGratuito;
      isPresencial = !isAsaas && !isGratuito;
      recalcularPagamento();
      autorizacaoDescontoObj = autRow;

      if (!ministroSnapshot) ministroSnapshot = {};
      (ministroSnapshot as any).desconto_autorizado_supervisor = {
        autorizacao_id: autRow.id,
        operador_nome: autRow.operador_nome,
        supervisor_nome: autRow.supervisor_nome,
        valor_original: vOriginal,
        valor_desconto: vDesconto,
        deliberado_em: autRow.deliberado_em,
      };
    } else if (cupomCodigo) {
      // 1. Buscar primeiro na tabela de cupons globais
      const { data: cupomGlobal, error: errGlobal } = await supabase
        .from('evento_cupons')
        .select('id, codigo, tipo_desconto, valor, limite_usos, usos_atuais, ativo, validade_inicio, validade_fim')
        .eq('evento_id', eventoId)
        .ilike('codigo', cupomCodigo)
        .maybeSingle();

      if (!errGlobal && cupomGlobal) {
        cupomId = cupomGlobal.id;

        // Validar ativo
        if (!cupomGlobal.ativo) {
          return NextResponse.json({ error: 'O cupom informado está inativo.' }, { status: 400 });
        }

        // Validar vigência
        const agora = new Date();
        if (cupomGlobal.validade_inicio && new Date(cupomGlobal.validade_inicio) > agora) {
          return NextResponse.json({ error: 'O cupom informado ainda não está em vigência.' }, { status: 400 });
        }
        if (cupomGlobal.validade_fim && new Date(cupomGlobal.validade_fim) < agora) {
          return NextResponse.json({ error: 'O cupom informado está expirado.' }, { status: 400 });
        }

        // Validar limite de usos
        if (cupomGlobal.limite_usos !== null && cupomGlobal.limite_usos !== undefined && cupomGlobal.usos_atuais >= cupomGlobal.limite_usos) {
          return NextResponse.json({ error: 'O limite de uso deste cupom já foi atingido.' }, { status: 400 });
        }

        // Calcular o desconto real
        let calculoDesconto = 0;
        if (cupomGlobal.tipo_desconto === 'percentual') {
          calculoDesconto = Math.round((vOriginal * cupomGlobal.valor / 100) * 100) / 100;
        } else {
          calculoDesconto = Number(cupomGlobal.valor || 0);
        }

        vDesconto = Math.min(calculoDesconto, vOriginal);
      } else {
        // 2. Se não encontrou global, buscar desconto específico de tipo de inscrição nas configuracoes_ago do evento
        const { data: ev } = await supabase
          .from('eventos')
          .select('configuracoes_ago')
          .eq('id', eventoId)
          .maybeSingle();

        const confAgo = ev?.configuracoes_ago as Record<string, any> | null;
        const descontosTipos = confAgo?.descontos_tipos || {};

        let tipoComDescontoMatch = null;
        let nomeTipoMatch = '';

        for (const [tipoNome, info] of Object.entries(descontosTipos)) {
          const item = info as any;
          if (item.desconto_codigo && item.desconto_codigo.trim().toUpperCase() === cupomCodigo) {
            tipoComDescontoMatch = item;
            nomeTipoMatch = tipoNome;
            break;
          }
        }

        if (!tipoComDescontoMatch) {
          return NextResponse.json({ error: 'Cupom de desconto inválido ou não encontrado.' }, { status: 400 });
        }

        // Validar se está ativo
        if (tipoComDescontoMatch.desconto_ativo === false) {
          return NextResponse.json({ error: 'O cupom informado está inativo.' }, { status: 400 });
        }

        // Validar se pertence ao tipo de inscrição correspondente
        const tipoNomeStr = tipoNome || '';
        if (nomeTipoMatch.toUpperCase() !== tipoNomeStr.toUpperCase()) {
          return NextResponse.json({
            error: `Este código de desconto é específico para a categoria: ${nomeTipoMatch}.`
          }, { status: 400 });
        }

        // Calcular o desconto (valor fixo em R$)
        const valor_desconto = Number(tipoComDescontoMatch.desconto_valor || 0);
        if (valor_desconto <= 0) {
          return NextResponse.json({ error: 'Valor de desconto do tipo de inscrição inválido.' }, { status: 400 });
        }

        vDesconto = Math.min(valor_desconto, vOriginal);
        cupomId = null; // Cupons vinculados a tipo de inscrição não existem na tabela de cupons globais

        // Salvar metadados do desconto no snapshot do inscrito
        if (!ministroSnapshot) {
          ministroSnapshot = {};
        }
        (ministroSnapshot as any).desconto_tipo_inscricao = {
          codigo: cupomCodigo,
          valor: vDesconto,
          tipo_inscricao: tipoNomeStr,
        };
      }
    } else {
      vDesconto = 0;
    }

    // Calcular o valor final com o desconto (cupom ou autorização) recalculado
    vFinal = Math.max(0, vOriginal - vDesconto);

    // Se o valor final for 0 (ex: 100% de desconto autorizado pelo supervisor), é isenção integral legítima
    isGratuito = tipoNome === 'Equipe de Apoio' || vFinal <= 0 || formaStr === 'equipe_apoio';
    isAsaas = formaStr === 'asaas' && !isGratuito;
    isPresencial = !isAsaas && !isGratuito;
    recalcularPagamento();

    // ── Fluxo esposa (AGO Campo Missionário) ─────────────────
    const ehEsposaFlow = !!(incluir_esposa) && !!(esposa) && (evento as any).departamento === 'AGO' && fluxoCampoMissionarioEspecial;
    if (ehEsposaFlow) {
      const esposaData = esposa as Record<string, unknown>;
      const checkEsposaBalcao = await verificarInscricaoConfirmadaPorCpf(supabase, eventoId, String(esposaData.cpf ?? ''));
      if (!checkEsposaBalcao.permitido) {
        return NextResponse.json(
          { error: `A esposa informada (${esposaData.nome_inscrito || 'CPF informado'}) já possui uma inscrição confirmada neste evento.` },
          { status: 409 },
        );
      }

      const confAgo = (evento as any).configuracoes_ago as Record<string, unknown> | null;
      const cmConfig = parseCampoMissionarioConfig(confAgo);
      const valorEsposaBase = cmConfig
        ? (typeof cmConfig.valor_esposa === 'number' ? cmConfig.valor_esposa : parseFloat(String(cmConfig.valor_esposa)) || 0)
        : 0;

      // Consulta tipo "Esposa de Pastor Presidente*" para nome e alimentação
      const { data: tipoEsposa } = await supabase
        .from('evento_tipos_inscricao')
        .select('nome, inclui_alimentacao, quantidade_refeicoes')
        .eq('evento_id', eventoId)
        .ilike('nome', 'Esposa de Pastor Presidente%')
        .eq('ativo', true)
        .maybeSingle();

      const refeicoesEsposa = tipoEsposa?.inclui_alimentacao
        ? Math.max(0, Number(tipoEsposa?.quantidade_refeicoes ?? 0))
        : ((evento as any).departamento === 'AGO' ? quantidadeRefeicoes : 0);

      // const esposaData = esposa as Record<string, unknown>; // já declarado no topo do bloco
      const esposaComorbidade = !!esposaData.hosp_possui_comorbidade;
      const esposaCamaInferiorAuto = resolveCamaInferiorAutomatica({
        sexo: 'F',
        data_nascimento: esposaData.data_nascimento ? String(esposaData.data_nascimento) : null,
        tipo_inscricao: tipoEsposa?.nome ?? 'Esposa de Pastor Presidente Campo Missionário',
        hosp_necessidade_especial: !!esposaData.hosp_necessidade_especial,
        hosp_possui_comorbidade: esposaComorbidade,
      });
      const esposaGrupoAuto = resolveGrupoHospedagemAGO({
        sexo: 'F',
        data_nascimento: esposaData.data_nascimento ? String(esposaData.data_nascimento) : null,
        tipo_inscricao: tipoEsposa?.nome ?? 'Esposa de Pastor Presidente Campo Missionário',
        hosp_necessidade_especial: !!esposaData.hosp_necessidade_especial,
        hosp_possui_comorbidade: esposaComorbidade,
      });
      const valorTotal2 = vFinal + valorEsposaBase;
      const isGratuito2 = valorTotal2 <= 0 || formaStr === 'isento';
      const codigoLote2 = 'LOTE-' + Date.now().toString(36).toUpperCase() + '-B';

      const { data: lote2, error: loteErr2 } = await supabase
        .from('evento_lotes_inscricao')
        .insert([normalizePayloadUppercase({
          evento_id:            eventoId,
          codigo:               codigoLote2,
          responsavel_nome:     String(nome_inscrito).trim(),
          responsavel_email:    email ? String(email).trim() : null,
          responsavel_whatsapp: whatsapp ? String(whatsapp).trim() : null,
          valor_total:          valorTotal2,
          status_pagamento:     isGratuito2 ? 'isento' : isPresencial ? 'pago' : 'pendente',
          cupom_codigo:         cupomCodigo,
          desconto_valor:       vDesconto,
        })])
        .select('id')
        .single();

      if (loteErr2 || !lote2) return NextResponse.json({ error: 'Erro ao criar lote casal.' }, { status: 500 });

      const rowPastor = normalizePayloadUppercase({
        evento_id: eventoId, lote_id: lote2.id,
        nome_inscrito: String(nome_inscrito).trim(),
        cpf: cpfLimpo || null, email: email ? String(email).trim() : null,
        whatsapp: whatsapp ? String(whatsapp).trim() : null,
        sexo: sexo || null, data_nascimento: data_nascimento || null,
        supervisao_id: supervisao_id || null, campo_id: campo_id || null,
        hospedagem: !!hospedagem, alimentacao: incluiAlimentacao, brinde: !!brinde,
        tipo_inscricao: tipoNome,
        valor_original: vOriginal, cupom_codigo: cupomCodigo, desconto_valor: vDesconto,
        cupom_id: cupomId,
        valor_final: vFinal, valor_pago: isGratuito2 ? 0 : isPresencial ? vFinal : 0,
        status_pagamento: statusPag, forma_pagamento: formaPagSalva,
        refeicoes_total: quantidadeRefeicoes,
        refeicoes_utilizadas: 0,
        quantidade_refeicoes_total: quantidadeRefeicoes,
        quantidade_refeicoes_usadas: 0,
        quantidade_refeicoes_saldo: quantidadeRefeicoes,
        observacoes: observacoes ? String(observacoes).trim() : null,
        qr_code: qrFinal, operador_id: operadorId, ministro_snapshot: ministroSnapshot,
        operador_nome: dbOperadorNome,
        caixa_sessao_id: caixaSessaoId,
        origem: 'balcao',
        hosp_necessidade_especial: !!hosp_necessidade_especial,
        hosp_descricao_necessidade: hosp_descricao_necessidade ? String(hosp_descricao_necessidade).trim() : null,
        hosp_cama_inferior: hospCamaInferiorAuto,
        hosp_observacoes: hosp_observacoes ? String(hosp_observacoes).trim() : null,
        hosp_possui_comorbidade: hospPossuiComorbidade,
        hosp_descricao_comorbidade: hospDescricaoComorbidade,
        grupo_hospedagem: grupoHospedagemAuto,
        lgpd_aceito: true, lgpd_aceito_em: new Date().toISOString(),
      });

      const rowEsposa = normalizePayloadUppercase({
        evento_id: eventoId, lote_id: lote2.id,
        nome_inscrito: String(esposaData.nome_inscrito ?? '').trim(),
        cpf: String(esposaData.cpf ?? '').replace(/\D/g, '') || null,
        whatsapp: esposaData.whatsapp ? String(esposaData.whatsapp).trim() : null,
        sexo: 'F', data_nascimento: esposaData.data_nascimento || null,
        supervisao_id: supervisao_id || null, campo_id: campo_id || null,
        hospedagem: !!esposaData.hospedagem, alimentacao: (evento as any).departamento === 'AGO' ? true : !!(tipoEsposa?.inclui_alimentacao), brinde: false,
        tipo_inscricao: tipoEsposa?.nome ?? 'Esposa de Pastor Presidente Campo Missionário',
        valor_original: valorEsposaBase, cupom_codigo: null, desconto_valor: 0,
        valor_final: valorEsposaBase, valor_pago: isGratuito2 ? 0 : isPresencial ? valorEsposaBase : 0,
        status_pagamento: statusPag, forma_pagamento: formaPagSalva,
        qr_code: esposaData.qr_code ? String(esposaData.qr_code) : generateQRCodeToken(),
        refeicoes_total: refeicoesEsposa,
        refeicoes_utilizadas: 0,
        quantidade_refeicoes_total: refeicoesEsposa,
        quantidade_refeicoes_usadas: 0,
        quantidade_refeicoes_saldo: refeicoesEsposa,
        operador_id: operadorId,
        operador_nome: dbOperadorNome,
        caixa_sessao_id: caixaSessaoId,
        origem: 'balcao',
        hosp_necessidade_especial: !!esposaData.hosp_necessidade_especial,
        hosp_descricao_necessidade: esposaData.hosp_descricao_necessidade ? String(esposaData.hosp_descricao_necessidade).trim() : null,
        hosp_cama_inferior: esposaCamaInferiorAuto,
        hosp_observacoes: esposaData.hosp_observacoes ? String(esposaData.hosp_observacoes).trim() : null,
        hosp_possui_comorbidade: esposaComorbidade,
        hosp_descricao_comorbidade: esposaData.hosp_descricao_comorbidade ? String(esposaData.hosp_descricao_comorbidade).trim() : null,
        grupo_hospedagem: esposaGrupoAuto,
        lgpd_aceito: true, lgpd_aceito_em: new Date().toISOString(),
      });

      const { data: insRows, error: insErr2 } = await supabase
        .from('evento_inscricoes').insert([rowPastor, rowEsposa]).select('id,nome_inscrito,cpf,supervisao_id,campo_id,status_pagamento,hospedagem,alimentacao,brinde,qr_code,checkin_realizado');

      if (insErr2 || !insRows || insRows.length < 2) {
        return NextResponse.json({ error: 'Erro ao inserir inscrições do casal.' }, { status: 500 });
      }

      const [insPastor, insEsposa] = insRows as { id: string }[];

      // Se for Pagamento Misto no lote casal, registrar as parcelas presenciais em evento_ordens_pagamento
      if (isMisto && parcelasMistas.length > 0) {
        const ordensCasalPayload = parcelasMistas.map(p => ({
          evento_id: eventoId,
          inscricao_id: insPastor.id,
          lote_id: lote2.id,
          tipo_ordem: 'pagamento_misto',
          valor: p.valor,
          status: 'pago',
          paid_at: new Date().toISOString(),
          forma_pagamento: p.forma,
          descricao: `Pagamento misto balcão (casal): ${p.forma.toUpperCase()} - ${String(nome_inscrito).trim()}`,
          metadata: {
            forma_pagamento: p.forma,
            caixa_sessao_id: caixaSessaoId,
            operador_id: operadorId,
            operador_nome: dbOperadorNome,
            origem: 'balcao',
          },
        }));

        await supabase.from('evento_ordens_pagamento').insert(ordensCasalPayload);
      }

      await Promise.all([
        sincronizarFichaMembroPorInscricao(supabase, {
          cpf: cpfLimpo,
          email: email ? String(email).trim() : null,
          whatsapp: whatsapp ? String(whatsapp).trim() : null,
          campoId: campo_id ? String(campo_id) : null,
        }),
        sincronizarFichaMembroPorInscricao(supabase, {
          cpf: String(esposaData.cpf ?? '').replace(/\D/g, '') || null,
          email: null,
          whatsapp: esposaData.whatsapp ? String(esposaData.whatsapp).trim() : null,
          campoId: campo_id ? String(campo_id) : null,
        }),
      ]);

      // Hospedagem
      if (!!hospedagem) {
        const priorPastor = calcularPrioridadeHospedagem({ id: insPastor.id, nome_inscrito: String(nome_inscrito).trim(), sexo: sexo ? String(sexo) : null, data_nascimento: data_nascimento ? String(data_nascimento) : null, tipo_inscricao: tipo_inscricao ? String(tipo_inscricao) : null, hosp_necessidade_especial: !!hosp_necessidade_especial, hosp_descricao_necessidade: hosp_descricao_necessidade ? String(hosp_descricao_necessidade).trim() : null, hosp_cama_inferior: hospCamaInferiorAuto, hosp_observacoes: hosp_observacoes ? String(hosp_observacoes).trim() : null, hosp_possui_comorbidade: hospPossuiComorbidade, hosp_descricao_comorbidade: hospDescricaoComorbidade });
        await supabase.from('evento_hospedagens').insert([normalizePayloadUppercase({ evento_id: eventoId, inscricao_id: insPastor.id, status: 'solicitada', prioridade: priorPastor, necessidade_especial: !!hosp_necessidade_especial, descricao_necessidade: hosp_descricao_necessidade ? String(hosp_descricao_necessidade).trim() : null, cama_inferior: hospCamaInferiorAuto, observacoes: hosp_observacoes ? String(hosp_observacoes).trim() : null, grupo_hospedagem: grupoHospedagemAuto, alocacao_automatica: true })]);
      }
      if (!!esposaData.hospedagem) {
        const priorEsposa = calcularPrioridadeHospedagem({ id: insEsposa.id, nome_inscrito: String(esposaData.nome_inscrito ?? ''), sexo: 'F', data_nascimento: esposaData.data_nascimento ? String(esposaData.data_nascimento) : null, tipo_inscricao: 'Esposa de Pastor Presidente', hosp_necessidade_especial: !!esposaData.hosp_necessidade_especial, hosp_descricao_necessidade: esposaData.hosp_descricao_necessidade ? String(esposaData.hosp_descricao_necessidade).trim() : null, hosp_cama_inferior: esposaCamaInferiorAuto, hosp_observacoes: esposaData.hosp_observacoes ? String(esposaData.hosp_observacoes).trim() : null, hosp_possui_comorbidade: esposaComorbidade, hosp_descricao_comorbidade: esposaData.hosp_descricao_comorbidade ? String(esposaData.hosp_descricao_comorbidade).trim() : null });
        await supabase.from('evento_hospedagens').insert([normalizePayloadUppercase({ evento_id: eventoId, inscricao_id: insEsposa.id, status: 'solicitada', prioridade: priorEsposa, necessidade_especial: !!esposaData.hosp_necessidade_especial, descricao_necessidade: esposaData.hosp_descricao_necessidade ? String(esposaData.hosp_descricao_necessidade).trim() : null, cama_inferior: esposaCamaInferiorAuto, observacoes: esposaData.hosp_observacoes ? String(esposaData.hosp_observacoes).trim() : null, grupo_hospedagem: esposaGrupoAuto, alocacao_automatica: true })]);
      }

      if (cupomCodigo) await incrementarCupom(supabase, eventoId, cupomCodigo);

      if (isAsaas) {
        try {
          const customerId2 = await createOrFindAsaasCustomer({ nome: String(nome_inscrito).trim(), email: email ? String(email).trim() : null, cpf: cleanCpf(cpfLimpo ?? ''), whatsapp: whatsapp ? String(whatsapp) : null });
          const dueDate2 = dueDateFromNow();
          const pagamento2 = await createEventoPayment({ customerId: customerId2, value: valorTotal2, dueDate: dueDate2, description: `Inscrição Casal CM Balcão — ${(evento as any).nome}`, externalReference: `lote:${lote2.id}` });
          await supabase.from('evento_lotes_inscricao').update({ asaas_payment_id: pagamento2.id, invoice_url: pagamento2.invoiceUrl, pix_copia_cola: pagamento2.pixCopiaECola, pix_qr_code: pagamento2.pixQrCode, asaas_due_date: dueDate2 }).eq('id', lote2.id);
          return NextResponse.json({ inscricaoId: insPastor.id, loteId: lote2.id, inscricoes: 2, inscricao: insRows[0], statusPagamento: 'aguardando_pagamento', pagamento: { invoiceUrl: pagamento2.invoiceUrl, pixCopiaECola: pagamento2.pixCopiaECola, valor: valorTotal2 } });
        } catch (asaasErr2) {
          console.error('[BALCAO CASAL ASAAS]', (asaasErr2 as Error).message);
          return NextResponse.json({ inscricaoId: insPastor.id, loteId: lote2.id, inscricoes: 2, inscricao: insRows[0], statusPagamento: 'pendente', pagamento: null, asaasError: 'Cobrança ASAAS não gerada.' });
        }
      }

      if ((statusPag as string) === 'pago' || (statusPag as string) === 'isento') {
        if ((evento as any).departamento === 'AGO') {
          if (!!hospedagem) {
            await alocarLeitoParaInscricao(supabase, insPastor.id);
          }
          if (!!esposaData.hospedagem) {
            await alocarLeitoParaInscricao(supabase, insEsposa.id);
          }
        }
      }

      return NextResponse.json({ inscricaoId: insPastor.id, loteId: lote2.id, inscricoes: 2, inscricao: insRows[0], statusPagamento: statusPag, pagamento: null });
    }

    // Monta payload
    const inscricaoPayload = normalizePayloadUppercase({
      evento_id:        eventoId,
      nome_inscrito:    String(nome_inscrito).trim(),
      cpf:              cpfLimpo || null,
      email:            email ? String(email).trim() : null,
      whatsapp:         whatsapp ? String(whatsapp).trim() : null,
      sexo:             sexo || null,
      data_nascimento:  data_nascimento || null,
      supervisao_id:    supervisao_id || null,
      campo_id:         campo_id || null,
      hospedagem:       permitirHospedagemNova,
      alimentacao:      incluiAlimentacao,
      brinde:           !!brinde,
      tipo_inscricao:   tipoNome,
      equipe_apoio:     tipoNome === 'Equipe de Apoio' ? (equipe_apoio ? String(equipe_apoio).trim() : null) : null,
      valor_original:   vOriginal,
      cupom_codigo:     cupomCodigo,
      desconto_valor:   vDesconto,
      cupom_id:         cupomId,
      valor_final:      vFinal,
      valor_pago:       isGratuito ? 0 : isPresencial ? vFinal : 0,
      status_pagamento: statusPag,
      forma_pagamento:  formaPagSalva,
      refeicoes_total: quantidadeRefeicoes,
      refeicoes_utilizadas: 0,
      quantidade_refeicoes_total: quantidadeRefeicoes,
      quantidade_refeicoes_usadas: 0,
      quantidade_refeicoes_saldo: quantidadeRefeicoes,
      observacoes:      observacoes ? String(observacoes).trim() : null,
      qr_code:          qrFinal,
      operador_id:      operadorId,
      operador_nome:    dbOperadorNome,
      caixa_sessao_id:  caixaSessaoId,
      origem:           'balcao',
      ministro_snapshot: ministroSnapshot,
      hosp_necessidade_especial:  !!hosp_necessidade_especial,
      hosp_descricao_necessidade: hosp_descricao_necessidade
        ? String(hosp_descricao_necessidade).trim()
        : null,
      hosp_cama_inferior:  hospCamaInferiorAuto,
      hosp_observacoes:    hosp_observacoes ? String(hosp_observacoes).trim() : null,
      hosp_possui_comorbidade: hospPossuiComorbidade,
      hosp_descricao_comorbidade: hospDescricaoComorbidade,
      grupo_hospedagem:    grupoHospedagemAuto,
      lgpd_aceito:         true,
      lgpd_aceito_em:      new Date().toISOString(),
    });

    // Insere via service role (bypassa RLS)
    const { data: inscricao, error: insErr } = await supabase
      .from('evento_inscricoes')
      .insert([inscricaoPayload])
      .select('id,nome_inscrito,cpf,supervisao_id,campo_id,status_pagamento,hospedagem,alimentacao,brinde,qr_code,checkin_realizado')
      .single();

    if (insErr || !inscricao) {
      console.error('[BALCAO] Erro ao inserir inscrição:', insErr);
      return NextResponse.json({
        error: 'Erro ao salvar inscrição.',
        stage: 'insert_evento_inscricoes',
        details: insErr?.message ?? 'sem detalhes',
        code: insErr?.code ?? null,
        hint: insErr?.hint ?? null,
      }, { status: 500 });
    }

    const inscricaoId = (inscricao as any).id as string;

    // Se for Pagamento Misto, registrar as parcelas presenciais em evento_ordens_pagamento
    if (isMisto && parcelasMistas.length > 0) {
      const ordensPayload = parcelasMistas.map(p => ({
        evento_id: eventoId,
        inscricao_id: inscricaoId,
        lote_id: null,
        tipo_ordem: 'pagamento_misto',
        valor: p.valor,
        status: 'pago',
        paid_at: new Date().toISOString(),
        forma_pagamento: p.forma,
        descricao: `Pagamento misto balcão: ${p.forma.toUpperCase()} - ${String(nome_inscrito).trim()}`,
        metadata: {
          forma_pagamento: p.forma,
          caixa_sessao_id: caixaSessaoId,
          operador_id: operadorId,
          operador_nome: dbOperadorNome,
          origem: 'balcao',
        },
      }));

      const { error: ordErr } = await supabase
        .from('evento_ordens_pagamento')
        .insert(ordensPayload);

      if (ordErr) {
        console.error('[BALCAO] Erro ao registrar parcelas de pagamento misto:', ordErr);
        // Em caso de falha de ordens, reverte a inscrição para evitar estado inconsistente
        await supabase.from('evento_inscricoes').delete().eq('id', inscricaoId);
        return NextResponse.json({
          error: 'Falha ao registrar parcelas do pagamento misto. Operação revertida.',
          details: ordErr.message,
        }, { status: 500 });
      }
    }

    // Vincular atomicamente o desconto utilizado à inscrição definitiva
    if (autorizacaoDescontoObj?.id) {
      const { error: vincErr } = await supabase
        .from('evento_desconto_autorizacoes')
        .update({
          utilizado: true,
          utilizado_em: new Date().toISOString(),
          inscricao_id: inscricaoId,
        })
        .eq('id', autorizacaoDescontoObj.id);

      if (vincErr) {
        console.error('[BALCAO] Erro ao marcar autorização de desconto como utilizada:', vincErr);
      }
    }

    // Vincular atomicamente o desconto utilizado à inscrição definitiva
    if (autorizacaoDescontoObj?.id) {
      const { error: vincErr } = await supabase
        .from('evento_desconto_autorizacoes')
        .update({
          utilizado: true,
          utilizado_em: new Date().toISOString(),
          inscricao_id: inscricaoId,
        })
        .eq('id', autorizacaoDescontoObj.id);

      if (vincErr) {
        console.error('[BALCAO] Erro ao marcar autorização de desconto como utilizada:', vincErr);
      }
    }

    await sincronizarFichaMembroPorInscricao(supabase, {
      cpf: cpfLimpo,
      email: email ? String(email).trim() : null,
      whatsapp: whatsapp ? String(whatsapp).trim() : null,
      campoId: campo_id ? String(campo_id) : null,
    });

    // Incrementa cupom
    if (cupomCodigo) {
      await incrementarCupom(supabase, eventoId, cupomCodigo);
    }

    // Hospedagem AGO
    if (permitirHospedagemNova && (evento as any).departamento === 'AGO') {
      const prioridade = calcularPrioridadeHospedagem({
        id:                         inscricaoId,
        nome_inscrito:              String(nome_inscrito).trim(),
        sexo:                       sexo ? String(sexo) : null,
        data_nascimento:            data_nascimento ? String(data_nascimento) : null,
        tipo_inscricao:             tipoNome,
        hosp_necessidade_especial:  !!hosp_necessidade_especial,
        hosp_descricao_necessidade: hosp_descricao_necessidade
          ? String(hosp_descricao_necessidade).trim()
          : null,
        hosp_cama_inferior: hospCamaInferiorAuto,
        hosp_observacoes:   hosp_observacoes ? String(hosp_observacoes).trim() : null,
        hosp_possui_comorbidade: hospPossuiComorbidade,
        hosp_descricao_comorbidade: hospDescricaoComorbidade,
      });
      await supabase.from('evento_hospedagens').insert([
        normalizePayloadUppercase({
          evento_id:            eventoId,
          inscricao_id:         inscricaoId,
          status:               'solicitada',
          prioridade,
          necessidade_especial: !!hosp_necessidade_especial,
          descricao_necessidade: hosp_descricao_necessidade
            ? String(hosp_descricao_necessidade).trim()
            : null,
          cama_inferior:  hospCamaInferiorAuto,
          observacoes:    hosp_observacoes ? String(hosp_observacoes).trim() : null,
          grupo_hospedagem: grupoHospedagemAuto,
          alocacao_automatica: true,
        }),
      ]);
    }

    // Auditoria (fire-and-forget)
    void logDB({
      userId:      operadorId,
      userEmail:   operadorEmail,
      acao:        'criar_inscricao_balcao',
      modulo:      'eventos',
      entidade:    'evento_inscricoes',
      entidadeId:  inscricaoId,
      descricao:   `[Balcão] Nova inscrição: ${String(nome_inscrito).trim()} — ${(evento as any).nome}`,
      detalhes: {
        evento_id:        eventoId,
        forma_pagamento:  formaStr,
        valor_final:      vFinal,
        status_pagamento: statusPag,
        operador_id:      operadorId,
        categoria_esposa_jubilado_manual_sem_vinculo: esposaJubiladoManualSemVinculo,
        conjuge_jubilado_vinculado_por_cpf: !!vinculoEsposaJubiladoTitular,
      },
      request,
    });

    if (esposaJubiladoManualSemVinculo) {
      void logDB({
        userId: operadorId,
        userEmail: operadorEmail,
        acao: 'aplicar_esposa_jubilado_manual_balcao',
        modulo: 'eventos',
        entidade: 'evento_inscricoes',
        entidadeId: inscricaoId,
        descricao: `[Balcão] Categoria Esposa de Pastor Jubilado aplicada manualmente sem vínculo automático de cpf_conjuge.`,
        detalhes: {
          evento_id: eventoId,
          inscricao_id: inscricaoId,
          cpf_informado: cpfLimpo,
          tipo_inscricao: tipoNome,
          operador_id: operadorId,
          motivo: 'validacao_humana_balcao_sem_vinculo_automatico',
        },
        request,
      });
    }

    // ASAAS: cria cobrança
    if (isAsaas) {
      try {
        const customerId = await createOrFindAsaasCustomer({
          nome:     String(nome_inscrito).trim(),
          email:    email ? String(email).trim() : null,
          cpf:      cleanCpf(cpfLimpo ?? ''),
          whatsapp: whatsapp ? String(whatsapp) : null,
        });

        const pagamento = await createEventoPayment({
          customerId,
          value:             vFinal,
          dueDate:           dueDateFromNow(),
          description:       `Inscrição Balcão — ${(evento as any).nome}${tipoNome ? ` (${tipoNome})` : ''}`,
          externalReference: inscricaoId,
        });

        await supabase
          .from('evento_inscricoes')
          .update({
            asaas_payment_id: pagamento.id,
            forma_pagamento:  'pix',
            invoice_url:      pagamento.invoiceUrl,
            pix_copia_cola:   pagamento.pixCopiaECola,
            pix_qr_code:      pagamento.pixQrCode,
            asaas_due_date:   dueDateFromNow(),
          })
          .eq('id', inscricaoId);

        return NextResponse.json({
          inscricaoId,
          inscricao,
          statusPagamento: 'aguardando_pagamento',
          pagamento: {
            invoiceUrl:    pagamento.invoiceUrl,
            pixCopiaECola: pagamento.pixCopiaECola,
            valor:         vFinal,
          },
        });
      } catch (asaasErr) {
        const msg = asaasErr instanceof Error ? asaasErr.message : String(asaasErr);
        console.error('[BALCAO ASAAS] Erro ao criar cobrança:', msg);
        return NextResponse.json({
          inscricaoId,
          inscricao,
          statusPagamento: 'pendente',
          pagamento:       null,
          asaasError:      'Cobrança ASAAS não gerada. Use outra forma de pagamento.',
        });
      }
    }

    if ((statusPag as string) === 'pago' || (statusPag as string) === 'isento') {
      if ((evento as any).departamento === 'AGO' && permitirHospedagemNova) {
        await alocarLeitoParaInscricao(supabase, inscricaoId);
      }
    }

    return NextResponse.json({
      inscricaoId,
      inscricao,
      statusPagamento: statusPag,
      pagamento:       null,
    });
  } catch (err) {
    console.error('[BALCAO] Erro inesperado:', err);
    return NextResponse.json({ error: 'Erro inesperado no servidor.' }, { status: 500 });
  }
}
