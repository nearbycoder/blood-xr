// The two renderers share no code, so this is what keeps their formulas the same.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

async function picture(t, blend, path, create, scene) {
  const { page, errors, close } = await open(`/tests/e2e/gpu-scene.html${scene}`);
  t.after(close);
  await page.waitForFunction(() => window.ready);
  const ok = await page.evaluate(async ([from, name, mode]) => {
    const { [name]: make } = await import(from);
    const renderer = await window.start(make, {});
    if (!renderer.ready) return false;
    window.x.input[6] = mode;
    await window.frames(2);
    await renderer.ready();
    await window.frames(4);
    return true;
  }, [path, create, blend]);
  const png = ok && (await page.screenshot({ path: `dist/shots/parity-${create}-${blend}${scene.slice(1)}.png` }));
  assert.deepEqual(await page.evaluate(() => window.problems.map((p) => p.slice(0, 400))), []);
  assert.deepEqual(errors, []);
  return { page, png };
}

/** The mean difference of two pictures, and the share of their values that are further apart than 8, of 255. */
function difference(page, ...pngs) {
  return page.evaluate(async (urls) => {
    const [a, b] = await Promise.all(urls.map(async (url) => {
      const image = await createImageBitmap(await (await fetch(url)).blob());
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height).data;
    }));
    let sum = 0, off = 0;
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i] - b[i]);
      sum += d;
      if (d > 8) off++;
    }
    return [sum / a.length, off / a.length];
  }, pngs.map((png) => `data:image/png;base64,${png.toString('base64')}`));
}

for (const [name, blend, scene = ''] of [['in VR', 0], ['over the room', 1], ['through clear lenses', 2], ['of flesh and blood', 0, '?gore'], ['of models', 0, '?made'], ['of the moving lamp', 0, '?lamp'], ['of a town at night', 0, '?town'], ['of a town with a map of its streets', 0, '?streets'], ['of fine things', 0, '?fine'], ['of many looks in one mesh', 0, '?looks']]) {
  test(`WebGL2 and WebGPU draw the same picture ${name}`, async (t) => {
    const gl = await picture(t, blend, '/host/gl/renderer.js', 'createGLRenderer', scene);
    if (!gl.png) return t.skip('the WebGL2 renderer has no ready() yet');
    const gpu = await picture(t, blend, '/host/gpu/renderer.js', 'createGPURenderer', scene);
    const [mean, far] = await difference(gpu.page, gl.png, gpu.png);
    // Edges differ a little, because the two APIs place their samples differently.
    assert.ok(mean < 0.5 && far < 0.01, `mean difference ${mean} of 255, ${far} of values further than 8`);
  });
}

for (const [kind, path, create] of [['WebGL2', '/host/gl/renderer.js', 'createGLRenderer'], ['WebGPU', '/host/gpu/renderer.js', 'createGPURenderer']]) {
  test(`one mesh of many materials looks as its parts do, in ${kind}`, async (t) => {
    const apart = await picture(t, 0, path, create, '?apart');
    const joined = await picture(t, 0, path, create, '?looks');
    if (!apart.png) return t.skip(`no ${kind} here`);
    const [mean, far] = await difference(joined.page, apart.png, joined.png);
    assert.ok(mean < 0.02 && far < 0.0005, `mean difference ${mean} of 255, ${far} of values further than 8`);
  });
}

for (const [kind, path, create] of [['WebGL2', '/host/gl/renderer.js', 'createGLRenderer'], ['WebGPU', '/host/gpu/renderer.js', 'createGPURenderer']]) {
  test(`where a thing says so the real room shows, and nothing behind it, in ${kind}`, async (t) => {
    const { page, png } = await picture(t, 1, path, create, '?room');
    const [left, right] = await page.evaluate(async (url) => {
      const image = await createImageBitmap(await (await fetch(url)).blob());
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
      ctx.drawImage(image, 0, 0);
      const [x, y] = [image.width / 2, image.height / 2];
      return [-30, 30].map((dx) => [...ctx.getImageData(x + dx, y, 1, 1).data]);
    }, `data:image/png;base64,${png.toString('base64')}`);
    // Neither its own white, nor the ball and the light behind it.
    assert.deepEqual(left, [0, 0, 0, 255]);
    assert.ok(right[0] > 120, `the ball beside it: ${right}`);
  });
}
