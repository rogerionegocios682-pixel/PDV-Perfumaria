// Elegance Perfumaria & Calçados (PDV) — API de banco compartilhado (Supabase/Postgres).
//
// O estado inteiro é um único documento JSONB numa tabela de uma linha
// (id = 1) no Supabase: produção usa `pdv_state_v2`, preview usa
// `pdv_state_preview_v2` e execução local usa `pdv_state_dev_v2`. A tabela
// é criada automaticamente pelo código na primeira leitura/gravação.
//
// Documento: { master: {...}|null, lojas: [ { id, nomeLoja, adminNome,
// email, telefone, passwordHash, status, recoveryCode, recoveryExpiresAt,
// tokenVersion, dataRevision, data } ] }
// `data` é o banco interno da loja (produtos, vendas, caixa, vendedores…),
// isolado por loja: o servidor só devolve/grava o `data` da loja do token.
//
// A API acessa o Supabase pela connection string do pooler na variável
// SUPABASE_DATABASE_URL da Vercel (Production e Preview — nunca no código
// nem no chat). Sem essa variável, o fallback é um arquivo em /tmp
// (efêmero no serverless; só serve para testes locais/preview) e o health
// avisa que o banco compartilhado não está configurado.
//
// Senhas de loja e do master: hash scrypt com salt, só no servidor.
// Vendedores/usuários internos da loja continuam com o hash simples do
// front (dentro do `data` da loja) — o login deles é conferido aqui
// replicando esse hash, para não quebrar cadastros existentes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultFiscalConfig, sanitizeFiscalConfig, fiscalReadiness, buildFiscalPayload,
  idempotencyKey, encryptSecret, fiscalSecretsConfigured, providerRequest,
  interpretProviderResult, cancelDeadline, validCnpj, onlyDigits,
} from './fiscal.mjs';

const MASTER_EMAIL = 'rogerionegocios682@gmail.com';
const MASTER_NAME = 'Rogerio Herculano';
const CODIGO_RECUPERACAO_VALIDADE_MS = 24 * 60 * 60 * 1000;
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FILE_FALLBACK = process.env.PDV_STATE_FILE || path.join('/tmp', 'pdv_state.json');
const DATA_KEYS = [
  'products', 'suppliers', 'stockMovements', 'purchases', 'sales',
  'cashRegisters', 'cashMovements', 'cashClosings', 'auditLogs',
  'users', 'sellers', 'sellerCommissions', 'settings', 'auth', 'catalog',
];

// ---------------------------------------------------------------------------
// Persistência no Supabase/Postgres (connection string do pooler)
// ---------------------------------------------------------------------------
let pgRevision = 0;
let localRevision = 0;
let persistChain = Promise.resolve();
let lastPersistError = null;
let memoryDb = null;
let pgPool = null;
let pgPoolPromise = null;
let tableReadyPromise = null;

function cleanConnectionString(value) {
  if (typeof value !== 'string') return null;
  // Aceita valor colado com espaços, aspas ao redor ou como linha de .env
  // (NOME=postgresql://...). Não corta a senha se ela tiver espaços ou
  // caracteres especiais: quando o valor inteiro é a URI, usa ele inteiro.
  let cleaned = value.trim().replace(/^["']+|["']+$/g, '').trim();
  const envLine = cleaned.match(/^[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.+)$/s);
  if (envLine && /postgres(?:ql)?:\/\//.test(envLine[1])) {
    cleaned = envLine[1].trim().replace(/^["']+|["']+$/g, '').trim();
  }
  if (/^postgres(ql)?:\/\//.test(cleaned)) return cleaned.replace(/;$/, '');
  // Aceita também a URI embutida em texto/aspas ao redor.
  const match = cleaned.match(/postgres(?:ql)?:\/\/[^\s"']*pooler\.supabase\.com[^\s"']*/);
  return match ? match[0].replace(/;$/, '') : null;
}

function hasUnreplacedPasswordPlaceholder(value) {
  return typeof value === 'string' &&
    /\[\s*YOUR[-\s_]*(?:DATABASE[-\s_]*)?PASSWORD\s*\]/i.test(value);
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Parse manual da URI: o último "@" separa usuário/senha do host, então a
// senha pode conter @, #, ?, /, : e outros caracteres especiais sem
// codificação. Usuário e senha são recodificados com encodeURIComponent
// antes de entregar ao pg (que, sem isso, rejeita ou lê a senha errada).
function normalizeConnectionString(value) {
  const cleaned = cleanConnectionString(value);
  if (!cleaned) return null;
  const match = /^(postgres(?:ql)?):\/\/(.*)$/s.exec(cleaned);
  if (!match) return cleaned;
  const [, protocol, rest] = match;
  const at = rest.lastIndexOf('@');
  if (at < 0) return cleaned;
  const userinfo = rest.slice(0, at);
  const hostinfo = rest.slice(at + 1);
  const colon = userinfo.indexOf(':');
  const user = colon >= 0 ? userinfo.slice(0, colon) : userinfo;
  const password = colon >= 0 ? userinfo.slice(colon + 1) : null;

  const hostEnd = hostinfo.search(/[/?#]/);
  const hostPort = hostEnd >= 0 ? hostinfo.slice(0, hostEnd) : hostinfo;
  const tail = hostEnd >= 0 ? hostinfo.slice(hostEnd) : '';
  let database = '';
  let query = '';
  if (tail.startsWith('/')) {
    const queryStart = tail.search(/[?#]/);
    database = queryStart >= 0 ? tail.slice(1, queryStart) : tail.slice(1);
    query = queryStart >= 0 && tail[queryStart] === '?' ? tail.slice(queryStart + 1).split('#')[0] : '';
  } else if (tail.startsWith('?')) {
    query = tail.slice(1).split('#')[0];
  }
  // sslmode na URI brigaria com o ssl configurado no Pool; remove só ele.
  const params = new URLSearchParams(query);
  params.delete('sslmode');
  const queryString = params.toString();

  const auth = password === null
    ? encodeURIComponent(safeDecodeURIComponent(user))
    : `${encodeURIComponent(safeDecodeURIComponent(user))}:${encodeURIComponent(safeDecodeURIComponent(password))}`;
  const pathPart = database ? `/${encodeURIComponent(safeDecodeURIComponent(database))}` : '';
  return `${protocol}://${auth}@${hostPort}${pathPart}${queryString ? `?${queryString}` : ''}`;
}

const DATABASE_ERROR_MESSAGES = {
  senha_nao_trocada: 'A senha do banco não foi trocada no endereço colado na Vercel: ainda está o texto de exemplo do Supabase no lugar da senha.',
  autenticacao_recusada: 'O Supabase recusou o login do banco: a senha dentro do endereço está errada ou o usuário do endereço não confere.',
  host_nao_encontrado: 'O endereço do banco aponta para um servidor que não foi encontrado.',
  timeout: 'A conexão com o banco demorou demais e estourou o tempo limite.',
  ssl: 'Falha na conexão segura (SSL) com o banco.',
  conexao_recusada: 'O servidor do banco recusou a conexão.',
  endereco_invalido: 'O endereço do banco colado na Vercel está incompleto ou inválido.',
  outro: 'Erro ao conectar no banco compartilhado.',
};

function sanitizeErrorCode(code) {
  if (typeof code !== 'string' && typeof code !== 'number') return null;
  const cleaned = String(code).replace(/[^A-Za-z0-9_]/g, '').slice(0, 32);
  return cleaned || null;
}

// Categoria do erro sem expor segredo: nunca devolve a mensagem crua do
// pg/Node (que pode conter pedaços do endereço), só categoria + código.
function databaseErrorInfo(err, rawConnectionString) {
  // Erro já categorizado (ex.: de um candidato específico) tem prioridade:
  // outro candidato com placeholder não pode mascarar o erro real.
  if (err && typeof err === 'object' && err.categoria && DATABASE_ERROR_MESSAGES[err.categoria]) {
    return { categoria: err.categoria, codigoErro: sanitizeErrorCode(err.codigoErro ?? err.code) };
  }
  const raw = rawConnectionString ?? getSupabaseDatabaseUrl();
  if (hasUnreplacedPasswordPlaceholder(raw)) {
    return { categoria: 'senha_nao_trocada', codigoErro: null };
  }
  const code = sanitizeErrorCode(err?.code);
  const message = String(err?.message || err || '').toLowerCase();
  let categoria = 'outro';
  if (code === '28P01' || code === '28000' || code === '42501' ||
      /password authentication|authentication failed|tenant or user not found|user not found|no pg_hba|role .* does not exist/.test(message)) {
    categoria = 'autenticacao_recusada';
  } else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || /getaddrinfo|name or service not known|nodename nor servname/.test(message)) {
    categoria = 'host_nao_encontrado';
  } else if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT' || /timeout|timed out/.test(message)) {
    categoria = 'timeout';
  } else if (/ssl|tls|certificate|self[-\s]signed|unable to verify/.test(message) || /^ERR_TLS/.test(code || '')) {
    categoria = 'ssl';
  } else if (code === 'ECONNREFUSED' || /econnrefused|connection refused/.test(message)) {
    categoria = 'conexao_recusada';
  } else if (/invalid connection string|invalid url|invalid port|unsupported.*protocol|missing.*host/.test(message)) {
    categoria = 'endereco_invalido';
  }
  return { categoria, codigoErro: code };
}

function wrapDatabaseError(err, rawConnectionString) {
  const info = databaseErrorInfo(err, rawConnectionString);
  const wrapped = new Error(DATABASE_ERROR_MESSAGES[info.categoria]);
  wrapped.categoria = info.categoria;
  wrapped.codigoErro = info.codigoErro;
  return wrapped;
}

// Todos os endereços candidatos, em ordem de preferência. Pode haver
// variáveis antigas com endereço velho (ex.: URL_DO_BANCO_DE_DADOS_SUPABASE
// de uma tentativa anterior) ao lado da atual (gestao_pdv): coletamos
// todas e testamos conectar em cada uma até uma funcionar, em vez de
// travar na primeira que aparece. À prova de nome: a tela da Vercel
// traduzida pode salvar o nome traduzido ou outro nome qualquer, então
// depois dos nomes conhecidos varremos todo o ambiente.
function getSupabaseDatabaseUrls() {
  const candidatos = [];
  const adicionar = (valor) => {
    const limpo = cleanConnectionString(valor);
    if (limpo && !candidatos.includes(limpo)) candidatos.push(limpo);
  };
  adicionar(process.env.gestao_pdv);
  adicionar(process.env.SUPABASE_DATABASE_URL);
  adicionar(process.env.URL_DO_BANCO_DE_DADOS_SUPABASE);
  for (const nome of Object.keys(process.env).sort()) {
    const found = cleanConnectionString(process.env[nome]);
    if (found && /supabase\.(com|co)/.test(found)) adicionar(found);
  }
  return candidatos;
}

function getSupabaseDatabaseUrl() {
  return getSupabaseDatabaseUrls()[0] || null;
}

function isSupabaseConfigured() {
  return getSupabaseDatabaseUrl() !== null;
}

function resolveStateTable() {
  const custom = process.env.PDV_STATE_TABLE?.trim();
  if (custom && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(custom)) return custom;
  if (process.env.VERCEL_ENV === 'production') return 'pdv_state_v2';
  if (process.env.VERCEL_ENV === 'preview') return 'pdv_state_preview_v2';
  return 'pdv_state_dev_v2';
}

function currentRevision() {
  return isSupabaseConfigured() ? pgRevision : localRevision;
}

function getDatabaseBackendInfo() {
  if (!isSupabaseConfigured()) {
    return {
      backend: 'arquivo',
      revisao: currentRevision(),
      aviso: 'Banco compartilhado ainda não configurado: falta a variável SUPABASE_DATABASE_URL na Vercel (Production e Preview). Cadastros podem não persistir entre aparelhos.',
    };
  }
  return {
    backend: 'supabase',
    tabela: resolveStateTable(),
    revisao: currentRevision(),
    ...(lastPersistError ? { erroPersistencia: lastPersistError.categoria, ...(lastPersistError.codigoErro ? { codigoErro: lastPersistError.codigoErro } : {}) } : {}),
  };
}

// Quando nenhum candidato conecta, o health reporta o erro do candidato
// preferido — salvo se algum chegou ao servidor e teve a autenticação
// recusada, que é o diagnóstico mais conclusivo (senha errada).

async function getPgPool() {
  if (pgPool) return pgPool;
  if (!pgPoolPromise) {
    pgPoolPromise = (async () => {
      const candidatos = getSupabaseDatabaseUrls();
      const { default: pg } = await import('pg');
      let primeiroErro = null;
      let erroAutenticacao = null;
      const registrarErro = (info) => {
        if (!primeiroErro) primeiroErro = info;
        if (info.categoria === 'autenticacao_recusada' && !erroAutenticacao) erroAutenticacao = info;
      };
      for (const rawConnectionString of candidatos) {
        if (hasUnreplacedPasswordPlaceholder(rawConnectionString)) {
          registrarErro({ categoria: 'senha_nao_trocada', codigoErro: null });
          continue;
        }
        const connectionString = normalizeConnectionString(rawConnectionString);
        const isLocal = /@(localhost|127\.0\.0\.1)([:/]|$)/.test(connectionString || '');
        const pool = new pg.Pool({
          connectionString,
          // O pooler do Supabase exige SSL; a verificação da cadeia é relaxada
          // porque o certificado do pooler não valida com a CA padrão do Node.
          ssl: isLocal ? false : { rejectUnauthorized: false },
          max: 1,
          idleTimeoutMillis: 10_000,
          // Curto para caber testar vários candidatos no tempo do health.
          connectionTimeoutMillis: 4_000,
          query_timeout: 4_000,
        });
        pool.on('error', (err) => {
          const info = databaseErrorInfo(err, rawConnectionString);
          console.error('[PDV] Erro no pool do Supabase:', info.categoria, info.codigoErro || '');
        });
        try {
          await pool.query('SELECT 1');
          pgPool = pool;
          return pool;
        } catch (err) {
          registrarErro(databaseErrorInfo(err, rawConnectionString));
          await pool.end().catch(() => {});
        }
      }
      const melhorErro = erroAutenticacao || primeiroErro;
      const wrapped = new Error(DATABASE_ERROR_MESSAGES[melhorErro?.categoria || 'outro']);
      wrapped.categoria = melhorErro?.categoria || 'outro';
      wrapped.codigoErro = melhorErro?.codigoErro || null;
      throw wrapped;
    })().catch((err) => {
      // Sem candidato bom agora: limpa para a próxima requisição tentar
      // de novo (ex.: depois de corrigir a variável e reimplantar).
      pgPoolPromise = null;
      throw err;
    });
  }
  return pgPoolPromise;
}

// Trava de segurança (alerta Supabase 22/12/2026): a tabela de estado guarda
// tudo (lojas, usuários, vendas, segredos fiscais cifrados) e NÃO pode ficar
// acessível pela API pública do Supabase (anon/authenticated). O PDV só acessa
// pela API na Vercel, por conexão direta Postgres como dono da tabela — esse
// acesso continua com RLS ligado. Sem FORCE e sem políticas permissivas,
// quem é barrado é só o acesso de fora. Idempotente: roda a cada subida.
function buildRlsLockdownSql(table) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table)) throw new Error('Nome de tabela inválido.');
  return `
    ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.${table} FROM PUBLIC;
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.${table} FROM anon';
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.${table} FROM authenticated';
      END IF;
    END $$;
  `;
}

async function ensureStateTable() {
  if (!tableReadyPromise) {
    tableReadyPromise = (async () => {
      const pool = await getPgPool();
      await pool.query(
        `CREATE TABLE IF NOT EXISTS ${resolveStateTable()} (
           id integer PRIMARY KEY,
           data jsonb NOT NULL,
           revision bigint NOT NULL DEFAULT 0,
           updated_at timestamptz NOT NULL DEFAULT now()
         )`
      );
      await pool.query(buildRlsLockdownSql(resolveStateTable()));
    })().catch((err) => {
      tableReadyPromise = null;
      throw wrapDatabaseError(err);
    });
  }
  return tableReadyPromise;
}

function getSeedDatabase() {
  return { master: null, lojas: [] };
}

function normalizeDatabaseShape(raw) {
  const db = raw && typeof raw === 'object' ? raw : {};
  if (!Array.isArray(db.lojas)) db.lojas = [];
  if (!db.master || typeof db.master !== 'object') db.master = null;
  return db;
}

function readFileFallback() {
  try {
    if (fs.existsSync(FILE_FALLBACK)) {
      const parsed = JSON.parse(fs.readFileSync(FILE_FALLBACK, 'utf-8'));
      if (parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object') {
        localRevision = Number(parsed.revision) || 1;
        return normalizeDatabaseShape(parsed.data);
      }
      localRevision = 1;
      return normalizeDatabaseShape(parsed);
    }
  } catch (err) {
    console.error('[PDV] Erro ao ler fallback de arquivo:', err);
  }
  return null;
}

function writeFileFallback(snapshot) {
  localRevision += 1;
  fs.writeFileSync(FILE_FALLBACK, JSON.stringify({ data: snapshot, revision: localRevision }));
}

async function ensureDatabaseLoaded() {
  if (!isSupabaseConfigured()) {
    if (!memoryDb) {
      memoryDb = readFileFallback() || getSeedDatabase();
      if (localRevision === 0) {
        writeFileFallback(memoryDb);
        localRevision = 1;
      }
    }
    return memoryDb;
  }
  await persistChain;
  await ensureStateTable();
  const pool = await getPgPool();
  let rows;
  try {
    ({ rows } = await pool.query(
      `SELECT data, revision FROM ${resolveStateTable()} WHERE id = 1`
    ));
  } catch (err) {
    throw wrapDatabaseError(err);
  }
  if (rows.length === 0) {
    memoryDb = getSeedDatabase();
    pgRevision = 0;
    return memoryDb;
  }
  pgRevision = Number(rows[0].revision) || 0;
  memoryDb = normalizeDatabaseShape(rows[0].data);
  return memoryDb;
}

// Leitura leve (só revisão) para health/check — não baixa o documento inteiro.
async function readRevisionOnly() {
  if (!isSupabaseConfigured()) {
    await ensureDatabaseLoaded();
    return currentRevision();
  }
  await persistChain;
  try {
    await ensureStateTable();
    const pool = await getPgPool();
    const { rows } = await pool.query(
      `SELECT revision FROM ${resolveStateTable()} WHERE id = 1`
    );
    pgRevision = rows.length ? Number(rows[0].revision) || 0 : 0;
  } catch (err) {
    throw wrapDatabaseError(err);
  }
  return currentRevision();
}

function queuePersist(snapshot) {
  const serialized = JSON.stringify(snapshot);
  persistChain = persistChain
    .then(async () => {
      if (!isSupabaseConfigured()) {
        writeFileFallback(snapshot);
        lastPersistError = null;
        return;
      }
      await ensureStateTable();
      const pool = await getPgPool();
      const { rows } = await pool.query(
        `INSERT INTO ${resolveStateTable()} (id, data, revision, updated_at)
         VALUES (1, $1::jsonb, 1, now())
         ON CONFLICT (id) DO UPDATE
           SET data = EXCLUDED.data,
               revision = ${resolveStateTable()}.revision + 1,
               updated_at = now()
         RETURNING revision`,
        [serialized]
      );
      pgRevision = Number(rows[0]?.revision) || pgRevision + 1;
      lastPersistError = null;
    })
    .catch((err) => {
      lastPersistError = databaseErrorInfo(err);
      console.error('[PDV] Erro ao persistir:', lastPersistError.categoria, lastPersistError.codigoErro || '');
    });
}

async function flushDatabaseWrites() {
  await persistChain;
  if (lastPersistError) {
    const wrapped = new Error(DATABASE_ERROR_MESSAGES[lastPersistError.categoria] || DATABASE_ERROR_MESSAGES.outro);
    wrapped.categoria = lastPersistError.categoria;
    wrapped.codigoErro = lastPersistError.codigoErro;
    throw wrapped;
  }
}

async function persist(db) {
  queuePersist(db);
  await flushDatabaseWrites();
}

// ---------------------------------------------------------------------------
// Senhas: scrypt com salt (loja/master). Hash simples do front replicado
// só para conferir vendedores/usuários internos já cadastrados na loja.
// ---------------------------------------------------------------------------
function hashPasswordScrypt(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPasswordScrypt(plain, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const expected = Buffer.from(parts[2], 'hex');
    const actual = crypto.scryptSync(String(plain), parts[1], 64);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// Réplica exata de hashPassword() em src/services/db.ts.
function hashPasswordFront(plain) {
  if (!plain) return '';
  let hash = 0x811c9dc5;
  for (let i = 0; i < plain.length; i++) {
    hash ^= plain.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return 'hp_' + (hash >>> 0).toString(16).padStart(8, '0') + '_' + plain.length;
}

// ---------------------------------------------------------------------------
// Token HMAC (segredo estável entre instâncias serverless)
// ---------------------------------------------------------------------------
function deriveAuthSecret(material, rotulo) {
  return crypto
    .createHmac('sha256', 'pdv-auth-secret-v1')
    .update(`pdv-auth-secret-v1:${rotulo}:${material}`)
    .digest('hex');
}

function getAuthSecrets() {
  const candidatos = [];
  const adicionar = (valor) => {
    const limpo = valor?.trim();
    if (limpo && !candidatos.includes(limpo)) candidatos.push(limpo);
  };
  const envSecret = process.env.AUTH_SECRET?.trim();
  if (envSecret && envSecret.length >= 32) adicionar(envSecret);
  // Deriva de todos os candidatos: o token continua válido qualquer que
  // seja o endereço que conectar (e se uma variável antiga sair depois).
  for (const supabaseUrl of getSupabaseDatabaseUrls()) {
    adicionar(deriveAuthSecret(supabaseUrl, 'supabase'));
  }
  if (envSecret) adicionar(envSecret);
  return candidatos;
}

function signToken(payload) {
  const secrets = getAuthSecrets();
  const secret = secrets[0] || 'pdv-dev-sem-auth-secret';
  const full = { ...payload, exp: Date.now() + TOKEN_TTL_MS };
  const payloadB64 = Buffer.from(JSON.stringify(full), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest('hex');
  return `${payloadB64}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [payloadB64, sig] = token.split('.');
  if (!payloadB64 || !sig) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'));
  } catch {
    return null;
  }
  if (!payload?.exp || Date.now() > Number(payload.exp)) return null;
  const secrets = getAuthSecrets();
  if (secrets.length === 0) secrets.push('pdv-dev-sem-auth-secret');
  const ok = secrets.some((secret) => {
    const expected = crypto.createHmac('sha256', secret).update(payloadB64).digest('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
    } catch {
      return false;
    }
  });
  return ok ? payload : null;
}

// ---------------------------------------------------------------------------
// Regras de domínio
// ---------------------------------------------------------------------------
function emailNormalizado(email) {
  return String(email || '').trim().toLowerCase();
}

function publicLoja(loja) {
  return {
    id: loja.id,
    nomeLoja: loja.nomeLoja,
    adminNome: loja.adminNome,
    email: loja.email,
    telefone: loja.telefone || '',
    status: loja.status,
    createdAt: loja.createdAt,
  };
}

function sanitizeLojaData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const key of DATA_KEYS) {
    if (raw[key] !== undefined) out[key] = raw[key];
  }
  return out;
}

function findLojaByEmail(db, email) {
  return db.lojas.find((l) => emailNormalizado(l.email) === email) || null;
}

// Login de vendedor/usuário interno: procura dentro do `data` das lojas.
function findInternalUser(db, email, senha) {
  const hash = hashPasswordFront(senha);
  for (const loja of db.lojas) {
    const data = loja.data;
    if (!data || typeof data !== 'object') continue;
    const sellers = Array.isArray(data.sellers) ? data.sellers : [];
    const seller = sellers.find(
      (s) => s && s.active !== false && emailNormalizado(s.email) === email && s.passwordHash && s.passwordHash === hash
    );
    if (seller) {
      return {
        loja,
        user: {
          id: 'usr_' + seller.id,
          name: seller.name,
          email: seller.email,
          role: 'SELLER',
          active: true,
          avatar: seller.avatar,
          sellerId: seller.id,
          createdAt: seller.createdAt || loja.createdAt,
        },
      };
    }
    const users = Array.isArray(data.users) ? data.users : [];
    const auth = data.auth && typeof data.auth === 'object' ? data.auth : {};
    const user = users.find(
      (u) => u && u.active !== false && emailNormalizado(u.email) === email && auth[u.id] && auth[u.id] === hash
    );
    if (user) return { loja, user };
  }
  return null;
}

function statusBlockResponse(res, loja) {
  if (loja.status === 'PENDENTE') {
    sendJson(res, 403, {
      error: 'Seu cadastro está pendente de ativação pelo administrador. Aguarde a ativação para entrar.',
      code: 'PENDENTE',
    });
    return true;
  }
  if (loja.status !== 'ATIVA') {
    sendJson(res, 403, {
      error: 'Sua loja foi desativada pelo administrador. Entre em contato para reativar.',
      code: 'DESATIVADA',
    });
    return true;
  }
  return false;
}

function lojaToken(loja, user) {
  return signToken({
    lojaId: loja.id,
    userId: user.id,
    role: user.role,
    sellerId: user.sellerId || null,
    tv: loja.tokenVersion || 0,
  });
}

function loginResponse(res, loja, user) {
  sendJson(res, 200, {
    ok: true,
    token: lojaToken(loja, user),
    loja: publicLoja(loja),
    user,
    data: loja.data || null,
    dataRevision: loja.dataRevision || 0,
  });
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  if (/^https:\/\/gestor-pdv(-[a-z0-9-]+)?\.vercel\.app$/.test(origin)) return true;
  return false;
}

function applyCors(req, res) {
  const origin = req.headers?.origin;
  res.setHeader('Vary', 'Origin');
  if (isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
}

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 10 * 1024 * 1024) reject(new Error('Corpo muito grande'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function bearerToken(req) {
  const header = req.headers?.authorization || '';
  const match = /^Bearer\s+(.+)$/.exec(header);
  return match ? match[1].trim() : null;
}

async function requireLojaAuth(req) {
  const payload = verifyToken(bearerToken(req));
  if (!payload?.lojaId) return { error: 'Token inválido ou expirado.' };
  const db = await ensureDatabaseLoaded();
  const loja = db.lojas.find((l) => l.id === payload.lojaId);
  if (!loja) return { error: 'Loja não encontrada.' };
  if ((payload.tv || 0) !== (loja.tokenVersion || 0)) {
    return { error: 'Sessão encerrada. Entre novamente.' };
  }
  if (loja.status !== 'ATIVA') {
    return {
      error: loja.status === 'PENDENTE'
        ? 'Seu cadastro está pendente de ativação pelo administrador.'
        : 'Sua loja foi desativada pelo administrador.',
      code: loja.status,
    };
  }
  return { db, loja, payload };
}

async function requireMasterAuth(req) {
  const payload = verifyToken(bearerToken(req));
  if (!payload?.master) return { error: 'Token master inválido ou expirado.' };
  const db = await ensureDatabaseLoaded();
  if (!db.master) return { error: 'Acesso master ainda não definido.' };
  if ((payload.tv || 0) !== (db.master.tokenVersion || 0)) {
    return { error: 'Sessão encerrada. Entre novamente.' };
  }
  return { db };
}

// ---------------------------------------------------------------------------
// Handlers — autenticação
// ---------------------------------------------------------------------------
// Health nunca retorna 500: se o banco estiver configurado mas inacessível,
// responde 200 com backend "erro" e a categoria do erro (sem segredo), para
// dar para diagnosticar de fora sem derrubar a função.
async function handleHealth(req, res) {
  try {
    const timeout = new Promise((_, reject) => {
      const timer = setTimeout(() => {
        const err = new Error('timeout');
        err.code = 'ETIMEDOUT';
        reject(err);
      }, 12_000);
      if (typeof timer.unref === 'function') timer.unref();
    });
    await Promise.race([readRevisionOnly(), timeout]);
    let masterDefinido = false;
    if (!isSupabaseConfigured()) {
      const db = await ensureDatabaseLoaded();
      masterDefinido = !!db.master;
    }
    sendJson(res, 200, { status: 'ok', ...getDatabaseBackendInfo(), ...(isSupabaseConfigured() ? {} : { masterDefinido }) });
  } catch (err) {
    const info = databaseErrorInfo(err);
    console.error('[PDV] Health com erro de banco:', info.categoria, info.codigoErro || '');
    sendJson(res, 200, {
      status: 'erro',
      backend: 'erro',
      tabela: resolveStateTable(),
      revisao: pgRevision,
      categoria: info.categoria,
      categoriaErro: info.categoria,
      ...(info.codigoErro ? { codigoErro: info.codigoErro } : {}),
      aviso: DATABASE_ERROR_MESSAGES[info.categoria] || DATABASE_ERROR_MESSAGES.outro,
    });
  }
}

async function handleMasterStatus(req, res) {
  const db = await ensureDatabaseLoaded();
  sendJson(res, 200, { definido: !!db.master, email: MASTER_EMAIL, backend: getDatabaseBackendInfo().backend });
}

async function handleSetupMaster(req, res, body) {
  const senha = String(body?.senha || '');
  if (senha.length < 6) {
    return sendJson(res, 400, { error: 'A senha precisa ter pelo menos 6 caracteres.' });
  }
  const db = await ensureDatabaseLoaded();
  if (db.master) {
    return sendJson(res, 409, { error: 'O acesso master já foi definido. Entre com a sua senha.' });
  }
  db.master = {
    email: MASTER_EMAIL,
    nome: MASTER_NAME,
    passwordHash: hashPasswordScrypt(senha),
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
  };
  await persist(db);
  sendJson(res, 200, {
    ok: true,
    token: signToken({ master: 1, tv: 0 }),
    master: { email: MASTER_EMAIL, nome: MASTER_NAME },
  });
}

async function handleMasterLogin(req, res, body) {
  const senha = String(body?.senha || '');
  const db = await ensureDatabaseLoaded();
  if (!db.master) {
    return sendJson(res, 409, { error: 'O acesso master ainda não foi definido. Crie a senha no primeiro acesso.', code: 'MASTER_NAO_DEFINIDO' });
  }
  if (!verifyPasswordScrypt(senha, db.master.passwordHash)) {
    return sendJson(res, 401, { error: 'Senha master incorreta.' });
  }
  sendJson(res, 200, {
    ok: true,
    token: signToken({ master: 1, tv: db.master.tokenVersion || 0 }),
    master: { email: MASTER_EMAIL, nome: MASTER_NAME },
  });
}

async function handleMasterChangePassword(req, res, body) {
  const auth = await requireMasterAuth(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error });
  const senhaAtual = String(body?.senhaAtual || '');
  const novaSenha = String(body?.novaSenha || '');
  if (!verifyPasswordScrypt(senhaAtual, auth.db.master.passwordHash)) {
    return sendJson(res, 401, { error: 'Senha atual incorreta.' });
  }
  if (novaSenha.length < 6) {
    return sendJson(res, 400, { error: 'A nova senha precisa ter pelo menos 6 caracteres.' });
  }
  auth.db.master.passwordHash = hashPasswordScrypt(novaSenha);
  auth.db.master.tokenVersion = (auth.db.master.tokenVersion || 0) + 1;
  await persist(auth.db);
  sendJson(res, 200, { ok: true, token: signToken({ master: 1, tv: auth.db.master.tokenVersion }) });
}

async function handleRegister(req, res, body) {
  const nomeLoja = String(body?.nomeLoja || '').trim();
  const adminNome = String(body?.adminNome || '').trim();
  const telefone = String(body?.telefone || '').trim();
  const email = emailNormalizado(body?.email);
  const senha = String(body?.senha || '');
  if (!nomeLoja || !adminNome) {
    return sendJson(res, 400, { error: 'Informe o nome da loja e o nome do responsável.' });
  }
  if (!email || !email.includes('@')) {
    return sendJson(res, 400, { error: 'Informe um e-mail válido.' });
  }
  if (email === MASTER_EMAIL) {
    return sendJson(res, 400, { error: 'Este e-mail é o acesso master e não pode ser usado para cadastrar loja.' });
  }
  if (senha.length < 6) {
    return sendJson(res, 400, { error: 'A senha precisa ter pelo menos 6 caracteres.' });
  }
  const db = await ensureDatabaseLoaded();
  if (findLojaByEmail(db, email)) {
    return sendJson(res, 409, { error: 'Já existe uma loja cadastrada com este e-mail. Entre com o acesso existente ou use outro e-mail.' });
  }
  const agora = Date.now();
  const loja = {
    id: 'loja_' + agora + '_' + crypto.randomBytes(3).toString('hex'),
    nomeLoja,
    adminNome,
    email,
    telefone,
    passwordHash: hashPasswordScrypt(senha),
    status: 'PENDENTE',
    recoveryCode: '',
    recoveryExpiresAt: 0,
    tokenVersion: 0,
    dataRevision: 0,
    data: null,
    createdAt: new Date(agora).toISOString(),
  };
  db.lojas.push(loja);
  await persist(db);
  sendJson(res, 200, {
    ok: true,
    message: 'Cadastro recebido! Sua loja está pendente de ativação pelo administrador. Assim que for ativada, entre com seu e-mail e senha.',
  });
}

async function handleLogin(req, res, body) {
  const email = emailNormalizado(body?.email);
  const senha = String(body?.senha || '');
  if (!email || !senha) {
    return sendJson(res, 400, { error: 'Informe e-mail e senha.' });
  }
  if (email === MASTER_EMAIL) {
    return sendJson(res, 400, { error: 'Este é o acesso master. Use o botão "Acesso Master".' });
  }
  const db = await ensureDatabaseLoaded();
  const loja = findLojaByEmail(db, email);
  if (loja && verifyPasswordScrypt(senha, loja.passwordHash)) {
    if (statusBlockResponse(res, loja)) return;
    const user = {
      id: 'admin_' + loja.id,
      name: loja.adminNome,
      email: loja.email,
      role: 'ADMIN',
      active: true,
      createdAt: loja.createdAt,
    };
    return loginResponse(res, loja, user);
  }
  // Vendedor/usuário interno da loja (cadastro feito pelo admin da loja).
  const internal = findInternalUser(db, email, senha);
  if (internal) {
    if (statusBlockResponse(res, internal.loja)) return;
    return loginResponse(res, internal.loja, internal.user);
  }
  if (loja) {
    // E-mail de loja existe mas a senha não conferiu.
    return sendJson(res, 401, { error: 'E-mail ou senha incorretos. Confira e tente de novo.' });
  }
  return sendJson(res, 401, { error: 'E-mail ou senha incorretos. Confira e tente de novo.' });
}

async function handleRequestRecovery(req, res, body) {
  const email = emailNormalizado(body?.email);
  if (email === MASTER_EMAIL) {
    return sendJson(res, 400, { error: 'A senha master não usa código de recuperação. Entre pelo Acesso Master.' });
  }
  const db = await ensureDatabaseLoaded();
  const loja = findLojaByEmail(db, email);
  if (loja) {
    loja.recoveryCode = String(crypto.randomInt(100000, 1000000));
    loja.recoveryExpiresAt = Date.now() + CODIGO_RECUPERACAO_VALIDADE_MS;
    await persist(db);
  }
  // Resposta genérica: o código aparece só no Painel Master.
  sendJson(res, 200, {
    ok: true,
    message: 'Se o e-mail estiver cadastrado, um código de recuperação foi gerado. Peça o código ao administrador e use em "Já tenho o código".',
  });
}

async function handleResetPassword(req, res, body) {
  const email = emailNormalizado(body?.email);
  const codigo = String(body?.codigo || '').trim();
  const novaSenha = String(body?.novaSenha || '');
  const db = await ensureDatabaseLoaded();
  const loja = findLojaByEmail(db, email);
  const valido = loja
    && loja.recoveryCode
    && loja.recoveryCode === codigo
    && Date.now() < Number(loja.recoveryExpiresAt || 0);
  if (!valido) {
    return sendJson(res, 400, { error: 'Código inválido ou expirado. Gere um novo código em "Esqueci minha senha".' });
  }
  if (novaSenha.length < 6) {
    return sendJson(res, 400, { error: 'A nova senha precisa ter pelo menos 6 caracteres.' });
  }
  loja.passwordHash = hashPasswordScrypt(novaSenha);
  loja.recoveryCode = '';
  loja.recoveryExpiresAt = 0;
  loja.tokenVersion = (loja.tokenVersion || 0) + 1;
  await persist(db);
  sendJson(res, 200, { ok: true, message: 'Senha redefinida com sucesso! Entre com a sua nova senha.' });
}

// ---------------------------------------------------------------------------
// Permissões personalizadas (espelho de src/services/permissions.ts)
// Perfis: ADMIN=Administrador, MANAGER=Supervisor, SELLER/CASHIER=Vendedor.
// Bloqueio explícito prevalece; críticas nunca para não-ADMIN; só ADMIN
// altera permissões/perfis. A validação é por diferença de estado no
// POST /state: o servidor compara o `data` atual com o enviado e recusa
// (403) qualquer mudança que o usuário do token não pode fazer — inclusive
// desconto acima do limite, mesmo vindo de requisição direta.
// ---------------------------------------------------------------------------
const PERMISSION_KEYS = [
  'pdv.access','pdv.sell','pdv.cancelSale','pdv.discount','pdv.changePrice','pdv.promotions','pdv.history','pdv.printReceipt','pdv.printSalesReport',
  'cash.open','cash.close','cash.sangria','cash.suprimento','cash.movements','cash.viewClosing','cash.reprintClosing',
  'stock.view','stock.create','stock.edit','stock.delete','stock.entry','stock.exit','stock.adjust','stock.inventory','stock.lowAlerts',
  'promo.view','promo.create','promo.edit','promo.delete','promo.toggle','promo.period','promo.discounts',
  'reports.own','reports.others','reports.general','reports.financial','reports.stock','reports.export','reports.print',
  'catalog.view','catalog.share','catalog.orders','catalog.updateStatus','catalog.approvePayment','catalog.configure',
  'admin.usersCreate','admin.usersEdit','admin.usersBlock','admin.changeRole','admin.managePermissions','admin.companySettings','admin.fiscalSettings','admin.auditLogs',
  'fiscal.emit','fiscal.view','fiscal.cancel','fiscal.reprint',
];
const CRITICAL_PERMISSIONS = new Set([
  'admin.usersCreate','admin.usersEdit','admin.usersBlock','admin.changeRole',
  'admin.managePermissions','admin.companySettings','admin.fiscalSettings','catalog.configure',
]);
const LEGACY_TO_NEW = {
  pos_access:'pdv.access', pos_make_sales:'pdv.sell', pos_apply_discount:'pdv.discount',
  pos_change_price:'pdv.changePrice', pos_cancel_sale:'pdv.cancelSale',
  pos_view_other_sales:'reports.others', pos_change_seller:'pdv.history',
  products_view:'stock.view', products_search:'stock.view', products_create:'stock.create',
  products_edit:'stock.edit', products_delete:'stock.delete', stock_view:'stock.view',
  stock_check_quantity:'stock.inventory', stock_record_entry:'stock.entry', stock_adjust:'stock.adjust',
  cash_view:'cash.movements', cash_open:'cash.open', cash_sangria:'cash.sangria',
  cash_suprimento:'cash.suprimento', cash_close:'cash.close', cash_view_other_closings:'cash.viewClosing',
  reports_view:'reports.general', reports_own_sales:'reports.own', reports_all_sales:'reports.general',
  reports_stock:'reports.stock', reports_financial:'reports.financial', reports_commission:'reports.own',
  cadastros_access:'stock.view', cadastros_customers:'pdv.history', cadastros_products:'stock.create',
  cadastros_suppliers:'stock.edit', cadastros_sellers:'admin.usersEdit',
  users_view:'admin.usersEdit', users_create:'admin.usersCreate', users_edit:'admin.usersEdit',
  users_permissions:'admin.managePermissions',
};

function roleDefaultPermissions(role) {
  if (role === 'ADMIN') return new Set(PERMISSION_KEYS);
  if (role === 'MANAGER') {
    return new Set(PERMISSION_KEYS.filter((k) => !CRITICAL_PERMISSIONS.has(k) && k !== 'stock.delete' && k !== 'promo.delete'));
  }
  const seller = ['pdv.access','pdv.sell','pdv.discount','pdv.history','pdv.printReceipt','reports.own','catalog.view','catalog.share','catalog.orders','fiscal.emit','fiscal.view','fiscal.reprint'];
  if (role === 'CASHIER') {
    return new Set([...seller, 'cash.open','cash.close','cash.movements','cash.viewClosing','cash.reprintClosing','pdv.printSalesReport','catalog.updateStatus','catalog.approvePayment']);
  }
  return new Set(seller);
}

function sanitizeOverrides(role, overrides) {
  const out = {};
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return out;
  const defaults = roleDefaultPermissions(role);
  for (const [key, value] of Object.entries(overrides)) {
    if (!PERMISSION_KEYS.includes(key) || typeof value !== 'boolean') continue;
    if (role !== 'ADMIN' && CRITICAL_PERMISSIONS.has(key)) continue;
    if (value === defaults.has(key)) continue;
    out[key] = value;
  }
  return out;
}

function legacySellerToOverrides(legacy) {
  if (!legacy || typeof legacy !== 'object') return {};
  const mapped = {};
  for (const [oldKey, newKey] of Object.entries(LEGACY_TO_NEW)) {
    if (typeof legacy[oldKey] === 'boolean' && mapped[newKey] === undefined) mapped[newKey] = legacy[oldKey];
  }
  return sanitizeOverrides('SELLER', mapped);
}

function subjectOf(record, role) {
  return {
    role,
    active: record?.active !== false,
    customPermissions: record?.customPermissions ?? (role === 'SELLER' ? legacySellerToOverrides(record?.permissions) : undefined),
    discountLimitPercent: record?.discountLimitPercent,
  };
}

function effectivePermission(subject, key) {
  if (!subject || subject.active === false) return false;
  if (subject.role !== 'ADMIN' && CRITICAL_PERMISSIONS.has(key)) return false;
  const override = subject.customPermissions?.[key];
  if (override === false) return false;
  if (override === true) return true;
  return roleDefaultPermissions(subject.role).has(key);
}

function effectiveDiscountLimit(subject, globalMax) {
  if (!effectivePermission(subject, 'pdv.discount')) return 0;
  let limit = subject.discountLimitPercent !== undefined && subject.discountLimitPercent !== null
    ? Number(subject.discountLimitPercent)
    : null; // sem limite gravado: preserva comportamento anterior
  if (limit !== null && (!Number.isFinite(limit) || limit < 0)) limit = 0;
  if (globalMax !== undefined && globalMax !== null && Number.isFinite(Number(globalMax)) && Number(globalMax) >= 0) {
    limit = limit === null ? Number(globalMax) : Math.min(limit, Number(globalMax));
  }
  return limit;
}

// Quem está gravando, a partir do token + cadastro atual no servidor
// (nunca confiar só no papel que veio no token).
function resolveActor(loja, payload) {
  const data = loja.data && typeof loja.data === 'object' ? loja.data : {};
  if (payload.userId === 'admin_' + loja.id) {
    return { id: payload.userId, name: loja.adminNome, role: 'ADMIN', owner: true, subject: { role: 'ADMIN', active: true } };
  }
  const users = Array.isArray(data.users) ? data.users : [];
  const user = users.find((u) => u && u.id === payload.userId);
  if (user) {
    return { id: user.id, name: user.name, role: user.role, subject: subjectOf(user, user.role) };
  }
  const sellers = Array.isArray(data.sellers) ? data.sellers : [];
  const seller = sellers.find((s) => s && (s.id === payload.sellerId || 'usr_' + s.id === payload.userId));
  if (seller) {
    return { id: 'usr_' + seller.id, sellerId: seller.id, name: seller.name, role: 'SELLER', subject: subjectOf(seller, 'SELLER') };
  }
  return null;
}

const stable = (v) => JSON.stringify(v ?? null);
function diffCollection(oldList, newList) {
  const oldMap = new Map((Array.isArray(oldList) ? oldList : []).filter((x) => x && x.id).map((x) => [x.id, x]));
  const newMap = new Map((Array.isArray(newList) ? newList : []).filter((x) => x && x.id).map((x) => [x.id, x]));
  const added = [], removed = [], changed = [];
  for (const [id, item] of newMap) {
    if (!oldMap.has(id)) added.push(item);
    else if (stable(oldMap.get(id)) !== stable(item)) changed.push({ before: oldMap.get(id), after: item });
  }
  for (const [id, item] of oldMap) if (!newMap.has(id)) removed.push(item);
  return { added, removed, changed };
}


// Integridade do Catálogo Digital — vale para TODOS, inclusive o dono da
// loja: pedido não é retirado sem pagamento, pagamento exige venda ligada,
// o mesmo pedido nunca gera duas vendas e o núcleo do pedido não muda.
const FINANCIAL_FLOW = {
  AGUARDANDO_PAGAMENTO: ['COMPROVANTE_ENVIADO','PAGAMENTO_EM_ANALISE','PAGAMENTO_APROVADO','PAGAMENTO_RECUSADO'],
  COMPROVANTE_ENVIADO: ['PAGAMENTO_EM_ANALISE','PAGAMENTO_APROVADO','PAGAMENTO_RECUSADO','COMPROVANTE_ENVIADO'],
  PAGAMENTO_EM_ANALISE: ['COMPROVANTE_ENVIADO','PAGAMENTO_APROVADO','PAGAMENTO_RECUSADO'],
  PAGAMENTO_RECUSADO: ['COMPROVANTE_ENVIADO','PAGAMENTO_EM_ANALISE','PAGAMENTO_APROVADO'],
  PAGAMENTO_APROVADO: ['REEMBOLSO'],
  REEMBOLSO: [],
};
function financialOf(order) {
  if (order?.financialStatus) return order.financialStatus;
  return order?.paymentStatus === 'PAGO' ? 'PAGAMENTO_APROVADO' : 'AGUARDANDO_PAGAMENTO';
}
function validateCatalogIntegrity(oldData, newData) {
  const oldOrders = Array.isArray(oldData.catalog?.orders) ? oldData.catalog.orders : [];
  const newOrders = Array.isArray(newData.catalog?.orders) ? newData.catalog.orders : [];
  const ordersDiff = diffCollection(oldOrders, newOrders);
  const STATUS_FLOW = {
    AGUARDANDO_CONFIRMACAO: ['CONFIRMADO','EM_SEPARACAO','PRONTO_RETIRADA','RETIRADO','CANCELADO'],
    CONFIRMADO: ['EM_SEPARACAO','PRONTO_RETIRADA','RETIRADO','CANCELADO'],
    EM_SEPARACAO: ['PRONTO_RETIRADA','RETIRADO','CANCELADO'],
    PRONTO_RETIRADA: ['RETIRADO','CANCELADO'],
    RETIRADO: [], CANCELADO: [],
  };
  const CORE = ['number','customerName','customerPhone','pickupLocationId','items','total','createdAt','paymentOption','accessTokenHash'];
  const newSales = Array.isArray(newData.sales) ? newData.sales : [];
  for (const { before, after } of ordersDiff.changed) {
    for (const field of CORE) {
      if (stable(before[field]) !== stable(after[field])) {
        return 'Os dados de um pedido do catálogo não podem ser alterados.';
      }
    }
    // Comprovante só nasce/troca pelo endpoint público do próprio pedido.
    if (stable(before.receipt || null) !== stable(after.receipt || null)) {
      return 'O comprovante do pedido não pode ser alterado pelo painel.';
    }
    if (before.status !== after.status && !(STATUS_FLOW[before.status] || []).includes(after.status)) {
      return 'Transição de status do pedido não permitida.';
    }
    if (after.status === 'CANCELADO' && before.paymentStatus === 'PAGO'
      && financialOf(after) !== 'REEMBOLSO') {
      return 'Pedido pago só é cancelado com reembolso registrado.';
    }
    if (after.status === 'RETIRADO' && after.paymentStatus !== 'PAGO') {
      return 'Pedido só pode ser retirado depois do pagamento registrado.';
    }
    const finBefore = financialOf(before);
    const finAfter = financialOf(after);
    if (finBefore !== finAfter && !(FINANCIAL_FLOW[finBefore] || []).includes(finAfter)) {
      return 'Transição de status financeiro do pedido não permitida.';
    }
    if (before.paymentStatus !== after.paymentStatus) {
      if (after.paymentStatus !== 'PAGO' || before.paymentStatus === 'PAGO') {
        return 'Status de pagamento do pedido não pode voltar atrás.';
      }
      const linkedSale = newSales
        .find((x) => x && x.id === after.saleId && x.catalogOrderId === after.id && x.status === 'CONCLUIDA');
      if (!linkedSale) return 'Pagamento do pedido exige a venda registrada no financeiro.';
    }
    if (finAfter === 'PAGAMENTO_APROVADO' && finBefore !== 'PAGAMENTO_APROVADO') {
      if (after.paymentStatus !== 'PAGO') return 'Pagamento aprovado exige o pedido como pago.';
      const linkedSale = newSales
        .find((x) => x && x.id === after.saleId && x.catalogOrderId === after.id && x.status === 'CONCLUIDA');
      if (!linkedSale) return 'Aprovação do pagamento exige a venda registrada uma única vez.';
      if ((after.paymentOption || 'PRESENCIAL') === 'PIX'
        && !(linkedSale.payments || []).some((pay) => pay.method === 'PIX')) {
        return 'Venda de pedido Pix aprovado deve ser registrada como PIX.';
      }
    }
    if (finAfter === 'REEMBOLSO' && finBefore !== 'REEMBOLSO') {
      const stillActive = newSales
        .some((x) => x && x.catalogOrderId === after.id && x.status === 'CONCLUIDA');
      if (stillActive) return 'Reembolso exige o cancelamento da venda ligada ao pedido.';
    }
  }
  const salesDiff = diffCollection(oldData.sales, newData.sales);
  const oldSales = Array.isArray(oldData.sales) ? oldData.sales : [];
  const seenOrderIds = new Set();
  for (const sale of salesDiff.added) {
    if (!sale.catalogOrderId) continue;
    const order = oldOrders.find((o) => o && o.id === sale.catalogOrderId);
    if (!order) return 'Pedido do catálogo não encontrado para esta venda.';
    if (Math.abs(Number(sale.total) - Number(order.total)) > 0.009) {
      return 'O total da venda não confere com o total do pedido do catálogo.';
    }
    if (seenOrderIds.has(sale.catalogOrderId)
      || oldSales.some((x) => x && x.catalogOrderId === sale.catalogOrderId && x.status === 'CONCLUIDA')) {
      return 'Este pedido do catálogo já foi pago; venda duplicada bloqueada.';
    }
    seenOrderIds.add(sale.catalogOrderId);
  }
  return null;
}

// Retorna mensagem de recusa ou null se a gravação é permitida.
function validateStatePermissions(loja, payload, newData) {
  // Sanitiza overrides antes de comparar/gravar (críticas fora para
  // não-ADMIN, iguais ao perfil removidos) — inclusive para o dono.
  for (const u of Array.isArray(newData.users) ? newData.users : []) {
    if (u && typeof u === 'object') u.customPermissions = sanitizeOverrides(u.role || 'SELLER', u.customPermissions);
  }
  for (const sel of Array.isArray(newData.sellers) ? newData.sellers : []) {
    if (sel && typeof sel === 'object' && sel.customPermissions !== undefined) {
      sel.customPermissions = sanitizeOverrides('SELLER', sel.customPermissions);
    }
  }
  // --- Logomarca da loja: formato e tamanho validados no servidor ---
  const logo = newData.settings && typeof newData.settings === 'object' ? newData.settings.logoDataUrl : undefined;
  if (logo !== undefined && logo !== null && logo !== '') {
    if (typeof logo !== 'string' || logo.length > 260000
      || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) {
      return 'Logomarca inválida ou muito grande. Envie PNG, JPG ou WebP otimizado em Configurações.';
    }
  }
  // --- Fotos dos produtos: upload embutido (data URL otimizada) ou URL
  // externa antiga. Limites em sincronia com src/services/productImage.ts:
  // o estado da loja é um documento único e trafega inteiro (máx. 10 MB),
  // então cada foto e o total das fotos têm teto. ---
  let productImagesTotal = 0;
  for (const p of Array.isArray(newData.products) ? newData.products : []) {
    const image = p && typeof p === 'object' ? p.imageUrl : undefined;
    if (image === undefined || image === null || image === '') continue;
    if (typeof image !== 'string') return 'Foto de produto inválida. Envie a foto pelo cadastro do produto.';
    if (image.startsWith('data:')) {
      if (image.length > 90000
        || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) {
        return 'Foto de produto inválida ou muito grande. Envie a foto pelo cadastro do produto (ela é otimizada automaticamente).';
      }
      productImagesTotal += image.length;
    } else if (image.length > 2048 || !/^https?:\/\/\S+$/.test(image)) {
      return 'Endereço de foto de produto inválido. Use o envio de foto ou um link http(s) válido.';
    }
  }
  if (productImagesTotal > 6000000) {
    return 'As fotos dos produtos atingiram o limite de armazenamento da loja. Remova fotos de produtos antigos ou use links de imagem.';
  }
  const oldData = loja.data && typeof loja.data === 'object' ? loja.data : null;
  if (!oldData) return null; // primeira gravação da loja (bootstrap)
  const actor = resolveActor(loja, payload);
  if (!actor) return 'Usuário da sessão não encontrado no cadastro da loja.';
  const integrityError = validateCatalogIntegrity(oldData, newData);
  if (integrityError) return integrityError;
  if (actor.owner) return null; // dono da loja (Administrador)
  const can = (key) => effectivePermission(actor.subject, key);
  const deny = (what) => `Você não tem permissão para ${what}.`;

  // --- Usuários, vendedores e senhas internas: só Administrador ---
  const usersDiff = diffCollection(oldData.users, newData.users);
  const sellersDiff = diffCollection(oldData.sellers, newData.sellers);
  const authChanged = stable(oldData.auth || {}) !== stable(newData.auth || {});
  if (actor.role !== 'ADMIN') {
    if (usersDiff.added.length || usersDiff.removed.length || usersDiff.changed.length) {
      return deny('alterar usuários ou permissões');
    }
    if (authChanged) return deny('alterar senhas de usuários');
    // Vendedor/supervisor não altera cadastro de vendedor (inclui o próprio
    // e suas permissões); exceção: nenhum campo pode mudar.
    if (sellersDiff.added.length || sellersDiff.removed.length || sellersDiff.changed.length) {
      return deny('alterar vendedores ou permissões');
    }
  } else {
    // Administrador não altera as próprias permissões/perfil.
    for (const { before, after } of usersDiff.changed) {
      if (before.id === actor.id && (
        before.role !== after.role
        || stable(before.customPermissions || {}) !== stable(after.customPermissions || {})
        || (before.discountLimitPercent ?? null) !== (after.discountLimitPercent ?? null)
      )) return 'Você não pode alterar o seu próprio perfil ou permissões.';
    }
  }
  // --- Configurações da loja ---
  if (stable(oldData.settings || {}) !== stable(newData.settings || {}) && !can('admin.companySettings')) {
    return deny('alterar as configurações da empresa');
  }

  // --- Vendas: criar, cancelar, desconto e preço ---
  const salesDiff = diffCollection(oldData.sales, newData.sales);
  const oldProducts = new Map((Array.isArray(oldData.products) ? oldData.products : []).map((p) => [p.id, p]));
  for (const sale of salesDiff.added) {
    if (!can('pdv.sell')) return deny('realizar vendas');
    const subtotal = Number(sale.subtotal) || 0;
    const discount = Number(sale.discountTotal) || 0;
    if (discount > 0) {
      if (!can('pdv.discount')) return deny('aplicar descontos');
      const limit = effectiveDiscountLimit(actor.subject, oldData.settings?.maxDiscountPercent);
      const percent = subtotal > 0 ? (discount / subtotal) * 100 : 0;
      if (limit !== null && percent > limit + 1e-9) {
        return `Desconto de ${percent.toFixed(2).replace('.', ',')}% acima do limite autorizado de ${limit}% para o seu usuário.`;
      }
    }
    // Venda de retirada do Catálogo Digital: preço é o do pedido, total
    // confere e o mesmo pedido nunca gera duas vendas.
    let catalogOrder = null;
    if (sale.catalogOrderId) {
      const oldOrders = Array.isArray(oldData.catalog?.orders) ? oldData.catalog.orders : [];
      catalogOrder = oldOrders.find((o) => o && o.id === sale.catalogOrderId) || null;
      if (!catalogOrder) return 'Pedido do catálogo não encontrado para esta venda.';
      if (Math.abs(Number(sale.total) - Number(catalogOrder.total)) > 0.009) {
        return 'O total da venda não confere com o total do pedido do catálogo.';
      }
      const jaVendido = (Array.isArray(oldData.sales) ? oldData.sales : [])
        .some((x) => x && x.catalogOrderId === sale.catalogOrderId && x.status === 'CONCLUIDA');
      if (jaVendido) return 'Este pedido do catálogo já foi pago e retirado; venda duplicada bloqueada.';
    }
    for (const item of Array.isArray(sale.items) ? sale.items : []) {
      const prod = oldProducts.get(item.productId);
      const orderItem = catalogOrder?.items?.find((i) => i.productId === item.productId && (i.size || '') === (item.size || ''));
      let expectedPrice = orderItem ? Number(orderItem.unitPrice) : (prod ? Number(prod.salePrice) : null);
      if (!orderItem && prod?.beverage?.enabled && item.beverageMode) {
        const b=prod.beverage, upc=Math.max(1,Math.floor(b.unitsPerCase||1));
        expectedPrice = item.beverageMode==='CAIXA'
          ? Number(item.temperature==='GELADA' ? (b.coldCasePrice ?? b.casePrice ?? prod.salePrice*upc) : (b.casePrice ?? prod.salePrice*upc))
          : Number(item.temperature==='GELADA' ? (b.coldUnitPrice ?? prod.salePrice) : prod.salePrice);
      }
      if (expectedPrice !== null && Math.abs(Number(item.unitPrice) - expectedPrice) > 0.009 && !can('pdv.changePrice')) {
        return deny('alterar preços durante a venda');
      }
    }
  }
  for (const { before, after } of salesDiff.changed) {
    if (before.status !== 'CANCELADA' && after.status === 'CANCELADA') {
      if (!can('pdv.cancelSale') && !can('catalog.approvePayment')) return deny('cancelar vendas');
    } else if (actor.role !== 'ADMIN') {
      // Conciliação de Pix do catálogo aprovado com caixa fechado: só muda
      // o caixa de destino e o status de conciliação, nada mais.
      const stripConciliation = (sale) => {
        const copy = { ...sale };
        delete copy.cashRegisterId;
        delete copy.reconciliationStatus;
        return copy;
      };
      const isConciliation = !!before.catalogOrderId
        && before.reconciliationStatus === 'PENDENTE_CONCILIACAO'
        && after.reconciliationStatus === 'CONCILIADA'
        && !!after.cashRegisterId
        && stable(stripConciliation(before)) === stable(stripConciliation(after));
      const stripCreditDelivery = (sale) => { const c={...sale}; delete c.credit; delete c.delivery; return c; };
      const isCreditOrDelivery = stable(stripCreditDelivery(before)) === stable(stripCreditDelivery(after))
        && (stable(before.credit||null)!==stable(after.credit||null) || stable(before.delivery||null)!==stable(after.delivery||null));
      if (isCreditOrDelivery && can('pdv.sell')) {
        // só recebimento de fiado / status de entrega
      } else if (!isConciliation || !can('catalog.approvePayment')) {
        return deny('alterar vendas já registradas');
      }
    }
  }
  if (salesDiff.removed.length && actor.role !== 'ADMIN') return deny('excluir vendas');

  // --- Caixa ---
  const regDiff = diffCollection(oldData.cashRegisters, newData.cashRegisters);
  if (regDiff.added.length && !can('cash.open')) return deny('abrir o caixa');
  for (const { before, after } of regDiff.changed) {
    if (before.status === 'OPEN' && after.status === 'CLOSED' && !can('cash.close')) return deny('fechar o caixa');
  }
  if (regDiff.removed.length && actor.role !== 'ADMIN') return deny('excluir caixas');
  const movDiff = diffCollection(oldData.cashMovements, newData.cashMovements);
  for (const mov of movDiff.added) {
    if (mov.type === 'SANGRIA' && !can('cash.sangria')) return deny('fazer sangria');
    if (mov.type === 'SUPRIMENTO' && mov.reason !== 'Fundo inicial de troco para abertura' && !can('cash.suprimento')) {
      return deny('fazer suprimento');
    }
    if (mov.type === 'ESTORNO_VENDA' && !can('pdv.cancelSale')) return deny('cancelar vendas');
  }
  if ((movDiff.changed.length || movDiff.removed.length) && actor.role !== 'ADMIN') {
    return deny('alterar movimentações de caixa');
  }
  const closingDiff = diffCollection(oldData.cashClosings, newData.cashClosings);
  if (closingDiff.added.length && !can('cash.close')) return deny('fechar o caixa');
  if ((closingDiff.changed.length || closingDiff.removed.length) && actor.role !== 'ADMIN') {
    return deny('alterar fechamentos de caixa');
  }

  // --- Produtos e estoque ---
  // Venda/cancelamento mexem no estoque dos produtos: nesses casos a
  // mudança de currentStock/stockBySize é consequência permitida.
  const saleTouched = salesDiff.added.length > 0
    || salesDiff.changed.some(({ before, after }) => before.status !== 'CANCELADA' && after.status === 'CANCELADA');
  const prodDiff = diffCollection(oldData.products, newData.products);
  if (prodDiff.added.length && !can('stock.create')) return deny('cadastrar produtos');
  if (prodDiff.removed.length && !can('stock.delete')) return deny('excluir produtos');
  for (const { before, after } of prodDiff.changed) {
    const stripStock = (p) => { const c = { ...p, beverage: p.beverage ? { ...p.beverage } : p.beverage }; delete c.currentStock; delete c.stockBySize; if (c.beverage) { delete c.beverage.coldStockUnits; delete c.beverage.emptyBottles; } return c; };
    if (stable(stripStock(before)) !== stable(stripStock(after))) {
      if (before.active !== false && after.active === false && stable({ ...stripStock(before), active: false }) === stable(stripStock(after))) {
        if (!can('stock.delete')) return deny('excluir produtos');
      } else if (!can('stock.edit')) {
        return deny('editar produtos');
      }
    } else if (!saleTouched && !can('stock.adjust') && !can('stock.entry') && !can('stock.exit')) {
      return deny('alterar o estoque');
    }
  }
  const stockMovDiff = diffCollection(oldData.stockMovements, newData.stockMovements);
  for (const mov of stockMovDiff.added) {
    const type = String(mov.movementType || '');
    if (type === 'SAIDA_VENDA' || type === 'CANCELAMENTO_VENDA') continue;
    if (type.startsWith('ENTRADA') && !can('stock.entry')) return deny('registrar entradas de estoque');
    if (type.startsWith('SAIDA') && !can('stock.exit')) return deny('registrar saídas de estoque');
    if (type === 'AJUSTE_INVENTARIO' && !can('stock.adjust')) return deny('realizar ajustes de estoque');
  }
  if ((stockMovDiff.changed.length || stockMovDiff.removed.length) && actor.role !== 'ADMIN') {
    return deny('alterar movimentações de estoque');
  }
  const purchDiff = diffCollection(oldData.purchases, newData.purchases);
  if (purchDiff.added.length && !can('stock.entry')) return deny('registrar entradas de mercadoria');
  if ((purchDiff.changed.length || purchDiff.removed.length) && actor.role !== 'ADMIN') {
    return deny('alterar entradas de mercadoria');
  }
  const suppDiff = diffCollection(oldData.suppliers, newData.suppliers);
  if ((suppDiff.added.length || suppDiff.changed.length || suppDiff.removed.length) && !can('stock.edit')) {
    return deny('alterar fornecedores');
  }

  // --- Comissões e logs: sem apagar/reescrever histórico ---
  const commDiff = diffCollection(oldData.sellerCommissions, newData.sellerCommissions);
  if ((commDiff.changed.length || commDiff.removed.length) && !can('reports.financial')) {
    return deny('alterar comissões');
  }
  const auditDiff = diffCollection(oldData.auditLogs, newData.auditLogs);
  if ((auditDiff.changed.length || auditDiff.removed.length) && actor.role !== 'ADMIN') {
    return deny('alterar logs de atividades');
  }

  // --- Catálogo Digital: configuração só Administrador; pedidos só mudam
  // de status/pagamento por quem tem permissão; núcleo do pedido é imutável
  // e pedido novo só nasce pelo endpoint público. ---
  const oldCatalog = oldData.catalog && typeof oldData.catalog === 'object' ? oldData.catalog : {};
  const newCatalog = newData.catalog && typeof newData.catalog === 'object' ? newData.catalog : {};
  const configOf = (c) => stable({ enabled: !!c.enabled, token: c.token || '', pickupLocations: c.pickupLocations || [], pix: c.pix || null });
  if (configOf(oldCatalog) !== configOf(newCatalog) && !can('catalog.configure')) {
    return deny('configurar o Catálogo Digital, o link, os locais de retirada ou o Pix da loja');
  }
  const ordersDiff = diffCollection(oldCatalog.orders, newCatalog.orders);
  if (ordersDiff.added.length && actor.role !== 'ADMIN') {
    return deny('criar pedidos do catálogo manualmente');
  }
  if (ordersDiff.removed.length && actor.role !== 'ADMIN') {
    return deny('excluir pedidos do catálogo');
  }
  const ORDER_CORE = ['number','customerName','customerPhone','pickupLocationId','items','total','createdAt','paymentOption','accessTokenHash','receipt'];
  const STATUS_FLOW = {
    AGUARDANDO_CONFIRMACAO: ['CONFIRMADO','EM_SEPARACAO','PRONTO_RETIRADA','RETIRADO','CANCELADO'],
    CONFIRMADO: ['EM_SEPARACAO','PRONTO_RETIRADA','RETIRADO','CANCELADO'],
    EM_SEPARACAO: ['PRONTO_RETIRADA','RETIRADO','CANCELADO'],
    PRONTO_RETIRADA: ['RETIRADO','CANCELADO'],
    RETIRADO: [], CANCELADO: [],
  };
  for (const { before, after } of ordersDiff.changed) {
    for (const field of ORDER_CORE) {
      if (stable(before[field] || null) !== stable(after[field] || null)) {
        return deny('alterar os dados ou o comprovante de um pedido do catálogo');
      }
    }
    if (before.status !== after.status) {
      if (!can('catalog.updateStatus') && after.status !== 'RETIRADO') {
        return deny('atualizar o status de pedidos do catálogo');
      }
      if (!(STATUS_FLOW[before.status] || []).includes(after.status)) {
        return 'Transição de status do pedido não permitida.';
      }
      if (after.status === 'RETIRADO' && after.paymentStatus !== 'PAGO') {
        return 'Pedido só pode ser retirado depois do pagamento registrado.';
      }
    }
    const finBefore = financialOf(before);
    const finAfter = financialOf(after);
    if (finBefore !== finAfter || before.paymentStatus !== after.paymentStatus) {
      // Aprovar/recusar/analisar/reembolsar Pix é de quem tem a permissão;
      // pagamento presencial na retirada é de quem vende no PDV.
      const isPixReview = (after.paymentOption || 'PRESENCIAL') === 'PIX'
        || ['COMPROVANTE_ENVIADO','PAGAMENTO_EM_ANALISE','PAGAMENTO_RECUSADO','REEMBOLSO'].includes(finAfter);
      if (isPixReview && !can('catalog.approvePayment')) {
        return deny('conferir, aprovar ou recusar pagamento Pix do catálogo');
      }
      if (!isPixReview && !can('pdv.sell')) return deny('registrar pagamento de pedidos do catálogo');
      if (finAfter === 'PAGAMENTO_APROVADO' || after.paymentStatus === 'PAGO') {
        const linkedSale = (Array.isArray(newData.sales) ? newData.sales : [])
          .find((x) => x && x.id === after.saleId && x.catalogOrderId === after.id && x.status === 'CONCLUIDA');
        if (!linkedSale) return 'Pagamento do pedido exige a venda registrada no financeiro.';
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Handlers — dados da loja (isolamento aplicado aqui)
// ---------------------------------------------------------------------------
async function handleGetState(req, res) {
  const auth = await requireLojaAuth(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error, code: auth.code });
  sendJson(res, 200, {
    ok: true,
    loja: publicLoja(auth.loja),
    data: auth.loja.data || null,
    dataRevision: auth.loja.dataRevision || 0,
  });
}

async function handleCheckState(req, res) {
  const payload = verifyToken(bearerToken(req));
  if (!payload?.lojaId) return sendJson(res, 401, { error: 'Token inválido ou expirado.' });
  // Sem baixar o documento inteiro quando o Supabase está configurado, a
  // revisão global serve de sinal de mudança; a conferência fina é no GET.
  const revisao = await readRevisionOnly();
  sendJson(res, 200, { ok: true, revisao });
}

async function handlePostState(req, res, body) {
  const auth = await requireLojaAuth(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error, code: auth.code });
  const data = sanitizeLojaData(body?.data);
  if (!data) {
    return sendJson(res, 400, { error: 'Corpo inválido: esperado { data }.' });
  }
  const clientRevision = Number(body?.dataRevision);
  const serverRevision = auth.loja.dataRevision || 0;
  if (Number.isFinite(clientRevision) && clientRevision < serverRevision) {
    return sendJson(res, 409, {
      error: 'revision_desatualizada',
      message: 'Os dados no servidor são mais recentes (outro aparelho salvou). Recarregando a versão do servidor.',
      data: auth.loja.data || null,
      dataRevision: serverRevision,
    });
  }
  const permissionError = validateStatePermissions(auth.loja, auth.payload, data);
  if (permissionError) {
    return sendJson(res, 403, {
      error: permissionError,
      code: 'SEM_PERMISSAO',
      data: auth.loja.data || null,
      dataRevision: serverRevision,
    });
  }
  auth.loja.data = data;
  auth.loja.dataRevision = serverRevision + 1;
  auth.loja.updatedAt = new Date().toISOString();
  await persist(auth.db);
  sendJson(res, 200, { ok: true, dataRevision: auth.loja.dataRevision });
}


// ---------------------------------------------------------------------------
// Catálogo Digital público — acesso exclusivo pelo token opaco do link.
// O cliente só vê produtos liberados e envia o próprio pedido: nenhum dado
// interno (custo, fornecedor, usuários, pedidos de terceiros) sai daqui.
// ---------------------------------------------------------------------------
const catalogRate = new Map(); // chave -> [timestamps]
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const hits = (catalogRate.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) { catalogRate.set(key, hits); return true; }
  hits.push(now);
  catalogRate.set(key, hits);
  if (catalogRate.size > 5000) catalogRate.clear();
  return false;
}
function clientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  return String(Array.isArray(fwd) ? fwd[0] : fwd || req.socket?.remoteAddress || 'sem-ip').split(',')[0].trim();
}
function findLojaByCatalogToken(db, token) {
  if (!token || typeof token !== 'string' || token.length < 24 || token.length > 128) return null;
  const given = crypto.createHash('sha256').update(token).digest();
  for (const loja of db.lojas) {
    const catalog = loja.data?.catalog;
    if (!catalog || catalog.enabled !== true || !catalog.token) continue;
    const stored = crypto.createHash('sha256').update(String(catalog.token)).digest();
    if (crypto.timingSafeEqual(given, stored)) return loja;
  }
  return null;
}
function catalogPickupLocations(loja) {
  const catalog = loja.data?.catalog || {};
  const configured = (Array.isArray(catalog.pickupLocations) ? catalog.pickupLocations : [])
    .filter((l) => l && l.active !== false && l.name);
  if (configured.length) {
    return configured.map((l) => ({
      id: String(l.id), name: String(l.name), address: String(l.address || ''),
      neighborhood: l.neighborhood || '', city: l.city || '', reference: l.reference || '',
    }));
  }
  const settings = loja.data?.settings || {};
  return [{
    id: 'loja_principal',
    name: settings.storeName || loja.nomeLoja,
    address: settings.address || '',
    neighborhood: '',
    city: settings.city || '',
    reference: '',
  }];
}
function publicCatalogProducts(loja) {
  const data = loja.data || {};
  const allowNegative = data.settings?.allowNegativeStock === true;
  return (Array.isArray(data.products) ? data.products : [])
    .filter((p) => p && p.active !== false && String(p.name || '').trim() && Number(p.salePrice) > 0)
    .map((p) => {
      const sizes = p.stockBySize && typeof p.stockBySize === 'object'
        ? Object.entries(p.stockBySize).map(([size, qty]) => ({ size, available: allowNegative || Number(qty) > 0 }))
        : [];
      const description = [p.notes, p.fragrance, p.model, p.color, p.volumeMl]
        .filter((x) => typeof x === 'string' && x.trim()).join(' · ').slice(0, 240);
      return {
        id: p.id,
        name: String(p.name),
        description,
        category: String(p.category || 'Outros'),
        price: Math.round(Number(p.salePrice) * 100) / 100,
        ...(typeof p.imageUrl === 'string' && /^https?:\/\//.test(p.imageUrl) ? { imageUrl: p.imageUrl } : {}),
        available: allowNegative || Number(p.currentStock) > 0,
        sizes,
        ...(p.beverage?.enabled ? { beverage: {
          unitsPerCase: Math.max(1, Math.floor(p.beverage.unitsPerCase || 1)),
          casePrice: Number(p.beverage.casePrice || p.salePrice * Math.max(1, Math.floor(p.beverage.unitsPerCase || 1))),
          coldUnitPrice: Number(p.beverage.coldUnitPrice || p.salePrice),
          coldCasePrice: Number(p.beverage.coldCasePrice || p.beverage.casePrice || p.salePrice * Math.max(1, Math.floor(p.beverage.unitsPerCase || 1))),
          returnable: !!p.beverage.returnable, depositValue: Number(p.beverage.depositValue || 0),
          coldAvailable: allowNegative || Number(p.beverage.coldStockUnits || 0) > 0,
          naturalAvailable: allowNegative || Number(p.currentStock) > Number(p.beverage.coldStockUnits || 0),
        }, segment: 'DEPOSITO_BEBIDAS' } : {}),
      };
    });
}

// --- Pix do catálogo: só dados cadastrados pela empresa, nunca inventados ---
function catalogPixConfig(loja) {
  const pix = loja.data?.catalog?.pix;
  if (!pix || typeof pix !== 'object') return null;
  const key = String(pix.key || '').trim().slice(0, 140);
  const beneficiary = String(pix.beneficiary || '').trim().slice(0, 80);
  if (!key || !beneficiary) return null;
  return {
    key,
    beneficiary,
    ...(pix.bank ? { bank: String(pix.bank).trim().slice(0, 60) } : {}),
    ...(pix.city ? { city: String(pix.city).trim().slice(0, 40) } : {}),
  };
}
function pixNormalize(value, max) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, '').trim().toUpperCase().slice(0, max);
}
function pixField(id, value) { return id + String(value.length).padStart(2, '0') + value; }
function pixCrc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
function buildPixPayload(config, amount, txid) {
  if (!config?.key || !(amount > 0)) return '';
  const cleanTxid = String(txid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const payload =
    pixField('00', '01') +
    pixField('26', pixField('00', 'br.gov.bcb.pix') + pixField('01', config.key)) +
    pixField('52', '0000') +
    pixField('53', '986') +
    pixField('54', Number(amount).toFixed(2)) +
    pixField('58', 'BR') +
    pixField('59', pixNormalize(config.beneficiary, 25) || 'LOJA') +
    pixField('60', pixNormalize(config.city, 15) || 'BRASIL') +
    pixField('62', pixField('05', cleanTxid)) +
    '6304';
  return payload + pixCrc16(payload);
}
// Comprovante Pix: JPG/PNG/PDF validados por tipo, tamanho e assinatura do
// arquivo. Fica dentro do pedido da empresa, sem URL pública: só usuários
// autorizados da loja leem (via estado autenticado) e o cliente só anexa
// com o token do próprio pedido.
const RECEIPT_MAX_BYTES = 1024 * 1024;
function validateReceiptInput(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'Comprovante inválido.' };
  const mime = String(raw.mime || '');
  const dataUrl = String(raw.dataUrl || '');
  const match = /^data:(image\/jpeg|image\/png|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match || match[1] !== mime) {
    return { error: 'Comprovante deve ser imagem JPG/PNG ou PDF.' };
  }
  let bytes;
  try { bytes = Buffer.from(match[2], 'base64'); } catch { return { error: 'Comprovante inválido.' }; }
  if (!bytes.length || bytes.length > RECEIPT_MAX_BYTES) {
    return { error: 'Comprovante muito grande. Envie imagem ou PDF de até 1 MB.' };
  }
  const signatureOk =
    (mime === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8) ||
    (mime === 'image/png' && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) ||
    (mime === 'application/pdf' && bytes.subarray(0, 4).toString('latin1') === '%PDF');
  if (!signatureOk) return { error: 'O arquivo enviado não é um JPG, PNG ou PDF válido.' };
  return {
    receipt: {
      id: 'rec_' + crypto.randomBytes(12).toString('hex'),
      fileName: String(raw.fileName || 'comprovante').replace(/[^\w.\- ]/g, '').slice(0, 80) || 'comprovante',
      mime,
      size: bytes.length,
      dataUrl,
      uploadedAt: new Date().toISOString(),
    },
  };
}

async function handlePublicCatalog(req, res, token) {
  if (rateLimited(`cat:${clientIp(req)}`, 60, 60_000)) {
    return sendJson(res, 429, { error: 'Muitas consultas seguidas. Aguarde um minuto e tente de novo.' });
  }
  const db = await ensureDatabaseLoaded();
  const loja = findLojaByCatalogToken(db, token);
  if (!loja || loja.status !== 'ATIVA') {
    return sendJson(res, 404, { error: 'Catálogo não encontrado ou desativado. Confira o link com a loja.' });
  }
  const settings = loja.data?.settings || {};
  sendJson(res, 200, {
    ok: true,
    store: {
      name: settings.storeName || loja.nomeLoja,
      ...(typeof settings.logoDataUrl === 'string' && settings.logoDataUrl.startsWith('data:image/')
        ? { logoDataUrl: settings.logoDataUrl } : {}),
      phone: settings.phone || '',
      whatsapp: settings.whatsapp || '',
    },
    pickupLocations: catalogPickupLocations(loja),
    segment: settings.segment || 'GERAL',
    defaultDeliveryFee: Number(settings.defaultDeliveryFee || 0),
    pix: catalogPixConfig(loja),
    products: publicCatalogProducts(loja),
  });
}
async function handlePublicCatalogOrder(req, res, token, body) {
  const ip = clientIp(req);
  if (rateLimited(`ord:${ip}`, 10, 10 * 60_000)) {
    return sendJson(res, 429, { error: 'Muitos pedidos seguidos deste aparelho. Aguarde alguns minutos ou fale com a loja.' });
  }
  const db = await ensureDatabaseLoaded();
  const loja = findLojaByCatalogToken(db, token);
  if (!loja || loja.status !== 'ATIVA') {
    return sendJson(res, 404, { error: 'Catálogo não encontrado ou desativado. Confira o link com a loja.' });
  }
  if (body?.website) return sendJson(res, 400, { error: 'Pedido inválido.' }); // honeypot anti-spam
  const customerName = String(body?.customerName || '').trim().slice(0, 80);
  const customerPhone = String(body?.customerPhone || '').replace(/\D/g, '');
  const notes = String(body?.notes || '').trim().slice(0, 500);
  const pickupReference = String(body?.pickupReference || '').trim().slice(0, 200);
  const clientOrderKey = String(body?.clientOrderKey || '').trim().slice(0, 80);
  if (customerName.length < 2) return sendJson(res, 400, { error: 'Informe o seu nome.' });
  if (customerPhone.length < 10 || customerPhone.length > 15) {
    return sendJson(res, 400, { error: 'Informe um telefone/WhatsApp válido com DDD.' });
  }
  if (rateLimited(`ordtel:${customerPhone}`, 5, 10 * 60_000)) {
    return sendJson(res, 429, { error: 'Muitos pedidos seguidos para este telefone. Aguarde alguns minutos.' });
  }
  const locations = catalogPickupLocations(loja);
  const location = locations.find((l) => l.id === String(body?.pickupLocationId || ''));
  if (!location) return sendJson(res, 400, { error: 'Escolha uma loja de retirada válida.' });
  const fulfillment = body?.fulfillment === 'ENTREGA' ? 'ENTREGA' : 'RETIRADA';
  const deliveryAddress = String(body?.deliveryAddress || '').trim().slice(0, 240);
  if (fulfillment === 'ENTREGA' && deliveryAddress.length < 8) return sendJson(res, 400, { error: 'Informe o endereço de entrega.' });
  const paymentOption = body?.paymentOption === 'PIX' ? 'PIX' : 'PRESENCIAL';
  const pixConfig = catalogPixConfig(loja);
  if (paymentOption === 'PIX' && !pixConfig) {
    return sendJson(res, 400, { error: 'Pagamento Pix indisponível nesta loja. Escolha pagamento presencial na loja.' });
  }
  let receipt = null;
  if (body?.receipt) {
    if (paymentOption !== 'PIX') {
      return sendJson(res, 400, { error: 'Comprovante só pode ser anexado em pedido pago via Pix.' });
    }
    const validated = validateReceiptInput(body.receipt);
    if (validated.error) return sendJson(res, 400, { error: validated.error });
    receipt = validated.receipt;
  }

  const data = loja.data && typeof loja.data === 'object' ? loja.data : {};
  if (!data.catalog || typeof data.catalog !== 'object') data.catalog = { enabled: true, token, pickupLocations: [], orders: [], nextOrderNumber: 1 };
  if (!Array.isArray(data.catalog.orders)) data.catalog.orders = [];
  // Reenvio do mesmo aparelho (duplo toque) devolve o mesmo pedido.
  if (clientOrderKey) {
    const existing = data.catalog.orders.find((o) => o && o.clientOrderKey === clientOrderKey);
    if (existing) return sendJson(res, 200, { ok: true, order: publicOrderConfirmation(existing) });
  }
  const rawItems = Array.isArray(body?.items) ? body.items : [];
  if (!rawItems.length || rawItems.length > 50) {
    return sendJson(res, 400, { error: 'Adicione pelo menos um produto ao pedido.' });
  }
  const allowNegative = data.settings?.allowNegativeStock === true;
  const products = new Map((Array.isArray(data.products) ? data.products : []).map((p) => [p.id, p]));
  const merged = new Map();
  for (const raw of rawItems) {
    const productId = String(raw?.productId || '');
    const size = raw?.size ? String(raw.size).slice(0, 10) : undefined;
    const quantity = Math.floor(Number(raw?.quantity));
    if (!productId || !Number.isFinite(quantity) || quantity < 1 || quantity > 99) {
      return sendJson(res, 400, { error: 'Quantidade inválida em um dos itens.' });
    }
    const beverageMode = raw?.beverageMode === 'CAIXA' ? 'CAIXA' : 'UNIDADE';
    const temperature = raw?.temperature === 'GELADA' ? 'GELADA' : 'NATURAL';
    const key = `${productId}|${size || ''}|${beverageMode}|${temperature}`;
    const prev = merged.get(key);
    merged.set(key, { productId, size, beverageMode, temperature, quantity: (prev?.quantity || 0) + quantity });
  }
  const items = [];
  let total = 0;
  let depositTotal = 0;
  for (const { productId, size, quantity, beverageMode, temperature } of merged.values()) {
    const prod = products.get(productId);
    if (!prod || prod.active === false || !(Number(prod.salePrice) > 0)) {
      return sendJson(res, 400, { error: 'Um dos produtos não está mais disponível no catálogo. Atualize a página e tente de novo.' });
    }
    if (prod.stockBySize && typeof prod.stockBySize === 'object' && Object.keys(prod.stockBySize).length) {
      if (!size || !(size in prod.stockBySize)) {
        return sendJson(res, 400, { error: `Escolha a numeração de "${prod.name}".` });
      }
      if (!allowNegative && Number(prod.stockBySize[size]) < quantity) {
        return sendJson(res, 400, { error: `Sem estoque suficiente do tamanho ${size} de "${prod.name}".` });
      }
    }
    const bev = prod.beverage?.enabled ? prod.beverage : null;
    const unitsPerCase = bev ? Math.max(1, Math.floor(bev.unitsPerCase || 1)) : 1;
    const stockUnits = bev && beverageMode === 'CAIXA' ? quantity * unitsPerCase : quantity;
    if (!allowNegative && Number(prod.currentStock) < stockUnits) {
      return sendJson(res, 400, { error: `Sem estoque suficiente de "${prod.name}".` });
    }
    if (bev && !allowNegative) {
      const cold = Math.min(Number(prod.currentStock)||0, Math.max(0, Number(bev.coldStockUnits)||0));
      const avail = temperature === 'GELADA' ? cold : Math.max(0, (Number(prod.currentStock)||0) - cold);
      if (avail < stockUnits) return sendJson(res, 400, { error: `Sem estoque ${temperature === 'GELADA' ? 'gelado' : 'natural'} suficiente de "${prod.name}".` });
    }
    let unitPrice = Number(prod.salePrice);
    if (bev) unitPrice = beverageMode === 'CAIXA'
      ? Number(temperature === 'GELADA' ? (bev.coldCasePrice ?? bev.casePrice ?? prod.salePrice*unitsPerCase) : (bev.casePrice ?? prod.salePrice*unitsPerCase))
      : Number(temperature === 'GELADA' ? (bev.coldUnitPrice ?? prod.salePrice) : prod.salePrice);
    unitPrice = Math.round(unitPrice * 100) / 100;
    const depositAmount = bev?.returnable ? Math.round(stockUnits * Number(bev.depositValue || 0) * 100) / 100 : 0;
    depositTotal = Math.round((depositTotal + depositAmount) * 100) / 100;
    const lineTotal = Math.round((unitPrice * quantity + depositAmount) * 100) / 100;
    total = Math.round((total + lineTotal) * 100) / 100;
    items.push({
      productId: prod.id, productName: String(prod.name), code: prod.code || '',
      category: String(prod.category || ''), ...(size ? { size } : {}),
      ...(prod.color ? { color: String(prod.color) } : {}),
      unitPrice, quantity, total: lineTotal,
      ...(bev ? { beverageMode, temperature, unitsPerCase, stockUnits, depositAmount } : {}),
    });
  }
  const deliveryFee = fulfillment === 'ENTREGA' ? Math.round(Number(data.settings?.defaultDeliveryFee || 0) * 100) / 100 : 0;
  total = Math.round((total + deliveryFee) * 100) / 100;
  const accessToken = crypto.randomBytes(24).toString('hex');
  const seq = Number(data.catalog.nextOrderNumber) > 0 ? Number(data.catalog.nextOrderNumber) : data.catalog.orders.length + 1;
  data.catalog.nextOrderNumber = seq + 1;
  const now = new Date().toISOString();
  const order = {
    id: 'ord_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
    number: 'PED-' + String(seq).padStart(4, '0'),
    customerName, customerPhone, ...(notes ? { notes } : {}),
    pickupLocationId: location.id,
    pickupLocationName: location.name,
    pickupAddress: [location.address, location.neighborhood, location.city].filter(Boolean).join(' - '),
    ...(pickupReference ? { pickupReference } : {}),
    items, total, fulfillment, ...(fulfillment==='ENTREGA' ? { deliveryAddress, deliveryFee } : {}), ...(depositTotal ? { depositTotal } : {}),
    status: 'AGUARDANDO_CONFIRMACAO',
    paymentStatus: 'PENDENTE',
    paymentOption,
    financialStatus: receipt ? 'COMPROVANTE_ENVIADO' : 'AGUARDANDO_PAGAMENTO',
    ...(receipt ? { receipt } : {}),
    accessTokenHash: crypto.createHash('sha256').update(accessToken).digest('hex'),
    financialHistory: [{
      status: receipt ? 'COMPROVANTE_ENVIADO' : 'AGUARDANDO_PAGAMENTO',
      at: now, by: 'Cliente (catálogo)',
    }],
    ...(clientOrderKey ? { clientOrderKey } : {}),
    createdAt: now, updatedAt: now,
    statusHistory: [{ status: 'AGUARDANDO_CONFIRMACAO', at: now, by: 'Cliente (catálogo)' }],
  };
  data.catalog.orders.unshift(order);
  loja.data = data;
  loja.dataRevision = (loja.dataRevision || 0) + 1;
  loja.updatedAt = now;
  await persist(db);
  sendJson(res, 201, { ok: true, order: publicOrderConfirmation(order, loja, accessToken) });
}
function publicOrderConfirmation(order, loja, accessToken) {
  const pixConfig = loja && order.paymentOption === 'PIX' ? catalogPixConfig(loja) : null;
  return {
    number: order.number,
    customerName: order.customerName,
    pickupLocationName: order.pickupLocationName,
    pickupAddress: order.pickupAddress || '',
    items: (order.items || []).map((i) => ({
      productName: i.productName, ...(i.size ? { size: i.size } : {}),
      quantity: i.quantity, unitPrice: i.unitPrice, total: i.total,
    })),
    total: order.total,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentOption: order.paymentOption || 'PRESENCIAL',
    financialStatus: financialOf(order),
    hasReceipt: !!order.receipt,
    ...(accessToken ? { orderId: order.id, accessToken } : {}),
    pix: pixConfig ? {
      key: pixConfig.key,
      beneficiary: pixConfig.beneficiary,
      ...(pixConfig.bank ? { bank: pixConfig.bank } : {}),
      payload: buildPixPayload(pixConfig, order.total, order.number),
    } : null,
    createdAt: order.createdAt,
  };
}

// Anexar/substituir comprovante depois do envio, só com o token do próprio
// pedido e enquanto o pagamento não foi aprovado. O cliente nunca altera
// status financeiro além de "comprovante enviado".
async function handlePublicCatalogReceipt(req, res, token, orderId, body) {
  if (rateLimited(`rec:${clientIp(req)}`, 10, 10 * 60_000)) {
    return sendJson(res, 429, { error: 'Muitos envios seguidos. Aguarde alguns minutos.' });
  }
  const db = await ensureDatabaseLoaded();
  const loja = findLojaByCatalogToken(db, token);
  if (!loja || loja.status !== 'ATIVA') {
    return sendJson(res, 404, { error: 'Catálogo não encontrado ou desativado. Confira o link com a loja.' });
  }
  const orders = Array.isArray(loja.data?.catalog?.orders) ? loja.data.catalog.orders : [];
  const order = orders.find((o) => o && o.id === orderId);
  const given = crypto.createHash('sha256').update(String(body?.accessToken || '')).digest();
  const stored = Buffer.from(String(order?.accessTokenHash || ''), 'hex');
  if (!order || stored.length !== given.length || !crypto.timingSafeEqual(given, stored)) {
    return sendJson(res, 404, { error: 'Pedido não encontrado.' });
  }
  if (order.paymentOption !== 'PIX') {
    return sendJson(res, 400, { error: 'Este pedido é de pagamento presencial na loja.' });
  }
  if (order.paymentStatus === 'PAGO' || order.status === 'CANCELADO'
    || !['AGUARDANDO_PAGAMENTO','COMPROVANTE_ENVIADO','PAGAMENTO_EM_ANALISE','PAGAMENTO_RECUSADO'].includes(financialOf(order))) {
    return sendJson(res, 400, { error: 'Este pedido não está aguardando comprovante.' });
  }
  const validated = validateReceiptInput(body?.receipt);
  if (validated.error) return sendJson(res, 400, { error: validated.error });
  const now = new Date().toISOString();
  order.receipt = validated.receipt;
  order.financialStatus = 'COMPROVANTE_ENVIADO';
  order.financialHistory = [...(order.financialHistory || []),
    { status: 'COMPROVANTE_ENVIADO', at: now, by: 'Cliente (catálogo)' }];
  order.updatedAt = now;
  loja.dataRevision = (loja.dataRevision || 0) + 1;
  loja.updatedAt = now;
  await persist(db);
  sendJson(res, 200, { ok: true, order: publicOrderConfirmation(order, loja) });
}

// ---------------------------------------------------------------------------
// Handlers — Painel Master
// ---------------------------------------------------------------------------
async function handleMasterLojas(req, res) {
  const auth = await requireMasterAuth(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error });
  const lojas = auth.db.lojas.map((loja) => {
    const data = loja.data && typeof loja.data === 'object' ? loja.data : {};
    const recoveryValido = loja.recoveryCode && Date.now() < Number(loja.recoveryExpiresAt || 0);
    return {
      ...publicLoja(loja),
      produtos: Array.isArray(data.products) ? data.products.length : 0,
      vendas: Array.isArray(data.sales) ? data.sales.length : 0,
      vendedores: Array.isArray(data.sellers) ? data.sellers.length : 0,
      codigoRecuperacao: recoveryValido ? loja.recoveryCode : '',
      codigoRecuperacaoExpiraEm: recoveryValido ? new Date(loja.recoveryExpiresAt).toISOString() : null,
      updatedAt: loja.updatedAt || null,
    };
  });
  sendJson(res, 200, { ok: true, lojas, backend: getDatabaseBackendInfo() });
}

async function handleMasterLojaStatus(req, res, body, lojaId) {
  const auth = await requireMasterAuth(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error });
  const status = String(body?.status || '');
  if (!['ATIVA', 'DESATIVADA'].includes(status)) {
    return sendJson(res, 400, { error: 'Status inválido. Use ATIVA ou DESATIVADA.' });
  }
  const loja = auth.db.lojas.find((l) => l.id === lojaId);
  if (!loja) return sendJson(res, 404, { error: 'Loja não encontrada.' });
  loja.status = status;
  if (status === 'DESATIVADA') {
    // Derruba sessões abertas da loja.
    loja.tokenVersion = (loja.tokenVersion || 0) + 1;
  }
  loja.statusUpdatedAt = new Date().toISOString();
  await persist(auth.db);
  sendJson(res, 200, { ok: true, loja: publicLoja(loja) });
}

// ---------------------------------------------------------------------------
// Módulo fiscal NFC-e (65) / NF-e (55) — foco NFC-e SEFAZ-PE; NF-e preparada.
// Config, documentos, logs e segredos cifrados vivem em loja.fiscal /
// loja.fiscalSecrets, FORA do `data` sincronizável: o frontend não grava
// documento fiscal pelo POST /state e nunca recebe segredo de volta.
// ---------------------------------------------------------------------------
function fiscalOf(loja) {
  if (!loja.fiscal || typeof loja.fiscal !== 'object') {
    loja.fiscal = { config: defaultFiscalConfig(), documents: [], logs: [] };
  }
  if (!Array.isArray(loja.fiscal.documents)) loja.fiscal.documents = [];
  if (!Array.isArray(loja.fiscal.logs)) loja.fiscal.logs = [];
  loja.fiscal.config = sanitizeFiscalConfig(loja.fiscal.config, loja.fiscal.config);
  return loja.fiscal;
}
function fiscalLog(loja, actor, action, details, documentId) {
  const fiscal = fiscalOf(loja);
  fiscal.logs.unshift({
    id: 'flog_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    at: new Date().toISOString(), actorId: actor?.id || '', actorName: actor?.name || '',
    action, details: String(details || '').slice(0, 500), documentId: documentId || null,
  });
  fiscal.logs = fiscal.logs.slice(0, 500);
}
async function requireFiscal(req, res, permissionKey) {
  const auth = await requireLojaAuth(req);
  if (auth.error) { sendJson(res, 401, { error: auth.error, code: auth.code }); return null; }
  const actor = resolveActor(auth.loja, auth.payload);
  if (!actor) { sendJson(res, 403, { error: 'Usuário da sessão não encontrado no cadastro da loja.' }); return null; }
  if (permissionKey && !actor.owner && !effectivePermission(actor.subject, permissionKey)) {
    sendJson(res, 403, { error: 'Você não tem permissão para esta operação fiscal.', code: 'SEM_PERMISSAO' });
    return null;
  }
  return { ...auth, actor };
}
function publicFiscalDocument(doc, { withXml = false } = {}) {
  const { xml, payload, ...rest } = doc;
  return { ...rest, hasXml: !!xml, ...(withXml ? { xml: xml || null } : {}) };
}

async function handleFiscalStatus(req, res) {
  const ctx = await requireFiscal(req, res, 'fiscal.view');
  if (!ctx) return;
  const fiscal = fiscalOf(ctx.loja);
  const counts = {};
  for (const d of fiscal.documents) counts[d.status] = (counts[d.status] || 0) + 1;
  sendJson(res, 200, {
    ok: true, config: fiscal.config, readiness: fiscalReadiness(fiscal.config),
    secretsEncryptionConfigured: fiscalSecretsConfigured(),
    mockProvider: process.env.FISCAL_PROVIDER_MOCK === '1',
    counts, logs: fiscal.logs.slice(0, 50),
  });
}

async function handleFiscalConfig(req, res, body) {
  const ctx = await requireFiscal(req, res, 'admin.fiscalSettings');
  if (!ctx) return;
  const fiscal = fiscalOf(ctx.loja);
  const before = fiscal.config;
  fiscal.config = sanitizeFiscalConfig(body?.config, before);
  // Numeração nunca volta atrás depois de documento emitido na série.
  for (const [field, model] of [['proximoNumeroNfce', 65], ['proximoNumeroNfe', 55]]) {
    const maxUsed = fiscal.documents.filter((d) => d.model === model).reduce((m, d) => Math.max(m, d.number || 0), 0);
    if (fiscal.config[field] <= maxUsed) fiscal.config[field] = maxUsed + 1;
  }
  fiscalLog(ctx.loja, ctx.actor, 'CONFIG', `Configuração fiscal atualizada (ambiente ${fiscal.config.ambiente}, UF ${fiscal.config.uf}, módulo ${fiscal.config.enabled ? 'ativado' : 'desativado'}).`);
  await persist(ctx.db);
  sendJson(res, 200, { ok: true, config: fiscal.config, readiness: fiscalReadiness(fiscal.config) });
}

// Segredos: certificado A1 (.pfx base64) + senha, CSC/idCSC, token do
// provedor. Guardados cifrados; a resposta só confirma presença.
async function handleFiscalSecrets(req, res, body) {
  const ctx = await requireFiscal(req, res, 'admin.fiscalSettings');
  if (!ctx) return;
  if (!fiscalSecretsConfigured()) {
    return sendJson(res, 503, { error: 'FISCAL_SECRET_KEY não configurada no servidor (Vercel → Environment Variables). Sem ela nenhum segredo fiscal é guardado.' });
  }
  const fiscal = fiscalOf(ctx.loja);
  if (!ctx.loja.fiscalSecrets || typeof ctx.loja.fiscalSecrets !== 'object') ctx.loja.fiscalSecrets = {};
  const secrets = ctx.loja.fiscalSecrets;
  try {
    if (body?.certificatePfxBase64) {
      const b64 = String(body.certificatePfxBase64).replace(/^data:[^,]+,/, '');
      if (b64.length > 200000 || !/^[A-Za-z0-9+/=]+$/.test(b64)) {
        return sendJson(res, 400, { error: 'Certificado A1 inválido: envie o arquivo .pfx da empresa.' });
      }
      if (!body.certificatePassword) return sendJson(res, 400, { error: 'Informe a senha do certificado A1.' });
      secrets.certificatePfx = encryptSecret(b64);
      secrets.certificatePassword = encryptSecret(String(body.certificatePassword));
      fiscal.config.hasCertificate = true;
      fiscal.config.certificateExpiresAt = body.certificateExpiresAt || null;
      fiscal.config.certificateSubject = String(body.certificateSubject || '').slice(0, 200);
      fiscalLog(ctx.loja, ctx.actor, 'CERTIFICADO', 'Certificado digital A1 atualizado (guardado cifrado no servidor).');
    }
    if (body?.csc) {
      secrets.csc = encryptSecret(String(body.csc));
      fiscal.config.hasCsc = true;
      fiscal.config.cscId = String(body.cscId || fiscal.config.cscId || '').slice(0, 20);
      fiscalLog(ctx.loja, ctx.actor, 'CSC', 'CSC da NFC-e atualizado (guardado cifrado no servidor).');
    }
    if (body?.providerToken) {
      secrets.providerToken = encryptSecret(String(body.providerToken));
      fiscal.config.hasProviderToken = true;
      fiscalLog(ctx.loja, ctx.actor, 'PROVEDOR', 'Token do provedor fiscal atualizado (guardado cifrado no servidor).');
    }
  } catch (err) {
    return sendJson(res, 503, { error: err.message });
  }
  await persist(ctx.db);
  sendJson(res, 200, { ok: true, config: fiscal.config, readiness: fiscalReadiness(fiscal.config) });
}

async function transmitFiscalDocument(ctx, doc) {
  const fiscal = fiscalOf(ctx.loja);
  const config = fiscal.config;
  doc.attempts = (doc.attempts || 0) + 1;
  doc.lastAttemptAt = new Date().toISOString();
  try {
    const result = await providerRequest(config, ctx.loja.fiscalSecrets || {},
      doc.model === 65 ? '/nfce' : '/nfe', { body: { ...doc.payload, idempotencyKey: doc.idempotencyKey } });
    const interpreted = interpretProviderResult(result);
    doc.status = interpreted.status;
    doc.cStat = interpreted.cStat;
    doc.xMotivo = interpreted.xMotivo;
    doc.mock = !!result.mock;
    if (interpreted.status === 'AUTORIZADA') {
      doc.accessKey = onlyDigits(result.chaveAcesso);
      doc.protocol = String(result.protocolo);
      doc.xml = typeof result.xml === 'string' ? result.xml.slice(0, 2000000) : null;
      doc.qrCodeUrl = result.qrCodeUrl || result.qrcode || null;
      doc.danfeUrl = result.danfeUrl || null;
      doc.authorizedAt = new Date().toISOString();
      doc.contingency = false;
    }
    fiscalLog(ctx.loja, ctx.actor, 'EMISSAO',
      `${doc.model === 65 ? 'NFC-e' : 'NF-e'} série ${doc.series} nº ${doc.number}: ${doc.status} (cStat ${doc.cStat ?? '-'} — ${doc.xMotivo})${doc.mock ? ' [MOCK homologação, sem valor fiscal]' : ''}`, doc.id);
  } catch (err) {
    if (err.code === 'PROVIDER_UNREACHABLE' && config.contingencyEnabled && doc.model === 65) {
      doc.status = 'CONTINGENCIA';
      doc.contingency = true;
      doc.xMotivo = 'Sem comunicação com provedor/SEFAZ — emitida em contingência off-line (tpEmis=9). Transmitir assim que a conexão voltar.';
      doc.payload = { ...doc.payload, tipoEmissao: 9 };
      fiscalLog(ctx.loja, ctx.actor, 'CONTINGENCIA', `NFC-e nº ${doc.number} em contingência: ${err.message}`, doc.id);
    } else {
      doc.status = 'PENDENTE';
      doc.xMotivo = err.message;
      fiscalLog(ctx.loja, ctx.actor, 'EMISSAO_FALHA', `${doc.model === 65 ? 'NFC-e' : 'NF-e'} nº ${doc.number} pendente: ${err.message}`, doc.id);
    }
  }
  return doc;
}

async function handleFiscalEmit(req, res, body) {
  const ctx = await requireFiscal(req, res, 'fiscal.emit');
  if (!ctx) return;
  const fiscal = fiscalOf(ctx.loja);
  const config = fiscal.config;
  const model = Number(body?.model) === 55 ? 55 : 65;
  if (!config.enabled) return sendJson(res, 400, { error: 'Módulo fiscal desativado. Ative em Configurações → Fiscal/Tributário.' });
  const readiness = fiscalReadiness(config);
  if (!readiness.ready && process.env.FISCAL_PROVIDER_MOCK !== '1') {
    return sendJson(res, 400, { error: 'Configuração fiscal incompleta: ' + readiness.missing.join(' '), missing: readiness.missing });
  }
  const saleId = String(body?.saleId || '');
  const data = ctx.loja.data && typeof ctx.loja.data === 'object' ? ctx.loja.data : {};
  const sale = (Array.isArray(data.sales) ? data.sales : []).find((s) => s && s.id === saleId);
  if (!sale) return sendJson(res, 404, { error: 'Venda não encontrada no servidor. Aguarde a sincronização do PDV e tente de novo.' });
  if (sale.status === 'CANCELADA') return sendJson(res, 400, { error: 'Venda cancelada não emite documento fiscal.' });

  // Idempotência: mesma venda + modelo nunca gera dois documentos vivos.
  const key = idempotencyKey(ctx.loja.id, sale.id, model);
  const existing = fiscal.documents.find((d) => d.idempotencyKey === key && !['REJEITADA', 'DENEGADA'].includes(d.status));
  if (existing) {
    if (existing.status === 'PENDENTE' || existing.status === 'CONTINGENCIA') {
      await transmitFiscalDocument(ctx, existing);
      await persist(ctx.db);
    }
    return sendJson(res, 200, { ok: true, document: publicFiscalDocument(existing), deduplicated: true });
  }

  const productsById = new Map((Array.isArray(data.products) ? data.products : []).map((p) => [p.id, p]));
  const series = model === 65 ? config.serieNfce : config.serieNfe;
  const number = model === 65 ? config.proximoNumeroNfce : config.proximoNumeroNfe;
  const { payload, errors } = buildFiscalPayload({ sale, productsById, config, model, numero: number, serie: series });
  if (errors.length) {
    return sendJson(res, 422, { error: 'Dados fiscais incompletos/inválidos — nada foi transmitido.', errors });
  }
  const doc = {
    id: 'fdoc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    idempotencyKey: key, model, series, number,
    saleId: sale.id, saleNumber: sale.saleNumber, cashRegisterId: sale.cashRegisterId || null,
    operatorId: ctx.actor.id, operatorName: ctx.actor.name,
    customerName: sale.customerName || '', customerDocument: onlyDigits(sale.customerDocument) || '',
    total: sale.total, taxTotal: payload.totais.valorTributos,
    ambiente: config.ambiente, uf: config.uf,
    status: 'PENDENTE', cStat: null, xMotivo: '', accessKey: null, protocol: null,
    xml: null, qrCodeUrl: null, danfeUrl: null, contingency: false, mock: false,
    attempts: 0, payload, createdAt: new Date().toISOString(), authorizedAt: null,
    cancelledAt: null, cancelReason: null, cancelProtocol: null,
  };
  fiscal.documents.unshift(doc);
  if (model === 65) config.proximoNumeroNfce = number + 1; else config.proximoNumeroNfe = number + 1;
  await transmitFiscalDocument(ctx, doc);
  await persist(ctx.db);
  sendJson(res, 200, { ok: true, document: publicFiscalDocument(doc) });
}

async function handleFiscalDocuments(req, res, url) {
  const ctx = await requireFiscal(req, res, 'fiscal.view');
  if (!ctx) return;
  const fiscal = fiscalOf(ctx.loja);
  const q = url.searchParams;
  let docs = fiscal.documents;
  if (q.get('status')) docs = docs.filter((d) => d.status === q.get('status'));
  if (q.get('model')) docs = docs.filter((d) => d.model === Number(q.get('model')));
  if (q.get('operator')) docs = docs.filter((d) => (d.operatorName || '').toLowerCase().includes(q.get('operator').toLowerCase()));
  if (q.get('from')) docs = docs.filter((d) => d.createdAt >= q.get('from'));
  if (q.get('to')) docs = docs.filter((d) => d.createdAt <= q.get('to') + 'T23:59:59');
  if (q.get('search')) {
    const term = q.get('search').toLowerCase();
    docs = docs.filter((d) => String(d.number).includes(term) || (d.accessKey || '').includes(term)
      || String(d.saleNumber).includes(term) || (d.customerName || '').toLowerCase().includes(term));
  }
  sendJson(res, 200, { ok: true, documents: docs.slice(0, 300).map((d) => publicFiscalDocument(d)) });
}

async function handleFiscalDocumentAction(req, res, body, documentId, action) {
  const permission = action === 'cancel' ? 'fiscal.cancel' : action === 'xml' ? 'fiscal.view' : 'fiscal.emit';
  const ctx = await requireFiscal(req, res, permission);
  if (!ctx) return;
  const fiscal = fiscalOf(ctx.loja);
  const doc = fiscal.documents.find((d) => d.id === documentId);
  if (!doc) return sendJson(res, 404, { error: 'Documento fiscal não encontrado nesta empresa.' });

  if (action === 'xml') {
    if (!doc.xml) return sendJson(res, 404, { error: 'XML ainda não disponível (documento não autorizado).' });
    return sendJson(res, 200, { ok: true, document: publicFiscalDocument(doc, { withXml: true }) });
  }
  if (action === 'reprocess') {
    if (!['PENDENTE', 'CONTINGENCIA', 'REJEITADA'].includes(doc.status)) {
      return sendJson(res, 400, { error: `Documento ${doc.status} não pode ser reprocessado.` });
    }
    await transmitFiscalDocument(ctx, doc);
    await persist(ctx.db);
    return sendJson(res, 200, { ok: true, document: publicFiscalDocument(doc) });
  }
  if (action === 'consult') {
    if (!doc.accessKey) return sendJson(res, 400, { error: 'Documento sem chave de acesso para consultar.' });
    try {
      const result = await providerRequest(fiscal.config, ctx.loja.fiscalSecrets || {},
        `/consultar/${doc.accessKey}`, { method: 'GET' });
      fiscalLog(ctx.loja, ctx.actor, 'CONSULTA', `Consulta ${doc.accessKey}: cStat ${result.cStat ?? '-'} — ${result.xMotivo || ''}`, doc.id);
      await persist(ctx.db);
      return sendJson(res, 200, { ok: true, result: { cStat: result.cStat ?? null, xMotivo: result.xMotivo || '', mock: !!result.mock }, document: publicFiscalDocument(doc) });
    } catch (err) {
      return sendJson(res, 502, { error: err.message });
    }
  }
  if (action === 'cancel') {
    if (doc.status !== 'AUTORIZADA') return sendJson(res, 400, { error: 'Só documento autorizado pode ser cancelado.' });
    const reason = String(body?.reason || '').trim();
    if (reason.length < 15) return sendJson(res, 400, { error: 'Motivo do cancelamento deve ter no mínimo 15 caracteres (regra SEFAZ).' });
    const deadline = cancelDeadline(doc, fiscal.config);
    if (Date.now() > deadline.getTime()) {
      return sendJson(res, 400, { error: `Prazo de cancelamento encerrado em ${deadline.toLocaleString('pt-BR')} (regra configurada/SEFAZ-${fiscal.config.uf}).` });
    }
    try {
      const result = await providerRequest(fiscal.config, ctx.loja.fiscalSecrets || {}, '/cancelar', {
        body: { chaveAcesso: doc.accessKey, protocolo: doc.protocol, justificativa: reason, modelo: doc.model },
      });
      const cStat = Number(result.cStat);
      if (![135, 136, 155].includes(cStat)) {
        fiscalLog(ctx.loja, ctx.actor, 'CANCELAMENTO_RECUSADO', `cStat ${cStat} — ${result.xMotivo || ''}`, doc.id);
        await persist(ctx.db);
        return sendJson(res, 422, { error: `Cancelamento recusado pela SEFAZ/provedor (cStat ${cStat}): ${result.xMotivo || ''}` });
      }
      doc.status = 'CANCELADA';
      doc.cancelledAt = new Date().toISOString();
      doc.cancelReason = reason;
      doc.cancelProtocol = result.protocolo ? String(result.protocolo) : null;
      fiscalLog(ctx.loja, ctx.actor, 'CANCELAMENTO', `${doc.model === 65 ? 'NFC-e' : 'NF-e'} nº ${doc.number} cancelada: ${reason}`, doc.id);
      await persist(ctx.db);
      return sendJson(res, 200, { ok: true, document: publicFiscalDocument(doc) });
    } catch (err) {
      return sendJson(res, 502, { error: err.message });
    }
  }
  return sendJson(res, 404, { error: 'Ação fiscal não encontrada.' });
}

// ---------------------------------------------------------------------------
// Entrypoint (função serverless da Vercel — Node ESM, sem build)
// ---------------------------------------------------------------------------
export default async function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }
  try {
    const url = new URL(req.url, 'http://localhost');
    const routeParam = url.searchParams.get('__route');
    let pathname = routeParam
      ? routeParam.replace(/\/$/, '') || '/'
      : url.pathname.replace(/\/$/, '') || '/';
    if (pathname.startsWith('/api')) pathname = pathname.slice(4) || '/';
    const body = req.method === 'POST' ? await readBody(req) : {};

    if (req.method === 'GET' && pathname === '/health') return await handleHealth(req, res);
    if (req.method === 'GET' && pathname === '/auth/master-status') return await handleMasterStatus(req, res);
    if (req.method === 'POST' && pathname === '/auth/setup-master') return await handleSetupMaster(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/master-login') return await handleMasterLogin(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/master-change-password') return await handleMasterChangePassword(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/register') return await handleRegister(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/login') return await handleLogin(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/request-recovery') return await handleRequestRecovery(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/reset-password') return await handleResetPassword(req, res, body);
    if (req.method === 'GET' && pathname === '/state') return await handleGetState(req, res);
    if (req.method === 'GET' && pathname === '/state/check') return await handleCheckState(req, res);
    if (req.method === 'POST' && pathname === '/state') return await handlePostState(req, res, body);
    const catalogMatch = /^\/catalogo\/([^/]+)$/.exec(pathname);
    if (req.method === 'GET' && catalogMatch) return await handlePublicCatalog(req, res, decodeURIComponent(catalogMatch[1]));
    const catalogOrderMatch = /^\/catalogo\/([^/]+)\/pedidos$/.exec(pathname);
    if (req.method === 'POST' && catalogOrderMatch) return await handlePublicCatalogOrder(req, res, decodeURIComponent(catalogOrderMatch[1]), body);
    const catalogReceiptMatch = /^\/catalogo\/([^/]+)\/pedidos\/([^/]+)\/comprovante$/.exec(pathname);
    if (req.method === 'POST' && catalogReceiptMatch) {
      return await handlePublicCatalogReceipt(req, res, decodeURIComponent(catalogReceiptMatch[1]), decodeURIComponent(catalogReceiptMatch[2]), body);
    }
    if (req.method === 'GET' && pathname === '/fiscal/status') return await handleFiscalStatus(req, res);
    if (req.method === 'POST' && pathname === '/fiscal/config') return await handleFiscalConfig(req, res, body);
    if (req.method === 'POST' && pathname === '/fiscal/secrets') return await handleFiscalSecrets(req, res, body);
    if (req.method === 'POST' && pathname === '/fiscal/emit') return await handleFiscalEmit(req, res, body);
    if (req.method === 'GET' && pathname === '/fiscal/documents') return await handleFiscalDocuments(req, res, url);
    const fiscalDocMatch = /^\/fiscal\/documents\/([^/]+)\/(cancel|reprocess|consult|xml)$/.exec(pathname);
    if (fiscalDocMatch && (req.method === 'POST' || req.method === 'GET')) {
      return await handleFiscalDocumentAction(req, res, body, decodeURIComponent(fiscalDocMatch[1]), fiscalDocMatch[2]);
    }
    if (req.method === 'GET' && pathname === '/master/lojas') return await handleMasterLojas(req, res);
    const statusMatch = /^\/master\/lojas\/([^/]+)\/status$/.exec(pathname);
    if (req.method === 'POST' && statusMatch) {
      return await handleMasterLojaStatus(req, res, body, decodeURIComponent(statusMatch[1]));
    }

    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  } catch (err) {
    if (!res.writableEnded) {
      if (err && typeof err === 'object' && err.categoria) {
        const info = databaseErrorInfo(err);
        console.error('[PDV] Erro de banco na requisição:', info.categoria, info.codigoErro || '');
        sendJson(res, 503, {
          error: DATABASE_ERROR_MESSAGES[info.categoria] || DATABASE_ERROR_MESSAGES.outro,
          categoria: info.categoria,
          categoriaErro: info.categoria,
          ...(info.codigoErro ? { codigoErro: info.codigoErro } : {}),
        });
      } else {
        console.error('[PDV] Erro na requisição:', err instanceof Error ? err.message : 'erro desconhecido');
        sendJson(res, 500, { error: 'Erro interno.' });
      }
    }
  }
}

// Exportado só para testes (não é rota).
export const __test__ = {
  cleanConnectionString,
  normalizeConnectionString,
  hasUnreplacedPasswordPlaceholder,
  databaseErrorInfo,
  getSupabaseDatabaseUrls,
  buildPixPayload,
  validateReceiptInput,
  buildRlsLockdownSql,
};
