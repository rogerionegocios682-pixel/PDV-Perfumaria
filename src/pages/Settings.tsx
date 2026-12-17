import React, { useState } from 'react';
import {
  Settings as SettingsIcon,
  Store,
  Sliders,
  Database,
  Download,
  Upload,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Receipt,
  Save,
  ImagePlus,
  Trash2,
} from 'lucide-react';
import { db } from '../services/db';
import { StoreSettings } from '../types';
import { StoreLogo } from '../components/common/BrandLogo';
import { LOGO_ACCEPT, processStoreLogoFile } from '../services/storeLogo';
import { useAuth } from '../context/AuthContext';
import { FiscalSettings } from '../components/fiscal/FiscalSettings';
import { clearPrintQueue, enqueuePrint, escposText, printAirPrint, printBluetooth, printQueue, printUsb, printerSupport, removePrintJob, shareReceipt, testLines } from '../services/printer';

export const Settings: React.FC = () => {
  const { hasPermission } = useAuth();
  const canConfigure = hasPermission('admin.companySettings');
  const [settings, setSettings] = useState<StoreSettings>(() => db.getSettings());
  const [logoBusy, setLogoBusy] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    db.saveSettings(settings);
    setSuccessMsg('Configurações salvas com sucesso!');
    setTimeout(() => setSuccessMsg(''), 3500);
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    setLogoBusy(true);
    try {
      const logoDataUrl = await processStoreLogoFile(file);
      const updated = { ...settings, logoDataUrl };
      setSettings(updated);
      db.saveSettings(updated);
      setSuccessMsg('Logomarca da loja atualizada! Ela já aparece no cabeçalho, relatórios, fechamentos e cupons.');
      setTimeout(() => setSuccessMsg(''), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível enviar a logomarca.');
    } finally {
      setLogoBusy(false);
    }
  };

  const handleLogoRemove = () => {
    const updated = { ...settings, logoDataUrl: undefined };
    setSettings(updated);
    db.saveSettings(updated);
    setSuccessMsg('Logomarca removida. Voltou a marca padrão PDV Gestão · Herculano Gestor.');
    setTimeout(() => setSuccessMsg(''), 4500);
  };

  // Export JSON Backup
  const handleExportBackup = () => {
    const jsonString = `data:text/json;charset=utf-8,${encodeURIComponent(db.exportBackup())}`;
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', jsonString);
    downloadAnchor.setAttribute(
      'download',
      `backup_perfumaria_elegance_${new Date().toISOString().slice(0, 10)}.json`
    );
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();

    setSuccessMsg('Backup exportado com sucesso no formato JSON!');
    setTimeout(() => setSuccessMsg(''), 3500);
  };

  // Import JSON Backup
  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const res = db.importBackup(text);
        if (res.success) {
          setSuccessMsg('Dados restaurados com sucesso! Recarregando sistema...');
          setTimeout(() => {
            window.location.reload();
          }, 1500);
        } else {
          setErrorMsg(res.error || 'Erro ao processar arquivo de backup.');
        }
      } catch (err) {
        setErrorMsg('Arquivo JSON inválido ou corrompido.');
      }
    };
    reader.readAsText(file);
  };

  // Reset to initial demo database
  const handleResetDemo = () => {
    if (
      confirm(
        'ATENÇÃO: Deseja redefinir todo o sistema para os dados de demonstração iniciais da Perfumaria Elegance? Todas as alterações manuais serão resetadas.'
      )
    ) {
      db.resetToFactory();
      setSuccessMsg('Banco de dados redefinido para padrão de demonstração. Recarregando...');
      setTimeout(() => {
        window.location.reload();
      }, 1200);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-stone-200/80 shadow-xs">
        <div>
          <div className="flex items-center space-x-2 text-stone-500 text-xs font-semibold uppercase tracking-wider mb-1">
            <SettingsIcon className="w-3.5 h-3.5 text-stone-700" />
            <span>Painel de Controle do Sistema</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-stone-900">
            Configurações Gerais
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
            Personalize dados cadastrais da loja, regras fiscais do cupom de venda, travas de estoque e backup.
          </p>
        </div>
      </div>

      {/* Notifications */}
      {successMsg && (
        <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-xl text-emerald-800 text-xs sm:text-sm font-medium flex items-center space-x-2.5 shadow-2xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 bg-rose-50/80 border border-rose-200 rounded-xl text-rose-800 text-xs sm:text-sm font-medium flex items-center space-x-2.5 shadow-2xs">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Settings Form */}
      <form onSubmit={handleSave} className="space-y-6">
        {/* Store Profile Card */}
        <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-6 space-y-5">
          <div className="flex items-center space-x-2 pb-3 border-b border-stone-100 text-stone-900 font-serif font-bold text-base">
            <Store className="w-4 h-4 text-amber-700" />
            <span>Dados da Loja de Perfumaria</span>
          </div>

          {/* Logomarca da loja */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 bg-stone-50/60 border border-stone-200/80 rounded-2xl">
            <div className="flex items-center justify-center w-28 h-20 shrink-0 bg-white border border-stone-200 rounded-xl overflow-hidden">
              <StoreLogo
                logoDataUrl={settings.logoDataUrl}
                storeName={settings.storeName}
                className={settings.logoDataUrl ? 'max-h-20 w-auto max-w-[112px]' : 'w-12 h-12'}
              />
            </div>
            <div className="space-y-2">
              <div>
                <span className="font-medium text-stone-900 text-xs sm:text-sm block">Logomarca da loja</span>
                <span className="text-[11px] text-stone-500">
                  Aparece no cabeçalho, relatórios, fechamento de caixa e cupom de venda.
                  PNG, JPG ou WebP até 8 MB — a imagem é otimizada automaticamente.
                  {!settings.logoDataUrl && ' Sem envio, fica a marca PDV Gestão · Herculano Gestor.'}
                </span>
              </div>
              {canConfigure ? (
                <div className="flex flex-wrap items-center gap-2">
                  <label className={`flex items-center space-x-2 px-4 py-2 bg-stone-900 hover:bg-stone-800 text-white font-semibold text-xs rounded-xl shadow-xs transition-colors cursor-pointer ${logoBusy ? 'opacity-60 pointer-events-none' : ''}`}>
                    <ImagePlus className="w-4 h-4" />
                    <span>{logoBusy ? 'Enviando...' : settings.logoDataUrl ? 'Trocar logomarca' : 'Enviar logomarca'}</span>
                    <input type="file" accept={LOGO_ACCEPT} onChange={handleLogoUpload} className="hidden" />
                  </label>
                  {settings.logoDataUrl && (
                    <button
                      type="button"
                      onClick={handleLogoRemove}
                      className="flex items-center space-x-2 px-4 py-2 bg-white hover:bg-rose-50 border border-stone-200 hover:border-rose-200 text-stone-700 hover:text-rose-700 font-semibold text-xs rounded-xl transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Remover</span>
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-[11px] text-stone-400">Somente quem tem permissão de configurações da empresa pode alterar a logomarca.</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-stone-700 mb-1">Nome Fantasia da Loja *</label>
              <input
                type="text"
                required
                value={settings.storeName}
                onChange={(e) => setSettings({ ...settings, storeName: e.target.value })}
                className="w-full px-3 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
              />
            </div>

            <div>
              <label className="block font-medium text-stone-700 mb-1">CNPJ da Empresa *</label>
              <input
                type="text"
                required
                value={settings.cnpj}
                onChange={(e) => setSettings({ ...settings, cnpj: e.target.value })}
                className="w-full px-3 py-2 font-mono bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
              />
            </div>

            <div>
              <label className="block font-medium text-stone-700 mb-1">Telefone de Contato</label>
              <input
                type="text"
                value={settings.phone}
                onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
                className="w-full px-3 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
              />
            </div>

            <div>
              <label className="block font-medium text-stone-700 mb-1">WhatsApp Comercial</label>
              <input
                type="text"
                value={settings.whatsapp}
                onChange={(e) => setSettings({ ...settings, whatsapp: e.target.value })}
                className="w-full px-3 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
              />
            </div>

            <div>
              <label className="block font-medium text-stone-700 mb-1">Endereço Completo</label>
              <input
                type="text"
                value={settings.address}
                onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                className="w-full px-3 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium text-stone-700 mb-1">Cidade</label>
                <input
                  type="text"
                  value={settings.city}
                  onChange={(e) => setSettings({ ...settings, city: e.target.value })}
                  className="w-full px-3 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
                />
              </div>
              <div>
                <label className="block font-medium text-stone-700 mb-1">Estado</label>
                <input
                  type="text"
                  maxLength={2}
                  value={settings.state}
                  onChange={(e) => setSettings({ ...settings, state: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 uppercase font-mono text-center bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Operational & POS Rules */}
        <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-6 space-y-5">
          <div className="flex items-center space-x-2 pb-3 border-b border-stone-100 text-stone-900 font-serif font-bold text-base">
            <Sliders className="w-4 h-4 text-amber-700" />
            <span>Regras Operacionais &amp; Parâmetros de Venda</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-stone-700 mb-1">
                Estoque Mínimo Padrão para Novos Produtos
              </label>
              <input
                type="number"
                min="1"
                value={settings.defaultMinStock}
                onChange={(e) => setSettings({ ...settings, defaultMinStock: Number(e.target.value) })}
                className="w-full px-3 py-2 font-mono bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
              />
              <span className="text-[11px] text-stone-400 mt-1 block">
                Gera alerta amarelo quando o perfume atingir este saldo
              </span>
            </div>

            <div>
              <label className="block font-medium text-stone-700 mb-1">
                Desconto Máximo Permitido no PDV (%)
              </label>
              <input
                type="number"
                min="0"
                max="100"
                value={settings.maxDiscountPercent}
                onChange={(e) => setSettings({ ...settings, maxDiscountPercent: Number(e.target.value) })}
                className="w-full px-3 py-2 font-mono bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
              />
              <span className="text-[11px] text-stone-400 mt-1 block">
                Limite de segurança para operadores de caixa
              </span>
            </div>

            <div>
              <label className="block font-medium text-stone-700 mb-1">Segmento da loja</label>
              <select value={settings.segment || 'GERAL'} onChange={(e)=>setSettings({...settings, segment: e.target.value as any})} className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl">
                <option value="GERAL">Loja geral</option><option value="DEPOSITO_BEBIDAS">Depósito de Bebidas</option>
              </select>
              <span className="text-[11px] text-stone-400">Ativa caixa/engradado, gelada, vasilhame, entrega e fiado.</span>
            </div>
            <div>
              <label className="block font-medium text-stone-700 mb-1">Taxa de entrega padrão (R$)</label>
              <input type="number" min="0" step="0.01" value={settings.defaultDeliveryFee || 0} onChange={(e)=>setSettings({...settings, defaultDeliveryFee: Number(e.target.value)})} className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl"/>
            </div>
            <div className="sm:col-span-2 pt-1 space-y-3">
              <label className="flex items-start space-x-3 cursor-pointer p-3.5 bg-stone-50/60 rounded-xl border border-stone-200/80 hover:bg-stone-50 transition-colors">
                <input
                  type="checkbox"
                  checked={settings.allowNegativeStock}
                  onChange={(e) => setSettings({ ...settings, allowNegativeStock: e.target.checked })}
                  className="rounded text-stone-900 focus:ring-stone-500 mt-0.5"
                />
                <div>
                  <span className="font-medium text-stone-900 block text-xs sm:text-sm">
                    Permitir Venda Sem Estoque (Estoque Negativo)
                  </span>
                  <span className="text-[11px] text-stone-500">
                    Se desmarcado, o sistema trava vendas de perfumes com saldo zero no PDV.
                  </span>
                </div>
              </label>

              <div>
                <label className="block font-medium text-stone-700 mb-1">
                  Mensagem no Rodapé do Comprovante / Cupom Não Fiscal
                </label>
                <textarea
                  rows={2}
                  value={settings.receiptFooterMessage}
                  onChange={(e) => setSettings({ ...settings, receiptFooterMessage: e.target.value })}
                  className="w-full px-3 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              className="flex items-center space-x-2 px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white font-semibold text-xs sm:text-sm rounded-xl shadow-xs transition-colors"
            >
              <Save className="w-4 h-4" />
              <span>Salvar Alterações</span>
            </button>
          </div>
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-6 space-y-4">
        <div className="font-serif font-bold">Impressoras térmicas</div>
        <p className="text-xs text-stone-500">58mm ESC/POS, largura útil 48mm, 203dpi, 90mm/s. iPhone/iOS: use AirPrint (impressora compatível na mesma rede) ou Compartilhar PDF/texto/ESC-POS para app ponte — Safari não permite Web Bluetooth/WebUSB. Android/computador: Bluetooth/USB no Chrome/Edge com HTTPS. Bluetooth clássico SPP pode exigir app ponte.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <label>Conexão padrão<select value={settings.printerConnection||'NAVEGADOR'} onChange={e=>setSettings({...settings,printerConnection:e.target.value as any})} className="w-full mt-1 px-3 py-2 border rounded-xl"><option value="BLUETOOTH">Bluetooth ESC/POS</option><option value="USB">USB</option><option value="AIRPRINT">AirPrint / navegador (iPhone)</option><option value="COMPARTILHAR">Compartilhar para app ponte (iPhone)</option><option value="NAVEGADOR">Navegador / impressora do sistema</option><option value="REDE">Rede (IP)</option></select></label>
          <label>Papel<select value={settings.printerPaperMm||58} onChange={e=>setSettings({...settings,printerPaperMm:Number(e.target.value) as any})} className="w-full mt-1 px-3 py-2 border rounded-xl"><option value={58}>58mm (48mm útil)</option><option value={80}>80mm</option></select></label>
          <label>IP da impressora de rede<input value={settings.printerNetworkHost||''} onChange={e=>setSettings({...settings,printerNetworkHost:e.target.value})} placeholder="192.168.1.50" className="w-full mt-1 px-3 py-2 border rounded-xl"/></label>
          <label>Porta<input type="number" value={settings.printerNetworkPort||9100} onChange={e=>setSettings({...settings,printerNetworkPort:Number(e.target.value)})} className="w-full mt-1 px-3 py-2 border rounded-xl"/></label>
          <label className="flex gap-2 items-center"><input type="checkbox" checked={!!settings.printerAutoPrint} onChange={e=>setSettings({...settings,printerAutoPrint:e.target.checked})}/> Imprimir cupom automaticamente</label>
          <div className="text-stone-500">Aparelho: {printerSupport().ios?'iPhone/iOS':'outro'} · AirPrint sim · Compartilhar {printerSupport().share?'sim':'não'} · Bluetooth {printerSupport().bluetooth?'sim':'não'} · USB {printerSupport().usb?'sim':'não'} · HTTPS {printerSupport().secure?'sim':'não'} · Fila: {printQueue().length} cupom(ns)</div>
        </div>
        <p className="text-xs text-stone-500">Instalar no iPhone: Safari → Compartilhar → Adicionar à Tela de Início. No Android/Chrome: menu → Instalar app.</p><div className="flex flex-wrap gap-2">
          <button type="button" onClick={async()=>{try{await printBluetooth(escposText(testLines(settings.storeName),settings.printerPaperMm||58));setSuccessMsg('Teste Bluetooth enviado!');}catch(e:any){setErrorMsg(e.message)}}} className="px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-bold">Conectar Bluetooth e testar</button>
          <button type="button" onClick={async()=>{try{await printUsb(escposText(testLines(settings.storeName),settings.printerPaperMm||58));setSuccessMsg('Teste USB enviado!');}catch(e:any){setErrorMsg(e.message)}}} className="px-4 py-2 bg-stone-900 text-white rounded-xl text-xs font-bold">Conectar USB e testar</button>
          <button type="button" onClick={()=>printAirPrint()} className="px-4 py-2 bg-white border rounded-xl text-xs font-bold">Testar AirPrint</button>
          <button type="button" onClick={async()=>{try{await shareReceipt('teste-impressao',testLines(settings.storeName),settings.printerPaperMm||58);setSuccessMsg('Teste compartilhado!')}catch(e:any){if(e?.name!=='AbortError')setErrorMsg(e.message)}}} className="px-4 py-2 bg-sky-700 text-white rounded-xl text-xs font-bold">Compartilhar teste</button>
          <button type="button" onClick={()=>{enqueuePrint('Teste de impressão',testLines(settings.storeName),settings.printerPaperMm||58);setSuccessMsg('Teste guardado na fila.')}} className="px-4 py-2 bg-white border rounded-xl text-xs font-bold">Guardar teste na fila</button>
          <button type="button" onClick={async()=>{const q=printQueue();if(!q.length){setErrorMsg('Fila vazia.');return}try{for(const j of q){await shareReceipt(j.title.replace(/[^\w-]+/g,'-'),j.lines,j.paperMm);removePrintJob(j.id)}setSuccessMsg('Fila compartilhada!')}catch(e:any){if(e?.name!=='AbortError')setErrorMsg(e.message)}}} className="px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-bold">Enviar fila ({printQueue().length})</button>
          <button type="button" onClick={()=>{clearPrintQueue();setSuccessMsg('Fila limpa.')}} className="px-4 py-2 bg-white border rounded-xl text-xs font-bold">Limpar fila</button>
          <button type="button" onClick={()=>{db.saveSettings(settings);setSuccessMsg('Impressora salva!');}} className="px-4 py-2 bg-amber-600 text-white rounded-xl text-xs font-bold">Salvar impressora</button>
        </div>
      </div>
      <FiscalSettings />

      {/* Backup & Factory Reset */}
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-6 space-y-4">
        <div className="flex items-center space-x-2 pb-3 border-b border-stone-100 text-stone-900 font-serif font-bold text-base">
          <Database className="w-4 h-4 text-stone-700" />
          <span>Manutenção de Dados, Backup &amp; Restauração</span>
        </div>

        <p className="text-xs text-stone-500 leading-relaxed">
          Gere cópias de segurança de todo o banco de dados da loja (produtos, estoque, vendas, caixas e auditoria) em
          formato JSON para preservação ou migração para outro computador.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          {/* Export */}
          <button
            onClick={handleExportBackup}
            className="flex items-center justify-center space-x-2 p-3 bg-stone-50/80 hover:bg-stone-100/80 border border-stone-200/80 rounded-xl text-xs font-medium text-stone-800 transition-colors"
          >
            <Download className="w-4 h-4 text-emerald-600" />
            <span>Exportar Backup (JSON)</span>
          </button>

          {/* Import */}
          <label className="flex items-center justify-center space-x-2 p-3 bg-stone-50/80 hover:bg-stone-100/80 border border-stone-200/80 rounded-xl text-xs font-medium text-stone-800 transition-colors cursor-pointer">
            <Upload className="w-4 h-4 text-stone-700" />
            <span>Restaurar Backup</span>
            <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
          </label>

          {/* Reset Demo */}
          <button
            onClick={handleResetDemo}
            className="flex items-center justify-center space-x-2 p-3 bg-stone-50/80 hover:bg-rose-50/80 border border-stone-200/80 hover:border-rose-200 rounded-xl text-xs font-medium text-stone-700 hover:text-rose-700 transition-colors"
          >
            <RotateCcw className="w-4 h-4 text-rose-500" />
            <span>Restaurar Padrão de Loja</span>
          </button>
        </div>
      </div>
    </div>
  );
};
