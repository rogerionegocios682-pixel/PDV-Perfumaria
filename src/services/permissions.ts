// Permissões personalizadas por usuário — catálogo, perfis e precedência.
//
// Mapeamento de perfis (pedido) -> papéis atuais do sistema:
//   Administrador -> ADMIN
//   Supervisor    -> MANAGER (Gerente)
//   Vendedor      -> SELLER (vendedor cadastrado) e CASHIER (operador de caixa)
//
// Regras:
// 1. O perfil define o padrão. 2. Override true libera individualmente.
// 3. Override false bloqueia e prevalece sobre o perfil.
// 4. Permissões críticas (CRITICAL) nunca são concedidas a não-ADMIN por
//    personalização — nem se o override vier gravado.
// 5. Só ADMIN altera permissões (validado também no backend api/index.js,
//    que espelha este catálogo — manter os dois em sincronia).

import type { UserRole } from '../types';

export type PermissionKey = string;
export type PermissionOverrides = Record<string, boolean>;

export interface PermissionDef { key: string; label: string; critical?: boolean; prepared?: boolean }
export interface PermissionModule { id: string; label: string; permissions: PermissionDef[] }

export const PERMISSION_MODULES: PermissionModule[] = [
  { id: 'pdv', label: 'PDV E VENDAS', permissions: [
    { key: 'pdv.access', label: 'Acessar PDV' },
    { key: 'pdv.sell', label: 'Realizar vendas' },
    { key: 'pdv.cancelSale', label: 'Cancelar vendas' },
    { key: 'pdv.discount', label: 'Aplicar descontos' },
    { key: 'pdv.changePrice', label: 'Alterar preços durante a venda' },
    { key: 'pdv.promotions', label: 'Aplicar promoções', prepared: true },
    { key: 'pdv.history', label: 'Consultar histórico de vendas' },
    { key: 'pdv.printReceipt', label: 'Imprimir comprovantes' },
    { key: 'pdv.printSalesReport', label: 'Imprimir relatórios de vendas' },
  ]},
  { id: 'caixa', label: 'CAIXA', permissions: [
    { key: 'cash.open', label: 'Abrir caixa' },
    { key: 'cash.close', label: 'Fechar caixa' },
    { key: 'cash.sangria', label: 'Sangria' },
    { key: 'cash.suprimento', label: 'Suprimento' },
    { key: 'cash.movements', label: 'Consultar movimentações' },
    { key: 'cash.viewClosing', label: 'Visualizar fechamento de caixa' },
    { key: 'cash.reprintClosing', label: 'Reimprimir relatórios de fechamento' },
  ]},
  { id: 'estoque', label: 'ESTOQUE', permissions: [
    { key: 'stock.view', label: 'Consultar estoque' },
    { key: 'stock.create', label: 'Cadastrar produtos' },
    { key: 'stock.edit', label: 'Editar produtos' },
    { key: 'stock.delete', label: 'Excluir produtos' },
    { key: 'stock.entry', label: 'Registrar entradas' },
    { key: 'stock.exit', label: 'Registrar saídas' },
    { key: 'stock.adjust', label: 'Realizar ajustes' },
    { key: 'stock.inventory', label: 'Consultar inventário' },
    { key: 'stock.lowAlerts', label: 'Visualizar alertas de estoque mínimo' },
  ]},
  { id: 'promocoes', label: 'PROMOÇÕES', permissions: [
    { key: 'promo.view', label: 'Visualizar promoções', prepared: true },
    { key: 'promo.create', label: 'Criar promoções', prepared: true },
    { key: 'promo.edit', label: 'Editar promoções', prepared: true },
    { key: 'promo.delete', label: 'Excluir promoções', prepared: true },
    { key: 'promo.toggle', label: 'Ativar e desativar promoções', prepared: true },
    { key: 'promo.period', label: 'Definir período de validade', prepared: true },
    { key: 'promo.discounts', label: 'Definir descontos promocionais', prepared: true },
  ]},
  { id: 'relatorios', label: 'RELATÓRIOS', permissions: [
    { key: 'reports.own', label: 'Consultar vendas próprias' },
    { key: 'reports.others', label: 'Consultar vendas de outros usuários' },
    { key: 'reports.general', label: 'Consultar vendas gerais' },
    { key: 'reports.financial', label: 'Consultar relatórios financeiros' },
    { key: 'reports.stock', label: 'Consultar relatórios de estoque' },
    { key: 'reports.export', label: 'Exportar relatórios' },
    { key: 'reports.print', label: 'Imprimir relatórios' },
  ]},
  { id: 'catalogo', label: 'CATÁLOGO DIGITAL', permissions: [
    { key: 'catalog.view', label: 'Visualizar catálogo e link' },
    { key: 'catalog.share', label: 'Compartilhar link do catálogo' },
    { key: 'catalog.orders', label: 'Consultar pedidos recebidos' },
    { key: 'catalog.updateStatus', label: 'Atualizar status dos pedidos' },
    { key: 'catalog.approvePayment', label: 'Conferir comprovante e aprovar/recusar pagamento Pix' },
    { key: 'catalog.configure', label: 'Configurar catálogo, link e locais de retirada', critical: true },
  ]},
  { id: 'fiscal', label: 'FISCAL (NFC-e/NF-e)', permissions: [
    { key: 'fiscal.emit', label: 'Emitir NFC-e/NF-e no PDV' },
    { key: 'fiscal.view', label: 'Consultar documentos fiscais e XML' },
    { key: 'fiscal.cancel', label: 'Cancelar documento fiscal autorizado' },
    { key: 'fiscal.reprint', label: 'Reimprimir DANFE NFC-e' },
  ]},
  { id: 'administracao', label: 'ADMINISTRAÇÃO', permissions: [
    { key: 'admin.usersCreate', label: 'Cadastrar usuários', critical: true },
    { key: 'admin.usersEdit', label: 'Editar usuários', critical: true },
    { key: 'admin.usersBlock', label: 'Bloquear usuários', critical: true },
    { key: 'admin.changeRole', label: 'Alterar perfis', critical: true },
    { key: 'admin.managePermissions', label: 'Gerenciar permissões', critical: true },
    { key: 'admin.companySettings', label: 'Acessar configurações da empresa', critical: true },
    { key: 'admin.fiscalSettings', label: 'Acessar configurações fiscais', critical: true },
    { key: 'admin.auditLogs', label: 'Consultar logs de atividades' },
  ]},
];

export const ALL_PERMISSION_KEYS: string[] = PERMISSION_MODULES.flatMap((m) => m.permissions.map((p) => p.key));
export const CRITICAL_PERMISSIONS = new Set(
  PERMISSION_MODULES.flatMap((m) => m.permissions.filter((p) => p.critical).map((p) => p.key)),
);
export const PERMISSION_LABELS: Record<string, string> = Object.fromEntries(
  PERMISSION_MODULES.flatMap((m) => m.permissions.map((p) => [p.key, `${m.label} — ${p.label}`])),
);

const SELLER_DEFAULTS = [
  'pdv.access', 'pdv.sell', 'pdv.discount', 'pdv.history', 'pdv.printReceipt',
  'reports.own',
  'catalog.view', 'catalog.share', 'catalog.orders',
  'fiscal.emit', 'fiscal.view', 'fiscal.reprint',
];
const CASHIER_DEFAULTS = [
  ...SELLER_DEFAULTS,
  'cash.open', 'cash.close', 'cash.movements', 'cash.viewClosing', 'cash.reprintClosing',
  'pdv.printSalesReport',
  'catalog.updateStatus', 'catalog.approvePayment',
];
const MANAGER_DEFAULTS = ALL_PERMISSION_KEYS.filter(
  (k) => !CRITICAL_PERMISSIONS.has(k) && k !== 'stock.delete' && k !== 'promo.delete',
);

export function roleDefaultPermissions(role: UserRole): Set<string> {
  if (role === 'ADMIN') return new Set(ALL_PERMISSION_KEYS);
  if (role === 'MANAGER') return new Set(MANAGER_DEFAULTS);
  if (role === 'CASHIER') return new Set(CASHIER_DEFAULTS);
  return new Set(SELLER_DEFAULTS);
}

export function roleLabel(role: UserRole): string {
  return role === 'ADMIN' ? 'Administrador'
    : role === 'MANAGER' ? 'Supervisor (Gerente)'
    : role === 'CASHIER' ? 'Vendedor (Operador de Caixa)'
    : 'Vendedor';
}

/** Limite padrão de desconto (%) por perfil quando não personalizado. */
export function roleDefaultDiscountLimit(_role: UserRole): number | null {
  // Sem limite personalizado gravado, preserva o comportamento anterior do
  // sistema (desconto liberado pela permissão pdv.discount + regra global).
  // Cadastros novos pelo editor já nascem com limite explícito (ver abaixo).
  return null;
}

/** Limite sugerido no editor para cadastro novo / restaurar padrão. */
export function suggestedDiscountLimit(role: UserRole): number | null {
  if (role === 'ADMIN') return null;
  if (role === 'MANAGER') return 20;
  return 0;
}

export interface PermissionSubject {
  role: UserRole;
  customPermissions?: PermissionOverrides | null;
  discountLimitPercent?: number | null;
  active?: boolean;
}

export function effectivePermission(subject: PermissionSubject, key: string): boolean {
  if (subject.active === false) return false;
  if (subject.role !== 'ADMIN' && CRITICAL_PERMISSIONS.has(key)) return false;
  const override = subject.customPermissions?.[key];
  if (override === false) return false; // bloqueio explícito prevalece
  if (override === true) return true;
  return roleDefaultPermissions(subject.role).has(key);
}

export type PermissionState = 'perfil' | 'liberado' | 'bloqueado' | 'sem-acesso' | 'critica';
export function permissionState(subject: PermissionSubject, key: string): PermissionState {
  if (subject.role !== 'ADMIN' && CRITICAL_PERMISSIONS.has(key)) return 'critica';
  const override = subject.customPermissions?.[key];
  if (override === false) return 'bloqueado';
  if (override === true) return roleDefaultPermissions(subject.role).has(key) ? 'perfil' : 'liberado';
  return roleDefaultPermissions(subject.role).has(key) ? 'perfil' : 'sem-acesso';
}

/** Remove overrides inválidos/críticos e os que repetem o padrão do perfil. */
export function sanitizeOverrides(role: UserRole, overrides?: PermissionOverrides | null): PermissionOverrides {
  const out: PermissionOverrides = {};
  if (!overrides || typeof overrides !== 'object') return out;
  const defaults = roleDefaultPermissions(role);
  for (const [key, value] of Object.entries(overrides)) {
    if (!ALL_PERMISSION_KEYS.includes(key) || typeof value !== 'boolean') continue;
    if (role !== 'ADMIN' && CRITICAL_PERMISSIONS.has(key)) continue;
    if (value === defaults.has(key)) continue; // igual ao perfil: não é personalização
    out[key] = value;
  }
  return out;
}

export function effectiveDiscountLimit(subject: PermissionSubject, globalMaxPercent?: number | null): number | null {
  if (!effectivePermission(subject, 'pdv.discount')) return 0;
  let limit = subject.discountLimitPercent !== undefined && subject.discountLimitPercent !== null
    ? Number(subject.discountLimitPercent)
    : roleDefaultDiscountLimit(subject.role);
  if (limit !== null && (!Number.isFinite(limit) || limit < 0)) limit = 0;
  if (globalMaxPercent !== undefined && globalMaxPercent !== null && Number.isFinite(Number(globalMaxPercent)) && Number(globalMaxPercent) >= 0) {
    limit = limit === null ? Number(globalMaxPercent) : Math.min(limit, Number(globalMaxPercent));
  }
  return limit;
}

export function validateDiscount(
  subject: PermissionSubject,
  subtotal: number,
  discountTotal: number,
  globalMaxPercent?: number | null,
): { ok: boolean; percent: number; limit: number | null; error?: string } {
  const percent = subtotal > 0 ? (discountTotal / subtotal) * 100 : 0;
  const limit = effectiveDiscountLimit(subject, globalMaxPercent);
  if (discountTotal > 0 && !effectivePermission(subject, 'pdv.discount')) {
    return { ok: false, percent, limit: 0, error: 'Você não tem permissão para aplicar descontos.' };
  }
  if (limit !== null && percent > limit + 1e-9) {
    return {
      ok: false, percent, limit,
      error: `Desconto de ${percent.toFixed(2).replace('.', ',')}% acima do limite autorizado de ${limit}% para o seu usuário.`,
    };
  }
  return { ok: true, percent, limit };
}

// --- Compatibilidade com as permissões antigas de vendedor (SellerPermissions)
export const LEGACY_TO_NEW: Record<string, string> = {
  pos_access: 'pdv.access',
  pos_make_sales: 'pdv.sell',
  pos_apply_discount: 'pdv.discount',
  pos_change_price: 'pdv.changePrice',
  pos_cancel_sale: 'pdv.cancelSale',
  pos_view_other_sales: 'reports.others',
  pos_change_seller: 'pdv.history',
  products_view: 'stock.view',
  products_search: 'stock.view',
  products_create: 'stock.create',
  products_edit: 'stock.edit',
  products_delete: 'stock.delete',
  stock_view: 'stock.view',
  stock_check_quantity: 'stock.inventory',
  stock_record_entry: 'stock.entry',
  stock_adjust: 'stock.adjust',
  cash_view: 'cash.movements',
  cash_open: 'cash.open',
  cash_sangria: 'cash.sangria',
  cash_suprimento: 'cash.suprimento',
  cash_close: 'cash.close',
  cash_view_other_closings: 'cash.viewClosing',
  reports_view: 'reports.general',
  reports_own_sales: 'reports.own',
  reports_all_sales: 'reports.general',
  reports_stock: 'reports.stock',
  reports_financial: 'reports.financial',
  reports_commission: 'reports.own',
  cadastros_access: 'stock.view',
  cadastros_customers: 'pdv.history',
  cadastros_products: 'stock.create',
  cadastros_suppliers: 'stock.edit',
  cadastros_sellers: 'admin.usersEdit',
  users_view: 'admin.usersEdit',
  users_create: 'admin.usersCreate',
  users_edit: 'admin.usersEdit',
  users_permissions: 'admin.managePermissions',
};

/** Converte permissões antigas do vendedor em overrides (só o que difere do perfil). */
export function legacySellerToOverrides(legacy?: Record<string, boolean> | null): PermissionOverrides {
  if (!legacy) return {};
  const mapped: PermissionOverrides = {};
  for (const [oldKey, newKey] of Object.entries(LEGACY_TO_NEW)) {
    if (typeof legacy[oldKey] === 'boolean' && mapped[newKey] === undefined) mapped[newKey] = legacy[oldKey];
  }
  return sanitizeOverrides('SELLER', mapped);
}
