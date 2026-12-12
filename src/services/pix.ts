// Payload Pix "copia e cola" (EMV/BR Code) gerado a partir da chave
// cadastrada pela loja. Nenhuma chave é inventada: sem configuração da
// empresa, nenhum payload é gerado.

export interface PixConfig {
  key: string;
  beneficiary: string;
  bank?: string;
  city?: string;
}

const normalize = (value: string, max: number) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, '').trim().toUpperCase().slice(0, max);

const field = (id: string, value: string) => id + String(value.length).padStart(2, '0') + value;

export function pixCrc16(payload: string): string {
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

/** Monta o Pix copia e cola com valor exato. Retorna '' sem chave válida. */
export function buildPixPayload(config: PixConfig | null | undefined, amount: number, txid = '***'): string {
  const key = String(config?.key || '').trim();
  if (!key || !(amount > 0)) return '';
  const beneficiary = normalize(String(config?.beneficiary || ''), 25) || 'LOJA';
  const city = normalize(String(config?.city || ''), 15) || 'BRASIL';
  const cleanTxid = txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const merchantAccount = field('00', 'br.gov.bcb.pix') + field('01', key);
  const payload =
    field('00', '01') +
    field('26', merchantAccount) +
    field('52', '0000') +
    field('53', '986') +
    field('54', amount.toFixed(2)) +
    field('58', 'BR') +
    field('59', beneficiary) +
    field('60', city) +
    field('62', field('05', cleanTxid)) +
    '6304';
  return payload + pixCrc16(payload);
}
