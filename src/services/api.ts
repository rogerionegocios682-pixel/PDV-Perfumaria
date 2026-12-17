// Cliente da API do PDV (banco compartilhado no Supabase/Postgres, tabela pdv_state_v2).
// A API roda no mesmo projeto da Vercel, em /api. Em desenvolvimento local
// (vite), /api não existe — as chamadas falham com mensagem clara.
import { User } from '../types';

export interface LojaInfo {
  id: string;
  nomeLoja: string;
  adminNome: string;
  email: string;
  telefone?: string;
  status: 'PENDENTE' | 'ATIVA' | 'DESATIVADA';
  createdAt: string;
}

export interface LojaMasterInfo extends LojaInfo {
  produtos: number;
  vendas: number;
  vendedores: number;
  codigoRecuperacao: string;
  codigoRecuperacaoExpiraEm: string | null;
  updatedAt: string | null;
}

export interface LoginResult {
  token: string;
  loja: LojaInfo;
  user: User;
  data: Record<string, unknown> | null;
  dataRevision: number;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown> | null;
  dataRevision?: number;
  constructor(status: number, message: string, extra?: { code?: string; data?: Record<string, unknown> | null; dataRevision?: number }) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.data = extra?.data;
    this.dataRevision = extra?.dataRevision;
  }
}

const API_BASE = '/api';

async function request<T>(path: string, options?: { method?: string; body?: unknown; token?: string }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: options?.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Confira a internet e tente de novo.');
  }
  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    // resposta sem JSON (ex.: preview sem API)
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof payload.error === 'string' ? payload.error : 'Erro inesperado no servidor. Tente de novo.',
      {
        code: typeof payload.code === 'string' ? payload.code : undefined,
        data: (payload.data as Record<string, unknown> | null) ?? undefined,
        dataRevision: typeof payload.dataRevision === 'number' ? payload.dataRevision : undefined,
      },
    );
  }
  return payload as T;
}

export const api = {
  health: () => request<{ status: string; backend: string; documento?: string }>('/health'),
  masterStatus: () => request<{ definido: boolean; email: string; backend: string }>('/auth/master-status'),
  setupMaster: (senha: string) =>
    request<{ token: string; master: { email: string; nome: string } }>('/auth/setup-master', { method: 'POST', body: { senha } }),
  masterLogin: (senha: string) =>
    request<{ token: string; master: { email: string; nome: string } }>('/auth/master-login', { method: 'POST', body: { senha } }),
  masterChangePassword: (token: string, senhaAtual: string, novaSenha: string) =>
    request<{ token: string }>('/auth/master-change-password', { method: 'POST', token, body: { senhaAtual, novaSenha } }),
  register: (input: { nomeLoja: string; adminNome: string; email: string; telefone?: string; senha: string }) =>
    request<{ message: string }>('/auth/register', { method: 'POST', body: input }),
  login: (email: string, senha: string) =>
    request<LoginResult>('/auth/login', { method: 'POST', body: { email, senha } }),
  requestRecovery: (email: string) =>
    request<{ message: string }>('/auth/request-recovery', { method: 'POST', body: { email } }),
  resetPassword: (email: string, codigo: string, novaSenha: string) =>
    request<{ message: string }>('/auth/reset-password', { method: 'POST', body: { email, codigo, novaSenha } }),
  getState: (token: string) =>
    request<{ loja: LojaInfo; data: Record<string, unknown> | null; dataRevision: number }>('/state', { token }),
  postState: (token: string, data: Record<string, unknown>, dataRevision: number) =>
    request<{ dataRevision: number }>('/state', { method: 'POST', token, body: { data, dataRevision } }),
  masterLojas: (token: string) =>
    request<{ lojas: LojaMasterInfo[]; backend: { backend: string; documento?: string } }>('/master/lojas', { token }),
  masterLojaStatus: (token: string, lojaId: string, status: 'ATIVA' | 'DESATIVADA') =>
    request<{ loja: LojaInfo }>(`/master/lojas/${encodeURIComponent(lojaId)}/status`, { method: 'POST', token, body: { status } }),
  // Catálogo Digital público (sem login; token opaco do link)
  publicCatalog: (catalogToken: string) =>
    request<PublicCatalog>(`/catalogo/${encodeURIComponent(catalogToken)}`),
  publicCatalogOrder: (catalogToken: string, body: PublicOrderInput) =>
    request<{ ok: boolean; order: PublicOrderConfirmation }>(`/catalogo/${encodeURIComponent(catalogToken)}/pedidos`, { method: 'POST', body }),
  publicCatalogReceipt: (catalogToken: string, orderId: string, body: { accessToken: string; receipt: PublicReceiptInput }) =>
    request<{ ok: boolean; order: PublicOrderConfirmation }>(
      `/catalogo/${encodeURIComponent(catalogToken)}/pedidos/${encodeURIComponent(orderId)}/comprovante`,
      { method: 'POST', body },
    ),
};

export interface PublicCatalogProduct {
  id: string;
  name: string;
  description: string;
  category: string;
  price: number;
  imageUrl?: string;
  available: boolean;
  sizes: { size: string; available: boolean }[];
  beverage?: { unitsPerCase:number; casePrice:number; coldUnitPrice:number; coldCasePrice:number; returnable:boolean; depositValue:number; coldAvailable:boolean; naturalAvailable:boolean };
}

export interface PublicReceiptInput {
  fileName: string;
  mime: 'image/jpeg' | 'image/png' | 'application/pdf';
  dataUrl: string;
}

export interface PublicCatalog {
  ok: boolean;
  store: { name: string; logoDataUrl?: string; phone?: string; whatsapp?: string };
  /** Pix cadastrado pela empresa; null = Pix indisponível no catálogo. */
  pix: { key: string; beneficiary: string; bank?: string; city?: string } | null;
  segment?: string; defaultDeliveryFee?: number;
  pickupLocations: { id: string; name: string; address: string; neighborhood?: string; city?: string; reference?: string }[];
  products: PublicCatalogProduct[];
}

export interface PublicOrderInput {
  customerName: string;
  customerPhone: string;
  notes?: string;
  pickupLocationId: string;
  pickupReference?: string;
  clientOrderKey: string;
  paymentOption: 'PIX' | 'PRESENCIAL';
  receipt?: PublicReceiptInput;
  fulfillment?: 'RETIRADA'|'ENTREGA'; deliveryAddress?: string;
  items: { productId: string; quantity: number; size?: string; beverageMode?: string; temperature?: string }[];
}

export interface PublicOrderConfirmation {
  number: string;
  customerName: string;
  pickupLocationName: string;
  pickupAddress?: string;
  items: { productName: string; size?: string; quantity: number; unitPrice: number; total: number }[];
  total: number;
  status: string;
  paymentStatus: string;
  paymentOption: 'PIX' | 'PRESENCIAL';
  financialStatus: string;
  hasReceipt: boolean;
  /** Token do próprio pedido, só na criação (anexar comprovante depois). */
  orderId?: string;
  accessToken?: string;
  pix?: { key: string; beneficiary: string; bank?: string; payload: string } | null;
  createdAt: string;
}
