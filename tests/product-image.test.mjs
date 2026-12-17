// Testes da foto do produto: upload embutido otimizado, URL antiga,
// limites por foto e total, remoção e isolamento entre lojas.
// Uso: PDV_STATE_FILE=/tmp/pdv_product_image_state.json npx tsx tests/product-image.test.mjs
import fs from 'node:fs';
import handler from '../api/index.js';
import {
  isProductImageDataUrl, isValidProductImage, productImagesTotalChars,
} from '../src/services/productImage.ts';

const stateFile = process.env.PDV_STATE_FILE || '/tmp/pdv_product_image_state.json';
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
const clone = (v) => JSON.parse(JSON.stringify(v));
// JPEG 1x1 válido (formato que o upload gera após otimizar)
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';

check('validador aceita foto otimizada', isProductImageDataUrl(PHOTO));
check('validador aceita URL antiga', isValidProductImage('https://images.unsplash.com/photo-1?w=400'));
check('validador aceita vazio', isValidProductImage(''));
check('validador recusa javascript:', !isValidProductImage('javascript:alert(1)'));
check('validador recusa foto gigante', !isValidProductImage('data:image/jpeg;base64,' + 'A'.repeat(100000)));
check('total soma só data URLs', productImagesTotalChars([{ imageUrl: PHOTO }, { imageUrl: 'https://x.com/a.jpg' }, {}]) === PHOTO.length);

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
const lojaA = await makeStore('Loja Foto', 'foto@loja.com.br');
const lojaB = await makeStore('Loja Sem Foto', 'semfoto@loja.com.br');

function product(id, imageUrl) {
  return {
    id, code: id.toUpperCase(), barcode: '7890000000001', name: 'Produto ' + id, brand: 'Marca',
    category: 'Outros', productType: 'Outro', volumeMl: '', fragrance: '', supplierId: '',
    costPrice: 1, salePrice: 2, currentStock: 1, minStock: 1, unit: 'UN', active: true,
    imageUrl, notes: '', createdAt: new Date().toISOString(),
  };
}
function baseData(lojaId, storeName, products) {
  return {
    products, suppliers: [], stockMovements: [], purchases: [], sales: [],
    cashRegisters: [], cashMovements: [], cashClosings: [], auditLogs: [],
    users: [{ id: 'admin_' + lojaId, name: 'Admin', email: 'x@x.com', role: 'ADMIN', active: true, createdAt: new Date().toISOString() }],
    sellers: [], sellerCommissions: [], settings: { storeName }, auth: {},
  };
}
let revA = 0;
const postA = async (data) => {
  const res = await call('POST', '/api/state', { data, dataRevision: revA }, lojaA.token);
  if (res.status === 200) revA = res.json.dataRevision;
  return res;
};
let currentA = baseData(lojaA.lojaId, 'Loja Foto', [product('p1', PHOTO), product('p2', 'https://images.unsplash.com/photo-1?w=400')]);
check('upload embutido + URL antiga aceitos', (await postA(clone(currentA))).status === 200);
check('base loja B', (await call('POST', '/api/state', { data: baseData(lojaB.lojaId, 'Loja Sem Foto', [product('p1', '')]), dataRevision: 0 }, lojaB.token)).status === 200);

{
  const data = clone(currentA);
  data.products[0].imageUrl = 'data:image/jpeg;base64,' + 'A'.repeat(100000);
  check('foto gigante recusada no servidor', (await postA(data)).status === 403);
  const bad = clone(currentA);
  bad.products[0].imageUrl = 'javascript:alert(1)';
  check('javascript: recusado no servidor', (await postA(bad)).status === 403);
  const html = clone(currentA);
  html.products[0].imageUrl = 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==';
  check('data:text/html recusado no servidor', (await postA(html)).status === 403);
}
{
  // 70 fotos de ~89 mil caracteres estouram o teto total de 6 milhões
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(89000);
  const data = clone(currentA);
  data.products = Array.from({ length: 70 }, (_, i) => product('bulk' + i, big));
  const res = await postA(data);
  check('teto total das fotos recusado no servidor', res.status === 403 && /limite de armazenamento/.test(res.json.error || ''), JSON.stringify(res.json).slice(0, 200));
}
{
  const data = clone(currentA);
  data.products[0].imageUrl = '';
  const res = await postA(data);
  check('remover foto aceito', res.status === 200, JSON.stringify(res.json));
  if (res.status === 200) currentA = data;
  const resB = await call('GET', '/api/state', undefined, lojaB.token);
  check('isolamento: loja B sem foto da loja A', resB.json.data.products[0].imageUrl === '');
  const resA = await call('GET', '/api/state', undefined, lojaA.token);
  check('URL antiga preservada na loja A', resA.json.data.products[1].imageUrl.startsWith('https://'));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
