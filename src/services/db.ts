import { api, ApiError } from './api';
import { summarizeClosing } from './closingSummary';
import { coldStock, depositFor, itemStockUnits, naturalStock } from './beverage';
import {
  PERMISSION_LABELS, PermissionSubject, effectivePermission, legacySellerToOverrides,
  sanitizeOverrides, validateDiscount,
} from './permissions';
import {
  Product,
  Supplier,
  StockMovement,
  Purchase,
  Sale,
  CashRegister,
  CashMovement,
  CashClosing,
  AuditLog,
  User,
  StoreSettings,
  PaymentSplit,
  Seller,
  SellerPermissions,
  SellerCommission,
  DEFAULT_SELLER_PERMISSIONS,
  CatalogConfig,
  CatalogOrder,
  CatalogOrderStatus,
  CatalogPixConfig,
  CatalogFinancialStatus,
  EMPTY_CATALOG,
  PickupLocation,
} from '../types';

export function hashPassword(plain: string): string {
  if (!plain) return '';
  let hash = 0x811c9dc5;
  for (let i = 0; i < plain.length; i++) {
    hash ^= plain.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return 'hp_' + (hash >>> 0).toString(16).padStart(8, '0') + '_' + plain.length;
}

const STORAGE_KEYS = {
  PRODUCTS: 'perfumaria_products_v1',
  SUPPLIERS: 'perfumaria_suppliers_v1',
  STOCK_MOVEMENTS: 'perfumaria_stock_movements_v1',
  PURCHASES: 'perfumaria_purchases_v1',
  SALES: 'perfumaria_sales_v1',
  CASH_REGISTERS: 'perfumaria_cash_registers_v1',
  CASH_MOVEMENTS: 'perfumaria_cash_movements_v1',
  CASH_CLOSINGS: 'perfumaria_cash_closings_v1',
  AUDIT_LOGS: 'perfumaria_audit_logs_v1',
  USERS: 'perfumaria_users_v1',
  SETTINGS: 'perfumaria_settings_v1',
  CURRENT_USER: 'perfumaria_current_user_v1',
  SELLERS: 'perfumaria_sellers_v1',
  SELLER_COMMISSIONS: 'perfumaria_seller_commissions_v1',
  CURRENT_SELLER: 'perfumaria_current_seller_v1',
  AUTH: 'elegance_auth_v2',
  SESSION: 'elegance_session_v2',
  REMOTE: 'elegance_remote_v3',
  CATALOG: 'pdv_catalog_v1',
};

// Coleções da loja que sincronizam com o banco compartilhado (Supabase/Postgres).
const REMOTE_DATA_KEYS: Record<string, string> = {
  products: STORAGE_KEYS.PRODUCTS,
  suppliers: STORAGE_KEYS.SUPPLIERS,
  stockMovements: STORAGE_KEYS.STOCK_MOVEMENTS,
  purchases: STORAGE_KEYS.PURCHASES,
  sales: STORAGE_KEYS.SALES,
  cashRegisters: STORAGE_KEYS.CASH_REGISTERS,
  cashMovements: STORAGE_KEYS.CASH_MOVEMENTS,
  cashClosings: STORAGE_KEYS.CASH_CLOSINGS,
  auditLogs: STORAGE_KEYS.AUDIT_LOGS,
  users: STORAGE_KEYS.USERS,
  sellers: STORAGE_KEYS.SELLERS,
  sellerCommissions: STORAGE_KEYS.SELLER_COMMISSIONS,
  settings: STORAGE_KEYS.SETTINGS,
  auth: STORAGE_KEYS.AUTH,
  catalog: STORAGE_KEYS.CATALOG,
};

export interface RemoteSession {
  token: string;
  lojaId: string;
  dataRevision: number;
}

// Seed Users
const INITIAL_USERS: User[] = [
  {
    id: 'usr_admin',
    name: 'Carlos Oliveira (Administrador)',
    email: 'admin@elegance.com.br',
    role: 'ADMIN',
    avatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=150&auto=format&fit=crop&q=80',
    active: true,
    createdAt: '2026-01-01T08:00:00.000Z',
  },
  {
    id: 'usr_manager',
    name: 'Juliana Mendes (Gerente)',
    email: 'gerente@elegance.com.br',
    role: 'MANAGER',
    avatar: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80',
    active: true,
    createdAt: '2026-01-05T08:00:00.000Z',
  },
  {
    id: 'usr_cashier',
    name: 'Renata Souza (Operadora de Caixa)',
    email: 'caixa@elegance.com.br',
    role: 'CASHIER',
    avatar: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=150&auto=format&fit=crop&q=80',
    active: true,
    createdAt: '2026-01-10T08:00:00.000Z',
  },
];

// Seed Suppliers
const INITIAL_SUPPLIERS: Supplier[] = [
  {
    id: 'sup_1',
    name: 'Distribuidora Paris & Grasse Ltda',
    tradeName: 'Paris & Grasse Fragrâncias',
    document: '18.234.567/0001-89',
    phone: '(11) 3456-7890',
    whatsapp: '(11) 98765-4321',
    email: 'contato@parisegrasse.com.br',
    address: 'Av. Paulista, 1500 - Bela Vista',
    city: 'São Paulo',
    state: 'SP',
    contactPerson: 'Pierre Dupont',
    notes: 'Fornecedor oficial de fragrâncias finas importadas e essências nobres.',
    active: true,
    createdAt: '2026-01-10T10:00:00.000Z',
  },
  {
    id: 'sup_2',
    name: 'Essência Brasil Cosméticos S/A',
    tradeName: 'Essência Brasil',
    document: '24.891.234/0001-45',
    phone: '(21) 2589-1122',
    whatsapp: '(21) 99887-1122',
    email: 'comercial@essenciabrasil.com.br',
    address: 'Rua das Camélias, 340 - Centro',
    city: 'Rio de Janeiro',
    state: 'RJ',
    contactPerson: 'Marina Albuquerque',
    notes: 'Especialista em body splashes, hidratantes, sabonetes e linhas botânicas.',
    active: true,
    createdAt: '2026-01-12T11:00:00.000Z',
  },
  {
    id: 'sup_3',
    name: 'L’Élégance Importadora e Distribuidora Ltda',
    tradeName: 'L’Élégance Imports',
    document: '32.781.902/0001-12',
    phone: '(41) 3322-8877',
    whatsapp: '(41) 98822-7744',
    email: 'pedidos@leleganceimports.com.br',
    address: 'Rodovia Curitiba-Joinville, km 12',
    city: 'Curitiba',
    state: 'PR',
    contactPerson: 'Lucas Silveira',
    notes: 'Kits especiais de presente, perfumes masculinos de alta fixação e nicho.',
    active: true,
    createdAt: '2026-01-15T09:30:00.000Z',
  },
];

// Seed Products
const INITIAL_PRODUCTS: Product[] = [
  {
    id: 'prod_1',
    code: 'PERF-001',
    barcode: '7891001002011',
    name: 'Bleu Intense Eau de Parfum',
    brand: 'Chantal Prestige',
    category: 'Perfumes',
    productType: 'Eau de Parfum (EDP)',
    volumeMl: '100ml',
    fragrance: 'Amadeirado Aromático com notas de Cedro e Incenso',
    supplierId: 'sup_1',
    costPrice: 180.0,
    salePrice: 389.9,
    currentStock: 14,
    minStock: 5,
    unit: 'UN',
    createdAt: '2026-01-15T10:00:00.000Z',
    active: true,
    imageUrl: 'https://images.unsplash.com/photo-1594035910387-fea47794261f?w=400&auto=format&fit=crop&q=80',
    notes: 'Best-seller masculino da linha luxo.',
  },
  {
    id: 'prod_2',
    code: 'PERF-002',
    barcode: '7891001002028',
    name: 'Sauvage Extreme Eau de Toilette',
    brand: 'Maison Noir',
    category: 'Perfumes',
    productType: 'Eau de Toilette (EDT)',
    volumeMl: '100ml',
    fragrance: 'Cítrico Especiado com Bergamota e Pimenta Sichuan',
    supplierId: 'sup_3',
    costPrice: 165.0,
    salePrice: 349.9,
    currentStock: 4, // Estoque baixo!
    minStock: 6,
    unit: 'UN',
    createdAt: '2026-01-15T11:00:00.000Z',
    active: true,
    imageUrl: 'https://images.unsplash.com/photo-1523293182086-7651a899d37f?w=400&auto=format&fit=crop&q=80',
    notes: 'Alta procura. Repor com urgência.',
  },
  {
    id: 'prod_3',
    code: 'PERF-003',
    barcode: '7891001002035',
    name: 'La Vie Belle & Pure Eau de Parfum',
    brand: 'Chantal Prestige',
    category: 'Perfumes',
    productType: 'Eau de Parfum (EDP)',
    volumeMl: '75ml',
    fragrance: 'Floral Gourmand Doce com Íris Pallida e Pralinê',
    supplierId: 'sup_1',
    costPrice: 210.0,
    salePrice: 459.9,
    currentStock: 8,
    minStock: 4,
    unit: 'UN',
    createdAt: '2026-01-16T14:00:00.000Z',
    active: true,
    imageUrl: 'https://images.unsplash.com/photo-1588405748880-12d1d2a59f75?w=400&auto=format&fit=crop&q=80',
    notes: 'Fragrância ícone feminina.',
  },
  {
    id: 'prod_4',
    code: 'PERF-004',
    barcode: '7891001002042',
    name: 'Golden Seduction Parfum Pour Femme',
    brand: 'Maison Royale',
    category: 'Perfumes',
    productType: 'Parfum / Extrait',
    volumeMl: '80ml',
    fragrance: 'Oriental Floral Ambarado com Jasmim Sambac e Fava Tonka',
    supplierId: 'sup_3',
    costPrice: 240.0,
    salePrice: 520.0,
    currentStock: 0, // Sem estoque!
    minStock: 3,
    unit: 'UN',
    createdAt: '2026-01-18T16:00:00.000Z',
    active: true,
    imageUrl: 'https://images.unsplash.com/photo-1547887537-6158d64c35b3?w=400&auto=format&fit=crop&q=80',
    notes: 'Esgotado após o final de semana.',
  },
  {
    id: 'prod_5',
    code: 'BODY-001',
    barcode: '7891001002059',
    name: 'Body Splash Vanilla Orchid Velvet',
    brand: 'Essência Brasil',
    category: 'Body Splash',
    productType: 'Splash',
    volumeMl: '250ml',
    fragrance: 'Oriental Gourmand com Baunilha de Madagascar e Orquídea',
    supplierId: 'sup_2',
    costPrice: 32.0,
    salePrice: 79.9,
    currentStock: 22,
    minStock: 8,
    unit: 'UN',
    createdAt: '2026-01-20T09:00:00.000Z',
    active: true,
    imageUrl: 'https://images.unsplash.com/photo-1616949755610-8c9bbc08f138?w=400&auto=format&fit=crop&q=80',
    notes: 'Excelente margem e alto giro no dia a dia.',
  },
  {
    id: 'prod_6',
    code: 'HIDR-001',
    barcode: '7891001002066',
    name: 'Loção Hidratante Corporal Satin Rose',
    brand: 'Essência Brasil',
    category: 'Hidratantes',
    productType: 'Creme / Loção',
    volumeMl: '200ml',
    fragrance: 'Floral Suave com Manteiga de Karité e Rosas de Maio',
    supplierId: 'sup_2',
    costPrice: 28.0,
    salePrice: 68.0,
    currentStock: 19,
    minStock: 6,
    unit: 'UN',
    createdAt: '2026-01-22T10:00:00.000Z',
    active: true,
    imageUrl: 'https://images.unsplash.com/photo-1608248597359-2503612803b9?w=400&auto=format&fit=crop&q=80',
    notes: 'Textura acetinada, absorção rápida.',
  },
  {
    id: 'prod_7',
    code: 'KIT-001',
    barcode: '7891001002073',
    name: 'Kit Presente Luxo Elegance (EDP 50ml + Hidratante 100ml)',
    brand: 'Chantal Prestige',
    category: 'Kits',
    productType: 'Eau de Parfum (EDP)',
    volumeMl: 'Kit Duo',
    fragrance: 'Floral Frutado Sofisticado em caixa rígida para presente',
    supplierId: 'sup_3',
    costPrice: 190.0,
    salePrice: 399.0,
    currentStock: 3, // Estoque baixo!
    minStock: 5,
    unit: 'KIT',
    createdAt: '2026-01-25T11:30:00.000Z',
    active: true,
    imageUrl: 'https://images.unsplash.com/photo-1528722828814-77b9b83aafb2?w=400&auto=format&fit=crop&q=80',
    notes: 'Ideal para datas comemorativas e aniversários.',
  },
  {
    id: 'prod_8',
    code: 'DESO-001',
    barcode: '7891001002080',
    name: 'Desodorante Perfumado Silk & Protection Spray',
    brand: 'Essência Brasil',
    category: 'Desodorantes',
    productType: 'Spray',
    volumeMl: '150ml',
    fragrance: 'Floral Fresco sem álcool com proteção 48h',
    supplierId: 'sup_2',
    costPrice: 16.0,
    salePrice: 39.9,
    currentStock: 28,
    minStock: 10,
    unit: 'UN',
    createdAt: '2026-01-28T15:00:00.000Z',
    active: true,
    imageUrl: 'https://images.unsplash.com/photo-1583209814683-c023dd293cc6?w=400&auto=format&fit=crop&q=80',
    notes: 'Item de conveniência complementar no caixa.',
  },
];


// Seed Calçados (estoque por numeração)
const INITIAL_SHOES: Product[] = [
  {
    id: 'prod_calc_1', code: 'CALC-001', barcode: '7892001003011',
    name: 'Tênis Urban Confort', brand: 'Passo Livre', category: 'Calçados', productType: 'Tênis',
    volumeMl: '', fragrance: '', model: 'Urban Confort', color: 'Branco',
    sizes: ['36','37','38','39','40','41','42'], stockBySize: { '36': 2, '37': 3, '38': 4, '39': 4, '40': 3, '41': 2, '42': 1 },
    supplierId: 'sup_2', costPrice: 110.0, salePrice: 249.9, currentStock: 19, minStock: 5, unit: 'PAR',
    createdAt: '2026-02-01T10:00:00.000Z', active: true,
    imageUrl: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=400&auto=format&fit=crop&q=80',
    notes: 'Tênis casual para o dia a dia.',
  },
  {
    id: 'prod_calc_2', code: 'CALC-002', barcode: '7892001003028',
    name: 'Sandália Salto Bloco', brand: 'Passo Livre', category: 'Calçados', productType: 'Sandália',
    volumeMl: '', fragrance: '', model: 'Salto Bloco 5cm', color: 'Caramelo',
    sizes: ['34','35','36','37','38','39'], stockBySize: { '34': 1, '35': 2, '36': 3, '37': 3, '38': 2, '39': 1 },
    supplierId: 'sup_2', costPrice: 75.0, salePrice: 179.9, currentStock: 12, minStock: 4, unit: 'PAR',
    createdAt: '2026-02-01T10:00:00.000Z', active: true,
    imageUrl: 'https://images.unsplash.com/photo-1603487742131-4160ec999306?w=400&auto=format&fit=crop&q=80',
    notes: 'Sandália confortável para festa e trabalho.',
  },
  {
    id: 'prod_calc_3', code: 'CALC-003', barcode: '7892001003035',
    name: 'Sapato Social Couro', brand: 'Couro Nobre', category: 'Calçados', productType: 'Sapato Social',
    volumeMl: '', fragrance: '', model: 'Social Derby', color: 'Preto',
    sizes: ['38','39','40','41','42','43','44'], stockBySize: { '38': 2, '39': 3, '40': 4, '41': 3, '42': 2, '43': 1, '44': 1 },
    supplierId: 'sup_3', costPrice: 140.0, salePrice: 299.9, currentStock: 16, minStock: 4, unit: 'PAR',
    createdAt: '2026-02-01T10:00:00.000Z', active: true,
    imageUrl: 'https://images.unsplash.com/photo-1614252235316-8c857d38b5f4?w=400&auto=format&fit=crop&q=80',
    notes: 'Couro legítimo, solado de borracha.',
  },
];

// Seed Settings
const INITIAL_SETTINGS: StoreSettings = {
  storeName: 'Elegance Perfumaria & Calçados',
  cnpj: '12.345.678/0001-90',
  phone: '(11) 3210-9900',
  address: 'Rua Oscar Freire, 1024 - Jardins, São Paulo - SP',
  receiptFooterMessage: 'Agradecemos a sua preferência! Trocas em até 30 dias com o produto sem uso e o comprovante.',
  allowNegativeStock: false,
  lowStockThreshold: 5,
};

// Seed Cash Register
const todayStr = new Date().toISOString().split('T')[0];
const INITIAL_CASH_REGISTERS: CashRegister[] = [
  {
    id: 'cr_active',
    openedAt: `${todayStr}T08:30:00.000Z`,
    openedByUserId: 'usr_cashier',
    openedByUserName: 'Renata Souza (Operadora de Caixa)',
    initialFund: 250.0,
    openingNotes: 'Abertura de caixa matutina com troco inicial em notas e moedas.',
    status: 'OPEN',
  },
];

const INITIAL_CASH_MOVEMENTS: CashMovement[] = [
  {
    id: 'cm_open_fund',
    cashRegisterId: 'cr_active',
    type: 'SUPRIMENTO',
    direction: 'IN',
    amount: 250.0,
    reason: 'Fundo inicial de troco para abertura',
    userId: 'usr_cashier',
    userName: 'Renata Souza',
    createdAt: `${todayStr}T08:30:05.000Z`,
  },
];

// Seed Sellers
const INITIAL_SELLERS: Seller[] = [
  {
    id: 'seller_1',
    storeId: 'loja_principal',
    name: 'João da Silva',
    email: 'joao@loja.com',
    passwordHash: '',
    phone: '(11) 98123-4567',
    cpf: '123.456.789-01',
    commissionPercentage: 5,
    active: true,
    permissions: { ...DEFAULT_SELLER_PERMISSIONS },
    avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
    createdAt: '2026-01-10T08:00:00.000Z',
  },
  {
    id: 'seller_2',
    storeId: 'loja_principal',
    name: 'Ana Beatriz Santos',
    email: 'ana@loja.com',
    passwordHash: '',
    phone: '(11) 97654-3210',
    cpf: '234.567.890-12',
    commissionPercentage: 7,
    active: true,
    permissions: { ...DEFAULT_SELLER_PERMISSIONS, pos_apply_discount: true },
    avatar: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=150&auto=format&fit=crop&q=80',
    createdAt: '2026-01-12T09:00:00.000Z',
  },
  {
    id: 'seller_3',
    storeId: 'loja_principal',
    name: 'Marcos Vinícius Oliveira',
    email: 'marcos@loja.com',
    passwordHash: '',
    phone: '(11) 96543-2109',
    cpf: '345.678.901-23',
    commissionPercentage: 4,
    active: true,
    permissions: { ...DEFAULT_SELLER_PERMISSIONS },
    avatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=150&auto=format&fit=crop&q=80',
    createdAt: '2026-01-15T10:00:00.000Z',
  },
];

// Initial Sales for rich reporting
const INITIAL_SALES: Sale[] = [
  {
    id: 'sale_101',
    saleNumber: 1001,
    date: `${todayStr}T09:45:00.000Z`,
    cashRegisterId: 'cr_active',
    userId: 'usr_cashier',
    userName: 'Renata Souza',
    sellerId: 'seller_1',
    sellerName: 'João da Silva',
    commissionPercentage: 5,
    commissionAmount: 19.5,
    storeId: 'loja_principal',
    customerName: 'Mariana Duarte',
    customerDocument: '123.456.789-00',
    items: [
      {
        productId: 'prod_1',
        productName: 'Bleu Intense Eau de Parfum',
        code: 'PERF-001',
        unitPrice: 389.9,
        costPrice: 180.0,
        quantity: 1,
        discount: 0,
        total: 389.9,
      },
    ],
    subtotal: 389.9,
    discountTotal: 0,
    total: 389.9,
    payments: [{ method: 'CREDITO', amount: 389.9 }],
    status: 'CONCLUIDA',
    createdAt: `${todayStr}T09:45:00.000Z`,
  },
  {
    id: 'sale_102',
    saleNumber: 1002,
    date: `${todayStr}T11:15:00.000Z`,
    cashRegisterId: 'cr_active',
    userId: 'usr_cashier',
    userName: 'Renata Souza',
    sellerId: 'seller_1',
    sellerName: 'João da Silva',
    commissionPercentage: 5,
    commissionAmount: 7.5,
    storeId: 'loja_principal',
    customerName: 'Rodrigo Fontes',
    items: [
      {
        productId: 'prod_5',
        productName: 'Body Splash Vanilla Orchid Velvet',
        code: 'BODY-001',
        unitPrice: 79.9,
        costPrice: 32.0,
        quantity: 2,
        discount: 9.8,
        total: 150.0,
      },
    ],
    subtotal: 159.8,
    discountTotal: 9.8,
    total: 150.0,
    payments: [
      { method: 'DINHEIRO', amount: 50.0 },
      { method: 'PIX', amount: 100.0 },
    ],
    status: 'CONCLUIDA',
    createdAt: `${todayStr}T11:15:00.000Z`,
  },
  {
    id: 'sale_103',
    saleNumber: 1003,
    date: `${todayStr}T14:20:00.000Z`,
    cashRegisterId: 'cr_active',
    userId: 'usr_cashier',
    userName: 'Renata Souza',
    sellerId: 'seller_2',
    sellerName: 'Ana Beatriz Santos',
    commissionPercentage: 7,
    commissionAmount: 35.55,
    storeId: 'loja_principal',
    customerName: 'Camila Vasconcelos',
    items: [
      {
        productId: 'prod_3',
        productName: 'La Vie Belle & Pure Eau de Parfum',
        code: 'PERF-003',
        unitPrice: 459.9,
        costPrice: 210.0,
        quantity: 1,
        discount: 20.0,
        total: 439.9,
      },
      {
        productId: 'prod_6',
        productName: 'Loção Hidratante Corporal Satin Rose',
        code: 'HIDR-001',
        unitPrice: 68.0,
        costPrice: 28.0,
        quantity: 1,
        discount: 0,
        total: 68.0,
      },
    ],
    subtotal: 527.9,
    discountTotal: 20.0,
    total: 507.9,
    payments: [{ method: 'PIX', amount: 507.9 }],
    status: 'CONCLUIDA',
    createdAt: `${todayStr}T14:20:00.000Z`,
  },
];

const INITIAL_SELLER_COMMISSIONS: SellerCommission[] = [
  {
    id: 'comm_1',
    sellerId: 'seller_1',
    sellerName: 'João da Silva',
    saleId: 'sale_101',
    saleNumber: 1001,
    date: `${todayStr}T09:45:00.000Z`,
    saleAmount: 389.9,
    commissionPercentage: 5,
    commissionAmount: 19.5,
    status: 'ATIVA',
    storeId: 'loja_principal',
    createdAt: `${todayStr}T09:45:00.000Z`,
  },
  {
    id: 'comm_2',
    sellerId: 'seller_1',
    sellerName: 'João da Silva',
    saleId: 'sale_102',
    saleNumber: 1002,
    date: `${todayStr}T11:15:00.000Z`,
    saleAmount: 150.0,
    commissionPercentage: 5,
    commissionAmount: 7.5,
    status: 'ATIVA',
    storeId: 'loja_principal',
    createdAt: `${todayStr}T11:15:00.000Z`,
  },
  {
    id: 'comm_3',
    sellerId: 'seller_2',
    sellerName: 'Ana Beatriz Santos',
    saleId: 'sale_103',
    saleNumber: 1003,
    date: `${todayStr}T14:20:00.000Z`,
    saleAmount: 507.9,
    commissionPercentage: 7,
    commissionAmount: 35.55,
    status: 'ATIVA',
    storeId: 'loja_principal',
    createdAt: `${todayStr}T14:20:00.000Z`,
  },
];

// Initial stock movements corresponding to the initial seed
const INITIAL_STOCK_MOVEMENTS: StockMovement[] = [
  {
    id: 'sm_init_1',
    productId: 'prod_1',
    productName: 'Bleu Intense Eau de Parfum',
    movementType: 'ENTRADA_COMPRA',
    previousStock: 0,
    quantity: 15,
    newStock: 15,
    reason: 'Entrada de compra inicial NF 45890',
    userId: 'usr_admin',
    userName: 'Carlos Oliveira',
    createdAt: '2026-02-01T10:00:00.000Z',
  },
  {
    id: 'sm_sale_1',
    productId: 'prod_1',
    productName: 'Bleu Intense Eau de Parfum',
    movementType: 'SAIDA_VENDA',
    previousStock: 15,
    quantity: -1,
    newStock: 14,
    reason: 'Venda PDV #1001',
    userId: 'usr_cashier',
    userName: 'Renata Souza',
    referenceId: 'sale_101',
    createdAt: `${todayStr}T09:45:00.000Z`,
  },
  {
    id: 'sm_sale_2',
    productId: 'prod_5',
    productName: 'Body Splash Vanilla Orchid Velvet',
    movementType: 'SAIDA_VENDA',
    previousStock: 24,
    quantity: -2,
    newStock: 22,
    reason: 'Venda PDV #1002',
    userId: 'usr_cashier',
    userName: 'Renata Souza',
    referenceId: 'sale_102',
    createdAt: `${todayStr}T11:15:00.000Z`,
  },
];

const INITIAL_AUDIT_LOGS: AuditLog[] = [
  {
    id: 'log_1',
    userId: 'usr_admin',
    userName: 'Carlos Oliveira (Administrador)',
    action: 'INICIALIZACAO_SISTEMA',
    entity: 'Sistema',
    details: 'Configuração inicial do catálogo de perfumaria e estoque base.',
    createdAt: '2026-01-01T08:00:00.000Z',
  },
  {
    id: 'log_2',
    userId: 'usr_cashier',
    userName: 'Renata Souza (Operadora de Caixa)',
    action: 'ABERTURA_CAIXA',
    entity: 'Caixa',
    entityId: 'cr_active',
    details: 'Abertura com saldo inicial de R$ 250,00.',
    createdAt: `${todayStr}T08:30:00.000Z`,
  },
  {
    id: 'log_3',
    userId: 'usr_cashier',
    userName: 'Renata Souza (Operadora de Caixa)',
    action: 'VENDA_REALIZADA',
    entity: 'Vendas',
    entityId: 'sale_101',
    details: 'Venda #1001 no valor de R$ 389,90 (1x Crédito).',
    createdAt: `${todayStr}T09:45:00.000Z`,
  },
];

// Database Manager Helper
class DatabaseService {
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private syncing = false;
  private syncPending = false;
  private suppressSync = false;

  private get<T>(key: string, defaultValue: T): T {
    try {
      const data = localStorage.getItem(key);
      return data ? JSON.parse(data) : defaultValue;
    } catch (e) {
      console.error(`Erro ao carregar dados do storage ${key}:`, e);
      return defaultValue;
    }
  }

  private set<T>(key: string, value: T): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.error(`Erro ao salvar dados no storage ${key}:`, e);
    }
    if (!this.suppressSync && Object.values(REMOTE_DATA_KEYS).includes(key)) {
      this.scheduleSync();
    }
  }

  public init(): void {
    if (!localStorage.getItem(STORAGE_KEYS.USERS)) {
      this.set(STORAGE_KEYS.USERS, INITIAL_USERS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.SUPPLIERS)) {
      this.set(STORAGE_KEYS.SUPPLIERS, INITIAL_SUPPLIERS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.PRODUCTS)) {
      this.set(STORAGE_KEYS.PRODUCTS, INITIAL_PRODUCTS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.SETTINGS)) {
      this.set(STORAGE_KEYS.SETTINGS, INITIAL_SETTINGS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.CASH_REGISTERS)) {
      this.set(STORAGE_KEYS.CASH_REGISTERS, INITIAL_CASH_REGISTERS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.CASH_MOVEMENTS)) {
      this.set(STORAGE_KEYS.CASH_MOVEMENTS, INITIAL_CASH_MOVEMENTS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.SALES)) {
      this.set(STORAGE_KEYS.SALES, INITIAL_SALES);
    }
    if (!localStorage.getItem(STORAGE_KEYS.STOCK_MOVEMENTS)) {
      this.set(STORAGE_KEYS.STOCK_MOVEMENTS, INITIAL_STOCK_MOVEMENTS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.AUDIT_LOGS)) {
      this.set(STORAGE_KEYS.AUDIT_LOGS, INITIAL_AUDIT_LOGS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.CURRENT_USER)) {
      this.set(STORAGE_KEYS.CURRENT_USER, INITIAL_USERS[0]);
    }
    if (!localStorage.getItem(STORAGE_KEYS.SELLERS)) {
      this.set(STORAGE_KEYS.SELLERS, INITIAL_SELLERS);
    }
    if (!localStorage.getItem(STORAGE_KEYS.SELLER_COMMISSIONS)) {
      this.set(STORAGE_KEYS.SELLER_COMMISSIONS, INITIAL_SELLER_COMMISSIONS);
    }
    // Migração v2: calçados entram sem apagar produtos existentes
    const products = this.getProducts();
    const missingShoes = INITIAL_SHOES.filter((shoe) => !products.some((p) => p.id === shoe.id || p.code === shoe.code));
    if (missingShoes.length) this.set(STORAGE_KEYS.PRODUCTS, [...products, ...missingShoes]);
    // Migração v2: senha padrão antiga de vendedor deixa de valer
    const sellers = this.getSellers();
    let sellersChanged = false;
    for (const seller of sellers) {
      if (seller.passwordHash === hashPassword('123456')) { seller.passwordHash = ''; sellersChanged = true; }
    }
    if (sellersChanged) this.set(STORAGE_KEYS.SELLERS, sellers);
    const settings = this.getSettings();
    if (settings.storeName === 'Perfumaria Elegance & Fragrâncias') {
      settings.storeName = 'Elegance Perfumaria & Calçados';
      this.set(STORAGE_KEYS.SETTINGS, settings);
    }
  }

  // --- LOGIN COM SENHA ---
  private getAuth(): Record<string, string> {
    return this.get<Record<string, string>>(STORAGE_KEYS.AUTH, {});
  }

  public hasPassword(userId: string): boolean {
    return !!this.getAuth()[userId];
  }

  public setUserPassword(userId: string, plain: string): { success: boolean; error?: string } {
    if (!plain || plain.trim().length < 6) return { success: false, error: 'A senha deve ter pelo menos 6 caracteres.' };
    const auth = this.getAuth();
    auth[userId] = hashPassword(plain.trim());
    this.set(STORAGE_KEYS.AUTH, auth);
    return { success: true };
  }

  /** Retorna o usuário se e-mail+senha conferem; 'setup' se ainda não tem senha definida. */
  public verifyLogin(email: string, plain: string): { status: 'ok'; user: User } | { status: 'setup'; user: User } | { status: 'invalid' } {
    const clean = email.trim().toLowerCase();
    const user = this.getUsers().find((u) => u.active && u.email.trim().toLowerCase() === clean);
    if (user) {
      const hash = this.getAuth()[user.id];
      if (!hash) return { status: 'setup', user };
      return hash === hashPassword(plain.trim()) ? { status: 'ok', user } : { status: 'invalid' };
    }
    const seller = this.getSellers().find((s) => s.active && s.email.trim().toLowerCase() === clean);
    if (seller) {
      const sellerUser: User = {
        id: 'usr_' + seller.id, name: seller.name, email: seller.email, role: 'SELLER',
        active: seller.active, avatar: seller.avatar, sellerId: seller.id, createdAt: seller.createdAt,
      };
      if (!seller.passwordHash) return { status: 'setup', user: sellerUser };
      return seller.passwordHash === hashPassword(plain.trim()) ? { status: 'ok', user: sellerUser } : { status: 'invalid' };
    }
    return { status: 'invalid' };
  }

  public setSellerPasswordByEmail(email: string, plain: string): { success: boolean; error?: string } {
    if (!plain || plain.trim().length < 6) return { success: false, error: 'A senha deve ter pelo menos 6 caracteres.' };
    const seller = this.getSellerByEmail(email);
    if (!seller) return { success: false, error: 'Vendedor não encontrado.' };
    return this.changeSellerPassword(seller.id, plain);
  }

  public getSession(): User | null {
    return this.get<User | null>(STORAGE_KEYS.SESSION, null);
  }

  public setSession(user: User | null): void {
    this.set(STORAGE_KEYS.SESSION, user);
    if (user) this.setCurrentUser(user);
  }

  // --- BANCO COMPARTILHADO (Supabase/Postgres via /api) ---
  public getRemoteSession(): RemoteSession | null {
    return this.get<RemoteSession | null>(STORAGE_KEYS.REMOTE, null);
  }

  public setRemoteSession(session: RemoteSession | null): void {
    this.suppressSync = true;
    this.set(STORAGE_KEYS.REMOTE, session);
    this.suppressSync = false;
  }

  /** Fotografia dos dados da loja logada, para gravar no servidor. */
  public exportRemoteData(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [field, key] of Object.entries(REMOTE_DATA_KEYS)) {
      out[field] = this.get(key, field === 'settings' ? INITIAL_SETTINGS : field === 'auth' ? {} : field === 'catalog' ? EMPTY_CATALOG : []);
    }
    return out;
  }

  /** Aplica os dados da loja vindos do servidor (isolamento: chave ausente vira vazia). */
  public applyRemoteData(data: Record<string, unknown> | null): void {
    this.suppressSync = true;
    for (const [field, key] of Object.entries(REMOTE_DATA_KEYS)) {
      const fallback = field === 'settings' ? INITIAL_SETTINGS : field === 'auth' ? {} : field === 'catalog' ? EMPTY_CATALOG : [];
      this.set(key, data && data[field] !== undefined ? data[field] : fallback);
    }
    this.suppressSync = false;
  }

  /** Dados limpos para uma loja nova (sem produtos/vendas de demonstração). */
  public buildFreshStoreData(lojaId: string, nomeLoja: string, adminNome: string, adminEmail: string): Record<string, unknown> {
    return {
      products: [],
      suppliers: [],
      stockMovements: [],
      purchases: [],
      sales: [],
      cashRegisters: [],
      cashMovements: [],
      cashClosings: [],
      auditLogs: [],
      users: [{
        id: 'admin_' + lojaId,
        name: adminNome,
        email: adminEmail,
        role: 'ADMIN',
        active: true,
        createdAt: new Date().toISOString(),
      }],
      sellers: [],
      sellerCommissions: [],
      settings: { ...INITIAL_SETTINGS, storeName: nomeLoja, cnpj: '', phone: '', address: '' },
      auth: {},
      catalog: { ...EMPTY_CATALOG },
    };
  }

  /**
   * Há dados reais neste navegador da versão antiga (só localStorage)?
   * A demonstração automática não conta: só migra se alguém definiu senha,
   * cadastrou produto/venda fora da demonstração ou trocou o nome da loja.
   */
  public hasLocalDataWorthMigrating(): boolean {
    if (Object.keys(this.getAuth()).length > 0) return true;
    const seedProductIds = new Set([...INITIAL_PRODUCTS, ...INITIAL_SHOES].map((p) => p.id));
    if (this.getProducts().some((p) => !seedProductIds.has(p.id))) return true;
    const seedSaleIds = new Set(INITIAL_SALES.map((s) => s.id));
    if (this.getSales().some((s) => !seedSaleIds.has(s.id))) return true;
    const name = this.getSettings().storeName;
    if (name && name !== INITIAL_SETTINGS.storeName && name !== 'Perfumaria Elegance & Fragrâncias') return true;
    return false;
  }

  /** Limpa os dados da loja deste navegador (ao sair, nada fica para o próximo login). */
  public clearLocalStoreData(): void {
    this.applyRemoteData(null);
    this.suppressSync = true;
    this.set(STORAGE_KEYS.SESSION, null);
    this.set(STORAGE_KEYS.CURRENT_SELLER, null);
    this.suppressSync = false;
  }

  private scheduleSync(): void {
    if (!this.getRemoteSession()) return;
    this.syncPending = true;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => { void this.syncNow(); }, 900);
  }

  /** Grava os dados da loja no servidor. Retorna false se não conseguiu. */
  public async syncNow(): Promise<boolean> {
    const session = this.getRemoteSession();
    if (!session) return false;
    if (this.syncing) { this.syncPending = true; return false; }
    this.syncing = true;
    this.syncPending = false;
    try {
      const res = await api.postState(session.token, this.exportRemoteData(), session.dataRevision);
      const current = this.getRemoteSession();
      if (current && current.token === session.token) {
        this.setRemoteSession({ ...current, dataRevision: res.dataRevision });
      }
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.data !== undefined) {
        // Outro aparelho salvou antes: vale a versão do servidor.
        this.applyRemoteData(e.data);
        const current = this.getRemoteSession();
        if (current) this.setRemoteSession({ ...current, dataRevision: e.dataRevision ?? current.dataRevision });
        window.location.reload();
        return false;
      }
      if (e instanceof ApiError && e.status === 403 && e.data !== undefined) {
        // Servidor recusou por permissão: volta à versão do servidor.
        this.applyRemoteData(e.data);
        const current = this.getRemoteSession();
        if (current) this.setRemoteSession({ ...current, dataRevision: e.dataRevision ?? current.dataRevision });
        window.alert(e.message || 'Operação não permitida para o seu usuário.');
        window.location.reload();
        return false;
      }
      if (e instanceof ApiError && e.status === 401) {
        // Loja desativada ou sessão encerrada: volta para o login.
        this.setRemoteSession(null);
        this.clearLocalStoreData();
        window.location.reload();
        return false;
      }
      console.error('Falha ao sincronizar com o servidor; tentando de novo em 5s.', e);
      this.syncPending = true;
      if (this.syncTimer) clearTimeout(this.syncTimer);
      this.syncTimer = setTimeout(() => { void this.syncNow(); }, 5000);
      return false;
    } finally {
      this.syncing = false;
      if (this.syncPending && this.getRemoteSession()) this.scheduleSync();
    }
  }

  // --- USERS & AUTH ---
  public getUsers(): User[] {
    return this.get<User[]>(STORAGE_KEYS.USERS, INITIAL_USERS);
  }

  public saveUser(user: User): void {
    const users = this.getUsers();
    const index = users.findIndex((u) => u.id === user.id);
    const before = index >= 0 ? users[index] : undefined;
    const toSave: User = { ...user, customPermissions: sanitizeOverrides(user.role, user.customPermissions) };
    if (index >= 0) {
      users[index] = toSave;
    } else {
      users.push(toSave);
    }
    this.set(STORAGE_KEYS.USERS, users);
    this.auditPermissionChanges(toSave.name, toSave.id, before || {}, toSave);
  }

  public getCurrentUser(): User {
    return this.get<User>(STORAGE_KEYS.CURRENT_USER, INITIAL_USERS[0]);
  }

  public setCurrentUser(user: User): void {
    this.set(STORAGE_KEYS.CURRENT_USER, user);
  }

  /** Sujeito de permissões do usuário logado (cadastro atual). */
  public currentPermissionSubject(): PermissionSubject {
    const current = this.getCurrentUser();
    if (current.role === 'SELLER' || current.sellerId) {
      const seller = current.sellerId ? this.getSellerById(current.sellerId) : undefined;
      if (!seller) return { role: 'SELLER', active: false };
      return {
        role: 'SELLER', active: seller.active,
        customPermissions: seller.customPermissions ?? legacySellerToOverrides(seller.permissions as unknown as Record<string, boolean>),
        discountLimitPercent: seller.discountLimitPercent,
      };
    }
    const fresh = this.getUsers().find((u) => u.id === current.id) || current;
    return { role: fresh.role, active: fresh.active, customPermissions: fresh.customPermissions, discountLimitPercent: fresh.discountLimitPercent };
  }

  public hasCurrentPermission(key: string): boolean {
    return effectivePermission(this.currentPermissionSubject(), key);
  }

  /** Auditoria detalhada de alteração de permissões (antes -> depois). */
  public auditPermissionChanges(
    targetName: string,
    targetId: string,
    before: { customPermissions?: Record<string, boolean>; discountLimitPercent?: number | null },
    after: { customPermissions?: Record<string, boolean>; discountLimitPercent?: number | null },
  ): void {
    const actor = this.getCurrentUser();
    const fmt = (v: boolean | undefined) => (v === undefined ? 'padrão do perfil' : v ? 'liberado individualmente' : 'bloqueado individualmente');
    const keys = new Set([...Object.keys(before.customPermissions || {}), ...Object.keys(after.customPermissions || {})]);
    for (const key of keys) {
      const b = before.customPermissions?.[key];
      const a = after.customPermissions?.[key];
      if (b !== a) {
        this.addAuditLog('ALTERACAO_PERMISSAO', 'Permissões', targetId,
          `${actor.name} alterou a permissão "${PERMISSION_LABELS[key] || key}" de ${targetName}: ${fmt(b)} -> ${fmt(a)}.`);
      }
    }
    if ((before.discountLimitPercent ?? null) !== (after.discountLimitPercent ?? null)) {
      const fmtLimit = (v: number | null | undefined) => (v === null || v === undefined ? 'sem limite individual' : `${v}%`);
      this.addAuditLog('ALTERACAO_PERMISSAO', 'Permissões', targetId,
        `${actor.name} alterou o limite de desconto de ${targetName}: ${fmtLimit(before.discountLimitPercent)} -> ${fmtLimit(after.discountLimitPercent)}.`);
    }
  }

  // --- SELLERS & COMMISSIONS ---
  public getSellers(storeId?: string): Seller[] {
    const list = this.get<Seller[]>(STORAGE_KEYS.SELLERS, INITIAL_SELLERS);
    if (storeId) {
      return list.filter((s) => s.storeId === storeId);
    }
    return list;
  }

  public getSellerById(id: string): Seller | undefined {
    return this.getSellers().find((s) => s.id === id);
  }

  public getSellerByEmail(email: string): Seller | undefined {
    const clean = email.trim().toLowerCase();
    return this.getSellers().find((s) => s.email.trim().toLowerCase() === clean);
  }

  public saveSeller(sellerData: Partial<Seller> & { name: string; email: string; password?: string }): {
    success: boolean;
    error?: string;
    seller?: Seller;
  } {
    const sellers = this.getSellers();
    const cleanEmail = sellerData.email.trim().toLowerCase();

    // Check email uniqueness
    const existingWithEmail = sellers.find(
      (s) => s.email.trim().toLowerCase() === cleanEmail && s.id !== sellerData.id
    );
    if (existingWithEmail) {
      return { success: false, error: 'Já existe um vendedor cadastrado com este e-mail.' };
    }

    const isNew = !sellerData.id;
    const id = sellerData.id || 'seller_' + Date.now();
    const existing = isNew ? null : sellers.find((s) => s.id === id);

    let passwordHash = existing ? existing.passwordHash : '';
    if (sellerData.password && sellerData.password.trim().length > 0) {
      passwordHash = hashPassword(sellerData.password.trim());
    } else if (isNew && !passwordHash) {
      passwordHash = ''; // definida pelo admin ou no primeiro acesso do vendedor
    }

    const toSave: Seller = {
      id,
      storeId: sellerData.storeId || existing?.storeId || 'loja_principal',
      name: sellerData.name.trim(),
      email: cleanEmail,
      passwordHash,
      phone: sellerData.phone?.trim() || existing?.phone || '',
      cpf: sellerData.cpf?.trim() || existing?.cpf || '',
      commissionPercentage: Number(sellerData.commissionPercentage ?? existing?.commissionPercentage ?? 5),
      active: sellerData.active !== undefined ? sellerData.active : (existing ? existing.active : true),
      permissions: sellerData.permissions || existing?.permissions || { ...DEFAULT_SELLER_PERMISSIONS },
      customPermissions: sanitizeOverrides('SELLER', sellerData.customPermissions ?? existing?.customPermissions ?? legacySellerToOverrides((sellerData.permissions || existing?.permissions) as unknown as Record<string, boolean> | undefined)),
      discountLimitPercent: sellerData.discountLimitPercent !== undefined ? sellerData.discountLimitPercent : existing?.discountLimitPercent,
      avatar: sellerData.avatar || existing?.avatar,
      notes: sellerData.notes?.trim() || existing?.notes || '',
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (isNew) {
      sellers.push(toSave);
      this.addAuditLog(
        'CADASTRO_VENDEDOR',
        'Vendedores',
        toSave.id,
        `Vendedor "${toSave.name}" cadastrado com comissão de ${toSave.commissionPercentage}%. Status: ${toSave.active ? 'Ativo' : 'Inativo'}.`
      );
    } else {
      const index = sellers.findIndex((s) => s.id === id);
      if (index >= 0) sellers[index] = toSave;
      this.addAuditLog(
        'ALTERACAO_VENDEDOR',
        'Vendedores',
        toSave.id,
        `Dados do vendedor "${toSave.name}" atualizados (Comissão: ${toSave.commissionPercentage}%, Status: ${toSave.active ? 'Ativo' : 'Inativo'}).`
      );
    }

    this.set(STORAGE_KEYS.SELLERS, sellers);
    this.auditPermissionChanges(toSave.name, toSave.id, existing || {}, toSave);
    return { success: true, seller: toSave };
  }

  public toggleSellerStatus(id: string): { success: boolean; error?: string } {
    const sellers = this.getSellers();
    const seller = sellers.find((s) => s.id === id);
    if (!seller) return { success: false, error: 'Vendedor não encontrado.' };

    seller.active = !seller.active;
    seller.updatedAt = new Date().toISOString();
    this.set(STORAGE_KEYS.SELLERS, sellers);

    this.addAuditLog(
      seller.active ? 'ATIVACAO_VENDEDOR' : 'INATIVACAO_VENDEDOR',
      'Vendedores',
      id,
      `Vendedor "${seller.name}" marcado como ${seller.active ? 'Ativo' : 'Inativo'}.`
    );
    return { success: true };
  }

  public changeSellerPassword(id: string, newPasswordPlain: string): { success: boolean; error?: string } {
    if (!newPasswordPlain || newPasswordPlain.trim().length < 4) {
      return { success: false, error: 'A senha deve conter no mínimo 4 caracteres.' };
    }

    const sellers = this.getSellers();
    const seller = sellers.find((s) => s.id === id);
    if (!seller) return { success: false, error: 'Vendedor não encontrado.' };

    seller.passwordHash = hashPassword(newPasswordPlain.trim());
    seller.updatedAt = new Date().toISOString();
    this.set(STORAGE_KEYS.SELLERS, sellers);

    this.addAuditLog(
      'ALTERACAO_SENHA_VENDEDOR',
      'Vendedores',
      id,
      `Senha do vendedor "${seller.name}" alterada com sucesso.`
    );
    return { success: true };
  }

  public updateSellerPermissions(id: string, permissions: SellerPermissions): { success: boolean; error?: string } {
    const sellers = this.getSellers();
    const seller = sellers.find((s) => s.id === id);
    if (!seller) return { success: false, error: 'Vendedor não encontrado.' };

    seller.permissions = permissions;
    seller.updatedAt = new Date().toISOString();
    this.set(STORAGE_KEYS.SELLERS, sellers);

    this.addAuditLog(
      'ALTERACAO_PERMISSOES_VENDEDOR',
      'Vendedores',
      id,
      `Permissões do vendedor "${seller.name}" atualizadas pelo administrador.`
    );
    return { success: true };
  }

  public deleteSeller(id: string): { success: boolean; error?: string } {
    const sellers = this.getSellers();
    const seller = sellers.find((s) => s.id === id);
    if (!seller) return { success: false, error: 'Vendedor não encontrado.' };

    const sales = this.getSales().filter((s) => s.sellerId === id);
    if (sales.length > 0) {
      return {
        success: false,
        error: `Não é possível excluir "${seller.name}" pois existem ${sales.length} vendas vinculadas a este vendedor. Sugerimos inativar o cadastro para preservar o histórico.`,
      };
    }

    const updated = sellers.filter((s) => s.id !== id);
    this.set(STORAGE_KEYS.SELLERS, updated);

    this.addAuditLog('EXCLUSAO_VENDEDOR', 'Vendedores', id, `Vendedor "${seller.name}" excluído do sistema.`);
    return { success: true };
  }

  public getCurrentSeller(): Seller | null {
    return this.get<Seller | null>(STORAGE_KEYS.CURRENT_SELLER, null);
  }

  public setCurrentSeller(seller: Seller | null): void {
    this.set(STORAGE_KEYS.CURRENT_SELLER, seller);
  }

  public getCommissions(sellerId?: string): SellerCommission[] {
    const list = this.get<SellerCommission[]>(STORAGE_KEYS.SELLER_COMMISSIONS, INITIAL_SELLER_COMMISSIONS);
    if (sellerId) {
      return list.filter((c) => c.sellerId === sellerId);
    }
    return list;
  }

  public recordCommission(params: {
    sellerId: string;
    sellerName: string;
    saleId: string;
    saleNumber: number;
    saleAmount: number;
    commissionPercentage: number;
    storeId: string;
    date?: string;
  }): SellerCommission {
    const commissionAmount = Math.round(((params.saleAmount * params.commissionPercentage) / 100) * 100) / 100;
    const newCommission: SellerCommission = {
      id: 'comm_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      sellerId: params.sellerId,
      sellerName: params.sellerName,
      saleId: params.saleId,
      saleNumber: params.saleNumber,
      date: params.date || new Date().toISOString(),
      saleAmount: params.saleAmount,
      commissionPercentage: params.commissionPercentage,
      commissionAmount,
      status: 'PENDENTE',
      storeId: params.storeId,
      createdAt: new Date().toISOString(),
    };

    const commissions = this.getCommissions();
    commissions.unshift(newCommission);
    this.set(STORAGE_KEYS.SELLER_COMMISSIONS, commissions);
    return newCommission;
  }

  public markCommissionPaid(commissionId: string): { success: boolean; error?: string } {
    const commissions = this.getCommissions();
    const commission = commissions.find((c) => c.id === commissionId);
    if (!commission) return { success: false, error: 'Comissão não encontrada.' };

    commission.status = 'PAGA';
    commission.paidAt = new Date().toISOString();
    this.set(STORAGE_KEYS.SELLER_COMMISSIONS, commissions);

    this.addAuditLog(
      'PAGAMENTO_COMISSAO',
      'Vendedores',
      commission.sellerId,
      `Comissão de R$ ${commission.commissionAmount.toFixed(2)} (venda #${commission.saleNumber}) para "${commission.sellerName}" marcada como paga.`
    );
    return { success: true };
  }

  public cancelCommission(saleId: string, cancelReason: string): void {
    const commissions = this.getCommissions();
    let updated = false;
    for (const c of commissions) {
      if (c.saleId === saleId && (c.status === 'ATIVA' || c.status === 'PENDENTE')) {
        c.status = 'CANCELADA';
        c.cancelledAt = new Date().toISOString();
        c.cancelReason = cancelReason;
        updated = true;
      }
    }
    if (updated) {
      this.set(STORAGE_KEYS.SELLER_COMMISSIONS, commissions);
    }
  }

  // --- SETTINGS ---
  public getSettings(): StoreSettings {
    return this.get<StoreSettings>(STORAGE_KEYS.SETTINGS, INITIAL_SETTINGS);
  }

  public saveSettings(settings: StoreSettings): void {
    if (!this.hasCurrentPermission('admin.companySettings')) {
      window.alert('Você não tem permissão para alterar as configurações da empresa.');
      return;
    }
    this.set(STORAGE_KEYS.SETTINGS, settings);
    this.addAuditLog('ALTERACAO_CONFIGURACOES', 'Configurações', undefined, 'Atualização das configurações gerais da loja.');
  }

  // --- PRODUCTS ---
  public getProducts(): Product[] {
    return this.get<Product[]>(STORAGE_KEYS.PRODUCTS, INITIAL_PRODUCTS);
  }

  public getProductById(id: string): Product | undefined {
    return this.getProducts().find((p) => p.id === id);
  }

  public saveProduct(product: Product): void {
    const products = this.getProducts();
    const index = products.findIndex((p) => p.id === product.id);
    const isNew = index < 0;
    if (!this.hasCurrentPermission(isNew ? 'stock.create' : 'stock.edit')) {
      window.alert(isNew ? 'Você não tem permissão para cadastrar produtos.' : 'Você não tem permissão para editar produtos.');
      return;
    }

    if (isNew) {
      products.push(product);
      this.addAuditLog('CADASTRO_PRODUTO', 'Produtos', product.id, `Produto "${product.name}" (${product.code}) cadastrado.`);
    } else {
      const old = products[index];
      products[index] = product;
      let diffMsg = `Produto "${product.name}" atualizado.`;
      if (old.salePrice !== product.salePrice) {
        diffMsg += ` Preço de venda alterado de R$ ${old.salePrice.toFixed(2)} para R$ ${product.salePrice.toFixed(2)}.`;
        this.addAuditLog('ALTERACAO_PRECO', 'Produtos', product.id, diffMsg);
      } else {
        this.addAuditLog('ALTERACAO_PRODUTO', 'Produtos', product.id, diffMsg);
      }
    }
    this.set(STORAGE_KEYS.PRODUCTS, products);
  }

  public deleteProduct(id: string): void {
    if (!this.hasCurrentPermission('stock.delete')) {
      window.alert('Você não tem permissão para excluir produtos.');
      return;
    }
    const products = this.getProducts();
    const prod = products.find((p) => p.id === id);
    if (!prod) return;

    // Soft inactivate to preserve history
    prod.active = false;
    this.set(STORAGE_KEYS.PRODUCTS, products);
    this.addAuditLog('INATIVACAO_PRODUTO', 'Produtos', id, `Produto "${prod.name}" marcado como inativo.`);
  }

  // --- SUPPLIERS ---
  public getSuppliers(): Supplier[] {
    return this.get<Supplier[]>(STORAGE_KEYS.SUPPLIERS, INITIAL_SUPPLIERS);
  }

  public saveSupplier(supplier: Supplier): void {
    const list = this.getSuppliers();
    const index = list.findIndex((s) => s.id === supplier.id);
    if (index >= 0) {
      list[index] = supplier;
      this.addAuditLog('ALTERACAO_FORNECEDOR', 'Fornecedores', supplier.id, `Fornecedor "${supplier.name}" atualizado.`);
    } else {
      list.push(supplier);
      this.addAuditLog('CADASTRO_FORNECEDOR', 'Fornecedores', supplier.id, `Fornecedor "${supplier.name}" cadastrado.`);
    }
    this.set(STORAGE_KEYS.SUPPLIERS, list);
  }

  // --- STOCK & MOVEMENTS ---
  public getStockMovements(): StockMovement[] {
    return this.get<StockMovement[]>(STORAGE_KEYS.STOCK_MOVEMENTS, INITIAL_STOCK_MOVEMENTS);
  }

  public adjustStock(params: {
    productId: string;
    movementType: StockMovement['movementType'];
    quantity: number; // For manual, quantity can be positive or delta
    newTargetStock?: number; // In case of inventory exact count
    reason: string;
    referenceId?: string;
  }): { success: boolean; error?: string } {
    const needed = params.movementType === 'AJUSTE_INVENTARIO' ? 'stock.adjust'
      : params.movementType.startsWith('ENTRADA') ? 'stock.entry'
      : params.movementType.startsWith('SAIDA') ? 'stock.exit' : 'stock.adjust';
    if (!this.hasCurrentPermission(needed)) {
      return { success: false, error: 'Você não tem permissão para esta movimentação de estoque.' };
    }
    const products = this.getProducts();
    const index = products.findIndex((p) => p.id === params.productId);
    if (index < 0) return { success: false, error: 'Produto não encontrado.' };

    const product = products[index];
    const prevStock = product.currentStock;
    let computedNewStock = prevStock;
    let movementQty = params.quantity;

    if (params.movementType === 'AJUSTE_INVENTARIO' && params.newTargetStock !== undefined) {
      computedNewStock = params.newTargetStock;
      movementQty = computedNewStock - prevStock;
    } else {
      computedNewStock = prevStock + movementQty;
    }

    const settings = this.getSettings();
    if (computedNewStock < 0 && !settings.allowNegativeStock) {
      return {
        success: false,
        error: `Operação cancelada: Estoque não pode ficar negativo (Atual: ${prevStock}, Tentativa de saída: ${Math.abs(movementQty)}).`,
      };
    }

    product.currentStock = computedNewStock;
    products[index] = product;
    this.set(STORAGE_KEYS.PRODUCTS, products);

    const currentUser = this.getCurrentUser();
    const movement: StockMovement = {
      id: 'sm_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      productId: product.id,
      productName: product.name,
      movementType: params.movementType,
      previousStock: prevStock,
      quantity: movementQty,
      newStock: computedNewStock,
      reason: params.reason,
      userId: currentUser.id,
      userName: currentUser.name,
      referenceId: params.referenceId,
      createdAt: new Date().toISOString(),
    };

    const movements = this.getStockMovements();
    movements.unshift(movement);
    this.set(STORAGE_KEYS.STOCK_MOVEMENTS, movements);

    this.addAuditLog(
      'ALTERACAO_ESTOQUE',
      'Estoque',
      product.id,
      `${params.movementType}: Produto "${product.name}" de ${prevStock} para ${computedNewStock} un (${params.reason}).`
    );

    return { success: true };
  }

  // --- PURCHASES (ENTRADAS DE MERCADORIA) ---
  public getPurchases(): Purchase[] {
    return this.get<Purchase[]>(STORAGE_KEYS.PURCHASES, []);
  }

  public recordPurchase(purchase: Omit<Purchase, 'id' | 'createdAt' | 'userId' | 'userName'>): {
    success: boolean;
    purchaseId?: string;
    error?: string;
  } {
    if (!this.hasCurrentPermission('stock.entry')) {
      return { success: false, error: 'Você não tem permissão para registrar entradas.' };
    }
    if (!purchase.items.length) {
      return { success: false, error: 'A entrada deve conter ao menos um produto.' };
    }

    const currentUser = this.getCurrentUser();
    const id = 'purch_' + Date.now();
    const newPurchase: Purchase = {
      ...purchase,
      id,
      userId: currentUser.id,
      userName: currentUser.name,
      createdAt: new Date().toISOString(),
    };

    const products = this.getProducts();

    // Process each item: update stock & update cost price
    for (const item of purchase.items) {
      const prodIndex = products.findIndex((p) => p.id === item.productId);
      if (prodIndex >= 0) {
        const prod = products[prodIndex];
        const oldStock = prod.currentStock;
        prod.currentStock = oldStock + item.quantity;
        // Update cost if provided
        if (item.unitCost > 0) {
          prod.costPrice = item.unitCost;
        }
        products[prodIndex] = prod;

        // Record stock movement
        const movement: StockMovement = {
          id: 'sm_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          productId: prod.id,
          productName: prod.name,
          movementType: 'ENTRADA_COMPRA',
          previousStock: oldStock,
          quantity: item.quantity,
          newStock: prod.currentStock,
          reason: `Entrada de Mercadoria NF ${purchase.invoiceNumber} (${purchase.supplierName})`,
          userId: currentUser.id,
          userName: currentUser.name,
          referenceId: id,
          createdAt: new Date().toISOString(),
        };
        const movements = this.getStockMovements();
        movements.unshift(movement);
        this.set(STORAGE_KEYS.STOCK_MOVEMENTS, movements);
      }
    }

    this.set(STORAGE_KEYS.PRODUCTS, products);

    const purchases = this.getPurchases();
    purchases.unshift(newPurchase);
    this.set(STORAGE_KEYS.PURCHASES, purchases);

    this.addAuditLog(
      'ENTRADA_ESTOQUE',
      'Compras / Entradas',
      id,
      `Entrada de mercadorias NF ${purchase.invoiceNumber} de ${purchase.supplierName}. Total: R$ ${purchase.totalAmount.toFixed(2)} (${purchase.items.length} itens).`
    );

    return { success: true, purchaseId: id };
  }

  // --- CASH REGISTERS (CAIXA) ---
  public getCashRegisters(): CashRegister[] {
    return this.get<CashRegister[]>(STORAGE_KEYS.CASH_REGISTERS, INITIAL_CASH_REGISTERS);
  }

  public getActiveCashRegister(): CashRegister | undefined {
    return this.getCashRegisters().find((cr) => cr.status === 'OPEN');
  }

  public openCashRegister(initialFund: number, notes?: string): { success: boolean; error?: string; register?: CashRegister } {
    if (!this.hasCurrentPermission('cash.open')) {
      return { success: false, error: 'Você não tem permissão para abrir o caixa.' };
    }
    const active = this.getActiveCashRegister();
    if (active) {
      return { success: false, error: 'Já existe um caixa aberto no momento. Feche o caixa atual antes de abrir um novo.' };
    }

    const currentUser = this.getCurrentUser();
    const id = 'cr_' + Date.now();
    const newRegister: CashRegister = {
      id,
      openedAt: new Date().toISOString(),
      openedByUserId: currentUser.id,
      openedByUserName: currentUser.name,
      initialFund,
      openingNotes: notes,
      status: 'OPEN',
    };

    const registers = this.getCashRegisters();
    registers.unshift(newRegister);
    this.set(STORAGE_KEYS.CASH_REGISTERS, registers);

    // Record initial fund movement
    this.recordCashMovement({
      cashRegisterId: id,
      type: 'SUPRIMENTO',
      direction: 'IN',
      amount: initialFund,
      reason: 'Fundo inicial de troco para abertura',
    });

    this.addAuditLog(
      'ABERTURA_CAIXA',
      'Caixa',
      id,
      `Caixa aberto por ${currentUser.name} com fundo de troco de R$ ${initialFund.toFixed(2)}.`
    );

    return { success: true, register: newRegister };
  }

  public getCashMovements(registerId?: string): CashMovement[] {
    const list = this.get<CashMovement[]>(STORAGE_KEYS.CASH_MOVEMENTS, INITIAL_CASH_MOVEMENTS);
    if (registerId) {
      return list.filter((m) => m.cashRegisterId === registerId);
    }
    return list;
  }

  public recordCashMovement(params: {
    cashRegisterId: string;
    type: CashMovement['type'];
    direction: 'IN' | 'OUT';
    amount: number;
    paymentMethod?: CashMovement['paymentMethod'];
    reason: string;
    referenceId?: string;
  }): { success: boolean; error?: string } {
    if (params.type === 'SANGRIA' && params.reason !== 'Fundo inicial de troco para abertura' && !this.hasCurrentPermission('cash.sangria')) {
      return { success: false, error: 'Você não tem permissão para fazer sangria.' };
    }
    if (params.type === 'SUPRIMENTO' && params.reason !== 'Fundo inicial de troco para abertura' && !this.hasCurrentPermission('cash.suprimento')) {
      return { success: false, error: 'Você não tem permissão para fazer suprimento.' };
    }
    const active = this.getCashRegisters().find((c) => c.id === params.cashRegisterId);
    if (!active || active.status !== 'OPEN') {
      return { success: false, error: 'O caixa informado não está aberto.' };
    }

    const currentUser = this.getCurrentUser();
    const movement: CashMovement = {
      id: 'cm_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      cashRegisterId: params.cashRegisterId,
      type: params.type,
      direction: params.direction,
      amount: params.amount,
      paymentMethod: params.paymentMethod,
      reason: params.reason,
      userId: currentUser.id,
      userName: currentUser.name,
      referenceId: params.referenceId,
      createdAt: new Date().toISOString(),
    };

    const list = this.getCashMovements();
    list.unshift(movement);
    this.set(STORAGE_KEYS.CASH_MOVEMENTS, list);

    this.addAuditLog(
      params.type,
      'Caixa',
      params.cashRegisterId,
      `Movimentação de caixa: ${params.type} (${params.direction === 'IN' ? '+' : '-'} R$ ${params.amount.toFixed(2)}). Motivo: ${params.reason}.`
    );

    return { success: true };
  }

  public closeCashRegister(registerId: string, reportedDrawerCash: number, notes?: string): {
    success: boolean;
    error?: string;
    closing?: CashClosing;
  } {
    const registers = this.getCashRegisters();
    const index = registers.findIndex((r) => r.id === registerId && r.status === 'OPEN');
    if (index < 0) {
      return { success: false, error: 'Caixa aberto não encontrado para fechamento.' };
    }

    const reg = registers[index];
    const currentUser = this.getCurrentUser();

    if (!this.hasCurrentPermission('cash.close')) {
      return { success: false, error: 'Você não tem permissão para fechar o caixa.' };
    }
    // Check permissions
    if (currentUser.role === 'CASHIER' && reg.openedByUserId !== currentUser.id) {
      // Cashier can only close their own register
      return { success: false, error: 'Operador só pode fechar o caixa aberto por ele próprio.' };
    }

    // Calculate totals for this cash register
    const sales = this.getSales().filter((s) => s.cashRegisterId === registerId && s.status === 'CONCLUIDA');
    const movements = this.getCashMovements(registerId);

    let totalCashSales = 0;
    let totalPixSales = 0;
    let totalDebitSales = 0;
    let totalCreditSales = 0;
    let totalOtherSales = 0;

    for (const sale of sales) {
      for (const p of sale.payments) {
        if (p.method === 'DINHEIRO') totalCashSales += p.amount;
        else if (p.method === 'PIX') totalPixSales += p.amount;
        else if (p.method === 'DEBITO') totalDebitSales += p.amount;
        else if (p.method === 'CREDITO') totalCreditSales += p.amount;
        else totalOtherSales += p.amount;
      }
    }

    let totalSupplements = 0;
    let totalSangrias = 0;
    let totalExpenses = 0;

    for (const m of movements) {
      if (m.type === 'SUPRIMENTO' && m.reason !== 'Fundo inicial de troco para abertura') {
        totalSupplements += m.amount;
      } else if (m.type === 'SANGRIA') {
        totalSangrias += m.amount;
      } else if (m.type === 'DESPESA' || m.type === 'OUTRA_SAIDA') {
        totalExpenses += m.amount;
      }
    }

    // Expected Drawer Cash in physical bills:
    // Initial Fund + Cash Sales + Supplements - Sangrias - Expenses
    const expectedDrawerCash = reg.initialFund + totalCashSales + totalSupplements - totalSangrias - totalExpenses;
    const difference = reportedDrawerCash - expectedDrawerCash;

    let status: CashClosing['status'] = 'CORRETO';
    if (Math.abs(difference) < 0.01) {
      status = 'CORRETO';
    } else if (difference > 0) {
      status = 'SOBRA';
    } else {
      status = 'FALTA';
    }

    const summary = summarizeClosing(sales, this.getCatalog().orders);
    const closingId = 'close_' + Date.now();
    const closing: CashClosing = {
      id: closingId,
      cashRegisterId: registerId,
      openedAt: reg.openedAt,
      closedAt: new Date().toISOString(),
      openedByUserName: reg.openedByUserName,
      closedByUserName: currentUser.name,
      initialFund: reg.initialFund,
      totalCashSales,
      totalPixSales,
      totalDebitSales,
      totalCreditSales,
      totalOtherSales,
      totalSupplements,
      totalSangrias,
      totalExpenses,
      totalSales: totalCashSales + totalPixSales + totalDebitSales + totalCreditSales + totalOtherSales,
      totalPdvSales: summary.pdv.total,
      totalCatalogSales: summary.catalog.total,
      pdvCashSales: summary.pdv.DINHEIRO,
      pdvPixSales: summary.pdv.PIX,
      pdvCardSales: Math.round((summary.pdv.DEBITO + summary.pdv.CREDITO) * 100) / 100,
      catalogPixSales: summary.catalog.PIX,
      catalogCashSales: summary.catalog.DINHEIRO,
      catalogCardSales: Math.round((summary.catalog.DEBITO + summary.catalog.CREDITO) * 100) / 100,
      catalogOtherSales: summary.catalog.OUTROS,
      catalogOrdersCount: summary.catalogOrdersCount,
      catalogPaidCount: summary.catalogPaidCount,
      catalogPendingCount: summary.catalogPendingCount,
      expectedDrawerCash,
      reportedDrawerCash,
      difference,
      status,
      notes,
      createdAt: new Date().toISOString(),
    };

    // Save closing
    const closings = this.getCashClosings();
    closings.unshift(closing);
    this.set(STORAGE_KEYS.CASH_CLOSINGS, closings);

    // Update register
    reg.status = 'CLOSED';
    reg.closedAt = closing.closedAt;
    reg.closedByUserId = currentUser.id;
    reg.closedByUserName = currentUser.name;
    reg.closingId = closingId;
    registers[index] = reg;
    this.set(STORAGE_KEYS.CASH_REGISTERS, registers);

    this.addAuditLog(
      'FECHAMENTO_CAIXA',
      'Caixa',
      registerId,
      `Fechamento de caixa por ${currentUser.name}. Esperado: R$ ${expectedDrawerCash.toFixed(2)}, Contado: R$ ${reportedDrawerCash.toFixed(2)} (Status: ${status}, Dif: R$ ${difference.toFixed(2)}).`
    );

    return { success: true, closing };
  }

  public getCashClosings(): CashClosing[] {
    return this.get<CashClosing[]>(STORAGE_KEYS.CASH_CLOSINGS, []);
  }

  // --- SALES & POS ---
  public getSales(): Sale[] {
    return this.get<Sale[]>(STORAGE_KEYS.SALES, INITIAL_SALES);
  }

  public createSale(params: {
    items: Sale['items'];
    payments: PaymentSplit[];
    subtotal: number;
    discountTotal: number;
    total: number;
    customerName?: string;
    customerDocument?: string;
    sellerId?: string;
    sellerName?: string;
    amountReceived?: number;
    change?: number;
    catalogOrderId?: string;
    catalogOrderNumber?: string;
    origin?: Sale['origin'];
    pickupLocationId?: string;
    pickupLocationName?: string;
    /** Pix do catálogo aprovado com caixa fechado: venda pendente de conciliação. */
    allowNoCashRegister?: boolean;
    delivery?: Sale['delivery'];
    creditDueDate?: string;
  }): { success: boolean; sale?: Sale; error?: string } {
    if (!this.hasCurrentPermission('pdv.sell')) {
      return { success: false, error: 'Você não tem permissão para realizar vendas.' };
    }
    const discountCheck = validateDiscount(
      this.currentPermissionSubject(), params.subtotal, params.discountTotal, this.getSettings().maxDiscountPercent,
    );
    if (!discountCheck.ok) {
      return { success: false, error: discountCheck.error || 'Desconto acima do limite autorizado.' };
    }
    const activeRegister = this.getActiveCashRegister();
    if (!activeRegister && !params.allowNoCashRegister) {
      return {
        success: false,
        error: 'O caixa está FECHADO. É obrigatório abrir o caixa antes de realizar qualquer venda!',
      };
    }

    if (!params.items.length) {
      return { success: false, error: 'O carrinho está vazio.' };
    }

    const totalPaid = params.payments.reduce((acc, p) => acc + p.amount, 0);
    if (Math.abs(totalPaid - params.total) > 0.05) {
      return {
        success: false,
        error: `O valor dos pagamentos (R$ ${totalPaid.toFixed(2)}) não coincide com o total da venda (R$ ${params.total.toFixed(2)}).`,
      };
    }

    const fiadoAmount = params.payments.filter((p) => p.method === 'FIADO').reduce((a, p) => a + p.amount, 0);
    if (fiadoAmount > 0 && !params.customerName?.trim()) return { success: false, error: 'Venda no fiado exige o nome do cliente.' };
    // Verify stock availability
    const products = this.getProducts();
    const settings = this.getSettings();

    for (const item of params.items) {
      const prod = products.find((p) => p.id === item.productId);
      if (!prod) {
        return { success: false, error: `Produto "${item.productName}" não encontrado.` };
      }
      const stockUnits = itemStockUnits(item);
      if (prod.currentStock < stockUnits && !settings.allowNegativeStock) {
        return { success: false, error: `Estoque insuficiente para "${prod.name}". Solicitado: ${stockUnits} un, Disponível: ${prod.currentStock} un.` };
      }
      if (prod.beverage?.enabled && item.temperature === 'GELADA' && coldStock(prod) < stockUnits && !settings.allowNegativeStock) {
        return { success: false, error: `Estoque gelado insuficiente para "${prod.name}". Solicitado: ${stockUnits} un, Gelado: ${coldStock(prod)} un, Natural: ${naturalStock(prod)} un.` };
      }
      if (prod.beverage?.enabled && item.temperature === 'NATURAL' && naturalStock(prod) < stockUnits && !settings.allowNegativeStock) {
        return { success: false, error: `Estoque natural insuficiente para "${prod.name}". Solicitado: ${stockUnits} un, Natural: ${naturalStock(prod)} un, Gelado: ${coldStock(prod)} un.` };
      }
      if (prod.category === 'Calçados' && prod.stockBySize) {
        if (!item.size) return { success: false, error: `Escolha a numeração de "${prod.name}".` };
        const sizeStock = prod.stockBySize[item.size] || 0;
        if (sizeStock < item.quantity && !settings.allowNegativeStock) {
          return { success: false, error: `Sem estoque do tamanho ${item.size} de "${prod.name}" (disponível: ${sizeStock}).` };
        }
      }
    }

    // Decrement stock and write stock movements
    const currentUser = this.getCurrentUser();
    const saleId = 'sale_' + Date.now();
    const allSales = this.getSales();
    const nextSaleNum = allSales.length > 0 ? Math.max(...allSales.map((s) => s.saleNumber || 1000)) + 1 : 1001;

    for (const item of params.items) {
      const prodIndex = products.findIndex((p) => p.id === item.productId);
      const prod = products[prodIndex];
      const prevStock = prod.currentStock;
      const stockUnits = itemStockUnits(item);
      prod.currentStock = prevStock - stockUnits;
      if (prod.beverage?.enabled) {
        const dep = depositFor(prod, stockUnits, item.returnedEmpties || 0);
        item.stockUnits = stockUnits; item.returnedEmpties = dep.returnedUnits;
        item.depositChargedUnits = dep.chargedUnits; item.depositAmount = dep.amount;
        prod.beverage = { ...prod.beverage,
          coldStockUnits: item.temperature === 'GELADA' ? Math.max(0, coldStock(prod) - stockUnits) : Math.min(prod.currentStock, coldStock(prod)),
          emptyBottles: Math.max(0, (prod.beverage.emptyBottles || 0) + dep.returnedUnits) };
      }
      if (item.size && prod.stockBySize) {
        prod.stockBySize = { ...prod.stockBySize, [item.size]: Math.max(0, (prod.stockBySize[item.size] || 0) - item.quantity) };
      }
      products[prodIndex] = prod;

      const movement: StockMovement = {
        id: 'sm_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        productId: prod.id,
        productName: prod.name,
        movementType: 'SAIDA_VENDA',
        previousStock: prevStock,
        quantity: -stockUnits,
        newStock: prod.currentStock,
        reason: `Venda PDV #${nextSaleNum}${item.beverageMode ? ` (${item.quantity} ${item.beverageMode === 'CAIXA' ? 'caixa(s)' : 'un'} ${item.temperature || ''} = ${stockUnits} un)` : ''}`,
        userId: currentUser.id,
        userName: currentUser.name,
        referenceId: saleId,
        createdAt: new Date().toISOString(),
      };
      const movements = this.getStockMovements();
      movements.unshift(movement);
      this.set(STORAGE_KEYS.STOCK_MOVEMENTS, movements);
    }
    this.set(STORAGE_KEYS.PRODUCTS, products);

    // Resolve seller & commission calculation
    let resolvedSellerId: string | undefined = undefined;
    let resolvedSellerName: string | undefined = undefined;
    let commissionPercentage: number | undefined = undefined;
    let commissionAmount: number | undefined = undefined;

    const targetSellerId = params.sellerId || (currentUser.sellerId ? currentUser.sellerId : undefined);
    if (targetSellerId) {
      const seller = this.getSellerById(targetSellerId);
      if (seller && seller.active) {
        resolvedSellerId = seller.id;
        resolvedSellerName = seller.name;
        commissionPercentage = seller.commissionPercentage;
        commissionAmount = Math.round(((params.total * seller.commissionPercentage) / 100) * 100) / 100;

        // Record individual commission
        this.recordCommission({
          sellerId: seller.id,
          sellerName: seller.name,
          saleId,
          saleNumber: nextSaleNum,
          saleAmount: params.total,
          commissionPercentage: seller.commissionPercentage,
          storeId: seller.storeId || 'loja_principal',
        });
      }
    }

    // Create Sale record
    const newSale: Sale = {
      id: saleId,
      saleNumber: nextSaleNum,
      date: new Date().toISOString(),
      cashRegisterId: activeRegister?.id || '',
      userId: currentUser.id,
      userName: currentUser.name,
      sellerId: resolvedSellerId,
      sellerName: resolvedSellerName,
      commissionPercentage,
      commissionAmount,
      storeId: 'loja_principal',
      customerName: params.customerName?.trim() || undefined,
      customerDocument: params.customerDocument?.trim() || undefined,
      delivery: params.delivery,
      credit: fiadoAmount > 0 ? { customerName: params.customerName!.trim(), dueDate: params.creditDueDate, amount: Math.round(fiadoAmount*100)/100, paidAmount: 0, status: 'ABERTO' } : undefined,
      depositTotal: Math.round(params.items.reduce((a,i)=>a+(i.depositAmount||0),0)*100)/100 || undefined,
      items: params.items,
      subtotal: params.subtotal,
      discountTotal: params.discountTotal,
      total: params.total,
      payments: params.payments,
      amountReceived: params.amountReceived,
      change: params.change,
      catalogOrderId: params.catalogOrderId,
      catalogOrderNumber: params.catalogOrderNumber,
      origin: params.origin || (params.catalogOrderId ? 'CATALOGO_DIGITAL' : 'PDV'),
      pickupLocationId: params.pickupLocationId,
      pickupLocationName: params.pickupLocationName,
      reconciliationStatus: activeRegister ? 'CONCILIADA' : 'PENDENTE_CONCILIACAO',
      status: 'CONCLUIDA',
      createdAt: new Date().toISOString(),
    };

    allSales.unshift(newSale);
    this.set(STORAGE_KEYS.SALES, allSales);

    // Register cash movements for each payment (sem caixa aberto, a venda
    // Pix do catálogo fica pendente de conciliação, sem movimento retroativo)
    for (const p of params.payments) {
      if (!activeRegister || p.method === 'FIADO') continue;
      this.recordCashMovement({
        cashRegisterId: activeRegister.id,
        type: 'VENDA',
        direction: 'IN',
        amount: p.amount,
        paymentMethod: p.method,
        reason: `Venda #${nextSaleNum} (${p.method})`,
        referenceId: saleId,
      });
    }

    const sellerLogMsg = resolvedSellerName
      ? ` Vendedor: ${resolvedSellerName} (Comissão: R$ ${commissionAmount?.toFixed(2) || '0.00'} / ${commissionPercentage}%).`
      : '';

    this.addAuditLog(
      'VENDA_REALIZADA',
      'Vendas',
      saleId,
      `Venda #${nextSaleNum} finalizada com sucesso. Total: R$ ${params.total.toFixed(2)} (${params.items.length} itens). Operador: ${currentUser.name}.${sellerLogMsg}`
    );

    return { success: true, sale: newSale };
  }

  public cancelSale(saleId: string, reason: string): { success: boolean; error?: string } {
    const currentUser = this.getCurrentUser();
    const sales = this.getSales();
    const target = sales.find((saleItem) => saleItem.id === saleId);
    if (!this.hasCurrentPermission('pdv.cancelSale')
      && !(target?.catalogOrderId && this.hasCurrentPermission('catalog.approvePayment'))) {
      return { success: false, error: 'Você não tem permissão para cancelar vendas.' };
    }

    const index = sales.findIndex((s) => s.id === saleId);
    if (index < 0) return { success: false, error: 'Venda não encontrada.' };

    const sale = sales[index];
    if (sale.status === 'CANCELADA') {
      return { success: false, error: 'Esta venda já foi cancelada anteriormente.' };
    }

    // Return items to stock
    const products = this.getProducts();
    for (const item of sale.items) {
      const prodIndex = products.findIndex((p) => p.id === item.productId);
      if (prodIndex >= 0) {
        const prod = products[prodIndex];
        const prevStock = prod.currentStock;
        const stockUnits = itemStockUnits(item);
        prod.currentStock = prevStock + stockUnits;
        if (prod.beverage?.enabled) prod.beverage = { ...prod.beverage,
          coldStockUnits: item.temperature === 'GELADA' ? Math.min(prod.currentStock, coldStock(prod) + stockUnits) : coldStock(prod),
          emptyBottles: Math.max(0, (prod.beverage.emptyBottles || 0) - (item.returnedEmpties || 0)) };
        if (item.size && prod.stockBySize) {
          prod.stockBySize = { ...prod.stockBySize, [item.size]: (prod.stockBySize[item.size] || 0) + item.quantity };
        }
        products[prodIndex] = prod;

        const movement: StockMovement = {
          id: 'sm_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          productId: prod.id,
          productName: prod.name,
          movementType: 'CANCELAMENTO_VENDA',
          previousStock: prevStock,
          quantity: stockUnits,
          newStock: prod.currentStock,
          reason: `Estorno de venda #${sale.saleNumber} (${reason})`,
          userId: currentUser.id,
          userName: currentUser.name,
          referenceId: saleId,
          createdAt: new Date().toISOString(),
        };
        const movements = this.getStockMovements();
        movements.unshift(movement);
        this.set(STORAGE_KEYS.STOCK_MOVEMENTS, movements);
      }
    }
    this.set(STORAGE_KEYS.PRODUCTS, products);

    // Cancel sale record
    sale.status = 'CANCELADA';
    sale.cancelReason = reason;
    sale.cancelledAt = new Date().toISOString();
    sale.cancelledBy = currentUser.name;
    sales[index] = sale;
    this.set(STORAGE_KEYS.SALES, sales);

    // Cancel associated commission to ensure cancelled sale does not generate commission
    this.cancelCommission(saleId, reason);

    // Record cash reversal movement if register is still open
    const activeReg = this.getActiveCashRegister();
    if (activeReg && activeReg.id === sale.cashRegisterId) {
      this.recordCashMovement({
        cashRegisterId: activeReg.id,
        type: 'ESTORNO_VENDA',
        direction: 'OUT',
        amount: sale.total,
        reason: `Cancelamento da Venda #${sale.saleNumber}: ${reason}`,
        referenceId: saleId,
      });
    }

    this.addAuditLog(
      'VENDA_CANCELADA',
      'Vendas',
      saleId,
      `Venda #${sale.saleNumber} cancelada por ${currentUser.name}. Motivo: ${reason}. Produtos devolvidos ao estoque e comissão estornada.`
    );

    return { success: true };
  }

  // --- AUDIT LOGS ---
  public getAuditLogs(): AuditLog[] {
    return this.get<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, INITIAL_AUDIT_LOGS);
  }

  public addAuditLog(action: string, entity: string, entityId?: string, details: string = ''): void {
    const currentUser = this.getCurrentUser();
    const log: AuditLog = {
      id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      userId: currentUser?.id || 'sys',
      userName: currentUser?.name || 'Sistema',
      action,
      entity,
      entityId,
      details,
      createdAt: new Date().toISOString(),
    };
    const logs = this.getAuditLogs();
    logs.unshift(log);
    this.set(STORAGE_KEYS.AUDIT_LOGS, logs);
  }

  // --- BACKUP & RESTORE ---
  public exportBackup(): string {
    const backupData = {
      exportedAt: new Date().toISOString(),
      version: '1.1',
      products: this.getProducts(),
      suppliers: this.getSuppliers(),
      stockMovements: this.getStockMovements(),
      purchases: this.getPurchases(),
      sales: this.getSales(),
      cashRegisters: this.getCashRegisters(),
      cashMovements: this.getCashMovements(),
      cashClosings: this.getCashClosings(),
      auditLogs: this.getAuditLogs(),
      users: this.getUsers(),
      sellers: this.getSellers(),
      sellerCommissions: this.getCommissions(),
      settings: this.getSettings(),
    };
    return JSON.stringify(backupData, null, 2);
  }

  public importBackup(jsonString: string): { success: boolean; error?: string } {
    try {
      const data = JSON.parse(jsonString);
      if (!data.products || !data.sales) {
        return { success: false, error: 'Arquivo de backup inválido.' };
      }
      if (data.products) this.set(STORAGE_KEYS.PRODUCTS, data.products);
      if (data.suppliers) this.set(STORAGE_KEYS.SUPPLIERS, data.suppliers);
      if (data.stockMovements) this.set(STORAGE_KEYS.STOCK_MOVEMENTS, data.stockMovements);
      if (data.purchases) this.set(STORAGE_KEYS.PURCHASES, data.purchases);
      if (data.sales) this.set(STORAGE_KEYS.SALES, data.sales);
      if (data.cashRegisters) this.set(STORAGE_KEYS.CASH_REGISTERS, data.cashRegisters);
      if (data.cashMovements) this.set(STORAGE_KEYS.CASH_MOVEMENTS, data.cashMovements);
      if (data.cashClosings) this.set(STORAGE_KEYS.CASH_CLOSINGS, data.cashClosings);
      if (data.auditLogs) this.set(STORAGE_KEYS.AUDIT_LOGS, data.auditLogs);
      if (data.users) this.set(STORAGE_KEYS.USERS, data.users);
      if (data.sellers) this.set(STORAGE_KEYS.SELLERS, data.sellers);
      if (data.sellerCommissions) this.set(STORAGE_KEYS.SELLER_COMMISSIONS, data.sellerCommissions);
      if (data.settings) this.set(STORAGE_KEYS.SETTINGS, data.settings);

      this.addAuditLog('RESTAURACAO_BACKUP', 'Sistema', undefined, 'Restauração de banco de dados a partir de arquivo de backup.');
      return { success: true };
    } catch (e) {
      return { success: false, error: 'Erro ao processar arquivo JSON: ' + (e as Error).message };
    }
  }

  // --- CATÁLOGO DIGITAL (pedidos para retirada, pagamento presencial) ---
  public getCatalog(): CatalogConfig {
    const raw = this.get<CatalogConfig>(STORAGE_KEYS.CATALOG, EMPTY_CATALOG);
    return {
      enabled: !!raw?.enabled,
      token: typeof raw?.token === 'string' ? raw.token : '',
      pickupLocations: Array.isArray(raw?.pickupLocations) ? raw.pickupLocations : [],
      pix: raw?.pix && typeof raw.pix === 'object' ? raw.pix : undefined,
      orders: Array.isArray(raw?.orders) ? raw.orders : [],
      nextOrderNumber: Number(raw?.nextOrderNumber) > 0 ? Number(raw.nextOrderNumber) : 1,
    };
  }

  private saveCatalog(catalog: CatalogConfig): void {
    this.set(STORAGE_KEYS.CATALOG, catalog);
  }

  private newCatalogToken(): string {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** Ativa/desativa o catálogo e gera o token do link (só Administrador). */
  public returnEmpties(productId: string, quantity: number, refundPerUnit?: number): { success: boolean; error?: string; refund?: number } {
    if (!this.hasCurrentPermission('pdv.sell')) return { success: false, error: 'Sem permissão para registrar devolução de vasilhame.' };
    const products = this.getProducts(); const prod = products.find((p) => p.id === productId);
    if (!prod?.beverage?.returnable) return { success: false, error: 'Produto não é retornável.' };
    const qty = Math.max(0, Math.floor(quantity)); if (!qty) return { success: false, error: 'Informe a quantidade de vazios.' };
    prod.beverage = { ...prod.beverage, emptyBottles: (prod.beverage.emptyBottles || 0) + qty };
    this.set(STORAGE_KEYS.PRODUCTS, products);
    const refund = Math.round(qty * (refundPerUnit ?? prod.beverage.depositValue) * 100) / 100;
    this.addAuditLog('VASILHAME_DEVOLVIDO', 'Depósito de Bebidas', productId, `${qty} vazio(s) de ${prod.name} devolvido(s); caução a devolver R$ ${refund.toFixed(2)}.`);
    return { success: true, refund };
  }
  public receiveCreditPayment(saleId: string, amount: number, method: 'DINHEIRO'|'PIX'|'DEBITO'|'CREDITO'): { success: boolean; error?: string } {
    if (!this.hasCurrentPermission('pdv.sell')) return { success: false, error: 'Sem permissão para receber fiado.' };
    const sales = this.getSales(); const sale = sales.find((x) => x.id === saleId);
    if (!sale?.credit || sale.status === 'CANCELADA') return { success: false, error: 'Fiado não encontrado.' };
    const pay = Math.min(sale.credit.amount - sale.credit.paidAmount, Math.max(0, amount));
    if (pay <= 0) return { success: false, error: 'Valor inválido ou fiado já pago.' };
    const reg = this.getActiveCashRegister(); if (!reg) return { success: false, error: 'Abra o caixa para receber o fiado.' };
    sale.credit.paidAmount = Math.round((sale.credit.paidAmount + pay) * 100) / 100;
    sale.credit.status = sale.credit.paidAmount >= sale.credit.amount ? 'PAGO' : 'PARCIAL';
    this.set(STORAGE_KEYS.SALES, sales);
    this.recordCashMovement({ cashRegisterId: reg.id, type: 'OUTRA_ENTRADA', direction: 'IN', amount: pay, paymentMethod: method, reason: `Recebimento fiado venda #${sale.saleNumber} (${sale.credit.customerName})`, referenceId: sale.id });
    this.addAuditLog('FIADO_RECEBIDO', 'Depósito de Bebidas', sale.id, `R$ ${pay.toFixed(2)} recebido de ${sale.credit.customerName}; saldo R$ ${(sale.credit.amount-sale.credit.paidAmount).toFixed(2)}.`);
    return { success: true };
  }
  public updateDeliveryStatus(saleId: string, status: 'PENDENTE'|'SAIU'|'ENTREGUE'): { success: boolean; error?: string } {
    const sales = this.getSales(); const sale = sales.find((x) => x.id === saleId);
    if (!sale?.delivery) return { success: false, error: 'Entrega não encontrada.' };
    sale.delivery.status = status; this.set(STORAGE_KEYS.SALES, sales); return { success: true };
  }

  public setCatalogEnabled(enabled: boolean): { success: boolean; error?: string; catalog?: CatalogConfig } {
    if (!this.hasCurrentPermission('catalog.configure')) {
      return { success: false, error: 'Só o administrador configura o Catálogo Digital.' };
    }
    const catalog = this.getCatalog();
    catalog.enabled = enabled;
    if (enabled && !catalog.token) catalog.token = this.newCatalogToken();
    this.saveCatalog(catalog);
    this.addAuditLog(enabled ? 'CATALOGO_ATIVADO' : 'CATALOGO_DESATIVADO', 'Catálogo Digital', undefined,
      enabled ? 'Catálogo Digital ativado e link gerado.' : 'Catálogo Digital desativado; o link público parou de funcionar.');
    return { success: true, catalog };
  }

  /** Gera um link novo; o anterior deixa de funcionar na hora. */
  public regenerateCatalogToken(): { success: boolean; error?: string; catalog?: CatalogConfig } {
    if (!this.hasCurrentPermission('catalog.configure')) {
      return { success: false, error: 'Só o administrador configura o Catálogo Digital.' };
    }
    const catalog = this.getCatalog();
    catalog.token = this.newCatalogToken();
    catalog.enabled = true;
    this.saveCatalog(catalog);
    this.addAuditLog('CATALOGO_NOVO_LINK', 'Catálogo Digital', undefined, 'Novo link do Catálogo Digital gerado; o link anterior foi invalidado.');
    return { success: true, catalog };
  }

  public savePickupLocations(locations: PickupLocation[]): { success: boolean; error?: string } {
    if (!this.hasCurrentPermission('catalog.configure')) {
      return { success: false, error: 'Só o administrador configura os locais de retirada.' };
    }
    const catalog = this.getCatalog();
    catalog.pickupLocations = locations;
    this.saveCatalog(catalog);
    this.addAuditLog('CATALOGO_LOCAIS_RETIRADA', 'Catálogo Digital', undefined,
      `Locais de retirada atualizados (${locations.filter((l) => l.active).length} ativo(s)).`);
    return { success: true };
  }

  /** Recarrega os dados da loja do servidor (pedidos novos do catálogo). */
  public async refreshFromServer(): Promise<boolean> {
    const session = this.getRemoteSession();
    if (!session) return false;
    try {
      const res = await api.getState(session.token);
      this.applyRemoteData(res.data);
      const current = this.getRemoteSession();
      if (current && current.token === session.token) {
        this.setRemoteSession({ ...current, dataRevision: res.dataRevision });
      }
      return true;
    } catch {
      return false;
    }
  }

  public updateCatalogOrderStatus(orderId: string, status: CatalogOrderStatus): { success: boolean; error?: string } {
    if (!this.hasCurrentPermission('catalog.updateStatus')) {
      return { success: false, error: 'Você não tem permissão para atualizar status de pedidos do catálogo.' };
    }
    const catalog = this.getCatalog();
    const order = catalog.orders.find((o) => o.id === orderId);
    if (!order) return { success: false, error: 'Pedido não encontrado.' };
    if (order.status === 'RETIRADO' || order.status === 'CANCELADO') {
      return { success: false, error: 'Pedido já finalizado; o status não pode mais mudar.' };
    }
    if (status === 'RETIRADO' && order.paymentStatus !== 'PAGO') {
      return { success: false, error: 'Registre o pagamento antes de marcar como retirado.' };
    }
    if (status === 'CANCELADO' && order.paymentStatus === 'PAGO') {
      return { success: false, error: 'Pedido pago só é cancelado com reembolso registrado.' };
    }
    order.status = status;
    order.updatedAt = new Date().toISOString();
    order.statusHistory = [...(order.statusHistory || []), { status, at: order.updatedAt, by: this.getCurrentUser().name }];
    this.saveCatalog(catalog);
    this.addAuditLog('CATALOGO_PEDIDO_STATUS', 'Catálogo Digital', order.id,
      `Pedido ${order.number} atualizado para ${status} por ${this.getCurrentUser().name}.`);
    return { success: true };
  }

  /**
   * Registra o pagamento presencial do pedido pelo fluxo do PDV (venda +
   * baixa de estoque + movimento de caixa, uma única vez) e finaliza a
   * retirada. Se já houver venda ligada ao pedido, não duplica.
   */
  public registerCatalogOrderPayment(
    orderId: string,
    paymentMethod: 'DINHEIRO' | 'PIX' | 'DEBITO' | 'CREDITO',
    amountReceived?: number,
  ): { success: boolean; error?: string; sale?: Sale } {
    if (!this.hasCurrentPermission('pdv.sell')) {
      return { success: false, error: 'Você não tem permissão para registrar vendas/pagamentos.' };
    }
    const catalog = this.getCatalog();
    const order = catalog.orders.find((o) => o.id === orderId);
    if (!order) return { success: false, error: 'Pedido não encontrado.' };
    if (order.status === 'CANCELADO') return { success: false, error: 'Pedido cancelado não pode ser pago.' };

    const existing = this.getSales().find((s) => s.catalogOrderId === order.id && s.status === 'CONCLUIDA');
    if (order.paymentStatus === 'PAGO' || existing) {
      // Já pago: só finaliza a retirada, sem nova venda nem nova baixa.
      order.paymentStatus = 'PAGO';
      if (existing) { order.saleId = existing.id; order.saleNumber = existing.saleNumber; }
      order.status = 'RETIRADO';
      order.updatedAt = new Date().toISOString();
      order.statusHistory = [...(order.statusHistory || []), { status: 'RETIRADO', at: order.updatedAt, by: this.getCurrentUser().name }];
      this.saveCatalog(catalog);
      return { success: true, sale: existing };
    }

    const products = this.getProducts();
    const items: Sale['items'] = order.items.map((item) => {
      const prod = products.find((p) => p.id === item.productId);
      return {
        productId: item.productId,
        productName: item.productName,
        code: item.code || prod?.code || '',
        unitPrice: item.unitPrice,
        costPrice: prod?.costPrice || 0,
        quantity: item.quantity,
        discount: 0,
        total: item.total,
        size: item.size,
        color: item.color,
        beverageMode: item.beverageMode, temperature: item.temperature, unitsPerCase: item.unitsPerCase, stockUnits: item.stockUnits, depositAmount: item.depositAmount,
      };
    });
    const received = paymentMethod === 'DINHEIRO' ? (amountReceived ?? order.total) : order.total;
    if (received < order.total) {
      return { success: false, error: 'Valor recebido menor que o total do pedido.' };
    }
    const result = this.createSale({
      items,
      payments: [{ method: paymentMethod, amount: order.total }],
      subtotal: order.total,
      discountTotal: 0,
      total: order.total,
      customerName: order.customerName,
      amountReceived: received,
      change: Math.max(0, received - order.total),
      catalogOrderId: order.id,
      catalogOrderNumber: order.number,
      origin: 'CATALOGO_DIGITAL',
      pickupLocationId: order.pickupLocationId,
      pickupLocationName: order.pickupLocationName,
      delivery: order.fulfillment === 'ENTREGA' ? { type: 'ENTREGA', fee: order.deliveryFee || 0, address: order.deliveryAddress, phone: order.customerPhone, status: 'PENDENTE' } : undefined,
    });
    if (!result.success || !result.sale) return { success: false, error: result.error };

    const fresh = this.getCatalog();
    const freshOrder = fresh.orders.find((o) => o.id === orderId);
    if (freshOrder) {
      freshOrder.paymentStatus = 'PAGO';
      freshOrder.financialStatus = 'PAGAMENTO_APROVADO';
      freshOrder.financialHistory = [...(freshOrder.financialHistory || []),
        { status: 'PAGAMENTO_APROVADO', at: new Date().toISOString(), by: this.getCurrentUser().name }];
      freshOrder.paymentMethod = paymentMethod;
      freshOrder.saleId = result.sale.id;
      freshOrder.saleNumber = result.sale.saleNumber;
      freshOrder.status = 'RETIRADO';
      freshOrder.updatedAt = new Date().toISOString();
      freshOrder.statusHistory = [...(freshOrder.statusHistory || []), { status: 'RETIRADO', at: freshOrder.updatedAt, by: this.getCurrentUser().name }];
      this.saveCatalog(fresh);
    }
    this.addAuditLog('CATALOGO_PEDIDO_PAGO', 'Catálogo Digital', order.id,
      `Pedido ${order.number} pago presencialmente (${paymentMethod}) e retirado. Venda #${result.sale.saleNumber}.`);
    return { success: true, sale: result.sale };
  }


  /** Pix da empresa exibido no catálogo (só Administrador). */
  public saveCatalogPixConfig(pix: CatalogPixConfig | null): { success: boolean; error?: string } {
    if (!this.hasCurrentPermission('catalog.configure')) {
      return { success: false, error: 'Só o administrador configura o Pix da loja.' };
    }
    const catalog = this.getCatalog();
    if (pix) {
      const key = pix.key.trim();
      const beneficiary = pix.beneficiary.trim();
      if (!key || !beneficiary) {
        return { success: false, error: 'Informe a chave Pix e o nome do beneficiário.' };
      }
      catalog.pix = {
        key: key.slice(0, 140),
        beneficiary: beneficiary.slice(0, 80),
        bank: pix.bank?.trim().slice(0, 60) || undefined,
        city: pix.city?.trim().slice(0, 40) || undefined,
      };
    } else {
      catalog.pix = undefined;
    }
    this.saveCatalog(catalog);
    this.addAuditLog('CATALOGO_PIX_CONFIGURADO', 'Catálogo Digital', undefined,
      pix ? 'Chave Pix da loja configurada para o Catálogo Digital.' : 'Pix do Catálogo Digital removido; opção Pix indisponível.');
    return { success: true };
  }

  private catalogOrderItems(order: CatalogOrder): Sale['items'] {
    const products = this.getProducts();
    return order.items.map((item) => {
      const prod = products.find((prodItem) => prodItem.id === item.productId);
      return {
        productId: item.productId,
        productName: item.productName,
        code: item.code || prod?.code || '',
        unitPrice: item.unitPrice,
        costPrice: prod?.costPrice || 0,
        quantity: item.quantity,
        discount: 0,
        total: item.total,
        size: item.size,
        color: item.color,
        beverageMode: item.beverageMode, temperature: item.temperature, unitsPerCase: item.unitsPerCase, stockUnits: item.stockUnits, depositAmount: item.depositAmount,
      };
    });
  }

  private setOrderFinancial(order: CatalogOrder, status: CatalogFinancialStatus, reason?: string): void {
    order.financialStatus = status;
    order.updatedAt = new Date().toISOString();
    order.financialHistory = [...(order.financialHistory || []),
      { status, at: order.updatedAt, by: this.getCurrentUser().name, ...(reason ? { reason } : {}) }];
  }

  /** Coloca o comprovante Pix em análise (não aprova o pagamento). */
  public markCatalogPaymentAnalysis(orderId: string): { success: boolean; error?: string } {
    if (!this.hasCurrentPermission('catalog.approvePayment')) {
      return { success: false, error: 'Você não tem permissão para conferir pagamentos Pix.' };
    }
    const catalog = this.getCatalog();
    const order = catalog.orders.find((o) => o.id === orderId);
    if (!order) return { success: false, error: 'Pedido não encontrado.' };
    if (order.paymentStatus === 'PAGO') return { success: false, error: 'Pagamento já aprovado.' };
    this.setOrderFinancial(order, 'PAGAMENTO_EM_ANALISE');
    order.paymentReview = { action: 'EM_ANALISE', by: this.getCurrentUser().name, byId: this.getCurrentUser().id, at: order.updatedAt };
    this.saveCatalog(catalog);
    this.addAuditLog('CATALOGO_PIX_EM_ANALISE', 'Catálogo Digital', order.id,
      `Comprovante Pix do pedido ${order.number} em análise por ${this.getCurrentUser().name}.`);
    return { success: true };
  }

  /**
   * Aprova o Pix conferido: registra a venda origem Catálogo Digital forma
   * PIX uma única vez (baixa de estoque + financeiro). Com caixa aberto,
   * entra nele; com caixa fechado, fica pendente de conciliação — nunca
   * retroativo em caixa encerrado e nunca como dinheiro de gaveta.
   */
  public approveCatalogPixPayment(
    orderId: string,
    transactionId?: string,
  ): { success: boolean; error?: string; sale?: Sale; pendingReconciliation?: boolean } {
    if (!this.hasCurrentPermission('catalog.approvePayment')) {
      return { success: false, error: 'Você não tem permissão para aprovar pagamentos Pix.' };
    }
    const catalog = this.getCatalog();
    const order = catalog.orders.find((o) => o.id === orderId);
    if (!order) return { success: false, error: 'Pedido não encontrado.' };
    if (order.paymentOption !== 'PIX') return { success: false, error: 'Este pedido é de pagamento presencial.' };
    if (order.status === 'CANCELADO') return { success: false, error: 'Pedido cancelado não pode ser aprovado.' };
    const existing = this.getSales().find((sale) => sale.catalogOrderId === order.id && sale.status === 'CONCLUIDA');
    if (order.paymentStatus === 'PAGO' || existing) {
      return { success: false, error: 'Pagamento já aprovado; aprovação duplicada bloqueada.', sale: existing };
    }
    const activeRegister = this.getActiveCashRegister();
    const result = this.createSale({
      items: this.catalogOrderItems(order),
      payments: [{ method: 'PIX', amount: order.total }],
      subtotal: order.total,
      discountTotal: 0,
      total: order.total,
      customerName: order.customerName,
      catalogOrderId: order.id,
      catalogOrderNumber: order.number,
      origin: 'CATALOGO_DIGITAL',
      pickupLocationId: order.pickupLocationId,
      pickupLocationName: order.pickupLocationName,
      allowNoCashRegister: true,
    });
    if (!result.success || !result.sale) return { success: false, error: result.error };

    const fresh = this.getCatalog();
    const freshOrder = fresh.orders.find((o) => o.id === orderId);
    if (freshOrder) {
      const now = new Date().toISOString();
      freshOrder.paymentStatus = 'PAGO';
      freshOrder.paymentMethod = 'PIX';
      freshOrder.saleId = result.sale.id;
      freshOrder.saleNumber = result.sale.saleNumber;
      freshOrder.paymentReview = {
        action: 'APROVADO', by: this.getCurrentUser().name, byId: this.getCurrentUser().id,
        at: now, amount: order.total, method: 'PIX',
        ...(transactionId?.trim() ? { transactionId: transactionId.trim().slice(0, 80) } : {}),
      };
      this.setOrderFinancial(freshOrder, 'PAGAMENTO_APROVADO');
      this.saveCatalog(fresh);
    }
    this.addAuditLog('CATALOGO_PIX_APROVADO', 'Catálogo Digital', order.id,
      `Pix do pedido ${order.number} aprovado por ${this.getCurrentUser().name}. Venda #${result.sale.saleNumber} origem Catálogo Digital (PIX)${activeRegister ? ' no caixa aberto' : ' pendente de conciliação (caixa fechado)'}.`);
    return { success: true, sale: result.sale, pendingReconciliation: !activeRegister };
  }

  /** Recusa o comprovante com motivo; cliente pode enviar outro. */
  public rejectCatalogPixPayment(orderId: string, reason: string): { success: boolean; error?: string } {
    if (!this.hasCurrentPermission('catalog.approvePayment')) {
      return { success: false, error: 'Você não tem permissão para recusar pagamentos Pix.' };
    }
    if (!reason.trim()) return { success: false, error: 'Informe o motivo da recusa.' };
    const catalog = this.getCatalog();
    const order = catalog.orders.find((o) => o.id === orderId);
    if (!order) return { success: false, error: 'Pedido não encontrado.' };
    if (order.paymentStatus === 'PAGO') return { success: false, error: 'Pagamento já aprovado não pode ser recusado.' };
    order.paymentReview = {
      action: 'RECUSADO', by: this.getCurrentUser().name, byId: this.getCurrentUser().id,
      at: new Date().toISOString(), reason: reason.trim().slice(0, 300),
    };
    this.setOrderFinancial(order, 'PAGAMENTO_RECUSADO', reason.trim());
    this.saveCatalog(catalog);
    this.addAuditLog('CATALOGO_PIX_RECUSADO', 'Catálogo Digital', order.id,
      `Comprovante Pix do pedido ${order.number} recusado por ${this.getCurrentUser().name}. Motivo: ${reason.trim()}`);
    return { success: true };
  }

  /** Reembolso de Pix aprovado: cancela a venda ligada e o pedido. */
  public refundCatalogPixPayment(orderId: string, reason: string): { success: boolean; error?: string } {
    if (!this.hasCurrentPermission('catalog.approvePayment')) {
      return { success: false, error: 'Você não tem permissão para registrar reembolso.' };
    }
    const catalog = this.getCatalog();
    const order = catalog.orders.find((o) => o.id === orderId);
    if (!order) return { success: false, error: 'Pedido não encontrado.' };
    if (order.financialStatus !== 'PAGAMENTO_APROVADO' || order.paymentStatus !== 'PAGO') {
      return { success: false, error: 'Só pagamento aprovado pode ser reembolsado.' };
    }
    const sale = this.getSales().find((saleItem) => saleItem.catalogOrderId === order.id && saleItem.status === 'CONCLUIDA');
    if (sale) {
      const cancelled = this.cancelSale(sale.id, `Reembolso Pix pedido ${order.number}: ${reason.trim() || 'solicitado'}`);
      if (!cancelled.success) return cancelled;
    }
    const fresh = this.getCatalog();
    const freshOrder = fresh.orders.find((o) => o.id === orderId);
    if (freshOrder) {
      freshOrder.status = 'CANCELADO';
      freshOrder.paymentReview = {
        action: 'REEMBOLSO', by: this.getCurrentUser().name, byId: this.getCurrentUser().id,
        at: new Date().toISOString(), amount: order.total, method: 'PIX',
        reason: reason.trim().slice(0, 300) || undefined,
      };
      this.setOrderFinancial(freshOrder, 'REEMBOLSO', reason.trim() || undefined);
      freshOrder.statusHistory = [...(freshOrder.statusHistory || []),
        { status: 'CANCELADO', at: freshOrder.updatedAt, by: this.getCurrentUser().name }];
      this.saveCatalog(fresh);
    }
    this.addAuditLog('CATALOGO_PIX_REEMBOLSO', 'Catálogo Digital', order.id,
      `Reembolso do Pix do pedido ${order.number} registrado por ${this.getCurrentUser().name}.`);
    return { success: true };
  }

  /** Vendas Pix do catálogo aguardando conciliação num caixa aberto. */
  public getPendingReconciliationSales(): Sale[] {
    return this.getSales().filter(
      (sale) => sale.status === 'CONCLUIDA' && sale.reconciliationStatus === 'PENDENTE_CONCILIACAO',
    );
  }

  /** Concilia a venda Pix pendente no caixa aberto, sem duplicar valor. */
  public conciliateCatalogSale(saleId: string): { success: boolean; error?: string } {
    if (!this.hasCurrentPermission('catalog.approvePayment')) {
      return { success: false, error: 'Você não tem permissão para conciliar vendas do catálogo.' };
    }
    const activeRegister = this.getActiveCashRegister();
    if (!activeRegister) return { success: false, error: 'Abra o caixa para conciliar a venda Pix.' };
    const sales = this.getSales();
    const sale = sales.find((saleItem) => saleItem.id === saleId);
    if (!sale || sale.reconciliationStatus !== 'PENDENTE_CONCILIACAO' || sale.status !== 'CONCLUIDA') {
      return { success: false, error: 'Venda pendente de conciliação não encontrada.' };
    }
    sale.cashRegisterId = activeRegister.id;
    sale.reconciliationStatus = 'CONCILIADA';
    this.set(STORAGE_KEYS.SALES, sales);
    for (const payment of sale.payments) {
      this.recordCashMovement({
        cashRegisterId: activeRegister.id,
        type: 'VENDA',
        direction: 'IN',
        amount: payment.amount,
        paymentMethod: payment.method,
        reason: `Venda #${sale.saleNumber} (${payment.method}) - Catálogo Digital ${sale.catalogOrderNumber || ''} conciliada`,
        referenceId: sale.id,
      });
    }
    this.addAuditLog('CATALOGO_PIX_CONCILIADO', 'Catálogo Digital', sale.catalogOrderId,
      `Venda #${sale.saleNumber} do pedido ${sale.catalogOrderNumber || ''} conciliada no caixa aberto por ${this.getCurrentUser().name}.`);
    return { success: true };
  }

  public resetToFactory(): void {
    localStorage.clear();
    this.init();
  }
}

export const db = new DatabaseService();
db.init();
