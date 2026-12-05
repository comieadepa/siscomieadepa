// ─── Gerador de Relatório Executivo Oficial AGO em PDF (Client-Side) ─────────
// Emite documento com timbre oficial da COMIEADEPA para a presidência e mesas ministeriais.
// Padrão visual institucional, paginação contínua ("Página X de Y"), rodapés e critérios de cálculo.

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_COMIEADEPA_BASE64 } from './logos-base64';
import type { ArrecadacaoPorTipoResumo, DescontosEventoResumo } from '@/lib/eventos/consolidado-financeiro';

export type TipoRelatorioExecutivo =
  | 'completo'
  | 'resumo'
  | 'inscricoes'
  | 'quorum_ministerial'
  | 'presenca'
  | 'alimentacao'
  | 'hospedagem'
  | 'financeiro';

export interface ItemQuorumMinisterial {
  categoria: string;
  eh_ministerial?: boolean;
  inscritos_diretos: number;
  redistribuidos_apoio: number;
  diretos_com_apoio_duplicado?: number;
  isentos_e_desconto_integral?: number;
  duplicidades_deduplicadas?: number;
  total_consolidado: number;
  confirmados: number;
  presentes_plenaria: number;
  presentes_por_plenaria?: Record<string, number>;
}

export interface DestaqueQuorumCategoria {
  diretos: number;
  redistribuidos_apoio: number;
  diretos_com_apoio_duplicado?: number;
  isentos_e_desconto_integral?: number;
  duplicidades_deduplicadas?: number;
  total: number;
  confirmados: number;
  presentes: number;
  presentes_por_plenaria?: Record<string, number>;
}

export interface QuorumMinisterialData {
  total_geral: number;
  total_efetivados_registros?: number;
  total_duplicidades_deduplicadas?: number;
  total_pendentes_desconsiderados?: number;
  total_cancelados_desconsiderados?: number;
  plenarias_datas?: string[];
  destaques: {
    pastores_presidentes: DestaqueQuorumCategoria;
    pastores_auxiliares: DestaqueQuorumCategoria;
    pastores_jubilados?: DestaqueQuorumCategoria;
    subtotal_ministerial: DestaqueQuorumCategoria;
  };
  tabela_ministerial?: ItemQuorumMinisterial[];
  tabela: ItemQuorumMinisterial[];
  divergencias_cadastrais?: Array<{
    tipo: string;
    inscricao_id: string;
    nome_inscrito: string;
    cpf_final: string | null;
    tipo_inscricao: string | null;
    categoria_atribuida: string | null;
    detalhe: string;
  }>;
}

export interface DashboardExecutivoData {
  evento_id: string;
  gerado_em: string;
  evento: {
    id: string;
    nome: string;
    status: string;
    data_inicio: string | null;
    data_fim: string | null;
    plenarias_datas: string[];
    local?: string | null;
    cidade?: string | null;
  };
  cards: {
    inscritos: number;
    pagos: number;
    credenciados: number;
    hospedados: number;
    presentes_hoje: number;
    frequencia_media: number | null;
    refeicoes_consumidas: number;
    refeicoes_total: number;
    advertencias_pendentes: number;
  };
  financeiro?: {
    total_arrecadado: number;
    total_pagos: number;
    total_isentos: number;
    total_pendentes: number;
    formas_pagamento: Array<{ forma: string; count: number; total: number }>;
    consolidado_detalhado?: {
      asaas: {
        pix_online: { count: number; total: number };
        pix_balcao: { count: number; total: number };
        cartao_online: { count: number; total: number };
        lotes_asaas: { count: number; total: number };
        subtotal: { count: number; total: number };
      };
      balcao: {
        pix_caixa: { count: number; total: number };
        cartao_maquineta: { count: number; total: number };
        cartao_debito: { count: number; total: number };
        dinheiro: { count: number; total: number };
        sem_caixa: { count: number; total: number };
        lotes_caixa?: { count: number; total: number };
        subtotal: { count: number; total: number };
      };
      nao_identificado?: {
        individuais: { count: number; total: number };
        lotes_sem_vinculo: { count: number; total: number };
        subtotal: { count: number; total: number };
      };
    };
    arrecadacao_por_tipo?: ArrecadacaoPorTipoResumo;
    descontos_evento?: DescontosEventoResumo;
  };
  por_categoria: Array<{
    categoria: string;
    inscritos: number;
    credenciados: number;
    presentes: number;
    frequencia_media: number | null;
  }>;
  quorum_ministerial?: QuorumMinisterialData;
  por_supervisao: Array<{
    id: string;
    nome: string;
    inscritos: number;
    credenciados: number;
    presentes: number;
    frequencia_media: number | null;
  }>;
  por_campo: Array<{
    id: string;
    nome: string;
    supervisao_nome: string;
    inscritos: number;
    hospedados: number;
    pastor_presidente: string | null;
    frequencia_media: number | null;
  }>;
  hospedagem: {
    capacidade_total: number;
    solicitados: number;
    confirmados: number;
    checkin_realizado: number;
    checkout_realizado: number;
    ausentes: number;
    lista_espera: number;
    por_alojamento?: Array<{
      id: string;
      nome: string;
      publico: string | null;
      grupo_permitido: string | null;
      total_vagas: number;
      ocupadas: number;
      checkins: number;
      vagas_restantes: number;
      taxa_ocupacao: number;
    }>;
  };
  refeitorio_por_dia: Array<{ data: string; total: number }>;
  frequencia_por_plenaria: Array<{ data: string; label: string; presentes: number; total: number }>;
  campo_missionario?: {
    total: number;
    subsidiados: number;
    economia_total: number;
  };
  relatorio_alimentacao?: {
    indicadores: {
      total_inscritos_com_alimentacao: number;
      refeicoes_previstas: number;
      refeicoes_consumidas: number;
      saldo_restante: number;
    };
    consumo_por_categoria?: Array<{ categoria: string; consumidas: number }>;
  };
}

// ── Cores Oficiais ───────────────────────────────────────────────────────────
const NAVY_COLOR: [number, number, number] = [13, 43, 78];     // #0D2B4E (Primária / Header)
const GOLD_COLOR: [number, number, number] = [184, 134, 11];   // Dourado Institucional
const SLATE_DARK: [number, number, number] = [30, 41, 59];     // Cinza Escuro Texto
const BG_ALT: [number, number, number] = [248, 250, 252];      // Linhas alternadas tabela
const BORDER_COLOR: [number, number, number] = [226, 232, 240];

// ── Formatadores Auxiliares ──────────────────────────────────────────────────
function fmtMoeda(val: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

function fmtNum(val: number | null | undefined): string {
  if (val == null) return '—';
  return new Intl.NumberFormat('pt-BR').format(val);
}

function fmtDataBR(dataIso: string | null | undefined): string {
  if (!dataIso) return '—';
  try {
    const [y, m, d] = dataIso.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  } catch {
    return dataIso;
  }
}

// ── Cabeçalho Oficial Unificado ──────────────────────────────────────────────
function desenharCabecalhoOficial(doc: jsPDF, data: DashboardExecutivoData, tituloRelatorio: string) {
  // Brasão COMIEADEPA à esquerda (largura 14mm, proporção ~0.87 -> altura 16mm)
  if (LOGO_COMIEADEPA_BASE64) {
    try {
      doc.addImage(LOGO_COMIEADEPA_BASE64, 'PNG', 14, 10, 14, 16);
    } catch {
      // continua sem imagem se houver falha
    }
  }


  // Textos Centrais
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...NAVY_COLOR);
  doc.text('COMIEADEPA', 105, 13, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Convenção Interestadual de Ministros e Igrejas Evangélicas Assembleia de Deus no Estado do Pará', 105, 17, { align: 'center' });
  doc.text('Sede Administrativa: Rodovia Mário Covas, 2500 - Coqueiro, Belém - PA · CNPJ: 04.760.047/0001-04', 105, 20.5, { align: 'center' });

  // Faixa de Título do Relatório
  doc.setDrawColor(...BORDER_COLOR);
  doc.setLineWidth(0.4);
  doc.line(14, 28, 196, 28);

  doc.setFillColor(241, 245, 249);
  doc.rect(14, 30, 182, 13, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...NAVY_COLOR);
  doc.text(tituloRelatorio.toUpperCase(), 105, 35, { align: 'center' });

  // Metadados do Evento
  const dataIni = fmtDataBR(data.evento.data_inicio);
  const dataFim = fmtDataBR(data.evento.data_fim);
  const periodo = dataIni === dataFim ? dataIni : `${dataIni} a ${dataFim}`;
  const local = data.evento.local || 'Centro de Eventos COMIEADEPA';
  const cidade = data.evento.cidade || 'Belém-PA';

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  const subMeta = `Evento: ${data.evento.nome}  |  Período: ${periodo}  |  Local: ${local} (${cidade})`;
  doc.text(subMeta, 105, 40, { align: 'center' });

  doc.setLineWidth(0.4);
  doc.line(14, 45, 196, 45);
}

// ── Rodapé Oficial com Paginação X de Y ───────────────────────────────────────
function aplicarRodapesEPaginacao(doc: jsPDF, emissaoDataHora: string) {
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);

    // Linha divisória rodapé
    doc.setDrawColor(...BORDER_COLOR);
    doc.setLineWidth(0.3);
    doc.line(14, 285, 196, 285);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);

    const txtEsq = `Sistema SISCOMIEADEPA · Relatório Executivo Oficial Emitido em ${emissaoDataHora}`;
    doc.text(txtEsq, 14, 289.5);

    const txtDir = `Página ${i} de ${totalPages}`;
    doc.text(txtDir, 196, 289.5, { align: 'right' });
  }
}

// ── Título de Seção Elegante ─────────────────────────────────────────────────
function desenharTituloSecao(doc: jsPDF, y: number, titulo: string, subtitulo?: string): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...NAVY_COLOR);
  doc.text(titulo, 14, y);

  doc.setDrawColor(...GOLD_COLOR);
  doc.setLineWidth(0.8);
  doc.line(14, y + 1.5, 42, y + 1.5);

  let nextY = y + 5;
  if (subtitulo) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(subtitulo, 14, nextY);
    nextY += 4;
  }
  return nextY;
}

// ── Grid de Cards KPI ────────────────────────────────────────────────────────
interface KpiItem {
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
}

function desenharKpiGrid(doc: jsPDF, y: number, items: KpiItem[]): number {
  const numCards = items.length;
  const marginX = 14;
  const availableWidth = 182;
  const gap = 3;
  const cardW = (availableWidth - (numCards - 1) * gap) / numCards;
  const cardH = 15;

  items.forEach((item, idx) => {
    const cardX = marginX + idx * (cardW + gap);

    // Fundo card
    if (item.highlight) {
      doc.setFillColor(238, 242, 255); // destaque sutil
      doc.setDrawColor(199, 210, 254);
    } else {
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
    }
    doc.setLineWidth(0.3);
    doc.roundedRect(cardX, y, cardW, cardH, 1.5, 1.5, 'FD');

    // Valor
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...NAVY_COLOR);
    doc.text(item.value, cardX + cardW / 2, y + 6.5, { align: 'center' });

    // Label
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(71, 85, 105);
    doc.text(item.label.toUpperCase(), cardX + cardW / 2, y + 10.5, { align: 'center' });

    // Sub-rótulo opcional
    if (item.sub) {
      doc.setFontSize(5.5);
      doc.setTextColor(148, 163, 184);
      doc.text(item.sub, cardX + cardW / 2, y + 13.5, { align: 'center' });
    }
  });

  return y + cardH + 4;
}

// ── Nota de Rodapé / Metodologia ─────────────────────────────────────────────
function desenharNotaMetodologica(doc: jsPDF, y: number, texto: string): number {
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  const lines = doc.splitTextToSize(texto, 182);
  doc.text(lines, 14, y);
  return y + lines.length * 3.2;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SEÇÃO: RESUMO EXECUTIVO
// ═══════════════════════════════════════════════════════════════════════════════
function renderizarResumoExecutivo(doc: jsPDF, data: DashboardExecutivoData, startY: number): number {
  let y = desenharTituloSecao(doc, startY, '1. RESUMO EXECUTIVO CONSOLIDADO');

  const cardsKPI: KpiItem[] = [
    { label: 'Total Inscritos', value: fmtNum(data.cards.inscritos), sub: 'Cadastros ativos' },
    { label: 'Participantes Únicos', value: fmtNum(data.cards.credenciados), sub: 'Presença comprovada', highlight: true },
    { label: 'Presentes Plenárias', value: fmtNum(data.cards.presentes_hoje || data.por_categoria.reduce((s, c) => Math.max(s, c.presentes), 0)), sub: 'Média/Pico de sessões' },
    { label: 'Refeições Servidas', value: fmtNum(data.cards.refeicoes_consumidas), sub: 'Consumo real refeitório' },
    { label: 'Arrecadação Geral', value: fmtMoeda(data.financeiro?.total_arrecadado ?? 0), sub: 'Total homologado', highlight: true },
  ];

  y = desenharKpiGrid(doc, y, cardsKPI);

  // Tabela síntese operacional por pilar
  const totalInscritos = data.cards.inscritos || 1;
  const percPresenca = Math.round((data.cards.credenciados / totalInscritos) * 10000) / 100;
  const percPagos = Math.round((data.cards.pagos / totalInscritos) * 10000) / 100;

  const bodyResumo = [
    ['Inscrições Homologadas', `${fmtNum(data.cards.pagos)} confirmadas (${percPagos}% do total)`, `Total cadastrado: ${fmtNum(data.cards.inscritos)}`],
    ['Participação & Plenárias', `${fmtNum(data.cards.credenciados)} participantes com check-in (${percPresenca}%)`, `Frequência média geral: ${data.cards.frequencia_media != null ? data.cards.frequencia_media + '%' : '—'}`],
    ['Serviço de Alimentação', `${fmtNum(data.cards.refeicoes_consumidas)} refeições debitadas no sistema`, `Inscritos c/ direito alimentar: ${fmtNum(data.relatorio_alimentacao?.indicadores.total_inscritos_com_alimentacao || data.cards.inscritos)}`],
    ['Hospedagem & Alojamentos', `${fmtNum(data.hospedagem.confirmados + data.hospedagem.checkin_realizado)} leitos ocupados/confirmados`, `Capacidade oficial: ${fmtNum(data.hospedagem.capacidade_total)} vagas`],
    ['Arrecadação de Inscrições', `${fmtMoeda(data.financeiro?.total_arrecadado ?? 0)} recebidos`, `${fmtNum(data.financeiro?.total_pagos ?? 0)} inscrições pagas | ${fmtNum(data.financeiro?.total_isentos ?? 0)} isenções`],
  ];

  autoTable(doc, {
    startY: y,
    head: [['Pilar Operacional', 'Resultado Principal', 'Detalhamento Institucional']],
    body: bodyResumo,
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 2, textColor: SLATE_DARK },
    headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 50, fontStyle: 'bold', textColor: NAVY_COLOR },
      1: { cellWidth: 65 },
      2: { cellWidth: 67, textColor: [100, 116, 139] },
    },
    margin: { left: 14, right: 14 },
  });

  const lastTable = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
  y = lastTable.finalY + 3;

  y = desenharNotaMetodologica(
    doc,
    y,
    '* Critério Institucional: "Participantes Únicos" representa o universo auditado de inscritos que registraram ao menos 1 check-in (presencial em plenária ou refeitório), diferenciando-se rigorosamente da contagem bruta de passagens pelo scanner.'
  );

  return y + 4;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SEÇÃO: INSCRIÇÕES & CATEGORIAS
// ═══════════════════════════════════════════════════════════════════════════════
function renderizarInscricoes(doc: jsPDF, data: DashboardExecutivoData, startY: number): number {
  const totalPagos = data.financeiro?.total_pagos ?? 0;
  const totalIsentos = data.financeiro?.total_isentos ?? 0;
  const subtituloInscricoes = totalPagos > 0 || totalIsentos > 0
    ? `Estatística oficial de participantes inscritos por categoria (${fmtNum(totalPagos)} Pagos + ${fmtNum(totalIsentos)} Isentos Regulamentares).`
    : 'Estatística oficial de participantes inscritos por categoria funcional e representatividade.';

  let y = desenharTituloSecao(doc, startY, '2. INSCRIÇÕES E DISTRIBUIÇÃO MINISTERIAL', subtituloInscricoes);

  // Base efetivada real consolidada das categorias
  const totalInscritos = data.por_categoria.reduce((s, c) => s + c.inscritos, 0);
  const totalCredenciados = data.por_categoria.reduce((s, c) => s + c.credenciados, 0);

  const bodyCat = data.por_categoria.map(c => {
    const baseTotal = totalInscritos > 0 ? totalInscritos : (data.cards.pagos || data.cards.inscritos || 1);
    const percTotal = ((c.inscritos / baseTotal) * 100).toFixed(1) + '%';
    const taxaPresenca = c.inscritos > 0 ? ((c.credenciados / c.inscritos) * 100).toFixed(1) + '%' : '0%';
    const freqMedia = c.frequencia_media != null ? `${c.frequencia_media}%` : '—';
    return [
      c.categoria,
      fmtNum(c.inscritos),
      percTotal,
      fmtNum(c.credenciados),
      taxaPresenca,
      freqMedia,
    ];
  });

  // Linha totalizadora com discriminação explícita
  const labelTotal = totalPagos > 0 || totalIsentos > 0
    ? `TOTAL GERAL CONSOLIDADO (${fmtNum(totalPagos)} Pagos + ${fmtNum(totalIsentos)} Isentos)`
    : 'TOTAL GERAL CONSOLIDADO';

  bodyCat.push([
    labelTotal,
    fmtNum(totalInscritos),
    '100.0%',
    fmtNum(totalCredenciados),
    totalInscritos > 0 ? ((totalCredenciados / totalInscritos) * 100).toFixed(1) + '%' : '0%',
    data.cards.frequencia_media != null ? `${data.cards.frequencia_media}%` : '—',
  ]);

  autoTable(doc, {
    startY: y,
    head: [['Categoria Funcional', 'Inscritos', '% Total', 'Confirmados', 'Presença %', 'Freq. Média']],
    body: bodyCat,
    theme: 'striped',
    styles: { fontSize: 7, cellPadding: 1.8, textColor: SLATE_DARK },
    headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: BG_ALT },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold' },
      1: { cellWidth: 24, halign: 'right' },
      2: { cellWidth: 22, halign: 'right' },
      3: { cellWidth: 26, halign: 'right' },
      4: { cellWidth: 24, halign: 'right' },
      5: { cellWidth: 24, halign: 'right' },
    },
    didParseCell: (dataCell) => {
      if (dataCell.row.index === bodyCat.length - 1) {
        dataCell.cell.styles.fontStyle = 'bold';
        dataCell.cell.styles.fillColor = [224, 231, 255];
        dataCell.cell.styles.textColor = NAVY_COLOR;
      }
    },
    margin: { left: 14, right: 14 },
  });

  const lastTable = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
  y = lastTable.finalY + 3;

  if (data.campo_missionario && data.campo_missionario.total > 0) {
    y = desenharNotaMetodologica(
      doc,
      y,
      `* Campos Missionários: ${fmtNum(data.campo_missionario.total)} obreiros atendidos com subsídio convencional oficial, totalizando ${fmtMoeda(data.campo_missionario.economia_total)} em isenções e descontos regulamentares.`
    );
  }

  return y + 3;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SEÇÃO: RELATÓRIO EXECUTIVO DE QUÓRUM MINISTERIAL (FONTE UNIFICADA)
// ═══════════════════════════════════════════════════════════════════════════════
function renderizarQuorumMinisterial(doc: jsPDF, data: DashboardExecutivoData, startY: number): number {
  const qData = data.quorum_ministerial;
  let y = desenharTituloSecao(
    doc,
    startY,
    'QUÓRUM MINISTERIAL OFICIAL (3 CATEGORIAS OFICIAIS)',
    'Classificação unificada pelo cadastro oficial de ministros (members), com deduplicação lógica e consolidação da Equipe de Apoio.'
  );

  // Cards de destaque nas 3 categorias ministeriais oficiais + total ministerial
  if (qData?.destaques) {
    const d = qData.destaques;
    const pj = d.pastores_jubilados ?? { diretos: 0, redistribuidos_apoio: 0, total: 0, confirmados: 0, presentes: 0 };
    const cardsDestaque: KpiItem[] = [
      {
        label: 'Pastores Presidentes',
        value: fmtNum(d.pastores_presidentes.total),
        sub: `${fmtNum(d.pastores_presidentes.diretos)} dir. + ${fmtNum(d.pastores_presidentes.redistribuidos_apoio)} apoio`,
        highlight: true,
      },
      {
        label: 'Pastores Auxiliares',
        value: fmtNum(d.pastores_auxiliares.total),
        sub: `${fmtNum(d.pastores_auxiliares.diretos)} dir. + ${fmtNum(d.pastores_auxiliares.redistribuidos_apoio)} apoio`,
      },
      {
        label: 'Pastores Jubilados',
        value: fmtNum(pj.total),
        sub: `${fmtNum(pj.diretos)} dir. + ${fmtNum(pj.redistribuidos_apoio)} apoio`,
      },
      {
        label: 'Total Ministerial',
        value: fmtNum(d.subtotal_ministerial.total),
        sub: `${fmtNum(d.subtotal_ministerial.confirmados)} cred. · ${fmtNum(d.subtotal_ministerial.presentes)} plen.`,
        highlight: true,
      },
      {
        label: 'Participantes Únicos',
        value: fmtNum(qData.total_geral),
        sub: 'Base Efetivada (Pago/Isento)',
      },
    ];

    y = desenharKpiGrid(doc, y, cardsDestaque);
  }

  // Tabela 1: Quórum Ministerial Oficial (exclusivamente as 3 categorias oficiais)
  const itensMin = qData?.tabela_ministerial ?? (qData?.tabela ?? []).filter((it) =>
    ['PASTOR PRESIDENTE', 'PASTOR AUXILIAR', 'PASTOR JUBILADO'].includes(it.categoria)
  );
  const plenDatas = qData?.plenarias_datas ?? data.evento.plenarias_datas ?? [];

  const minTotalDir = itensMin.reduce((s, r) => s + r.inscritos_diretos, 0);
  const minTotalApoio = itensMin.reduce((s, r) => s + r.redistribuidos_apoio, 0);
  const minTotalUnicos = itensMin.reduce((s, r) => s + r.total_consolidado, 0);
  const minTotalCred = itensMin.reduce((s, r) => s + r.confirmados, 0);
  const minTotalPres = itensMin.reduce((s, r) => s + r.presentes_plenaria, 0);

  const headMin = [
    'Categoria Ministerial Oficial',
    'Diretos',
    'Apoio Excl.',
    'Únicos Efet.',
    'Credenc.',
    'Pres. (≥1 Plen.)',
    ...plenDatas.map((d) => `Plen. ${d.slice(8, 10)}/${d.slice(5, 7)}`),
  ];

  const bodyMin = itensMin.map((item) => [
    item.categoria,
    fmtNum(item.inscritos_diretos),
    item.redistribuidos_apoio > 0 ? `+${fmtNum(item.redistribuidos_apoio)}` : '0',
    fmtNum(item.total_consolidado),
    fmtNum(item.confirmados),
    fmtNum(item.presentes_plenaria),
    ...plenDatas.map((d) => fmtNum(item.presentes_por_plenaria?.[d] ?? 0)),
  ]);

  bodyMin.push([
    'TOTAL MINISTERIAL (3 CATEGORIAS)',
    fmtNum(minTotalDir),
    fmtNum(minTotalApoio),
    fmtNum(minTotalUnicos),
    fmtNum(minTotalCred),
    fmtNum(minTotalPres),
    ...plenDatas.map((d) =>
      fmtNum(itensMin.reduce((s, r) => s + (r.presentes_por_plenaria?.[d] ?? 0), 0))
    ),
  ]);

  autoTable(doc, {
    startY: y,
    head: [headMin],
    body: bodyMin,
    theme: 'striped',
    styles: { fontSize: 7, cellPadding: 1.8, textColor: SLATE_DARK },
    headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: BG_ALT },
    didParseCell: (dataCell) => {
      if (dataCell.row.index === bodyMin.length - 1) {
        dataCell.cell.styles.fontStyle = 'bold';
        dataCell.cell.styles.fillColor = [224, 231, 255];
        dataCell.cell.styles.textColor = NAVY_COLOR;
      }
    },
    margin: { left: 14, right: 14 },
  });

  const tableMinEnd = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
  y = tableMinEnd.finalY + 5;

  // Tabela 2: Consolidado Geral do Evento (todas as categorias efetivadas, deduplicadas)
  const itens = qData?.tabela ?? [];
  const totalDiretos = itens.reduce((s, r) => s + r.inscritos_diretos, 0);
  const totalApoio = itens.reduce((s, r) => s + r.redistribuidos_apoio, 0);
  const totalGeral = itens.reduce((s, r) => s + r.total_consolidado, 0);
  const totalCredenciados = itens.reduce((s, r) => s + r.confirmados, 0);
  const totalPresentes = itens.reduce((s, r) => s + r.presentes_plenaria, 0);

  const bodyQuorum = itens.map(item => {
    const percTotal = totalGeral > 0 ? ((item.total_consolidado / totalGeral) * 100).toFixed(1) + '%' : '0%';
    return [
      item.categoria,
      fmtNum(item.inscritos_diretos),
      item.redistribuidos_apoio > 0 ? `+${fmtNum(item.redistribuidos_apoio)}` : '—',
      fmtNum(item.total_consolidado),
      percTotal,
      fmtNum(item.confirmados),
      fmtNum(item.presentes_plenaria),
    ];
  });

  bodyQuorum.push([
    'TOTAL GERAL DE PARTICIPANTES ÚNICOS',
    fmtNum(totalDiretos),
    fmtNum(totalApoio),
    fmtNum(totalGeral),
    '100.0%',
    fmtNum(totalCredenciados),
    fmtNum(totalPresentes),
  ]);

  autoTable(doc, {
    startY: y,
    head: [[
      'Categoria Consolidada do Evento',
      'Insc. Diretas',
      'Apoio Excl.',
      'Total Único',
      '% Evento',
      'Credenciados',
      'Pres. Plen.',
    ]],
    body: bodyQuorum,
    theme: 'striped',
    styles: { fontSize: 7, cellPadding: 1.8, textColor: SLATE_DARK },
    headStyles: { fillColor: [30, 58, 95], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: BG_ALT },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold' },
      1: { cellWidth: 20, halign: 'right' },
      2: { cellWidth: 20, halign: 'right' },
      3: { cellWidth: 20, halign: 'right', fontStyle: 'bold' },
      4: { cellWidth: 18, halign: 'right' },
      5: { cellWidth: 22, halign: 'right' },
      6: { cellWidth: 20, halign: 'right' },
    },
    didParseCell: (dataCell) => {
      if (dataCell.row.index === bodyQuorum.length - 1) {
        dataCell.cell.styles.fontStyle = 'bold';
        dataCell.cell.styles.fillColor = [224, 231, 255];
        dataCell.cell.styles.textColor = NAVY_COLOR;
      }
    },
    margin: { left: 14, right: 14 },
  });

  const lastTable = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
  y = lastTable.finalY + 3;

  const dupsDedup = qData?.total_duplicidades_deduplicadas ?? 0;
  const pendDesc = qData?.total_pendentes_desconsiderados ?? 0;
  const divsCount = qData?.divergencias_cadastrais?.length ?? 0;

  y = desenharNotaMetodologica(
    doc,
    y,
    `* Critério Institucional Unificado: Quórum ministerial composto exclusivamente por 3 categorias oficiais (PASTOR PRESIDENTE, PASTOR AUXILIAR — incluindo Evangelistas enquadrados nessa categoria — e PASTOR JUBILADO), considerando somente inscrições efetivadas (pagas, isentas ou com desconto integral) e desconsiderando pendentes (${fmtNum(pendDesc)}) e canceladas. Identidades ministeriais com múltiplos registros efetivados foram deduplicadas logicamente (${fmtNum(dupsDedup)} registro(s) excedente(s) consolidado(s) sem exclusão física), unificando credenciamento e presenças por plenária. Integrantes não ministeriais da Equipe de Apoio não compõem o quórum ministerial. Divergências cadastrais sinalizadas para conferência da Secretaria: ${fmtNum(divsCount)}. Este demonstrativo apresenta contagem fática de efetivados, credenciados e presentes, sem presumir elegibilidade estatutária para votação.`
  );

  return y + 3;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SEÇÃO: PRESENÇA, FREQUÊNCIA & SESSÕES DE PLENÁRIA
// ═══════════════════════════════════════════════════════════════════════════════
function renderizarPresencaPlenarias(doc: jsPDF, data: DashboardExecutivoData, startY: number): number {
  let y = desenharTituloSecao(doc, startY, '3. PARTICIPAÇÃO E FREQUÊNCIA EM PLENÁRIAS', 'Controle oficial de presenças por sessão plenária e por supervisão regional.');

  // Tabela 3.1: Frequência por Sessão Plenária
  if (data.frequencia_por_plenaria && data.frequencia_por_plenaria.length > 0) {
    const bodyPlen = data.frequencia_por_plenaria.map(p => {
      const perc = data.cards.inscritos > 0 ? ((p.presentes / data.cards.inscritos) * 100).toFixed(1) + '%' : '—';
      const percCred = data.cards.credenciados > 0 ? ((p.presentes / data.cards.credenciados) * 100).toFixed(1) + '%' : '—';
      return [p.label, fmtDataBR(p.data), fmtNum(p.presentes), perc, percCred];
    });

    autoTable(doc, {
      startY: y,
      head: [['Sessão Plenária', 'Data', 'Presentes Auditados', '% s/ Inscritos', '% s/ Confirmados']],
      body: bodyPlen,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.8, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 42, fontStyle: 'bold' },
        1: { cellWidth: 35, halign: 'center' },
        2: { cellWidth: 35, halign: 'right' },
        3: { cellWidth: 35, halign: 'right' },
        4: { cellWidth: 35, halign: 'right' },
      },
      margin: { left: 14, right: 14 },
    });

    const t1 = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
    y = t1.finalY + 4;
  }

  // Tabela 3.2: Frequência Resumida por Supervisão (Top Regiões)
  if (data.por_supervisao && data.por_supervisao.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...NAVY_COLOR);
    doc.text('Presença Consolidada por Supervisão Regional:', 14, y);
    y += 2.5;

    const bodySup = data.por_supervisao.map(s => {
      const percPresenca = s.inscritos > 0 ? ((s.credenciados / s.inscritos) * 100).toFixed(1) + '%' : '—';
      const freq = s.frequencia_media != null ? `${s.frequencia_media}%` : '—';
      return [s.nome, fmtNum(s.inscritos), fmtNum(s.credenciados), percPresenca, freq];
    });

    autoTable(doc, {
      startY: y,
      head: [['Supervisão Regional', 'Inscritos', 'Confirmados', '% Comparecimento', 'Freq. Média']],
      body: bodySup,
      theme: 'striped',
      styles: { fontSize: 6.8, cellPadding: 1.5, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: BG_ALT },
      columnStyles: {
        0: { cellWidth: 70, fontStyle: 'bold' },
        1: { cellWidth: 28, halign: 'right' },
        2: { cellWidth: 28, halign: 'right' },
        3: { cellWidth: 28, halign: 'right' },
        4: { cellWidth: 28, halign: 'right' },
      },
      margin: { left: 14, right: 14 },
    });

    const t2 = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
    y = t2.finalY + 3;
  }

  y = desenharNotaMetodologica(
    doc,
    y,
    '* Frequência em Plenárias: Registros capturados exclusivamente nos pontos de controle de plenária oficial do evento. Registros históricos sem indicação de setor são preservados como "Não especificado (Legado)".'
  );

  return y + 3;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SEÇÃO: ALIMENTAÇÃO & REFEITÓRIO
// ═══════════════════════════════════════════════════════════════════════════════
function renderizarAlimentacao(doc: jsPDF, data: DashboardExecutivoData, startY: number): number {
  let y = desenharTituloSecao(doc, startY, '4. CONTROLE DE ALIMENTAÇÃO E REFEITÓRIO', 'Consumo oficial de refeições apurado no banco de dados operacional.');

  const kpisAlim: KpiItem[] = [
    { label: 'Refeições Servidas', value: fmtNum(data.cards.refeicoes_consumidas), highlight: true },
    { label: 'Inscritos com Direito', value: fmtNum(data.relatorio_alimentacao?.indicadores.total_inscritos_com_alimentacao || data.cards.inscritos) },
    { label: 'Previsão de Refeições', value: fmtNum(data.relatorio_alimentacao?.indicadores.refeicoes_previstas || data.cards.refeicoes_total) },
    { label: 'Saldo Restante', value: fmtNum(data.relatorio_alimentacao?.indicadores.saldo_restante || 0) },
  ];

  y = desenharKpiGrid(doc, y, kpisAlim);

  // Tabela: Consumo por Dia
  if (data.refeitorio_por_dia && data.refeitorio_por_dia.length > 0) {
    const totalConsumo = data.refeitorio_por_dia.reduce((s, d) => s + d.total, 0);
    const bodyDias = data.refeitorio_por_dia.map(d => {
      const perc = totalConsumo > 0 ? ((d.total / totalConsumo) * 100).toFixed(1) + '%' : '—';
      return [fmtDataBR(d.data), fmtNum(d.total), perc];
    });

    bodyDias.push(['TOTAL DE REFEIÇÕES DEBITADAS', fmtNum(totalConsumo), '100.0%']);

    autoTable(doc, {
      startY: y,
      head: [['Data do Serviço', 'Refeições Servidas', '% do Consumo Total']],
      body: bodyDias,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.8, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 70, fontStyle: 'bold' },
        1: { cellWidth: 56, halign: 'right' },
        2: { cellWidth: 56, halign: 'right' },
      },
      didParseCell: (dataCell) => {
        if (dataCell.row.index === bodyDias.length - 1) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [254, 243, 199];
          dataCell.cell.styles.textColor = [146, 64, 14];
        }
      },
      margin: { left: 14, right: 14 },
    });

    const tDia = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
    y = tDia.finalY + 3;
  }

  y = desenharNotaMetodologica(
    doc,
    y,
    '* Fonte Oficial: Registros apurados a partir dos débitos em evento_refeicoes_consumo. Restaurantes/pontos legados sem local_id são classificados estritamente como "Não especificado (Legado)", garantindo soma exata sem duplicidade.'
  );

  return y + 3;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SEÇÃO: HOSPEDAGEM & ALOJAMENTOS
// ═══════════════════════════════════════════════════════════════════════════════
function renderizarHospedagem(doc: jsPDF, data: DashboardExecutivoData, startY: number): number {
  let y = desenharTituloSecao(doc, startY, '5. HOSPEDAGEM E OCUPAÇÃO DE ALOJAMENTOS', 'Mapa de ocupação de leitos nos pavilhões da Convenção.');

  const totalOcupadas = data.hospedagem.confirmados + data.hospedagem.checkin_realizado;
  const taxaGeral = data.hospedagem.capacidade_total > 0
    ? ((totalOcupadas / data.hospedagem.capacidade_total) * 100).toFixed(1) + '%'
    : '—';

  const kpisHosp: KpiItem[] = [
    { label: 'Capacidade Total', value: fmtNum(data.hospedagem.capacidade_total), sub: 'Leitos homologados' },
    { label: 'Leitos Alocados', value: fmtNum(totalOcupadas), sub: 'Confirmados + Check-in', highlight: true },
    { label: 'Check-in Alojamento', value: fmtNum(data.hospedagem.checkin_realizado), sub: 'Entrada registrada' },
    { label: 'Vagas Livres', value: fmtNum(Math.max(0, data.hospedagem.capacidade_total - totalOcupadas)), sub: 'Saldo disponível' },
    { label: 'Taxa Ocupação', value: taxaGeral, sub: 'Percentual global', highlight: true },
  ];

  y = desenharKpiGrid(doc, y, kpisHosp);

  if (data.hospedagem.por_alojamento && data.hospedagem.por_alojamento.length > 0) {
    const bodyAloj = data.hospedagem.por_alojamento.map(a => [
      a.nome,
      a.grupo_permitido || a.publico || 'Geral',
      fmtNum(a.total_vagas),
      fmtNum(a.ocupadas),
      fmtNum(a.checkins),
      fmtNum(a.vagas_restantes),
      `${a.taxa_ocupacao}%`,
    ]);

    // Totalizador
    const somas = data.hospedagem.por_alojamento.reduce(
      (acc, cur) => {
        acc.vagas += cur.total_vagas;
        acc.ocup += cur.ocupadas;
        acc.ck += cur.checkins;
        acc.livres += cur.vagas_restantes;
        return acc;
      },
      { vagas: 0, ocup: 0, ck: 0, livres: 0 }
    );
    const taxaTotal = somas.vagas > 0 ? ((somas.ocup / somas.vagas) * 100).toFixed(1) + '%' : '—';

    bodyAloj.push([
      'TOTAL CONSOLIDADO',
      'Todos os pavilhões',
      fmtNum(somas.vagas),
      fmtNum(somas.ocup),
      fmtNum(somas.ck),
      fmtNum(somas.livres),
      taxaTotal,
    ]);

    autoTable(doc, {
      startY: y,
      head: [['Pavilhão / Alojamento', 'Público Destinado', 'Vagas', 'Alocados', 'Check-ins', 'Livres', 'Ocupação']],
      body: bodyAloj,
      theme: 'striped',
      styles: { fontSize: 6.8, cellPadding: 1.8, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: BG_ALT },
      columnStyles: {
        0: { cellWidth: 44, fontStyle: 'bold' },
        1: { cellWidth: 44 },
        2: { cellWidth: 18, halign: 'right' },
        3: { cellWidth: 18, halign: 'right' },
        4: { cellWidth: 18, halign: 'right' },
        5: { cellWidth: 18, halign: 'right' },
        6: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (dataCell) => {
        if (dataCell.row.index === bodyAloj.length - 1) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [224, 231, 255];
          dataCell.cell.styles.textColor = NAVY_COLOR;
        }
      },
      margin: { left: 14, right: 14 },
    });

    const tHosp = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
    y = tHosp.finalY + 3;
  }

  return y + 3;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SEÇÃO: FINANCEIRO & ARRECADAÇÃO
// ═══════════════════════════════════════════════════════════════════════════════
function renderizarFinanceiro(
  doc: jsPDF,
  data: DashboardExecutivoData,
  startY: number,
  tituloCabecalho?: string
): number {
  let y = desenharTituloSecao(doc, startY, '6. DEMONSTRATIVO FINANCEIRO E ARRECADAÇÃO', 'Consolidação de receitas de inscrições e meios de liquidação homologados.');

  const totalArrecadado = data.financeiro?.total_arrecadado ?? 0;
  const totalPagos = data.financeiro?.total_pagos ?? data.cards.pagos;
  const totalIsentos = data.financeiro?.total_isentos ?? 0;
  const ticketMedio = totalPagos > 0 ? totalArrecadado / totalPagos : 0;

  const kpisFin: KpiItem[] = [
    { label: 'Receita Total', value: fmtMoeda(totalArrecadado), sub: 'Inscrições pagas', highlight: true },
    { label: 'Inscrições Pagas', value: fmtNum(totalPagos), sub: 'Liquidadas' },
    { label: 'Isenções Oficiais', value: fmtNum(totalIsentos), sub: 'Jubilados / Viúvas / Apoio' },
    { label: 'Ticket Médio', value: fmtMoeda(ticketMedio), sub: 'Média por pagante' },
  ];

  y = desenharKpiGrid(doc, y, kpisFin);

  const det = data.financeiro?.consolidado_detalhado;
  if (det) {
    const kpisOrigem: KpiItem[] = [
      {
        label: 'Arrecadação ASAAS',
        value: fmtMoeda(det.asaas.subtotal.total),
        sub: `${fmtNum(det.asaas.subtotal.count)} individuais e lotes`,
      },
      {
        label: 'Arrecadação Balcão',
        value: fmtMoeda(det.balcao.subtotal.total),
        sub: `${fmtNum(det.balcao.subtotal.count)} recebimentos presenciais`,
      },
      {
        label: 'Balcão sem Sessão de Caixa',
        value: fmtMoeda(det.balcao.sem_caixa.total),
        sub: `${fmtNum(det.balcao.sem_caixa.count)} reg. (já integra o subtotal Balcão)`,
      },
    ];
    y = desenharKpiGrid(doc, y, kpisOrigem);

    const fmtPerc = (v: number) => (totalArrecadado > 0 ? ((v / totalArrecadado) * 100).toFixed(2) + '%' : '—');
    const rowItem = (label: string, item: { count: number; total: number }) => [
      label,
      fmtNum(item.count),
      fmtMoeda(item.total),
      fmtPerc(item.total),
    ];

    const headerRows = new Set<number>();
    const subtotalRows = new Set<number>();
    const bodyDet: string[][] = [];

    const pushGroup = (titulo: string, itens: Array<[string, { count: number; total: number }]>, subLabel: string, subItem: { count: number; total: number }) => {
      headerRows.add(bodyDet.length);
      bodyDet.push([titulo, '', '', '']);
      for (const [lbl, it] of itens) {
        bodyDet.push(rowItem(lbl, it));
      }
      subtotalRows.add(bodyDet.length);
      bodyDet.push(rowItem(subLabel, subItem));
    };

    pushGroup(
      '1. ARRECADAÇÃO VIA ASAAS',
      [
        ['PIX ASAAS — inscrição online', det.asaas.pix_online],
        ['PIX ASAAS — inscrição no balcão', det.asaas.pix_balcao],
        ['Cartão de crédito online ASAAS', det.asaas.cartao_online],
        ['Lotes liquidados via ASAAS', det.asaas.lotes_asaas],
      ],
      'Subtotal ASAAS (Individuais e Lotes)',
      det.asaas.subtotal,
    );

    pushGroup(
      '2. ARRECADAÇÃO PRESENCIAL — BALCÃO',
      [
        ['PIX vinculado ao caixa', det.balcao.pix_caixa],
        ['Cartão via maquineta', det.balcao.cartao_maquineta],
        ['Cartão de débito', det.balcao.cartao_debito],
        ['Dinheiro em espécie', det.balcao.dinheiro],
        ['Balcão sem sessão de caixa (operador identificado)', det.balcao.sem_caixa],
      ],
      'Subtotal Balcão',
      det.balcao.subtotal,
    );

    if (det.nao_identificado && det.nao_identificado.subtotal.count > 0) {
      pushGroup(
        '3. ORIGEM NÃO IDENTIFICADA',
        [
          ['Inscrições individuais sem vínculo', det.nao_identificado.individuais],
          ['Lotes pagos sem vínculo ASAAS/caixa', det.nao_identificado.lotes_sem_vinculo],
        ],
        'Subtotal origem não identificada',
        det.nao_identificado.subtotal,
      );
    }

    bodyDet.push(['TOTAL GERAL ARRECADADO', fmtNum(totalPagos), fmtMoeda(totalArrecadado), '100.00%']);

    autoTable(doc, {
      startY: y,
      head: [['Meio de Pagamento / Modalidade', 'Quantidade', 'Valor Total Arrecadado', '% da Receita']],
      body: bodyDet,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.6, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 82 },
        1: { cellWidth: 28, halign: 'right' },
        2: { cellWidth: 42, halign: 'right' },
        3: { cellWidth: 30, halign: 'right' },
      },
      didParseCell: (dataCell) => {
        const idx = dataCell.row.index;
        if (headerRows.has(idx)) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [239, 246, 255];
          dataCell.cell.styles.textColor = NAVY_COLOR;
        } else if (subtotalRows.has(idx)) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [241, 245, 249];
        } else if (idx === bodyDet.length - 1) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [220, 252, 231];
          dataCell.cell.styles.textColor = [22, 101, 52];
        }
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
  } else if (data.financeiro?.formas_pagamento && data.financeiro.formas_pagamento.length > 0) {
    const bodyFormas = data.financeiro.formas_pagamento.map(f => {
      const perc = totalArrecadado > 0 ? ((f.total / totalArrecadado) * 100).toFixed(1) + '%' : '—';
      const labelForma = {
        pix: 'PIX (Instantâneo)',
        dinheiro: 'Dinheiro em Espécie (Caixas Balcão)',
        cartao: 'Cartão de Débito / Crédito',
        credito: 'Cartão de Crédito',
        debito: 'Cartão de Débito',
        isento: 'Isenção Regulamentar (R$ 0,00)',
        nao_informado: 'Lote / Balcão Convencional',
      }[f.forma.toLowerCase()] || f.forma.toUpperCase();

      return [labelForma, fmtNum(f.count), fmtMoeda(f.total), perc];
    });

    bodyFormas.push(['TOTAL GERAL ARRECADADO', fmtNum(totalPagos), fmtMoeda(totalArrecadado), '100.0%']);

    autoTable(doc, {
      startY: y,
      head: [['Meio de Pagamento / Modalidade', 'Quantidade', 'Valor Total Arrecadado', '% da Receita']],
      body: bodyFormas,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.8, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 70, fontStyle: 'bold' },
        1: { cellWidth: 32, halign: 'right' },
        2: { cellWidth: 44, halign: 'right' },
        3: { cellWidth: 36, halign: 'right' },
      },
      didParseCell: (dataCell) => {
        if (dataCell.row.index === bodyFormas.length - 1) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [220, 252, 231];
          dataCell.cell.styles.textColor = [22, 101, 52];
        }
      },
      margin: { left: 14, right: 14 },
    });

    const tFin = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
    y = tFin.finalY + 3;
  }

  // ── SUBSEÇÃO: ARRECADAÇÃO POR TIPO DE INSCRIÇÃO ──────────────────────────
  const porTipo = data.financeiro?.arrecadacao_por_tipo;
  if (porTipo && porTipo.categorias.length > 0) {
    if (y > 175) {
      doc.addPage();
      desenharCabecalhoOficial(
        doc,
        data,
        tituloCabecalho || 'Relatório Temático — Demonstrativo Financeiro e Arrecadação'
      );
      y = 49;
    }

    y = desenharTituloSecao(
      doc,
      y,
      '6.1 ARRECADAÇÃO POR TIPO DE INSCRIÇÃO',
      'Distribuição integral das receitas individuais e de lotes liquidados por categoria, sem duplicidades ou rateios arbitrários.'
    );

    const bodyTipos: string[][] = porTipo.categorias.map(c => [
      c.tipo_inscricao,
      fmtNum(c.total_pagas),
      fmtMoeda(c.arrecadacao_individual),
      fmtMoeda(c.arrecadacao_lotes),
      fmtMoeda(c.arrecadacao_total),
      `${c.percentual.toFixed(2)}%`,
    ]);

    let saldoNaoIndRowIdx = -1;
    if (porTipo.saldo_lotes_nao_individualizado > 0) {
      saldoNaoIndRowIdx = bodyTipos.length;
      const percSaldo = totalArrecadado > 0
        ? ((porTipo.saldo_lotes_nao_individualizado / totalArrecadado) * 100).toFixed(2) + '%'
        : '0.00%';
      bodyTipos.push([
        `Saldo de lotes não individualizado (${porTipo.lotes_nao_individualizados_ids.length} lote(s))`,
        '—',
        fmtMoeda(0),
        fmtMoeda(porTipo.saldo_lotes_nao_individualizado),
        fmtMoeda(porTipo.saldo_lotes_nao_individualizado),
        percSaldo,
      ]);
    }

    bodyTipos.push([
      'TOTAL GERAL',
      fmtNum(porTipo.total_pagas),
      fmtMoeda(porTipo.total_arrecadacao_individual),
      fmtMoeda(porTipo.total_arrecadacao_lotes),
      fmtMoeda(porTipo.total_arrecadacao_geral),
      totalArrecadado > 0 ? '100.00%' : '0.00%',
    ]);

    autoTable(doc, {
      startY: y,
      head: [['Tipo de Inscrição', 'Pagas', 'Arrec. Individual', 'Arrec. em Lotes', 'Arrec. Total', '% Total']],
      body: bodyTipos,
      theme: 'grid',
      styles: { fontSize: 6.8, cellPadding: 1.5, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 62, fontStyle: 'bold' },
        1: { cellWidth: 18, halign: 'right' },
        2: { cellWidth: 28, halign: 'right' },
        3: { cellWidth: 26, halign: 'right' },
        4: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
        5: { cellWidth: 20, halign: 'right' },
      },
      didParseCell: (dataCell) => {
        const idx = dataCell.row.index;
        if (idx === saldoNaoIndRowIdx) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [254, 243, 199];
          dataCell.cell.styles.textColor = [146, 64, 14];
        } else if (idx === bodyTipos.length - 1) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [220, 252, 231];
          dataCell.cell.styles.textColor = [22, 101, 52];
        }
      },
      margin: { left: 14, right: 14 },
    });

    const tTipos = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable;
    y = tTipos.finalY + 3;

    const difCentavos = porTipo.diferenca_centavos ?? Math.round((porTipo.total_arrecadacao_geral - totalArrecadado) * 100);
    if (porTipo.reconciliado_em_centavos && difCentavos === 0) {
      y = desenharNotaMetodologica(
        doc,
        y,
        '* Reconciliação validada em centavos: a soma da Arrecadação por Tipo de Inscrição coincide exatamente com o Total Arrecadado do cabeçalho e do Demonstrativo Financeiro (diferença R$ 0,00).'
      );
    } else {
      y = desenharNotaMetodologica(
        doc,
        y,
        `* ALERTA DE RECONCILIAÇÃO: divergência detectada de ${fmtMoeda(difCentavos / 100)} entre a soma por Tipo de Inscrição (${fmtMoeda(porTipo.total_arrecadacao_geral)}) e o Total Arrecadado (${fmtMoeda(totalArrecadado)}). Nenhuma compensação artificial foi aplicada.`
      );
    }
  }

  y = desenharNotaMetodologica(
    doc,
    y,
    '* Conformidade Financeira: Demonstrativo apurado a partir dos valores efetivamente pagos e comprovados nas contas oficiais e sessões de caixa do evento. Inscrições isentas de pastores jubilados, viúvas e equipes de apoio estão computadas com custo R$ 0,00.'
  );

  // ── SEÇÃO INDEPENDENTE 6.2: DESCONTOS DO EVENTO ──────────────────────────
  const descEv = data.financeiro?.descontos_evento;
  if (descEv) {
    y = renderizarDescontosEvento(
      doc,
      data,
      descEv,
      tituloCabecalho || 'Relatório Temático — Demonstrativo Financeiro e Arrecadação'
    );
  }

  return y + 3;
}

function desenharSubtituloSecao(doc: jsPDF, y: number, titulo: string): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY_COLOR);
  doc.text(titulo, 14, y);
  doc.setDrawColor(...GOLD_COLOR);
  doc.setLineWidth(0.35);
  doc.line(14, y + 1.2, 85, y + 1.2);
  return y + 4.5;
}

function fmtDataCurtaBelem(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Belem' });
}

function renderizarDescontosEvento(
  doc: jsPDF,
  data: DashboardExecutivoData,
  descEv: DescontosEventoResumo,
  tituloCabecalho: string
): number {
  const novaPagina = () => {
    doc.addPage();
    desenharCabecalhoOficial(doc, data, tituloCabecalho);
    return 49;
  };

  const garantirEspaco = (curY: number, necessario: number): number => {
    if (curY + necessario > 272) return novaPagina();
    return curY;
  };

  const autoTableComCabecalho = (opts: Parameters<typeof autoTable>[1]): number => {
    autoTable(doc, {
      rowPageBreak: 'avoid',
      ...opts,
      margin: { top: 49, bottom: 18, left: 14, right: 14 },
      didDrawPage: (hookData) => {
        if (hookData.pageNumber > 1) {
          desenharCabecalhoOficial(doc, data, tituloCabecalho);
        }
      },
    });
    return (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4.5;
  };

  let y = novaPagina();
  y = desenharTituloSecao(
    doc,
    y,
    '6.2 DESCONTOS DO EVENTO',
    'Auditoria consolidada de descontos automáticos (Campos Missionários), autorizações do supervisor, isenções e reconciliação financeira.'
  );

  // ── 6.2.1 RESUMO GERAL DOS DESCONTOS ─────────────────────────────────────
  y = desenharSubtituloSecao(doc, y, '6.2.1 Resumo Geral dos Descontos');
  const r = descEv.resumo;

  y = desenharKpiGrid(doc, y, [
    {
      label: 'Descontos Oficiais',
      value: fmtMoeda(r.total_descontos_oficiais.total),
      sub: `${fmtNum(r.total_descontos_oficiais.beneficiarios_unicos)} beneficiários únicos`,
      highlight: true,
    },
    {
      label: 'Automáticos (CM)',
      value: fmtMoeda(r.descontos_automaticos_cm.total),
      sub: `${fmtNum(r.descontos_automaticos_cm.beneficiarios)} benef. (${r.descontos_automaticos_cm.pagas_count} pag. / ${r.descontos_automaticos_cm.isentas_count} isent.)`,
    },
    {
      label: 'Manuais (Parcial + 100%)',
      value: fmtMoeda(r.descontos_manuais_parciais.total + r.descontos_manuais_integrais.total),
      sub: `${fmtNum(r.descontos_manuais_parciais.beneficiarios)} parciais · ${fmtNum(r.descontos_manuais_integrais.beneficiarios)} integrais`,
    },
    {
      label: 'Renúncia Financeira Total',
      value: fmtMoeda(r.renuncia_financeira_total.total),
      sub: `${fmtNum(r.renuncia_financeira_total.beneficiarios_unicos)} benef. (incl. isenções diretas)`,
    },
  ]);

  const bodyResumo: string[][] = [
    [
      'Descontos automáticos dos Campos Missionários',
      fmtNum(r.descontos_automaticos_cm.beneficiarios),
      fmtMoeda(r.descontos_automaticos_cm.total),
    ],
    [
      'Descontos manuais parciais (Supervisor)',
      fmtNum(r.descontos_manuais_parciais.beneficiarios),
      fmtMoeda(r.descontos_manuais_parciais.total),
    ],
    [
      'Descontos manuais integrais — 100% (Supervisor)',
      fmtNum(r.descontos_manuais_integrais.beneficiarios),
      fmtMoeda(r.descontos_manuais_integrais.total),
    ],
    [
      'TOTAL DE DESCONTOS OFICIALMENTE CONCEDIDOS',
      `${fmtNum(r.total_descontos_oficiais.beneficiarios_unicos)} únicos`,
      fmtMoeda(r.total_descontos_oficiais.total),
    ],
    [
      'Isenções diretas sem autorização vinculada (em separado)',
      fmtNum(r.isencoes_diretas_sem_autorizacao.beneficiarios),
      fmtMoeda(r.isencoes_diretas_sem_autorizacao.total),
    ],
    [
      'TOTAL DA RENÚNCIA FINANCEIRA EM CATEGORIAS PAGANTES',
      `${fmtNum(r.renuncia_financeira_total.beneficiarios_unicos)} únicos`,
      fmtMoeda(r.renuncia_financeira_total.total),
    ],
  ];

  y = autoTableComCabecalho({
    startY: y,
    head: [['Componente de Desconto / Renúncia', 'Beneficiários', 'Valor Total']],
    body: bodyResumo,
    theme: 'grid',
    styles: { fontSize: 6.8, cellPadding: 1.5, textColor: SLATE_DARK },
    headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 112 },
      1: { cellWidth: 32, halign: 'right' },
      2: { cellWidth: 38, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (cellData) => {
      if (cellData.row.index === 3) {
        cellData.cell.styles.fontStyle = 'bold';
        cellData.cell.styles.fillColor = [241, 245, 249];
      } else if (cellData.row.index === 5) {
        cellData.cell.styles.fontStyle = 'bold';
        cellData.cell.styles.fillColor = [220, 252, 231];
        cellData.cell.styles.textColor = [22, 101, 52];
      }
    },
  });

  // ── 6.2.2 DESCONTOS POR TIPO DE INSCRIÇÃO ────────────────────────────────
  if (descEv.por_tipo.length > 0) {
    y = garantirEspaco(y, 48);
    y = desenharSubtituloSecao(doc, y, '6.2.2 Descontos por Tipo de Inscrição');
    const bodyPorTipo: string[][] = descEv.por_tipo.map(t => [
      t.tipo_inscricao,
      fmtNum(t.beneficiarios_unicos),
      fmtMoeda(t.desconto_automatico),
      fmtMoeda(t.manual_parcial),
      fmtMoeda(t.manual_integral),
      fmtMoeda(t.total_descontos),
    ]);
    bodyPorTipo.push([
      'TOTAL DESCONTOS OFICIAIS',
      fmtNum(r.total_descontos_oficiais.beneficiarios_unicos),
      fmtMoeda(r.descontos_automaticos_cm.total),
      fmtMoeda(r.descontos_manuais_parciais.total),
      fmtMoeda(r.descontos_manuais_integrais.total),
      fmtMoeda(r.total_descontos_oficiais.total),
    ]);

    y = autoTableComCabecalho({
      startY: y,
      head: [['Tipo de Inscrição', 'Benef. Únicos', 'Desc. Automático', 'Manual Parcial', 'Manual Integral', 'Total']],
      body: bodyPorTipo,
      theme: 'grid',
      styles: { fontSize: 6.7, cellPadding: 1.4, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 60, fontStyle: 'bold' },
        1: { cellWidth: 20, halign: 'right' },
        2: { cellWidth: 26, halign: 'right' },
        3: { cellWidth: 25, halign: 'right' },
        4: { cellWidth: 25, halign: 'right' },
        5: { cellWidth: 26, halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (cellData) => {
        if (cellData.row.index === bodyPorTipo.length - 1) {
          cellData.cell.styles.fontStyle = 'bold';
          cellData.cell.styles.fillColor = [220, 252, 231];
          cellData.cell.styles.textColor = [22, 101, 52];
        }
      },
    });
  }

  // ── 6.2.4 DESCONTOS POR SUPERVISOR & 6.2.5 CONTROLE DE AUTORIZAÇÕES ─────
  // (Mantém sequência numérica estrita: 6.2.3 -> 6.2.4 -> 6.2.5 -> 6.2.6 -> 6.2.7)

  // ── 6.2.3 DESCONTOS POR CAMPO MISSIONÁRIO ────────────────────────────────
  if (descEv.por_campo_missionario.length > 0) {
    y = garantirEspaco(y, 45);
    y = desenharSubtituloSecao(doc, y, `6.2.3 Descontos por Campo Missionário (${descEv.por_campo_missionario.length} campos)`);
    const bodyCm: string[][] = descEv.por_campo_missionario.map(c => [
      c.campo_nome,
      fmtNum(c.beneficiarios_unicos),
      fmtMoeda(c.valor_bruto),
      fmtMoeda(c.desconto_automatico),
      fmtMoeda(c.valor_apos_desconto),
    ]);
    const totBrutoCm = descEv.por_campo_missionario.reduce((s, c) => s + c.valor_bruto, 0);
    const totAposCm = descEv.por_campo_missionario.reduce((s, c) => s + c.valor_apos_desconto, 0);
    bodyCm.push([
      'TOTAL CAMPOS MISSIONÁRIOS',
      fmtNum(r.descontos_automaticos_cm.beneficiarios),
      fmtMoeda(totBrutoCm),
      fmtMoeda(r.descontos_automaticos_cm.total),
      fmtMoeda(totAposCm),
    ]);

    y = autoTableComCabecalho({
      startY: y,
      head: [['Campo Missionário', 'Beneficiários', 'Valor Bruto', 'Desc. Automático', 'Valor Após Desconto']],
      body: bodyCm,
      theme: 'grid',
      styles: { fontSize: 6.4, cellPadding: 1.2, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 74 },
        1: { cellWidth: 22, halign: 'right' },
        2: { cellWidth: 28, halign: 'right' },
        3: { cellWidth: 29, halign: 'right', fontStyle: 'bold' },
        4: { cellWidth: 29, halign: 'right' },
      },
      didParseCell: (cellData) => {
        if (cellData.row.index === bodyCm.length - 1) {
          cellData.cell.styles.fontStyle = 'bold';
          cellData.cell.styles.fillColor = [220, 252, 231];
          cellData.cell.styles.textColor = [22, 101, 52];
        }
      },
    });
  }

  // ── 6.2.4 DESCONTOS POR SUPERVISOR ───────────────────────────────────────
  if (descEv.por_supervisor.length > 0) {
    y = garantirEspaco(y, 40);
    y = desenharSubtituloSecao(doc, y, '6.2.4 Descontos por Supervisor');
    const bodySup: string[][] = descEv.por_supervisor.map(s => [
      s.supervisor,
      fmtNum(s.utilizados),
      `${fmtNum(s.parciais_count)} (${fmtMoeda(s.parciais_total)})`,
      `${fmtNum(s.integrais_count)} (${fmtMoeda(s.integrais_total)})`,
      fmtMoeda(s.total),
    ]);
    bodySup.push([
      'TOTAL SUPERVISORES (UTILIZADOS)',
      fmtNum(descEv.controle_autorizacoes.utilizadas.count),
      `${fmtNum(r.descontos_manuais_parciais.beneficiarios)} (${fmtMoeda(r.descontos_manuais_parciais.total)})`,
      `${fmtNum(r.descontos_manuais_integrais.beneficiarios)} (${fmtMoeda(r.descontos_manuais_integrais.total)})`,
      fmtMoeda(r.descontos_manuais_parciais.total + r.descontos_manuais_integrais.total),
    ]);

    y = autoTableComCabecalho({
      startY: y,
      head: [['Supervisor Responsável', 'Concessões', 'Descontos Parciais', 'Descontos Integrais (100%)', 'Total Concedido']],
      body: bodySup,
      theme: 'grid',
      styles: { fontSize: 6.7, cellPadding: 1.4, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 62, fontStyle: 'bold' },
        1: { cellWidth: 22, halign: 'right' },
        2: { cellWidth: 34, halign: 'right' },
        3: { cellWidth: 36, halign: 'right' },
        4: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (cellData) => {
        if (cellData.row.index === bodySup.length - 1) {
          cellData.cell.styles.fontStyle = 'bold';
          cellData.cell.styles.fillColor = [220, 252, 231];
          cellData.cell.styles.textColor = [22, 101, 52];
        }
      },
    });
  }

  // ── 6.2.5 CONTROLE DE AUTORIZAÇÕES ───────────────────────────────────────
  y = garantirEspaco(y, 42);
  y = desenharSubtituloSecao(doc, y, '6.2.5 Controle de Autorizações');
  const ca = descEv.controle_autorizacoes;
  const bodyCtrl: string[][] = [
    ['Utilizadas (efetivadas nas inscrições)', fmtNum(ca.utilizadas.count), fmtMoeda(ca.utilizadas.total)],
    ['Autorizadas e não utilizadas (sem impacto financeiro)', fmtNum(ca.nao_utilizadas.count), fmtMoeda(ca.nao_utilizadas.total)],
    ['Canceladas', fmtNum(ca.canceladas.count), fmtMoeda(ca.canceladas.total)],
    ['Negadas', fmtNum(ca.negadas.count), fmtMoeda(ca.negadas.total)],
  ];
  if (ca.pendentes.count > 0) {
    bodyCtrl.push(['Pendentes de deliberação', fmtNum(ca.pendentes.count), fmtMoeda(ca.pendentes.total)]);
  }
  bodyCtrl.push(['TOTAL DE SOLICITAÇÕES REGISTRADAS', fmtNum(ca.total_solicitacoes), '—']);

  y = autoTableComCabecalho({
    startY: y,
    head: [['Situação da Autorização', 'Quantidade', 'Valor de Desconto']],
    body: bodyCtrl,
    theme: 'grid',
    styles: { fontSize: 6.7, cellPadding: 1.4, textColor: SLATE_DARK },
    headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 112 },
      1: { cellWidth: 32, halign: 'right' },
      2: { cellWidth: 38, halign: 'right' },
    },
    didParseCell: (cellData) => {
      if (cellData.row.index === 0) {
        cellData.cell.styles.fontStyle = 'bold';
      } else if (cellData.row.index === bodyCtrl.length - 1) {
        cellData.cell.styles.fontStyle = 'bold';
        cellData.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });

  // ── 6.2.6 ISENÇÕES ───────────────────────────────────────────────────────
  y = garantirEspaco(y, 46);
  y = desenharSubtituloSecao(doc, y, '6.2.6 Isenções');
  const is = descEv.isencoes;
  const bodyIsResumo: string[][] = [
    ['Isenções institucionais regulamentares (Jubilados / Viúvas / Esposas de Jubilados)', fmtNum(is.institucionais), fmtMoeda(0)],
    ['Equipe de Apoio (isenção operacional)', fmtNum(is.equipe_apoio), fmtMoeda(0)],
    ['Descontos integrais (100%) autorizados pelo supervisor', fmtNum(is.descontos_integrais_autorizados.count), fmtMoeda(is.descontos_integrais_autorizados.total)],
    ['Isenções diretas sem autorização vinculada', fmtNum(is.diretas_sem_autorizacao.count), fmtMoeda(is.diretas_sem_autorizacao.total)],
    ['TOTAL DE INSCRIÇÕES ISENTAS', fmtNum(is.total_isencoes), fmtMoeda(is.descontos_integrais_autorizados.total + is.diretas_sem_autorizacao.total)],
  ];

  y = autoTableComCabecalho({
    startY: y,
    head: [['Classificação das Isenções', 'Quantidade', 'Valor Dispensado']],
    body: bodyIsResumo,
    theme: 'grid',
    styles: { fontSize: 6.7, cellPadding: 1.4, textColor: SLATE_DARK },
    headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 112 },
      1: { cellWidth: 32, halign: 'right' },
      2: { cellWidth: 38, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (cellData) => {
      if (cellData.row.index === bodyIsResumo.length - 1) {
        cellData.cell.styles.fontStyle = 'bold';
        cellData.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });

  if (is.diretas_sem_autorizacao.itens.length > 0) {
    y = garantirEspaco(y, 42);
    y = desenharSubtituloSecao(
      doc,
      y,
      `Relação Nominal — Isenções Diretas sem Autorização Vinculada (${is.diretas_sem_autorizacao.count})`
    );
    const bodyNom: string[][] = is.diretas_sem_autorizacao.itens.map((it, idx) => [
      String(idx + 1),
      it.nome_inscrito,
      it.categoria,
      it.operador,
      fmtDataCurtaBelem(it.data),
      fmtMoeda(it.valor_original),
    ]);
    bodyNom.push([
      '',
      'TOTAL ISENÇÕES DIRETAS SEM AUTORIZAÇÃO VINCULADA',
      '',
      '',
      '',
      fmtMoeda(is.diretas_sem_autorizacao.total),
    ]);

    y = autoTableComCabecalho({
      startY: y,
      head: [['#', 'Beneficiário', 'Categoria', 'Operador', 'Data', 'Valor Original']],
      body: bodyNom,
      theme: 'grid',
      styles: { fontSize: 6.2, cellPadding: 1.2, textColor: SLATE_DARK },
      headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 8, halign: 'right' },
        1: { cellWidth: 50 },
        2: { cellWidth: 44 },
        3: { cellWidth: 38 },
        4: { cellWidth: 18, halign: 'center' },
        5: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (cellData) => {
        if (cellData.row.index === bodyNom.length - 1) {
          cellData.cell.styles.fontStyle = 'bold';
          cellData.cell.styles.fillColor = [254, 243, 199];
          cellData.cell.styles.textColor = [146, 64, 14];
        }
      },
    });

    y = garantirEspaco(y, 14);
    y = desenharNotaMetodologica(
      doc,
      y,
      '* Nota Informativa: A relação acima discrimina registros efetivados como isentos em categorias pagantes sem registro vinculado em evento_desconto_autorizacoes (majoritariamente anteriores à ativação obrigatória do fluxo de autorizações), apresentada para fins de transparência e rastreabilidade contábil, sem presunção de irregularidade.'
    );
  }

  // ── 6.2.7 RECONCILIAÇÃO FINANCEIRA (INSCRIÇÕES PAGAS) ────────────────────
  y = garantirEspaco(y, 52);
  y = desenharSubtituloSecao(doc, y, '6.2.7 Reconciliação Financeira (Inscrições Pagas)');
  const rec = descEv.reconciliacao_pagas;
  const bodyRec: string[][] = [
    [`Valor bruto de tabela das inscrições pagas (${fmtNum(rec.pagas)} inscrições)`, fmtMoeda(rec.valor_bruto_pagas)],
    ['(-) Descontos automáticos dos Campos Missionários (inscrições pagas)', `- ${fmtMoeda(rec.descontos_automaticos_pagas)}`],
    ['(-) Descontos manuais parciais autorizados (inscrições pagas)', `- ${fmtMoeda(rec.descontos_manuais_parciais)}`],
    ['(-) Outras diferenças financeiras (pagamentos parciais / parcelamentos)', `- ${fmtMoeda(rec.outras_diferencas_financeiras)}`],
    ['(=) ARRECADAÇÃO LÍQUIDA CONSOLIDADA (PAGAS)', fmtMoeda(rec.arrecadacao_liquida)],
  ];

  y = autoTableComCabecalho({
    startY: y,
    head: [['Componente de Reconciliação Contábil', 'Valor']],
    body: bodyRec,
    theme: 'grid',
    styles: { fontSize: 6.9, cellPadding: 1.5, textColor: SLATE_DARK },
    headStyles: { fillColor: NAVY_COLOR, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 136 },
      1: { cellWidth: 46, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (cellData) => {
      if (cellData.row.index === bodyRec.length - 1) {
        cellData.cell.styles.fontStyle = 'bold';
        cellData.cell.styles.fillColor = [220, 252, 231];
        cellData.cell.styles.textColor = [22, 101, 52];
      }
    },
  });

  y = garantirEspaco(y, 16);
  if (rec.reconciliado_em_centavos && rec.diferenca_centavos === 0) {
    y = desenharNotaMetodologica(
      doc,
      y,
      '* Reconciliação validada em centavos: Valor Bruto (-) Descontos Automáticos Pagas (-) Descontos Manuais Parciais (-) Outras Diferenças Financeiras = Arrecadação Líquida Consolidada (diferença R$ 0,00). Descontos integrais 100% e isenções diretas não são subtraídos novamente da arrecadação líquida.'
    );
  } else {
    y = desenharNotaMetodologica(
      doc,
      y,
      `* ALERTA DE RECONCILIAÇÃO: divergência detectada de ${fmtMoeda(rec.diferenca_centavos / 100)} na reconciliação das inscrições pagas. Nenhuma compensação artificial foi aplicada.`
    );
  }

  if (descEv.alertas.length > 0) {
    y = garantirEspaco(y, 12);
    y = desenharNotaMetodologica(doc, y, `* Alertas de Auditoria: ${descEv.alertas.join(' | ')}`);
  }

  return y;
}

// ═══════════════════════════════════════════════════════════════════════════════
// FUNÇÃO PRINCIPAL: GERADOR DO RELATÓRIO EXECUTIVO OFICIAL (PDF)
// ═══════════════════════════════════════════════════════════════════════════════
export async function gerarRelatorioExecutivoPDF(
  data: DashboardExecutivoData,
  tipo: TipoRelatorioExecutivo = 'completo'
): Promise<jsPDF> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const emissaoDataHora = new Date().toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  });

  // Título do Documento com base no Tipo
  const titulosPorTipo: Record<TipoRelatorioExecutivo, string> = {
    completo: 'Relatório Executivo Oficial Consolidado',
    resumo: 'Relatório Executivo — Síntese e Indicadores Gerais',
    inscricoes: 'Relatório Temático — Inscrições e Categorias Ministeriais',
    quorum_ministerial: 'Relatório Executivo de Quórum Ministerial',
    presenca: 'Relatório Temático — Participação e Frequência em Plenárias',
    alimentacao: 'Relatório Temático — Controle de Alimentação e Refeitório',
    hospedagem: 'Relatório Temático — Hospedagem e Pavilhões de Alojamento',
    financeiro: 'Relatório Temático — Demonstrativo Financeiro e Arrecadação',
  };

  const tituloPrincipal = titulosPorTipo[tipo] || 'Relatório Executivo Oficial';

  // Página 1: Cabeçalho
  desenharCabecalhoOficial(doc, data, tituloPrincipal);
  let y = 49;

  if (tipo === 'completo') {
    // 1. Resumo Executivo
    y = renderizarResumoExecutivo(doc, data, y);

    // 2. Inscrições (cabe na página 1 ou quebra de forma graciosa)
    if (y > 185) {
      doc.addPage();
      desenharCabecalhoOficial(doc, data, tituloPrincipal);
      y = 49;
    }
    y = renderizarInscricoes(doc, data, y);

    // 3. Presença em Plenárias (Página nova para garantir legibilidade dos mapas)
    doc.addPage();
    desenharCabecalhoOficial(doc, data, tituloPrincipal);
    y = 49;
    y = renderizarPresencaPlenarias(doc, data, y);

    // 4. Alimentação
    if (y > 180) {
      doc.addPage();
      desenharCabecalhoOficial(doc, data, tituloPrincipal);
      y = 49;
    }
    y = renderizarAlimentacao(doc, data, y);

    // 5. Hospedagem & 6. Financeiro
    doc.addPage();
    desenharCabecalhoOficial(doc, data, tituloPrincipal);
    y = 49;
    y = renderizarHospedagem(doc, data, y);

    if (y > 180) {
      doc.addPage();
      desenharCabecalhoOficial(doc, data, tituloPrincipal);
      y = 49;
    }
    y = renderizarFinanceiro(doc, data, y, tituloPrincipal);

  } else if (tipo === 'resumo') {
    y = renderizarResumoExecutivo(doc, data, y);
    y = renderizarInscricoes(doc, data, y);
  } else if (tipo === 'inscricoes') {
    y = renderizarInscricoes(doc, data, y);
  } else if (tipo === 'quorum_ministerial') {
    y = renderizarQuorumMinisterial(doc, data, y);
  } else if (tipo === 'presenca') {
    y = renderizarPresencaPlenarias(doc, data, y);
  } else if (tipo === 'alimentacao') {
    y = renderizarAlimentacao(doc, data, y);
  } else if (tipo === 'hospedagem') {
    y = renderizarHospedagem(doc, data, y);
  } else if (tipo === 'financeiro') {
    y = renderizarFinanceiro(doc, data, y, tituloPrincipal);
  }

  // Aplica rodapés e numeração contínua "Página X de Y"
  aplicarRodapesEPaginacao(doc, emissaoDataHora);

  return doc;
}
