/** Upload da logomarca da loja: valida, redimensiona e comprime no navegador. */

export const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp';
export const LOGO_MAX_INPUT_BYTES = 8 * 1024 * 1024; // arquivo original até 8 MB
export const LOGO_MAX_DATA_URL_CHARS = 260_000; // ~195 KB salvos no estado da loja
const LOGO_MAX_DIMENSION = 512;

export function isValidStoreLogoDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= LOGO_MAX_DATA_URL_CHARS &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
  );
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível ler essa imagem. Tente outra.')); };
    img.src = url;
  });
}

/**
 * Converte o arquivo escolhido em data URL JPEG otimizada (máx. 512px,
 * fundo branco para transparências), pronta para salvar no estado da loja
 * e embutir nos PDFs. Lança Error com mensagem amigável se inválido.
 */
export async function processStoreLogoFile(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Formato não aceito. Envie a logo em PNG, JPG ou WebP.');
  }
  if (file.size > LOGO_MAX_INPUT_BYTES) {
    throw new Error('Imagem muito grande (máximo 8 MB). Envie uma versão menor da logo.');
  }
  const img = await loadImage(file);
  if (!img.naturalWidth || !img.naturalHeight) throw new Error('Não foi possível ler essa imagem. Tente outra.');

  let dimension = LOGO_MAX_DIMENSION;
  for (let attempt = 0; attempt < 6; attempt++) {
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
    for (const quality of [0.88, 0.78, 0.68, 0.55]) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= LOGO_MAX_DATA_URL_CHARS) return dataUrl;
    }
    dimension = Math.round(dimension * 0.7);
  }
  throw new Error('A imagem continua muito pesada mesmo comprimida. Envie uma logo mais simples.');
}
