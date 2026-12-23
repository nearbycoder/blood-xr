import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

/** Opens the fixture scene and starts the renderer in it. */
async function scene(t, options = {}, setup = {}) {
  const app = await open('/tests/e2e/gpu-scene.html', setup);
  t.after(app.close);
  const { page } = app;
  await page.waitForFunction(() => window.ready);
  app.started = await page.evaluate(async (o) => {
    const { createGPURenderer } = await import('/host/gpu/renderer.js');
    return Boolean(await window.start(createGPURenderer, o));
  }, options);
  /** Nothing may have gone wrong on the page or in WebGPU's validation. */
  app.clean = async () => {
    // Validation errors arrive once the GPU process has seen the commands.
    await page.evaluate(() => window.renderer.device.queue.onSubmittedWorkDone());
    assert.deepEqual(await page.evaluate(() => window.problems), []);
    assert.deepEqual(app.errors, []);
  };
  return app;
}

/** Draws one flat frame and reads pixels back, as [r, g, b, a], from fractions of the canvas. */
const pixels = (page, points) => page.evaluate(async (at) => {
  const canvas = document.querySelector('canvas');
  await window.frames(1);
  const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d');
  copy.drawImage(canvas, 0, 0);
  return at.map(([x, y]) => [...copy.getImageData(x * canvas.width, y * canvas.height, 1, 1).data]);
}, points);

const shot = (page, name) => page.screenshot({ path: `dist/shots/gpu-${name}.png` });

/** Mean difference per channel between two pictures of the same size, out of 255. */
const difference = (page, a, b) => page.evaluate(async (urls) => {
  const [one, two] = await Promise.all(urls.map(async (url) => {
    const image = await createImageBitmap(await (await fetch(url)).blob());
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(0, 0, image.width, image.height).data;
  }));
  let sum = 0;
  for (let i = 0; i < one.length; i++) sum += Math.abs(one[i] - two[i]);
  return sum / one.length;
}, [a, b].map((png) => `data:image/png;base64,${png.toString('base64')}`));

test('every shading model draws on a flat page', async (t) => {
  const { page, started, clean } = await scene(t);
  assert.ok(started);
  await page.evaluate(() => window.frames(3));
  const direct = await shot(page, 'flat');
  await page.evaluate(() => window.frames(8));
  const replayed = await shot(page, 'flat-bundled');
  const stats = await page.evaluate(() => window.renderer.stats);
  assert.equal(stats.bundled, true);
  assert.equal(stats.compiling, 0);
  assert.ok(stats.draws > 15 && stats.triangles > 10000);
  assert.equal(await difference(page, direct, replayed), 0);

  const [sky, unlit, red] = await pixels(page, [[0.5, 0.01], [0.12, 0.92], [0.5, 0.4]]);
  assert.ok(sky[2] > sky[0], `the sky is blue at the top: ${sky}`);
  // 0.1, 0.5, 0.9 through c / (1 + c) and the sRGB curve.
  [85, 156, 182].forEach((v, i) => assert.ok(Math.abs(unlit[i] - v) <= 2, `unlit is exact: ${unlit}`));
  assert.ok(red[0] > red[1] * 1.5, `the middle ball is red: ${red}`);
  await clean();
});

test('32-bit colour maths and no antialiasing look the same', async (t) => {
  const usual = await scene(t);
  await usual.page.evaluate(() => window.frames(2));
  const a = await shot(usual.page, 'flat');
  const plain = await scene(t, { f16: false, samples: 0, timing: false });
  await plain.page.evaluate(() => window.frames(2));
  const b = await shot(plain.page, 'flat-plain');
  assert.ok((await difference(plain.page, a, b)) < 1);
  await plain.clean();
});

test('a changing draw list, growing meshes and new materials stay valid', async (t) => {
  const { page, clean } = await scene(t);
  const result = await page.evaluate(async () => {
    const abi = await import('/host/abi.js');
    const { renderer, x } = window;
    await window.frames(6);
    const full = renderer.stats.draws;
    x.out[abi.OUT_DRAWS] -= 3;
    await window.frames(1);
    const fewer = { draws: renderer.stats.draws, bundled: renderer.stats.bundled };
    x.out[abi.OUT_DRAWS] += 3;
    // Large enough to outgrow the vertex and index buffers.
    const verts = new Float32Array(60000 * 8);
    for (let i = 0; i < 60000; i++) verts.set([Math.sin(i), Math.cos(i), 0, 0, 0, 1, 0, 0], i * 8);
    renderer.setMesh(9, verts, Uint32Array.from({ length: 120000 }, (_, i) => i % 60000));
    renderer.setMesh(9, verts.subarray(0, 240), new Uint32Array([0, 1, 2]));
    x.draws[0] = 9;
    await window.frames(6);
    x.draws[0] = 3;
    // A material nobody has compiled yet: additive and lit.
    x.materials[abi.MATERIAL_STRIDE + abi.MAT_FLAGS] = abi.MATF_ADDITIVE;
    x.out[abi.OUT_MATERIAL_REV]++;
    await window.frames(1);
    await renderer.ready();
    await window.frames(1);
    return { full, fewer, after: renderer.stats.draws };
  });
  assert.deepEqual(result.fewer, { draws: result.full - 3, bundled: false });
  assert.equal(result.after, result.full);
  await shot(page, 'changed');
  await clean();
});

test('compressed textures upload, and bad ones are reported', async (t) => {
  const { page } = await scene(t);
  const result = await page.evaluate(async () => {
    const { renderer } = window;
    // One ASTC block of a single colour: void extent, then 16-bit red, green, blue and alpha.
    const block = [0xfc, 0xfd, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0xff, 0xff];
    const level = (n) => new Uint8Array(Array.from({ length: n }, () => block).flat());
    const has = renderer.capabilities.textures.includes('astc');
    if (has) {
      renderer.setTexture(2, { format: 'astc-4x4-unorm-srgb', width: 8, height: 8, levels: [level(4), level(1), level(1), level(1)] });
    }
    await window.frames(2);
    await renderer.device.queue.onSubmittedWorkDone();
    const before = window.problems.length;
    renderer.setTexture(3, { format: 'pvrtc', width: 4, height: 4, levels: [new Uint8Array(8)] });
    // The wrong amount of data is WebGPU's to catch, and must reach the page too.
    renderer.setTexture(3, { format: 'rgba8unorm', width: 4, height: 4, levels: [new Uint8Array(64), new Uint8Array(16), new Uint8Array(4), new Uint8Array(4)] });
    await renderer.device.queue.onSubmittedWorkDone();
    return { has, before, problems: window.problems };
  });
  assert.equal(result.before, 0);
  assert.match(result.problems[0], /pvrtc/);
  assert.match(result.problems[1], /mip/i);
  if (result.has) await shot(page, 'astc');
});

test('a missing font hides text and nothing else', async (t) => {
  const { page } = await scene(t, { font: '/no-such-font.png' });
  const drawn = await page.evaluate(async () => {
    const { createGPURenderer } = await import('/host/gpu/renderer.js');
    const canvas = new OffscreenCanvas(64, 64);
    const problems = [];
    const other = await createGPURenderer(canvas, { font: '/no-such-font.png', onerror: (e) => problems.push(e.message) });
    window.x.meshRev = window.x.materialRev = 0;
    window.x.sync(other);
    await other.ready();
    other.begin(window.x);
    other.drawFlat(window.x);
    await other.device.queue.onSubmittedWorkDone();
    const { draws } = other.stats;
    other.dispose();
    return { draws, problems };
  });
  assert.ok(drawn.draws > 15);
  assert.deepEqual(drawn.problems, []);
});

test('a lost device comes back with everything it had', async (t) => {
  const { page, clean } = await scene(t);
  await page.evaluate(() => window.frames(4));
  const before = await shot(page, 'flat');
  await page.evaluate(() => window.renderer.device.destroy());
  await page.waitForFunction(() => window.lost && !window.renderer.lost);
  assert.equal(await page.evaluate(() => window.lost.recovered), true);
  await page.evaluate(async () => {
    await window.frames(1);
    await window.renderer.ready();
    await window.frames(2);
  });
  assert.ok((await difference(page, before, await shot(page, 'recovered'))) < 0.1);
  await clean();
});

test('asked for a headset, it leaves the canvas to WebGL2 when WebGPU has none', async (t) => {
  const { page, close } = await open('/tests/e2e/gpu-scene.html');
  t.after(close);
  const result = await page.evaluate(async () => {
    delete window.XRGPUBinding;
    const { createGPURenderer } = await import('/host/gpu/renderer.js');
    const canvas = document.createElement('canvas');
    return [await createGPURenderer(canvas, { xr: true }), Boolean(canvas.getContext('webgl2'))];
  });
  assert.deepEqual(result, [null, true]);
});

/** Enters an emulated session and waits for the frames that follow `frames`. */
async function enter(page, mode, options, count = 12) {
  await page.evaluate(([m, o]) => window.enter(m, o), [mode, options]);
  await page.waitForFunction((n) => window.xrFrames > n, count);
}

test('both eyes draw in a WebGPU session', async (t) => {
  const { page, started, clean } = await scene(t, { xr: true }, { headset: true });
  assert.ok(started);
  await page.evaluate(() => { window.headset.stereoEnabled = true; });
  await enter(page, 'immersive-vr', { samples: 4 });
  assert.equal(await page.evaluate(() => window.renderer.stats.bundled), true);
  await shot(page, 'xr');
  // The same session at another resolution, then without antialiasing, then with a new device.
  await page.evaluate(() => { window.renderer.scale = 0.5; });
  await page.waitForFunction(() => window.renderer.layer.textureWidth === 320);
  // Two settings at once, one of which needs new pipelines: the last word wins.
  await page.evaluate(() => { window.renderer.samples = 0; window.renderer.scale = 0.75; });
  await page.waitForFunction(() => window.renderer.capabilities.msaa === 1 && window.renderer.layer.textureWidth === 480);
  await page.evaluate(() => window.renderer.device.destroy());
  await page.waitForFunction(() => window.lost?.recovered && !window.renderer.lost);
  const from = await page.evaluate(() => window.xrFrames);
  await page.waitForFunction((n) => window.xrFrames > n + 5, from);
  await shot(page, 'xr-recovered');
  await page.evaluate(() => window.session.end());
  await page.evaluate(() => { window.renderer.unbindSession(); window.x.input[6] = 0; });
  await clean();
});

test('a session with 0..1 depth, as the specification has it, looks the same as one with -1..1', async (t) => {
  const pictures = [];
  for (const zeroToOne of [false, true]) {
    const { page, clean } = await scene(t, { xr: true }, { headset: true });
    const changed = await page.evaluate((change) => {
      const { get } = Object.getOwnPropertyDescriptor(XRView.prototype, 'projectionMatrix');
      if (!change) return get !== undefined;
      Object.defineProperty(XRView.prototype, 'projectionMatrix', {
        get() {
          const m = new Float32Array(get.call(this));
          for (let c = 0; c < 4; c++) m[c * 4 + 2] = 0.5 * (m[c * 4 + 2] + m[c * 4 + 3]);
          return m;
        },
      });
      return true;
    }, zeroToOne);
    assert.ok(changed);
    await enter(page, 'immersive-vr');
    pictures.push(await shot(page, `xr-${zeroToOne ? '0-1' : 'gl'}-depth`));
    await clean();
    if (zeroToOne) assert.ok((await difference(page, ...pictures)) < 0.01);
  }
});

test('hello runs unchanged on WebGPU', async (t) => {
  const { page, errors, close } = await open('/tests/e2e/gpu-scene.html');
  t.after(close);
  await page.route('**/host/gl/renderer.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: "export { createGPURenderer as createGLRenderer } from '/host/gpu/renderer.js';",
  }));
  await page.goto(new URL('/demos/hello/', page.url()).href);
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 30);
  assert.equal(await page.evaluate(() => window.app.renderer.kind), 'webgpu');
  assert.ok(await page.evaluate(() => window.app.renderer.stats.draws >= 2));
  await shot(page, 'hello');
  assert.deepEqual(errors, []);
});

/** The left eye's pixels, straight from the layer: [share exactly zero, share lit, highest alpha]. */
const coverage = (page) => page.evaluate(() => new Promise((done) => {
  const { renderer, session } = window;
  const { device } = renderer;
  const draw = renderer.drawXR;
  renderer.drawXR = async function (...args) {
    draw.apply(this, args);
    renderer.drawXR = draw;
    const texture = renderer.binding.getViewSubImage(renderer.layer, args[2].views[0]).colorTexture;
    const { width, height } = texture;
    const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
    const buffer = device.createBuffer({ size: bytesPerRow * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const data = new Uint8Array(buffer.getMappedRange());
    let empty = 0, lit = 0, over = 0;
    for (let y = 0; y < height; y++) {
      for (let at = y * bytesPerRow; at < y * bytesPerRow + width * 4; at += 4) {
        const most = Math.max(data[at], data[at + 1], data[at + 2]);
        if (most === 0 && data[at + 3] === 0) empty++;
        if (most > 0) lit++;
        if (most > data[at + 3]) over++;
      }
    }
    done({ empty: empty / (width * height), lit: lit / (width * height), over: over / (width * height), blend: session.environmentBlendMode });
  };
}));

for (const blend of ['alpha-blend', 'additive']) {
  test(`in AR with ${blend}, empty space is exactly nothing`, async (t) => {
    const { page, clean } = await scene(t, { xr: true }, { headset: true });
    await page.evaluate((mode) => {
      const { requestSession } = navigator.xr;
      navigator.xr.requestSession = async function (...args) {
        const session = await requestSession.apply(this, args);
        Object.defineProperty(session, 'environmentBlendMode', { value: mode });
        return session;
      };
    }, blend);
    await enter(page, 'immersive-ar');
    const seen = await coverage(page);
    assert.equal(seen.blend, blend);
    assert.ok(seen.empty > 0.3, `the room shows: ${JSON.stringify(seen)}`);
    assert.ok(seen.lit > 0.2, `and so does the scene: ${JSON.stringify(seen)}`);
    await shot(page, `ar-${blend}`);
    await clean();
  });
}

test('what the host draws over a world has materials of its own, and no wall hides it', async (t) => {
  const { page, clean } = await scene(t);
  const seen = await page.evaluate(async () => {
    const { overlaid } = await import('/tests/e2e/gl-fixture.js');
    const canvas = document.querySelector('canvas');
    return overlaid(renderer, async (x) => {
      renderer.begin(x);
      await renderer.ready?.();
      for (let i = 0; i < 5; i++) {
        renderer.begin(x);
        renderer.drawFlat(x);
      }
      const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d');
      copy.drawImage(canvas, 0, 0);
      return [0.5, 0.1].map((at) => [...copy.getImageData(at * canvas.width, canvas.height / 2, 1, 1).data]);
    });
  });
  assert.deepEqual(seen, { with: ['green', 'red'], reset: ['green', 'none'], without: ['red', 'red'] });
  await clean();
});
