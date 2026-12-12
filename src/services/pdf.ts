import { Sale, CashClosing, StoreSettings } from '../types';

const money = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;
const dt = (iso: string) => `${new Date(iso).toLocaleDateString('pt-BR')} ${new Date(iso).toLocaleTimeString('pt-BR')}`;
const PAY: Record<string, string> = { DINHEIRO: 'Dinheiro', PIX: 'Pix', DEBITO: 'Cartão de débito', CREDITO: 'Cartão de crédito', OUTROS: 'Outros' };

function esc(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/** Gera um PDF de verdade (sem biblioteca externa) e baixa o arquivo. */
export function downloadPdf(filename: string, title: string, lines: string[]): Blob {
  const pageLines = 46;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(lines.length, 1); i += pageLines) pages.push(lines.slice(i, i + pageLines));
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds: number[] = [];
  for (const page of pages) {
    // Logomarca PDV Gestao - Herculano Gestor (vetor): selo terracota, H creme, barra dourada
    let content = '0.54 0.29 0.16 rg 48 786 34 34 re f\n'
      + '1 0.97 0.93 rg 57 793 5 20 re f 68 793 5 20 re f\n'
      + '0.85 0.64 0.25 rg 60 800 16 4 re f\n'
      + `BT /F2 13 Tf 92 806 Td (PDV Gestao) Tj ET\n`
      + `BT /F1 8 Tf 92 794 Td (HERCULANO GESTOR) Tj ET\n`
      + `BT /F2 15 Tf 48 762 Td (${esc(title)}) Tj ET\n`;
    let y = 732;
    for (const line of page) {
      const bold = line.startsWith('**');
      const text = bold ? line.slice(2) : line;
      content += `BT /${bold ? 'F2' : 'F1'} ${bold ? 11 : 10} Tf 48 ${y} Td (${esc(text)}) Tj ET\n`;
      y -= 15;
    }
    const streamId = add(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    pageIds.push(add(`<< /Type /Page /Parent PAGES_ID 0 R /MediaBox [0 0 595 842] /Contents ${streamId} 0 R /Resources << /Font << /F1 ${fontId} 0 R /F2 ${fontBoldId} 0 R >> >> >>`));
  }
  const pagesId = add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body.replace('PAGES_ID', String(pagesId))}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return blob;
}

export function saleReceiptLines(sale: Sale, settings: StoreSettings): string[] {
  const lines = [
    `**${settings.storeName}`,
    settings.address,
    `CNPJ: ${settings.cnpj}  Tel: ${settings.phone}`,
    'Documento nao fiscal - comprovante de venda',
    '',
    `**Venda no ${sale.saleNumber}`,
    `Data/hora: ${dt(sale.date)}`,
    `Operador(a): ${sale.userName}`,
  ];
  if (sale.sellerName) lines.push(`Vendedor(a): ${sale.sellerName}`);
  if (sale.customerName) lines.push(`Cliente: ${sale.customerName}${sale.customerDocument ? ` (${sale.customerDocument})` : ''}`);
  lines.push('', '**Itens');
  for (const i of sale.items) {
    const detail = [i.model, i.color, i.size ? `tam. ${i.size}` : ''].filter(Boolean).join(' - ');
    lines.push(`${i.quantity} x ${i.productName}${detail ? ` (${detail})` : ''}`);
    lines.push(`    ${money(i.unitPrice)} un${i.discount ? `  desconto -${money(i.discount)}` : ''}   ${money(i.total)}`);
  }
  lines.push('', `Subtotal: ${money(sale.subtotal)}`);
  if (sale.discountTotal > 0) lines.push(`Desconto: -${money(sale.discountTotal)}`);
  lines.push(`**Total: ${money(sale.total)}`, '', '**Pagamento');
  for (const p of sale.payments) lines.push(`${PAY[p.method] || p.method}: ${money(p.amount)}`);
  if (sale.amountReceived != null) lines.push(`Valor recebido: ${money(sale.amountReceived)}`);
  if (sale.change) lines.push(`Troco: ${money(sale.change)}`);
  lines.push('', settings.receiptFooterMessage, 'Obrigado pela preferencia!', '', 'PDV Gestao - Herculano Gestor');
  return lines;
}

export function downloadSalePdf(sale: Sale, settings: StoreSettings): Blob {
  return downloadPdf(`venda-${sale.saleNumber}.pdf`, `Comprovante de venda #${sale.saleNumber}`, saleReceiptLines(sale, settings));
}

export function closingLines(closing: CashClosing, sales: Sale[], settings: StoreSettings): string[] {
  const lines = [
    `**${settings.storeName}`,
    settings.address,
    '',
    `**Fechamento de caixa - ${dt(closing.closedAt)}`,
    `Abertura: ${dt(closing.openedAt)} por ${closing.openedByUserName}`,
    `Fechamento por: ${closing.closedByUserName}`,
    '',
    `Fundo de abertura: ${money(closing.initialFund)}`,
    `Vendas em dinheiro: ${money(closing.totalCashSales)}`,
    `Vendas no Pix: ${money(closing.totalPixSales)}`,
    `Vendas no debito: ${money(closing.totalDebitSales)}`,
    `Vendas no credito: ${money(closing.totalCreditSales)}`,
    `Outras vendas: ${money(closing.totalOtherSales)}`,
    `**Total de vendas do dia: ${money(closing.totalSales)}`,
    '',
    `Suprimentos: ${money(closing.totalSupplements)}`,
    `Sangrias: -${money(closing.totalSangrias)}`,
    `Despesas: -${money(closing.totalExpenses)}`,
    '',
    `Esperado em gaveta (dinheiro): ${money(closing.expectedDrawerCash)}`,
    `Contado em gaveta: ${money(closing.reportedDrawerCash)}`,
    `**Diferenca: ${money(closing.difference)} (${closing.status})`,
  ];
  if (closing.notes) lines.push(`Obs.: ${closing.notes}`);
  lines.push('', `**Vendas do periodo (${sales.length})`);
  for (const s of sales) {
    lines.push(`#${s.saleNumber} ${dt(s.date)} - ${money(s.total)} - ${s.payments.map((p) => PAY[p.method] || p.method).join(' + ')}${s.sellerName ? ` - ${s.sellerName}` : ''}`);
    for (const i of s.items) lines.push(`    ${i.quantity} x ${i.productName}${i.size ? ` tam. ${i.size}` : ''}${i.color ? ` ${i.color}` : ''}`);
  }
  return lines;
}

export function downloadClosingPdf(closing: CashClosing, sales: Sale[], settings: StoreSettings): Blob {
  return downloadPdf(`fechamento-caixa-${closing.closedAt.slice(0, 10)}.pdf`, 'Fechamento de caixa', closingLines(closing, sales, settings));
}
