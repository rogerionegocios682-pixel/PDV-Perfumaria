// Elegance Perfumaria & Calçados (PDV) — API de banco compartilhado (Firebase/Firestore).
//
// O estado inteiro é um único documento no Firestore, coleção `pdv_state`:
// produção usa o documento `state`, preview usa `state_preview` e execução
// local usa `state_dev`. Não usa o Firebase do TurismoOS nem o Realtime
// Database antigo (jc-2-826f3-default-rtdb).
//
// Documento: { master: {...}|null, lojas: [ { id, nomeLoja, adminNome,
// email, telefone, passwordHash, status, recoveryCode, recoveryExpiresAt,
// tokenVersion, dataRevision, data } ] }
// `data` é o banco interno da loja (produtos, vendas, caixa, vendedores…),
// isolado por loja: o servidor só devolve/grava o `data` da loja do token.
//
// A API acessa o Firestore com a conta de serviço do projeto Firebase do
// PDV (variável FIREBASE_SERVICE_ACCOUNT na Vercel, JSON da chave — nunca
// no código nem no chat). Sem essa variável, o fallback é um arquivo em
// /tmp (efêmero no serverless; só serve para testes locais/preview).
//
// Senhas de loja e do master: hash scrypt com salt, só no servidor.
// Vendedores/usuários internos da loja continuam com o hash simples do
// front (dentro do `data` da loja) — o login deles é conferido aqui
// replicando esse hash, para não quebrar cadastros existentes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MASTER_EMAIL = 'rogerionegocios682@gmail.com';
const MASTER_NAME = 'Rogerio Herculano';
const CODIGO_RECUPERACAO_VALIDADE_MS = 24 * 60 * 60 * 1000;
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FILE_FALLBACK = process.env.PDV_STATE_FILE || path.join('/tmp', 'pdv_state.json');
const DATA_KEYS = [
  'products', 'suppliers', 'stockMovements', 'purchases', 'sales',
  'cashRegisters', 'cashMovements', 'cashClosings', 'auditLogs',
  'users', 'sellers', 'sellerCommissions', 'settings', 'auth',
];

// ---------------------------------------------------------------------------
// Persistência no Firestore (REST + conta de serviço)
// ---------------------------------------------------------------------------
let firestoreRevision = 0;
let localRevision = 0;
let persistChain = Promise.resolve();
let lastPersistError = null;
let memoryDb = null;
let accessTokenCache = null; // { token, expiresAt }

function currentRevision() {
  return isFirebaseConfigured() ? firestoreRevision : localRevision;
}

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT?.trim()
    || (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64
      ? Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf-8')
      : '');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed.client_email || !parsed.private_key) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getFirebaseProjectId() {
  return process.env.FIREBASE_PROJECT_ID?.trim() || getServiceAccount()?.project_id || null;
}

function isFirebaseConfigured() {
  return getServiceAccount() !== null && getFirebaseProjectId() !== null;
}

function resolveStateDocId() {
  const custom = process.env.PDV_STATE_DOC?.trim();
  if (custom && /^[a-zA-Z0-9_-]+$/.test(custom)) return custom;
  if (process.env.VERCEL_ENV === 'production') return 'state';
  if (process.env.VERCEL_ENV === 'preview') return 'state_preview';
  return 'state_dev';
}

function getDatabaseBackendInfo() {
  if (!isFirebaseConfigured()) return { backend: 'arquivo', revisao: currentRevision() };
  return {
    backend: 'firestore',
    projeto: getFirebaseProjectId(),
    documento: `pdv_state/${resolveStateDocId()}`,
    revisao: currentRevision(),
    ...(lastPersistError ? { erroPersistencia: lastPersistError } : {}),
  };
}

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

async function getFirestoreAccessToken() {
  if (accessTokenCache && Date.now() < accessTokenCache.expiresAt - 60_000) {
    return accessTokenCache.token;
  }
  const sa = getServiceAccount();
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claims}`;
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload.access_token) {
    throw new Error(`Falha ao autenticar no Firebase (${res.status}). Confira a FIREBASE_SERVICE_ACCOUNT.`);
  }
  accessTokenCache = {
    token: payload.access_token,
    expiresAt: Date.now() + (Number(payload.expires_in) || 3600) * 1000,
  };
  return accessTokenCache.token;
}

function firestoreDocUrl(extraQuery = '') {
  const project = getFirebaseProjectId();
  const database = process.env.FIREBASE_FIRESTORE_DATABASE_ID?.trim() || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${project}/databases/${database}/documents/pdv_state/${resolveStateDocId()}${extraQuery}`;
}

async function firestoreFetch(url, options = {}) {
  const token = await getFirestoreAccessToken();
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  return res;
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
  if (!isFirebaseConfigured()) {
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
  const res = await firestoreFetch(firestoreDocUrl());
  if (res.status === 404) {
    memoryDb = getSeedDatabase();
    firestoreRevision = 0;
    return memoryDb;
  }
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Falha ao ler o Firestore (${res.status}): ${payload?.error?.message || 'erro desconhecido'}`);
  }
  const dataString = payload?.fields?.data?.stringValue;
  firestoreRevision = Number(payload?.fields?.revision?.integerValue || 0);
  memoryDb = normalizeDatabaseShape(dataString ? JSON.parse(dataString) : getSeedDatabase());
  return memoryDb;
}

// Leitura leve (só revisão) para health/check — não baixa o documento inteiro.
async function readRevisionOnly() {
  if (!isFirebaseConfigured()) {
    await ensureDatabaseLoaded();
    return currentRevision();
  }
  await persistChain;
  const res = await firestoreFetch(firestoreDocUrl('?mask.fieldPaths=revision'));
  if (res.status === 404) {
    firestoreRevision = 0;
    return currentRevision();
  }
  const payload = await res.json().catch(() => ({}));
  if (res.ok) {
    firestoreRevision = Number(payload?.fields?.revision?.integerValue || firestoreRevision);
  }
  return currentRevision();
}

function queuePersist(snapshot) {
  const serialized = JSON.stringify(snapshot);
  persistChain = persistChain
    .then(async () => {
      if (!isFirebaseConfigured()) {
        writeFileFallback(snapshot);
        lastPersistError = null;
        return;
      }
      const nextRevision = firestoreRevision + 1;
      const url = firestoreDocUrl(
        '?updateMask.fieldPaths=data&updateMask.fieldPaths=revision&updateMask.fieldPaths=updatedAt'
      );
      const res = await firestoreFetch(url, {
        method: 'PATCH',
        body: JSON.stringify({
          fields: {
            data: { stringValue: serialized },
            revision: { integerValue: String(nextRevision) },
            updatedAt: { timestampValue: new Date().toISOString() },
          },
        }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(`Falha ao gravar no Firestore (${res.status}): ${payload?.error?.message || 'erro desconhecido'}`);
      }
      firestoreRevision = nextRevision;
      lastPersistError = null;
    })
    .catch((err) => {
      lastPersistError = err instanceof Error ? err.message : String(err);
      console.error('[PDV] Erro ao persistir:', err);
    });
}

async function flushDatabaseWrites() {
  await persistChain;
  if (lastPersistError) {
    throw new Error(`Falha ao persistir dados: ${lastPersistError}`);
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
  const sa = getServiceAccount();
  if (sa?.private_key) adicionar(deriveAuthSecret(sa.private_key, 'firebase'));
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
async function handleHealth(req, res) {
  await readRevisionOnly();
  let masterDefinido = false;
  if (!isFirebaseConfigured()) {
    const db = await ensureDatabaseLoaded();
    masterDefinido = !!db.master;
  }
  sendJson(res, 200, { status: 'ok', ...getDatabaseBackendInfo(), ...(isFirebaseConfigured() ? {} : { masterDefinido }) });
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
  // Sem baixar o documento inteiro quando o Firestore está configurado, a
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
  auth.loja.data = data;
  auth.loja.dataRevision = serverRevision + 1;
  auth.loja.updatedAt = new Date().toISOString();
  await persist(auth.db);
  sendJson(res, 200, { ok: true, dataRevision: auth.loja.dataRevision });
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

    if (req.method === 'GET' && pathname === '/health') return handleHealth(req, res);
    if (req.method === 'GET' && pathname === '/auth/master-status') return handleMasterStatus(req, res);
    if (req.method === 'POST' && pathname === '/auth/setup-master') return handleSetupMaster(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/master-login') return handleMasterLogin(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/master-change-password') return handleMasterChangePassword(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/register') return handleRegister(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/login') return handleLogin(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/request-recovery') return handleRequestRecovery(req, res, body);
    if (req.method === 'POST' && pathname === '/auth/reset-password') return handleResetPassword(req, res, body);
    if (req.method === 'GET' && pathname === '/state') return handleGetState(req, res);
    if (req.method === 'GET' && pathname === '/state/check') return handleCheckState(req, res);
    if (req.method === 'POST' && pathname === '/state') return handlePostState(req, res, body);
    if (req.method === 'GET' && pathname === '/master/lojas') return handleMasterLojas(req, res);
    const statusMatch = /^\/master\/lojas\/([^/]+)\/status$/.exec(pathname);
    if (req.method === 'POST' && statusMatch) {
      return handleMasterLojaStatus(req, res, body, decodeURIComponent(statusMatch[1]));
    }

    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  } catch (err) {
    console.error('[PDV] Erro na requisição:', err);
    if (!res.writableEnded) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Erro interno.' });
    }
  }
}
