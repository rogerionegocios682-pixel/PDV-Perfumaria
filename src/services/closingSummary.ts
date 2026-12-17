// Resumo do fechamento por origem (PDV x Catálogo Digital) e forma de
// pagamento. Só vendas CONCLUIDA (efetivamente pagas) entram: pedido do
// catálogo aguardando pagamento, com comprovante pendente ou recusado não
// gera venda, logo nunca aparece aqui. Pix do catálogo entra no total Pix,
// nunca como dinheiro físico de gaveta (expectedDrawerCash usa só dinheiro).
import type { CatalogOrder, PaymentMethod, Sale } from '../types';

export interface MethodTotals {
  DINHEIRO: number;
  PIX: number;
  DEBITO: number;
  CREDITO: number;
  OUTROS: number;
  FIADO: number;
  total: number;
}

export interface ClosingSummary {
  pdv: MethodTotals;
  catalog: MethodTotals;
  byMethod: MethodTotals;
  totalSales: number;
  catalogOrdersCount: number;
  catalogPaidCount: number;
  catalogPendingCount: number;
}

const emptyTotals = (): MethodTotals => ({ DINHEIRO: 0, PIX: 0, DEBITO: 0, CREDITO: 0, OUTROS: 0, FIADO: 0, total: 0 });
const round2 = (v: number) => Math.round(v * 100) / 100;

export function isCatalogSale(sale: Sale): boolean {
  return sale.origin === 'CATALOGO_DIGITAL' || !!sale.catalogOrderId;
}

export function summarizeClosing(sales: Sale[], orders: CatalogOrder[] = []): ClosingSummary {
  const pdv = emptyTotals();
  const catalog = emptyTotals();
  for (const sale of sales) {
    if (sale.status !== 'CONCLUIDA') continue;
    const bucket = isCatalogSale(sale) ? catalog : pdv;
    for (const payment of sale.payments || []) {
      const method = (['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO', 'FIADO'].includes(payment.method)
        ? payment.method : 'OUTROS') as PaymentMethod;
      bucket[method] = round2(bucket[method] + (Number(payment.amount) || 0));
      if (method !== 'FIADO') bucket.total = round2(bucket.total + (Number(payment.amount) || 0));
    }
  }
  const byMethod = emptyTotals();
  (Object.keys(byMethod) as (keyof MethodTotals)[]).forEach((key) => {
    byMethod[key] = round2(pdv[key] + catalog[key]);
  });
  const catalogSaleOrderIds = new Set(
    sales.filter((s) => s.status === 'CONCLUIDA' && s.catalogOrderId).map((s) => s.catalogOrderId),
  );
  const relevantOrders = orders.filter((o) => catalogSaleOrderIds.has(o.id));
  return {
    pdv,
    catalog,
    byMethod,
    totalSales: byMethod.total,
    catalogOrdersCount: relevantOrders.length,
    catalogPaidCount: relevantOrders.filter((o) => o.paymentStatus === 'PAGO').length,
    // Pendentes no fechamento: pedidos do catálogo ainda sem pagamento
    // aprovado (não entram no faturamento, só informados).
    catalogPendingCount: orders.filter(
      (o) => o.status !== 'CANCELADO' && o.paymentStatus !== 'PAGO',
    ).length,
  };
}
