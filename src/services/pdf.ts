import { Sale, CashClosing, StoreSettings } from '../types';

const money = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;
const dt = (iso: string) => `${new Date(iso).toLocaleDateString('pt-BR')} ${new Date(iso).toLocaleTimeString('pt-BR')}`;
const PAY: Record<string, string> = { DINHEIRO: 'Dinheiro', PIX: 'Pix', DEBITO: 'Cartão de débito', CREDITO: 'Cartão de crédito', FIADO: 'Fiado', OUTROS: 'Outros' };

function esc(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

interface PdfOptions {
  logoDataUrl?: string;
  download?: boolean;
}

/** Extrai bytes e dimensões de uma data URL JPEG (formato gerado pelo upload da logo). */
function parseJpegDataUrl(dataUrl?: string): { bytes: Uint8Array; width: number; height: number } | null {
  if (!dataUrl) return null;
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  try {
    const binary = atob(match[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        const height = (bytes[i + 5] << 8) | bytes[i + 6];
        const width = (bytes[i + 7] << 8) | bytes[i + 8];
        if (width > 0 && height > 0) return { bytes, width, height };
        return null;
      }
      const length = (bytes[i + 2] << 8) | bytes[i + 3];
      if (length < 2) return null;
      i += 2 + length;
    }
  } catch { /* logo inválida: PDF sai com a marca padrão */ }
  return null;
}

/** Gera um PDF de verdade (sem biblioteca externa) e baixa o arquivo. */
export function downloadPdf(filename: string, title: string, lines: string[], options: PdfOptions = {}): Blob {
  const pageLines = 46;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(lines.length, 1); i += pageLines) pages.push(lines.slice(i, i + pageLines));
  const logo = parseJpegDataUrl(options.logoDataUrl);
  type Obj = { head: string; stream?: Uint8Array | string };
  const objects: Obj[] = [];
  const add = (head: string, stream?: Uint8Array | string) => { objects.push({ head, stream }); return objects.length; };
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const logoId = logo
    ? add(`<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.bytes.length} >>`, logo.bytes)
    : 0;
  const pageIds: number[] = [];
  for (const page of pages) {
    let content: string;
    if (logo) {
      // Logo da loja no topo (máx. 110x42), assinatura Herculano ao lado.
      const scale = Math.min(110 / logo.width, 42 / logo.height);
      const w = Math.max(1, Math.round(logo.width * scale));
      const h = Math.max(1, Math.round(logo.height * scale));
      const textX = 48 + w + 12;
      content = `q ${w} 0 0 ${h} 48 ${820 - h} cm /Logo Do Q\n`
        + `BT /F2 13 Tf ${textX} 806 Td (PDV Gestao) Tj ET\n`
        + `BT /F1 8 Tf ${textX} 794 Td (HERCULANO GESTOR) Tj ET\n`
        + `BT /F2 15 Tf 48 762 Td (${esc(title)}) Tj ET\n`;
    } else {
      // Logomarca PDV Gestao - Herculano Gestor (vetor): selo terracota, H creme, barra dourada
      content = '0.54 0.29 0.16 rg 48 786 34 34 re f\n'
        + '1 0.97 0.93 rg 57 793 5 20 re f 68 793 5 20 re f\n'
        + '0.85 0.64 0.25 rg 60 800 16 4 re f\n'
        + `BT /F2 13 Tf 92 806 Td (PDV Gestao) Tj ET\n`
        + `BT /F1 8 Tf 92 794 Td (HERCULANO GESTOR) Tj ET\n`
        + `BT /F2 15 Tf 48 762 Td (${esc(title)}) Tj ET\n`;
    }
    let y = 732;
    for (const line of page) {
      const bold = line.startsWith('**');
      const text = bold ? line.slice(2) : line;
      content += `BT /${bold ? 'F2' : 'F1'} ${bold ? 11 : 10} Tf 48 ${y} Td (${esc(text)}) Tj ET\n`;
      y -= 15;
    }
    const streamId = add(`<< /Length ${content.length} >>`, content);
    const xobject = logo ? ` /XObject << /Logo ${logoId} 0 R >>` : '';
    pageIds.push(add(`<< /Type /Page /Parent PAGES_ID 0 R /MediaBox [0 0 595 842] /Contents ${streamId} 0 R /Resources << /Font << /F1 ${fontId} 0 R /F2 ${fontBoldId} 0 R >>${xobject} >> >>`));
  }
  const pagesId = add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
    chunks.push(bytes);
    size += bytes.length;
  };
  push('%PDF-1.4\n');
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(size);
    if (obj.stream !== undefined) {
      push(`${i + 1} 0 obj\n${obj.head.replace('PAGES_ID', String(pagesId))}\nstream\n`);
      push(obj.stream);
      push('\nendstream\nendobj\n');
    } else {
      push(`${i + 1} 0 obj\n${obj.head.replace('PAGES_ID', String(pagesId))}\nendobj\n`);
    }
  });
  const xref = size;
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) tail += `${String(off).padStart(10, '0')} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  push(tail);
  const blob = new Blob(chunks as BlobPart[], { type: 'application/pdf' });
  if (options.download === false) return blob;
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
  if (sale.origin === 'CATALOGO_DIGITAL' || sale.catalogOrderId) {
    lines.push(`Origem: Catalogo Digital${sale.catalogOrderNumber ? ` - pedido ${sale.catalogOrderNumber}` : ''}`);
  }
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
  return downloadPdf(`venda-${sale.saleNumber}.pdf`, `Comprovante de venda #${sale.saleNumber}`, saleReceiptLines(sale, settings), { logoDataUrl: settings.logoDataUrl });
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
    '**Resumo por origem',
    `Vendas PDV: ${money(closing.totalPdvSales ?? closing.totalSales)}`,
    `  PDV dinheiro: ${money(closing.pdvCashSales ?? closing.totalCashSales)}`,
    `  PDV Pix: ${money(closing.pdvPixSales ?? closing.totalPixSales)}`,
    `  PDV cartao: ${money(closing.pdvCardSales ?? (closing.totalDebitSales + closing.totalCreditSales))}`,
    `Vendas Catalogo Digital: ${money(closing.totalCatalogSales || 0)}`,
    `  Catalogo Pix: ${money(closing.catalogPixSales || 0)}`,
    `  Catalogo presencial dinheiro: ${money(closing.catalogCashSales || 0)}`,
    `  Catalogo presencial cartao: ${money(closing.catalogCardSales || 0)}`,
    `**Total geral (PDV + Catalogo): ${money(closing.totalSales)}`,
    `Pedidos do catalogo: ${closing.catalogOrdersCount || 0} pagos: ${closing.catalogPaidCount || 0} pendentes: ${closing.catalogPendingCount || 0}`, 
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
    const origin = s.origin === 'CATALOGO_DIGITAL' || s.catalogOrderId
      ? `Catalogo Digital${s.catalogOrderNumber ? ` ${s.catalogOrderNumber}` : ''}` : 'PDV';
    lines.push(`#${s.saleNumber} [${origin}] ${dt(s.date)} - ${money(s.total)} - ${s.payments.map((p) => PAY[p.method] || p.method).join(' + ')}${s.sellerName ? ` - ${s.sellerName}` : ''}`);
    for (const i of s.items) lines.push(`    ${i.quantity} x ${i.productName}${i.size ? ` tam. ${i.size}` : ''}${i.color ? ` ${i.color}` : ''}`);
  }
  return lines;
}

export function downloadClosingPdf(closing: CashClosing, sales: Sale[], settings: StoreSettings): Blob {
  return downloadPdf(`fechamento-caixa-${closing.closedAt.slice(0, 10)}.pdf`, 'Fechamento de caixa', closingLines(closing, sales, settings), { logoDataUrl: settings.logoDataUrl });
}

export function createSalePdfBlob(sale: Sale, settings: StoreSettings): Blob { return downloadPdf(`venda-${sale.saleNumber}.pdf`, `Comprovante de venda #${sale.saleNumber}`, saleReceiptLines(sale, settings), { logoDataUrl: settings.logoDataUrl, download: false }); }
