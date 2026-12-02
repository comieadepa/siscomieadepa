import jsPDF from 'jspdf';
import { LOGO_COMIEADEPA_BASE64 } from '@/lib/logos-base64';

export interface DeclaracaoParticipacaoInput {
  nomeInscrito: string;
  cpf: string | null | undefined;
  eventoNome: string;
  dataInicio: string | null | undefined;
  dataFim: string | null | undefined;
  localEvento: string | null | undefined;
  dataEmissao?: Date;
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

export function gerarDeclaracaoParticipacaoPDF(input: DeclaracaoParticipacaoInput): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 20;
  const maxWidth = pageW - margin * 2;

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
  doc.setFontSize(15);
  doc.setTextColor(18, 59, 99);
  doc.text('DECLARAÇÃO DE PARTICIPAÇÃO', pageW / 2, 54, { align: 'center' });

  // Texto principal com nome em negrito
  const nome = (input.nomeInscrito || '').trim().toUpperCase();
  const cpfFmt = formatarCpf(input.cpf);
  const eventoNome = (input.eventoNome || '').trim();
  const dataIni = formatarDataBR(input.dataInicio);
  const dataFim = formatarDataBR(input.dataFim || input.dataInicio);
  const local = (input.localEvento || 'Centro de Eventos COMIEADEPA').trim();

  const textoAntes = 'Declaramos, para os devidos fins, que ';
  const textoDepois = `, inscrito(a) no CPF sob o nº ${cpfFmt}, participou do evento ${eventoNome}, realizado no período de ${dataIni} a ${dataFim}, no ${local}.`;

  // Renderiza parágrafo 1 preservando o nome em negrito com quebra de linha fluida
  doc.setFontSize(11.5);
  doc.setTextColor(30, 41, 59);
  const tokens: Array<{ text: string; bold: boolean }> = [
    ...textoAntes.split(/(\s+)/).filter(Boolean).map(t => ({ text: t, bold: false })),
    ...nome.split(/(\s+)/).filter(Boolean).map(t => ({ text: t, bold: true })),
    ...textoDepois.split(/(\s+)/).filter(Boolean).map(t => ({ text: t, bold: false })),
  ];

  let cursorX = margin;
  let cursorY = 78;
  const lineHeight = 7;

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

  // Parágrafo 2
  cursorY += lineHeight * 2.2;
  doc.setFont('helvetica', 'normal');
  const p2 = 'Por ser expressão da verdade, firmamos a presente declaração para os fins que se fizerem necessários.';
  const p2Lines = doc.splitTextToSize(p2, maxWidth);
  doc.text(p2Lines, margin, cursorY);

  // Data de emissão por extenso
  cursorY += p2Lines.length * lineHeight + 22;
  const dataExtenso = formatarDataExtenso(input.dataEmissao ?? new Date());
  doc.text(`Belém - PA, ${dataExtenso}.`, pageW - margin, cursorY, { align: 'right' });

  // Espaço para assinatura da Secretaria Geral
  const sigY = Math.max(cursorY + 38, 195);
  doc.setDrawColor(71, 85, 105);
  doc.setLineWidth(0.35);
  doc.line(pageW / 2 - 48, sigY, pageW / 2 + 48, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(18, 59, 99);
  doc.text('Secretaria Geral da COMIEADEPA', pageW / 2, sigY + 6, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Convenção Interestadual de Ministros e Igrejas Evangélicas Assembleia de Deus no Estado do Pará', pageW / 2, sigY + 11, { align: 'center' });

  return doc;
}
