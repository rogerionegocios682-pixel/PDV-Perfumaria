import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { User, UserRole, Seller, SellerPermissions, DEFAULT_SELLER_PERMISSIONS } from '../types';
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
  hasPermission: (permissionKey: keyof SellerPermissions) => boolean;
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

  const hasPermission = (permissionKey: keyof SellerPermissions): boolean => {
    if (!currentUser) return false;
    if (currentUser.role === 'ADMIN') return true;
    if (currentUser.role === 'MANAGER') return true;

    if (currentUser.role === 'SELLER') {
      const seller = currentSeller || (currentUser.sellerId ? db.getSellerById(currentUser.sellerId) : null);
      if (!seller || !seller.active) return false;
      return !!seller.permissions?.[permissionKey];
    }

    if (currentUser.role === 'CASHIER') {
      if (permissionKey === 'pos_access' || permissionKey === 'pos_make_sales') return true;
      if (permissionKey === 'pos_apply_discount') return true;
      if (permissionKey === 'cash_view' || permissionKey === 'cash_open' || permissionKey === 'cash_close') return true;
      return false;
    }

    return false;
  };

  const canAccess = (module: string): boolean => {
    if (!currentUser) return false;
    const role: UserRole = currentUser.role;
    const mod = module.toLowerCase();

    if (role === 'ADMIN') return true;

    if (role === 'MANAGER') {
      const allowed = ['dashboard', 'pos', 'products', 'stock', 'purchases', 'suppliers', 'cash', 'reports', 'audit', 'sellers'];
      return allowed.includes(mod);
    }

    if (role === 'CASHIER') {
      const allowed = ['pos', 'cash'];
      return allowed.includes(mod);
    }

    if (role === 'SELLER') {
      const seller = currentSeller || (currentUser.sellerId ? db.getSellerById(currentUser.sellerId) : null);
      const perms = seller?.permissions || DEFAULT_SELLER_PERMISSIONS;

      if (mod === 'pos') return !!perms.pos_access;
      if (mod === 'products') return !!perms.products_view;
      if (mod === 'stock') return !!perms.stock_view;
      if (mod === 'purchases') return !!perms.stock_record_entry;
      if (mod === 'suppliers') return !!perms.cadastros_suppliers;
      if (mod === 'cash') return !!perms.cash_view;
      if (mod === 'reports') return !!(perms.reports_view || perms.reports_own_sales || perms.reports_commission);
      if (mod === 'sellers') return !!perms.cadastros_sellers;
      if (mod === 'users') return !!perms.users_view;
      if (mod === 'audit') return false;
      if (mod === 'settings') return false;
      if (mod === 'dashboard') return false;

      return false;
    }

    return false;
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
