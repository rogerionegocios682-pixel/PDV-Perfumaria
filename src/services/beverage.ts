import type { BeverageConfig, Product, SaleItem } from '../types';

export const roundMoney = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
export const isBeverage = (p?: Product | null) => !!p?.beverage?.enabled;
export const unitsPerCase = (p: Product) => Math.max(1, Math.floor(p.beverage?.unitsPerCase || 1));
export const coldStock = (p: Product) => Math.min(p.currentStock, Math.max(0, Math.floor(p.beverage?.coldStockUnits || 0)));
export const naturalStock = (p: Product) => Math.max(0, p.currentStock - coldStock(p));
export const itemStockUnits = (item: SaleItem) => item.stockUnits ?? (item.beverageMode === 'CAIXA' ? item.quantity * Math.max(1, item.unitsPerCase || 1) : item.quantity);

export function beveragePrice(p: Product, mode: 'UNIDADE'|'CAIXA', temp: 'NATURAL'|'GELADA') {
  const b = p.beverage!;
  if (mode === 'CAIXA') return temp === 'GELADA' ? (b.coldCasePrice ?? b.casePrice ?? p.salePrice * unitsPerCase(p)) : (b.casePrice ?? p.salePrice * unitsPerCase(p));
  return temp === 'GELADA' ? (b.coldUnitPrice ?? p.salePrice) : p.salePrice;
}

export function depositFor(p: Product, stockUnits: number, returnedEmpties = 0) {
  if (!p.beverage?.returnable) return { chargedUnits: 0, returnedUnits: 0, amount: 0 };
  const returnedUnits = Math.min(stockUnits, Math.max(0, Math.floor(returnedEmpties)));
  const chargedUnits = stockUnits - returnedUnits;
  return { chargedUnits, returnedUnits, amount: roundMoney(chargedUnits * (p.beverage.depositValue || 0)) };
}

export function normalizeBeverage(b?: Partial<BeverageConfig>, currentStock = 0): BeverageConfig | undefined {
  if (!b?.enabled) return undefined;
  return {
    enabled: true,
    unitsPerCase: Math.max(1, Math.floor(b.unitsPerCase || 12)),
    casePrice: roundMoney(b.casePrice || 0) || undefined,
    coldUnitPrice: roundMoney(b.coldUnitPrice || 0) || undefined,
    coldCasePrice: roundMoney(b.coldCasePrice || 0) || undefined,
    returnable: !!b.returnable,
    depositValue: roundMoney(b.depositValue || 0),
    coldStockUnits: Math.min(Math.max(0, currentStock), Math.max(0, Math.floor(b.coldStockUnits || 0))),
    emptyBottles: Math.max(0, Math.floor(b.emptyBottles || 0)),
  };
}
