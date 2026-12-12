// Fechamento por origem/forma: só venda paga entra; Pix do catálogo não é gaveta.
// Uso: npx tsx tests/closing-summary.test.ts
import { summarizeClosing } from '../src/services/closingSummary';
import { buildPixPayload } from '../src/services/pix';
import type { CatalogOrder, Sale } from '../src/types';

let passed = 0, failed = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
}
const sale = (partial: Partial<Sale>): Sale => ({
  id: 's', saleNumber: 1, date: '', cashRegisterId: 'cr1', userId: 'u', userName: 'Admin',
  items: [], subtotal: 0, discountTotal: 0, total: 0, payments: [], status: 'CONCLUIDA',
  createdAt: '', ...partial,
});
const order = (partial: Partial<CatalogOrder>): CatalogOrder => ({
  id: 'o', number: 'PED-0001', customerName: 'Cliente', customerPhone: '81999990000',
  pickupLocationId: 'loc1', pickupLocationName: 'Loja', items: [], total: 0,
  status: 'CONFIRMADO', paymentStatus: 'PENDENTE', createdAt: '', updatedAt: '', ...partial,
});

const sales: Sale[] = [
  sale({ id: 'pdv1', origin: 'PDV', total: 100, payments: [{ method: 'DINHEIRO', amount: 100 }] }),
  sale({ id: 'pdv2', origin: 'PDV', total: 50, payments: [{ method: 'PIX', amount: 50 }] }),
  sale({ id: 'pdv3', total: 80, payments: [{ method: 'CREDITO', amount: 80 }] }),
  sale({
    id: 'cat1', origin: 'CATALOGO_DIGITAL', catalogOrderId: 'o1', total: 200,
    payments: [{ method: 'PIX', amount: 200 }],
  }),
  sale({
    id: 'cat2', origin: 'CATALOGO_DIGITAL', catalogOrderId: 'o2', total: 60,
    payments: [{ method: 'DINHEIRO', amount: 60 }],
  }),
  sale({
    id: 'cat3', origin: 'CATALOGO_DIGITAL', catalogOrderId: 'o3', total: 40,
    payments: [{ method: 'DEBITO', amount: 40 }],
  }),
  sale({ id: 'cancelada', origin: 'PDV', total: 999, status: 'CANCELADA', payments: [{ method: 'DINHEIRO', amount: 999 }] }),
];
const orders: CatalogOrder[] = [
  order({ id: 'o1', paymentStatus: 'PAGO', financialStatus: 'PAGAMENTO_APROVADO', paymentOption: 'PIX' }),
  order({ id: 'o2', paymentStatus: 'PAGO', financialStatus: 'PAGAMENTO_APROVADO', paymentOption: 'PRESENCIAL' }),
  order({ id: 'o3', paymentStatus: 'PAGO', financialStatus: 'PAGAMENTO_APROVADO', paymentOption: 'PRESENCIAL' }),
  order({ id: 'o4', financialStatus: 'COMPROVANTE_ENVIADO', paymentOption: 'PIX' }),
  order({ id: 'o5', financialStatus: 'PAGAMENTO_RECUSADO', paymentOption: 'PIX' }),
  order({ id: 'o6', financialStatus: 'AGUARDANDO_PAGAMENTO', paymentOption: 'PRESENCIAL' }),
];
const summary = summarizeClosing(sales, orders);
check('PDV por forma', summary.pdv.DINHEIRO === 100 && summary.pdv.PIX === 50
  && summary.pdv.CREDITO === 80 && summary.pdv.total === 230, JSON.stringify(summary.pdv));
check('Catálogo Pix/presencial dinheiro/cartão', summary.catalog.PIX === 200
  && summary.catalog.DINHEIRO === 60 && summary.catalog.DEBITO === 40 && summary.catalog.total === 300);
check('total pago = PDV + Catálogo', summary.totalSales === 530
  && summary.totalSales === summary.pdv.total + summary.catalog.total);
check('resumo por forma geral', summary.byMethod.DINHEIRO === 160 && summary.byMethod.PIX === 250
  && summary.byMethod.DEBITO === 40 && summary.byMethod.CREDITO === 80);
check('pedidos pagos e pendentes', summary.catalogOrdersCount === 3
  && summary.catalogPaidCount === 3 && summary.catalogPendingCount === 3);
check('pendente/recusado fora do faturamento', summary.totalSales === 530);

const payload = buildPixPayload({ key: 'pix@loja.com.br', beneficiary: 'Loja Exemplo', city: 'Ipojuca' }, 200, 'PED-0001');
check('payload Pix front válido', payload.includes('pix@loja.com.br') && payload.includes('200.00')
  && /6304[0-9A-F]{4}$/.test(payload), payload);

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
