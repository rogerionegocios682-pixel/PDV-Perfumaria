export type UserRole = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'SELLER';

export interface User {
  id: string;
  name: string;
  username?: string;
  email: string;
  role: UserRole;
  avatar?: string;
  active: boolean;
  createdAt: string;
  sellerId?: string;
  /** Permissões personalizadas: true libera, false bloqueia (prevalece). */
  customPermissions?: Record<string, boolean>;
  /** Limite individual de desconto (%). null/ausente = sem limite individual. */
  discountLimitPercent?: number | null;
}

export interface SellerPermissions {
  // PDV
  pos_access: boolean;
  pos_make_sales: boolean;
  pos_apply_discount: boolean;
  pos_change_price: boolean;
  pos_cancel_sale: boolean;
  pos_view_other_sales: boolean;
  pos_change_seller: boolean;

  // Produtos
  products_view: boolean;
  products_search: boolean;
  products_create: boolean;
  products_edit: boolean;
  products_delete: boolean;

  // Estoque
  stock_view: boolean;
  stock_check_quantity: boolean;
  stock_record_entry: boolean;
  stock_adjust: boolean;

  // Caixa
  cash_view: boolean;
  cash_open: boolean;
  cash_sangria: boolean;
  cash_suprimento: boolean;
  cash_close: boolean;
  cash_view_other_closings: boolean;

  // Relatórios
  reports_view: boolean;
  reports_own_sales: boolean;
  reports_all_sales: boolean;
  reports_stock: boolean;
  reports_financial: boolean;
  reports_commission: boolean;

  // Cadastros
  cadastros_access: boolean;
  cadastros_customers: boolean;
  cadastros_products: boolean;
  cadastros_suppliers: boolean;
  cadastros_sellers: boolean;

  // Usuários
  users_view: boolean;
  users_create: boolean;
  users_edit: boolean;
  users_permissions: boolean;
}

export const DEFAULT_SELLER_PERMISSIONS: SellerPermissions = {
  // PDV (Padrão de menor privilégio: apenas acessa PDV e realiza vendas)
  pos_access: true,
  pos_make_sales: true,
  pos_apply_discount: true,
  pos_change_price: false,
  pos_cancel_sale: false,
  pos_view_other_sales: false,
  pos_change_seller: false,

  // Produtos
  products_view: false,
  products_search: false,
  products_create: false,
  products_edit: false,
  products_delete: false,

  // Estoque
  stock_view: false,
  stock_check_quantity: false,
  stock_record_entry: false,
  stock_adjust: false,

  // Caixa
  cash_view: false,
  cash_open: false,
  cash_sangria: false,
  cash_suprimento: false,
  cash_close: false,
  cash_view_other_closings: false,

  // Relatórios
  reports_view: false,
  reports_own_sales: true, // Vendedor pode visualizar o seu próprio perfil e comissões
  reports_all_sales: false,
  reports_stock: false,
  reports_financial: false,
  reports_commission: true,

  // Cadastros
  cadastros_access: false,
  cadastros_customers: false,
  cadastros_products: false,
  cadastros_suppliers: false,
  cadastros_sellers: false,

  // Usuários
  users_view: false,
  users_create: false,
  users_edit: false,
  users_permissions: false,
};

export interface Seller {
  id: string;
  storeId: string;
  name: string;
  email: string;
  passwordHash: string;
  phone?: string;
  cpf?: string;
  commissionPercentage: number; // e.g. 5 para 5%
  active: boolean;
  permissions: SellerPermissions;
  customPermissions?: Record<string, boolean>;
  discountLimitPercent?: number | null;
  avatar?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface SellerCommission {
  id: string;
  sellerId: string;
  sellerName: string;
  saleId: string;
  saleNumber: number;
  date: string;
  saleAmount: number;
  commissionPercentage: number;
  commissionAmount: number;
  status: 'PENDENTE' | 'PAGA' | 'CANCELADA' | 'ATIVA';
  paidAt?: string;
  storeId: string;
  createdAt: string;
  cancelledAt?: string;
  cancelReason?: string;
}

export type AuditAction = string;

export type ProductCategory =
  | 'Perfumes'
  | 'Body Splash'
  | 'Hidratantes'
  | 'Desodorantes'
  | 'Kits'
  | 'Maquiagem'
  | 'Cosméticos'
  | 'Cabelos'
  | 'Acessórios'
  | 'Calçados'
  | 'Bebidas'
  | 'Outros';

export type ProductType = 
  | 'Eau de Parfum (EDP)'
  | 'Eau de Toilette (EDT)'
  | 'Eau de Cologne (EDC)'
  | 'Parfum / Extrait'
  | 'Splash'
  | 'Creme / Loção'
  | 'Spray'
  | 'Tênis'
  | 'Sandália'
  | 'Sapato Social'
  | 'Bota'
  | 'Chinelo'
  | 'Cerveja'
  | 'Refrigerante'
  | 'Água'
  | 'Suco'
  | 'Destilado'
  | 'Energético'
  | 'Outro';

export interface BeverageConfig {
  enabled: boolean;
  unitsPerCase: number;
  casePrice?: number;
  coldUnitPrice?: number;
  coldCasePrice?: number;
  returnable: boolean;
  depositValue: number;
  /** Parte do currentStock (em unidades) que está gelada. */
  coldStockUnits: number;
  emptyBottles: number;
}

export interface Product {
  id: string;
  code: string; // Internal code e.g. PERF-001
  barcode: string; // Barcode e.g. 7891234567890
  name: string;
  brand: string;
  category: ProductCategory;
  productType: ProductType;
  volumeMl: string; // e.g. 100ml, 50ml, 200ml
  fragrance: string; // Olfactory family / notes e.g. Amadeirado Especiado, Floral Doce
  supplierId: string;
  costPrice: number;
  salePrice: number;
  currentStock: number;
  minStock: number;
  unit: string; // UN, KIT, CX
  createdAt: string;
  active: boolean;
  imageUrl?: string;
  notes?: string;
  // Calçados
  model?: string;
  color?: string;
  sizes?: string[];
  stockBySize?: Record<string, number>;
  beverage?: BeverageConfig;
  /** Tributário do produto (NFC-e/NF-e). Sem preenchimento automático. */
  fiscal?: ProductFiscal;
}

export interface ProductFiscal {
  ncm: string; cest?: string; cfop: string;
  csosn?: string; cstIcms?: string; origem: number;
  unidadeComercial: string;
  aliquotaIcms?: number; cstPis?: string; aliquotaPis?: number;
  cstCofins?: string; aliquotaCofins?: number;
  informacoesAdicionais?: string;
}

export type FiscalStatus = 'PENDENTE' | 'AUTORIZADA' | 'REJEITADA' | 'CANCELADA' | 'CONTINGENCIA' | 'DENEGADA';
export const FISCAL_STATUS_LABELS: Record<FiscalStatus, string> = {
  PENDENTE: 'Pendente', AUTORIZADA: 'Autorizada', REJEITADA: 'Rejeitada',
  CANCELADA: 'Cancelada', CONTINGENCIA: 'Contingência', DENEGADA: 'Denegada',
};

export interface FiscalConfig {
  enabled: boolean; autoEmitOnSale: boolean;
  ambiente: 'HOMOLOGACAO' | 'PRODUCAO'; uf: string;
  razaoSocial: string; nomeFantasia: string; cnpj: string;
  inscricaoEstadual: string; inscricaoMunicipal: string;
  endereco: { logradouro: string; numero: string; complemento: string; bairro: string; municipio: string; codigoMunicipio: string; cep: string };
  regimeTributario: 'SIMPLES_NACIONAL' | 'SIMPLES_EXCESSO' | 'REGIME_NORMAL' | 'MEI';
  serieNfce: number; proximoNumeroNfce: number; serieNfe: number; proximoNumeroNfe: number;
  providerName: string; providerBaseUrl: string;
  contingencyEnabled: boolean; cancelWindowMinutesNfce: number; cancelWindowHoursNfe: number;
  hasCertificate: boolean; certificateExpiresAt: string | null; certificateSubject: string;
  hasCsc: boolean; cscId: string; hasProviderToken: boolean;
}

export interface FiscalDocument {
  id: string; model: 65 | 55; series: number; number: number;
  saleId: string; saleNumber: number; cashRegisterId?: string | null;
  operatorName: string; customerName?: string; customerDocument?: string;
  total: number; taxTotal?: number; ambiente: string; uf: string;
  status: FiscalStatus; cStat?: number | null; xMotivo?: string;
  accessKey?: string | null; protocol?: string | null;
  qrCodeUrl?: string | null; danfeUrl?: string | null;
  contingency?: boolean; mock?: boolean; attempts?: number; hasXml?: boolean;
  createdAt: string; authorizedAt?: string | null;
  cancelledAt?: string | null; cancelReason?: string | null;
}

export interface Supplier {
  id: string;
  name: string; // Razão Social
  tradeName: string; // Nome Fantasia
  document: string; // CNPJ ou CPF
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  city: string;
  state: string;
  contactPerson: string;
  notes?: string;
  active: boolean;
  createdAt: string;
}

export type StockMovementType =
  | 'ENTRADA_COMPRA'
  | 'ENTRADA_MANUAL'
  | 'SAIDA_VENDA'
  | 'SAIDA_MANUAL'
  | 'AJUSTE_INVENTARIO'
  | 'CANCELAMENTO_VENDA';

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  movementType: StockMovementType;
  previousStock: number;
  quantity: number; // positive or negative
  newStock: number;
  reason: string;
  userId: string;
  userName: string;
  referenceId?: string; // saleId or purchaseId
  createdAt: string;
}

export interface PurchaseItem {
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
}

export interface Purchase {
  id: string;
  invoiceNumber: string; // Número da NF
  supplierId: string;
  supplierName: string;
  date: string;
  items: PurchaseItem[];
  totalAmount: number;
  notes?: string;
  userId: string;
  userName: string;
  createdAt: string;
}

export type PaymentMethod =
  | 'DINHEIRO'
  | 'PIX'
  | 'DEBITO'
  | 'CREDITO'
  | 'FIADO'
  | 'OUTROS';

export interface PaymentSplit {
  method: PaymentMethod;
  amount: number;
}

export interface SaleItem {
  productId: string;
  productName: string;
  code: string;
  unitPrice: number;
  costPrice: number;
  quantity: number;
  discount: number; // discount per item or line
  total: number;
  size?: string;
  color?: string;
  model?: string;
  beverageMode?: 'UNIDADE' | 'CAIXA';
  temperature?: 'NATURAL' | 'GELADA';
  unitsPerCase?: number;
  /** Unidades baixadas do estoque (caixa converte). */
  stockUnits?: number;
  returnedEmpties?: number;
  depositChargedUnits?: number;
  depositAmount?: number;
}

export interface Sale {
  id: string;
  saleNumber: number;
  date: string;
  cashRegisterId: string;
  userId: string;
  userName: string;
  sellerId?: string;
  sellerName?: string;
  /** Pedido do Catálogo Digital que originou esta venda (retirada paga). */
  catalogOrderId?: string;
  catalogOrderNumber?: string;
  /** Origem da venda para o fechamento por origem. Ausente = PDV. */
  origin?: 'PDV' | 'CATALOGO_DIGITAL';
  pickupLocationId?: string;
  pickupLocationName?: string;
  /** Pix aprovado com caixa fechado fica pendente até conciliar num caixa aberto. */
  reconciliationStatus?: 'CONCILIADA' | 'PENDENTE_CONCILIACAO';
  commissionPercentage?: number;
  commissionAmount?: number;
  storeId?: string;
  customerName?: string;
  customerDocument?: string;
  delivery?: { type: 'RETIRADA' | 'ENTREGA'; fee: number; address?: string; phone?: string; status: 'PENDENTE' | 'SAIU' | 'ENTREGUE' };
  credit?: { customerName: string; dueDate?: string; amount: number; paidAmount: number; status: 'ABERTO' | 'PARCIAL' | 'PAGO' };
  depositTotal?: number;
  items: SaleItem[];
  subtotal: number;
  discountTotal: number;
  total: number;
  payments: PaymentSplit[];
  amountReceived?: number;
  change?: number;
  status: 'CONCLUIDA' | 'CANCELADA';
  cancelReason?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  createdAt: string;
}

export interface CashRegister {
  id: string;
  openedAt: string;
  openedByUserId: string;
  openedByUserName: string;
  initialFund: number;
  openingNotes?: string;
  status: 'OPEN' | 'CLOSED';
  closedAt?: string;
  closedByUserId?: string;
  closedByUserName?: string;
  closingId?: string;
}

export type CashMovementType =
  | 'SUPRIMENTO'
  | 'SANGRIA'
  | 'DESPESA'
  | 'VENDA'
  | 'ESTORNO_VENDA'
  | 'OUTRA_ENTRADA'
  | 'OUTRA_SAIDA';

export interface CashMovement {
  id: string;
  cashRegisterId: string;
  type: CashMovementType;
  direction: 'IN' | 'OUT';
  amount: number;
  paymentMethod?: PaymentMethod;
  reason: string;
  userId: string;
  userName: string;
  referenceId?: string; // saleId if related
  createdAt: string;
}

export interface CashClosing {
  id: string;
  cashRegisterId: string;
  openedAt: string;
  closedAt: string;
  openedByUserName: string;
  closedByUserName: string;
  initialFund: number;
  totalCashSales: number;
  totalPixSales: number;
  totalDebitSales: number;
  totalCreditSales: number;
  totalOtherSales: number;
  totalSupplements: number; // Suprimentos
  totalSangrias: number; // Sangrias
  totalExpenses: number; // Despesas
  totalSales: number;
  /** Resumo por origem (PDV x Catálogo Digital) — fechamentos novos. */
  totalPdvSales?: number;
  totalCatalogSales?: number;
  pdvCashSales?: number;
  pdvPixSales?: number;
  pdvCardSales?: number;
  catalogPixSales?: number;
  catalogCashSales?: number;
  catalogCardSales?: number;
  catalogOtherSales?: number;
  catalogOrdersCount?: number;
  catalogPaidCount?: number;
  catalogPendingCount?: number;
  expectedDrawerCash: number; // Saldo em dinheiro esperado no gaveteiro
  reportedDrawerCash: number; // Valor contado informado
  difference: number; // reported - expected
  status: 'CORRETO' | 'SOBRA' | 'FALTA';
  notes?: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  action: string;
  entity: string;
  entityId?: string;
  details: string;
  createdAt: string;
}

export interface StoreSettings {
  storeName: string;
  cnpj: string;
  phone: string;
  whatsapp?: string;
  address: string;
  city?: string;
  state?: string;
  receiptFooterMessage: string;
  allowNegativeStock: boolean;
  lowStockThreshold: number;
  defaultMinStock?: number;
  maxDiscountPercent?: number;
  /** Logomarca da loja (data URL JPEG otimizada). Sem ela, usa a marca Herculano. */
  logoDataUrl?: string;
  segment?: 'GERAL' | 'DEPOSITO_BEBIDAS';
  defaultDeliveryFee?: number;
  printerConnection?: 'BLUETOOTH'|'USB'|'NAVEGADOR'|'REDE'|'AIRPRINT'|'COMPARTILHAR';
  printerPaperMm?: 58|80;
  printerAutoPrint?: boolean;
  printerNetworkHost?: string;
  printerNetworkPort?: number;
}

// ---------------------------------------------------------------------------
// Catálogo Digital — pedidos para retirada (Pix com comprovante ou presencial)
// ---------------------------------------------------------------------------
export type CatalogOrderStatus =
  | 'AGUARDANDO_CONFIRMACAO'
  | 'CONFIRMADO'
  | 'EM_SEPARACAO'
  | 'PRONTO_RETIRADA'
  | 'RETIRADO'
  | 'CANCELADO';

export const CATALOG_ORDER_STATUS_LABELS: Record<CatalogOrderStatus, string> = {
  AGUARDANDO_CONFIRMACAO: 'Aguardando confirmação',
  CONFIRMADO: 'Confirmado',
  EM_SEPARACAO: 'Em separação',
  PRONTO_RETIRADA: 'Pronto para retirada',
  RETIRADO: 'Retirado',
  CANCELADO: 'Cancelado',
};

export interface PickupLocation {
  id: string;
  name: string;
  address: string;
  neighborhood?: string;
  city?: string;
  reference?: string;
  active: boolean;
}

export interface CatalogOrderItem {
  productId: string;
  productName: string;
  code?: string;
  category?: string;
  size?: string;
  color?: string;
  unitPrice: number;
  quantity: number;
  total: number;
  beverageMode?: 'UNIDADE' | 'CAIXA';
  temperature?: 'NATURAL' | 'GELADA';
  unitsPerCase?: number;
  stockUnits?: number;
  depositAmount?: number;
}

export type CatalogPaymentOption = 'PIX' | 'PRESENCIAL';

export type CatalogFinancialStatus =
  | 'AGUARDANDO_PAGAMENTO'
  | 'COMPROVANTE_ENVIADO'
  | 'PAGAMENTO_EM_ANALISE'
  | 'PAGAMENTO_APROVADO'
  | 'PAGAMENTO_RECUSADO'
  | 'REEMBOLSO';

export const CATALOG_FINANCIAL_STATUS_LABELS: Record<CatalogFinancialStatus, string> = {
  AGUARDANDO_PAGAMENTO: 'Aguardando pagamento',
  COMPROVANTE_ENVIADO: 'Comprovante enviado',
  PAGAMENTO_EM_ANALISE: 'Pagamento em análise',
  PAGAMENTO_APROVADO: 'Pagamento aprovado',
  PAGAMENTO_RECUSADO: 'Pagamento recusado',
  REEMBOLSO: 'Reembolso',
};

export interface CatalogPixConfig {
  key: string;
  beneficiary: string;
  bank?: string;
  city?: string;
}

export interface CatalogPaymentReceipt {
  id: string;
  fileName: string;
  mime: 'image/jpeg' | 'image/png' | 'application/pdf';
  size: number;
  /** Arquivo embutido (imagem comprimida). Só sai para usuários da loja. */
  dataUrl: string;
  uploadedAt: string;
}

export interface CatalogOrder {
  id: string;
  number: string; // ex.: PED-0001
  customerName: string;
  customerPhone: string;
  notes?: string;
  fulfillment?: 'RETIRADA' | 'ENTREGA';
  deliveryAddress?: string;
  deliveryFee?: number;
  depositTotal?: number;
  pickupLocationId: string;
  pickupLocationName: string;
  pickupAddress?: string;
  pickupReference?: string;
  items: CatalogOrderItem[];
  total: number;
  status: CatalogOrderStatus;
  /** Compatibilidade: PAGO somente após aprovação Pix ou pagamento presencial. */
  paymentStatus: 'PENDENTE' | 'PAGO';
  paymentOption?: CatalogPaymentOption;
  financialStatus?: CatalogFinancialStatus;
  paymentMethod?: PaymentMethod;
  receipt?: CatalogPaymentReceipt;
  /** Hash do token do próprio pedido (anexar comprovante depois). */
  accessTokenHash?: string;
  paymentReview?: {
    action: 'APROVADO' | 'RECUSADO' | 'EM_ANALISE' | 'REEMBOLSO';
    by: string;
    byId?: string;
    at: string;
    amount?: number;
    method?: PaymentMethod;
    transactionId?: string;
    reason?: string;
  };
  financialHistory?: { status: CatalogFinancialStatus; at: string; by?: string; reason?: string }[];
  saleId?: string;
  saleNumber?: number;
  clientOrderKey?: string;
  createdAt: string;
  updatedAt: string;
  statusHistory?: { status: CatalogOrderStatus; at: string; by?: string }[];
}

export interface CatalogConfig {
  enabled: boolean;
  /** Token opaco do link público (só dentro da loja; nunca exposto na API pública). */
  token: string;
  pickupLocations: PickupLocation[];
  /** Pix da empresa cadastrado pelo administrador. Sem ele, Pix indisponível. */
  pix?: CatalogPixConfig;
  orders: CatalogOrder[];
  nextOrderNumber: number;
}

export const EMPTY_CATALOG: CatalogConfig = {
  enabled: false,
  token: '',
  pickupLocations: [],
  orders: [],
  nextOrderNumber: 1,
};
