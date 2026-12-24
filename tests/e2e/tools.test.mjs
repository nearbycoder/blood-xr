// The first ten minutes: make an experience, open it, change it, break it and mend it.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import * as abi from '../../host/abi.js';
import { copy, followGuide, run } from '../unit/tools-kit.mjs';
import { openBrowser } from './live-kit.mjs';

/** Waits for the experience, and calls it `app` on the page. */
async function running(page) {
  await page.waitForFunction(() => document.querySelector('blood-xr')?.app?.frames > 10);
  await page.evaluate(() => { window.app = document.querySelector('blood-xr').app; });
}

const from = (dir, file) => import(pathToFileURL(join(dir, file)));

test('a saved change appears, a mistake is explained, and the page carries on', async (t) => {
  const dir = copy(t);
  assert.equal(run(dir, 'node', 'tools/new.mjs', 'lamp', '--template', 'empty').code, 0);
  process.env.BXR_LIVE_HOME = join(dir, 'home');
  const said = [];
  const { bridge, url } = await (await from(dir, 'tools/dev.mjs')).dev({ name: 'lamp', port: 0, say: (s) => said.push(s) });
  t.after(() => bridge.close());
  const { tab, close } = await openBrowser();
  t.after(close);
  const page = await tab.newPage();
  await page.goto(url);
  await running(page);
  await page.waitForFunction(() => app.live?.state.connected);
  assert.equal(new URL(page.url()).hash, '', 'the link is not left in the address bar');

  const game = join(dir, 'demos/lamp/game.blood');
  const good = readFileSync(game, 'utf8');
  const sky = () => page.evaluate((at) => app.x.env[at], abi.ENV_SKY_TOP);
  const next = () => new Promise((done) => bridge.once('built', (_, r) => done(r)));
  // A build that fails for a reason of its own should say so here.
  const works = async (build) => { const r = await build; assert.ok(r.ok, JSON.stringify(r).slice(0, 600)); };
  let built = next();
  writeFileSync(game, good.replace('sky_top = math.Vec3.new(0.010', 'sky_top = math.Vec3.new(0.750'));
  await works(built);
  await page.waitForFunction((at) => app.x.env[at] === 0.75, abi.ENV_SKY_TOP);

  built = next();
  writeFileSync(game, good.replace('sky_top = math.Vec3.new(0.010', 'sky_top = math.Vec3.new(nothing'));
  assert.equal((await built).ok, false);
  assert.match(said.at(-1), /^demos\/lamp\/game\.blood:\d+:\d+\n[^]*nothing[^]*keeps running/);
  const frames = await page.evaluate(() => app.frames);
  await page.waitForFunction((n) => app.frames > n + 10, frames);
  assert.equal(await sky(), 0.75);

  built = next();
  writeFileSync(game, good);
  await works(built);
  await page.waitForFunction((at) => app.x.env[at] < 0.02, abi.ENV_SKY_TOP);
});

test('every template can be entered, with controllers and with hands', async (t) => {
  const dir = copy(t);
  const { templates } = await from(dir, 'tools/new.mjs');
  const names = templates();
  for (const name of names) assert.equal(run(dir, 'node', 'tools/new.mjs', `my-${name}`, '--template', name).code, 0);
  assert.equal(run(dir, 'node', 'tools/build.mjs', '--publish', ...names.map((n) => `my-${n}`)).code, 0);
  const { server, port } = await (await from(dir, 'tools/serve.mjs')).serve();
  t.after(() => server.close());
  const { tab, close } = await openBrowser({ headset: true });
  t.after(close);
  for (const name of names) {
    const page = await tab.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    for (const input of ['controller', 'hand']) {
      await page.goto(`http://localhost:${port}/demos/my-${name}/`);
      await running(page);
      await page.evaluate((kind) => { headset.primaryInputMode = kind; }, input);
      const mode = name === 'ar' ? 'ar' : 'vr';
      await page.click(`blood-xr [data-mode=${mode}]`);
      await page.waitForFunction(({ at, mode }) => app.x.input[at] === mode, { at: abi.IN_MODE, mode: mode === 'ar' ? abi.MODE_AR : abi.MODE_VR });
      const before = await page.evaluate(() => app.frames);
      await page.waitForFunction((n) => app.frames > n + 60, before);
      assert.equal(await page.evaluate(() => app.error?.message ?? null), null);
    }
    assert.deepEqual(errors, [], name);
    await page.close();
  }
});

test('the guide ends with a ball that a mouse can throw into a basket', async (t) => {
  const dir = copy(t);
  followGuide(dir);
  assert.equal(run(dir, 'node', 'tools/build.mjs', 'basket').code, 0);
  const { server, port } = await (await from(dir, 'tools/serve.mjs')).serve();
  t.after(() => server.close());
  const { tab, close } = await openBrowser();
  t.after(close);
  const page = await tab.newPage();
  await page.goto(`http://localhost:${port}/demos/basket/`);
  await running(page);
  // Where a place in the world is on the page, from the matrices the page draws with.
  const spot = (x, y, z) => page.evaluate(({ p, v }) => {
    const { input } = app.x;
    const mul = (m, q) => [0, 1, 2, 3].map((r) => q.reduce((s, c, i) => s + input[m + i * 4 + r] * c, 0));
    const c = mul(v + 16, mul(v, [...p, 1]));
    return [(c[0] / c[3] + 1) * innerWidth / 2, (1 - c[1] / c[3]) * innerHeight / 2];
  }, { p: [x, y, z], v: abi.IN_VIEWS });
  // Where the words over the ring begin, which moves when they change.
  const words = await page.evaluate(() => {
    window.words = () => JSON.parse(app.x.command('{"op":"describe"}')).unnamed.find((g) => g.from?.[1] > 1.7).from[0];
    return window.words();
  });
  await page.mouse.move(...await spot(0, 1.25, -0.9));
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.waitForTimeout(200);
  await page.mouse.move(...await spot(0, 1.3, -2.2), { steps: 12 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.waitForFunction((was) => window.words() !== was, words, { timeout: 5000 });
  if (process.env.GUIDE_PICTURE) await page.screenshot({ path: process.env.GUIDE_PICTURE, type: 'jpeg', quality: 85 });
});
