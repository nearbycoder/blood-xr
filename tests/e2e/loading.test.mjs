// Between worlds with the headset on: there is always a frame to see, the room says what is going on, and
// there is a way back from whatever goes wrong.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { travelling } from './loading-kit.mjs';
import { inside } from './menu-kit.mjs';

/** The buttons of the page that comes up in the room. Mirrors `Pages.waiting` in engine/menu/wait.blood. */
const RETURN = [0, 0.022], STAY = [0, -0.002], AGAIN = [-0.1025, -0.075];

/** A person in a world, and a server that can hold a file back or refuse it. */
async function visit(t, path = '/demos/heart/') {
  const it = await inside(path);
  t.after(it.close);
  const { page } = it;
  await page.evaluate(async () => {
    const { follow } = await import('/host/navigate.js');
    window.set_off = (to) => { window.arrived = false; window.going = follow(app, new URL(to, location.href)).then(() => { window.arrived = true; }); };
    window.first = app.x;
    window.session = app.session;
    app.session.addEventListener('end', () => { window.ended = true; });
    // The room's frames count as well for whoever moves the hands here.
    const { renderer } = app, draw = renderer.drawXR;
    renderer.drawXR = function (x, ...rest) { if (x.blank) app.frames++; return draw.call(this, x, ...rest); };
  });
  it.phase = (phase) => page.waitForFunction((p) => app.wait.phase === p && app.wait.dark === 1, phase);
  it.seeing = () => page.waitForFunction(() => !app.wait.up && app.x.out[1] > 0 && !app.menu.open);
  /** Presses a button once the menu has come up by itself, or by ☰. */
  it.choose = async (spot, open = false) => {
    if (open) await page.evaluate(() => me.press('left', 'menu', 60));
    await page.waitForFunction(() => app.menu.open);
    await page.evaluate(async (at) => { await me.frames(50); me.ahead(); await me.ray(at); }, spot);
  };
  it.where = () => page.evaluate(() => ({ path: location.pathname, same: app.x === first, session: app.session === window.session && !window.ended, error: app.error && String(app.error) }));
  return it;
}

const gate = () => {
  let open;
  const held = new Promise((done) => { open = done; });
  return { held, open };
};

test('from world to world there is always a frame, however slow the page is', { timeout: 120_000 }, async (t) => {
  const it = await travelling('/demos/atrium/', { slow: 6 });
  t.after(it.close);
  for (const world of ['heart', 'basin', 'crusher', 'playground']) {
    const seen = await it.go(`/demos/${world}/`);
    t.diagnostic(`${world}: ${JSON.stringify(seen)}`);
    assert.equal(seen.ended, false, `${world}: the session is the same`);
    assert.ok(seen.feedback <= 2, `${world}: it answered after ${seen.feedback} frames`);
    // Setting these up on the page took 250 to 2500 ms.
    assert.ok(seen.gap < 200, `${world}: ${seen.gap} ms without a frame`);
  }
  assert.deepEqual(it.errors, []);
});

test('it says how far it is, and somebody can change their mind', async (t) => {
  const it = await visit(t);
  const { page } = it;
  const { held, open } = gate();
  await page.route('**/dist/basin.wasm', async (route) => { await held; await route.continue().catch(() => {}); });
  await page.waitForTimeout(500);
  const time = await page.evaluate((T) => { set_off('/demos/basin/'); return app.x.input[T]; }, abi.IN_TIME);
  await it.phase(abi.WAIT_FINDING);
  await page.waitForTimeout(600);
  assert.equal((await it.where()).same, true, 'the old world is there until the new one is');
  await it.choose(RETURN, true);
  await it.seeing();
  await page.waitForFunction(() => arrived, null, { timeout: 2000 });
  assert.deepEqual(await it.where(), { path: '/demos/heart/', same: true, session: true, error: null });
  const later = await page.evaluate((T) => app.x.input[T], abi.IN_TIME);
  assert.ok(later - time < 3, `no time passed for it while it wasn't seen: ${later - time} s`);
  // What was on its way arrives now, and nobody waits for it any more.
  open();
  await page.waitForTimeout(1500);
  assert.equal((await it.where()).same, true);
  assert.equal(await page.evaluate(() => app.wait.up), false);
  // And they can go there after all.
  await page.evaluate(() => set_off('/demos/basin/'));
  await page.waitForFunction(() => arrived);
  await it.seeing();
  assert.deepEqual(await it.where(), { path: '/demos/basin/', same: false, session: true, error: null });
  assert.deepEqual(it.errors, []);
});

test('a world that cannot be had says so there, and can be tried again or left', async (t) => {
  const it = await visit(t);
  const { page } = it;
  let broken = true;
  await page.route('**/dist/crusher.wasm', (route) => (broken ? route.fulfill({ status: 404, body: '' }) : route.continue()));
  await page.evaluate(() => set_off('/demos/crusher/'));
  await it.phase(abi.WAIT_FAILED);
  await it.choose(STAY);
  await it.seeing();
  assert.deepEqual(await it.where(), { path: '/demos/heart/', same: true, session: true, error: null });

  await page.evaluate(() => set_off('/demos/crusher/'));
  await it.phase(abi.WAIT_FAILED);
  broken = false;
  await it.choose(AGAIN);
  await page.waitForFunction(() => arrived);
  await it.seeing();
  assert.deepEqual(await it.where(), { path: '/demos/crusher/', same: false, session: true, error: null });
});

test('a world that stops in its first frame leads back to the one before, as it was', async (t) => {
  const it = await visit(t);
  const { page } = it;
  await page.waitForTimeout(500);
  const picture = () => page.evaluate(() => ({ meshes: app.renderer.meshes.filter(Boolean).length, draws: app.x.out[0] }));
  const before = await picture();
  await page.evaluate(() => {
    const restore = app.restoreSaved;
    app.restoreSaved = function (x) {
      restore.call(this, x);
      app.restoreSaved = restore;
      x.frame = () => { throw new WebAssembly.RuntimeError('unreachable'); };
    };
    set_off('/demos/crusher/');
  });
  await it.phase(abi.WAIT_FAILED);
  await it.choose(STAY);
  await it.seeing();
  await page.waitForTimeout(500);
  assert.deepEqual(await it.where(), { path: '/demos/heart/', same: true, session: true, error: null });
  const after = await picture();
  assert.equal(after.meshes, before.meshes);
  assert.ok(Math.abs(after.draws - before.draws) < before.draws * 0.2, `${after.draws} draw calls, and ${before.draws} before`);
});

test('back, and then staying after all, leaves the address with the world', async (t) => {
  const it = await visit(t);
  const { page } = it;
  await page.evaluate(() => set_off('/demos/hello/'));
  await page.waitForFunction(() => arrived);
  await it.seeing();
  await page.evaluate(() => { window.first = app.x; });
  const { held, open } = gate();
  t.after(open);
  await page.route('**/dist/heart.wasm', async (route) => { await held; await route.continue().catch(() => {}); });
  await page.evaluate(() => history.back());
  await page.waitForURL('**/demos/heart/');
  await page.waitForFunction(() => app.wait.dark === 1);
  await it.choose(RETURN, true);
  await page.waitForURL('**/demos/hello/');
  await it.seeing();
  assert.deepEqual(await it.where(), { path: '/demos/hello/', same: true, session: true, error: null });
  assert.equal(await page.evaluate(() => app.wait.waits), false);
});

test('taking the headset off in the room opens the page they were going to', async (t) => {
  const it = await visit(t);
  const { page } = it;
  const { held, open } = gate();
  let first = true;
  await page.route('**/dist/crusher.wasm', async (route) => { if (first) { first = false; await held; } await route.continue().catch(() => {}); });
  await page.evaluate(() => set_off('/demos/crusher/'));
  await it.phase(abi.WAIT_FINDING);
  await page.evaluate(() => { app.leave(); });
  open();
  await page.waitForURL('**/demos/crusher/');
  await page.waitForFunction(() => document.querySelector('blood-xr')?.app?.frames > 10);
});
