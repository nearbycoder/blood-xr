// Going from one experience to another with the headset on, and what is left behind.
import assert from 'node:assert/strict';
import test from 'node:test';
import { open } from './browser.mjs';
import { startWorld } from './browse-kit.mjs';
import { inside, prepare, travel } from './menu-kit.mjs';
import { buildPortal, buildPublished } from './portal.mjs';

buildPortal();
buildPublished();

async function rooms(t, options = { headset: true }) {
  const it = await open('/fixtures/portal/', options);
  t.after(it.close);
  const { page } = it;
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  it.at = () => page.evaluate(() => [location.pathname, document.title, document.querySelector('h1').textContent, history.length]);
  it.inside = () => page.evaluate(() => Boolean(document.querySelector('blood-xr').app?.session));
  it.enter = async () => {
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app?.session);
  };
  it.trigger = (value) => page.evaluate((v) => headset.controllers.right.updateButtonValue('trigger', v), value);
  /** Resolves once the address is this and the experience there has run for a while. */
  it.arrive = async (path) => {
    await page.waitForURL(`**${path}`);
    const from = await page.evaluate(() => document.querySelector('blood-xr').app?.frames ?? 0);
    await page.waitForFunction((n) => document.querySelector('blood-xr').app?.frames > n, from < 30 ? 30 : from + 30);
  };
  return it;
}

test('a link inside the headset opens in place, once, and back works', async (t) => {
  const { page, errors, at, inside, enter, trigger, arrive } = await rooms(t);
  const logs = [];
  page.on('console', (m) => logs.push(m.text()));
  await enter();
  await page.evaluate(() => { window.first = document.querySelector('blood-xr').app; window.session = first.session; });

  // Still held when the next room opens. That room has the same trigger, and nothing beyond it.
  await trigger(1);
  await arrive('/fixtures/portal/next/');
  assert.ok(await page.evaluate(() => document.querySelector('blood-xr').app === first && first.session === session));
  assert.deepEqual(logs.filter((line) => line === 'select'), ['select'], 'one press, one link');
  assert.deepEqual((await at()).slice(0, 3), ['/fixtures/portal/next/', 'Second room', 'First room'], 'the page itself waits');
  await trigger(0);

  // Back and forward, still inside.
  await page.goBack();
  await arrive('/fixtures/portal/');
  assert.ok(await inside());
  assert.equal(await page.title(), 'First room');
  await page.goForward();
  await arrive('/fixtures/portal/next/');
  assert.ok(await inside());

  // The headset comes off, and the page is the second room's own.
  await page.evaluate(() => { first.leave(); });
  await page.waitForFunction(() => document.querySelector('h1').textContent === 'Second room');
  await arrive('/fixtures/portal/next/');
  assert.deepEqual((await at()).slice(0, 3), ['/fixtures/portal/next/', 'Second room', 'Second room']);
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'First room');
  await arrive('/fixtures/portal/');
  assert.deepEqual(errors, []);
});

test('development and published builds both open in the headset', async (t) => {
  const { page, errors, inside, enter, trigger } = await rooms(t);
  const visit = async (file) => {
    await page.route('**/portal/next/', (route) => route.fulfill({
      contentType: 'text/html', body: `<title>${file}</title><blood-xr src="../../../dist/${file}"></blood-xr>`,
    }));
    await enter();
    await trigger(1);
    await page.waitForFunction((name) => document.title === name, file);
    const from = await page.evaluate(() => document.querySelector('blood-xr').app.frames);
    await page.waitForFunction((n) => document.querySelector('blood-xr').app.frames > n + 10, from);
    assert.ok(await inside());
    const seen = await page.evaluate(() => {
      const { app } = document.querySelector('blood-xr');
      return { live: 'bxr_command' in app.x.e, client: app.live, draws: app.renderer.stats.draws > 0 };
    });
    await trigger(0);
    // The fixture above has no script, so go back before the page is loaded for real.
    await page.goBack();
    await page.waitForFunction(() => document.title === 'First room');
    await page.evaluate(() => document.querySelector('blood-xr').app.leave());
    await page.waitForFunction(() => !document.querySelector('blood-xr').app.session);
    return seen;
  };
  assert.deepEqual(await visit('hello.wasm'), { live: true, client: null, draws: true });
  assert.deepEqual(await visit('hello.publish.wasm'), { live: false, client: null, draws: true });
  assert.deepEqual(errors, []);
});

test('a link to anything else ends the session and is followed', async (t) => {
  const { page, at, enter, trigger, arrive } = await rooms(t);
  await enter();
  await trigger(1);
  await arrive('/fixtures/portal/next/');
  await trigger(0);
  await page.waitForTimeout(100);
  await page.route('**/next/next/', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Words</title><h1>Just words</h1>' }));
  await page.evaluate(() => { document.querySelector('blood-xr').addEventListener('leave', () => sessionStorage.setItem('left', 'yes')); });
  await trigger(1);
  // The menu says so first, or VR would just stop.
  await page.waitForFunction(() => document.querySelector('blood-xr').app.menu.open);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'dist/shots/menu-outside.png' });
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Just words');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('left')), 'yes');
  assert.equal((await at())[0], '/fixtures/portal/next/next/');
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Second room');
});

test('on a flat page a link is a link', async (t) => {
  const { page, errors, at } = await rooms(t, {});
  await page.click('blood-xr', { position: { x: 300, y: 200 } });
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Second room');
  assert.equal((await at())[0], '/fixtures/portal/next/');
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'First room');
  assert.deepEqual(errors, []);
});

test('a session handed over by the last page is taken up', async (t) => {
  const { page, errors } = await rooms(t);
  const grant = () => page.evaluate(() => {
    navigator.xr.dispatchEvent(Object.assign(new Event('sessiongranted'), { session: { mode: 'immersive-vr' } }));
  });
  // It may come before the experience has loaded, or after.
  await grant();
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.session);
  await page.reload();
  await page.waitForFunction(() => customElements.get('blood-xr'));
  await grant();
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.session);
  assert.deepEqual(errors, []);
});

/** Counts what a graphics API has made and not yet freed. */
const countGL = () => {
  const live = (window.live = {});
  const proto = WebGL2RenderingContext.prototype;
  for (const kind of ['Buffer', 'Texture', 'VertexArray', 'Framebuffer', 'Program', 'Shader']) {
    live[kind] = 0;
    const make = proto[`create${kind}`];
    const free = proto[`delete${kind}`];
    proto[`create${kind}`] = function (...a) { live[kind]++; return make.apply(this, a); };
    proto[`delete${kind}`] = function (o) { if (o) live[kind]--; return free.call(this, o); };
  }
};
const countGPU = () => {
  // Without this the page would insist on WebGPU in a headset too, which Chrome doesn't have yet.
  Object.defineProperty(navigator, 'xr', { value: undefined });
  const live = (window.live = { buffers: 0, bytes: 0, textures: 0 });
  const { createBuffer, createTexture } = GPUDevice.prototype;
  const free = (thing, gone) => {
    const { destroy } = thing;
    let done = false;
    thing.destroy = () => { if (!done) gone(); done = true; destroy.call(thing); };
    return thing;
  };
  GPUDevice.prototype.createBuffer = function (d) {
    live.buffers++;
    live.bytes += d.size;
    return free(createBuffer.call(this, d), () => { live.buffers--; live.bytes -= d.size; });
  };
  GPUDevice.prototype.createTexture = function (d) {
    live.textures++;
    return free(createTexture.call(this, d), () => { live.textures--; });
  };
};

for (const kind of ['webgl2', 'webgpu']) {
  test(`20 swaps leave nothing behind in ${kind}`, async (t) => {
    const it = await open('/assets/icon.svg', { headset: kind === 'webgl2' });
    t.after(it.close);
    const { page, errors } = it;
    await page.addInitScript(kind === 'webgl2' ? countGL : countGPU);
    await page.route('**/fixtures/swap.html', (route) => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><link rel="icon" href="../assets/icon.svg"><canvas style="width: 640px; height: 360px"></canvas>',
    }));
    await page.goto(new URL('/fixtures/swap.html', page.url()).href);
    errors.length = 0;
    const seen = await page.evaluate(async (renderer) => {
      const { run } = await import('/host/run.js');
      const app = await run(document.querySelector('canvas'), '/dist/portal.wasm', { renderer, menu: false });
      if (renderer === 'webgl2') await app.enter('immersive-vr');
      const settle = async () => {
        const goal = app.frames + 8;
        while (app.frames < goal || app.wait.up) await new Promise((done) => setTimeout(done, 5));
        await app.renderer.ready();
      };
      const picture = () => createImageBitmap(new ImageData(64, 64));
      const measure = () => ({ ...live, draws: app.renderer.stats.draws, meshes: app.renderer.meshes.filter(Boolean).length });
      await settle();
      if (app.session) {
        // What draws the room between worlds is made once, for the first that needs it, and stays.
        await app.open('/dist/portal.wasm');
        await settle();
      }
      const swaps = [measure()];
      for (let i = 1; i <= 20; i++) {
        await app.open(i % 2 ? '/dist/hello.wasm' : '/dist/portal.wasm');
        if (i % 2) {
          // Stands in for files a large experience loaded, some 3 MB of them.
          for (let id = 2; id < 20; id++) app.renderer.setTexture(id, await picture());
          const vertices = new Float32Array(8 * 4096);
          for (let id = 5; id < 30; id++) app.renderer.setMesh(id, vertices, new Uint32Array(3));
        }
        await settle();
        swaps.push(measure());
      }
      return { kind: app.renderer.kind, swaps, error: app.error, session: Boolean(app.session) };
    }, kind);
    assert.equal(seen.kind, kind);
    assert.equal(seen.error, null);
    assert.equal(seen.session, kind === 'webgl2');
    // Even swaps come back to the small experience the page began with. Shaders stay, being shared.
    const small = seen.swaps.filter((_, i) => i % 2 === 0);
    const large = seen.swaps.filter((_, i) => i % 2 === 1);
    for (const one of small) assert.deepEqual('Program' in one ? { ...one, Program: small[0].Program } : one, small[0]);
    for (const one of large) assert.deepEqual(one, large[0]);
    assert.equal(small.at(-1).Program, small[1].Program);
    assert.ok(large[0].meshes > small[0].meshes + 20 && small[0].draws > 0);
    t.diagnostic(`fresh ${JSON.stringify(small[0])}, large ${JSON.stringify(large[0])}, after 20 ${JSON.stringify(small.at(-1))}`);
    assert.deepEqual(errors, []);
  });
}

test('from the middle of a round to the hall and on into other worlds, by ☰ alone', { timeout: 120_000 }, async (t) => {
  const { page, errors, close } = await inside('/demos/viscera/');
  t.after(close);
  await page.evaluate(() => app.x.command('{"op":"tool","name":"round","args":{"action":"start","mode":"calm"}}'));
  await page.waitForTimeout(1000);
  await travel(page);
  assert.deepEqual(errors, []);
});

test('the same on the live server, where every world is built as it is asked for', { timeout: 240_000 }, async (t) => {
  const lines = [];
  const world = await startWorld({ experience: 'slicer' });
  t.after(world.close);
  const { page, bridge, errors } = world;
  bridge.on('controller', (line) => lines.push(line));
  await page.waitForFunction(() => app.menu);
  await prepare(page);
  errors.length = 0; // the page that asks for a code has some of its own
  await page.evaluate(() => app.x.command('{"op":"tool","name":"round","args":{"action":"start"}}'));
  await page.waitForTimeout(1000);
  await travel(page);
  assert.ok(lines.includes('left controller: button 12 was pressed. It opens the menu.'), lines.join('\n'));
  assert.deepEqual(errors, []);
});
