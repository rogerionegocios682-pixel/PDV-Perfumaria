// Testes do health resiliente e do parse da connection string.
// Uso: node tests/health.test.mjs
import handler, { __test__ } from '../api/index.js';

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
}

async function callHealth() {
  const req = { method: 'GET', url: '/api/health', headers: {}, on() {} };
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
  return { status: res.statusCode, json, raw: res.body };
}

const { normalizeConnectionString, databaseErrorInfo, getSupabaseDatabaseUrls } = __test__;

// Senha com caracteres especiais sem codificação é recodificada.
const normalized = normalizeConnectionString(
  '  "postgresql://postgres.abc:p@ss#w/rd?x:1@aws-0-us-east-1.pooler.supabase.com:6543/postgres"  '
);
check(
  'senha especial recodificada',
  normalized === 'postgresql://postgres.abc:p%40ss%23w%2Frd%3Fx%3A1@aws-0-us-east-1.pooler.supabase.com:6543/postgres',
  normalized
);
check(
  'senha ja codificada nao duplica',
  normalizeConnectionString('postgresql://u:p%40ss@host.pooler.supabase.com:6543/postgres')
    === 'postgresql://u:p%40ss@host.pooler.supabase.com:6543/postgres'
);
check(
  'linha de .env aceita',
  normalizeConnectionString('SUPABASE_DATABASE_URL=postgresql://u:senha@host.pooler.supabase.com:6543/postgres')
    === 'postgresql://u:senha@host.pooler.supabase.com:6543/postgres'
);

// Categorias de erro sem expor segredo.
check('categoria senha nao trocada',
  databaseErrorInfo(new Error('x'), 'postgresql://u:[YOUR-DATABASE-PASSWORD]@h.pooler.supabase.com:6543/postgres').categoria === 'senha_nao_trocada');
check('categoria autenticacao',
  databaseErrorInfo(Object.assign(new Error('password authentication failed'), { code: '28P01' }), 'postgresql://u:s@h/postgres').categoria === 'autenticacao_recusada');
check('categoria host',
  databaseErrorInfo(Object.assign(new Error('getaddrinfo ENOTFOUND x'), { code: 'ENOTFOUND' }), 'postgresql://u:s@h/postgres').categoria === 'host_nao_encontrado');
check('categoria timeout',
  databaseErrorInfo(Object.assign(new Error('timeout expired'), { code: 'ETIMEDOUT' }), 'postgresql://u:s@h/postgres').categoria === 'timeout');
check('categoria ssl',
  databaseErrorInfo(new Error('self signed certificate'), 'postgresql://u:s@h/postgres').categoria === 'ssl');

// Health com placeholder: 200 JSON, backend erro, sem vazar o valor.
process.env.gestao_pdv = 'postgresql://postgres.abc:[YOUR-DATABASE-PASSWORD]@aws-2-us-east-1.pooler.supabase.com:6543/postgres';
const healthPlaceholder = await callHealth();
check('health placeholder nao e 500', healthPlaceholder.status === 200, String(healthPlaceholder.status));
check('health placeholder backend erro', healthPlaceholder.json.backend === 'erro');
check('health placeholder categoria', healthPlaceholder.json.categoriaErro === 'senha_nao_trocada');
check('health placeholder nao expoe valor', !healthPlaceholder.raw.includes('YOUR-DATABASE-PASSWORD') && !healthPlaceholder.raw.includes('postgres.abc'));

// Health com senha especial e host local recusando: 200 JSON categorizado,
// provando que o parse manual nao quebra com @ # na senha.
delete process.env.gestao_pdv;
process.env.SUPABASE_DATABASE_URL = 'postgresql://postgres.abc:p@ss#word@127.0.0.1:1/postgres';
const healthRefused = await callHealth();
check('health conexao recusada nao e 500', healthRefused.status === 200, String(healthRefused.status));
check('health conexao recusada backend erro', healthRefused.json.backend === 'erro');
check('health conexao recusada categoria', healthRefused.json.categoriaErro === 'conexao_recusada', JSON.stringify(healthRefused.json));
check('health nao expoe senha', !healthRefused.raw.includes('p@ss') && !healthRefused.raw.includes('word'));

// Vários candidatos: gestao_pdv primeiro, depois SUPABASE_DATABASE_URL,
// depois a variável antiga e qualquer outra; duplicados saem.
process.env.gestao_pdv = 'postgresql://u:nova@a.pooler.supabase.com:6543/postgres';
process.env.SUPABASE_DATABASE_URL = 'postgresql://u:meio@b.pooler.supabase.com:6543/postgres';
process.env.URL_DO_BANCO_DE_DADOS_SUPABASE = 'postgresql://u:velha@c.pooler.supabase.com:6543/postgres';
process.env.OUTRA_VARIAVEL = 'postgresql://u:outra@d.pooler.supabase.com:6543/postgres';
process.env.COPIA_DA_GESTAO = process.env.gestao_pdv;
const candidatos = getSupabaseDatabaseUrls();
check('candidatos em ordem de preferencia',
  JSON.stringify(candidatos) === JSON.stringify([
    process.env.gestao_pdv,
    process.env.SUPABASE_DATABASE_URL,
    process.env.URL_DO_BANCO_DE_DADOS_SUPABASE,
    process.env.OUTRA_VARIAVEL,
  ]),
  JSON.stringify(candidatos));
delete process.env.OUTRA_VARIAVEL;
delete process.env.COPIA_DA_GESTAO;
delete process.env.URL_DO_BANCO_DE_DADOS_SUPABASE;

// Candidato com placeholder não trava nem mascara: testa todos e, se
// nenhum conectar, reporta o erro do candidato preferido (gestao_pdv).
process.env.gestao_pdv = 'postgresql://postgres.abc:senha@127.0.0.1:1/postgres';
process.env.SUPABASE_DATABASE_URL = 'postgresql://postgres.abc:[YOUR-DATABASE-PASSWORD]@aws-2-us-east-1.pooler.supabase.com:6543/postgres';
const healthFallback = await callHealth();
check('health testa todos e reporta preferido', healthFallback.json.categoriaErro === 'conexao_recusada', JSON.stringify(healthFallback.json));
check('health fallback nao expoe segredo', !healthFallback.raw.includes('YOUR-DATABASE-PASSWORD') && !healthFallback.raw.includes('gestao_pdv'));

console.log(`\n${passed} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
