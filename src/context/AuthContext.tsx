import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { User, UserRole, Seller } from '../types';
import {
  LEGACY_TO_NEW, PermissionSubject, effectiveDiscountLimit, effectivePermission,
  legacySellerToOverrides, validateDiscount,
} from '../services/permissions';
import { db } from '../services/db';
import { api, ApiError, LojaInfo } from '../services/api';

const MASTER_SESSION_KEY = 'elegance_master_session_v3';
const LOJA_SESSION_KEY = 'elegance_loja_session_v3';

interface LojaSession {
  token: string;
  loja: LojaInfo;
  user: User;
}

interface AuthContextType {
  currentUser: User;
  users: User[];
  sellers: Seller[];
  currentSeller: Seller | null;
  loja: LojaInfo | null;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { nomeLoja: string; adminNome: string; email: string; telefone?: string; senha: string }) => Promise<string>;
  requestRecovery: (email: string) => Promise<string>;
  resetPassword: (email: string, codigo: string, novaSenha: string) => Promise<string>;
  masterLogin: (password: string) => Promise<void>;
  setupMaster: (password: string) => Promise<void>;
  masterLogout: () => void;
  isMasterLoggedIn: boolean;
  masterToken: string | null;
  canAccess: (module: string) => boolean;
  hasPermission: (permissionKey: string) => boolean;
  discountLimitPercent: number | null;
  validateSaleDiscount: (subtotal: number, discountTotal: number) => { ok: boolean; error?: string; limit: number | null };
  refreshUsers: () => void;
  refreshSellers: () => void;
  logout: () => Promise<void>;
  isLoggedIn: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function readLojaSession(): LojaSession | null {
  try {
    const raw = localStorage.getItem(LOJA_SESSION_KEY);
    return raw ? (JSON.parse(raw) as LojaSession) : null;
  } catch {
    return null;
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lojaSession, setLojaSession] = useState<LojaSession | null>(() => readLojaSession());
  const [masterToken, setMasterToken] = useState<string | null>(() => localStorage.getItem(MASTER_SESSION_KEY));
  const [users, setUsers] = useState<User[]>(() => db.getUsers());
  const [sellers, setSellers] = useState<Seller[]>(() => db.getSellers());

  const currentUser: User = lojaSession?.user || db.getCurrentUser();
  const isLoggedIn = !!lojaSession;
  const isMasterLoggedIn = !!masterToken;

  const refreshUsers = () => setUsers(db.getUsers());
  const refreshSellers = () => setSellers(db.getSellers());

  // Ao abrir com sessão salva: confere se a loja continua ativa e traz os
  // dados mais recentes do servidor (outro aparelho pode ter salvado).
  const validatedRef = useRef(false);
  useEffect(() => {
    if (validatedRef.current || !lojaSession) return;
    validatedRef.current = true;
    const remote = db.getRemoteSession();
    if (!remote || remote.token !== lojaSession.token) {
      db.setRemoteSession({ token: lojaSession.token, lojaId: lojaSession.loja.id, dataRevision: remote?.dataRevision ?? 0 });
    }
    api.getState(lojaSession.token)
      .then((res) => {
        const current = db.getRemoteSession();
        if (res.data && res.dataRevision > (current?.dataRevision ?? 0)) {
          db.applyRemoteData(res.data);
          db.setRemoteSession({ token: lojaSession.token, lojaId: lojaSession.loja.id, dataRevision: res.dataRevision });
          refreshUsers();
          refreshSellers();
        }
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) {
          db.setRemoteSession(null);
          localStorage.removeItem(LOJA_SESSION_KEY);
          setLojaSession(null);
          db.clearLocalStoreData();
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentSeller = currentUser?.sellerId ? db.getSellerById(currentUser.sellerId) || null : null;

  const finishLojaLogin = async (result: Awaited<ReturnType<typeof api.login>>) => {
    const { token, loja, user, data, dataRevision } = result;
    db.setRemoteSession({ token, lojaId: loja.id, dataRevision });
    if (data) {
      db.applyRemoteData(data);
    } else if (db.hasLocalDataWorthMigrating()) {
      // Primeira entrada desta loja: sobe os dados reais que estavam só
      // neste navegador (versão antiga), sem apagar nada.
      const settings = db.getSettings();
      if (!settings.storeName || settings.storeName === 'Elegance Perfumaria & Calçados') {
        settings.storeName = loja.nomeLoja;
        db.saveSettings(settings);
      }
      await db.syncNow();
    } else {
      db.applyRemoteData(db.buildFreshStoreData(loja.id, loja.nomeLoja, loja.adminNome, loja.email));
      await db.syncNow();
    }
    // Garante o admin da loja na lista de usuários internos.
    if (user.role === 'ADMIN' && !db.getUsers().some((u) => u.id === user.id)) {
      db.saveUser(user);
      await db.syncNow();
    }
    db.setSession(user);
    const session: LojaSession = { token, loja, user };
    localStorage.setItem(LOJA_SESSION_KEY, JSON.stringify(session));
    setLojaSession(session);
    refreshUsers();
    refreshSellers();
    db.addAuditLog('LOGIN', 'Autenticação', user.id, `Usuário ${user.name} (${user.role}) efetuou login na loja ${loja.nomeLoja}.`);
  };

  const login = async (email: string, password: string) => {
    const result = await api.login(email.trim(), password);
    await finishLojaLogin(result);
  };

  const register = async (input: { nomeLoja: string; adminNome: string; email: string; telefone?: string; senha: string }) => {
    const res = await api.register({ ...input, email: input.email.trim() });
    return res.message;
  };

  const requestRecovery = async (email: string) => {
    const res = await api.requestRecovery(email.trim());
    return res.message;
  };

  const resetPassword = async (email: string, codigo: string, novaSenha: string) => {
    const res = await api.resetPassword(email.trim(), codigo.trim(), novaSenha);
    return res.message;
  };

  const finishMasterLogin = (token: string) => {
    localStorage.setItem(MASTER_SESSION_KEY, token);
    setMasterToken(token);
  };

  const masterLogin = async (password: string) => {
    const res = await api.masterLogin(password);
    finishMasterLogin(res.token);
  };

  const setupMaster = async (password: string) => {
    const res = await api.setupMaster(password);
    finishMasterLogin(res.token);
  };

  const masterLogout = () => {
    localStorage.removeItem(MASTER_SESSION_KEY);
    setMasterToken(null);
  };

  const logout = async () => {
    db.addAuditLog('LOGOUT', 'Autenticação', currentUser.id, `Usuário ${currentUser.name} efetuou logout.`);
    await db.syncNow();
    db.setRemoteSession(null);
    localStorage.removeItem(LOJA_SESSION_KEY);
    setLojaSession(null);
    db.clearLocalStoreData();
    refreshUsers();
    refreshSellers();
  };

  // Sujeito de permissões do usuário logado, sempre lido do cadastro atual
  // (alteração do administrador vale na próxima sincronização/login).
  const permissionSubject = (): PermissionSubject | null => {
    if (!currentUser) return null;
    if (currentUser.role === 'SELLER' || currentUser.sellerId) {
      const seller = currentSeller || (currentUser.sellerId ? db.getSellerById(currentUser.sellerId) : null);
      if (!seller) return { role: 'SELLER', active: false };
      return {
        role: 'SELLER',
        active: seller.active,
        customPermissions: seller.customPermissions ?? legacySellerToOverrides(seller.permissions as unknown as Record<string, boolean>),
        discountLimitPercent: seller.discountLimitPercent,
      };
    }
    const fresh = db.getUsers().find((u) => u.id === currentUser.id) || currentUser;
    return {
      role: fresh.role,
      active: fresh.active,
      customPermissions: fresh.customPermissions,
      discountLimitPercent: fresh.discountLimitPercent,
    };
  };

  const hasPermission = (permissionKey: string): boolean => {
    const subject = permissionSubject();
    if (!subject) return false;
    const key = LEGACY_TO_NEW[permissionKey] || permissionKey;
    return effectivePermission(subject, key);
  };

  const discountLimitPercent = (() => {
    const subject = permissionSubject();
    if (!subject) return 0;
    return effectiveDiscountLimit(subject, db.getSettings().maxDiscountPercent);
  })();

  const validateSaleDiscount = (subtotal: number, discountTotal: number) => {
    const subject = permissionSubject();
    if (!subject) return { ok: false, error: 'Usuário não identificado.', limit: 0 };
    const res = validateDiscount(subject, subtotal, discountTotal, db.getSettings().maxDiscountPercent);
    return { ok: res.ok, error: res.error, limit: res.limit };
  };

  const canAccess = (module: string): boolean => {
    if (!currentUser) return false;
    const mod = module.toLowerCase();
    const modulePermission: Record<string, string[]> = {
      dashboard: ['reports.general', 'reports.financial'],
      pos: ['pdv.access'],
      products: ['stock.view', 'stock.create', 'stock.edit'],
      stock: ['stock.view', 'stock.inventory', 'stock.entry', 'stock.adjust'],
      purchases: ['stock.entry'],
      suppliers: ['stock.edit', 'stock.view'],
      cash: ['cash.movements', 'cash.open', 'cash.close', 'cash.viewClosing'],
      reports: ['reports.own', 'reports.others', 'reports.general', 'reports.financial', 'reports.stock'],
      sellers: ['admin.usersEdit', 'reports.others'],
      users: ['admin.usersCreate', 'admin.usersEdit', 'admin.managePermissions'],
      audit: ['admin.auditLogs'],
      settings: ['admin.companySettings', 'admin.fiscalSettings'],
      catalog: ['catalog.view', 'catalog.share', 'catalog.orders'],
      beverage: ['pdv.access', 'stock.view'],
      fiscal: ['fiscal.view', 'fiscal.emit', 'admin.fiscalSettings'],
    };
    if (mod === 'dashboard' && currentUser.role !== 'SELLER' && currentUser.role !== 'CASHIER') return true;
    const keys = modulePermission[mod];
    if (!keys) return currentUser.role === 'ADMIN';
    return keys.some((k) => hasPermission(k));
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        users,
        sellers,
        currentSeller,
        loja: lojaSession?.loja || null,
        login,
        register,
        requestRecovery,
        resetPassword,
        masterLogin,
        setupMaster,
        masterLogout,
        isMasterLoggedIn,
        masterToken,
        canAccess,
        hasPermission,
        discountLimitPercent,
        validateSaleDiscount,
        refreshUsers,
        refreshSellers,
        logout,
        isLoggedIn,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
