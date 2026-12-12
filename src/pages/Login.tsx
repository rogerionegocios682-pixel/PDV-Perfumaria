import React, { useEffect, useState } from 'react';
import { Lock, Mail, Eye, EyeOff, Wallet, Package, BarChart3, Receipt, ArrowRight, ArrowLeft, Store, ShieldCheck, KeyRound, UserPlus, Phone, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import { BrandMark } from '../components/common/BrandLogo';

type Mode = 'login' | 'cadastro' | 'master' | 'recuperar' | 'redefinir';

const MASTER_EMAIL = 'rogerionegocios682@gmail.com';

const inputCls = 'w-full rounded-xl border border-stone-300 bg-white py-3 pl-10 pr-3 text-base outline-none focus:border-[#8a4b2a] focus:ring-2 focus:ring-[#8a4b2a]/20 disabled:bg-stone-100';
const labelCls = 'block text-sm font-medium';

export const Login: React.FC = () => {
  const { login, register, requestRecovery, resetPassword, masterLogin, setupMaster } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [backendArquivo, setBackendArquivo] = useState(false);
  const [masterDefinido, setMasterDefinido] = useState<boolean | null>(null);

  // Cadastro de loja
  const [nomeLoja, setNomeLoja] = useState('');
  const [adminNome, setAdminNome] = useState('');
  const [telefone, setTelefone] = useState('');

  // Recuperação
  const [codigo, setCodigo] = useState('');

  useEffect(() => {
    api.health()
      .then((h) => setBackendArquivo(h.backend !== 'supabase'))
      .catch(() => setBackendArquivo(false));
  }, []);

  useEffect(() => {
    if (mode === 'master' && masterDefinido === null) {
      api.masterStatus()
        .then((s) => setMasterDefinido(s.definido))
        .catch(() => setMasterDefinido(true));
    }
  }, [mode, masterDefinido]);

  const go = (next: Mode) => {
    setMode(next);
    setError('');
    setNotice('');
    setPassword('');
    setConfirm('');
  };

  const run = async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro inesperado. Tente de novo.');
    } finally {
      setBusy(false);
    }
  };

  const submitLogin = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => { await login(email, password); });
  };

  const submitCadastro = (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 6) return setError('A senha deve ter pelo menos 6 caracteres.');
    if (password !== confirm) return setError('As senhas não conferem. Digite a mesma senha nos dois campos.');
    void run(async () => {
      const message = await register({ nomeLoja, adminNome, email, telefone, senha: password });
      go('login');
      setNotice(message);
    });
  };

  const submitMaster = (e: React.FormEvent) => {
    e.preventDefault();
    if (masterDefinido === false) {
      if (password.length < 6) return setError('A senha deve ter pelo menos 6 caracteres.');
      if (password !== confirm) return setError('As senhas não conferem. Digite a mesma senha nos dois campos.');
      void run(async () => { await setupMaster(password); });
      return;
    }
    void run(async () => { await masterLogin(password); });
  };

  const submitRecuperar = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const message = await requestRecovery(email);
      go('redefinir');
      setNotice(message);
    });
  };

  const submitRedefinir = (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 6) return setError('A nova senha deve ter pelo menos 6 caracteres.');
    if (password !== confirm) return setError('As senhas não conferem. Digite a mesma senha nos dois campos.');
    void run(async () => {
      const message = await resetPassword(email, codigo, password);
      go('login');
      setNotice(message);
    });
  };

  const passwordField = (label: string, value: string, onChange: (v: string) => void, autoComplete: string) => (
    <label className={`${labelCls} mt-4`}>{label}
      <span className="relative mt-1.5 block">
        <Lock className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
        <input value={value} onChange={(e) => onChange(e.target.value)} type={show ? 'text' : 'password'} required autoComplete={autoComplete}
          placeholder="Sua senha" className={`${inputCls} pr-11`} />
        <button type="button" onClick={() => setShow(!show)} className="absolute right-2 top-2.5 rounded-lg p-1.5 text-stone-500" aria-label="Mostrar senha">
          {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </span>
    </label>
  );

  const emailField = (disabled = false) => (
    <label className={`${labelCls} mt-6`}>E-mail
      <span className="relative mt-1.5 block">
        <Mail className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
        <input value={email} disabled={disabled} onChange={(e) => setEmail(e.target.value)} type="email" required autoComplete="username"
          placeholder="voce@loja.com.br" className={inputCls} />
      </span>
    </label>
  );

  const titles: Record<Mode, { title: string; subtitle: string }> = {
    login: { title: 'PDV Gestão', subtitle: 'Herculano Gestor — entre para abrir o caixa e vender' },
    cadastro: { title: 'Novo cadastro', subtitle: 'Cadastre sua loja para usar o PDV' },
    master: { title: 'Acesso Master', subtitle: 'Administração das lojas cadastradas' },
    recuperar: { title: 'Esqueci minha senha', subtitle: 'Geramos um código de recuperação para você' },
    redefinir: { title: 'Redefinir senha', subtitle: 'Digite o código que o administrador te passou' },
  };

  return (
    <div className="min-h-screen bg-[#f7efe6] text-stone-900 grid lg:grid-cols-2">
      <section className="relative hidden lg:flex overflow-hidden bg-gradient-to-br from-[#3d2012] via-[#5c3420] to-[#8a4b2a] text-[#fff7ec]">
        <div aria-hidden className="absolute -right-32 -top-32 h-96 w-96 rounded-full bg-[#d9a441]/20 blur-3xl" />
        <div aria-hidden className="absolute -left-40 bottom-0 h-96 w-96 rounded-full bg-[#fff7ec]/10 blur-3xl" />
        <div aria-hidden className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, #fff7ec 1px, transparent 0)', backgroundSize: '28px 28px' }} />
        <div className="relative flex w-full flex-col justify-between p-10 xl:p-14">
          <div className="flex items-center gap-4">
            <BrandMark className="h-16 w-16 shrink-0 drop-shadow-[0_16px_32px_rgba(0,0,0,0.35)]" />
            <div className="leading-tight">
              <p className="font-serif text-3xl font-bold">PDV Gestão</p>
              <p className="text-xs font-bold uppercase tracking-[0.3em] text-[#d9a441]">Herculano Gestor</p>
            </div>
          </div>

          <div className="mx-auto w-full max-w-lg rounded-[28px] border border-white/15 bg-[#fffaf3] p-6 text-stone-900 shadow-[0_32px_80px_rgba(0,0,0,0.35)]">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#8a4b2a]">Balcão de vendas</p>
                <p className="mt-1 font-serif text-2xl font-bold">Caixa aberto</p>
              </div>
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">
                <span className="h-2 w-2 rounded-full bg-emerald-500" /> Operando
              </span>
            </div>
            <div className="mt-6 grid grid-cols-3 gap-3 text-center">
              <div className="rounded-2xl bg-[#f7efe6] px-2 py-4">
                <Wallet className="mx-auto h-6 w-6 text-[#8a4b2a]" />
                <p className="mt-2 text-sm font-semibold">Caixa</p>
                <p className="text-xs text-stone-500">Abertura e fechamento</p>
              </div>
              <div className="rounded-2xl bg-[#f7efe6] px-2 py-4">
                <Package className="mx-auto h-6 w-6 text-[#8a4b2a]" />
                <p className="mt-2 text-sm font-semibold">Estoque</p>
                <p className="text-xs text-stone-500">Produtos sob controle</p>
              </div>
              <div className="rounded-2xl bg-[#f7efe6] px-2 py-4">
                <BarChart3 className="mx-auto h-6 w-6 text-[#8a4b2a]" />
                <p className="mt-2 text-sm font-semibold">Relatórios</p>
                <p className="text-xs text-stone-500">Vendas do dia</p>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-[#e7d8c6] px-4 py-3">
              <Receipt className="h-6 w-6 shrink-0 text-[#8a4b2a]" />
              <p className="text-sm"><span className="font-semibold">Comprovante em PDF</span> <span className="text-stone-500">a cada venda, com a marca da sua loja.</span></p>
            </div>
          </div>

          <div>
            <p className="text-sm tracking-[0.25em] uppercase text-amber-200">Para lojas de todos os segmentos</p>
            <h1 className="font-serif text-5xl leading-tight mt-3">Sua loja, do balcão ao fechamento do caixa.</h1>
            <p className="mt-4 max-w-md text-[#f3e2cf]">Venda, controle o estoque, gere o comprovante em PDF e feche o dia com o relatório na mão.</p>
            <div className="mt-6 flex flex-wrap gap-3 text-sm">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5"><Wallet className="h-4 w-4" /> Caixa</span>
              <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5"><Package className="h-4 w-4" /> Estoque</span>
              <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5"><BarChart3 className="h-4 w-4" /> Relatórios</span>
            </div>
          </div>
        </div>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md rounded-[28px] border border-[#e7d8c6] bg-[#fffaf3] p-6 shadow-[0_24px_60px_rgba(93,58,35,0.16)] sm:p-8">
          <div className="flex items-center gap-3">
            {mode === 'master' ? (
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#8a4b2a] text-white"><ShieldCheck className="h-6 w-6" /></div>
            ) : (
              <BrandMark className="h-12 w-12 shrink-0" />
            )}
            <div>
              <h2 className="font-serif text-2xl leading-tight">{titles[mode].title}</h2>
              <p className="text-sm text-stone-500">{titles[mode].subtitle}</p>
            </div>
          </div>

          {backendArquivo && (
            <p className="mt-5 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-sm text-amber-900">
              Banco compartilhado ainda não configurado neste ambiente. Cadastros feitos aqui podem não ficar salvos entre aparelhos.
            </p>
          )}
          {notice && <p className="mt-5 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 text-sm text-emerald-800">{notice}</p>}
          {error && <p className="mt-5 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2.5 text-sm text-rose-700">{error}</p>}

          {mode === 'login' && (
            <form onSubmit={submitLogin}>
              {emailField()}
              {passwordField('Senha', password, setPassword, 'current-password')}
              <div className="mt-3 text-right">
                <button type="button" onClick={() => go('recuperar')} className="text-sm font-medium text-[#8a4b2a] hover:underline">
                  Esqueci minha senha
                </button>
              </div>
              <button disabled={busy} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#8a4b2a] py-3.5 font-semibold text-white shadow-sm transition hover:bg-[#74401f] active:scale-[0.99] disabled:opacity-60">
                {busy ? 'Entrando…' : 'Entrar no sistema'} <ArrowRight className="h-5 w-5" />
              </button>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button type="button" onClick={() => go('cadastro')} className="flex items-center justify-center gap-2 rounded-xl border border-[#8a4b2a] py-3 font-semibold text-[#8a4b2a] transition hover:bg-[#8a4b2a]/5">
                  <UserPlus className="h-5 w-5" /> Novo cadastro
                </button>
                <button type="button" onClick={() => go('master')} className="flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white py-3 font-semibold text-stone-700 transition hover:bg-stone-50">
                  <ShieldCheck className="h-5 w-5" /> Acesso Master
                </button>
              </div>
              <p className="mt-4 text-center text-xs leading-relaxed text-stone-500">
                Loja nova? Toque em Novo cadastro. A ativação é feita pelo administrador.
              </p>
            </form>
          )}

          {mode === 'cadastro' && (
            <form onSubmit={submitCadastro}>
              <label className={`${labelCls} mt-6`}>Nome da loja
                <span className="relative mt-1.5 block">
                  <Store className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
                  <input value={nomeLoja} onChange={(e) => setNomeLoja(e.target.value)} required placeholder="Ex.: Minha Loja" className={inputCls} />
                </span>
              </label>
              <label className={`${labelCls} mt-4`}>Seu nome (responsável pela loja)
                <span className="relative mt-1.5 block">
                  <UserIcon className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
                  <input value={adminNome} onChange={(e) => setAdminNome(e.target.value)} required autoComplete="name" placeholder="Seu nome" className={inputCls} />
                </span>
              </label>
              {emailField()}
              <label className={`${labelCls} mt-4`}>Telefone / WhatsApp
                <span className="relative mt-1.5 block">
                  <Phone className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
                  <input value={telefone} onChange={(e) => setTelefone(e.target.value)} type="tel" autoComplete="tel" placeholder="(81) 99999-9999" className={inputCls} />
                </span>
              </label>
              {passwordField('Crie sua senha', password, setPassword, 'new-password')}
              {passwordField('Repita a senha', confirm, setConfirm, 'new-password')}
              <button disabled={busy} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#8a4b2a] py-3.5 font-semibold text-white shadow-sm transition hover:bg-[#74401f] active:scale-[0.99] disabled:opacity-60">
                {busy ? 'Cadastrando…' : 'Cadastrar minha loja'} <ArrowRight className="h-5 w-5" />
              </button>
              <p className="mt-4 text-center text-xs leading-relaxed text-stone-500">
                Depois do cadastro, sua loja fica pendente até o administrador ativar.
              </p>
              <button type="button" onClick={() => go('login')} className="mt-3 flex w-full items-center justify-center gap-2 text-sm font-medium text-stone-600 hover:underline">
                <ArrowLeft className="h-4 w-4" /> Voltar para o login
              </button>
            </form>
          )}

          {mode === 'master' && (
            <form onSubmit={submitMaster}>
              <label className={`${labelCls} mt-6`}>E-mail master
                <span className="relative mt-1.5 block">
                  <Mail className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
                  <input value={MASTER_EMAIL} disabled type="email" className={inputCls} />
                </span>
              </label>
              {masterDefinido === false && (
                <p className="mt-4 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-sm text-amber-900">
                  Primeiro acesso master: crie sua senha agora. Não existe senha padrão.
                </p>
              )}
              {passwordField(masterDefinido === false ? 'Crie a senha master' : 'Senha master', password, setPassword, masterDefinido === false ? 'new-password' : 'current-password')}
              {masterDefinido === false && passwordField('Repita a senha', confirm, setConfirm, 'new-password')}
              <button disabled={busy || masterDefinido === null} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-stone-900 py-3.5 font-semibold text-white shadow-sm transition hover:bg-stone-800 active:scale-[0.99] disabled:opacity-60">
                {busy ? 'Entrando…' : masterDefinido === false ? 'Definir senha e entrar' : 'Entrar no Painel Master'} <ShieldCheck className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => go('login')} className="mt-4 flex w-full items-center justify-center gap-2 text-sm font-medium text-stone-600 hover:underline">
                <ArrowLeft className="h-4 w-4" /> Voltar para o login da loja
              </button>
            </form>
          )}

          {mode === 'recuperar' && (
            <form onSubmit={submitRecuperar}>
              {emailField()}
              <p className="mt-4 text-sm leading-relaxed text-stone-600">
                Geramos um código de 6 dígitos, válido por 24 horas. Ele aparece para o administrador, que te passa o código para redefinir a senha.
              </p>
              <button disabled={busy} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#8a4b2a] py-3.5 font-semibold text-white shadow-sm transition hover:bg-[#74401f] active:scale-[0.99] disabled:opacity-60">
                {busy ? 'Gerando…' : 'Gerar código de recuperação'} <KeyRound className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => go('redefinir')} className="mt-4 flex w-full items-center justify-center gap-2 text-sm font-medium text-[#8a4b2a] hover:underline">
                Já tenho o código
              </button>
              <button type="button" onClick={() => go('login')} className="mt-2 flex w-full items-center justify-center gap-2 text-sm font-medium text-stone-600 hover:underline">
                <ArrowLeft className="h-4 w-4" /> Voltar para o login
              </button>
            </form>
          )}

          {mode === 'redefinir' && (
            <form onSubmit={submitRedefinir}>
              {emailField()}
              <label className={`${labelCls} mt-4`}>Código de recuperação
                <span className="relative mt-1.5 block">
                  <KeyRound className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
                  <input value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))} required inputMode="numeric" placeholder="6 dígitos" className={`${inputCls} tracking-[0.3em]`} />
                </span>
              </label>
              {passwordField('Nova senha', password, setPassword, 'new-password')}
              {passwordField('Repita a nova senha', confirm, setConfirm, 'new-password')}
              <button disabled={busy} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#8a4b2a] py-3.5 font-semibold text-white shadow-sm transition hover:bg-[#74401f] active:scale-[0.99] disabled:opacity-60">
                {busy ? 'Redefinindo…' : 'Redefinir senha'} <ArrowRight className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => go('login')} className="mt-4 flex w-full items-center justify-center gap-2 text-sm font-medium text-stone-600 hover:underline">
                <ArrowLeft className="h-4 w-4" /> Voltar para o login
              </button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
};
