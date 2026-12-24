// Paints the small textures and writes them into textures.blood as data URLs, so the module needs no files
// beside it: node demos/dry-fire/textures.mjs
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

/** A white PNG whose alpha is `alpha(x, y)`, with x and y from -1 to 1. Few levels keep it small. */
function png(size, levels, alpha) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 3, 0, 0, 0], 8);
  const rows = Buffer.alloc((size + 1) * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const a = alpha(((i + 0.5) * 2) / size - 1, ((j + 0.5) * 2) / size - 1);
      rows[j * (size + 1) + 1 + i] = Math.round(Math.min(1, Math.max(0, a)) * (levels - 1));
    }
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head),
    chunk('PLTE', Buffer.alloc(levels * 3, 255)), chunk('tRNS', Buffer.from(Array.from({ length: levels }, (_, i) => Math.round((255 * i) / (levels - 1))))),
    chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

const soft = (t) => { const s = Math.min(1, Math.max(0, t)); return s * s * (3 - 2 * s); };
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x, y) => {
  const ix = Math.floor(x); const iy = Math.floor(y); const fx = soft(x - ix); const fy = soft(y - iy);
  return (hash(ix, iy) * (1 - fx) + hash(ix + 1, iy) * fx) * (1 - fy) + (hash(ix, iy + 1) * (1 - fx) + hash(ix + 1, iy + 1) * fx) * fy;
};
const urls = {
  MELT: ['A soft round spot: a shadow or a glow.', png(48, 48, (x, y) => soft(1 - Math.hypot(x, y)) )],
  PUFF: ['A tuft of smoke.', png(48, 24, (x, y) => soft(1.15 - Math.hypot(x, y) * 1.25 - 0.5 * noise(x * 3 + 9, y * 3 + 4)) * (0.45 + 0.75 * noise(x * 5 + 2, y * 5 + 7)))],
  STAR: ['Fire from a muzzle, seen from in front.', png(48, 24, (x, y) => {
    const r = Math.hypot(x, y); const a = Math.atan2(y, x);
    const ray = 0.45 + 0.4 * Math.abs(Math.cos(a * 2.5 + 0.4)) ** 3 + 0.15 * noise(a * 3 + 5, 2);
    return soft(1 - r / ray) + soft(1 - r * 2.6);
  })],
};
for (const [name, [, url]] of Object.entries(urls)) {
  if (url.length > 4096) throw new Error(`${name} is over 4 KB: ${url.length}`);
  console.log(name, url.length);
}
writeFileSync(new URL('./textures.blood', import.meta.url), `/// Written by textures.mjs.
namespace dry_fire

${Object.entries(urls).map(([name, [says, url]]) => `/// ${says}\nconst ${name}: str = "${url}"`).join('\n')}
`);
