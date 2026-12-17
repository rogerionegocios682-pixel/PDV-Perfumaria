import React, { useEffect, useRef, useState } from 'react';
import { Printer, X, CheckCircle, Download, Share2, ListPlus, FileText } from 'lucide-react';
import { FiscalConfig, FiscalDocument, FISCAL_STATUS_LABELS, Sale, StoreSettings } from '../../types';
import { fiscalApi, printDanfe, danfeQrDataUrl, formatChave } from '../../services/fiscal';
import { db } from '../../services/db';
import { createSalePdfBlob, downloadSalePdf } from '../../services/pdf';
import { StoreLogo } from './BrandLogo';
import { enqueuePrint, escposText, isIOS, printAirPrint, printConfigured, saleLines, shareReceipt } from '../../services/printer';

interface ReceiptModalProps {
  sale: Sale | null;
  isOpen: boolean;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ sale, isOpen, onClose }) => {
  const [fiscalConfig, setFiscalConfig] = useState<FiscalConfig | null>(null);
  const [fiscalDoc, setFiscalDoc] = useState<FiscalDocument | null>(null);
  const [fiscalBusy, setFiscalBusy] = useState(false);
  const [fiscalError, setFiscalError] = useState('');
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const autoTried = useRef<string>('');

  const emitFiscal = async (target: Sale) => {
    setFiscalBusy(true); setFiscalError('');
    try {
      const res = await fiscalApi.emit(target.id, 65);
      setFiscalDoc(res.document);
      setQrUrl(await danfeQrDataUrl(res.document));
    } catch (err) {
      setFiscalError(err instanceof Error ? err.message : 'Erro ao emitir NFC-e.');
    } finally { setFiscalBusy(false); }
  };

  useEffect(() => {
    if (!isOpen || !sale) return;
    setFiscalDoc(null); setFiscalError(''); setQrUrl(null);
    let cancelled = false;
    fiscalApi.status().then((status) => {
      if (cancelled) return;
      setFiscalConfig(status.config);
      if (status.config.enabled && status.config.autoEmitOnSale && autoTried.current !== sale.id) {
        autoTried.current = sale.id;
        void emitFiscal(sale);
      }
    }).catch(() => { /* módulo fiscal indisponível: cupom não fiscal continua */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, sale?.id]);

  if (!isOpen || !sale) return null;

  const settings: StoreSettings = db.getSettings();

  const handlePrint = async () => { try { await printConfigured(escposText(saleLines(sale, settings), settings.printerPaperMm || 58), {connection: settings.printerConnection || 'NAVEGADOR', paperMm: settings.printerPaperMm || 58, networkHost: settings.printerNetworkHost, networkPort: settings.printerNetworkPort}); } catch(e:any){ if(isIOS()) enqueuePrint(`Venda #${sale.saleNumber}`, saleLines(sale,settings), settings.printerPaperMm||58); alert((e?.message||'Não foi possível imprimir.')+(isIOS()?' Cupom guardado na fila. Use AirPrint ou Compartilhar.':'')); } };
  const handlePdf = () => downloadSalePdf(sale, settings);
  const lines = () => saleLines(sale, settings);
  const handleShare = async () => { try { await shareReceipt(`venda-${sale.saleNumber}`, lines(), settings.printerPaperMm || 58, createSalePdfBlob(sale, settings)); } catch(e:any){ if(e?.name!=='AbortError') alert(e?.message||'Não foi possível compartilhar.'); } };
  const handleQueue = () => { enqueuePrint(`Venda #${sale.saleNumber}`, lines(), settings.printerPaperMm || 58); alert('Cupom guardado na fila de impressão deste aparelho.'); };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 pb-[calc(.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden border border-stone-200 animate-fade-in flex flex-col max-h-[90dvh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 bg-stone-50 print:hidden">
          <div className="flex items-center space-x-2">
            <CheckCircle className="w-5 h-5 text-emerald-600" />
            <h3 className="font-bold text-stone-900 text-base">Comprovante de Venda #{sale.saleNumber}</h3>
          </div>
          <button
            onClick={onClose}
            className="text-stone-400 hover:text-stone-600 p-1.5 rounded-lg hover:bg-stone-200 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Printable Receipt Body */}
        <div id="printable-receipt" className="p-6 overflow-y-auto font-mono text-xs text-stone-800 space-y-4 bg-amber-50/20">
          {/* Header */}
          <div className="text-center border-b border-dashed border-stone-300 pb-3 space-y-1">
            <div className="flex justify-center mb-1">
              <StoreLogo logoDataUrl={settings.logoDataUrl} storeName={settings.storeName} className={settings.logoDataUrl ? 'max-h-16 w-auto max-w-[180px]' : 'w-8 h-8'} />
            </div>
            <div className="flex justify-center items-center space-x-1.5 text-amber-800 mb-1">
              <span className="font-serif font-bold text-sm tracking-wider uppercase">{settings.storeName}</span>
            </div>
            <div className="text-[11px] text-stone-600">{settings.address}</div>
            <div className="text-[11px] text-stone-600">CNPJ: {settings.cnpj} • Tel: {settings.phone}</div>
            <div className="text-[10px] text-stone-500 uppercase tracking-widest pt-1">
              Documento Não Fiscal - Cupom de Venda
            </div>
          </div>

          {/* Sale Info */}
          <div className="border-b border-dashed border-stone-300 pb-3 text-[11px] space-y-1">
            <div className="flex justify-between">
              <span className="text-stone-500">VENDA Nº:</span>
              <span className="font-bold">#{sale.saleNumber}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">DATA / HORA:</span>
              <span>
                {new Date(sale.date).toLocaleDateString('pt-BR')} {new Date(sale.date).toLocaleTimeString('pt-BR')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">OPERADOR(A):</span>
              <span>{sale.userName}</span>
            </div>
            {sale.sellerName && (
              <div className="flex justify-between">
                <span className="text-stone-500">VENDEDOR(A):</span>
                <span className="font-bold text-amber-900">{sale.sellerName}</span>
              </div>
            )}
            {sale.customerName && (
              <div className="flex justify-between">
                <span className="text-stone-500">CLIENTE:</span>
                <span className="font-bold">{sale.customerName} {sale.customerDocument ? `(${sale.customerDocument})` : ''}</span>
              </div>
            )}
          </div>

          {/* Items Table */}
          <div className="border-b border-dashed border-stone-300 pb-3">
            <div className="font-bold text-[11px] mb-2 flex justify-between border-b border-stone-200 pb-1">
              <span>ITEM / DESCRIÇÃO</span>
              <span>TOTAL</span>
            </div>
            <div className="space-y-2">
              {sale.items.map((item, idx) => (
                <div key={idx} className="space-y-0.5">
                  <div className="font-semibold text-stone-900">{item.productName}{item.size ? ` · tam. ${item.size}` : ''}{item.color ? ` · ${item.color}` : ''}</div>
                  <div className="flex justify-between text-stone-600 text-[11px]">
                    <span>
                      {item.quantity} un x R$ {item.unitPrice.toFixed(2)}
                      {item.discount > 0 ? ` (Desc: -R$ ${item.discount.toFixed(2)})` : ''}
                    </span>
                    <span className="font-bold text-stone-900">R$ {item.total.toFixed(2)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Totals */}
          <div className="space-y-1.5 border-b border-dashed border-stone-300 pb-3 text-[11px]">
            <div className="flex justify-between text-stone-600">
              <span>Subtotal Itens:</span>
              <span>R$ {sale.subtotal.toFixed(2)}</span>
            </div>
            {sale.discountTotal > 0 && (
              <div className="flex justify-between text-emerald-600 font-semibold">
                <span>Desconto Total:</span>
                <span>- R$ {sale.discountTotal.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-sm text-stone-900 pt-1 border-t border-stone-200">
              <span>VALOR TOTAL:</span>
              <span className="text-amber-700">R$ {sale.total.toFixed(2)}</span>
            </div>
          </div>

          {/* Payments */}
          <div className="border-b border-dashed border-stone-300 pb-3 text-[11px] space-y-1">
            <div className="font-bold text-stone-700 mb-1">FORMA(S) DE PAGAMENTO:</div>
            {sale.payments.map((p, idx) => (
              <div key={idx} className="flex justify-between">
                <span>{p.method}:</span>
                <span className="font-semibold">R$ {p.amount.toFixed(2)}</span>
              </div>
            ))}
          </div>

          {(sale.amountReceived != null || sale.change) && (
            <div className="border-b border-dashed border-stone-300 pb-3 text-[11px] space-y-1">
              {sale.amountReceived != null && <div className="flex justify-between"><span>Valor recebido:</span><span className="font-semibold">R$ {sale.amountReceived.toFixed(2)}</span></div>}
              {!!sale.change && <div className="flex justify-between font-bold"><span>Troco:</span><span>R$ {sale.change.toFixed(2)}</span></div>}
            </div>
          )}

          {fiscalConfig?.enabled && (
            <div className="border border-dashed border-stone-300 rounded-xl p-3 space-y-2 print:hidden">
              <div className="font-bold text-stone-800 flex items-center gap-2"><FileText className="w-4 h-4" /> NFC-e (cupom fiscal)</div>
              {fiscalDoc ? (
                <div className="space-y-1">
                  <div>Status: <strong>{FISCAL_STATUS_LABELS[fiscalDoc.status]}</strong>
                    {fiscalDoc.mock && <span className="text-orange-700"> (MOCK homologação, sem valor fiscal)</span>}
                    {fiscalDoc.contingency && <span className="text-orange-700"> — transmitir quando a conexão voltar (menu Fiscal)</span>}
                  </div>
                  {fiscalDoc.xMotivo && <div className="text-stone-500">{fiscalDoc.cStat ? `cStat ${fiscalDoc.cStat} — ` : ''}{fiscalDoc.xMotivo}</div>}
                  {fiscalDoc.accessKey && <div className="break-all">Chave: {formatChave(fiscalDoc.accessKey)}</div>}
                  {qrUrl && <img src={qrUrl} alt="QR Code NFC-e" className="w-32 h-32 mx-auto" />}
                  <button onClick={async () => { try { alert(await printDanfe(fiscalDoc, sale, fiscalConfig)); } catch (e: any) { alert(e?.message || 'Falha ao imprimir DANFE.'); } }}
                    className="px-4 py-2 bg-stone-900 text-white font-bold rounded-xl">Imprimir DANFE NFC-e</button>
                </div>
              ) : (
                <button disabled={fiscalBusy} onClick={() => void emitFiscal(sale)}
                  className="px-4 py-2 bg-amber-600 disabled:bg-stone-300 text-white font-bold rounded-xl">
                  {fiscalBusy ? 'Emitindo NFC-e...' : 'Emitir NFC-e desta venda'}
                </button>
              )}
              {fiscalError && <div className="text-rose-700 whitespace-pre-line">{fiscalError}</div>}
            </div>
          )}

          {/* Footer message */}
          <div className="text-center pt-2 space-y-1 text-[11px] text-stone-600">
            <p className="italic">{settings.receiptFooterMessage}</p>
            <p className="text-[10px] text-stone-400">PDV Gestão · Herculano Gestor</p>
          </div>
        </div>

        {/* Modal Actions */}
        <div className="p-3 sm:p-4 bg-stone-100 border-t border-stone-200 flex flex-wrap items-center justify-end gap-2 print:hidden">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold text-stone-600 hover:text-stone-800 hover:bg-stone-200 rounded-xl transition-colors"
          >
            Fechar
          </button>
          <button
            onClick={handlePdf}
            className="px-5 py-2 text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl shadow-md flex items-center space-x-2 transition-all"
          >
            <Download className="w-4 h-4" />
            <span>Baixar PDF</span>
          </button>
          <button onClick={handleQueue} className="px-4 py-2 text-sm font-bold bg-white border rounded-xl flex items-center gap-2"><ListPlus className="w-4 h-4"/><span>Fila</span></button>
          <button onClick={handleShare} className="px-4 py-2 text-sm font-bold text-white bg-sky-700 rounded-xl flex items-center gap-2"><Share2 className="w-4 h-4"/><span>Compartilhar</span></button>
          <button onClick={()=>printAirPrint()} className="px-4 py-2 text-sm font-bold bg-white border rounded-xl">AirPrint</button>
          <button
            onClick={handlePrint}
            className="px-5 py-2 text-sm font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl shadow-md flex items-center space-x-2 transition-all"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimir Cupom</span>
          </button>
        </div>
      </div>
    </div>
  );
};
