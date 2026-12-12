// Testes da API do PDV com fallback de arquivo (sem Supabase configurado).
// Uso: PDV_STATE_FILE=/tmp/pdv_test_state.json node tests/api.test.mjs
import fs from 'node:fs';
import handler from '../api/index.js';

const stateFile = process.env.PDV_STATE_FILE || '/tmp/pdv_test_state.json';
try { fs.unlinkSync(stateFile); } catch {}

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
}

async function call(method, path, body, token) {
  const req = {
    method,
    url: path,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    on(event, cb) {
      if (event === 'data' && body !== undefined) cb(Buffer.from(JSON.stringify(body)));
      if (event === 'end') cb();
    },
  };
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k] = v; },
    end(chunk) { this.body = chunk || ''; this.writableEnded = true; },
  };
  await handler(req, res);
  let json = {};
  try { json = JSON.parse(res.body); } catch {}
  return { status: res.statusCode, json };
}

// hash simples do front, para vendedor interno
function hashPasswordFront(plain) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < plain.length; i++) {
    hash ^= plain.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return 'hp_' + (hash >>> 0).toString(16).padStart(8, '0') + '_' + plain.length;
}

const health = await call('GET', '/api/health');
check('health ok fallback arquivo', health.status === 200 && health.json.backend === 'arquivo');

const masterStatus0 = await call('GET', '/api/auth/master-status');
check('master nao definido no inicio', masterStatus0.json.definido === false);

const masterLoginSemSetup = await call('POST', '/api/auth/master-login', { senha: 'master123' });
check('master-login sem setup retorna 409', masterLoginSemSetup.status === 409);

const setup = await call('POST', '/api/auth/setup-master', { senha: 'master123' });
check('setup master cria token', setup.status === 200 && !!setup.json.token);
const masterToken = setup.json.token;

const setup2 = await call('POST', '/api/auth/setup-master', { senha: 'outra123' });
check('segundo setup master bloqueado', setup2.status === 409);

const masterLoginErrado = await call('POST', '/api/auth/master-login', { senha: 'errada123' });
check('master senha errada 401', masterLoginErrado.status === 401);

const masterLogin = await call('POST', '/api/auth/master-login', { senha: 'master123' });
check('master login ok', masterLogin.status === 200 && !!masterLogin.json.token);

// Cadastro loja A e B
const regA = await call('POST', '/api/auth/register', {
  nomeLoja: 'Loja Teste A', adminNome: 'Ana Admin', email: 'ana@lojaa.com.br', telefone: '81999990000', senha: 'lojaa123',
});
check('cadastro loja A pendente', regA.status === 200);

const regDup = await call('POST', '/api/auth/register', {
  nomeLoja: 'Outra', adminNome: 'Ana', email: 'ana@lojaa.com.br', senha: 'lojaa123',
});
check('cadastro e-mail duplicado 409', regDup.status === 409);

const regMaster = await call('POST', '/api/auth/register', {
  nomeLoja: 'X', adminNome: 'X', email: 'rogerionegocios682@gmail.com', senha: 'lojaa123',
});
check('cadastro com e-mail master bloqueado', regMaster.status === 400);

const loginPendente = await call('POST', '/api/auth/login', { email: 'ana@lojaa.com.br', senha: 'lojaa123' });
check('loja pendente nao entra', loginPendente.status === 403 && loginPendente.json.code === 'PENDENTE');

const loginMasterNoComum = await call('POST', '/api/auth/login', { email: 'rogerionegocios682@gmail.com', senha: 'master123' });
check('e-mail master no login comum orienta Acesso Master', loginMasterNoComum.status === 400);

const lojas1 = await call('GET', '/api/master/lojas', undefined, masterToken);
check('master lista lojas', lojas1.status === 200 && lojas1.json.lojas.length === 1 && lojas1.json.lojas[0].status === 'PENDENTE');
const lojaAId = lojas1.json.lojas[0].id;
check('master nao expoe hash', !JSON.stringify(lojas1.json).includes('passwordHash') && !JSON.stringify(lojas1.json).includes('scrypt'));

const lojasSemToken = await call('GET', '/api/master/lojas');
check('lista de lojas sem token master 401', lojasSemToken.status === 401);

const ativar = await call('POST', `/api/master/lojas/${lojaAId}/status`, { status: 'ATIVA' }, masterToken);
check('master ativa loja A', ativar.status === 200 && ativar.json.loja.status === 'ATIVA');

const loginA = await call('POST', '/api/auth/login', { email: 'ana@lojaa.com.br', senha: 'lojaa123' });
check('login loja A ativa ok', loginA.status === 200 && !!loginA.json.token && loginA.json.user.role === 'ADMIN');
const tokenA = loginA.json.token;

const loginASenhaErrada = await call('POST', '/api/auth/login', { email: 'ana@lojaa.com.br', senha: 'errada123' });
check('login senha errada 401', loginASenhaErrada.status === 401);

// Grava dados da loja A com vendedor interno
const dataA = {
  products: [{ id: 'p1', name: 'Perfume A' }],
  sales: [{ id: 's1', total: 100 }],
  sellers: [{ id: 'seller1', name: 'Vendedor A', email: 'vend@lojaa.com.br', passwordHash: hashPasswordFront('vend123'), active: true, createdAt: new Date().toISOString() }],
  users: [], settings: { storeName: 'Loja Teste A' }, auth: {},
};
const postA = await call('POST', '/api/state', { data: dataA, dataRevision: 0 }, tokenA);
check('grava dados loja A', postA.status === 200 && postA.json.dataRevision === 1);

const postAStale = await call('POST', '/api/state', { data: dataA, dataRevision: 0 }, tokenA);
check('revisao desatualizada 409', postAStale.status === 409);

// Loja B: isolamento
await call('POST', '/api/auth/register', {
  nomeLoja: 'Loja Teste B', adminNome: 'Beto Admin', email: 'beto@lojab.com.br', senha: 'lojab123',
});
const lojas2 = await call('GET', '/api/master/lojas', undefined, masterToken);
const lojaB = lojas2.json.lojas.find((l) => l.email === 'beto@lojab.com.br');
await call('POST', `/api/master/lojas/${lojaB.id}/status`, { status: 'ATIVA' }, masterToken);
const loginB = await call('POST', '/api/auth/login', { email: 'beto@lojab.com.br', senha: 'lojab123' });
check('login loja B ok, sem dados da A', loginB.status === 200 && loginB.json.data === null);
const tokenB = loginB.json.token;
const stateB = await call('GET', '/api/state', undefined, tokenB);
check('isolamento: B nao ve produtos da A', stateB.status === 200 && stateB.json.data === null);
const stateA = await call('GET', '/api/state', undefined, tokenA);
check('isolamento: A ve os proprios dados', stateA.json.data?.products?.[0]?.name === 'Perfume A');

// Vendedor interno da loja A entra com e-mail/senha dele
const loginVendedor = await call('POST', '/api/auth/login', { email: 'vend@lojaa.com.br', senha: 'vend123' });
check('vendedor interno login ok', loginVendedor.status === 200 && loginVendedor.json.user.role === 'SELLER' && loginVendedor.json.loja.id === lojaAId);

// Esqueci minha senha: codigo aparece no master, uso unico
const recovery = await call('POST', '/api/auth/request-recovery', { email: 'ana@lojaa.com.br' });
check('pedido de recuperacao ok sem expor codigo', recovery.status === 200 && !/\d{6}/.test(JSON.stringify(recovery.json)));
const lojas3 = await call('GET', '/api/master/lojas', undefined, masterToken);
const codigo = lojas3.json.lojas.find((l) => l.id === lojaAId)?.codigoRecuperacao;
check('codigo aparece no Painel Master', /^\d{6}$/.test(codigo || ''));

const resetErrado = await call('POST', '/api/auth/reset-password', { email: 'ana@lojaa.com.br', codigo: '000000', novaSenha: 'nova1234' });
check('codigo errado bloqueado', resetErrado.status === 400);

const reset = await call('POST', '/api/auth/reset-password', { email: 'ana@lojaa.com.br', codigo, novaSenha: 'nova1234' });
check('redefine senha com codigo', reset.status === 200);

const resetReuso = await call('POST', '/api/auth/reset-password', { email: 'ana@lojaa.com.br', codigo, novaSenha: 'outra123' });
check('codigo e de uso unico', resetReuso.status === 400);

const loginSenhaAntiga = await call('POST', '/api/auth/login', { email: 'ana@lojaa.com.br', senha: 'lojaa123' });
check('senha antiga nao entra mais', loginSenhaAntiga.status === 401);
const loginSenhaNova = await call('POST', '/api/auth/login', { email: 'ana@lojaa.com.br', senha: 'nova1234' });
check('nova senha entra', loginSenhaNova.status === 200);
const tokenA2 = loginSenhaNova.json.token;

const stateTokenAntigo = await call('GET', '/api/state', undefined, tokenA);
check('token antigo derrubado apos redefinir senha', stateTokenAntigo.status === 401);

// Desativar bloqueia login e sessao aberta
const desativar = await call('POST', `/api/master/lojas/${lojaAId}/status`, { status: 'DESATIVADA' }, masterToken);
check('master desativa loja A', desativar.status === 200);
const loginDesativada = await call('POST', '/api/auth/login', { email: 'ana@lojaa.com.br', senha: 'nova1234' });
check('loja desativada nao entra', loginDesativada.status === 403 && loginDesativada.json.code === 'DESATIVADA');
const stateDesativada = await call('GET', '/api/state', undefined, tokenA2);
check('sessao aberta da loja desativada bloqueada', stateDesativada.status === 401);
const loginVendedorDesativada = await call('POST', '/api/auth/login', { email: 'vend@lojaa.com.br', senha: 'vend123' });
check('vendedor de loja desativada nao entra', loginVendedorDesativada.status === 403);

// Reativar volta a entrar, dados preservados
await call('POST', `/api/master/lojas/${lojaAId}/status`, { status: 'ATIVA' }, masterToken);
const loginReativada = await call('POST', '/api/auth/login', { email: 'ana@lojaa.com.br', senha: 'nova1234' });
check('loja reativada entra com dados preservados', loginReativada.status === 200 && loginReativada.json.data?.products?.length === 1);

// Arquivo de estado nao guarda senha em texto puro da loja/master
const raw = fs.readFileSync(stateFile, 'utf-8');
check('senhas de loja/master com hash scrypt, sem texto puro',
  raw.includes('scrypt$') && !raw.includes('nova1234') && !raw.includes('master123') && !raw.includes('lojab123'));

console.log(`\n${passed} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
