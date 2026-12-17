import React, { useEffect, useState } from 'react';
import { FileText, Save, ShieldCheck, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { fiscalApi } from '../../services/fiscal';
import { FiscalConfig } from '../../types';
import { useAuth } from '../../context/AuthContext';

const inputCls = 'w-full mt-1 px-3 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white';
const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

/**
 * Configurações FISCAL / TRIBUTÁRIO da empresa (por loja).
 * Segredos (certificado A1 + senha, CSC, token do provedor) são enviados
 * uma vez ao servidor e guardados cifrados — nunca voltam para a tela.
 */
export const FiscalSettings: React.FC = () => {
  const { hasPermission } = useAuth();
  const canConfigure = hasPermission('admin.fiscalSettings');
  const [config, setConfig] = useState<FiscalConfig | null>(null);
  const [readiness, setReadiness] = useState<{ ready: boolean; missing: string[] } | null>(null);
  const [secretsEncryptionConfigured, setSecretsEncryptionConfigured] = useState(true);
  const [mock, setMock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [certPassword, setCertPassword] = useState('');
  const [certExpiresAt, setCertExpiresAt] = useState('');
  const [csc, setCsc] = useState('');
  const [cscId, setCscId] = useState('');
  const [providerToken, setProviderToken] = useState('');

  useEffect(() => {
    fiscalApi.status().then((status) => {
      setConfig(status.config);
      setReadiness(status.readiness);
      setSecretsEncryptionConfigured(status.secretsEncryptionConfigured);
      setMock(status.mockProvider);
      setCscId(status.config.cscId || '');
    }).catch((err) => setError(err instanceof Error ? err.message : 'Erro ao carregar configuração fiscal.'));
  }, []);

  if (!canConfigure) {
    return (
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-6 text-xs text-stone-500">
        <div className="flex items-center gap-2 font-serif font-bold text-stone-900 text-base mb-2">
          <FileText className="w-4 h-4 text-amber-700" /> Fiscal / Tributário
        </div>
        Somente o Administrador (permissão de configurações fiscais) pode ver e alterar esta seção.
      </div>
    );
  }
  if (!config) {
    return <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-6 text-xs text-stone-500">
      {error || 'Carregando configuração fiscal...'}
    </div>;
  }

  const set = (patch: Partial<FiscalConfig>) => setConfig({ ...config, ...patch });
  const setEndereco = (patch: Partial<FiscalConfig['endereco']>) =>
    setConfig({ ...config, endereco: { ...config.endereco, ...patch } });

  const save = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const res = await fiscalApi.saveConfig(config);
      setConfig(res.config); setReadiness(res.readiness);
      setMessage('Configuração fiscal salva.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Erro ao salvar.'); }
    finally { setBusy(false); }
  };

  const saveSecrets = async (body: Record<string, unknown>, okMessage: string) => {
    setBusy(true); setError(''); setMessage('');
    try {
      const res = await fiscalApi.saveSecrets(body);
      setConfig(res.config); setReadiness(res.readiness);
      setCertPassword(''); setCsc(''); setProviderToken('');
      setMessage(okMessage);
    } catch (err) { setError(err instanceof Error ? err.message : 'Erro ao guardar segredo fiscal.'); }
    finally { setBusy(false); }
  };

  const onCertFile = (file: File | undefined) => {
    if (!file) return;
    if (!certPassword) { setError('Informe a senha do certificado antes de enviar o arquivo .pfx.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = String(reader.result || '').split(',')[1] || '';
      void saveSecrets({
        certificatePfxBase64: base64, certificatePassword: certPassword,
        certificateExpiresAt: certExpiresAt || null,
      }, 'Certificado A1 guardado cifrado no servidor.');
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-6 space-y-5">
      <div className="flex items-center space-x-2 pb-3 border-b border-stone-100 text-stone-900 font-serif font-bold text-base">
        <FileText className="w-4 h-4 text-amber-700" />
        <span>Fiscal / Tributário — NFC-e (65) e NF-e (55)</span>
      </div>
      <p className="text-xs text-stone-500 leading-relaxed">
        Foco: <strong>NFC-e para bares e restaurantes na SEFAZ-{config.uf}</strong>; NF-e (55) preparada como segunda etapa.
        Para emitir de verdade a empresa precisa de credenciamento na SEFAZ-{config.uf}, certificado digital A1,
        CSC/idCSC da NFC-e e um provedor fiscal contratado (API). Nada é marcado como autorizado sem o retorno oficial.
        {mock && <strong className="text-orange-700"> Provedor MOCK ativo no servidor — homologação sem valor fiscal.</strong>}
      </p>
      {!secretsEncryptionConfigured && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          FISCAL_SECRET_KEY não está configurada no servidor (Vercel → Environment Variables). Sem ela, certificado/CSC/token não são guardados.
        </div>
      )}
      {readiness && (readiness.ready
        ? <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex gap-2"><CheckCircle2 className="w-4 h-4" /> Pronto para emitir.</div>
        : <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs">
            <strong>Ainda falta:</strong><ul className="list-disc ml-5 mt-1">{readiness.missing.map((m) => <li key={m}>{m}</li>)}</ul>
          </div>)}
      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs">{message}</div>}
      {error && <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs whitespace-pre-line">{error}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={config.enabled}
          onChange={(e) => set({ enabled: e.target.checked })} /> Ativar módulo fiscal nesta empresa</label>
        <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={config.autoEmitOnSale}
          onChange={(e) => set({ autoEmitOnSale: e.target.checked })} /> Emitir NFC-e automaticamente ao fechar a venda no PDV</label>
        <label>Ambiente
          <select value={config.ambiente} onChange={(e) => set({ ambiente: e.target.value as FiscalConfig['ambiente'] })} className={inputCls}>
            <option value="HOMOLOGACAO">Homologação (testes, sem valor fiscal)</option>
            <option value="PRODUCAO">Produção (valor fiscal)</option>
          </select>
        </label>
        <label>UF de emissão
          <select value={config.uf} onChange={(e) => set({ uf: e.target.value })} className={inputCls}>
            {UFS.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
          </select>
        </label>
        <label>Razão social<input value={config.razaoSocial} onChange={(e) => set({ razaoSocial: e.target.value })} className={inputCls} /></label>
        <label>Nome fantasia<input value={config.nomeFantasia} onChange={(e) => set({ nomeFantasia: e.target.value })} className={inputCls} /></label>
        <label>CNPJ<input value={config.cnpj} onChange={(e) => set({ cnpj: e.target.value.replace(/\D/g, '').slice(0, 14) })} className={inputCls + ' font-mono'} placeholder="Somente números" /></label>
        <label>Regime tributário
          <select value={config.regimeTributario} onChange={(e) => set({ regimeTributario: e.target.value as FiscalConfig['regimeTributario'] })} className={inputCls}>
            <option value="MEI">MEI</option>
            <option value="SIMPLES_NACIONAL">Simples Nacional</option>
            <option value="SIMPLES_EXCESSO">Simples Nacional — excesso de sublimite</option>
            <option value="REGIME_NORMAL">Regime Normal (Lucro Presumido/Real)</option>
          </select>
        </label>
        <label>Inscrição estadual<input value={config.inscricaoEstadual} onChange={(e) => set({ inscricaoEstadual: e.target.value })} className={inputCls} /></label>
        <label>Inscrição municipal (se houver)<input value={config.inscricaoMunicipal} onChange={(e) => set({ inscricaoMunicipal: e.target.value })} className={inputCls} /></label>
        <label className="sm:col-span-2">Logradouro<input value={config.endereco.logradouro} onChange={(e) => setEndereco({ logradouro: e.target.value })} className={inputCls} /></label>
        <label>Número<input value={config.endereco.numero} onChange={(e) => setEndereco({ numero: e.target.value })} className={inputCls} /></label>
        <label>Complemento<input value={config.endereco.complemento} onChange={(e) => setEndereco({ complemento: e.target.value })} className={inputCls} /></label>
        <label>Bairro<input value={config.endereco.bairro} onChange={(e) => setEndereco({ bairro: e.target.value })} className={inputCls} /></label>
        <label>Município<input value={config.endereco.municipio} onChange={(e) => setEndereco({ municipio: e.target.value })} className={inputCls} /></label>
        <label>Código IBGE do município (7 dígitos)<input value={config.endereco.codigoMunicipio}
          onChange={(e) => setEndereco({ codigoMunicipio: e.target.value.replace(/\D/g, '').slice(0, 7) })} className={inputCls + ' font-mono'} placeholder="Ex.: 2611606 (Recife)" /></label>
        <label>CEP<input value={config.endereco.cep} onChange={(e) => setEndereco({ cep: e.target.value.replace(/\D/g, '').slice(0, 8) })} className={inputCls + ' font-mono'} /></label>
        <label>Série NFC-e<input type="number" min="1" max="999" value={config.serieNfce} onChange={(e) => set({ serieNfce: Number(e.target.value) })} className={inputCls} /></label>
        <label>Próximo número NFC-e<input type="number" min="1" value={config.proximoNumeroNfce} onChange={(e) => set({ proximoNumeroNfce: Number(e.target.value) })} className={inputCls} /></label>
        <label>Série NF-e (2ª etapa)<input type="number" min="1" max="999" value={config.serieNfe} onChange={(e) => set({ serieNfe: Number(e.target.value) })} className={inputCls} /></label>
        <label>Próximo número NF-e<input type="number" min="1" value={config.proximoNumeroNfe} onChange={(e) => set({ proximoNumeroNfe: Number(e.target.value) })} className={inputCls} /></label>
        <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={config.contingencyEnabled}
          onChange={(e) => set({ contingencyEnabled: e.target.checked })} /> Contingência off-line NFC-e sem conexão</label>
        <label>Prazo cancelamento NFC-e (minutos)<input type="number" min="1" value={config.cancelWindowMinutesNfce}
          onChange={(e) => set({ cancelWindowMinutesNfce: Number(e.target.value) })} className={inputCls} /></label>
      </div>

      <div className="border-t border-stone-100 pt-4 space-y-4">
        <div className="flex items-center gap-2 font-serif font-bold text-stone-900">
          <ShieldCheck className="w-4 h-4 text-emerald-700" /> Provedor fiscal e segredos (cifrados no servidor)
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <label>Nome do provedor contratado<input value={config.providerName} onChange={(e) => set({ providerName: e.target.value })} className={inputCls} placeholder="Ex.: Focus NFe, PlugNotas, Nuvem Fiscal..." /></label>
          <label>URL da API do provedor (https)<input value={config.providerBaseUrl} onChange={(e) => set({ providerBaseUrl: e.target.value })} className={inputCls} placeholder="https://api.provedor.com.br/v1" /></label>
        </div>
        <button type="button" disabled={busy} onClick={() => void save()}
          className="flex items-center gap-2 px-5 py-2.5 bg-stone-900 disabled:bg-stone-300 text-white font-semibold text-xs rounded-xl">
          <Save className="w-4 h-4" /> Salvar configuração fiscal
        </button>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="space-y-2 p-4 bg-stone-50/60 border border-stone-200/80 rounded-2xl">
            <div className="font-bold">Certificado digital A1 {config.hasCertificate ? '✅ cadastrado' : '— não cadastrado'}
              {config.certificateExpiresAt && <span className="font-normal text-stone-500"> (validade {new Date(config.certificateExpiresAt).toLocaleDateString('pt-BR')})</span>}
            </div>
            <label>Senha do certificado<input type="password" value={certPassword} onChange={(e) => setCertPassword(e.target.value)} className={inputCls} autoComplete="off" /></label>
            <label>Validade do certificado<input type="date" value={certExpiresAt} onChange={(e) => setCertExpiresAt(e.target.value)} className={inputCls} /></label>
            <label className="inline-block px-4 py-2 bg-stone-900 text-white font-bold rounded-xl cursor-pointer">
              Enviar arquivo .pfx
              <input type="file" accept=".pfx,.p12" className="hidden" onChange={(e) => onCertFile(e.target.files?.[0])} />
            </label>
          </div>
          <div className="space-y-2 p-4 bg-stone-50/60 border border-stone-200/80 rounded-2xl">
            <div className="font-bold">CSC da NFC-e {config.hasCsc ? `✅ cadastrado (id ${config.cscId || '-'})` : '— não cadastrado'}</div>
            <label>idCSC<input value={cscId} onChange={(e) => setCscId(e.target.value)} className={inputCls} placeholder="Ex.: 000001" /></label>
            <label>CSC (código de segurança)<input type="password" value={csc} onChange={(e) => setCsc(e.target.value)} className={inputCls} autoComplete="off" /></label>
            <button type="button" disabled={busy || !csc} onClick={() => void saveSecrets({ csc, cscId }, 'CSC guardado cifrado no servidor.')}
              className="px-4 py-2 bg-stone-900 disabled:bg-stone-300 text-white font-bold rounded-xl">Salvar CSC</button>
          </div>
          <div className="space-y-2 p-4 bg-stone-50/60 border border-stone-200/80 rounded-2xl sm:col-span-2">
            <div className="font-bold">Token do provedor fiscal {config.hasProviderToken ? '✅ cadastrado' : '— não cadastrado'}</div>
            <label>Token/API key da empresa no provedor<input type="password" value={providerToken} onChange={(e) => setProviderToken(e.target.value)} className={inputCls} autoComplete="off" /></label>
            <button type="button" disabled={busy || !providerToken} onClick={() => void saveSecrets({ providerToken }, 'Token do provedor guardado cifrado no servidor.')}
              className="px-4 py-2 bg-stone-900 disabled:bg-stone-300 text-white font-bold rounded-xl">Salvar token</button>
          </div>
        </div>
        <p className="text-[11px] text-stone-400">
          Cada empresa tem sua configuração, certificado e token próprios — uma loja nunca acessa documentos ou segredos de outra.
          O cadastro tributário de cada produto (NCM, CFOP, CSOSN/CST...) fica em Produtos e deve ser validado pelo contador.
        </p>
      </div>
    </div>
  );
};
