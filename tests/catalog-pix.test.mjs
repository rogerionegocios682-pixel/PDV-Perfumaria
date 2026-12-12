// Testes do complemento do Catálogo Digital: Pix, comprovantes e fechamento.
// Uso: PDV_STATE_FILE=/tmp/pdv_catalog_pix_state.json node tests/catalog-pix.test.mjs
import fs from 'node:fs';
import handler, { __test__ } from '../api/index.js';

const stateFile = process.env.PDV_STATE_FILE || '/tmp/pdv_catalog_pix_state.json';
try { fs.unlinkSync(stateFile); } catch {}

let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
}
async function call(method, path, body, token, ip = '10.1.0.1') {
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
const TOKEN_A = 'c'.repeat(48);
const TOKEN_B = 'd'.repeat(48);
// JPEG mínimo válido (assinatura FF D8) e PDF mínimo
const jpegReceipt = {
  fileName: 'comprovante.jpg', mime: 'image/jpeg',
  dataUrl: 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64'),
};
const pdfReceipt = {
  fileName: 'comprovante.pdf', mime: 'application/pdf',
  dataUrl: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 teste').toString('base64'),
};

// Payload Pix EMV válido com CRC
const payload = __test__.buildPixPayload(
  { key: 'loja@exemplo.com.br', beneficiary: 'Loja Exemplo LTDA', city: 'Ipojuca' }, 150.5, 'PED-0001',
);
check('payload Pix com chave/valor/txid', payload.includes('br.gov.bcb.pix') && payload.includes('loja@exemplo.com.br')
  && payload.includes('150.50') && payload.includes('PED0001') && /6304[0-9A-F]{4}$/.test(payload), payload);
check('sem chave cadastrada não gera payload', __test__.buildPixPayload(null, 10) === '');
check('comprovante falso recusado', !!__test__.validateReceiptInput({
  fileName: 'x.jpg', mime: 'image/jpeg',
  dataUrl: 'data:image/jpeg;base64,' + Buffer.from('nao-e-jpeg').toString('base64'),
}).error);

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
const lojaA = await makeLoja('Loja Pix', 'pix@catalogo.com.br');
const lojaB = await makeLoja('Loja Sem Pix', 'sempix@catalogo.com.br');

function baseData(lojaId, token, suffix, withPix) {
  return {
    products: [
      { id: 'p1' + suffix, name: 'Perfume Floral', code: 'P1', category: 'Perfumes', salePrice: 100, costPrice: 40, currentStock: 10, active: true },
    ],
    suppliers: [], stockMovements: [], purchases: [], sales: [],
    cashRegisters: [{ id: 'cr1' + suffix, status: 'OPEN', openedByUserId: 'admin_' + lojaId, initialFund: 100 }],
    cashMovements: [], cashClosings: [], auditLogs: [],
    users: [
      { id: 'admin_' + lojaId, name: 'Admin', email: 'admin@x.com', role: 'ADMIN', active: true, createdAt: new Date().toISOString() },
      { id: 'sup' + suffix, name: 'Sara Supervisor', email: 'sara' + suffix + '@catalogo.com.br', role: 'MANAGER', active: true, createdAt: new Date().toISOString() },
    ],
    sellers: [{
      id: 'vend' + suffix, storeId: lojaId, name: 'Vendedora', email: 'vend' + suffix + '@catalogo.com.br',
      passwordHash: hashFront('vend123'), active: true, commissionPercentage: 5, permissions: {},
      createdAt: new Date().toISOString(),
    }],
    sellerCommissions: [],
    settings: { storeName: 'Loja ' + suffix, address: 'Rua Um, 100', city: 'Ipojuca', allowNegativeStock: false },
    auth: { ['sup' + suffix]: hashFront('sup12345') },
    catalog: {
      enabled: true, token, nextOrderNumber: 1, orders: [],
      pickupLocations: [{ id: 'loc1', name: 'Loja Centro', address: 'Rua Um, 100', city: 'Ipojuca', active: true }],
      ...(withPix ? { pix: { key: 'pix@lojaexemplo.com.br', beneficiary: 'Loja Exemplo', bank: 'Banco Exemplo', city: 'Ipojuca' } } : {}),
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
const refreshA = async () => {
  const state = await call('GET', '/api/state', undefined, lojaA.token);
  revA = state.json.dataRevision;
  return state.json.data;
};
let dataA = baseData(lojaA.id, TOKEN_A, 'A', true);
let dataB = baseData(lojaB.id, TOKEN_B, 'B', false);
check('bootstrap loja com Pix', (await postA(lojaA.token, dataA)).status === 200);
check('bootstrap loja sem Pix', (await postB(lojaB.token, dataB)).status === 200);

// Público: Pix cadastrado aparece; sem cadastro, Pix indisponível
const pubA = await call('GET', `/api/catalogo/${TOKEN_A}`);
check('catálogo expõe Pix cadastrado', pubA.json.pix?.key === 'pix@lojaexemplo.com.br' && pubA.json.pix?.bank === 'Banco Exemplo');
const pubB = await call('GET', `/api/catalogo/${TOKEN_B}`);
check('sem Pix cadastrado, pix null', pubB.json.pix === null);
const pixSemCadastro = await call('POST', `/api/catalogo/${TOKEN_B}/pedidos`, {
  customerName: 'Cliente B', customerPhone: '(81) 99999-1111', pickupLocationId: 'loc1',
  clientOrderKey: 'b1', paymentOption: 'PIX', items: [{ productId: 'p1B', quantity: 1 }],
}, undefined, '10.1.0.2');
check('pedido Pix sem chave cadastrada recusado', pixSemCadastro.status === 400);

// 1-3. Pedido Pix com comprovante anexado na finalização
const ord1 = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`, {
  customerName: 'Maria Cliente', customerPhone: '(81) 99999-0000', pickupLocationId: 'loc1',
  clientOrderKey: 'pix-1', paymentOption: 'PIX', receipt: jpegReceipt,
  items: [{ productId: 'p1A', quantity: 2 }],
});
check('pedido Pix enviado', ord1.status === 201, JSON.stringify(ord1.json));
check('comprovante enviado não é pagamento confirmado',
  ord1.json.order.financialStatus === 'COMPROVANTE_ENVIADO' && ord1.json.order.paymentStatus === 'PENDENTE');
check('confirmação traz Pix com payload e token do pedido',
  ord1.json.order.pix?.payload?.includes('200.00') && !!ord1.json.order.accessToken && !!ord1.json.order.orderId);
dataA = await refreshA();
check('pedido Pix sem venda nem baixa antes da aprovação',
  dataA.sales.length === 0 && dataA.products[0].currentStock === 10);
check('comprovante guardado no pedido da empresa', !!dataA.catalog.orders[0].receipt?.dataUrl);

// Cliente não aprova o próprio pagamento nem troca comprovante de terceiro
const wrongToken = await call('POST',
  `/api/catalogo/${TOKEN_A}/pedidos/${ord1.json.order.orderId}/comprovante`,
  { accessToken: 'x'.repeat(48), receipt: pdfReceipt }, undefined, '10.1.0.3');
check('token errado não anexa comprovante', wrongToken.status === 404);
const swap = await call('POST',
  `/api/catalogo/${TOKEN_A}/pedidos/${ord1.json.order.orderId}/comprovante`,
  { accessToken: ord1.json.order.accessToken, receipt: pdfReceipt }, undefined, '10.1.0.4');
check('cliente substitui comprovante com token do pedido', swap.status === 200 && swap.json.order.hasReceipt === true);
dataA = await refreshA();
check('comprovante substituído é o PDF', dataA.catalog.orders[0].receipt.mime === 'application/pdf');

// Vendedor sem permissão de aprovação não aprova; supervisor aprova
const vendLogin = await call('POST', '/api/auth/login', { email: 'vendA@catalogo.com.br', senha: 'vend123' });
const supLogin = await call('POST', '/api/auth/login', { email: 'saraA@catalogo.com.br', senha: 'sup12345' });
check('supervisor loga', supLogin.status === 200);
function approvalData(data, registerId) {
  const next = clone(data);
  const order = next.catalog.orders[0];
  const sale = {
    id: 'sale_pix1', saleNumber: 1001, date: new Date().toISOString(), cashRegisterId: registerId,
    userId: 'supA', userName: 'Sara Supervisor', origin: 'CATALOGO_DIGITAL',
    catalogOrderId: order.id, catalogOrderNumber: order.number,
    pickupLocationId: order.pickupLocationId, pickupLocationName: order.pickupLocationName,
    reconciliationStatus: registerId ? 'CONCILIADA' : 'PENDENTE_CONCILIACAO',
    customerName: order.customerName,
    items: order.items.map((i) => ({
      productId: i.productId, productName: i.productName, code: i.code, unitPrice: i.unitPrice,
      costPrice: 40, quantity: i.quantity, discount: 0, total: i.total,
    })),
    subtotal: order.total, discountTotal: 0, total: order.total,
    payments: [{ method: 'PIX', amount: order.total }], status: 'CONCLUIDA',
    createdAt: new Date().toISOString(),
  };
  next.sales.unshift(sale);
  next.products[0].currentStock -= 2;
  order.paymentStatus = 'PAGO';
  order.financialStatus = 'PAGAMENTO_APROVADO';
  order.paymentMethod = 'PIX';
  order.saleId = sale.id;
  order.saleNumber = sale.saleNumber;
  order.paymentReview = { action: 'APROVADO', by: 'Sara Supervisor', at: new Date().toISOString(), amount: order.total, method: 'PIX', transactionId: 'E123' };
  return next;
}
check('vendedor sem permissão não aprova Pix',
  (await postA(vendLogin.json.token, approvalData(dataA, 'cr1A'))).status === 403);
dataA = await refreshA();
const approveRes = await postA(supLogin.json.token, approvalData(dataA, 'cr1A'));
check('supervisor aprova Pix e registra venda', approveRes.status === 200, JSON.stringify(approveRes.json));
dataA = await refreshA();
check('venda única origem Catálogo forma PIX no caixa',
  dataA.sales.length === 1 && dataA.sales[0].origin === 'CATALOGO_DIGITAL'
  && dataA.sales[0].payments[0].method === 'PIX' && dataA.sales[0].cashRegisterId === 'cr1A');
const duplicateAttempt = approvalData(dataA, 'cr1A');
duplicateAttempt.sales[0].id = 'sale_pix1_dup';
duplicateAttempt.sales[0].saleNumber = 1099;
check('aprovação duplicada bloqueada',
  (await postA(supLogin.json.token, duplicateAttempt)).status === 403);
dataA = await refreshA();
const receiptAfterPaid = await call('POST',
  `/api/catalogo/${TOKEN_A}/pedidos/${ord1.json.order.orderId}/comprovante`,
  { accessToken: ord1.json.order.accessToken, receipt: jpegReceipt }, undefined, '10.1.0.5');
check('comprovante após aprovação recusado', receiptAfterPaid.status === 400);

// Pedido recusado e pedido sem pagamento ficam fora do financeiro
const ord2 = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`, {
  customerName: 'João Cliente', customerPhone: '(81) 98888-0000', pickupLocationId: 'loc1',
  clientOrderKey: 'pix-2', paymentOption: 'PIX', receipt: jpegReceipt,
  items: [{ productId: 'p1A', quantity: 1 }],
}, undefined, '10.1.0.6');
check('segundo pedido Pix enviado', ord2.status === 201);
dataA = await refreshA();
let attempt = clone(dataA);
const order2 = attempt.catalog.orders.find((o) => o.number === 'PED-0002');
order2.financialStatus = 'PAGAMENTO_RECUSADO';
order2.paymentReview = { action: 'RECUSADO', by: 'Sara Supervisor', at: new Date().toISOString(), reason: 'Valor divergente' };
check('supervisor recusa comprovante com motivo', (await postA(supLogin.json.token, attempt)).status === 200);
dataA = await refreshA();
check('recusado sem venda', dataA.sales.length === 1
  && dataA.catalog.orders.find((o) => o.number === 'PED-0002').paymentStatus === 'PENDENTE');
const reattach = await call('POST',
  `/api/catalogo/${TOKEN_A}/pedidos/${ord2.json.order.orderId}/comprovante`,
  { accessToken: ord2.json.order.accessToken, receipt: pdfReceipt }, undefined, '10.1.0.7');
check('cliente reenvia comprovante após recusa', reattach.status === 200
  && reattach.json.order.financialStatus === 'COMPROVANTE_ENVIADO');

// Presencial: forma PAGAMENTO NA LOJA, aguardando pagamento
const ord3 = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`, {
  customerName: 'Ana Cliente', customerPhone: '(81) 97777-0000', pickupLocationId: 'loc1',
  clientOrderKey: 'pres-1', paymentOption: 'PRESENCIAL',
  items: [{ productId: 'p1A', quantity: 1 }],
}, undefined, '10.1.0.8');
check('pedido presencial aguardando pagamento',
  ord3.status === 201 && ord3.json.order.financialStatus === 'AGUARDANDO_PAGAMENTO'
  && ord3.json.order.paymentOption === 'PRESENCIAL');

// Caixa fechado: Pix aprovado fica pendente de conciliação e depois concilia
const ord4 = await call('POST', `/api/catalogo/${TOKEN_A}/pedidos`, {
  customerName: 'Beto Cliente', customerPhone: '(81) 96666-0000', pickupLocationId: 'loc1',
  clientOrderKey: 'pix-3', paymentOption: 'PIX', receipt: jpegReceipt,
  items: [{ productId: 'p1A', quantity: 1 }],
}, undefined, '10.1.0.9');
check('pedido Pix caixa fechado enviado', ord4.status === 201);
dataA = await refreshA();
// fecha o caixa atual (sem venda retroativa nele depois)
attempt = clone(dataA);
attempt.cashRegisters[0].status = 'CLOSED';
check('admin fecha caixa', (await postA(lojaA.token, attempt)).status === 200);
dataA = await refreshA();
attempt = clone(dataA);
const order4 = attempt.catalog.orders.find((o) => o.number === 'PED-0004');
const sale4 = {
  id: 'sale_pix4', saleNumber: 1002, date: new Date().toISOString(), cashRegisterId: '',
  userId: 'supA', userName: 'Sara Supervisor', origin: 'CATALOGO_DIGITAL',
  catalogOrderId: order4.id, catalogOrderNumber: order4.number,
  reconciliationStatus: 'PENDENTE_CONCILIACAO', customerName: order4.customerName,
  items: order4.items.map((i) => ({
    productId: i.productId, productName: i.productName, code: i.code, unitPrice: i.unitPrice,
    costPrice: 40, quantity: i.quantity, discount: 0, total: i.total,
  })),
  subtotal: order4.total, discountTotal: 0, total: order4.total,
  payments: [{ method: 'PIX', amount: order4.total }], status: 'CONCLUIDA',
  createdAt: new Date().toISOString(),
};
attempt.sales.unshift(sale4);
attempt.products[0].currentStock -= 1;
order4.paymentStatus = 'PAGO';
order4.financialStatus = 'PAGAMENTO_APROVADO';
order4.paymentMethod = 'PIX';
order4.saleId = sale4.id;
order4.saleNumber = sale4.saleNumber;
check('Pix aprovado com caixa fechado fica pendente de conciliação',
  (await postA(supLogin.json.token, attempt)).status === 200);
dataA = await refreshA();
check('venda pendente fora de caixa encerrado',
  dataA.sales.find((s) => s.id === 'sale_pix4').cashRegisterId === ''
  && dataA.sales.find((s) => s.id === 'sale_pix4').reconciliationStatus === 'PENDENTE_CONCILIACAO');
// abre novo caixa e concilia
attempt = clone(dataA);
attempt.cashRegisters.unshift({
  id: 'cr2A', status: 'OPEN', openedByUserId: 'admin_' + lojaA.id, initialFund: 50,
  openedAt: new Date().toISOString(), openedByUserName: 'Admin',
});
check('admin abre novo caixa', (await postA(lojaA.token, attempt)).status === 200);
dataA = await refreshA();
attempt = clone(dataA);
const saleToConciliate = attempt.sales.find((s) => s.id === 'sale_pix4');
saleToConciliate.cashRegisterId = 'cr2A';
saleToConciliate.reconciliationStatus = 'CONCILIADA';
attempt.cashMovements.unshift({
  id: 'mov_conc1', cashRegisterId: 'cr2A', type: 'VENDA', direction: 'IN', amount: sale4.total,
  paymentMethod: 'PIX', reason: 'Venda #1002 (PIX) - Catálogo Digital PED-0004 conciliada',
  userId: 'supA', userName: 'Sara Supervisor', referenceId: 'sale_pix4', createdAt: new Date().toISOString(),
});
check('supervisor concilia Pix no caixa aberto', (await postA(supLogin.json.token, attempt)).status === 200);
dataA = await refreshA();
check('conciliação sem duplicar venda', dataA.sales.filter((s) => s.catalogOrderId === order4.id).length === 1
  && dataA.sales.find((s) => s.id === 'sale_pix4').cashRegisterId === 'cr2A');

// Isolamento: comprovantes/pedidos não vazam para outra empresa
const stateB = await call('GET', '/api/state', undefined, lojaB.token);
check('pedidos e comprovantes não vazam para loja B',
  (stateB.json.data.catalog.orders || []).length === 0
  && !JSON.stringify(stateB.json.data).includes('comprovante'));
check('público não expõe comprovante nem token do pedido',
  !JSON.stringify(pubA.json).includes('dataUrl') && !JSON.stringify(pubA.json).includes('accessToken'));

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
