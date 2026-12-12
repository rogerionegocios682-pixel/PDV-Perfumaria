import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Store, RefreshCw, LogOut, CheckCircle2, Ban, Clock, KeyRound, Package, ShoppingBag, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api, LojaMasterInfo } from '../services/api';

const statusStyle: Record<LojaMasterInfo['status'], { label: string; cls: string }> = {
  PENDENTE: { label: 'Pendente', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  ATIVA: { label: 'Ativa', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  DESATIVADA: { label: 'Desativada', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
};

export const MasterPanel: React.FC = () => {
  const { masterToken, masterLogout } = useAuth();
  const [lojas, setLojas] = useState<LojaMasterInfo[]>([]);
  const [backend, setBackend] = useState<string>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!masterToken) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.masterLojas(masterToken);
      setLojas(res.lojas);
      setBackend(res.backend.backend);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar as lojas.');
    } finally {
      setLoading(false);
    }
  }, [masterToken]);

  useEffect(() => { void load(); }, [load]);

  const changeStatus = async (loja: LojaMasterInfo, status: 'ATIVA' | 'DESATIVADA') => {
    if (!masterToken) return;
    const verb = status === 'ATIVA' ? 'ativar' : 'desativar';
    if (!window.confirm(`Deseja ${verb} a loja "${loja.nomeLoja}"?`)) return;
    setBusyId(loja.id);
    setError('');
    setNotice('');
    try {
      await api.masterLojaStatus(masterToken, loja.id, status);
      setNotice(status === 'ATIVA' ? `Loja "${loja.nomeLoja}" ativada. O cliente já pode entrar.` : `Loja "${loja.nomeLoja}" desativada. O acesso foi bloqueado.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao alterar o status da loja.');
    } finally {
      setBusyId(null);
    }
  };

  const pendentes = lojas.filter((l) => l.status === 'PENDENTE').length;
  const ativas = lojas.filter((l) => l.status === 'ATIVA').length;
  const desativadas = lojas.filter((l) => l.status === 'DESATIVADA').length;
  const comCodigo = lojas.filter((l) => l.codigoRecuperacao);

  return (
    <div className="min-h-screen bg-[#f7efe6] text-stone-900">
      <header className="bg-stone-900 text-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#8a4b2a]"><ShieldCheck className="h-6 w-6" /></div>
            <div>
              <h1 className="font-serif text-xl leading-tight">Painel Master</h1>
              <p className="text-xs text-stone-300">Elegance Perfumaria &amp; Calçados — lojas cadastradas</p>
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={() => void load()} className="flex items-center gap-2 rounded-xl bg-stone-800 px-3.5 py-2.5 text-sm font-medium hover:bg-stone-700">
              <RefreshCw className="h-4 w-4" /> Atualizar
            </button>
            <button onClick={masterLogout} className="flex items-center gap-2 rounded-xl bg-stone-800 px-3.5 py-2.5 text-sm font-medium hover:bg-stone-700">
              <LogOut className="h-4 w-4" /> Sair
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {backend && backend !== 'firestore' && (
          <p className="mb-5 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">
            Banco compartilhado ainda não configurado neste ambiente (falta a FIREBASE_SERVICE_ACCOUNT na Vercel). Cadastros aqui podem não ficar salvos entre aparelhos.
          </p>
        )}
        {notice && <p className="mb-5 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
        {error && <p className="mb-5 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">{error}</p>}

        <div className="mb-6 grid grid-cols-3 gap-3">
          <div className="rounded-2xl border border-[#e7d8c6] bg-[#fffaf3] p-4 text-center">
            <Clock className="mx-auto h-5 w-5 text-amber-600" />
            <p className="mt-1 font-serif text-2xl">{pendentes}</p>
            <p className="text-xs text-stone-500">Pendentes</p>
          </div>
          <div className="rounded-2xl border border-[#e7d8c6] bg-[#fffaf3] p-4 text-center">
            <CheckCircle2 className="mx-auto h-5 w-5 text-emerald-600" />
            <p className="mt-1 font-serif text-2xl">{ativas}</p>
            <p className="text-xs text-stone-500">Ativas</p>
          </div>
          <div className="rounded-2xl border border-[#e7d8c6] bg-[#fffaf3] p-4 text-center">
            <Ban className="mx-auto h-5 w-5 text-rose-600" />
            <p className="mt-1 font-serif text-2xl">{desativadas}</p>
            <p className="text-xs text-stone-500">Desativadas</p>
          </div>
        </div>

        {comCodigo.length > 0 && (
          <section className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:p-5">
            <h2 className="flex items-center gap-2 font-serif text-lg text-amber-900"><KeyRound className="h-5 w-5" /> Códigos de recuperação de senha</h2>
            <p className="mt-1 text-sm text-amber-800">Passe o código ao cliente da loja. Vale por 24 horas e só pode ser usado uma vez.</p>
            <ul className="mt-3 space-y-2">
              {comCodigo.map((loja) => (
                <li key={loja.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-4 py-3">
                  <span className="text-sm"><strong>{loja.nomeLoja}</strong> · {loja.email}</span>
                  <span className="rounded-lg bg-stone-900 px-3 py-1.5 font-mono text-lg tracking-[0.25em] text-white">{loja.codigoRecuperacao}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {loading ? (
          <p className="py-16 text-center text-stone-500">Carregando lojas…</p>
        ) : lojas.length === 0 ? (
          <div className="rounded-2xl border border-[#e7d8c6] bg-[#fffaf3] px-6 py-16 text-center">
            <Store className="mx-auto h-10 w-10 text-stone-400" />
            <p className="mt-3 font-serif text-xl">Nenhuma loja cadastrada ainda</p>
            <p className="mt-1 text-sm text-stone-500">Quando um cliente se cadastrar em “Novo cadastro”, a loja aparece aqui para você ativar.</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {lojas.map((loja) => (
              <li key={loja.id} className="rounded-2xl border border-[#e7d8c6] bg-[#fffaf3] p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-lg leading-tight">{loja.nomeLoja}</span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusStyle[loja.status].cls}`}>
                        {statusStyle[loja.status].label}
                      </span>
                    </p>
                    <p className="mt-1 text-sm text-stone-600">{loja.adminNome} · {loja.email}{loja.telefone ? ` · ${loja.telefone}` : ''}</p>
                    <p className="mt-1 text-xs text-stone-400">Cadastrada em {new Date(loja.createdAt).toLocaleDateString('pt-BR')}</p>
                    <p className="mt-2 flex flex-wrap gap-3 text-xs text-stone-500">
                      <span className="inline-flex items-center gap-1"><Package className="h-3.5 w-3.5" /> {loja.produtos} produtos</span>
                      <span className="inline-flex items-center gap-1"><ShoppingBag className="h-3.5 w-3.5" /> {loja.vendas} vendas</span>
                      <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {loja.vendedores} vendedores</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {loja.status !== 'ATIVA' && (
                      <button disabled={busyId === loja.id} onClick={() => void changeStatus(loja, 'ATIVA')}
                        className="flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
                        <CheckCircle2 className="h-4 w-4" /> Ativar
                      </button>
                    )}
                    {loja.status === 'ATIVA' && (
                      <button disabled={busyId === loja.id} onClick={() => void changeStatus(loja, 'DESATIVADA')}
                        className="flex items-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60">
                        <Ban className="h-4 w-4" /> Desativar
                      </button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
};
