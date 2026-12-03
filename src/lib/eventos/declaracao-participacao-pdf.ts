import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_COMIEADEPA_BASE64 } from '@/lib/logos-base64';

export interface DeclaracaoPlenariaItem {
  data: string;
  horario: string;
  local: string;
  sessao: string;
}

export interface DeclaracaoRefeicaoItem {
  data: string;
  horario: string;
  local: string;
  tipo: string;
}

export interface DeclaracaoHospedagemItem {
  alojamento: string;
  leito: string;
  checkin_at: string;
  checkout_at: string | null;
}

export interface DeclaracaoParticipacaoInput {
  nomeInscrito: string;
  cpf: string | null | undefined;
  eventoNome: string;
  eventoStatus?: string | null;
  dataInicio: string | null | undefined;
  dataFim: string | null | undefined;
  localEvento: string | null | undefined;
  dataEmissao?: Date;
  datasAvaliacao?: string[];
  plenarias?: DeclaracaoPlenariaItem[];
  refeicoes?: DeclaracaoRefeicaoItem[];
  hospedagens?: DeclaracaoHospedagemItem[];
  temAlimentacao?: boolean | null;
  refeicoesPrevistas?: number | null;
}

function formatarCpf(cpf?: string | null): string {
  const digits = String(cpf || '').replace(/\D/g, '');
  if (digits.length === 11) {
    return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  }
  return cpf ? String(cpf) : 'não informado';
}

function formatarDataBR(iso?: string | null): string {
  if (!iso) return 'data não informada';
  const raw = String(iso).slice(0, 10);
  const parts = raw.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return raw;
}

function formatarDataExtenso(date: Date): string {
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Belem',
  });
}

function fmtHoraBelem(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Belem', hour12: false });
}

function fmtDataBelem(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Belem' });
}

export function gerarDeclaracaoParticipacaoPDF(input: DeclaracaoParticipacaoInput): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 16;
  const maxWidth = pageW - margin * 2;
  const agora = input.dataEmissao ?? new Date();
  const hojeBelem = agora.toLocaleDateString('en-CA', { timeZone: 'America/Belem' });

  // Timbre oficial COMIEADEPA (mesmo padrão do Relatório Executivo)
  if (LOGO_COMIEADEPA_BASE64) {
    try {
      doc.addImage(LOGO_COMIEADEPA_BASE64, 'PNG', 14, 10, 14, 16);
    } catch {
      // continua sem imagem se houver falha
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(18, 59, 99);
  doc.text('COMIEADEPA', 105, 13, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Convenção Interestadual de Ministros e Igrejas Evangélicas Assembleia de Deus no Estado do Pará', 105, 17, { align: 'center' });
  doc.text('Sede Administrativa: Rodovia Mário Covas, 2500 - Coqueiro, Belém - PA · CNPJ: 04.760.047/0001-04', 105, 20.5, { align: 'center' });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(14, 28, 196, 28);

  // Título centralizado
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(18, 59, 99);
  doc.text('DECLARAÇÃO DE PARTICIPAÇÃO', pageW / 2, 42, { align: 'center' });

  // Texto principal com nome em negrito
  const nome = (input.nomeInscrito || '').trim().toUpperCase();
  const cpfFmt = formatarCpf(input.cpf);
  const eventoNome = (input.eventoNome || '').trim();
  const dataIni = formatarDataBR(input.dataInicio);
  const dataFim = formatarDataBR(input.dataFim || input.dataInicio);
  const local = (input.localEvento || 'Centro de Eventos COMIEADEPA').trim();

  const textoAntes = 'Declaramos, para os devidos fins, que ';
  const textoDepois = `, inscrito(a) no CPF sob o nº ${cpfFmt}, participou do evento ${eventoNome}, realizado no período de ${dataIni} a ${dataFim}, no ${local}.`;

  doc.setFontSize(10.5);
  doc.setTextColor(30, 41, 59);
  const tokens: Array<{ text: string; bold: boolean }> = [
    ...textoAntes.split(/(\s+)/).filter(Boolean).map(t => ({ text: t, bold: false })),
    ...nome.split(/(\s+)/).filter(Boolean).map(t => ({ text: t, bold: true })),
    ...textoDepois.split(/(\s+)/).filter(Boolean).map(t => ({ text: t, bold: false })),
  ];

  let cursorX = margin;
  let cursorY = 54;
  const lineHeight = 5.8;

  for (const tok of tokens) {
    doc.setFont('helvetica', tok.bold ? 'bold' : 'normal');
    const w = doc.getTextWidth(tok.text);
    if (tok.text.trim() && cursorX + w > margin + maxWidth) {
      cursorX = margin;
      cursorY += lineHeight;
    }
    if (cursorX === margin && !tok.text.trim()) continue;
    doc.text(tok.text, cursorX, cursorY);
    cursorX += w;
  }

  cursorY += lineHeight * 1.8;
  doc.setFont('helvetica', 'normal');
  const p2 = 'Por ser expressão da verdade, firmamos a presente declaração para os fins que se fizerem necessários.';
  const p2Lines = doc.splitTextToSize(p2, maxWidth);
  doc.text(p2Lines, margin, cursorY);

  // ── Dados cronológicos e índices ──────────────────────────────────────────
  const plenarias = input.plenarias ?? [];
  const refeicoes = input.refeicoes ?? [];
  const hospedagens = input.hospedagens ?? [];
  const datasBase = (input.datasAvaliacao && input.datasAvaliacao.length > 0)
    ? [...input.datasAvaliacao].sort()
    : Array.from(new Set([...plenarias.map(p => p.data), ...refeicoes.map(r => r.data)])).sort();

  // Não projeta atividades futuras: limita datas cronológicas até a data de corte (hojeBelem)
  const datasCronologicas = datasBase.filter(d => d <= hojeBelem);
  const totalDiasAvaliacao = Math.max(datasBase.length, 1);
  const eventoEncerrado = input.eventoStatus === 'realizado' || (datasBase.length > 0 && hojeBelem > datasBase[datasBase.length - 1]);

  // Seção 1: REGISTRO INDIVIDUAL DE PARTICIPAÇÃO
  let y = cursorY + p2Lines.length * lineHeight + 8;
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, maxWidth, 7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(18, 59, 99);
  doc.text('REGISTRO INDIVIDUAL DE PARTICIPAÇÃO', margin + 3, y + 4.8);
  y += 9;

  const bodyCronologico = (datasCronologicas.length > 0 ? datasCronologicas : [hojeBelem]).map(dataIso => {
    const pls = plenarias.filter(p => p.data === dataIso);
    const refs = refeicoes.filter(r => r.data === dataIso);
    const hosps = hospedagens.filter(h => {
      const inDate = fmtDataBelem(h.checkin_at);
      const outDate = h.checkout_at ? fmtDataBelem(h.checkout_at) : hojeBelem;
      return dataIso >= inDate && dataIso <= outDate;
    });

    const plenTexto = pls.length > 0
      ? pls.map(p => `${p.local} (${p.sessao}) - ${p.horario}`).join('\n')
      : 'Sem registro';
    const hospTexto = hosps.length > 0
      ? hosps.map(h => `${h.alojamento} / ${h.leito} (Ent: ${fmtHoraBelem(h.checkin_at)}${h.checkout_at ? ` · Saí: ${fmtHoraBelem(h.checkout_at)}` : ''})`).join('\n')
      : 'Sem registro';
    const refTexto = refs.length > 0
      ? refs.map(r => `${r.tipo} - ${r.horario}`).join('\n')
      : 'Sem registro';

    return [formatarDataBR(dataIso), plenTexto, hospTexto, refTexto];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 18 },
    showHead: 'everyPage',
    head: [['Data', 'Plenárias', 'Hospedagem Efetiva', 'Refeições Consumidas']],
    body: bodyCronologico,
    styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59], valign: 'top' },
    headStyles: { fillColor: [18, 59, 99], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 22, halign: 'center' },
      1: { cellWidth: 56 },
      2: { cellWidth: 52 },
      3: { cellWidth: 48 },
    },
  });

  // Seção 2: ÍNDICES DE PARTICIPAÇÃO NO EVENTO
  const diasPlenariaDistintos = new Set(plenarias.map(p => p.data)).size;
  const pctPlenaria = (diasPlenariaDistintos / totalDiasAvaliacao) * 100;

  const temAlim = Boolean(input.temAlimentacao) && (input.refeicoesPrevistas ?? 0) > 0;
  const refPrevistas = Number(input.refeicoesPrevistas ?? 0);
  const refConsumidas = refeicoes.length;
  const pctRefeicoes = temAlim ? (refConsumidas / refPrevistas) * 100 : null;
  const diasAlimDistintos = new Set(refeicoes.map(r => r.data)).size;
  const pctDiasAlim = temAlim ? (diasAlimDistintos / totalDiasAvaliacao) * 100 : null;
  const mediaDiariaRef = temAlim ? refConsumidas / Math.max(datasCronologicas.length, 1) : null;

  const diasHospSet = new Set<string>();
  for (const h of hospedagens) {
    const inDate = fmtDataBelem(h.checkin_at);
    const outDate = h.checkout_at ? fmtDataBelem(h.checkout_at) : hojeBelem;
    for (const d of datasCronologicas) {
      if (d >= inDate && d <= outDate) diasHospSet.add(d);
    }
  }
  const diasHospComprovados = diasHospSet.size;

  const componentesMedia = [pctPlenaria, ...(pctRefeicoes !== null ? [pctRefeicoes] : [])];
  const indiceGeral = componentesMedia.reduce((acc, v) => acc + v, 0) / componentesMedia.length;

  const yAfterTable = ((doc as any).lastAutoTable?.finalY ?? y + 30) + 6;
  const tituloIndices = eventoEncerrado
    ? 'ÍNDICES DE PARTICIPAÇÃO NO EVENTO'
    : `ÍNDICES DE PARTICIPAÇÃO NO EVENTO (PARCIAIS · Corte: ${formatarDataBR(hojeBelem)})`;

  autoTable(doc, {
    startY: yAfterTable,
    margin: { left: margin, right: margin, bottom: 18 },
    showHead: 'everyPage',
    head: [[tituloIndices, 'Resultado']],
    body: [
      ['Dias com presença em plenárias', `${diasPlenariaDistintos} de ${totalDiasAvaliacao} (${pctPlenaria.toFixed(2)}%)`],
      ['Total de presenças em plenárias', `${plenarias.length} registro(s)`],
      ['Refeições consumidas', temAlim ? `${refConsumidas} de ${refPrevistas} (${pctRefeicoes!.toFixed(2)}%)` : 'Não se aplica'],
      ['Média diária de refeições consumidas', temAlim ? `${mediaDiariaRef!.toFixed(2)} refeição/dia` : 'Não se aplica'],
      ['Dias com registro de alimentação', temAlim ? `${diasAlimDistintos} de ${totalDiasAvaliacao} (${pctDiasAlim!.toFixed(2)}%)` : 'Não se aplica'],
      ['Dias de hospedagem efetivamente comprovados', hospedagens.length > 0 ? `${diasHospComprovados} dia(s)` : 'Não se aplica'],
      ['ÍNDICE GERAL DE PARTICIPAÇÃO', `${indiceGeral.toFixed(2)}%`],
    ],
    styles: { fontSize: 8, cellPadding: 2, textColor: [30, 41, 59] },
    headStyles: { fillColor: [18, 59, 99], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 118, fontStyle: 'bold' },
      1: { cellWidth: 60, halign: 'right' },
    },
  });

  // Data de emissão por extenso + Assinatura
  let yFinal = ((doc as any).lastAutoTable?.finalY ?? yAfterTable + 40) + 12;
  if (yFinal > pageH - 45) {
    doc.addPage();
    yFinal = 28;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.text(`Belém - PA, ${formatarDataExtenso(agora)}.`, pageW - margin, yFinal, { align: 'right' });

  const sigY = yFinal + 22;
  doc.setDrawColor(71, 85, 105);
  doc.setLineWidth(0.35);
  doc.line(pageW / 2 - 48, sigY, pageW / 2 + 48, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(18, 59, 99);
  doc.text('Secretaria Geral da COMIEADEPA', pageW / 2, sigY + 5.5, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Convenção Interestadual de Ministros e Igrejas Evangélicas Assembleia de Deus no Estado do Pará', pageW / 2, sigY + 10, { align: 'center' });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('SISCOMIEADEPA · Documento Oficial', margin, pageH - 7);
    doc.text(`Página ${p} de ${totalPages}`, pageW - margin, pageH - 7, { align: 'right' });
  }

  return doc;
}
