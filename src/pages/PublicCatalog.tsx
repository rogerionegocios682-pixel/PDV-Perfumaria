import React, { useEffect, useMemo, useState } from 'react';
import { Search, ShoppingBag, Plus, Minus, Trash2, Store, CheckCircle2, X, Copy, Paperclip, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { api, PublicCatalog as PublicCatalogData, PublicOrderConfirmation, PublicReceiptInput } from '../services/api';
import { buildPixPayload } from '../services/pix';
import { BrandMark } from '../components/common/BrandLogo';

const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });


/** Lê o comprovante: imagem é comprimida; PDF até 1 MB. */
async function readReceiptFile(file: File): Promise<PublicReceiptInput> {
  if (file.type === 'application/pdf') {
    if (file.size > 1024 * 1024) throw new Error('PDF muito grande. Envie arquivo de até 1 MB.');
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Não consegui ler o arquivo.'));
      reader.readAsDataURL(file);
    });
    return { fileName: file.name, mime: 'application/pdf', dataUrl };
  }
  if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
    throw new Error('Comprovante deve ser imagem JPG/PNG ou PDF.');
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Não consegui preparar a imagem.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return {
    fileName: file.name.replace(/\.[^.]+$/, '') + '.jpg',
    mime: 'image/jpeg',
    dataUrl: canvas.toDataURL('image/jpeg', 0.82),
  };
}

const FINANCIAL_LABEL: Record<string, string> = {
  AGUARDANDO_PAGAMENTO: 'Aguardando pagamento',
  COMPROVANTE_ENVIADO: 'Comprovante enviado — a loja vai conferir',
  PAGAMENTO_EM_ANALISE: 'Pagamento em análise',
  PAGAMENTO_APROVADO: 'Pagamento aprovado',
  PAGAMENTO_RECUSADO: 'Pagamento recusado — envie um novo comprovante',
  REEMBOLSO: 'Reembolso',
};

interface CartLine { productId: string; size?: string; quantity: number; beverageMode?: 'UNIDADE'|'CAIXA'; temperature?: 'NATURAL'|'GELADA' }

export const PublicCatalog: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<PublicCatalogData | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Todos');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [sizeChoice, setSizeChoice] = useState<Record<string, string>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [pickupId, setPickupId] = useState('');
  const [pickupReference, setPickupReference] = useState('');
  const [bevMode,setBevMode]=useState<'UNIDADE'|'CAIXA'>('UNIDADE'); const [bevTemp,setBevTemp]=useState<'NATURAL'|'GELADA'>('NATURAL');
  const [fulfillment,setFulfillment]=useState<'RETIRADA'|'ENTREGA'>('RETIRADA'); const [deliveryAddress,setDeliveryAddress]=useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [confirmation, setConfirmation] = useState<PublicOrderConfirmation | null>(null);
  const [paymentOption, setPaymentOption] = useState<'PIX' | 'PRESENCIAL'>('PRESENCIAL');
  const [receipt, setReceipt] = useState<PublicReceiptInput | null>(null);
  const [receiptError, setReceiptError] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState('');
  const [clientOrderKey] = useState(() => Math.random().toString(36).slice(2) + Date.now().toString(36));

  useEffect(() => {
    api.publicCatalog(token)
      .then((res) => { setData(res); setPickupId(res.pickupLocations[0]?.id || ''); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Catálogo indisponível.'));
  }, [token]);

  const categories = useMemo(
    () => ['Todos', ...Array.from(new Set((data?.products || []).map((p) => p.category)))],
    [data],
  );
  const products = useMemo(() => (data?.products || []).filter((p) =>
    (category === 'Todos' || p.category === category) &&
    p.name.toLowerCase().includes(search.trim().toLowerCase())), [data, category, search]);

  const productById = useMemo(() => new Map((data?.products || []).map((p) => [p.id, p])), [data]);
  const cartCount = cart.reduce((acc, l) => acc + l.quantity, 0);
  const linePrice = (l: CartLine) => { const p=productById.get(l.productId); if(!p) return 0; if(!p.beverage) return p.price*l.quantity;
    const unit=l.beverageMode==='CAIXA'?(l.temperature==='GELADA'?p.beverage.coldCasePrice:p.beverage.casePrice):(l.temperature==='GELADA'?p.beverage.coldUnitPrice:p.price);
    const units=l.quantity*(l.beverageMode==='CAIXA'?p.beverage.unitsPerCase:1);
    return unit*l.quantity+(p.beverage.returnable?units*p.beverage.depositValue:0); };
  const cartTotal = cart.reduce((acc,l)=>acc+linePrice(l),0) + (fulfillment==='ENTREGA'?(data?.defaultDeliveryFee||0):0);
  const pixPayload = data?.pix && cartTotal > 0 ? buildPixPayload(data.pix, cartTotal) : '';

  useEffect(() => {
    if (!pixPayload || paymentOption !== 'PIX') { setQrDataUrl(''); return; }
    let alive = true;
    QRCode.toDataURL(pixPayload, { width: 260, margin: 1 })
      .then((url) => { if (alive) setQrDataUrl(url); })
      .catch(() => { if (alive) setQrDataUrl(''); });
    return () => { alive = false; };
  }, [pixPayload, paymentOption]);

  const attachReceipt = async (file: File | undefined, afterOrder = false) => {
    if (!file) return;
    setReceiptError('');
    try {
      const prepared = await readReceiptFile(file);
      if (afterOrder && confirmation?.orderId && confirmation.accessToken) {
        const res = await api.publicCatalogReceipt(token, confirmation.orderId, {
          accessToken: confirmation.accessToken,
          receipt: prepared,
        });
        setConfirmation({ ...res.order, orderId: confirmation.orderId, accessToken: confirmation.accessToken });
      } else {
        setReceipt(prepared);
      }
    } catch (e) {
      setReceiptError(e instanceof Error ? e.message : 'Não consegui anexar o comprovante.');
    }
  };
  const copyText = async (text: string, label: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(label); }
    catch { setCopied(''); }
  };

  const addToCart = (productId: string) => {
    const product = productById.get(productId);
    if (!product || !product.available) return;
    const size = product.sizes.length ? sizeChoice[productId] : undefined;
    if (product.sizes.length && !size) { alert('Escolha a numeração antes de adicionar.'); return; }
    setCart((prev) => {
      const found = prev.find((l) => l.productId === productId && l.size === size && l.beverageMode === (product.beverage?bevMode:undefined) && l.temperature === (product.beverage?bevTemp:undefined));
      if (found) return prev.map((l) => (l === found ? { ...l, quantity: Math.min(99, l.quantity + 1) } : l));
      return [...prev, { productId, size, quantity: 1, ...(product.beverage?{beverageMode:bevMode,temperature:bevTemp}:{}) }];
    });
  };
  const changeQty = (line: CartLine, delta: number) => {
    setCart((prev) => prev
      .map((l) => (l === line ? { ...l, quantity: l.quantity + delta } : l))
      .filter((l) => l.quantity > 0));
  };

  const sendOrder = async () => {
    setSendError('');
    if (!cart.length) { setSendError('Adicione pelo menos um produto.'); return; }
    if (name.trim().length < 2) { setSendError('Informe o seu nome.'); return; }
    if (phone.replace(/\D/g, '').length < 10) { setSendError('Informe um telefone/WhatsApp válido com DDD.'); return; }
    if (!pickupId) { setSendError('Escolha a loja de retirada.'); return; }
    setSending(true);
    try {
      const res = await api.publicCatalogOrder(token, {
        customerName: name.trim(),
        customerPhone: phone,
        notes: notes.trim() || undefined,
        pickupLocationId: pickupId,
        pickupReference: pickupReference.trim() || undefined,
        clientOrderKey,
        paymentOption,
        ...(paymentOption === 'PIX' && receipt ? { receipt } : {}),
        fulfillment, deliveryAddress: fulfillment==='ENTREGA'?deliveryAddress:undefined,
        items: cart.map((l) => ({ productId: l.productId, quantity: l.quantity, size: l.size, beverageMode:l.beverageMode, temperature:l.temperature })),
      });
      setConfirmation(res.order);
      setCart([]);
      setCartOpen(false);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Não foi possível enviar o pedido. Tente de novo.');
    } finally {
      setSending(false);
    }
  };

  if (error) {
    return (
      <div className="min-h-screen bg-[#f7efe6] flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl border border-stone-200 shadow-xl p-8 max-w-md text-center space-y-3">
          <Store className="w-10 h-10 mx-auto text-amber-700" />
          <h1 className="text-xl font-serif font-bold text-stone-900">Catálogo indisponível</h1>
          <p className="text-sm text-stone-600">{error}</p>
        </div>
      </div>
    );
  }
  if (!data) {
    return <div className="min-h-screen bg-[#f7efe6] flex items-center justify-center text-stone-600 text-sm">Carregando catálogo…</div>;
  }

  if (confirmation) {
    return (
      <div className="min-h-screen bg-[#f7efe6] p-4 py-10">
        <div className="max-w-lg mx-auto bg-white rounded-3xl border border-stone-200 shadow-xl p-6 sm:p-8 space-y-4">
          <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
          <h1 className="text-2xl font-serif font-bold text-center text-stone-900">Pedido enviado!</h1>
          <p className="text-center text-sm text-stone-600">
            Pedido <strong className="text-stone-900">{confirmation.number}</strong> aguardando confirmação da loja.
          </p>
          <div className="bg-[#fffaf3] border border-[#e7d8c6] rounded-2xl p-4 space-y-2 text-sm">
            {confirmation.items.map((i, idx) => (
              <div key={idx} className="flex justify-between gap-3">
                <span>{i.quantity}× {i.productName}{i.size ? ` (nº ${i.size})` : ''}</span>
                <span className="font-semibold">{money(i.total)}</span>
              </div>
            ))}
            <div className="border-t border-[#e7d8c6] pt-2 flex justify-between font-bold">
              <span>Total</span><span>{money(confirmation.total)}</span>
            </div>
          </div>
          <div className="text-sm text-stone-700 space-y-1">
            <p><strong>Retirada na loja:</strong> {confirmation.pickupLocationName}</p>
            {confirmation.pickupAddress && <p className="text-stone-500">{confirmation.pickupAddress}</p>}
            <p><strong>Pagamento:</strong> {confirmation.paymentOption === 'PIX' ? 'Pix' : 'presencial na loja, no momento da retirada'}.</p>
            <p><strong>Status do pagamento:</strong> {FINANCIAL_LABEL[confirmation.financialStatus] || confirmation.financialStatus}</p>
            {confirmation.paymentOption === 'PIX' && confirmation.pix && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 space-y-1.5">
                <p className="font-bold text-emerald-900">Pix de {money(confirmation.total)}</p>
                <p>Beneficiário: {confirmation.pix.beneficiary}{confirmation.pix.bank ? ` · ${confirmation.pix.bank}` : ''}</p>
                <p className="break-all text-xs">Chave: {confirmation.pix.key}</p>
                <div className="flex gap-2 pt-1">
                  <button onClick={() => void copyText(confirmation.pix!.key, 'chave')}
                    className="flex items-center gap-1.5 bg-emerald-700 text-white rounded-xl px-3 py-2 text-xs font-bold">
                    <Copy className="w-3.5 h-3.5" /> {copied === 'chave' ? 'Chave copiada' : 'Copiar chave Pix'}
                  </button>
                  <button onClick={() => void copyText(confirmation.pix!.payload, 'payload')}
                    className="flex items-center gap-1.5 bg-white border border-emerald-300 text-emerald-800 rounded-xl px-3 py-2 text-xs font-bold">
                    <QrCode className="w-3.5 h-3.5" /> {copied === 'payload' ? 'Pix copiado' : 'Pix copia e cola'}
                  </button>
                </div>
                <p className="text-xs text-emerald-800">O envio do comprovante não confirma o pagamento: a loja confere e aprova.</p>
              </div>
            )}
            {confirmation.paymentOption === 'PIX' && confirmation.orderId && confirmation.accessToken
              && confirmation.financialStatus !== 'PAGAMENTO_APROVADO' && (
              <div className="space-y-2">
                <label className="flex items-center justify-center gap-2 bg-[#8a4b2a] text-white font-bold rounded-2xl py-3 text-sm cursor-pointer">
                  <Paperclip className="w-4 h-4" />
                  {confirmation.hasReceipt ? 'SUBSTITUIR COMPROVANTE' : 'ANEXAR COMPROVANTE'}
                  <input type="file" accept="image/jpeg,image/png,application/pdf" className="hidden"
                    onChange={(e) => void attachReceipt(e.target.files?.[0], true)} />
                </label>
                {receiptError && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{receiptError}</p>}
              </div>
            )}
          </div>
          <p className="text-xs text-stone-500 text-center">Guarde o número do pedido. A loja confirma a disponibilidade antes da retirada.</p>
        </div>
      </div>
    );
  }

  const cartPanel = (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-serif font-bold text-lg text-stone-900">Seu pedido</h2>
        <button className="lg:hidden p-1.5 text-stone-400" onClick={() => setCartOpen(false)} aria-label="Fechar carrinho"><X className="w-5 h-5" /></button>
      </div>
      {cart.length === 0 ? (
        <p className="text-sm text-stone-500">Nenhum produto ainda. Toque em “Adicionar ao pedido”.</p>
      ) : (
        <>
          <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
            {cart.map((line, idx) => {
              const p = productById.get(line.productId);
              if (!p) return null;
              return (
                <div key={idx} className="flex items-center gap-3 text-sm">
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-stone-900 truncate">{p.name}{line.size ? ` · nº ${line.size}` : ''}</p>
                    <p className="text-stone-500">{line.beverageMode==='CAIXA'?'Caixa':line.beverageMode?'Unidade':''} {line.temperature||''} {p.beverage?.returnable?'· com caução':''}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button className="p-1.5 rounded-lg border border-stone-200" onClick={() => changeQty(line, -1)} aria-label="Diminuir"><Minus className="w-3.5 h-3.5" /></button>
                    <span className="w-7 text-center font-bold">{line.quantity}</span>
                    <button className="p-1.5 rounded-lg border border-stone-200" onClick={() => changeQty(line, 1)} aria-label="Aumentar"><Plus className="w-3.5 h-3.5" /></button>
                    <button className="p-1.5 text-rose-600" onClick={() => setCart((prev) => prev.filter((l) => l !== line))} aria-label="Remover"><Trash2 className="w-4 h-4" /></button>
                  </div>
                  <span className="w-20 text-right font-semibold">{money(linePrice(line))}</span>
                </div>
              );
            })}
          </div>
          <div className="border-t border-stone-200 pt-3 space-y-2 text-sm">
            <div className="flex justify-between"><span>Forma de entrega</span><strong>Retirada na loja</strong></div>
            <div>
              <p className="text-xs font-bold text-stone-600 mb-1.5">FORMA DE PAGAMENTO</p>
              <div className="grid grid-cols-2 gap-2">
                <button disabled={!data.pix} onClick={() => setPaymentOption('PIX')}
                  className={`rounded-xl py-2.5 text-xs font-bold border disabled:opacity-40 ${paymentOption === 'PIX' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white border-stone-200 text-stone-700'}`}>
                  PIX{data.pix ? '' : ' (indisponível)'}
                </button>
                <button onClick={() => setPaymentOption('PRESENCIAL')}
                  className={`rounded-xl py-2.5 text-xs font-bold border ${paymentOption === 'PRESENCIAL' ? 'bg-[#8a4b2a] text-white border-[#8a4b2a]' : 'bg-white border-stone-200 text-stone-700'}`}>
                  Pagamento na loja
                </button>
              </div>
            </div>
            {paymentOption === 'PIX' && data.pix && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 space-y-2">
                <p className="font-bold text-emerald-900">Pague {money(cartTotal)} no Pix</p>
                {qrDataUrl && <img src={qrDataUrl} alt="QR Code Pix" className="w-44 h-44 mx-auto rounded-xl bg-white p-1" />}
                <p className="text-xs text-stone-700">Beneficiário: <strong>{data.pix.beneficiary}</strong>{data.pix.bank ? ` · ${data.pix.bank}` : ''}</p>
                <p className="text-xs break-all text-stone-600">Chave: {data.pix.key}</p>
                <div className="flex gap-2">
                  <button onClick={() => void copyText(data.pix!.key, 'chave')}
                    className="flex-1 flex items-center justify-center gap-1.5 bg-emerald-700 text-white rounded-xl px-3 py-2 text-xs font-bold">
                    <Copy className="w-3.5 h-3.5" /> {copied === 'chave' ? 'Chave copiada' : 'Copiar chave Pix'}
                  </button>
                  <button onClick={() => void copyText(pixPayload, 'payload')}
                    className="flex-1 flex items-center justify-center gap-1.5 bg-white border border-emerald-300 text-emerald-800 rounded-xl px-3 py-2 text-xs font-bold">
                    <QrCode className="w-3.5 h-3.5" /> {copied === 'payload' ? 'Pix copiado' : 'Pix copia e cola'}
                  </button>
                </div>
                <label className="flex items-center justify-center gap-2 bg-white border border-emerald-300 text-emerald-800 font-bold rounded-xl py-2.5 text-xs cursor-pointer">
                  <Paperclip className="w-4 h-4" /> {receipt ? 'SUBSTITUIR COMPROVANTE' : 'ANEXAR COMPROVANTE'}
                  <input type="file" accept="image/jpeg,image/png,application/pdf" className="hidden"
                    onChange={(e) => void attachReceipt(e.target.files?.[0])} />
                </label>
                {receipt && (
                  <div className="space-y-1">
                    <p className="text-xs text-emerald-800">Comprovante anexado: {receipt.fileName}</p>
                    {receipt.mime !== 'application/pdf' && (
                      <img src={receipt.dataUrl} alt="Comprovante anexado" className="max-h-40 mx-auto rounded-xl border border-emerald-200" />
                    )}
                  </div>
                )}
                {receiptError && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{receiptError}</p>}
                <p className="text-[11px] text-emerald-800">Você pode enviar o pedido e anexar o comprovante depois. A loja confere antes de aprovar.</p>
              </div>
            )}
            <div className="flex justify-between text-base font-bold"><span>Total</span><span>{money(cartTotal)}</span></div>
          </div>
          <div className="space-y-2">
            <label className="block text-xs font-bold text-stone-600">LOJA DE RETIRADA</label>
            {data.products.some(p=>p.beverage) && <div className="flex flex-wrap gap-2">
              {(['UNIDADE','CAIXA'] as const).map(m=><button key={m} onClick={()=>setBevMode(m)} className={`px-3 py-1.5 rounded-full text-xs font-bold border ${bevMode===m?'bg-amber-600 text-white':'bg-white'}`}>{m==='CAIXA'?'Caixa/engradado':'Unidade'}</button>)}
              {(['NATURAL','GELADA'] as const).map(t=><button key={t} onClick={()=>setBevTemp(t)} className={`px-3 py-1.5 rounded-full text-xs font-bold border ${bevTemp===t?'bg-sky-600 text-white':'bg-white'}`}>{t}</button>)}
              <select value={fulfillment} onChange={(e)=>setFulfillment(e.target.value as any)} className="px-2 py-1.5 border rounded-full text-xs"><option value="RETIRADA">Retirada</option><option value="ENTREGA">Entrega (+{money(data.defaultDeliveryFee||0)})</option></select>
              {fulfillment==='ENTREGA' && <input value={deliveryAddress} onChange={(e)=>setDeliveryAddress(e.target.value)} placeholder="Endereço de entrega" className="w-full px-3 py-2 border rounded-xl text-sm"/>}
            </div>}
            {data.pickupLocations.map((loc) => (
              <label key={loc.id} className={`block border rounded-2xl p-3 cursor-pointer text-sm ${pickupId === loc.id ? 'border-amber-600 bg-amber-50' : 'border-stone-200 bg-white'}`}>
                <span className="flex items-start gap-2">
                  <input type="radio" name="pickup" className="mt-1" checked={pickupId === loc.id} onChange={() => setPickupId(loc.id)} />
                  <span>
                    <strong className="text-stone-900">{loc.name}</strong>
                    <span className="block text-stone-500">{[loc.address, loc.neighborhood, loc.city].filter(Boolean).join(' - ')}</span>
                    {loc.reference && <span className="block text-stone-400 text-xs">{loc.reference}</span>}
                  </span>
                </span>
              </label>
            ))}
            <input value={pickupReference} onChange={(e) => setPickupReference(e.target.value)}
              placeholder="Referência do local (opcional)" className="w-full border border-stone-200 rounded-xl px-3 py-2.5 text-sm" />
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome *"
              className="w-full border border-stone-200 rounded-xl px-3 py-2.5 text-sm" />
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefone / WhatsApp com DDD *"
              inputMode="tel" className="w-full border border-stone-200 rounded-xl px-3 py-2.5 text-sm" />
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Observações (opcional)" rows={2}
              className="w-full border border-stone-200 rounded-xl px-3 py-2.5 text-sm" />
          </div>
          {sendError && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{sendError}</p>}
          <button onClick={sendOrder} disabled={sending}
            className="w-full bg-[#8a4b2a] hover:bg-[#74401f] disabled:opacity-60 text-white font-bold rounded-2xl py-3.5 text-sm">
            {sending ? 'Enviando…' : 'ENVIAR PEDIDO'}
          </button>
          <p className="text-[11px] text-stone-400 text-center">{paymentOption === 'PIX' ? 'Pix conferido pela loja antes da aprovação.' : 'Pagamento presencial na loja, na retirada.'}</p>
        </>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f7efe6] text-stone-900 font-sans pb-24 lg:pb-10">
      <header className="bg-[#fffaf3] border-b border-[#e7d8c6] sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center gap-3">
          {data.store.logoDataUrl
            ? <img src={data.store.logoDataUrl} alt={data.store.name} className="h-12 w-12 rounded-2xl object-contain bg-white border border-stone-200" />
            : <BrandMark className="h-12 w-12 shrink-0" />}
          <div className="flex-1 min-w-0">
            <h1 className="font-serif font-bold text-xl sm:text-2xl truncate">{data.store.name}</h1>
            <p className="text-xs text-stone-500">Catálogo digital · peça e retire na loja · Pix ou pagamento presencial</p>
          </div>
          <button onClick={() => setCartOpen(true)} className="relative bg-[#8a4b2a] text-white rounded-2xl px-4 py-2.5 text-sm font-bold flex items-center gap-2 lg:hidden">
            <ShoppingBag className="w-4 h-4" /> Pedido
            {cartCount > 0 && <span className="absolute -top-2 -right-2 bg-amber-500 text-white text-[11px] font-bold rounded-full w-5 h-5 flex items-center justify-center">{cartCount}</span>}
          </button>
        </div>
        <div className="max-w-6xl mx-auto px-4 pb-4 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar produto…"
              className="w-full bg-white border border-stone-200 rounded-2xl pl-10 pr-4 py-3 text-sm" />
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {categories.map((c) => (
              <button key={c} onClick={() => setCategory(c)}
                className={`shrink-0 px-4 py-2 rounded-full text-xs font-bold border ${category === c ? 'bg-[#8a4b2a] text-white border-[#8a4b2a]' : 'bg-white text-stone-600 border-stone-200'}`}>
                {c}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 grid lg:grid-cols-[1fr_360px] gap-6 items-start">
        <section>
          {products.length === 0 ? (
            <p className="text-sm text-stone-500 bg-white border border-stone-200 rounded-3xl p-8 text-center">Nenhum produto encontrado.</p>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
              {products.map((p) => (
                <article key={p.id} className="bg-white rounded-3xl border border-stone-200 overflow-hidden flex flex-col shadow-xs">
                  <div className="aspect-square bg-[#fffaf3] flex items-center justify-center overflow-hidden">
                    {p.imageUrl
                      ? <img src={p.imageUrl} alt={p.name} className="w-full h-full object-cover" loading="lazy" />
                      : <Store className="w-10 h-10 text-stone-300" />}
                  </div>
                  <div className="p-3 sm:p-4 flex flex-col gap-1.5 flex-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700">{p.category}</span>
                    <h3 className="font-semibold text-sm leading-snug">{p.name}</h3>
                    {p.description && <p className="text-xs text-stone-500 line-clamp-2">{p.description}</p>}
                    <p className={`text-[11px] font-bold ${p.available ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {p.available ? 'Disponível' : 'Esgotado'}
                    </p>
                    {p.sizes.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 py-1">
                        {p.sizes.map((s) => (
                          <button key={s.size} disabled={!s.available}
                            onClick={() => setSizeChoice((prev) => ({ ...prev, [p.id]: s.size }))}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border disabled:opacity-35 disabled:line-through ${sizeChoice[p.id] === s.size ? 'bg-[#8a4b2a] text-white border-[#8a4b2a]' : 'bg-white border-stone-200 text-stone-700'}`}>
                            {s.size}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="mt-auto pt-2 space-y-2">
                      <p className="font-serif font-bold text-lg">{money(p.price)}</p>
                      <button disabled={!p.available} onClick={() => addToCart(p.id)}
                        className="w-full bg-[#8a4b2a] hover:bg-[#74401f] disabled:bg-stone-200 disabled:text-stone-400 text-white font-bold rounded-xl py-2.5 text-xs">
                        ADICIONAR AO PEDIDO
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        <aside className="hidden lg:block bg-white rounded-3xl border border-stone-200 shadow-xs p-5 sticky top-44">
          {cartPanel}
        </aside>
      </main>

      {cartOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-stone-900/40" onClick={() => setCartOpen(false)} />
          <div className="absolute inset-x-0 bottom-0 max-h-[88vh] overflow-y-auto bg-white rounded-t-3xl p-5">
            {cartPanel}
          </div>
        </div>
      )}
      {!cartOpen && cartCount > 0 && (
        <button onClick={() => setCartOpen(true)}
          className="fixed bottom-4 inset-x-4 z-30 lg:hidden bg-[#8a4b2a] text-white font-bold rounded-2xl py-4 text-sm shadow-xl flex items-center justify-center gap-2">
          <ShoppingBag className="w-4 h-4" /> Ver pedido · {cartCount} item(ns) · {money(cartTotal)}
        </button>
      )}
      <footer className="text-center text-[11px] text-stone-400 pb-6">PDV Gestão · Herculano Gestor</footer>
    </div>
  );
};
