import React, { useState } from 'react';
import { Beer, Truck, Wallet, PackageOpen } from 'lucide-react';
import { db } from '../services/db';
import { coldStock, naturalStock, unitsPerCase } from '../services/beverage';

export const Beverage: React.FC = () => {
  const [, force] = useState(0);
  const [msg, setMsg] = useState('');
  const products = db.getProducts().filter((p) => p.active && p.beverage?.enabled);
  const sales = db.getSales().filter((s) => s.status === 'CONCLUIDA');
  const credits = sales.filter((s) => s.credit && s.credit.status !== 'PAGO');
  const deliveries = sales.filter((s) => s.delivery?.type === 'ENTREGA' && s.delivery.status !== 'ENTREGUE');
  const totalFiado = credits.reduce((a, s) => a + (s.credit!.amount - s.credit!.paidAmount), 0);
  const act = (r: { success: boolean; error?: string }, ok: string) => { setMsg(r.success ? ok : (r.error || 'Erro')); force((x) => x + 1); };

  return <div className="space-y-5">
    <h1 className="text-2xl font-serif font-bold flex items-center gap-2"><Beer className="text-amber-600"/> Depósito de Bebidas</h1>
    {msg && <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm">{msg}</div>}
    <div className="grid sm:grid-cols-3 gap-3">
      <div className="bg-white rounded-2xl border p-4"><PackageOpen className="text-amber-600"/><b className="text-xl block">{products.reduce((a,p)=>a+(p.beverage?.emptyBottles||0),0)}</b>Vasilhames vazios</div>
      <div className="bg-white rounded-2xl border p-4"><Truck className="text-amber-600"/><b className="text-xl block">{deliveries.length}</b>Entregas pendentes</div>
      <div className="bg-white rounded-2xl border p-4"><Wallet className="text-amber-600"/><b className="text-xl block">R$ {totalFiado.toFixed(2)}</b>Fiado em aberto</div>
    </div>
    <section className="bg-white rounded-2xl border p-4 overflow-x-auto">
      <h2 className="font-bold mb-3">Estoque gelado x natural</h2>
      {products.length === 0 ? <p className="text-sm text-stone-500">Ative “Depósito de Bebidas” em Configurações e marque os produtos como bebida em Produtos.</p> :
      <table className="w-full text-sm"><thead><tr className="text-left text-stone-500"><th>Produto</th><th>Caixa</th><th>Gelado</th><th>Natural</th><th>Total</th><th>Vazios</th><th></th></tr></thead>
      <tbody>{products.map((p)=><tr key={p.id} className="border-t"><td className="py-2 font-medium">{p.name}</td><td>{unitsPerCase(p)} un</td><td>{coldStock(p)} un</td><td>{naturalStock(p)} un</td><td>{p.currentStock} un</td><td>{p.beverage?.emptyBottles||0}</td>
      <td>{p.beverage?.returnable && <button className="px-2 py-1 bg-amber-100 rounded-lg text-xs font-bold" onClick={()=>{const q=Number(prompt('Quantos vazios devolvidos?','1')); if(q>0) act(db.returnEmpties(p.id,q),'Vazios registrados; devolva a caução ao cliente.');}}>Devolver vazio</button>}</td></tr>)}</tbody></table>}
    </section>
    <section className="bg-white rounded-2xl border p-4"><h2 className="font-bold mb-3">Entregas</h2>
      {deliveries.length===0?<p className="text-sm text-stone-500">Nenhuma entrega pendente.</p>:deliveries.map((s)=><div key={s.id} className="flex flex-wrap gap-2 items-center border-t py-2 text-sm"><span className="flex-1">#{s.saleNumber} {s.customerName||''} — {s.delivery?.address||''} · R$ {s.total.toFixed(2)} · {s.delivery?.status}</span>
      <button className="px-2 py-1 bg-stone-100 rounded-lg" onClick={()=>act(db.updateDeliveryStatus(s.id,'SAIU'),'Saiu para entrega.')}>Saiu</button>
      <button className="px-2 py-1 bg-emerald-100 rounded-lg" onClick={()=>act(db.updateDeliveryStatus(s.id,'ENTREGUE'),'Entrega concluída.')}>Entregue</button></div>)}
    </section>
    <section className="bg-white rounded-2xl border p-4"><h2 className="font-bold mb-3">Fiado de clientes</h2>
      {credits.length===0?<p className="text-sm text-stone-500">Nenhum fiado em aberto.</p>:credits.map((s)=><div key={s.id} className="flex flex-wrap gap-2 items-center border-t py-2 text-sm"><span className="flex-1">#{s.saleNumber} {s.credit!.customerName} — saldo R$ {(s.credit!.amount-s.credit!.paidAmount).toFixed(2)}{s.credit!.dueDate?` · vence ${s.credit!.dueDate}`:''}</span>
      <button className="px-2 py-1 bg-emerald-100 rounded-lg font-bold" onClick={()=>{const v=Number(prompt('Valor recebido (R$)',String(s.credit!.amount-s.credit!.paidAmount))); if(v>0) act(db.receiveCreditPayment(s.id,v,'DINHEIRO'),'Fiado recebido no caixa.');}}>Receber</button></div>)}
    </section>
  </div>;
};
