import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { CashRegister, CashClosing, CashMovement } from '../types';
import { db } from '../services/db';

export interface CashSummary {
  initialFund: number;
  totalCashSales: number;
  totalPixSales: number;
  totalDebitSales: number;
  totalCreditSales: number;
  totalOtherSales: number;
  totalSales: number;
  totalSupplements: number;
  totalSangrias: number;
  totalExpenses: number;
  expectedDrawerCash: number;
}

export type ActiveRegister = CashRegister & { openedByName: string; movements: CashMovement[] };

interface CashContextType {
  activeRegister: ActiveRegister | undefined;
  isCashOpen: boolean;
  summary: CashSummary;
  drawerStats: {
    expectedCash: number; initialFund: number; salesCash: number; salesPix: number;
    salesDebit: number; salesCredit: number; salesOther: number; totalSales: number;
    totalSangrias: number; totalSuprimentos: number;
  };
  openCash: (initialFund: number, notes?: string) => { success: boolean; error?: string };
  closeCash: (reportedCash: number, notes?: string) => { success: boolean; error?: string; closing?: CashClosing };
  addMovement: (type: 'SUPRIMENTO' | 'SANGRIA', amount: number, reason: string) => { success: boolean; error?: string };
  refreshCash: () => void;
  openRegister: (initialFund: number, notes?: string) => { success: boolean; error?: string };
  closeRegister: (reportedCash: number, notes?: string) => { success: boolean; error?: string; closing?: CashClosing };
}

const defaultSummary: CashSummary = {
  initialFund: 0,
  totalCashSales: 0,
  totalPixSales: 0,
  totalDebitSales: 0,
  totalCreditSales: 0,
  totalOtherSales: 0,
  totalSales: 0,
  totalSupplements: 0,
  totalSangrias: 0,
  totalExpenses: 0,
  expectedDrawerCash: 0,
};

const CashContext = createContext<CashContextType | undefined>(undefined);

export const CashProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeRegister, setActiveRegister] = useState<ActiveRegister | undefined>(undefined);
  const [summary, setSummary] = useState<CashSummary>(defaultSummary);

  const calculateSummary = useCallback((register?: CashRegister) => {
    if (!register) {
      setSummary(defaultSummary);
      return;
    }

    const sales = db.getSales().filter((s) => s.cashRegisterId === register.id && s.status === 'CONCLUIDA');
    const movements = db.getCashMovements(register.id);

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

    const totalSales = totalCashSales + totalPixSales + totalDebitSales + totalCreditSales + totalOtherSales;
    const expectedDrawerCash = register.initialFund + totalCashSales + totalSupplements - totalSangrias - totalExpenses;

    setSummary({
      initialFund: register.initialFund,
      totalCashSales,
      totalPixSales,
      totalDebitSales,
      totalCreditSales,
      totalOtherSales,
      totalSales,
      totalSupplements,
      totalSangrias,
      totalExpenses,
      expectedDrawerCash,
    });
  }, []);

  const refreshCash = useCallback(() => {
    const reg = db.getActiveCashRegister();
    setActiveRegister(reg ? {
      ...reg,
      openedByName: reg.openedByUserName,
      movements: db.getCashMovements(reg.id).filter((m) => m.type === 'SANGRIA' || m.type === 'SUPRIMENTO' || m.type === 'DESPESA'),
    } : undefined);
    calculateSummary(reg);
  }, [calculateSummary]);

  useEffect(() => {
    refreshCash();
  }, [refreshCash]);

  const openRegister = (initialFund: number, notes?: string) => {
    const res = db.openCashRegister(initialFund, notes);
    if (res.success) {
      refreshCash();
    }
    return res;
  };

  const closeRegister = (reportedCash: number, notes?: string) => {
    if (!activeRegister) {
      return { success: false, error: 'Nenhum caixa aberto.' };
    }
    const res = db.closeCashRegister(activeRegister.id, reportedCash, notes);
    if (res.success) {
      refreshCash();
    }
    return res;
  };

  const addMovement = (type: 'SUPRIMENTO' | 'SANGRIA', amount: number, reason: string) => {
    if (!activeRegister) return { success: false, error: 'Nenhum caixa aberto.' };
    const res = db.recordCashMovement({
      cashRegisterId: activeRegister.id, type,
      direction: type === 'SANGRIA' ? 'OUT' : 'IN', amount, reason,
    });
    if (res.success) refreshCash();
    return res;
  };

  return (
    <CashContext.Provider
      value={{
        activeRegister,
        isCashOpen: !!activeRegister,
        summary,
        drawerStats: {
          expectedCash: summary.expectedDrawerCash,
          initialFund: summary.initialFund,
          salesCash: summary.totalCashSales,
          salesPix: summary.totalPixSales,
          salesDebit: summary.totalDebitSales,
          salesCredit: summary.totalCreditSales,
          salesOther: summary.totalOtherSales,
          totalSales: summary.totalSales,
          totalSangrias: summary.totalSangrias,
          totalSuprimentos: summary.totalSupplements,
        },
        openCash: openRegister,
        closeCash: closeRegister,
        addMovement,
        refreshCash,
        openRegister,
        closeRegister,
      }}
    >
      {children}
    </CashContext.Provider>
  );
};

export const useCash = () => {
  const context = useContext(CashContext);
  if (!context) {
    throw new Error('useCash must be used within a CashProvider');
  }
  return context;
};
