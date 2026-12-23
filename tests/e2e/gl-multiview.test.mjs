// Both eyes in one pass, on a software GPU that has OVR_multiview2. Each layer must match a plain
// render of that eye's camera.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });
const SIZE = 400;

async function scene(t) {
  const at = await open('/tests/e2e/gl-scene.html', { multiview: true, viewport: { width: SIZE, height: SIZE } });
  t.after(at.close);
  await at.page.waitForFunction(() => window.loaded);
  await at.page.evaluate(async (size) => {
    const canvas = document.querySelector('canvas');
    canvas.width = canvas.height = size;
    window.renderer = await createGLRenderer(canvas);
    window.gl = renderer.gl;
    /** Eyes far apart and skewed like a headset's, so a mix-up can't pass for the right picture. */
    window.lookFrom = (x, view, eye) => fixture.camera(x, view, [eye ? 0.4 : -0.4, 1.6, 0.6], {
      yaw: eye ? -0.1 : 0.1, pitch: -0.12, fov: 1.5, aspect: 1, shift: eye ? 0.15 : -0.15,
    });
    window.flat = (x, eye) => {
      lookFrom(x, 0, eye);
      renderer.begin(x);
      renderer.drawFlat(x);
      return fixture.readCanvas(gl);
    };
    window.stereo = (x, { session, pose }) => {
      session.nextFrame();
      lookFrom(x, 0, 0);
      lookFrom(x, 1, 1);
      renderer.begin(x);
      renderer.drawXR(x, null, pose);
      return session.renderState.layers[0];
    };
  }, SIZE);
  return at;
}

for (const reversed of [false, true]) {
  test(`one pass draws each eye's own view${reversed ? ', whichever layer it is given' : ''}`, async (t) => {
    const { page, errors } = await scene(t);
    const seen = await page.evaluate(async ({ size, reversed }) => {
      const x = await fixture.showcase(renderer, { env: { fogStart: 4, fogEnd: 25 } });
      renderer.begin(x);
      await renderer.ready();
      const plain = [flat(x, 0), flat(x, 1)];
      const flatStats = { ...renderer.stats };
      const headset = fixture.fakeHeadset(gl, { width: size, height: size, reversed });
      const capabilities = { ...await renderer.bindSession(headset.session, { scale: 1.2, foveation: 0.25, samples: 4 }) };
      const waiting = renderer.programs.waiting.length;
      const layer = stereo(x, headset);
      const eyes = [reversed ? 1 : 0, reversed ? 0 : 1].map((i) => fixture.readLayer(gl, layer.color, i, size, size));
      return {
        capabilities, waiting, init: headset.calls.init, foveation: layer.fixedFoveation,
        left: fixture.difference(eyes[0], plain[0]), right: fixture.difference(eyes[1], plain[1]), apart: fixture.difference(eyes[0], eyes[1]),
        stats: { ...renderer.stats }, flatStats, gl: fixture.glErrors(gl), picture: fixture.picture([...eyes, ...plain], size, size),
      };
    }, { size: SIZE, reversed });
    writeFileSync('dist/shots/gl-multiview.png', Buffer.from(seen.picture.split(',')[1], 'base64'));
    assert.deepEqual(seen.gl, []);
    assert.deepEqual(errors, []);
    assert.equal(seen.capabilities.multiview, true);
    assert.equal(seen.waiting, 0, 'the first frame waits for no shader');
    assert.equal(seen.init.textureType, 'texture-array');
    assert.equal(seen.init.depthFormat, 0x81a6, 'the headset brings its own depth');
    assert.equal(seen.init.scaleFactor, 1.2);
    assert.equal(seen.foveation, 0.25);
    assert.equal(seen.stats.draws, seen.flatStats.draws, 'one set of draws for both eyes');
    // The canvas has MSAA and OVR_multiview2 has none, so edges differ a little.
    assert.ok(seen.left < 2, `left eye differs by ${seen.left}`);
    assert.ok(seen.right < 2, `right eye differs by ${seen.right}`);
    assert.ok(seen.apart > 8, `eyes differ by only ${seen.apart}`);
  });
}

test('OCULUS_multiview is preferred, with MSAA, and depth is dropped at the end of the pass', async (t) => {
  const { page, errors } = await scene(t);
  const seen = await page.evaluate(async (size) => {
    // This GPU lacks the extension, so stand in for it on top of the one it has.
    const ovr = gl.getExtension('OVR_multiview2');
    const calls = [];
    const oculus = {
      framebufferTextureMultisampleMultiviewOVR(target, point, texture, level, samples, first, views) {
        calls.push([point === gl.COLOR_ATTACHMENT0 ? 'color' : 'depth', samples, views]);
        ovr.framebufferTextureMultiviewOVR(target, point, texture, level, first, views);
      },
    };
    const get = gl.getExtension.bind(gl);
    gl.getExtension = (name) => (name === 'OCULUS_multiview' ? oculus : get(name));
    const invalidate = gl.invalidateFramebuffer.bind(gl);
    gl.invalidateFramebuffer = (target, points) => {
      calls.push(['invalidate', points[0] === gl.DEPTH_ATTACHMENT]);
      invalidate(target, points);
    };
    const bind = gl.bindFramebuffer.bind(gl);
    const targets = [];
    gl.bindFramebuffer = (target, f) => { targets.push(f); bind(target, f); };
    const x = await fixture.showcase(renderer, {});
    const headset = fixture.fakeHeadset(gl, { width: size, height: size });
    const { msaa } = await renderer.bindSession(headset.session, { samples: 4 });
    stereo(x, headset);
    const first = calls.splice(0);
    targets.length = 0;
    stereo(x, headset);
    return { msaa, first, second: calls.splice(0), targets: new Set(targets).size, gl: fixture.glErrors(gl) };
  }, SIZE);
  assert.deepEqual(seen.gl, []);
  assert.deepEqual(errors, []);
  assert.equal(seen.msaa, 4);
  assert.deepEqual(seen.first, [['color', 4, 2], ['color', 4, 2], ['depth', 4, 2], ['invalidate', true]]);
  assert.deepEqual(seen.second, [['color', 4, 2], ['depth', 4, 2], ['invalidate', true]]);
  assert.equal(seen.targets, 1, 'one target for the whole frame');
});

test('see-through sessions leave empty space at zero in both layers', async (t) => {
  const { page } = await scene(t);
  const seen = await page.evaluate(async (size) => {
    const x = await fixture.showcase(renderer, { blend: fixture.abi.BLEND_ADDITIVE });
    x.setDraws([{ mesh: fixture.SPHERE, material: 5, at: [{ pos: [0, 1.6, -3], scale: [1, 1, 1] }] }]);
    const headset = fixture.fakeHeadset(gl, { width: size, height: size, blend: 'additive' });
    await renderer.bindSession(headset.session);
    const layer = stereo(x, headset);
    return [0, 1].map((i) => {
      const pixels = fixture.readLayer(gl, layer.color, i, size, size);
      let empty = 0, solid = 0, other = 0;
      for (let p = 0; p < pixels.length; p += 4) {
        const light = pixels[p] + pixels[p + 1] + pixels[p + 2];
        if (light === 0 && pixels[p + 3] === 0) empty++;
        else if (light > 0 && pixels[p + 3] === 255) solid++;
        else other++;
      }
      return { empty, solid, other };
    });
  }, SIZE);
  for (const eye of seen) {
    assert.ok(eye.empty > 100000);
    assert.ok(eye.solid > 1000);
    assert.equal(eye.other, 0);
  }
});

test('scale and samples change mid-session, once the browser switches layers', async (t) => {
  const { page, errors } = await scene(t);
  const seen = await page.evaluate(async (size) => {
    const x = await fixture.showcase(renderer, {});
    const headset = fixture.fakeHeadset(gl, { width: size, height: size });
    await renderer.bindSession(headset.session);
    const before = stereo(x, headset);
    renderer.foveation = 1;
    renderer.scale = 0.8;
    // Still this frame: the old layer is the one on show.
    renderer.begin(x);
    renderer.drawXR(x, null, headset.pose);
    const early = Boolean(before.destroyed);
    const after = stereo(x, headset);
    const out = { early, late: before.destroyed, changed: before !== after, scale: headset.calls.init.scaleFactor, foveation: after.fixedFoveation };
    renderer.unbindSession();
    out.freed = after.destroyed;
    // A page needs programs of its own. Where they can't compile aside, each frame finishes one.
    await renderer.ready();
    flat(x, 0);
    return { ...out, draws: renderer.stats.draws, gl: fixture.glErrors(gl) };
  }, SIZE);
  assert.deepEqual(seen, { early: false, late: true, changed: true, scale: 0.8, foveation: 1, freed: true, draws: 22, gl: [] });
  assert.deepEqual(errors, []);
});

test('a headset that refuses to draw both eyes at once gets them one by one', async (t) => {
  const { page } = await scene(t);
  const seen = await page.evaluate(async (size) => {
    const x = await fixture.showcase(renderer, {});
    const headset = fixture.fakeHeadset(gl, { width: size, height: size });
    await renderer.bindSession(headset.session);
    const real = gl.getError.bind(gl);
    let asked = 0;
    gl.getError = () => { asked++; return renderer.capabilities.multiview ? gl.INVALID_FRAMEBUFFER_OPERATION : real(); };
    const first = stereo(x, headset);
    const before = renderer.capabilities.multiview;
    for (let i = 0; i < 4; i++) { stereo(x, headset); await fixture.nextFrame(); }
    renderer.begin(x);
    renderer.drawXR(x, null, headset.pose);
    const out = { before, after: renderer.capabilities.multiview, asked, freed: first.destroyed, draws: renderer.stats.draws };
    gl.getError = real;
    const [left, right] = [0.25, 0.75].map((at) => fixture.pixel(gl, size * at, size * 0.8));
    return { ...out, painted: left[2] > 80 && right[2] > 80, gl: fixture.glErrors(gl) };
  }, SIZE);
  assert.equal(seen.before, true);
  assert.equal(seen.after, false);
  assert.equal(seen.asked, 1, 'asked once, not every frame');
  assert.equal(seen.freed, true);
  assert.ok(seen.draws > 0 && seen.painted, 'both eyes are painted');
  assert.deepEqual(seen.gl, []);
});

test('older browsers: layers that fail, and no layers at all', async (t) => {
  const { page, errors } = await scene(t);
  const seen = await page.evaluate(async (size) => {
    const x = await fixture.showcase(renderer, {});
    const out = {};
    const run = async (name, headset, options) => {
      const { multiview, foveation } = await renderer.bindSession(headset.session, options);
      headset.session.nextFrame();
      lookFrom(x, 0, 0);
      lookFrom(x, 1, 1);
      renderer.begin(x);
      renderer.drawXR(x, null, headset.pose);
      const [left, right] = [0.25, 0.75].map((at) => fixture.pixel(gl, size * at, size * 0.8));
      out[name] = { multiview, foveation, draws: renderer.stats.draws, gl: fixture.glErrors(gl), painted: left[2] > 80 && right[2] > 80 };
      renderer.unbindSession();
    };
    const make = (options) => fixture.fakeHeadset(gl, { width: size, height: size, ...options });
    await run('broken', make({ broken: true }));
    const old = make({});
    old.session.enabledFeatures = ['local-floor'];
    await run('noLayers', old);
    await run('twoPasses', make({}), { multiview: false });
    const ancient = make({ broken: true });
    delete ancient.session.enabledFeatures;
    delete ancient.session.environmentBlendMode;
    delete globalThis.XRWebGLBinding;
    await run('noBinding', ancient);
    return out;
  }, SIZE);
  for (const [name, result] of Object.entries(seen)) {
    assert.deepEqual(result.gl, [], name);
    assert.equal(result.multiview, false, name);
    assert.equal(result.draws, 44, name);
    assert.ok(result.painted && !result.foveation, name);
  }
  assert.deepEqual(errors, []);
});

test('hello runs through projection layers in an emulated headset', async (t) => {
  const { page, errors, close } = await open('/demos/hello/', { headset: true, multiview: true, viewport: { width: 800, height: 400 } });
  t.after(close);
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app));
  await page.evaluate(async () => {
    const { default: LayersPolyfill } = await import('/node_modules/webxr-layers-polyfill/build/webxr-layers-polyfill.module.js');
    new LayersPolyfill();
    // The polyfill supplies layers without listing them among the session's features.
    const request = navigator.xr.requestSession.bind(navigator.xr);
    navigator.xr.requestSession = async (...args) => {
      const session = await request(...args);
      Object.defineProperty(session, 'enabledFeatures', { value: ['local-floor', 'layers'] });
      return session;
    };
    await app.enter();
  });
  const from = await page.evaluate(() => app.frames);
  await page.waitForFunction((n) => app.frames > n + 10, from);
  const seen = await page.evaluate(() => {
    const { renderer } = app;
    return { multiview: renderer.capabilities.multiview, draws: renderer.stats.draws, error: renderer.gl.getError() };
  });
  await page.screenshot({ path: 'dist/shots/gl-hello-layers.png' });
  assert.equal(seen.multiview, true);
  assert.ok(seen.draws > 0);
  assert.equal(seen.error, 0);
  assert.deepEqual(errors, []);
});
