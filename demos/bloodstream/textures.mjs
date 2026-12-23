// Paints the one texture and writes it into textures.blood as a data URL, so the module needs no file
// beside it: node demos/bloodstream/textures.mjs (needs Chrome)
//
// It isn't a picture but a table of colours. Across is how much light comes through; up is a slow
// noise, and a vein runs wherever that noise passes a chosen value. Meshes carry both as uv, so a
// coarse mesh gets colours and veins with crisp edges. The top quarter is for the cells, from the thin
// middle of a disc to its rim.
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const url = await page.evaluate(() => {
  const SIZE = 64;
  const soft = (a, b, x) => {
    const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
    return t * t * (3 - 2 * t);
  };
  // Linear colours at even steps.
  const TISSUE = [[0.012, 0.0015, 0.003], [0.06, 0.004, 0.007], [0.2, 0.011, 0.013], [0.5, 0.04, 0.03], [0.86, 0.15, 0.08], [1, 0.4, 0.2]];
  const CELL = [[1, 0.13, 0.07], [0.86, 0.085, 0.05], [0.62, 0.04, 0.03], [0.42, 0.018, 0.018], [0.4, 0.016, 0.018], [0.72, 0.06, 0.045]];
  const ramp = (stops, u) => {
    const x = Math.min(Math.max(u, 0), 1) * (stops.length - 1);
    const i = Math.min(Math.floor(x), stops.length - 2);
    return stops[i].map((a, k) => a + (stops[i + 1][k] - a) * (x - i));
  };
  const encode = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = (x + 0.5) / SIZE;
      const v = (y + 0.5) / SIZE;
      let c = v > 0.78 ? ramp(CELL, u) : ramp(TISSUE, u);
      if (v <= 0.78) {
        const wide = 1 - soft(0.012, 0.05, Math.abs(v - 0.37));
        const fine = 1 - soft(0.004, 0.022, Math.abs(v - 0.5));
        const dark = [c[0] * 0.3 + 0.012, c[1] * 0.18, c[2] * 0.35 + 0.006];
        const red = [c[0] * 0.62, c[1] * 0.25, c[2] * 0.3];
        c = c.map((a, k) => a + (dark[k] - a) * wide * 0.85);
        c = c.map((a, k) => a + (red[k] - a) * fine * 0.8);
      }
      image.data.set([...c.map(encode), 255], (y * SIZE + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL('image/webp', 0.92);
});
await browser.close();
if (url.length > 4096) throw new Error(`${url.length} bytes; the host hands over at most 4096`);
writeFileSync(new URL('./textures.blood', import.meta.url), `/// Written by textures.mjs.
namespace bloodstream

/// Colours by how much light comes through (u) and by where the veins run (v).
const FLESH: str = "${url}"
`);
console.log(`${url.length} bytes`);
