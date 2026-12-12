import React, { useEffect, useMemo, useState } from 'react';
import {
  Store, Link2, Copy, MessageCircle, RefreshCw, Eye, Power, Plus, Trash2,
  Search, Phone, MapPin, PackageCheck, Wallet, QrCode, FileCheck2, Check, Ban, Eye as EyeIcon,
} from 'lucide-react';
import { db } from '../services/db';
import { useAuth } from '../context/AuthContext';
import {
  CATALOG_FINANCIAL_STATUS_LABELS, CATALOG_ORDER_STATUS_LABELS, CatalogOrder,
  CatalogOrderStatus, PickupLocation,
} from '../types';

const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const NEXT_STATUS: Partial<Record<CatalogOrderStatus, CatalogOrderStatus[]>> = {
  AGUARDANDO_CONFIRMACAO: ['CONFIRMADO', 'EM_SEPARACAO', 'PRONTO_RETIRADA', 'CANCELADO'],
  CONFIRMADO: ['EM_SEPARACAO', 'PRONTO_RETIRADA', 'CANCELADO'],
  EM_SEPARACAO: ['PRONTO_RETIRADA', 'CANCELADO'],
  PRONTO_RETIRADA: ['CANCELADO'],
};
const STATUS_COLOR: Record<CatalogOrderStatus, string> = {
  AGUARDANDO_CONFIRMACAO: 'bg-amber-50 text-amber-800 border-amber-200',
  CONFIRMADO: 'bg-sky-50 text-sky-800 border-sky-200',
  EM_SEPARACAO: 'bg-violet-50 text-violet-800 border-violet-200',
  PRONTO_RETIRADA: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  RETIRADO: 'bg-stone-100 text-stone-600 border-stone-200',
  CANCELADO: 'bg-rose-50 text-rose-700 border-rose-200',
};

export const Catalog: React.FC = () => {
  const { hasPermission } = useAuth();
  const [, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const catalog = db.getCatalog();
  const settings = db.getSettings();
  const [message, setMessage] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'TODOS' | CatalogOrderStatus>('TODOS');
  const [locations, setLocations] = useState<PickupLocation[]>(catalog.pickupLocations);
  const [payOrder, setPayOrder] = useState<CatalogOrder | null>(null);
  const [payMethod, setPayMethod] = useState<'DINHEIRO' | 'PIX' | 'DEBITO' | 'CREDITO'>('PIX');
  const [received, setReceived] = useState('');
  const [pixForm, setPixForm] = useState({
    key: catalog.pix?.key || '', beneficiary: catalog.pix?.beneficiary || '',
    bank: catalog.pix?.bank || '', city: catalog.pix?.city || '',
  });
  const [receiptOrder, setReceiptOrder] = useState<CatalogOrder | null>(null);
  const [transactionId, setTransactionId] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  useEffect(() => {
    void db.refreshFromServer().then((ok) => {
      if (ok) {
        const fresh = db.getCatalog();
        setLocations(fresh.pickupLocations);
        setPixForm({
          key: fresh.pix?.key || '', beneficiary: fresh.pix?.beneficiary || '',
          bank: fresh.pix?.bank || '', city: fresh.pix?.city || '',
        });
        refresh();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const link = catalog.token ? `${window.location.origin}/catalogo/${catalog.token}` : '';
  const canConfigure = hasPermission('catalog.configure');
  const canShare = hasPermission('catalog.share');
  const canUpdate = hasPermission('catalog.updateStatus');
  const canSell = hasPermission('pdv.sell');
  const canApprove = hasPermission('catalog.approvePayment');
  const pendingReconciliation = db.getPendingReconciliationSales();
  const activeRegister = db.getActiveCashRegister();

  const orders = useMemo(() => catalog.orders.filter((o) =>
    (statusFilter === 'TODOS' || o.status === statusFilter) &&
    (o.number.toLowerCase().includes(orderSearch.trim().toLowerCase()) ||
      o.customerName.toLowerCase().includes(orderSearch.trim().toLowerCase()) ||
      o.customerPhone.includes(orderSearch.replace(/\D/g, '')))),
  [catalog.orders, statusFilter, orderSearch]);

  const act = (result: { success: boolean; error?: string }, okMsg: string) => {
    setMessage(result.success ? okMsg : (result.error || 'Não foi possível concluir.'));
    if (result.success) { setLocations(db.getCatalog().pickupLocations); refresh(); }
  };

  const copyLink = async () => {
    try { await navigator.clipboard.writeText(link); setMessage('Link copiado.'); }
    catch { setMessage('Não consegui copiar automaticamente; selecione o link e copie.'); }
  };
  const shareWhatsApp = () => {
    const text = encodeURIComponent(`Olá! Veja nosso catálogo, monte seu pedido e retire na loja (Pix ou pagamento presencial): ${link}`);
    window.open(`https://wa.me/?text=${text}`, '_blank');
  };

  const updateLocation = (id: string, patch: Partial<PickupLocation>) =>
    setLocations((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const addLocation = () => setLocations((prev) => [...prev, {
    id: 'loc_' + Date.now(), name: '', address: '', neighborhood: '', city: '', reference: '', active: true,
  }]);

  const confirmPayment = () => {
    if (!payOrder) return;
    const value = payMethod === 'DINHEIRO' ? Number(received.replace(',', '.')) || payOrder.total : undefined;
    const result = db.registerCatalogOrderPayment(payOrder.id, payMethod, value);
    if (result.success) {
      setPayOrder(null);
      setMessage(`Pedido ${payOrder.number} pago e retirado${result.sale ? ` — venda #${result.sale.saleNumber} registrada no caixa` : ''}.`);
      refresh();
    } else {
      setMessage(result.error || 'Não foi possível registrar o pagamento.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-serif font-bold text-stone-900 flex items-center gap-2">
            <Store className="w-6 h-6 text-[#8a4b2a]" /> Catálogo Digital
          </h1>
          <p className="text-sm text-stone-500 mt-1">
            Compartilhe o link, receba pedidos e organize a retirada na loja. Pix com comprovante conferido ou pagamento presencial.
          </p>
        </div>
        <button onClick={() => void db.refreshFromServer().then((ok) => { setMessage(ok ? 'Pedidos atualizados.' : 'Sem conexão com o servidor agora.'); refresh(); })}
          className="flex items-center gap-2 bg-white border border-stone-200 rounded-xl px-4 py-2.5 text-xs font-bold text-stone-700">
          <RefreshCw className="w-4 h-4" /> Atualizar pedidos
        </button>
      </div>

      {message && <p className="text-sm bg-[#fffaf3] border border-[#e7d8c6] text-stone-800 rounded-2xl px-4 py-3">{message}</p>}

      <section className="bg-white rounded-3xl border border-stone-200 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif font-bold text-lg">Link do catálogo</h2>
            <p className="text-xs text-stone-500">
              {catalog.enabled
                ? 'Catálogo ativo: o cliente só vê os produtos e envia o próprio pedido, sem acesso ao sistema.'
                : 'Catálogo desativado: o link público não funciona.'}
            </p>
          </div>
          <span className={`text-[11px] font-bold px-3 py-1.5 rounded-full border ${catalog.enabled ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-stone-100 text-stone-500 border-stone-200'}`}>
            {catalog.enabled ? 'ATIVO' : 'DESATIVADO'}
          </span>
        </div>
        {link && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input readOnly value={link} onFocus={(e) => e.target.select()}
              className="flex-1 bg-[#fffaf3] border border-[#e7d8c6] rounded-xl px-3 py-2.5 text-xs text-stone-700" />
            <div className="flex gap-2">
              <button disabled={!canShare} onClick={copyLink} className="flex items-center gap-1.5 bg-stone-900 text-white rounded-xl px-3.5 py-2.5 text-xs font-bold disabled:opacity-40">
                <Copy className="w-3.5 h-3.5" /> Copiar
              </button>
              <button disabled={!canShare} onClick={shareWhatsApp} className="flex items-center gap-1.5 bg-emerald-600 text-white rounded-xl px-3.5 py-2.5 text-xs font-bold disabled:opacity-40">
                <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
              </button>
              <a href={link} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 bg-white border border-stone-200 text-stone-700 rounded-xl px-3.5 py-2.5 text-xs font-bold">
                <Eye className="w-3.5 h-3.5" /> Visualizar
              </a>
            </div>
          </div>
        )}
        {canConfigure ? (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => act(db.setCatalogEnabled(!catalog.enabled), catalog.enabled ? 'Catálogo desativado.' : 'Catálogo ativado e link gerado.')}
              className="flex items-center gap-1.5 bg-[#8a4b2a] text-white rounded-xl px-4 py-2.5 text-xs font-bold">
              <Power className="w-3.5 h-3.5" /> {catalog.enabled ? 'Desativar catálogo' : 'Ativar catálogo e gerar link'}
            </button>
            {catalog.token && (
              <button onClick={() => { if (window.confirm('Gerar um link novo? O link atual para de funcionar na hora.')) act(db.regenerateCatalogToken(), 'Novo link gerado; o anterior foi invalidado.'); }}
                className="flex items-center gap-1.5 bg-white border border-stone-200 text-stone-700 rounded-xl px-4 py-2.5 text-xs font-bold">
                <Link2 className="w-3.5 h-3.5" /> Gerar novo link
              </button>
            )}
          </div>
        ) : (
          <p className="text-xs text-stone-400">Ativar, desativar e gerar novo link é do administrador.</p>
        )}
        <p className="text-xs text-stone-500">
          Produtos exibidos: os cadastrados, ativos e com preço válido. Produto desativado some do catálogo automaticamente.
        </p>
      </section>

      <section className="bg-white rounded-3xl border border-stone-200 shadow-xs p-5 space-y-4">
        <div>
          <h2 className="font-serif font-bold text-lg">Locais de retirada</h2>
          <p className="text-xs text-stone-500">
            Sem local cadastrado, o cliente retira em <strong>{settings.storeName}</strong> ({settings.address || 'endereço das Configurações'}).
            Cadastre filiais/locais autorizados abaixo; o cliente só escolhe entre eles.
          </p>
        </div>
        {locations.map((loc) => (
          <div key={loc.id} className="border border-stone-200 rounded-2xl p-4 grid sm:grid-cols-2 gap-2.5">
            <input disabled={!canConfigure} value={loc.name} onChange={(e) => updateLocation(loc.id, { name: e.target.value })}
              placeholder="Nome do local *" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
            <input disabled={!canConfigure} value={loc.address} onChange={(e) => updateLocation(loc.id, { address: e.target.value })}
              placeholder="Endereço completo" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
            <input disabled={!canConfigure} value={loc.neighborhood || ''} onChange={(e) => updateLocation(loc.id, { neighborhood: e.target.value })}
              placeholder="Bairro" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
            <input disabled={!canConfigure} value={loc.city || ''} onChange={(e) => updateLocation(loc.id, { city: e.target.value })}
              placeholder="Cidade" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
            <input disabled={!canConfigure} value={loc.reference || ''} onChange={(e) => updateLocation(loc.id, { reference: e.target.value })}
              placeholder="Referência de localização" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input type="checkbox" disabled={!canConfigure} checked={loc.active}
                  onChange={(e) => updateLocation(loc.id, { active: e.target.checked })} /> Ativo para retirada
              </label>
              {canConfigure && (
                <button onClick={() => setLocations((prev) => prev.filter((l) => l.id !== loc.id))}
                  className="text-rose-600 text-xs font-bold flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Remover</button>
              )}
            </div>
          </div>
        ))}
        {canConfigure && (
          <div className="flex flex-wrap gap-2">
            <button onClick={addLocation} className="flex items-center gap-1.5 bg-white border border-stone-200 rounded-xl px-4 py-2.5 text-xs font-bold text-stone-700">
              <Plus className="w-3.5 h-3.5" /> Adicionar local
            </button>
            <button onClick={() => act(db.savePickupLocations(locations.filter((l) => l.name.trim())), 'Locais de retirada salvos.')}
              className="bg-[#8a4b2a] text-white rounded-xl px-4 py-2.5 text-xs font-bold">
              Salvar locais
            </button>
          </div>
        )}
      </section>

      <section className="bg-white rounded-3xl border border-stone-200 shadow-xs p-5 space-y-4">
        <div>
          <h2 className="font-serif font-bold text-lg flex items-center gap-2">
            <QrCode className="w-5 h-5 text-emerald-700" /> Pix da loja
          </h2>
          <p className="text-xs text-stone-500">
            {catalog.pix
              ? 'Pix ativo no catálogo: o cliente vê a chave, o QR Code com o valor do pedido e pode anexar o comprovante.'
              : 'Sem Pix cadastrado, o cliente só paga presencialmente na loja. Nenhuma chave é exibida sem cadastro.'}
          </p>
        </div>
        <div className="grid sm:grid-cols-2 gap-2.5">
          <input disabled={!canConfigure} value={pixForm.key} onChange={(e) => setPixForm({ ...pixForm, key: e.target.value })}
            placeholder="Chave Pix da empresa *" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
          <input disabled={!canConfigure} value={pixForm.beneficiary} onChange={(e) => setPixForm({ ...pixForm, beneficiary: e.target.value })}
            placeholder="Nome do beneficiário *" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
          <input disabled={!canConfigure} value={pixForm.bank} onChange={(e) => setPixForm({ ...pixForm, bank: e.target.value })}
            placeholder="Banco (opcional)" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
          <input disabled={!canConfigure} value={pixForm.city} onChange={(e) => setPixForm({ ...pixForm, city: e.target.value })}
            placeholder="Cidade do beneficiário (QR Code)" className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm disabled:bg-stone-50" />
        </div>
        {canConfigure ? (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => act(db.saveCatalogPixConfig(pixForm), 'Pix da loja salvo e ativo no catálogo.')}
              className="bg-emerald-700 text-white rounded-xl px-4 py-2.5 text-xs font-bold">Salvar Pix da loja</button>
            {catalog.pix && (
              <button onClick={() => { if (window.confirm('Remover o Pix do catálogo? O cliente volta a pagar só na loja.')) { act(db.saveCatalogPixConfig(null), 'Pix removido do catálogo.'); setPixForm({ key: '', beneficiary: '', bank: '', city: '' }); } }}
                className="bg-white border border-rose-200 text-rose-700 rounded-xl px-4 py-2.5 text-xs font-bold">Remover Pix</button>
            )}
          </div>
        ) : (
          <p className="text-xs text-stone-400">Configurar o Pix da loja é do administrador.</p>
        )}
        <p className="text-xs text-stone-500">
          Comprovante enviado não é pagamento confirmado: a venda só entra no financeiro e no fechamento após a aprovação.
        </p>
      </section>

      {pendingReconciliation.length > 0 && (
        <section className="bg-amber-50 rounded-3xl border border-amber-200 p-5 space-y-3">
          <h2 className="font-serif font-bold text-lg text-amber-900">Pix aguardando conciliação</h2>
          <p className="text-xs text-amber-800">
            Vendas Pix aprovadas com o caixa fechado. Concilie num caixa aberto para entrarem no fechamento, sem duplicar.
          </p>
          {pendingReconciliation.map((sale) => (
            <div key={sale.id} className="flex flex-wrap items-center gap-3 bg-white border border-amber-200 rounded-2xl p-3 text-sm">
              <span className="flex-1">
                <strong>{sale.catalogOrderNumber || `Venda #${sale.saleNumber}`}</strong>
                {' '}· {sale.customerName || 'Cliente'} · {money(sale.total)} · Pix
              </span>
              <button disabled={!canApprove || !activeRegister}
                onClick={() => act(db.conciliateCatalogSale(sale.id), `Venda do pedido ${sale.catalogOrderNumber || ''} conciliada no caixa aberto.`)}
                className="bg-amber-700 text-white rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-40">
                {activeRegister ? 'Conciliar no caixa aberto' : 'Abra o caixa para conciliar'}
              </button>
            </div>
          ))}
        </section>
      )}

      <section className="bg-white rounded-3xl border border-stone-200 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif font-bold text-lg">Pedidos recebidos</h2>
          <span className="text-xs text-stone-500">{catalog.orders.length} pedido(s) no histórico</span>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
            <input value={orderSearch} onChange={(e) => setOrderSearch(e.target.value)}
              placeholder="Buscar por número (PED-0001), cliente ou telefone…"
              className="w-full border border-stone-200 rounded-xl pl-10 pr-4 py-2.5 text-sm" />
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'TODOS' | CatalogOrderStatus)}
            className="border border-stone-200 rounded-xl px-3 py-2.5 text-sm bg-white">
            <option value="TODOS">Todos os status</option>
            {Object.entries(CATALOG_ORDER_STATUS_LABELS).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </div>
        {!activeRegister && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
            Caixa fechado: para registrar o pagamento de um pedido, abra o caixa primeiro.
          </p>
        )}
        {orders.length === 0 ? (
          <p className="text-sm text-stone-500 text-center py-8">Nenhum pedido neste filtro. Compartilhe o link do catálogo para começar a receber.</p>
        ) : (
          <div className="space-y-3">
            {orders.map((order) => (
              <article key={order.id} className="border border-stone-200 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-serif text-base">{order.number}</strong>
                  <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${STATUS_COLOR[order.status]}`}>
                    {CATALOG_ORDER_STATUS_LABELS[order.status]}
                  </span>
                  <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${order.paymentStatus === 'PAGO' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                    {(order.paymentOption || 'PRESENCIAL') === 'PIX' ? 'Pix' : 'Pagamento na loja'} · {CATALOG_FINANCIAL_STATUS_LABELS[order.financialStatus || (order.paymentStatus === 'PAGO' ? 'PAGAMENTO_APROVADO' : 'AGUARDANDO_PAGAMENTO')]}
                  </span>
                  <span className="text-xs text-stone-400 ml-auto">
                    {new Date(order.createdAt).toLocaleString('pt-BR')}
                  </span>
                </div>
                <div className="grid sm:grid-cols-2 gap-3 text-sm">
                  <div className="space-y-1">
                    <p><strong>{order.customerName}</strong></p>
                    <p className="text-stone-500 flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" /> {order.customerPhone}</p>
                    <p className="text-stone-500 flex items-start gap-1.5"><MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>Retirada: {order.pickupLocationName}{order.pickupAddress ? ` — ${order.pickupAddress}` : ''}
                      {order.pickupReference ? ` (ref.: ${order.pickupReference})` : ''}</span></p>
                    {order.notes && <p className="text-stone-500">Obs.: {order.notes}</p>}
                    {order.saleNumber && <p className="text-stone-500">Venda registrada: #{order.saleNumber} (origem Catálogo Digital)</p>}
                    {order.paymentReview && (
                      <p className="text-stone-500">
                        Conferência: {order.paymentReview.by} · {new Date(order.paymentReview.at).toLocaleString('pt-BR')}
                        {order.paymentReview.transactionId ? ` · transação ${order.paymentReview.transactionId}` : ''}
                        {order.paymentReview.reason ? ` · ${order.paymentReview.reason}` : ''}
                      </p>
                    )}
                  </div>
                  <div className="bg-[#fffaf3] border border-[#e7d8c6] rounded-xl p-3 space-y-1">
                    {order.items.map((i, idx) => (
                      <div key={idx} className="flex justify-between gap-3">
                        <span>{i.quantity}× {i.productName}{i.size ? ` (nº ${i.size})` : ''}</span>
                        <span className="font-semibold">{money(i.total)}</span>
                      </div>
                    ))}
                    <div className="border-t border-[#e7d8c6] pt-1.5 flex justify-between font-bold">
                      <span>Total</span><span>{money(order.total)}</span>
                    </div>
                  </div>
                </div>
                {order.status !== 'RETIRADO' && order.status !== 'CANCELADO' && (
                  <div className="flex flex-wrap gap-2">
                    {canUpdate && (NEXT_STATUS[order.status] || []).map((next) => (
                      <button key={next}
                        onClick={() => {
                          if (next === 'CANCELADO' && !window.confirm(`Cancelar o pedido ${order.number}?`)) return;
                          act(db.updateCatalogOrderStatus(order.id, next), `Pedido ${order.number}: ${CATALOG_ORDER_STATUS_LABELS[next]}.`);
                        }}
                        className={`rounded-xl px-3.5 py-2 text-xs font-bold border ${next === 'CANCELADO' ? 'border-rose-200 text-rose-700 bg-rose-50' : 'border-stone-200 text-stone-700 bg-white'}`}>
                        {CATALOG_ORDER_STATUS_LABELS[next]}
                      </button>
                    ))}
                    {order.receipt && (
                      <button onClick={() => { setReceiptOrder(order); setTransactionId(''); setRejectReason(''); }}
                        className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-2 text-xs font-bold">
                        <FileCheck2 className="w-3.5 h-3.5" /> Ver comprovante Pix
                      </button>
                    )}
                    {canApprove && order.financialStatus === 'PAGAMENTO_APROVADO' && order.status !== 'RETIRADO' && (
                      <button onClick={() => {
                          const reason = window.prompt(`Motivo do reembolso do pedido ${order.number}:`) || '';
                          if (window.confirm('Registrar reembolso? A venda ligada é cancelada e o estoque volta.')) {
                            act(db.refundCatalogPixPayment(order.id, reason), `Reembolso do pedido ${order.number} registrado.`);
                          }
                        }}
                        className="flex items-center gap-1.5 bg-white border border-rose-200 text-rose-700 rounded-xl px-3.5 py-2 text-xs font-bold">
                        <Ban className="w-3.5 h-3.5" /> Reembolso
                      </button>
                    )}
                    {canApprove && (order.paymentOption || 'PRESENCIAL') === 'PIX' && order.paymentStatus !== 'PAGO' && (
                      <>
                        <button onClick={() => act(db.markCatalogPaymentAnalysis(order.id), `Pedido ${order.number} em análise.`)}
                          className="flex items-center gap-1.5 bg-white border border-stone-200 text-stone-700 rounded-xl px-3.5 py-2 text-xs font-bold">
                          <EyeIcon className="w-3.5 h-3.5" /> Em análise
                        </button>
                        <button onClick={() => {
                            const result = db.approveCatalogPixPayment(order.id);
                            act(result, result.pendingReconciliation
                              ? `Pix do pedido ${order.number} aprovado. Caixa fechado: venda pendente de conciliação.`
                              : `Pix do pedido ${order.number} aprovado e lançado no caixa.`);
                          }}
                          className="flex items-center gap-1.5 bg-emerald-600 text-white rounded-xl px-4 py-2 text-xs font-bold">
                          <Check className="w-3.5 h-3.5" /> Aprovar Pix
                        </button>
                      </>
                    )}
                    {canSell && ((order.paymentOption || 'PRESENCIAL') !== 'PIX' || order.paymentStatus === 'PAGO') && (
                      <button onClick={() => { setPayOrder(order); setReceived(String(order.total).replace('.', ',')); }}
                        className="flex items-center gap-1.5 bg-emerald-600 text-white rounded-xl px-4 py-2 text-xs font-bold">
                        <Wallet className="w-3.5 h-3.5" />
                        {order.paymentStatus === 'PAGO' ? 'Finalizar retirada' : 'Registrar pagamento e finalizar retirada'}
                      </button>
                    )}
                    <a href={`https://wa.me/55${order.customerPhone.replace(/\D/g, '')}?text=${encodeURIComponent(`Olá, ${order.customerName}! Sobre o seu pedido ${order.number} para retirada em ${order.pickupLocationName}: `)}`}
                      target="_blank" rel="noreferrer"
                      className="flex items-center gap-1.5 bg-white border border-stone-200 text-stone-700 rounded-xl px-3.5 py-2 text-xs font-bold">
                      <MessageCircle className="w-3.5 h-3.5" /> Falar com o cliente
                    </a>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>


      {receiptOrder?.receipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-stone-900/50" onClick={() => setReceiptOrder(null)} />
          <div className="relative bg-white rounded-3xl shadow-xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-6 space-y-4">
            <h3 className="font-serif font-bold text-lg flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-emerald-700" /> Comprovante Pix — {receiptOrder.number}
            </h3>
            <p className="text-sm text-stone-600">
              {receiptOrder.customerName} · valor do pedido <strong>{money(receiptOrder.total)}</strong>.
              Confira o valor recebido e a identificação da transação antes de aprovar.
              Comprovante enviado não confirma o pagamento.
            </p>
            {receiptOrder.receipt.mime === 'application/pdf' ? (
              <a href={receiptOrder.receipt.dataUrl} target="_blank" rel="noreferrer"
                className="block text-center bg-stone-900 text-white font-bold rounded-2xl py-3 text-sm">
                Abrir comprovante em PDF
              </a>
            ) : (
              <img src={receiptOrder.receipt.dataUrl} alt="Comprovante Pix"
                className="w-full max-h-[50vh] object-contain rounded-2xl border border-stone-200 bg-stone-50" />
            )}
            <p className="text-xs text-stone-400">
              {receiptOrder.receipt.fileName} · enviado em {new Date(receiptOrder.receipt.uploadedAt).toLocaleString('pt-BR')}
            </p>
            {canApprove && receiptOrder.paymentStatus !== 'PAGO' && (
              <div className="space-y-2">
                <input value={transactionId} onChange={(e) => setTransactionId(e.target.value)}
                  placeholder="Identificação da transação (opcional)"
                  className="w-full border border-stone-200 rounded-xl px-3 py-2.5 text-sm" />
                <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Motivo da recusa (para recusar)"
                  className="w-full border border-stone-200 rounded-xl px-3 py-2.5 text-sm" />
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => {
                      const result = db.approveCatalogPixPayment(receiptOrder.id, transactionId);
                      if (result.success) setReceiptOrder(null);
                      act(result, result.pendingReconciliation
                        ? `Pix do pedido ${receiptOrder.number} aprovado, pendente de conciliação.`
                        : `Pix do pedido ${receiptOrder.number} aprovado e lançado no caixa.`);
                    }}
                    className="flex-1 flex items-center justify-center gap-1.5 bg-emerald-600 text-white rounded-xl py-3 text-sm font-bold">
                    <Check className="w-4 h-4" /> Aprovar pagamento
                  </button>
                  <button onClick={() => {
                      const result = db.rejectCatalogPixPayment(receiptOrder.id, rejectReason);
                      if (result.success) setReceiptOrder(null);
                      act(result, `Comprovante do pedido ${receiptOrder.number} recusado.`);
                    }}
                    className="flex-1 flex items-center justify-center gap-1.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl py-3 text-sm font-bold">
                    <Ban className="w-4 h-4" /> Recusar
                  </button>
                  <button onClick={() => act(db.markCatalogPaymentAnalysis(receiptOrder.id), `Pedido ${receiptOrder.number} em análise.`)}
                    className="flex-1 bg-white border border-stone-200 text-stone-700 rounded-xl py-3 text-sm font-bold">
                    Em análise
                  </button>
                </div>
              </div>
            )}
            <button onClick={() => setReceiptOrder(null)}
              className="w-full border border-stone-200 rounded-xl py-3 text-sm font-bold text-stone-700">Fechar</button>
          </div>
        </div>
      )}

      {payOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-stone-900/40" onClick={() => setPayOrder(null)} />
          <div className="relative bg-white rounded-3xl shadow-xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-serif font-bold text-lg flex items-center gap-2">
              <PackageCheck className="w-5 h-5 text-emerald-600" /> Pagamento do pedido {payOrder.number}
            </h3>
            <p className="text-sm text-stone-600">
              {payOrder.customerName} · total <strong>{money(payOrder.total)}</strong>. A venda entra no caixa aberto,
              baixa o estoque uma única vez e o pedido fica como retirado.
            </p>
            <div className="grid grid-cols-4 gap-2">
              {(['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO'] as const).map((m) => (
                <button key={m} onClick={() => setPayMethod(m)}
                  className={`rounded-xl py-2.5 text-xs font-bold border ${payMethod === m ? 'bg-[#8a4b2a] text-white border-[#8a4b2a]' : 'bg-white border-stone-200 text-stone-700'}`}>
                  {m === 'DEBITO' ? 'Débito' : m === 'CREDITO' ? 'Crédito' : m === 'DINHEIRO' ? 'Dinheiro' : 'Pix'}
                </button>
              ))}
            </div>
            {payMethod === 'DINHEIRO' && (
              <label className="block text-sm">
                <span className="text-xs font-bold text-stone-600">VALOR RECEBIDO (R$)</span>
                <input value={received} onChange={(e) => setReceived(e.target.value)} inputMode="decimal"
                  className="mt-1 w-full border border-stone-200 rounded-xl px-3 py-2.5" />
              </label>
            )}
            <div className="flex gap-2">
              <button onClick={() => setPayOrder(null)} className="flex-1 border border-stone-200 rounded-xl py-3 text-sm font-bold text-stone-700">Voltar</button>
              <button onClick={confirmPayment} className="flex-1 bg-emerald-600 text-white rounded-xl py-3 text-sm font-bold">Confirmar pagamento</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
