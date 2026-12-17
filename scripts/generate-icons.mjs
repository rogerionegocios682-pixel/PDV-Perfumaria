// Gera os icones PNG do PWA no build (o repositorio recebe apenas texto).
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
function png(size) {
  const raw = Buffer.alloc(size * (1 + size * 3));
  const bg = [61, 32, 18], card = [143, 78, 43], fg = [247, 239, 230];
  const m = size * 0.11, r = size * 0.17;
  const inCard = (x, y) => {
    if (x < m || y < m || x > size - m || y > size - m) return false;
    const cx = Math.min(Math.max(x, m + r), size - m - r);
    const cy = Math.min(Math.max(y, m + r), size - m - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r || (x >= m + r && x <= size - m - r) || (y >= m + r && y <= size - m - r);
  };
  const bar = (x, y, x0, x1, y0, y1) => x >= size * x0 && x <= size * x1 && y >= size * y0 && y <= size * y1;
  const inH = (x, y) =>
    bar(x, y, 0.30, 0.42, 0.30, 0.70) || bar(x, y, 0.58, 0.70, 0.30, 0.70) ||
    bar(x, y, 0.30, 0.70, 0.455, 0.545) ||
    bar(x, y, 0.26, 0.46, 0.30, 0.345) || bar(x, y, 0.54, 0.74, 0.30, 0.345) ||
    bar(x, y, 0.26, 0.46, 0.655, 0.70) || bar(x, y, 0.54, 0.74, 0.655, 0.70);
  for (let y = 0; y < size; y++) {
    let o = y * (1 + size * 3);
    raw[o++] = 0;
    for (let x = 0; x < size; x++) {
      const c = inH(x, y) ? fg : inCard(x, y) ? card : bg;
      raw[o++] = c[0]; raw[o++] = c[1]; raw[o++] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
mkdirSync(new URL('../public/icons', import.meta.url), { recursive: true });
for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['icon-maskable-512.png', 512]]) {
  writeFileSync(new URL(`../public/icons/${name}`, import.meta.url), png(size));
}
console.log('icones PWA gerados');
