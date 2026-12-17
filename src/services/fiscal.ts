// Cliente do módulo fiscal (NFC-e 65 / NF-e 55) + DANFE.
// A emissão acontece no servidor (api/index.js + api/fiscal.mjs): aqui só
// chamamos os endpoints com o token da loja e imprimimos o DANFE do
// documento que o servidor registrou. Sem retorno oficial do provedor/
// SEFAZ, o documento nunca aparece como autorizado.
import QRCode from 'qrcode';
import { db } from './db';
import { FiscalConfig, FiscalDocument, Sale, StoreSettings } from '../types';
import { escposText, printConfigured, shareReceipt, printAirPrint, enqueuePrint } from './printer';

export interface FiscalStatusResponse {
  ok: boolean;
  config: FiscalConfig;
  readiness: { ready: boolean; missing: string[] };
  secretsEncryptionConfigured: boolean;
  mockProvider: boolean;
  counts: Record<string, number>;
  logs: { id: string; at: string; actorName: string; action: string; details: string }[];
}

async function fiscalRequest<T>(path: string, options?: { method?: string; body?: unknown }): Promise<T> {
  const session = db.getRemoteSession();
  if (!session) throw new Error('Emissão fiscal exige login na loja conectada ao servidor.');
  const res = await fetch(`/api${path}`, {
    method: options?.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  }).catch(() => { throw new Error('Sem conexão com o servidor para a operação fiscal.'); });
  const payload = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok) {
    const errors = Array.isArray((payload as any).errors) ? '\n• ' + (payload as any).errors.join('\n• ') : '';
    throw new Error(((payload as any).error || 'Erro na operação fiscal.') + errors);
  }
  return payload as T;
}

export const fiscalApi = {
  status: () => fiscalRequest<FiscalStatusResponse>('/fiscal/status'),
  saveConfig: (config: FiscalConfig) =>
    fiscalRequest<{ ok: boolean; config: FiscalConfig; readiness: { ready: boolean; missing: string[] } }>(
      '/fiscal/config', { method: 'POST', body: { config } }),
  saveSecrets: (body: Record<string, unknown>) =>
    fiscalRequest<{ ok: boolean; config: FiscalConfig; readiness: { ready: boolean; missing: string[] } }>(
      '/fiscal/secrets', { method: 'POST', body }),
  /** Sincroniza a venda antes de emitir (o servidor lê a venda gravada). */
  emit: async (saleId: string, model: 65 | 55 = 65) => {
    await db.syncNow();
    return fiscalRequest<{ ok: boolean; document: FiscalDocument; deduplicated?: boolean }>(
      '/fiscal/emit', { method: 'POST', body: { saleId, model } });
  },
  documents: (filters: Record<string, string> = {}) => {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    return fiscalRequest<{ ok: boolean; documents: FiscalDocument[] }>(`/fiscal/documents${qs ? '?' + qs : ''}`);
  },
  cancel: (id: string, reason: string) =>
    fiscalRequest<{ ok: boolean; document: FiscalDocument }>(`/fiscal/documents/${id}/cancel`, { method: 'POST', body: { reason } }),
  reprocess: (id: string) =>
    fiscalRequest<{ ok: boolean; document: FiscalDocument }>(`/fiscal/documents/${id}/reprocess`, { method: 'POST', body: {} }),
  consult: (id: string) =>
    fiscalRequest<{ ok: boolean; result: { cStat: number | null; xMotivo: string; mock?: boolean }; document: FiscalDocument }>(
      `/fiscal/documents/${id}/consult`, { method: 'POST', body: {} }),
  xml: (id: string) =>
    fiscalRequest<{ ok: boolean; document: FiscalDocument & { xml: string | null } }>(`/fiscal/documents/${id}/xml`),
};

const money = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
export const formatChave = (chave?: string | null) =>
  (chave || '').replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ').trim();

/** Linhas do DANFE NFC-e simplificado para térmica 58/80mm. */
export function danfeLines(doc: FiscalDocument, sale: Sale | undefined, config: FiscalConfig | null, settings: StoreSettings): string[] {
  const lines: string[] = [
    (config?.razaoSocial || settings.storeName || 'LOJA').toUpperCase(),
    config?.nomeFantasia || '',
    `CNPJ ${config?.cnpj || settings.cnpj || ''} IE ${config?.inscricaoEstadual || ''}`,
    config ? `${config.endereco.logradouro}, ${config.endereco.numero} - ${config.endereco.bairro}` : settings.address || '',
    config ? `${config.endereco.municipio}/${config.uf} CEP ${config.endereco.cep}` : '',
    '--------------------------------',
    doc.model === 65 ? 'DANFE NFC-e - DOCUMENTO AUXILIAR' : 'DANFE NF-e - DOCUMENTO AUXILIAR',
    doc.ambiente === 'HOMOLOGACAO' ? '*** HOMOLOGACAO - SEM VALOR FISCAL ***' : '',
    doc.mock ? '*** MOCK - SEM VALOR FISCAL ***' : '',
    doc.contingency ? 'EMITIDA EM CONTINGENCIA' : '',
    `Serie ${doc.series}  Numero ${doc.number}`,
    `Emissao ${new Date(doc.authorizedAt || doc.createdAt).toLocaleString('pt-BR')}`,
    '--------------------------------',
  ];
  if (sale) {
    for (const item of sale.items) {
      lines.push(item.productName.slice(0, 48));
      lines.push(`${item.quantity} x ${money(item.unitPrice)} = ${money(item.total)}`);
    }
    lines.push('--------------------------------');
    if (sale.discountTotal > 0) lines.push(`Desconto: ${money(sale.discountTotal)}`);
    lines.push(`TOTAL: ${money(sale.total)}`);
    for (const p of sale.payments || []) lines.push(`${p.method}: ${money(p.amount)}`);
  } else {
    lines.push(`TOTAL: ${money(doc.total)}`);
  }
  if (doc.taxTotal) lines.push(`Tributos aprox.: ${money(doc.taxTotal)} (Lei 12.741/12)`);
  lines.push('--------------------------------');
  if (doc.customerDocument) lines.push(`Consumidor: ${doc.customerName || ''} ${doc.customerDocument}`);
  else lines.push('Consumidor nao identificado');
  if (doc.accessKey) {
    lines.push('Chave de acesso:');
    lines.push(formatChave(doc.accessKey));
  }
  if (doc.protocol) lines.push(`Protocolo: ${doc.protocol}`);
  lines.push(`Status: ${doc.status}${doc.cStat ? ` (cStat ${doc.cStat})` : ''}`);
  if (doc.qrCodeUrl) lines.push('Consulte pelo QR Code impresso');
  lines.push('Obrigado pela preferencia!');
  return lines.filter(Boolean);
}

export async function danfeQrDataUrl(doc: FiscalDocument): Promise<string | null> {
  const content = doc.qrCodeUrl || (doc.accessKey ? `https://www.sefaz.pe.gov.br/nfce?chNFe=${doc.accessKey}` : null);
  if (!content) return null;
  try { return await QRCode.toDataURL(content, { width: 280, margin: 1 }); } catch { return null; }
}

/** Imprime o DANFE na conexão configurada (térmica/Bluetooth/USB/AirPrint/compartilhar). */
export async function printDanfe(doc: FiscalDocument, sale: Sale | undefined, config: FiscalConfig | null): Promise<string> {
  const settings = db.getSettings();
  const paperMm = settings.printerPaperMm || 58;
  const lines = danfeLines(doc, sale, config, settings);
  const connection = settings.printerConnection || 'NAVEGADOR';
  if (connection === 'COMPARTILHAR') {
    await shareReceipt(`danfe-${doc.model}-${doc.number}`, lines, paperMm);
    return 'DANFE compartilhado para o app da impressora.';
  }
  if (connection === 'AIRPRINT' || connection === 'NAVEGADOR') {
    printDanfeA4(doc, sale, config);
    return 'DANFE aberto para impressão (AirPrint/navegador).';
  }
  try {
    await printConfigured(escposText(lines, paperMm), {
      connection, paperMm, networkHost: settings.printerNetworkHost, networkPort: settings.printerNetworkPort,
    });
    return 'DANFE enviado para a impressora térmica.';
  } catch (err) {
    enqueuePrint(`DANFE ${doc.model} nº ${doc.number}`, lines, paperMm);
    throw new Error(`${err instanceof Error ? err.message : 'Falha na impressora.'} DANFE guardado na fila de impressão.`);
  }
}

/** DANFE em A4 (janela de impressão do navegador/AirPrint), com QR Code. */
export async function printDanfeA4(doc: FiscalDocument, sale: Sale | undefined, config: FiscalConfig | null) {
  const settings = db.getSettings();
  const qr = await danfeQrDataUrl(doc);
  const lines = danfeLines(doc, sale, config, settings);
  const win = window.open('', '_blank', 'width=420,height=720');
  if (!win) { printAirPrint(); return; }
  win.document.write(`<!doctype html><html><head><title>DANFE ${doc.model} ${doc.number}</title>
    <style>body{font-family:monospace;font-size:13px;margin:16px}pre{white-space:pre-wrap}img{display:block;margin:12px auto}</style></head>
    <body><pre>${lines.join('\n').replace(/</g, '&lt;')}</pre>${qr ? `<img src="${qr}" width="200"/>` : ''}
    <script>window.onload=()=>window.print()</script></body></html>`);
  win.document.close();
}

export function downloadXml(doc: FiscalDocument, xml: string) {
  const blob = new Blob([xml], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${doc.accessKey || `fiscal-${doc.model}-${doc.number}`}.xml`;
  a.click();
  URL.revokeObjectURL(url);
}

export function whatsappDanfeLink(doc: FiscalDocument, phone?: string): string {
  const text = encodeURIComponent(
    `Sua ${doc.model === 65 ? 'NFC-e' : 'NF-e'} nº ${doc.number} foi ${doc.status === 'AUTORIZADA' ? 'autorizada' : doc.status.toLowerCase()}.` +
    (doc.accessKey ? `\nChave de acesso: ${formatChave(doc.accessKey)}` : '') +
    (doc.qrCodeUrl ? `\nConsulta: ${doc.qrCodeUrl}` : ''));
  const digits = (phone || '').replace(/\D/g, '');
  return `https://wa.me/${digits ? (digits.startsWith('55') ? digits : '55' + digits) : ''}?text=${text}`;
}
