// Paints the two small textures and writes them into textures.blood as data URLs, so the module needs
// no files beside it: node demos/workbench/textures.mjs (needs Chrome)
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const urls = await page.evaluate(() => {
  const paint = (width, height, quality, pixel) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) image.data.set(pixel(x / width, y / height), (y * width + x) * 4);
    }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL('image/webp', quality);
  };
  // Value noise that repeats after `nx` and `ny` cells, so the texture tiles.
  const hash = (x, y, seed) => {
    let h = (x * 374761393 + y * 668265263 + seed * 1274126177) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const soft = (t) => t * t * (3 - 2 * t);
  const noise = (u, v, nx, ny, seed) => {
    const x = u * nx; const y = v * ny;
    const ix = Math.floor(x); const iy = Math.floor(y);
    const fx = soft(x - ix); const fy = soft(y - iy);
    const at = (i, j) => hash((i % nx + nx) % nx, (j % ny + ny) % ny, seed);
    const top = at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx;
    const low = at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx;
    return top * (1 - fy) + low * fy;
  };
  // Grain runs along u: growth rings that wander, fine streaks, and a few pores. Little changes along
  // it, so few pixels are spent there. The host hands over at most 4 KB of text at a time.
  const grain = paint(64, 256, 0.6, (u, v) => {
    const bend = noise(u, v, 2, 3, 1) * 1.4 + noise(u, v, 4, 5, 2) * 0.35;
    const ring = (v * 7 + bend) % 1;
    const late = Math.pow(ring, 3) * (1 - soft(Math.max(0, (ring - 0.93) / 0.07)));
    const streak = noise(u, v, 5, 90, 3) * 0.6 + noise(u, v, 11, 128, 4) * 0.4;
    const pore = noise(u, v, 22, 128, 5) > 0.86 ? 1 : 0;
    const dark = late * 0.2 + (streak - 0.5) * 0.17 + pore * 0.09 + noise(u, v, 3, 2, 6) * 0.07;
    const l = 1 - dark;
    return [255 * Math.min(1, l), 255 * Math.min(1, l - dark * 0.18), 255 * Math.min(1, l - dark * 0.42), 255];
  });
  // White, and solid in the middle with edges that melt away: a shadow or a patch of sun.
  const edge = (t) => soft(Math.min(1, Math.min(t, 1 - t) / 0.2));
  const melt = paint(64, 64, 0.9, (u, v) => [255, 255, 255, 255 * edge((u * 64) / 63) * edge((v * 64) / 63)]);
  return { grain, melt };
});
await browser.close();
writeFileSync(new URL('./textures.blood', import.meta.url), `/// Written by textures.mjs.
namespace workbench

/// Wood grain along u, near white, to be tinted. Repeats.
const GRAIN: str = "${urls.grain}"
/// White, with an alpha that melts away at the edges.
const MELT: str = "${urls.melt}"
`);
for (const [name, url] of Object.entries(urls)) if (url.length > 4096) throw new Error(`${name} is over 4 KB`);
console.log(`grain ${urls.grain.length} bytes, melt ${urls.melt.length} bytes`);
