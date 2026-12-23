// Paints the small textures of the Playground and writes them into textures.blood as data URLs:
// node demos/playground/textures.mjs (needs Chrome)
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const urls = await page.evaluate(() => {
  const paint = (size, quality, pixel) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) image.data.set(pixel((x + 0.5) / size, (y + 0.5) / size), (y * size + x) * 4);
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL('image/webp', quality);
  };
  const hash = (x, y, seed) => {
    let h = (x * 374761393 + y * 668265263 + seed * 1274126177) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const soft = (t) => t * t * (3 - 2 * t);
  // Value noise that repeats after `n` cells, so the texture tiles.
  const noise = (u, v, n, seed) => {
    const x = u * n; const y = v * n;
    const ix = Math.floor(x); const iy = Math.floor(y);
    const fx = soft(x - ix); const fy = soft(y - iy);
    const at = (i, j) => hash(((i % n) + n) % n, ((j % n) + n) % n, seed);
    return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
  };
  // A puff: round, uneven, and gone at the edge.
  const puff = paint(64, 0.85, (u, v) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    const lump = 0.7 + 0.5 * noise(u, v, 5, 3) - 0.25 * noise(u, v, 9, 4);
    const a = soft(Math.max(0, Math.min(1, (1 - r) * 1.5))) * lump;
    return [255, 255, 255, 255 * Math.max(0, Math.min(1, a))];
  });
  // Stones in tar, near white, to be tinted. Nothing in it is large, or the tiles would show from the air.
  const grit = paint(128, 0.55, (u, v) => {
    const l = 0.72 + 0.34 * (noise(u, v, 64, 1) - 0.5) + 0.22 * (noise(u, v, 32, 2) - 0.5) + 0.12 * (noise(u, v, 13, 5) - 0.5);
    return [255 * l, 255 * l, 255 * l, 255];
  });
  // Blades and tufts.
  const turf = paint(128, 0.5, (u, v) => {
    const l = 0.62 + 0.5 * (noise(u, v, 48, 7) - 0.5) + 0.5 * (noise(u, v, 12, 8) - 0.5);
    return [255 * l, 255 * Math.min(1, l * 1.03), 255 * l * 0.92, 255];
  });
  return { puff, grit, turf };
});
await browser.close();
const says = { puff: 'A soft uneven round, white with an alpha.', grit: 'Tarmac and gravel, near white. Repeats.', turf: 'Grass, near white. Repeats.' };
writeFileSync(new URL('./textures.blood', import.meta.url), `/// Written by textures.mjs.
namespace playground

${Object.entries(urls).map(([name, url]) => `/// ${says[name]}\nconst ${name.toUpperCase()}: str = "${url}"`).join('\n')}
`);
console.log(Object.entries(urls).map(([name, url]) => `${name} ${url.length} bytes`).join(', '));
