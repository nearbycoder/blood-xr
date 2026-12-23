// Paints the tissue texture and writes it into textures.blood as a data URL, so the module needs no
// files beside it: node demos/heart/textures.mjs (needs Chrome)
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const url = await page.evaluate(() => {
  const W = 128, H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(W, H);
  // Value noise that repeats down the picture.
  const hash = (x, y, s) => {
    let h = (x * 374761393 + y * 668265263 + s * 1274126177) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const soft = (t) => t * t * (3 - 2 * t);
  const noise = (v, n, s) => {
    const y = v * n, i = Math.floor(y), f = soft(y - i);
    return hash(0, i % n, s) * (1 - f) + hash(0, (i + 1) % n, s) * f;
  };
  // Tissues along u, so that tissues that meet are neighbours. See shape.blood.
  const stops = [
    [0.00, [70, 64, 112]], [0.07, [104, 80, 124]], [0.13, [148, 78, 96]],
    [0.20, [176, 72, 68]], [0.27, [150, 44, 42]], [0.32, [84, 9, 12]],
    [0.40, [140, 20, 20]], [0.49, [174, 40, 34]], [0.56, [204, 128, 88]],
    [0.63, [214, 160, 110]], [0.71, [226, 180, 134]],
    [0.80, [216, 130, 112]], [0.90, [226, 148, 128]], [1.00, [232, 166, 146]],
  ];
  const at = (u) => {
    let i = 1;
    while (stops[i][0] < u) i++;
    const [a, p] = stops[i - 1], [b, q] = stops[i];
    const t = (u - a) / (b - a);
    return p.map((c, k) => c + (q[k] - c) * t);
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1), v = y / H;
      // Strong in muscle, faint in fat and vessels.
      const depth = 0.30 * (1 - soft(Math.min(1, Math.abs(u - 0.38) / 0.24))) + 0.07;
      const streak = noise(v, 16, 1) * 0.35 + noise(v, 37, 2) * 0.4 + noise(v, 64, 3) * 0.25 - 0.5;
      const c = at(u).map((k) => Math.max(0, Math.min(255, k * (1 + streak * depth * 2))));
      image.data.set([...c, 255], (y * W + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  for (let q = 0.9; q > 0.2; q -= 0.05) {
    const out = canvas.toDataURL('image/webp', q);
    if (out.length < 4096) return out;
  }
  return '';
});
await browser.close();
// The host hands over at most 4 KB of text at a time.
if (!url) throw new Error('The texture is over 4 KB.');
writeFileSync(new URL('./textures.blood', import.meta.url), `/// Written by textures.mjs.
namespace heart

/// Tissues along u, with fibres across v. Repeats down v.
const TISSUE: str = "${url}"
`);
console.log(`${url.length} bytes`);
