// Testes do Catálogo Digital via API (backend direto, sem front).
// Uso: PDV_STATE_FILE=/tmp/pdv_catalog_state.json node tests/catalog.test.mjs
import fs from 'node:fs';
import handler from '../api/index.js';

const stateFile = process.env.PDV_STATE_FILE || '/tmp/pdv_catalog_state.json';
try { fs.unlinkSync(stateFile); } catch {}

let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
}
async function call(method, path, body, token, ip = '10.0.0.1') {
  const req = {
    method, url: path,
    headers: { 'x-forwarded-for': ip, ...(token ? { authorization: `Bearer ${token}` } : {}) },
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
const TOKEN_A = 'a'.repeat(48);
const TOKEN_B = 'b'.repeat(48);

// Setup: master + 2 lojas ativas (isolamento)
const setup = await call('POST', '/api/auth/setup-master', { senha: 'master123' });
const masterToken = setup.json.token;
async function makeLoja(nome, email) {
  await call('POST', '/api/auth/register', { nomeLoja: nome, adminNome: 'Admin ' + nome, email, senha: 'loja1234' });
  const lojas = await call('GET', '/api/master/lojas', undefined, masterToken);
  const loja = lojas.json.lojas.find((l) => l.email === email);
  await call('POST', `/api/master/lojas/${loja.id}/status`, { status: 'ATIVA' }, masterToken);
  const login = await call('POST', '/api/auth/login', { email, senha: 'loja1234' });
  return { token: login.json.token, id: loja.id };
}
const lojaA = await makeLoja('Loja A', 'a@catalogo.com.br');
const lojaB = await makeLoja('Loja B', 'b@catalogo.com.br');

function baseData(lojaId, token, suffix) {
  return {
    products: [
      { id: 'p1' + suffix, name: 'Perfume Floral', code: 'P1', category: 'Perfumes', salePrice: 100, costPrice: 40, currentStock: 10, active: true, imageUrl: 'https://exemplo.com/p.jpg', notes: 'Floral doce' },
      { id: 'p2' + suffix, name: 'Sandália Couro', code: 'S1', category: 'Calçados', salePrice: 200, costPrice: 90, currentStock: 5, active: true, color: 'Marrom', stockBySize: { '37': 2, '38': 3 } },
      { id: 'p3' + suffix, name: 'Produto Inativo', code: 'X1', category: 'Outros', salePrice: 50, currentStock: 9, active: false },
      { id: 'p4' + suffix, name: 'Sem Preço', code: 'X2', category: 'Outros', salePrice: 0, currentStock: 9, active: true },
    ],
    suppliers: [], stockMovements: [], purchases: [], sales: [],
    cashRegisters: [{ id: 'cr1' + suffix, status: 'OPEN', openedByUserId: 'admin_' + lojaId, initialFund: 100 }],
    cashMovements: [], cashClosings: [], auditLogs: [],
    users: [{ id: 'admin_' + lojaId, name: 'Admin', email: 'admin@x.com', role: 'ADMIN', active: true, createdAt: new Date().toISOString() }],
    sellers: [{
      id: 'vend' + suffix, storeId: lojaId, name: 'Vendedora', email: 'vend' + suffix + '@catalogo.com.br',
      passwordHash: hashFront('vend123'), active: true, commissionPercentage: 5, permissions: {},
      createdAt: new Date().toISOString(),
    }],
    sellerCommissions: [],
    settings: { storeName: 'Loja ' + suffix, address: 'Rua Um, 100', city: 'Porto de Galinhas', allowNegativeStock: false },
    auth: {},
    catalog: {
      enabled: true, token, nextOrderNumber: 1, orders: [],
      pickupLocations: [
        { id: 'loc1', name: 'Loja Centro', address: 'Rua Um, 100', neighborhood: 'Centro', city: 'Ipojuca', active: true },
        { id: 'loc2', name: 'Filial Praia', address: 'Av. Beira Mar, 200', neighborhood: 'Praia', city: 'Ipojuca', active: true },
        { id: 'loc3', name: 'Local Desativado', address: 'Rua Três', active: false },
      ],
    },
  };
}
let revA = 0, revB = 0;
const postA = async (token, data) => {
  const res = await call('POST', '/api/state', { data, dataRevision: revA }, token);
  if (res.status === 200) revA = res.json.dataRevision;
  return res;
};
const postB = async (token, data) => {
  const res = await call('POST', '/api/state', { data, dataRevision: revB }, token);
  if (res.status === 200) revB = res.json.dataRevision;
  return res;
};
let dataA = baseData(lojaA.id, TOKEN_A, 'A');
let dataB = baseData(lojaB.id, TOKEN_B, 'B');
check('bootstrap loja A', (await postA(lojaA.token, dataA)).status === 200);
check('bootstrap loja B', (await postB(lojaB.token, dataB)).status === 200);

// 1-3. Catálogo público sem login: só produtos liberados, sem dados internos
const pub = await call('GET', `/api/catalogo/${TOKEN_A}`);
check('catálogo abre sem login', pub.status === 200 && pub.json.ok === true);
check('só produtos ativos com preço', pub.json.products.length === 2, JSON.stringify(pub.json.products?.map((p) => p.name)));
check('sem custo/fornecedor/token no público', !JSON.stringify(pub.json).includes('costPrice') && !JSON.stringify(pub.json).includes(TOKEN_A));
check('locais de retirada ativos', pub.json.pickupLocations.length === 2);
check('numerações expostas', pub.json.products.find((p) => p.id === 'p2A')?.sizes.length === 2);
const pubBad = await call('GET', `/api/catalogo/${'z'.repeat(48)}`);
check('token inválido 404', pubBad.status === 404);

// Segurança: token do catálogo não é login
const stateWithCatalogToken = await call('GET', '/api/state', undefined, TOKEN_A);
check('token do catálogo não acessa admin', stateWithCatalogToken.status === 401);

// 4-8. Enviar pedido (preço do servidor, total, status, pagamento pendente)
const orderBody = {
  customerName: 'Maria Cliente', customerPhone: '(81) 99999-0000', notes: 'Embrulhar para presente',
  pickupLocationId: 'loc2', pickupReference: 'Perto da praça', clientOrderKey: 'chave-1',
  items: [
    { productId: 'p1A', quantity: 2 },
    { productId: 'p2A', quantity: 1, size: '38' },
  ],
};
const ord = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`, orderBody);
check('pedido enviado 201', ord.status === 201, JSON.stringify(ord.json));
check('número do pedido', ord.json.order?.number === 'PED-0001');
check('total pelo preço do servidor', ord.json.order?.total === 400);
check('aguardando confirmação + pagamento pendente',
  ord.json.order?.status === 'AGUARDANDO_CONFIRMACAO' && ord.json.order?.paymentStatus === 'PENDENTE');
check('loja de retirada no resumo', ord.json.order?.pickupLocationName === 'Filial Praia');

// Reenvio idempotente (duplo toque) não duplica
const ordAgain = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`, orderBody);
check('reenvio devolve o mesmo pedido', ordAgain.status === 200 && ordAgain.json.order?.number === 'PED-0001');

// Validações do envio
const badLoc = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`,
  { ...orderBody, clientOrderKey: 'k2', pickupLocationId: 'endereco-livre-digitado' }, undefined, '10.0.0.2');
check('local livre não é loja válida', badLoc.status === 400);
const noSize = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`,
  { ...orderBody, clientOrderKey: 'k3', items: [{ productId: 'p2A', quantity: 1 }] }, undefined, '10.0.0.3');
check('calçado exige numeração', noSize.status === 400);
const noStock = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`,
  { ...orderBody, clientOrderKey: 'k4', items: [{ productId: 'p1A', quantity: 99 }] }, undefined, '10.0.0.4');
check('estoque insuficiente recusado', noStock.status === 400);
const inactive = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`,
  { ...orderBody, clientOrderKey: 'k5', customerPhone: '(81) 98888-1111', items: [{ productId: 'p3A', quantity: 1 }] }, undefined, '10.0.0.5');
check('produto inativo recusado', inactive.status === 400);
const crossStore = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`,
  { ...orderBody, clientOrderKey: 'k6', customerPhone: '(81) 98888-2222', items: [{ productId: 'p1B', quantity: 1 }] }, undefined, '10.0.0.6');
check('produto de outra empresa recusado (isolamento)', crossStore.status === 400);

// 9-10. Pedido gravado e visível no painel; sem venda/estoque ainda
const stateA1 = await call('GET', '/api/state', undefined, lojaA.token);
revA = stateA1.json.dataRevision;
dataA = stateA1.json.data;
check('pedido no painel da loja A', dataA.catalog.orders.length === 1 && dataA.catalog.orders[0].number === 'PED-0001');
check('envio não gera venda nem baixa estoque',
  dataA.sales.length === 0 && dataA.products.find((p) => p.id === 'p1A').currentStock === 10);
const stateB1 = await call('GET', '/api/state', undefined, lojaB.token);
check('pedido não vaza para loja B', (stateB1.json.data.catalog.orders || []).length === 0);

// Vendedor: compartilha/consulta, mas não configura nem muda status sem permissão
const loginVend = await call('POST', '/api/auth/login', { email: 'vendA@catalogo.com.br', senha: 'vend123' });
check('vendedor loga', loginVend.status === 200);
const vendToken = loginVend.json.token;
let attempt = clone(dataA);
attempt.catalog.enabled = false;
check('vendedor não desativa catálogo', (await postA(vendToken, attempt)).status === 403);
attempt = clone(dataA);
attempt.catalog.orders[0].status = 'CONFIRMADO';
check('vendedor sem permissão não muda status', (await postA(vendToken, attempt)).status === 403);
attempt = clone(dataA);
attempt.catalog.orders[0].total = 1;
check('núcleo do pedido imutável', (await postA(vendToken, attempt)).status === 403);

// 11. Admin confirma -> separação -> pronto
for (const status of ['CONFIRMADO', 'EM_SEPARACAO', 'PRONTO_RETIRADA']) {
  dataA.catalog.orders[0].status = status;
  const res = await postA(lojaA.token, clone(dataA));
  check(`status ${status}`, res.status === 200, JSON.stringify(res.json));
}
// Retirar sem pagar é recusado
attempt = clone(dataA);
attempt.catalog.orders[0].status = 'RETIRADO';
check('retirar sem pagamento recusado', (await postA(lojaA.token, attempt)).status === 403);

// 12-14. Registrar pagamento no PDV (venda + baixa) e finalizar, sem duplicar
const order = dataA.catalog.orders[0];
const sale = {
  id: 'sale_cat1', saleNumber: 1001, date: new Date().toISOString(), cashRegisterId: 'cr1A',
  userId: 'admin_' + lojaA.id, userName: 'Admin', catalogOrderId: order.id, catalogOrderNumber: order.number,
  customerName: order.customerName,
  items: order.items.map((i) => ({
    productId: i.productId, productName: i.productName, code: i.code, unitPrice: i.unitPrice,
    costPrice: 0, quantity: i.quantity, discount: 0, total: i.total, size: i.size,
  })),
  subtotal: order.total, discountTotal: 0, total: order.total,
  payments: [{ method: 'PIX', amount: order.total }], status: 'CONCLUIDA', createdAt: new Date().toISOString(),
};
dataA.sales.unshift(sale);
dataA.products.find((p) => p.id === 'p1A').currentStock = 8;
const p2 = dataA.products.find((p) => p.id === 'p2A');
p2.currentStock = 4; p2.stockBySize = { '37': 2, '38': 2 };
dataA.catalog.orders[0].paymentStatus = 'PAGO';
dataA.catalog.orders[0].paymentMethod = 'PIX';
dataA.catalog.orders[0].saleId = sale.id;
dataA.catalog.orders[0].saleNumber = sale.saleNumber;
dataA.catalog.orders[0].status = 'RETIRADO';
const payRes = await postA(lojaA.token, clone(dataA));
check('pagamento + retirada registrados', payRes.status === 200, JSON.stringify(payRes.json));

attempt = clone(dataA);
attempt.sales.unshift({ ...clone(sale), id: 'sale_cat2', saleNumber: 1002 });
check('segunda venda do mesmo pedido bloqueada', (await postA(lojaA.token, attempt)).status === 403);

// Catálogo desativado: link para de funcionar
dataA.catalog.enabled = false;
check('admin desativa catálogo', (await postA(lojaA.token, clone(dataA))).status === 200);
const pubOff = await call('GET', `/api/catalogo/${TOKEN_A}`);
check('link desativado 404', pubOff.status === 404);
const ordOff = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`, { ...orderBody, clientOrderKey: 'k7' }, undefined, '10.0.0.7');
check('pedido com catálogo desativado recusado', ordOff.status === 404);

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
