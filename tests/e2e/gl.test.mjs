// The WebGL2 renderer on a flat page, drawn by the real GPU.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

const NIGHT = {
  top: [0.004, 0.006, 0.02], horizon: [0.05, 0.03, 0.08], ground: [0.01, 0.008, 0.015],
  sunColor: [1.2, 1.1, 1.4], sun: [-0.5, -0.6, -0.6],
};

async function scene(t) {
  const at = await open('/tests/e2e/gl-scene.html');
  t.after(at.close);
  await at.page.waitForFunction(() => window.loaded);
  await at.page.evaluate(async () => {
    const canvas = document.querySelector('canvas');
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    window.renderer = await createGLRenderer(canvas);
    window.gl = renderer.gl;
    window.draw = (x) => {
      renderer.begin(x);
      renderer.drawFlat(x);
    };
    // Off-centre probes: [x, y] from the bottom left, as fractions.
    window.probe = (x, y) => fixture.pixel(gl, Math.floor(x * canvas.width), Math.floor(y * canvas.height));
  });
  return at;
}

test('every shading model draws without a GL error', async (t) => {
  const { page, errors } = await scene(t);
  for (const [name, env] of [['day', {}], ['fog', { fogStart: 4, fogEnd: 25 }], ['night', { ...NIGHT, fogStart: 5, fogEnd: 28 }]]) {
    const result = await page.evaluate(async (env) => {
      const x = await fixture.showcase(renderer, { env });
      renderer.begin(x);
      await renderer.ready();
      for (let i = 0; i < 24; i++) {
        await fixture.nextFrame();
        draw(x);
      }
      return { stats: renderer.stats, gl: fixture.glErrors(gl), waiting: renderer.programs.waiting.length };
    }, env);
    await page.screenshot({ path: `dist/shots/gl-${name}.png` });
    assert.deepEqual(result.gl, []);
    assert.equal(result.waiting, 0);
    assert.equal(result.stats.draws, 22);
    assert.ok(result.stats.triangles > 30000);
    assert.ok(result.stats.programSwitches <= 13);
  }
  assert.deepEqual(errors, []);
});

test('every shading model compiles as it is, see-through and in fog, with and without a texture', async (t) => {
  const { page } = await scene(t);
  const bad = await page.evaluate(async () => {
    const abi = await import('/host/abi.js');
    const sources = await import('/host/gl/shaders.js');
    const { KEY_BLEND, KEY_FOG, KEY_TEXTURE, KEY_TWO_SIDED, normalizeKey, programSource, shadeKey } = sources;
    const seen = new Set();
    const bad = [];
    for (const [name, shade] of Object.entries(abi).filter(([k]) => k.startsWith('SHADE_'))) {
      for (const more of [0, KEY_BLEND, KEY_FOG, KEY_TEXTURE, KEY_TWO_SIDED, KEY_BLEND | KEY_FOG]) {
        const key = normalizeKey(shadeKey(shade) | more);
        if (seen.has(key)) continue;
        seen.add(key);
        const source = programSource(key);
        for (const [type, text] of [[gl.VERTEX_SHADER, source.vertex ?? source[0]], [gl.FRAGMENT_SHADER, source.fragment ?? source[1]]]) {
          const s = gl.createShader(type);
          gl.shaderSource(s, text);
          gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) bad.push(`${name} + ${more}: ${gl.getShaderInfoLog(s)}`);
          gl.deleteShader(s);
        }
      }
    }
    return bad;
  });
  assert.deepEqual(bad, []);
});

test('a warm frame creates no objects', async (t) => {
  const { page, errors } = await scene(t);
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(async () => {
    window.x = await fixture.showcase(renderer, {});
    renderer.begin(x);
    await renderer.ready();
    // What the renderer allocates is the question, and without a GPU drawing takes most of the time.
    gl.drawElementsInstanced = () => {};
    window.frames = (n) => { for (let i = 0; i < n; i++) draw(x); };
    frames(3000);
  });
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  await page.evaluate(() => frames(1000));
  const { profile } = await cdp.send('HeapProfiler.stopSampling');
  let bytes = 0;
  const visit = (node) => {
    if (node.callFrame.url.includes('/host/gl/')) bytes += node.selfSize;
    node.children.forEach(visit);
  };
  visit(profile.head);
  // V8 boxes the few fractions it passes to WebGL, some 40 bytes. One small object would go over.
  assert.ok(bytes / 1000 < 64, `${bytes / 1000} bytes a frame`);
  assert.deepEqual(errors, []);
});

test('draws look at their own instances, and offsets follow when they move', async (t) => {
  const { page } = await scene(t);
  const seen = await page.evaluate(async () => {
    const { abi, cube, quad, materials, experience, camera } = fixture;
    const mesh = quad();
    renderer.setMesh(0, mesh.vertices, mesh.indices);
    renderer.setMaterials(materials([{ shade: abi.SHADE_UNLIT, color: [0, 0, 0], emissive: [9, 0, 0] }, { shade: abi.SHADE_UNLIT, color: [0, 0, 0], emissive: [0, 9, 0] }]), 2);
    const x = experience();
    camera(x, 0, [0, 0, 2]);
    const left = { pos: [-0.8, 0, 0] }, right = { pos: [0.8, 0, 0] }, away = { pos: [0, 50, 0] };
    renderer.begin(x);
    await renderer.ready();
    const out = [];
    // The second draw starts at instance 1, then 3, then 1 again, over more frames than the ring holds.
    for (const pad of [0, 2, 0, 2, 2, 2, 2, 0]) {
      x.setDraws([{ mesh: 0, material: 0, at: [left, ...Array(pad).fill(away)] }, { mesh: 0, material: 1, at: [right] }]);
      draw(x);
      out.push([probe(0.28, 0.5), probe(0.72, 0.5)].map(([r, g]) => (r > 200 ? 'red' : g > 200 ? 'green' : 'none')).join());
    }
    // Meshes can be replaced, and an empty one draws nothing.
    renderer.setMesh(0, new Float32Array(0), new Uint32Array(0));
    draw(x);
    const empty = renderer.stats.draws;
    const box = cube();
    renderer.setMesh(0, box.vertices, box.indices);
    draw(x);
    return { out, empty, triangles: renderer.stats.triangles, gl: fixture.glErrors(gl) };
  });
  assert.deepEqual(new Set(seen.out), new Set(['red,green']));
  assert.equal(seen.empty, 0);
  assert.equal(seen.triangles, 24);
  assert.deepEqual(seen.gl, []);
});

test('see-through displays get black where there is nothing, and no sky', async (t) => {
  const { page } = await scene(t);
  const seen = await page.evaluate(async () => {
    const { abi } = fixture;
    const out = {};
    for (const [name, blend] of [['opaque', abi.BLEND_OPAQUE], ['alpha', abi.BLEND_ALPHA], ['additive', abi.BLEND_ADDITIVE]]) {
      const x = await fixture.showcase(renderer, { blend, env: { fogStart: 5, fogEnd: 20 } });
      // Only a far wall, past the end of the fog, and a near one.
      const wall = (pos, scale) => ({ pos, scale: [scale, scale, 1] });
      x.setDraws([{ mesh: fixture.QUAD, material: 5, at: [wall([-20, 1.6, -40], 20), wall([0.8, 1.6, -2], 0.6)] }]);
      fixture.camera(x, 0, [0, 1.6, 0], {});
      renderer.begin(x);
      await renderer.ready();
      draw(x);
      out[name] = { sky: probe(0.5, 0.95), far: probe(0.25, 0.5), near: probe(0.72, 0.5) };
    }
    out.gl = fixture.glErrors(gl);
    return out;
  });
  assert.deepEqual(seen.gl, []);
  assert.ok(seen.opaque.sky[2] > 80);
  assert.ok(seen.opaque.far[2] > 80, 'fog takes on the sky');
  for (const name of ['alpha', 'additive']) {
    assert.deepEqual(seen[name].sky.slice(0, 3), [0, 0, 0]);
    assert.deepEqual(seen[name].far.slice(0, 3), [0, 0, 0], 'fog dissolves');
    assert.ok(seen[name].near[0] > 80);
  }
});

test('a surface whose program is still compiling is drawn plain, not left out', async (t) => {
  const { page, errors } = await scene(t);
  const seen = await page.evaluate(async () => {
    const { abi, quad, materials, experience, camera } = fixture;
    const mesh = quad();
    renderer.setMesh(0, mesh.vertices, mesh.indices);
    renderer.setMaterials(materials([
      { shade: abi.SHADE_LIT, color: [0, 9, 0] },
      { shade: abi.SHADE_MADE, flags: abi.MATF_TWO_SIDED, color: [9, 0, 0], params: [1, 3, 1, 0] },
    ]), 2);
    const x = experience();
    x.setDraws([{ mesh: 0, material: 0, at: [{ pos: [-0.8, 0, 0] }] }, { mesh: 0, material: 1, at: [{ pos: [0.8, 0, 0] }] }]);
    camera(x, 0, [0, 0, 2]);
    renderer.begin(x);
    await renderer.ready();
    for (const [key, entry] of renderer.programs.byKey) if (key >> 19 & 1) entry.ready = null;
    draw(x);
    return { draws: renderer.stats.draws, red: probe(0.7, 0.5), gl: fixture.glErrors(gl) };
  });
  assert.deepEqual(seen.gl, []);
  assert.equal(seen.draws, 2);
  assert.ok(seen.red[0] > 150 && seen.red[1] < 120, String(seen.red));
  assert.deepEqual(errors, []);
});

test('a texture that has not arrived shows the plain colour, and text waits for its font', async (t) => {
  const { page, errors } = await scene(t);
  await page.route('**/assets/font/atlas.png', (route) => route.fulfill({ status: 404 }));
  const seen = await page.evaluate(async () => {
    const { abi, quad, materials, experience, camera } = fixture;
    const mesh = quad();
    renderer.setMesh(0, mesh.vertices, mesh.indices);
    renderer.setMaterials(materials([
      { shade: abi.SHADE_UNLIT, texture: 7, color: [9, 0, 0] }, { shade: abi.SHADE_TEXT, color: [9, 9, 9] },
    ]), 2);
    const x = experience();
    x.setDraws([{ mesh: 0, material: 0, at: [{ pos: [-0.8, 0, 0] }] }, { mesh: 0, material: 1, at: [{ pos: [0.8, 0, 0], param: 72 }] }]);
    camera(x, 0, [0, 0, 2]);
    renderer.begin(x);
    await renderer.ready();
    draw(x);
    const before = { red: probe(0.28, 0.5), draws: renderer.stats.draws };
    renderer.setTexture(7, await fixture.checker());
    renderer.setTexture(abi.TEX_FONT, await fixture.font());
    draw(x);
    // Row 0 of the picture is at v = 0, the bottom of the quad: red at the left, green at the right.
    const after = { draws: renderer.stats.draws, bottomLeft: probe(0.2, 0.35), bottomRight: probe(0.34, 0.35), topLeft: probe(0.2, 0.65), stem: probe(0.665, 0.5) };
    return { before, after, gl: fixture.glErrors(gl) };
  });
  assert.deepEqual(seen.gl, []);
  assert.ok(seen.before.red[0] > 200 && seen.before.red[1] < 40);
  assert.equal(seen.before.draws, 1);
  assert.equal(seen.after.draws, 2);
  assert.ok(seen.after.bottomLeft[0] > 200);
  assert.ok(seen.after.bottomRight[0] < 40);
  assert.ok(seen.after.topLeft[0] < 40);
  assert.deepEqual(errors.filter((e) => !e.includes('404')), []);
});

test('a lost context comes back with everything in it', async (t) => {
  const { page, errors } = await scene(t);
  const seen = await page.evaluate(async () => {
    const x = await fixture.showcase(renderer, {});
    renderer.begin(x);
    await renderer.ready();
    draw(x);
    const before = fixture.readCanvas(gl);
    const closed = await fixture.checker();
    renderer.setTexture(9, closed);
    closed.close();
    let missing = null;
    renderer.onTexturesLost = (ids) => { missing = ids; };
    const lose = gl.getExtension('WEBGL_lose_context');
    const event = (name) => new Promise((done) => gl.canvas.addEventListener(name, done, { once: true }));
    let waiting = event('webglcontextlost');
    lose.loseContext();
    await waiting;
    draw(x); // must be harmless
    waiting = event('webglcontextrestored');
    await new Promise((done) => setTimeout(done, 50));
    lose.restoreContext();
    await waiting;
    fixture.glErrors(gl);
    renderer.begin(x);
    await renderer.ready();
    draw(x);
    return { apart: fixture.difference(before, fixture.readCanvas(gl)), draws: renderer.stats.draws, missing, gl: fixture.glErrors(gl) };
  });
  assert.deepEqual(seen.gl, []);
  assert.equal(seen.draws, 22);
  assert.ok(seen.apart < 0.1, `${seen.apart}`);
  assert.deepEqual(seen.missing, [9]);
  assert.deepEqual(errors, []);
});

test('what the host draws over a world has materials of its own, and no wall hides it', async (t) => {
  const { page, errors } = await scene(t);
  const seen = await page.evaluate(() => fixture.overlaid(renderer, async (x) => {
    renderer.begin(x);
    await renderer.ready();
    for (let i = 0; i < 5; i++) draw(x);
    return [probe(0.5, 0.5), probe(0.1, 0.5)];
  }));
  assert.deepEqual(seen, { with: ['green', 'red'], reset: ['green', 'none'], without: ['red', 'red'] });
  assert.deepEqual(await page.evaluate(() => fixture.glErrors(gl)), []);
  assert.deepEqual(errors, []);
});

test('a mesh that streams gives everything back when it changes kind or the experience ends', async (t) => {
  const { page, errors } = await scene(t);
  const seen = await page.evaluate(() => {
    let made = 0;
    for (const kind of ['Buffer', 'VertexArray']) {
      const { [`create${kind}`]: create, [`delete${kind}`]: free } = gl;
      gl[`create${kind}`] = () => (made++, create.call(gl));
      gl[`delete${kind}`] = (it) => (made--, free.call(gl, it));
    }
    const vertices = new Float32Array(24);
    const indices = new Uint32Array([0, 1, 2]);
    renderer.setMesh(0, vertices, indices);
    const still = made;
    renderer.streamMesh(0, vertices, 24, indices, 3);
    const streaming = made;
    renderer.streamMesh(0, vertices, 24, indices, 0);
    const again = made;
    renderer.setMesh(0, vertices, indices);
    const back = made;
    renderer.streamMesh(1, vertices, 24, indices, 3);
    renderer.reset();
    return { streams: streaming > still, again: again - streaming, back: back - still, left: made, gl: fixture.glErrors(gl) };
  });
  assert.deepEqual(seen, { streams: true, again: 0, back: 0, left: 0, gl: [] });
  assert.deepEqual(errors, []);
});
