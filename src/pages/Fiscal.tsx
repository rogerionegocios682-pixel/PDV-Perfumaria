import React, { useCallback, useEffect, useState } from 'react';
import {
  FileText, RefreshCw, Search, Printer, Download, Ban, RotateCcw, Eye, AlertTriangle, CheckCircle2, Send,
} from 'lucide-react';
import { db } from '../services/db';
import { fiscalApi, printDanfe, printDanfeA4, downloadXml, formatChave, whatsappDanfeLink } from '../services/fiscal';
import { FiscalConfig, FiscalDocument, FISCAL_STATUS_LABELS } from '../types';
import { useAuth } from '../context/AuthContext';

const STATUS_STYLE: Record<string, string> = {
  AUTORIZADA: 'bg-emerald-100 text-emerald-800', REJEITADA: 'bg-rose-100 text-rose-800',
  CANCELADA: 'bg-stone-200 text-stone-700', PENDENTE: 'bg-amber-100 text-amber-800',
  CONTINGENCIA: 'bg-orange-100 text-orange-800', DENEGADA: 'bg-rose-200 text-rose-900',
};

export const Fiscal: React.FC = () => {
  const { hasPermission } = useAuth();
  const [config, setConfig] = useState<FiscalConfig | null>(null);
  const [readiness, setReadiness] = useState<{ ready: boolean; missing: string[] } | null>(null);
  const [mock, setMock] = useState(false);
  const [documents, setDocuments] = useState<FiscalDocument[]>([]);
  const [logs, setLogs] = useState<{ id: string; at: string; actorName: string; action: string; details: string }[]>([]);
  const [filters, setFilters] = useState({ status: '', model: '', operator: '', from: '', to: '', search: '' });
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [manualSaleNumber, setManualSaleNumber] = useState('');
  const [manualModel, setManualModel] = useState<65 | 55>(65);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [status, docs] = await Promise.all([fiscalApi.status(), fiscalApi.documents(filters)]);
      setConfig(status.config); setReadiness(status.readiness); setMock(status.mockProvider);
      setLogs(status.logs); setDocuments(docs.documents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar documentos fiscais.');
    } finally { setLoading(false); }
  }, [filters]);

  useEffect(() => { void load(); }, [load]);

  const act = async (id: string, fn: () => Promise<string>) => {
    setBusyId(id); setError(''); setMessage('');
    try { setMessage(await fn()); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Erro na operação fiscal.'); }
    finally { setBusyId(''); }
  };

  const saleOf = (doc: FiscalDocument) => db.getSales().find((s) => s.id === doc.saleId);

  const emitManual = async () => {
    const sale = db.getSales().find((s) => s.saleNumber === Number(manualSaleNumber) && s.status === 'CONCLUIDA');
    if (!sale) { setError(`Venda nº ${manualSaleNumber} não encontrada (ou cancelada) neste aparelho.`); return; }
    await act('manual', async () => {
      const res = await fiscalApi.emit(sale.id, manualModel);
      return `${manualModel === 65 ? 'NFC-e' : 'NF-e'} nº ${res.document.number}: ${FISCAL_STATUS_LABELS[res.document.status]}${res.document.xMotivo ? ' — ' + res.document.xMotivo : ''}`;
    });
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="bg-white p-6 rounded-2xl border border-stone-200/80 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2 text-stone-500 text-xs font-semibold uppercase tracking-wider mb-1">
            <FileText className="w-3.5 h-3.5" /><span>Documentos Fiscais Eletrônicos</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-stone-900">Fiscal — NFC-e (65) / NF-e (55)</h1>
          <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
            Foco NFC-e para bares/restaurantes (SEFAZ-{config?.uf || 'PE'}); NF-e preparada como segunda etapa.
            {config && <> Ambiente: <strong>{config.ambiente === 'PRODUCAO' ? 'Produção' : 'Homologação'}</strong>.</>}
            {mock && <strong className="text-orange-700"> Provedor MOCK ativo — sem valor fiscal.</strong>}
          </p>
        </div>
        <button onClick={() => void load()} className="flex items-center gap-2 px-4 py-2 bg-stone-900 text-white text-xs font-bold rounded-xl">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Atualizar
        </button>
      </div>

      {readiness && !readiness.ready && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs space-y-1">
          <div className="flex items-center gap-2 font-bold"><AlertTriangle className="w-4 h-4" /> Para emitir de verdade ainda falta:</div>
          <ul className="list-disc ml-5">{readiness.missing.map((m) => <li key={m}>{m}</li>)}</ul>
          <p>Configure em Configurações → Fiscal/Tributário. Nenhuma nota é marcada como autorizada sem retorno oficial da SEFAZ via provedor.</p>
        </div>
      )}
      {readiness?.ready && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> Configuração fiscal completa para emissão.
        </div>
      )}
      {message && <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-medium">{message}</div>}
      {error && <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-medium whitespace-pre-line">{error}</div>}

      {hasPermission('fiscal.emit') && (
        <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-5 flex flex-wrap items-end gap-3 text-xs">
          <div>
            <label className="block font-medium text-stone-700 mb-1">Emitir para a venda nº</label>
            <input type="number" value={manualSaleNumber} onChange={(e) => setManualSaleNumber(e.target.value)}
              className="px-3 py-2 border border-stone-200 rounded-xl w-32" placeholder="Ex.: 123" />
          </div>
          <div>
            <label className="block font-medium text-stone-700 mb-1">Documento</label>
            <select value={manualModel} onChange={(e) => setManualModel(Number(e.target.value) as 65 | 55)}
              className="px-3 py-2 border border-stone-200 rounded-xl">
              <option value={65}>NFC-e (65) — consumidor</option>
              <option value={55}>NF-e (55) — segunda etapa, exige CPF/CNPJ</option>
            </select>
          </div>
          <button onClick={() => void emitManual()} disabled={busyId === 'manual' || !manualSaleNumber}
            className="flex items-center gap-2 px-4 py-2 bg-amber-600 disabled:bg-stone-300 text-white font-bold rounded-xl">
            <Send className="w-4 h-4" /> Emitir
          </button>
          <span className="text-stone-400">No PDV, a emissão pode ser automática ao fechar a venda (Configurações → Fiscal).</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-5 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <label className="col-span-2">Buscar (nº, chave, venda, cliente)
            <span className="flex items-center gap-1 mt-1 px-2 border border-stone-200 rounded-xl">
              <Search className="w-3.5 h-3.5 text-stone-400" />
              <input value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} className="py-2 w-full outline-none" />
            </span>
          </label>
          <label>Status
            <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className="w-full mt-1 px-2 py-2 border border-stone-200 rounded-xl">
              <option value="">Todos</option>
              {Object.entries(FISCAL_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Modelo
            <select value={filters.model} onChange={(e) => setFilters({ ...filters, model: e.target.value })} className="w-full mt-1 px-2 py-2 border border-stone-200 rounded-xl">
              <option value="">Todos</option><option value="65">NFC-e 65</option><option value="55">NF-e 55</option>
            </select>
          </label>
          <label>De<input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} className="w-full mt-1 px-2 py-2 border border-stone-200 rounded-xl" /></label>
          <label>Até<input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} className="w-full mt-1 px-2 py-2 border border-stone-200 rounded-xl" /></label>
          <label>Operador<input value={filters.operator} onChange={(e) => setFilters({ ...filters, operator: e.target.value })} className="w-full mt-1 px-2 py-2 border border-stone-200 rounded-xl" /></label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[820px]">
            <thead><tr className="text-left text-stone-500 border-b">
              <th className="py-2">Documento</th><th>Venda</th><th>Data</th><th>Valor</th><th>Status</th><th>Chave / Protocolo</th><th>Operador</th><th className="text-right">Ações</th>
            </tr></thead>
            <tbody>
              {documents.map((doc) => (
                <tr key={doc.id} className="border-b border-stone-100 align-top">
                  <td className="py-2 font-semibold">{doc.model === 65 ? 'NFC-e' : 'NF-e'} {doc.series}/{doc.number}
                    {doc.mock && <span className="block text-orange-700 font-normal">MOCK homologação</span>}
                    {doc.contingency && <span className="block text-orange-700 font-normal">contingência</span>}
                  </td>
                  <td>#{doc.saleNumber}</td>
                  <td>{new Date(doc.createdAt).toLocaleString('pt-BR')}</td>
                  <td>R$ {Number(doc.total).toFixed(2).replace('.', ',')}</td>
                  <td>
                    <span className={`px-2 py-0.5 rounded-full font-bold ${STATUS_STYLE[doc.status]}`}>{FISCAL_STATUS_LABELS[doc.status]}</span>
                    {doc.xMotivo && <span className="block text-stone-500 mt-1 max-w-[220px]">{doc.cStat ? `cStat ${doc.cStat} — ` : ''}{doc.xMotivo}</span>}
                    {doc.cancelReason && <span className="block text-stone-500 mt-1">Motivo: {doc.cancelReason}</span>}
                  </td>
                  <td className="font-mono text-[10px] break-all max-w-[200px]">
                    {formatChave(doc.accessKey) || '—'}
                    {doc.protocol && <span className="block">Prot. {doc.protocol}</span>}
                  </td>
                  <td>{doc.operatorName}</td>
                  <td className="text-right whitespace-nowrap">
                    {hasPermission('fiscal.reprint') && (
                      <button title="Reimprimir DANFE (térmica configurada)" disabled={busyId === doc.id}
                        onClick={() => void act(doc.id, () => printDanfe(doc, saleOf(doc), config))}
                        className="p-1.5 hover:bg-stone-100 rounded-lg"><Printer className="w-4 h-4" /></button>
                    )}
                    <button title="DANFE A4 / AirPrint" onClick={() => void printDanfeA4(doc, saleOf(doc), config)}
                      className="p-1.5 hover:bg-stone-100 rounded-lg"><Eye className="w-4 h-4" /></button>
                    {doc.hasXml && (
                      <button title="Baixar XML" disabled={busyId === doc.id}
                        onClick={() => void act(doc.id, async () => {
                          const res = await fiscalApi.xml(doc.id);
                          if (res.document.xml) downloadXml(doc, res.document.xml);
                          return 'XML baixado.';
                        })} className="p-1.5 hover:bg-stone-100 rounded-lg"><Download className="w-4 h-4" /></button>
                    )}
                    {['PENDENTE', 'CONTINGENCIA', 'REJEITADA'].includes(doc.status) && hasPermission('fiscal.emit') && (
                      <button title="Reprocessar / transmitir" disabled={busyId === doc.id}
                        onClick={() => void act(doc.id, async () => {
                          const res = await fiscalApi.reprocess(doc.id);
                          return `Documento ${res.document.number}: ${FISCAL_STATUS_LABELS[res.document.status]} — ${res.document.xMotivo || ''}`;
                        })} className="p-1.5 hover:bg-stone-100 rounded-lg"><RotateCcw className="w-4 h-4" /></button>
                    )}
                    {doc.accessKey && (
                      <button title="Consultar situação na SEFAZ (via provedor)" disabled={busyId === doc.id}
                        onClick={() => void act(doc.id, async () => {
                          const res = await fiscalApi.consult(doc.id);
                          return `Consulta: cStat ${res.result.cStat ?? '-'} — ${res.result.xMotivo}`;
                        })} className="p-1.5 hover:bg-stone-100 rounded-lg"><Search className="w-4 h-4" /></button>
                    )}
                    {doc.status === 'AUTORIZADA' && hasPermission('fiscal.cancel') && (
                      <button title="Cancelar documento" disabled={busyId === doc.id}
                        onClick={() => {
                          const reason = window.prompt('Motivo do cancelamento (mínimo 15 caracteres, regra SEFAZ):') || '';
                          if (reason.trim().length < 15) { setError('Motivo do cancelamento deve ter no mínimo 15 caracteres.'); return; }
                          void act(doc.id, async () => {
                            const res = await fiscalApi.cancel(doc.id, reason.trim());
                            return `Documento ${res.document.number} cancelado.`;
                          });
                        }} className="p-1.5 hover:bg-rose-50 text-rose-700 rounded-lg"><Ban className="w-4 h-4" /></button>
                    )}
                    {doc.status === 'AUTORIZADA' && (
                      <a title="Enviar chave/consulta ao cliente no WhatsApp" target="_blank" rel="noreferrer"
                        href={whatsappDanfeLink(doc)} className="inline-block p-1.5 hover:bg-emerald-50 text-emerald-700 rounded-lg">
                        <Send className="w-4 h-4" />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
              {!documents.length && (
                <tr><td colSpan={8} className="py-8 text-center text-stone-400">
                  {loading ? 'Carregando...' : 'Nenhum documento fiscal neste filtro. Emita pelo PDV ou pelo campo acima.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {!!logs.length && (
        <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs p-5">
          <div className="font-serif font-bold mb-3">Registro de operações fiscais</div>
          <ul className="text-xs space-y-1.5 text-stone-600">
            {logs.slice(0, 20).map((log) => (
              <li key={log.id}><span className="text-stone-400">{new Date(log.at).toLocaleString('pt-BR')}</span>{' '}
                <strong>{log.action}</strong> — {log.details} <span className="text-stone-400">({log.actorName})</span></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
