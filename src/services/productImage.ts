/** Upload da foto do produto: valida, redimensiona e comprime no navegador.
 *
 * A foto otimizada é salva como data URL no próprio campo `imageUrl` do
 * produto (mesmo padrão da logomarca da loja), então PDV, catálogo público
 * e busca exibem sem nenhuma mudança. Limites pensados para o estado da
 * loja, que é um documento JSON único no Supabase e trafega inteiro a cada
 * sincronização (corpo máximo de 10 MB na API):
 * - por foto: até ~90 mil caracteres (~67 KB) — 600px é de sobra para os
 *   cards do PDV/catálogo;
 * - total das fotos da loja: até 6 milhões de caracteres (~4,5 MB),
 *   deixando folga para vendas/caixa dentro do limite de 10 MB.
 * O servidor valida os mesmos limites (api/index.js) — manter em sincronia.
 */

export const PRODUCT_IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/heic,image/heif';
export const PRODUCT_IMAGE_MAX_INPUT_BYTES = 12 * 1024 * 1024; // arquivo original até 12 MB (foto de celular)
export const PRODUCT_IMAGE_MAX_DATA_URL_CHARS = 90_000;
export const PRODUCT_IMAGES_TOTAL_MAX_CHARS = 6_000_000;
const PRODUCT_IMAGE_MAX_DIMENSION = 600;

const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];

export function isProductImageDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= PRODUCT_IMAGE_MAX_DATA_URL_CHARS &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
  );
}

/** URL externa antiga continua válida (compatibilidade). */
export function isProductImageUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 2048 && /^https?:\/\/\S+$/.test(value);
}

export function isValidProductImage(value: unknown): boolean {
  return value === '' || value === undefined || value === null
    || isProductImageDataUrl(value) || isProductImageUrl(value);
}

/** Soma dos caracteres das fotos embutidas (data URL) de uma lista de produtos. */
export function productImagesTotalChars(products: Array<{ imageUrl?: string }>): number {
  return products.reduce(
    (sum, p) => sum + (typeof p.imageUrl === 'string' && p.imageUrl.startsWith('data:') ? p.imageUrl.length : 0),
    0,
  );
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não foi possível ler essa imagem. Tente outra foto (JPG, PNG ou WebP).'));
    };
    img.src = url;
  });
}

/**
 * Converte o arquivo escolhido em data URL JPEG otimizada (máx. 600px,
 * fundo branco para transparências), pronta para salvar no produto.
 * Lança Error com mensagem amigável se inválido ou pesado demais.
 */
export async function processProductImageFile(file: File): Promise<string> {
  if (file.type && !ACCEPTED_TYPES.includes(file.type)) {
    throw new Error('Formato não aceito. Envie a foto em JPG, PNG ou WebP.');
  }
  if (file.size > PRODUCT_IMAGE_MAX_INPUT_BYTES) {
    throw new Error('Foto muito grande (máximo 12 MB). Envie uma versão menor.');
  }
  const img = await loadImage(file);
  if (!img.naturalWidth || !img.naturalHeight) {
    throw new Error('Não foi possível ler essa imagem. Tente outra foto.');
  }

  let dimension = PRODUCT_IMAGE_MAX_DIMENSION;
  for (let attempt = 0; attempt < 7; attempt++) {
    const scale = Math.min(1, dimension / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Não foi possível processar a imagem neste navegador.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    for (const quality of [0.82, 0.72, 0.62, 0.5, 0.4]) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= PRODUCT_IMAGE_MAX_DATA_URL_CHARS) return dataUrl;
    }
    dimension = Math.round(dimension * 0.72);
  }
  throw new Error('A foto continua muito pesada mesmo comprimida. Envie uma foto mais simples.');
}
