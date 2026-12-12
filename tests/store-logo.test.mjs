// Testes da logomarca da loja: upload válido, permissão, isolamento,
// remoção e PDF de venda/fechamento com a logo embutida.
// Uso: PDV_STATE_FILE=/tmp/pdv_logo_state.json npx tsx tests/store-logo.test.mjs
import fs from 'node:fs';
import handler from '../api/index.js';
import { downloadSalePdf, downloadClosingPdf } from '../src/services/pdf.ts';
import { isValidStoreLogoDataUrl } from '../src/services/storeLogo.ts';

const stateFile = process.env.PDV_STATE_FILE || '/tmp/pdv_logo_state.json';
try { fs.unlinkSync(stateFile); } catch {}

let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
}
async function call(method, path, body, token) {
  const req = {
    method, url: path,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    on(event, cb) {
      if (event === 'data' && body !== undefined) cb(Buffer.from(JSON.stringify(body)));
      if (event === 'end') cb();
    },
  };
  const res = {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[k] = v; },
    end(chunk) { this.body = chunk || ''; },
  };
  await handler(req, res);
  let json = {};
  try { json = JSON.parse(res.body); } catch {}
  return { status: res.statusCode, json };
}
function hashFront(plain) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < plain.length; i++) { hash ^= plain.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
  return 'hp_' + (hash >>> 0).toString(16).padStart(8, '0') + '_' + plain.length;
}
const clone = (v) => JSON.parse(JSON.stringify(v));
// JPEG 1x1 válido (formato que o upload gera após otimizar)
const LOGO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';

check('validador aceita logo otimizada', isValidStoreLogoDataUrl(LOGO));
check('validador recusa formato inválido', !isValidStoreLogoDataUrl('data:text/html;base64,PHNjcmlwdD4='));
check('validador recusa logo gigante', !isValidStoreLogoDataUrl('data:image/jpeg;base64,' + 'A'.repeat(300000)));

// Setup: master + 2 lojas ativas
const setup = await call('POST', '/api/auth/setup-master', { senha: 'master123' });
const masterToken = setup.json.token;
async function makeStore(nome, email) {
  await call('POST', '/api/auth/register', { nomeLoja: nome, adminNome: 'Admin', email, senha: 'loja1234' });
  const lojas = await call('GET', '/api/master/lojas', undefined, masterToken);
  const loja = lojas.json.lojas.find((l) => l.nomeLoja === nome);
  await call('POST', `/api/master/lojas/${loja.id}/status`, { status: 'ATIVA' }, masterToken);
  const login = await call('POST', '/api/auth/login', { email, senha: 'loja1234' });
  return { token: login.json.token, lojaId: login.json.loja.id };
}
const lojaA = await makeStore('Cris Perfumaria', 'cris@logo.com.br');
const lojaB = await makeStore('Outra Loja', 'outra@logo.com.br');

function baseData(lojaId, storeName) {
  return {
    products: [], suppliers: [], stockMovements: [], purchases: [], sales: [],
    cashRegisters: [], cashMovements: [], cashClosings: [], auditLogs: [],
    users: [{ id: 'admin_' + lojaId, name: 'Admin', email: 'x@x.com', role: 'ADMIN', active: true, createdAt: new Date().toISOString() }],
    sellers: [{ id: 'vend1', storeId: lojaId, name: 'Vendedor', email: 'vend@' + storeName + '.com', passwordHash: hashFront('vend123'), active: true, commissionPercentage: 5, permissions: {}, createdAt: new Date().toISOString() }],
    sellerCommissions: [],
    settings: { storeName },
    auth: {},
  };
}
let revA = 0;
const postA = async (token, data) => {
  const res = await call('POST', '/api/state', { data, dataRevision: revA }, token);
  if (res.status === 200) revA = res.json.dataRevision;
  return res;
};
let currentA = baseData(lojaA.lojaId, 'Cris Perfumaria');
check('admin grava base loja A', (await postA(lojaA.token, clone(currentA))).status === 200);
check('admin grava base loja B', (await call('POST', '/api/state', { data: baseData(lojaB.lojaId, 'Outra Loja'), dataRevision: 0 }, lojaB.token)).status === 200);

// Upload válido pelo admin
{
  const data = clone(currentA);
  data.settings.logoDataUrl = LOGO;
  const res = await postA(lojaA.token, data);
  check('upload de logo válido aceito', res.status === 200, JSON.stringify(res.json));
  if (res.status === 200) currentA = data;
}
// Logo inválida e gigante recusadas no servidor
{
  const data = clone(currentA);
  data.settings.logoDataUrl = 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==';
  check('logo com formato inválido recusada', (await postA(lojaA.token, data)).status === 403);
  const big = clone(currentA);
  big.settings.logoDataUrl = 'data:image/jpeg;base64,' + 'A'.repeat(300000);
  check('logo gigante recusada', (await postA(lojaA.token, big)).status === 403);
}
// Vendedor sem permissão de configurações não troca a logo
{
  const login = await call('POST', '/api/auth/login', { email: 'vend@Cris Perfumaria.com', senha: 'vend123' });
  const data = clone(currentA);
  data.settings.logoDataUrl = undefined;
  const res = await postA(login.json.token, data);
  check('vendedor sem permissão não altera logo', res.status === 403, JSON.stringify(res.json));
}
// Isolamento: loja B continua sem logo
{
  const res = await call('GET', '/api/state', undefined, lojaB.token);
  check('isolamento: loja B sem a logo da loja A', res.status === 200 && !res.json.data.settings.logoDataUrl, JSON.stringify(res.json.data?.settings));
  const resA = await call('GET', '/api/state', undefined, lojaA.token);
  check('logo salva no estado da loja A', resA.json.data.settings.logoDataUrl === LOGO);
}
// Remover volta ao padrão
{
  const data = clone(currentA);
  delete data.settings.logoDataUrl;
  const res = await postA(lojaA.token, data);
  check('remover logo aceito', res.status === 200, JSON.stringify(res.json));
  if (res.status === 200) currentA = data;
}

// PDFs com logo embutida (stubs de navegador)
globalThis.document = { createElement: () => ({ click() {}, set href(v) {}, set download(v) {} }) };
URL.createObjectURL = () => 'blob:fake';
URL.revokeObjectURL = () => {};
const settings = { storeName: 'Cris Perfumaria', cnpj: '01.000.111/1313-51', phone: '81999999999', address: 'AV SALINAS', receiptFooterMessage: 'Obrigado!', logoDataUrl: LOGO };
const sale = {
  saleNumber: 1001, date: new Date().toISOString(), userName: 'Admin', sellerName: 'Vendedor',
  items: [{ productName: 'Perfume', quantity: 1, unitPrice: 100, discount: 0, total: 100 }],
  subtotal: 100, discountTotal: 0, total: 100, payments: [{ method: 'PIX', amount: 100 }],
};
const salePdf = Buffer.from(await downloadSalePdf(sale, settings).arrayBuffer());
check('PDF da venda válido com logo embutida', salePdf.subarray(0, 5).toString() === '%PDF-' && salePdf.includes('/Subtype /Image') && salePdf.includes('/Logo Do'));
const closing = {
  closedAt: new Date().toISOString(), openedAt: new Date().toISOString(), openedByUserName: 'Admin', closedByUserName: 'Admin',
  initialFund: 100, totalCashSales: 0, totalPixSales: 100, totalDebitSales: 0, totalCreditSales: 0, totalOtherSales: 0,
  totalSales: 100, totalSupplements: 0, totalSangrias: 0, totalExpenses: 0,
  expectedDrawerCash: 100, reportedDrawerCash: 100, difference: 0, status: 'CORRETO',
};
const closingPdf = Buffer.from(await downloadClosingPdf(closing, [{ ...sale, payments: [{ method: 'PIX', amount: 100 }] }], settings).arrayBuffer());
check('PDF do fechamento válido com logo embutida', closingPdf.subarray(0, 5).toString() === '%PDF-' && closingPdf.includes('/Subtype /Image'));
const noLogoPdf = Buffer.from(await downloadSalePdf(sale, { ...settings, logoDataUrl: undefined }).arrayBuffer());
check('PDF sem logo usa marca padrão', noLogoPdf.subarray(0, 5).toString() === '%PDF-' && !noLogoPdf.includes('/Subtype /Image'));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
