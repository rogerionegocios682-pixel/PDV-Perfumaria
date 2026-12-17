// Módulo fiscal NFC-e (65) / NF-e (55) — lógica pura e adaptador de provedor.
//
// Regras invioláveis:
// - NUNCA simular autorização: documento só vira AUTORIZADA com retorno do
//   provedor fiscal contendo cStat 100 + chave de acesso (44 dígitos) +
//   protocolo. O provedor "mock" existe apenas para testes/homologação
//   (FISCAL_PROVIDER_MOCK=1) e é recusado em ambiente de produção.
// - Segredos (certificado A1, senha, CSC, token do provedor) ficam
//   criptografados no servidor (AES-256-GCM, chave FISCAL_SECRET_KEY) e
//   nunca são devolvidos ao frontend.
// - Documentos fiscais vivem fora do `data` sincronizável da loja
//   (loja.fiscal), então o cliente não consegue forjar uma autorização
//   gravando estado pelo POST /state.
import crypto from 'node:crypto';

export const FISCAL_MODELS = { NFCE: 65, NFE: 55 };
export const FISCAL_STATUSES = ['PENDENTE', 'AUTORIZADA', 'REJEITADA', 'CANCELADA', 'CONTINGENCIA', 'DENEGADA'];
export const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
export const REGIMES = ['SIMPLES_NACIONAL', 'SIMPLES_EXCESSO', 'REGIME_NORMAL', 'MEI'];
// CSOSN (Simples Nacional) e CST ICMS (Regime Normal) mais comuns no varejo.
export const CSOSN_VALIDOS = ['101','102','103','201','202','203','300','400','500','900'];
export const CST_ICMS_VALIDOS = ['00','10','20','30','40','41','50','51','60','70','90'];
export const CST_PIS_COFINS_VALIDOS = ['01','02','03','04','05','06','07','08','09','49','50','51','52','53','54','55','56','60','61','62','63','64','65','66','67','70','71','72','73','74','75','98','99'];

// tPag (meio de pagamento) da NFC-e/NF-e.
export const TPAG = { DINHEIRO: '01', CREDITO: '03', DEBITO: '04', FIADO: '05', PIX: '17', OUTROS: '99' };

export const onlyDigits = (v) => String(v ?? '').replace(/\D/g, '');
export const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

export function validCnpj(v) {
  const c = onlyDigits(v);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = (len) => {
    let sum = 0; let weight = len - 7;
    for (let i = 0; i < len; i++) { sum += Number(c[i]) * weight--; if (weight < 2) weight = 9; }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

export function validCpf(v) {
  const c = onlyDigits(v);
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  const dv = (len) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(c[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return (r === 10 ? 0 : r) === Number(c[len]);
  };
  return dv(9) && dv(10);
}

export function validChaveAcesso(v) {
  const c = onlyDigits(v);
  if (c.length !== 44) return false;
  let sum = 0; let weight = 2;
  for (let i = 42; i >= 0; i--) { sum += Number(c[i]) * weight; weight = weight === 9 ? 2 : weight + 1; }
  const dv = 11 - (sum % 11);
  return (dv >= 10 ? 0 : dv) === Number(c[43]);
}

// ---------------------------------------------------------------------------
// Configuração fiscal da empresa (sem segredos — segredos vão cifrados à parte)
// ---------------------------------------------------------------------------
export function defaultFiscalConfig() {
  return {
    enabled: false,
    autoEmitOnSale: false,
    ambiente: 'HOMOLOGACAO', // HOMOLOGACAO | PRODUCAO
    uf: 'PE',
    razaoSocial: '', nomeFantasia: '', cnpj: '',
    inscricaoEstadual: '', inscricaoMunicipal: '',
    endereco: { logradouro: '', numero: '', complemento: '', bairro: '', municipio: '', codigoMunicipio: '', cep: '' },
    regimeTributario: 'SIMPLES_NACIONAL',
    serieNfce: 1, proximoNumeroNfce: 1,
    serieNfe: 1, proximoNumeroNfe: 1,
    providerName: '', providerBaseUrl: '',
    contingencyEnabled: true,
    cancelWindowMinutesNfce: 30,
    cancelWindowHoursNfe: 24,
    // flags de segredos presentes (valores nunca saem do servidor)
    hasCertificate: false, certificateExpiresAt: null, certificateSubject: '',
    hasCsc: false, cscId: '',
    hasProviderToken: false,
  };
}

export function sanitizeFiscalConfig(raw, previous = defaultFiscalConfig()) {
  const c = { ...defaultFiscalConfig(), ...previous, ...(raw && typeof raw === 'object' ? raw : {}) };
  const str = (v, max = 200) => String(v ?? '').slice(0, max).trim();
  const int = (v, min, max, fb) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : fb;
  };
  return {
    enabled: !!c.enabled,
    autoEmitOnSale: !!c.autoEmitOnSale,
    ambiente: c.ambiente === 'PRODUCAO' ? 'PRODUCAO' : 'HOMOLOGACAO',
    uf: UFS.includes(String(c.uf || '').toUpperCase()) ? String(c.uf).toUpperCase() : 'PE',
    razaoSocial: str(c.razaoSocial), nomeFantasia: str(c.nomeFantasia),
    cnpj: onlyDigits(c.cnpj).slice(0, 14),
    inscricaoEstadual: str(c.inscricaoEstadual, 20), inscricaoMunicipal: str(c.inscricaoMunicipal, 20),
    endereco: {
      logradouro: str(c.endereco?.logradouro), numero: str(c.endereco?.numero, 20),
      complemento: str(c.endereco?.complemento), bairro: str(c.endereco?.bairro),
      municipio: str(c.endereco?.municipio), codigoMunicipio: onlyDigits(c.endereco?.codigoMunicipio).slice(0, 7),
      cep: onlyDigits(c.endereco?.cep).slice(0, 8),
    },
    regimeTributario: REGIMES.includes(c.regimeTributario) ? c.regimeTributario : 'SIMPLES_NACIONAL',
    serieNfce: int(c.serieNfce, 1, 999, 1), proximoNumeroNfce: int(c.proximoNumeroNfce, 1, 999999999, 1),
    serieNfe: int(c.serieNfe, 1, 999, 1), proximoNumeroNfe: int(c.proximoNumeroNfe, 1, 999999999, 1),
    providerName: str(c.providerName, 80),
    providerBaseUrl: /^https:\/\//.test(str(c.providerBaseUrl, 300)) ? str(c.providerBaseUrl, 300).replace(/\/$/, '') : '',
    contingencyEnabled: c.contingencyEnabled !== false,
    cancelWindowMinutesNfce: int(c.cancelWindowMinutesNfce, 1, 1440, 30),
    cancelWindowHoursNfe: int(c.cancelWindowHoursNfe, 1, 720, 24),
    // flags vêm sempre do estado anterior (geridas pelos endpoints de segredo)
    hasCertificate: !!previous.hasCertificate,
    certificateExpiresAt: previous.certificateExpiresAt || null,
    certificateSubject: previous.certificateSubject || '',
    hasCsc: !!previous.hasCsc, cscId: previous.cscId || '',
    hasProviderToken: !!previous.hasProviderToken,
  };
}

// Checklist de prontidão: o que falta para emitir de verdade na SEFAZ-PE.
export function fiscalReadiness(config) {
  const missing = [];
  if (!config.enabled) missing.push('Módulo fiscal desativado em Configurações → Fiscal/Tributário.');
  if (!config.razaoSocial) missing.push('Razão social não informada.');
  if (!validCnpj(config.cnpj)) missing.push('CNPJ inválido ou não informado.');
  if (!config.inscricaoEstadual) missing.push('Inscrição estadual não informada (credenciamento SEFAZ-' + config.uf + ').');
  if (!config.endereco.logradouro || !config.endereco.municipio || config.endereco.codigoMunicipio.length !== 7) {
    missing.push('Endereço fiscal incompleto (logradouro, município e código IBGE de 7 dígitos).');
  }
  if (!config.hasCertificate) missing.push('Certificado digital A1 não enviado.');
  if (config.certificateExpiresAt && new Date(config.certificateExpiresAt).getTime() < Date.now()) {
    missing.push('Certificado digital A1 vencido.');
  }
  if (!config.hasCsc) missing.push('CSC/idCSC da NFC-e não cadastrados (gerados no portal da SEFAZ-' + config.uf + ').');
  if (!config.providerBaseUrl || !config.hasProviderToken) {
    missing.push('Provedor fiscal não contratado/configurado (URL da API + token).');
  }
  return { ready: missing.length === 0, missing };
}

// ---------------------------------------------------------------------------
// Tributário do produto — nada é preenchido automaticamente; só valida.
// ---------------------------------------------------------------------------
export function validateProductFiscal(fiscal, regime) {
  const errors = [];
  const f = fiscal && typeof fiscal === 'object' ? fiscal : {};
  if (!/^\d{8}$/.test(onlyDigits(f.ncm))) errors.push('NCM deve ter 8 dígitos.');
  if (f.cest && !/^\d{7}$/.test(onlyDigits(f.cest))) errors.push('CEST deve ter 7 dígitos.');
  if (!/^\d{4}$/.test(onlyDigits(f.cfop))) errors.push('CFOP deve ter 4 dígitos.');
  const origem = Number(f.origem ?? 0);
  if (!Number.isInteger(origem) || origem < 0 || origem > 8) errors.push('Origem da mercadoria deve ser de 0 a 8.');
  if (regime === 'REGIME_NORMAL') {
    if (!CST_ICMS_VALIDOS.includes(String(f.cstIcms || ''))) errors.push('CST do ICMS inválido para Regime Normal.');
  } else if (!CSOSN_VALIDOS.includes(String(f.csosn || ''))) {
    errors.push('CSOSN inválido para Simples Nacional/MEI.');
  }
  for (const [key, label] of [['cstPis', 'CST do PIS'], ['cstCofins', 'CST do COFINS']]) {
    if (f[key] && !CST_PIS_COFINS_VALIDOS.includes(String(f[key]))) errors.push(`${label} inválido.`);
  }
  for (const [key, label] of [['aliquotaIcms', 'ICMS'], ['aliquotaPis', 'PIS'], ['aliquotaCofins', 'COFINS']]) {
    const v = Number(f[key] ?? 0);
    if (!Number.isFinite(v) || v < 0 || v > 100) errors.push(`Alíquota de ${label} deve estar entre 0 e 100%.`);
  }
  if (!String(f.unidadeComercial || '').trim()) errors.push('Unidade comercial não informada (ex.: UN, KG, CX).');
  return errors;
}

// ---------------------------------------------------------------------------
// Payload neutro para o provedor fiscal (o provedor assina com o A1 da
// empresa e transmite à SEFAZ; aqui só montamos os dados validados).
// ---------------------------------------------------------------------------
export function buildFiscalPayload({ sale, productsById, config, model, numero, serie, contingency = false }) {
  const errors = [];
  const items = [];
  let vProd = 0; let vDesc = 0; let vTotTrib = 0;
  (sale.items || []).forEach((item, idx) => {
    const product = productsById.get(item.productId);
    const fiscal = product?.fiscal;
    const itemErrors = validateProductFiscal(fiscal, config.regimeTributario)
      .map((e) => `${item.productName}: ${e}`);
    errors.push(...itemErrors);
    const qty = Number(item.quantity) || 0;
    const unit = Number(item.unitPrice) || 0;
    const total = round2(qty * unit);
    const discount = round2(item.discount || 0);
    vProd = round2(vProd + total);
    vDesc = round2(vDesc + discount);
    const aliquotaTotal = (Number(fiscal?.aliquotaIcms) || 0) + (Number(fiscal?.aliquotaPis) || 0) + (Number(fiscal?.aliquotaCofins) || 0);
    const trib = round2(((total - discount) * aliquotaTotal) / 100);
    vTotTrib = round2(vTotTrib + trib);
    items.push({
      numeroItem: idx + 1,
      codigo: String(product?.code || item.code || item.productId),
      codigoBarras: onlyDigits(product?.barcode) || 'SEM GTIN',
      descricao: String(item.productName).slice(0, 120),
      ncm: onlyDigits(fiscal?.ncm), cest: onlyDigits(fiscal?.cest) || undefined,
      cfop: onlyDigits(fiscal?.cfop),
      unidadeComercial: String(fiscal?.unidadeComercial || product?.unit || 'UN').toUpperCase().slice(0, 6),
      quantidade: qty, valorUnitario: round2(unit), valorTotal: total, desconto: discount,
      origem: Number(fiscal?.origem ?? 0),
      ...(config.regimeTributario === 'REGIME_NORMAL'
        ? { cstIcms: String(fiscal?.cstIcms || '') }
        : { csosn: String(fiscal?.csosn || '') }),
      aliquotaIcms: Number(fiscal?.aliquotaIcms) || 0,
      cstPis: String(fiscal?.cstPis || ''), aliquotaPis: Number(fiscal?.aliquotaPis) || 0,
      cstCofins: String(fiscal?.cstCofins || ''), aliquotaCofins: Number(fiscal?.aliquotaCofins) || 0,
      valorTributos: trib,
      informacoesAdicionais: fiscal?.informacoesAdicionais ? String(fiscal.informacoesAdicionais).slice(0, 200) : undefined,
    });
  });
  if (!items.length) errors.push('Venda sem itens.');
  const deliveryFee = round2(sale.delivery?.type === 'ENTREGA' ? sale.delivery.fee || 0 : 0);
  const saleDiscount = round2(sale.discountTotal || 0);
  const vNF = round2(vProd - vDesc - saleDiscount + deliveryFee + round2(sale.depositTotal || 0));
  if (Math.abs(vNF - round2(sale.total)) > 0.02) {
    errors.push(`Total fiscal (${vNF.toFixed(2)}) não confere com o total da venda (${round2(sale.total).toFixed(2)}).`);
  }
  const pagamentos = (sale.payments || []).map((p) => ({
    meio: TPAG[p.method] || '99', descricao: p.method, valor: round2(p.amount),
  }));
  const paid = round2(pagamentos.reduce((a, p) => a + p.valor, 0));
  if (Math.abs(paid - round2(sale.total)) > 0.02) errors.push('Pagamentos não somam o total da venda.');
  const doc = onlyDigits(sale.customerDocument);
  const destinatario = doc
    ? { documento: doc, tipo: doc.length === 14 ? 'CNPJ' : 'CPF', nome: sale.customerName || undefined }
    : undefined;
  if (model === 55 && !destinatario) errors.push('NF-e (55) exige CPF/CNPJ do destinatário.');
  if (destinatario && !(validCpf(doc) || validCnpj(doc))) errors.push('CPF/CNPJ do destinatário inválido.');

  const payload = {
    modelo: model,
    ambiente: config.ambiente === 'PRODUCAO' ? 1 : 2,
    uf: config.uf,
    serie, numero,
    tipoEmissao: contingency ? 9 : 1, // 9 = contingência off-line NFC-e
    dataEmissao: new Date().toISOString(),
    naturezaOperacao: model === 65 ? 'VENDA AO CONSUMIDOR' : 'VENDA DE MERCADORIA',
    emitente: {
      razaoSocial: config.razaoSocial, nomeFantasia: config.nomeFantasia || undefined,
      cnpj: config.cnpj, inscricaoEstadual: config.inscricaoEstadual,
      inscricaoMunicipal: config.inscricaoMunicipal || undefined,
      regimeTributario: config.regimeTributario,
      endereco: { ...config.endereco, uf: config.uf },
    },
    destinatario,
    itens: items,
    totais: { valorProdutos: vProd, desconto: round2(vDesc + saleDiscount), frete: deliveryFee, valorNota: vNF, valorTributos: vTotTrib },
    pagamentos,
    vendaId: sale.id, vendaNumero: sale.saleNumber,
  };
  return { payload, errors };
}

export function idempotencyKey(lojaId, saleId, model) {
  return crypto.createHash('sha256').update(`${lojaId}:${saleId}:${model}`).digest('hex').slice(0, 40);
}

// ---------------------------------------------------------------------------
// Segredos cifrados (AES-256-GCM). Sem FISCAL_SECRET_KEY, não guarda nada.
// ---------------------------------------------------------------------------
function secretKey() {
  const raw = process.env.FISCAL_SECRET_KEY || '';
  if (raw.length < 16) return null;
  return crypto.createHash('sha256').update(raw).digest();
}
export function fiscalSecretsConfigured() { return !!secretKey(); }

export function encryptSecret(plain) {
  const key = secretKey();
  if (!key) throw new Error('FISCAL_SECRET_KEY não configurada no servidor (mínimo 16 caracteres). Segredo não foi guardado.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function decryptSecret(blob) {
  const key = secretKey();
  if (!key || !blob) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]).toString('utf8');
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Adaptador do provedor fiscal.
// Contrato esperado do provedor (API REST JSON, Bearer token da empresa):
//   POST {base}/nfce | {base}/nfe        -> { cStat, xMotivo, chaveAcesso,
//        protocolo, xml, danfeUrl?, qrCodeUrl? }  (cStat 100 = autorizada)
//   POST {base}/cancelar { chaveAcesso, protocolo, justificativa }
//   GET  {base}/consultar/{chaveAcesso}
// O certificado A1 + senha e o CSC são enviados ao provedor somente na
// chamada de configuração do provedor (POST {base}/empresa), nunca ao front.
// ---------------------------------------------------------------------------
export async function providerRequest(config, secrets, path, { method = 'POST', body, fetchImpl = fetch } = {}) {
  const mock = process.env.FISCAL_PROVIDER_MOCK === '1';
  if (mock) {
    if (config.ambiente === 'PRODUCAO') {
      throw new Error('Provedor simulado (mock) é proibido em produção. Contrate um provedor fiscal real.');
    }
    return mockProvider(path, body);
  }
  if (!config.providerBaseUrl) throw new Error('Provedor fiscal não configurado (URL da API).');
  const token = secrets?.providerToken ? decryptSecret(secrets.providerToken) : null;
  if (!token) throw new Error('Token do provedor fiscal não cadastrado.');
  let res;
  try {
    res = await fetchImpl(`${config.providerBaseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(25000),
    });
  } catch (err) {
    const e = new Error(`Falha de comunicação com o provedor fiscal/SEFAZ: ${err.message}`);
    e.code = 'PROVIDER_UNREACHABLE';
    throw e;
  }
  let data = {};
  try { data = await res.json(); } catch { /* sem JSON */ }
  if (!res.ok && !data.cStat) {
    const e = new Error(data.error || data.xMotivo || `Provedor fiscal respondeu HTTP ${res.status}.`);
    e.code = res.status >= 500 ? 'PROVIDER_UNREACHABLE' : 'PROVIDER_ERROR';
    throw e;
  }
  return data;
}

// Mock SOMENTE para testes/homologação local: deixa explícito no retorno
// que não é autorização real da SEFAZ.
function mockProvider(path, body) {
  if (path.startsWith('/consultar/')) {
    return { cStat: 100, xMotivo: 'MOCK homologação — sem valor fiscal', mock: true };
  }
  if (path === '/cancelar') {
    if (String(body?.justificativa || '').length < 15) {
      return { cStat: 573, xMotivo: 'Justificativa de cancelamento deve ter no mínimo 15 caracteres.', mock: true };
    }
    return { cStat: 135, xMotivo: 'MOCK: evento registrado (homologação, sem valor fiscal)', protocolo: 'MOCK-CANCEL', mock: true };
  }
  // Rejeição simulada quando algum item vem sem NCM (para testar o fluxo).
  const bad = (body?.itens || []).find((i) => !/^\d{8}$/.test(i.ncm || ''));
  if (bad) return { cStat: 778, xMotivo: `MOCK rejeição: NCM inválido no item ${bad.numeroItem}.`, mock: true };
  const chaveBase = ('26' + '2612' + '00000000000000' + String(body?.modelo || 65) + String(body?.serie || 1).padStart(3, '0') + String(body?.numero || 1).padStart(9, '0') + '1' + '00000001').slice(0, 43);
  let sum = 0; let weight = 2;
  for (let i = 42; i >= 0; i--) { sum += Number(chaveBase[i]) * weight; weight = weight === 9 ? 2 : weight + 1; }
  const dv = 11 - (sum % 11);
  const chaveAcesso = chaveBase + String(dv >= 10 ? 0 : dv);
  return {
    cStat: 100, xMotivo: 'MOCK homologação — NÃO é autorização da SEFAZ, sem valor fiscal',
    chaveAcesso, protocolo: 'MOCK-' + Date.now(), mock: true,
    xml: `<?xml version="1.0"?><nfeProc mock="true"><NFe><infNFe Id="NFe${chaveAcesso}"/></NFe></nfeProc>`,
    qrCodeUrl: `https://homologacao.exemplo.invalid/nfce?chNFe=${chaveAcesso}`,
  };
}

// Interpreta o retorno do provedor sem nunca inventar autorização.
export function interpretProviderResult(result) {
  const cStat = Number(result?.cStat);
  if (cStat === 100 && validChaveAcesso(result?.chaveAcesso) && result?.protocolo) {
    return { status: 'AUTORIZADA', cStat, xMotivo: result.xMotivo || 'Autorizado o uso da NF-e/NFC-e' };
  }
  if ([110, 301, 302, 303].includes(cStat)) return { status: 'DENEGADA', cStat, xMotivo: result?.xMotivo || 'Uso denegado pela SEFAZ.' };
  if (cStat === 100) return { status: 'PENDENTE', cStat, xMotivo: 'Provedor retornou cStat 100 sem chave/protocolo válidos — conferência manual necessária.' };
  return { status: 'REJEITADA', cStat: cStat || null, xMotivo: result?.xMotivo || result?.error || 'Rejeitada pelo provedor/SEFAZ sem motivo informado.' };
}

export function cancelDeadline(doc, config) {
  const authorizedAt = new Date(doc.authorizedAt || doc.createdAt).getTime();
  const windowMs = doc.model === 65
    ? (config.cancelWindowMinutesNfce || 30) * 60000
    : (config.cancelWindowHoursNfe || 24) * 3600000;
  return new Date(authorizedAt + windowMs);
}
