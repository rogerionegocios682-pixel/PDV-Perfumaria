import React, { useState } from 'react';
import { Lock, Mail, Eye, EyeOff, Footprints, Sparkles, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db } from '../services/db';
import { User } from '../types';

export const Login: React.FC = () => {
  const { login, setupPassword, users, sellers } = useAuth();
  const settings = db.getSettings();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [setupUser, setSetupUser] = useState<User | null>(null);

  const accesses = [
    ...users.filter((u) => u.active).map((u) => ({ name: u.name.split(' (')[0], email: u.email, role: u.role === 'ADMIN' ? 'Administrador' : u.role === 'MANAGER' ? 'Gerente' : 'Caixa' })),
    ...sellers.filter((s) => s.active).map((s) => ({ name: s.name, email: s.email, role: 'Vendedor' })),
  ];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (setupUser) {
      if (password.length < 6) return setError('A senha deve ter pelo menos 6 caracteres.');
      if (password !== confirm) return setError('As senhas não conferem. Digite a mesma senha nos dois campos.');
      const res = setupPassword(setupUser, password);
      if (!res.success) setError(res.error || 'Não foi possível definir a senha.');
      return;
    }
    const res = login(email, password);
    if (res.status === 'invalid') setError('E-mail ou senha incorretos. Confira e tente de novo.');
    if (res.status === 'setup' && res.user) { setSetupUser(res.user); setPassword(''); }
  };

  return (
    <div className="min-h-screen bg-[#f7efe6] text-stone-900 grid lg:grid-cols-2">
      <section className="relative hidden lg:block overflow-hidden">
        <img src="https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1400&auto=format&fit=crop&q=80" alt="Interior de loja" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#2d1a12]/90 via-[#2d1a12]/35 to-transparent" />
        <div className="absolute bottom-0 p-10 text-[#fff7ec]">
          <p className="text-sm tracking-[0.25em] uppercase text-amber-200">Perfumaria &amp; calçados</p>
          <h1 className="font-serif text-5xl leading-tight mt-3">Sua loja, do balcão ao fechamento do caixa.</h1>
          <p className="mt-4 max-w-md text-[#f3e2cf]">Venda perfume e sapato, gere o comprovante em PDF e feche o dia com o relatório na mão.</p>
          <div className="mt-6 flex gap-3 text-sm">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5"><Sparkles className="h-4 w-4" /> Fragrâncias</span>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5"><Footprints className="h-4 w-4" /> Numeração 34 ao 44</span>
          </div>
        </div>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <form onSubmit={submit} className="w-full max-w-md rounded-[28px] border border-[#e7d8c6] bg-[#fffaf3] p-6 shadow-[0_24px_60px_rgba(93,58,35,0.16)] sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#8a4b2a] text-white"><Sparkles className="h-6 w-6" /></div>
            <div>
              <h2 className="font-serif text-2xl leading-tight">{settings.storeName}</h2>
              <p className="text-sm text-stone-500">Entre para abrir o caixa e vender</p>
            </div>
          </div>

          {setupUser ? (
            <div className="mt-6 rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900">
              <strong>Primeiro acesso de {setupUser.name.split(' (')[0]}.</strong><br />
              Crie sua senha agora. Ela fica guardada neste aparelho e será pedida nos próximos acessos.
            </div>
          ) : (
            <div className="mt-6">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">Quem está entrando?</p>
              <div className="flex flex-wrap gap-2">
                {accesses.map((a) => (
                  <button key={a.email} type="button" onClick={() => setEmail(a.email)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium ${email === a.email ? 'border-[#8a4b2a] bg-[#8a4b2a] text-white' : 'border-stone-300 bg-white text-stone-700'}`}>
                    {a.name} · {a.role}
                  </button>
                ))}
              </div>
            </div>
          )}

          <label className="mt-6 block text-sm font-medium">E-mail
            <span className="relative mt-1.5 block">
              <Mail className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
              <input value={setupUser ? setupUser.email : email} disabled={!!setupUser} onChange={(e) => setEmail(e.target.value)} type="email" required autoComplete="username"
                placeholder="voce@loja.com.br" className="w-full rounded-xl border border-stone-300 bg-white py-3 pl-10 pr-3 text-base outline-none focus:border-[#8a4b2a] focus:ring-2 focus:ring-[#8a4b2a]/20 disabled:bg-stone-100" />
            </span>
          </label>

          <label className="mt-4 block text-sm font-medium">{setupUser ? 'Crie sua senha' : 'Senha'}
            <span className="relative mt-1.5 block">
              <Lock className="absolute left-3 top-3.5 h-4 w-4 text-stone-400" />
              <input value={password} onChange={(e) => setPassword(e.target.value)} type={show ? 'text' : 'password'} required autoComplete={setupUser ? 'new-password' : 'current-password'}
                placeholder="Sua senha" className="w-full rounded-xl border border-stone-300 bg-white py-3 pl-10 pr-11 text-base outline-none focus:border-[#8a4b2a] focus:ring-2 focus:ring-[#8a4b2a]/20" />
              <button type="button" onClick={() => setShow(!show)} className="absolute right-2 top-2.5 rounded-lg p-1.5 text-stone-500" aria-label="Mostrar senha">
                {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </span>
          </label>

          {setupUser && (
            <label className="mt-4 block text-sm font-medium">Repita a senha
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} type={show ? 'text' : 'password'} required autoComplete="new-password"
                placeholder="Repita a senha" className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-3 text-base outline-none focus:border-[#8a4b2a] focus:ring-2 focus:ring-[#8a4b2a]/20" />
            </label>
          )}

          {error && <p className="mt-4 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2.5 text-sm text-rose-700">{error}</p>}

          <button className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#8a4b2a] py-3.5 font-semibold text-white shadow-sm transition hover:bg-[#74401f] active:scale-[0.99]">
            {setupUser ? 'Definir senha e entrar' : 'Entrar no sistema'} <ArrowRight className="h-5 w-5" />
          </button>
          <p className="mt-4 text-center text-xs leading-relaxed text-stone-500">
            Primeiro acesso? Toque no seu nome, digite seu e-mail e clique em entrar para criar a senha. Não existe senha padrão.
          </p>
        </form>
      </section>
    </div>
  );
};
