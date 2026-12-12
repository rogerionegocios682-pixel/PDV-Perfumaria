// Testes de Permissões Personalizadas via API (backend direto, sem front).
// Uso: PDV_STATE_FILE=/tmp/pdv_perm_state.json node tests/permissions.test.mjs
import fs from 'node:fs';
import handler from '../api/index.js';

const stateFile = process.env.PDV_STATE_FILE || '/tmp/pdv_perm_state.json';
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

// Setup: master, loja ativa, admin
const setup = await call('POST', '/api/auth/setup-master', { senha: 'master123' });
const masterToken = setup.json.token;
await call('POST', '/api/auth/register', { nomeLoja: 'Loja Perm', adminNome: 'Ana', email: 'ana@perm.com.br', senha: 'loja1234' });
const lojas = await call('GET', '/api/master/lojas', undefined, masterToken);
await call('POST', `/api/master/lojas/${lojas.json.lojas[0].id}/status`, { status: 'ATIVA' }, masterToken);
const loginAdmin = await call('POST', '/api/auth/login', { email: 'ana@perm.com.br', senha: 'loja1234' });
const adminToken = loginAdmin.json.token;
const lojaId = loginAdmin.json.loja.id;

const seller = (id, name, email, extra = {}) => ({
  id, storeId: lojaId, name, email, passwordHash: hashFront('vend123'), active: true,
  commissionPercentage: 5, permissions: {}, createdAt: new Date().toISOString(), ...extra,
});
const baseData = {
  products: [{ id: 'p1', name: 'Perfume', code: 'P1', salePrice: 100, currentStock: 50, active: true }],
  suppliers: [], stockMovements: [], purchases: [], sales: [],
  cashRegisters: [{ id: 'cr1', status: 'OPEN', openedByUserId: 'admin_' + lojaId, initialFund: 100 }],
  cashMovements: [], cashClosings: [], auditLogs: [],
  users: [
    { id: 'admin_' + lojaId, name: 'Ana', email: 'ana@perm.com.br', role: 'ADMIN', active: true, createdAt: new Date().toISOString() },
    { id: 'sup1', name: 'Sara Supervisor', email: 'sara@perm.com.br', role: 'MANAGER', active: true, createdAt: new Date().toISOString(),
      customPermissions: { 'stock.view': false, 'admin.managePermissions': true, 'reports.financial': true }, discountLimitPercent: 15 },
  ],
  sellers: [
    seller('semdesc', 'Carlos Sem Desconto', 'carlos@perm.com.br', { customPermissions: { 'pdv.discount': false }, discountLimitPercent: 0 }),
    seller('lim5', 'Joao Cinco', 'joao@perm.com.br', { discountLimitPercent: 5 }),
    seller('lim10', 'Pedro Dez', 'pedro@perm.com.br', { discountLimitPercent: 10 }),
    seller('semestoque', 'Eva Sem Estoque', 'eva@perm.com.br', { customPermissions: { 'stock.view': false, 'stock.entry': false, 'stock.adjust': false }, discountLimitPercent: 0 }),
    seller('relatorios', 'Rita Relatorios', 'rita@perm.com.br', { customPermissions: { 'reports.general': true, 'reports.financial': true }, discountLimitPercent: 0 }),
  ],
  sellerCommissions: [],
  settings: { storeName: 'Loja Perm' },
  auth: { sup1: hashFront('sup12345') },
};
let rev = 0;
const post = async (token, data) => {
  const res = await call('POST', '/api/state', { data, dataRevision: rev }, token);
  if (res.status === 200) rev = res.json.dataRevision;
  return res;
};
let current = clone(baseData);
check('admin grava base', (await post(adminToken, clone(current))).status === 200);

async function loginSeller(email) {
  const res = await call('POST', '/api/auth/login', { email, senha: 'vend123' });
  return res.json.token;
}
function saleData(discount) {
  const data = clone(current);
  const id = 'sale_' + Math.random().toString(36).slice(2, 8);
  data.sales.push({
    id, saleNumber: 1001 + data.sales.length, status: 'CONCLUIDA', cashRegisterId: 'cr1',
    items: [{ productId: 'p1', productName: 'Perfume', unitPrice: 100, quantity: 1, discount: 0, total: 100 }],
    subtotal: 100, discountTotal: discount, total: 100 - discount,
    payments: [{ method: 'PIX', amount: 100 - discount }],
  });
  data.products[0].currentStock -= 1;
  data.stockMovements.push({ id: 'sm_' + id, productId: 'p1', movementType: 'SAIDA_VENDA', quantity: -1 });
  data.cashMovements.push({ id: 'cm_' + id, cashRegisterId: 'cr1', type: 'VENDA', direction: 'IN', amount: 100 - discount });
  return data;
}

// Vendedor sem desconto: venda com desconto recusada, sem desconto ok
const carlos = await loginSeller('carlos@perm.com.br');
check('sem desconto: backend recusa desconto', (await post(carlos, saleData(5))).status === 403);
const okData0 = saleData(0);
let res = await post(carlos, okData0);
check('sem desconto: venda sem desconto ok', res.status === 200, JSON.stringify(res.json));
if (res.status === 200) current = okData0;

// Limite 5%: 5 ok, 6 recusado
const joao = await loginSeller('joao@perm.com.br');
check('limite 5%: desconto de 6% recusado', (await post(joao, saleData(6))).status === 403);
const okData5 = saleData(5);
res = await post(joao, okData5);
check('limite 5%: desconto de 5% ok', res.status === 200, JSON.stringify(res.json));
if (res.status === 200) current = okData5;

// Limite 10%: 10 ok, 11 recusado
const pedro = await loginSeller('pedro@perm.com.br');
check('limite 10%: desconto de 11% recusado', (await post(pedro, saleData(11))).status === 403);
const okData10 = saleData(10);
res = await post(pedro, okData10);
check('limite 10%: desconto de 10% ok', res.status === 200, JSON.stringify(res.json));
if (res.status === 200) current = okData10;

// Vendedor não altera as próprias permissões nem as de outros
{
  const data = clone(current);
  data.sellers.find((s) => s.id === 'lim5').discountLimitPercent = 90;
  check('vendedor nao aumenta o proprio limite', (await post(joao, data)).status === 403);
  const data2 = clone(current);
  data2.users.push({ id: 'x1', name: 'X', email: 'x@perm.com.br', role: 'ADMIN', active: true });
  check('vendedor nao cria usuario admin', (await post(joao, data2)).status === 403);
}

// Estoque bloqueado: entrada/ajuste recusados
const eva = await loginSeller('eva@perm.com.br');
{
  const data = clone(current);
  data.stockMovements.push({ id: 'sm_eva', productId: 'p1', movementType: 'ENTRADA_MANUAL', quantity: 5 });
  data.products[0].currentStock += 5;
  check('estoque bloqueado: entrada recusada', (await post(eva, data)).status === 403);
  const data2 = clone(current);
  data2.products.push({ id: 'p2', name: 'Novo', salePrice: 10, currentStock: 1, active: true });
  check('vendedor sem cadastro: produto novo recusado', (await post(eva, data2)).status === 403);
}

// Supervisor personalizado: estoque bloqueado prevalece, critica nao vale,
// desconto ate 15 ok, nao altera permissoes
const supLogin = await call('POST', '/api/auth/login', { email: 'sara@perm.com.br', senha: 'sup12345' });
const sara = supLogin.json.token;
check('supervisor login ok', supLogin.status === 200 && supLogin.json.user.role === 'MANAGER');
{
  const data = clone(current);
  data.products[0] = { ...data.products[0], name: 'Perfume Editado' };
  res = await post(sara, data);
  check('supervisor edita produto (perfil)', res.status === 200, JSON.stringify(res.json));
  if (res.status === 200) current = data;
  const data2 = clone(current);
  data2.sellers.find((s) => s.id === 'lim5').discountLimitPercent = 50;
  check('supervisor nao altera permissoes (critica nao concede)', (await post(sara, data2)).status === 403);
  const data3 = clone(current);
  data3.settings = { ...data3.settings, storeName: 'Outra' };
  check('supervisor nao altera configuracoes da empresa', (await post(sara, data3)).status === 403);
}
check('supervisor limite 15%: desconto de 16% recusado', (await post(sara, saleData(16))).status === 403);
const okData15 = saleData(15);
res = await post(sara, okData15);
check('supervisor limite 15%: desconto de 15% ok', res.status === 200, JSON.stringify(res.json));
if (res.status === 200) current = okData15;

// Cancelamento: vendedor sem permissao recusado; supervisor pode
{
  const data = clone(current);
  data.sales[0] = { ...data.sales[0], status: 'CANCELADA' };
  check('vendedor sem permissao nao cancela venda', (await post(joao, data)).status === 403);
  res = await post(sara, data);
  check('supervisor cancela venda', res.status === 200, JSON.stringify(res.json));
  if (res.status === 200) current = data;
}

// Caixa: vendedor nao abre/fecha/sangria; supervisor sangria ok
{
  const data = clone(current);
  data.cashMovements.push({ id: 'cm_sangria_vend', cashRegisterId: 'cr1', type: 'SANGRIA', direction: 'OUT', amount: 10, reason: 'teste' });
  check('vendedor nao faz sangria', (await post(joao, data)).status === 403);
  res = await post(sara, data);
  check('supervisor faz sangria', res.status === 200, JSON.stringify(res.json));
  if (res.status === 200) current = data;
}

// Admin altera permissao e vale imediatamente no backend
{
  const data = clone(current);
  data.sellers.find((s) => s.id === 'lim5').discountLimitPercent = 20;
  data.auditLogs.unshift({ id: 'log_perm', userId: 'admin_' + lojaId, userName: 'Ana', action: 'ALTERACAO_PERMISSAO', entity: 'Permissões', details: 'limite 5 -> 20', createdAt: new Date().toISOString() });
  res = await post(adminToken, data);
  check('admin altera limite do vendedor', res.status === 200, JSON.stringify(res.json));
  if (res.status === 200) current = data;
  const okData18 = saleData(18);
  res = await post(joao, okData18);
  check('novo limite vale imediatamente (18% ok)', res.status === 200, JSON.stringify(res.json));
  if (res.status === 200) current = okData18;
}

// Overrides criticos gravados para vendedor sao removidos pelo servidor
{
  const data = clone(current);
  data.sellers.find((s) => s.id === 'relatorios').customPermissions = {
    'reports.general': true, 'reports.financial': true, 'admin.managePermissions': true,
  };
  res = await post(adminToken, data);
  check('admin grava relatorios liberados', res.status === 200);
  if (res.status === 200) current = data;
  const state = await call('GET', '/api/state', undefined, adminToken);
  const rita = state.json.data.sellers.find((s) => s.id === 'relatorios');
  check('critica removida do vendedor no servidor', rita.customPermissions['admin.managePermissions'] === undefined
    && rita.customPermissions['reports.general'] === true);
}

console.log(`\n${passed} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
