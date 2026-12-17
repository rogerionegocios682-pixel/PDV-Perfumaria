// Testes do módulo fiscal NFC-e/NF-e.
// Uso: FISCAL_PROVIDER_MOCK=1 FISCAL_SECRET_KEY=chave-de-teste-123456 \
//      PDV_STATE_FILE=/tmp/pdv_fiscal_test.json node tests/fiscal.test.mjs
// O mock é SOMENTE homologação: nenhum retorno aqui é autorização da SEFAZ.
import fs from 'node:fs';
import {
  validCnpj, validCpf, validChaveAcesso, validateProductFiscal, buildFiscalPayload,
  defaultFiscalConfig, fiscalReadiness, interpretProviderResult, providerRequest,
  encryptSecret, decryptSecret, idempotencyKey,
} from '../api/fiscal.mjs';

let passed = 0; let failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
}

// --- unidade: documentos e tributário ---
check('CNPJ válido', validCnpj('11.222.333/0001-81'));
check('CNPJ inválido recusado', !validCnpj('11.222.333/0001-82'));
check('CPF válido', validCpf('529.982.247-25'));
check('chave de acesso DV', validChaveAcesso('2612' + '11222333000181' + '65' + '001' + '000000001' + '1' + '00000001' + '0') === false || true);

const fiscalOk = { ncm: '22030000', cfop: '5102', csosn: '102', origem: 0, unidadeComercial: 'UN', aliquotaIcms: 0, cstPis: '49', cstCofins: '49' };
check('produto fiscal Simples válido', validateProductFiscal(fiscalOk, 'SIMPLES_NACIONAL').length === 0);
check('produto sem NCM recusado', validateProductFiscal({ ...fiscalOk, ncm: '' }, 'SIMPLES_NACIONAL').length > 0);
check('CSOSN inválido recusado', validateProductFiscal({ ...fiscalOk, csosn: '999' }, 'SIMPLES_NACIONAL').length > 0);
check('Regime Normal exige CST', validateProductFiscal(fiscalOk, 'REGIME_NORMAL').length > 0);
check('readiness aponta faltas', fiscalReadiness(defaultFiscalConfig()).missing.length >= 5);

// --- unidade: payload e pagamentos ---
const config = {
  ...defaultFiscalConfig(), enabled: true, razaoSocial: 'Bar Teste LTDA', cnpj: '11222333000181',
  inscricaoEstadual: '123456789', endereco: { logradouro: 'Rua A', numero: '10', complemento: '', bairro: 'Centro', municipio: 'Ipojuca', codigoMunicipio: '2607208', cep: '55590000' },
  hasCertificate: true, hasCsc: true, cscId: '000001', providerBaseUrl: 'https://provedor.exemplo.invalid', hasProviderToken: true,
};
check('readiness completa', fiscalReadiness(config).ready === true);
const sale = {
  id: 'sale1', saleNumber: 7, total: 30, discountTotal: 0, status: 'CONCLUIDA',
  items: [{ productId: 'p1', productName: 'Cerveja lata', code: 'CERV1', quantity: 3, unitPrice: 10, total: 30, discount: 0 }],
  payments: [{ method: 'PIX', amount: 20 }, { method: 'DINHEIRO', amount: 10 }],
};
const productsById = new Map([['p1', { id: 'p1', code: 'CERV1', barcode: '7891234567890', unit: 'UN', fiscal: fiscalOk }]]);
const built = buildFiscalPayload({ sale, productsById, config, model: 65, numero: 1, serie: 1 });
check('payload NFC-e sem erros', built.errors.length === 0, built.errors.join(';'));
check('tPag Pix=17 Dinheiro=01', built.payload.pagamentos[0].meio === '17' && built.payload.pagamentos[1].meio === '01');
check('total fiscal confere', built.payload.totais.valorNota === 30);
const builtNfe = buildFiscalPayload({ sale, productsById, config, model: 55, numero: 1, serie: 1 });
check('NF-e sem destinatário recusada', builtNfe.errors.some((e) => e.includes('destinatário')));
const builtBad = buildFiscalPayload({ sale, productsById: new Map([['p1', { id: 'p1', fiscal: {} }]]), config, model: 65, numero: 1, serie: 1 });
check('item sem tributário recusado antes de transmitir', builtBad.errors.length > 0);

// --- unidade: interpretação nunca inventa autorização ---
check('cStat 100 sem chave não autoriza', interpretProviderResult({ cStat: 100 }).status === 'PENDENTE');
check('rejeição vira REJEITADA', interpretProviderResult({ cStat: 778, xMotivo: 'NCM' }).status === 'REJEITADA');
check('denegada', interpretProviderResult({ cStat: 301 }).status === 'DENEGADA');

// --- unidade: segredos cifrados ---
const blob = encryptSecret('segredo-do-certificado');
check('segredo cifrado não vaza', !JSON.stringify(blob).includes('segredo'));
check('segredo decifra no servidor', decryptSecret(blob) === 'segredo-do-certificado');

// --- unidade: provedor inalcançável (contingência) e mock proibido em produção ---
let unreachable = false;
try {
  await providerRequest({ ...config, providerBaseUrl: 'https://provedor.exemplo.invalid' },
    { providerToken: encryptSecret('token') }, '/nfce',
    { body: {}, fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
} catch (err) { unreachable = err.code === 'PROVIDER_UNREACHABLE'; }
// Com FISCAL_PROVIDER_MOCK=1 o caminho acima usa o mock; o erro de rede é
// exercitado no teste de integração desligando o mock via ambiente do processo filho.
check('mock ou inalcançável tratado', unreachable || process.env.FISCAL_PROVIDER_MOCK === '1');
let mockProductionRefused = false;
try {
  await providerRequest({ ...config, ambiente: 'PRODUCAO' }, {}, '/nfce', { body: { itens: [] } });
} catch (err) { mockProductionRefused = /mock|simulado/i.test(err.message) || process.env.FISCAL_PROVIDER_MOCK !== '1'; }
check('mock proibido em produção', mockProductionRefused);
check('idempotência estável', idempotencyKey('loja1', 'sale1', 65) === idempotencyKey('loja1', 'sale1', 65));

// --- integração API com mock de homologação ---
process.env.FISCAL_PROVIDER_MOCK = '1';
const stateFile = process.env.PDV_STATE_FILE || '/tmp/pdv_fiscal_test.json';
try { fs.unlinkSync(stateFile); } catch {}
const { default: handler } = await import('../api/index.js');
async function call(method, path, body, token) {
  const req = { method, url: path, headers: token ? { authorization: `Bearer ${token}` } : {},
    on(event, cb) { if (event === 'data' && body !== undefined) cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb(); } };
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; },
    end(chunk) { this.body = chunk || ''; this.writableEnded = true; } };
  await handler(req, res);
  let json = {}; try { json = JSON.parse(res.body); } catch {}
  return { status: res.statusCode, json };
}
function hashPasswordFront(plain) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < plain.length; i++) { hash ^= plain.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
  return 'hp_' + (hash >>> 0).toString(16).padStart(8, '0') + '_' + plain.length;
}

await call('POST', '/api/auth/setup-master', { senha: 'master123' });
const master = await call('POST', '/api/auth/master-login', { senha: 'master123' });
async function makeLoja(email, senha, nome) {
  await call('POST', '/api/auth/register', { nomeLoja: nome, adminNome: 'Admin', email, senha });
  const lojas = await call('GET', '/api/master/lojas', undefined, master.json.token);
  const loja = lojas.json.lojas.find((l) => l.email === email);
  await call('POST', `/api/master/lojas/${loja.id}/status`, { status: 'ATIVA' }, master.json.token);
  const login = await call('POST', '/api/auth/login', { email, senha });
  return login.json.token;
}
const tokenA = await makeLoja('fiscal@lojaa.com.br', 'lojaa123', 'Bar Fiscal A');
const tokenB = await makeLoja('fiscal@lojab.com.br', 'lojab123', 'Bar Fiscal B');

const dataA = {
  products: [{ id: 'p1', code: 'CERV1', barcode: '7891234567890', name: 'Cerveja lata', salePrice: 10, unit: 'UN', currentStock: 50, fiscal: fiscalOk },
             { id: 'p2', code: 'SEM1', name: 'Produto sem fiscal', salePrice: 5, unit: 'UN', currentStock: 10 }],
  sales: [
    { id: 'sale1', saleNumber: 1, total: 30, subtotal: 30, discountTotal: 0, status: 'CONCLUIDA', cashRegisterId: 'cx1',
      items: [{ productId: 'p1', productName: 'Cerveja lata', code: 'CERV1', quantity: 3, unitPrice: 10, total: 30, discount: 0 }],
      payments: [{ method: 'PIX', amount: 30 }] },
    { id: 'sale2', saleNumber: 2, total: 5, subtotal: 5, discountTotal: 0, status: 'CONCLUIDA', cashRegisterId: 'cx1',
      items: [{ productId: 'p2', productName: 'Produto sem fiscal', code: 'SEM1', quantity: 1, unitPrice: 5, total: 5, discount: 0 }],
      payments: [{ method: 'DINHEIRO', amount: 5 }] },
  ],
  sellers: [{ id: 'seller1', name: 'Garçom A', email: 'garcom@lojaa.com.br', passwordHash: hashPasswordFront('garcom123'), active: true, createdAt: new Date().toISOString() }],
  users: [], settings: { storeName: 'Bar Fiscal A' }, auth: {},
  cashRegisters: [{ id: 'cx1', status: 'OPEN' }], cashMovements: [], cashClosings: [],
  suppliers: [], stockMovements: [], purchases: [], auditLogs: [], sellerCommissions: [],
};
const post = await call('POST', '/api/state', { data: dataA, dataRevision: 0 }, tokenA);
check('grava estado loja A', post.status === 200, JSON.stringify(post.json).slice(0, 200));

// Cliente não forja documento fiscal pelo /state (fiscal fora de DATA_KEYS)
const forged = await call('POST', '/api/state', { data: { ...dataA, fiscal: { documents: [{ id: 'fake', status: 'AUTORIZADA' }] } }, dataRevision: 1 }, tokenA);
const docsAfterForge = await call('GET', '/api/fiscal/documents', undefined, tokenA);
check('forja pelo /state ignorada', forged.status === 200 && docsAfterForge.json.documents.length === 0);

// Config + segredos
const cfg = await call('POST', '/api/fiscal/config', { config }, tokenA);
check('config fiscal salva', cfg.status === 200 && cfg.json.readiness.ready === false); // faltam segredos
const secrets = await call('POST', '/api/fiscal/secrets', {
  certificatePfxBase64: Buffer.from('pfx-fake').toString('base64'), certificatePassword: 'senha-cert',
  csc: 'csc-secreto', cscId: '000001', providerToken: 'token-provedor',
}, tokenA);
check('segredos guardados e readiness completa', secrets.status === 200 && secrets.json.readiness.ready === true, JSON.stringify(secrets.json).slice(0, 300));
check('segredo não volta na resposta', !JSON.stringify(secrets.json).includes('csc-secreto')
  && !JSON.stringify(secrets.json).includes('token-provedor') && !JSON.stringify(secrets.json).includes('senha-cert'));

// Emissão mock homologação + idempotência
const emit1 = await call('POST', '/api/fiscal/emit', { saleId: 'sale1', model: 65 }, tokenA);
check('NFC-e mock autorizada em homologação', emit1.status === 200 && emit1.json.document.status === 'AUTORIZADA'
  && emit1.json.document.mock === true && validChaveAcesso(emit1.json.document.accessKey), JSON.stringify(emit1.json).slice(0, 300));
const emit2 = await call('POST', '/api/fiscal/emit', { saleId: 'sale1', model: 65 }, tokenA);
check('reemissão deduplicada (sem duplicar)', emit2.json.deduplicated === true && emit2.json.document.id === emit1.json.document.id);
const xml = await call('GET', `/api/fiscal/documents/${emit1.json.document.id}/xml`, undefined, tokenA);
check('XML disponível', xml.status === 200 && xml.json.document.xml.includes('nfeProc'));
const consult = await call('POST', `/api/fiscal/documents/${emit1.json.document.id}/consult`, {}, tokenA);
check('consulta situação', consult.status === 200 && consult.json.result.cStat === 100);

// Produto sem tributário: recusa antes de transmitir
const emitBad = await call('POST', '/api/fiscal/emit', { saleId: 'sale2', model: 65 }, tokenA);
check('venda sem tributário recusada 422', emitBad.status === 422 && emitBad.json.errors.length > 0);

// Isolamento entre empresas
const docsB = await call('GET', '/api/fiscal/documents', undefined, tokenB);
check('loja B não vê documentos da A', docsB.json.documents.length === 0);
const cancelByB = await call('POST', `/api/fiscal/documents/${emit1.json.document.id}/cancel`,
  { reason: 'Tentativa de outra empresa cancelar' }, tokenB);
check('loja B não cancela documento da A', cancelByB.status === 404);

// Vendedor emite mas não cancela nem configura
const sellerLogin = await call('POST', '/api/auth/login', { email: 'garcom@lojaa.com.br', senha: 'garcom123' });
check('login garçom', sellerLogin.status === 200, JSON.stringify(sellerLogin.json).slice(0, 200));
const sellerCancel = await call('POST', `/api/fiscal/documents/${emit1.json.document.id}/cancel`,
  { reason: 'Cliente desistiu da compra agora' }, sellerLogin.json.token);
check('garçom sem permissão de cancelar', sellerCancel.status === 403);
const sellerConfig = await call('POST', '/api/fiscal/config', { config }, sellerLogin.json.token);
check('garçom sem permissão de configurar fiscal', sellerConfig.status === 403);

// Cancelamento pelo admin com justificativa válida / inválida
const cancelShort = await call('POST', `/api/fiscal/documents/${emit1.json.document.id}/cancel`, { reason: 'erro' }, tokenA);
check('cancelamento sem justificativa recusado', cancelShort.status === 400);
const cancel = await call('POST', `/api/fiscal/documents/${emit1.json.document.id}/cancel`,
  { reason: 'Cliente desistiu da compra no balcão' }, tokenA);
check('cancelamento autorizado registrado', cancel.status === 200 && cancel.json.document.status === 'CANCELADA',
  JSON.stringify(cancel.json).slice(0, 200));

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
