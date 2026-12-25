// For playing a world as people do: with a mouse, a finger, controllers or bare hands. The tests of the games are
// built on it, and so is tools/measure.mjs.
//
//   const { page, errors, close } = await visit('crusher', { headset: true, saves: { best: '3' } });
//   await aim(page, 'controllers.right', [0.2, 1.3, -0.3], [0, 1.6, -1.1]);
//   await enter(page);
//   await button(page, 'controllers.right', 1);
//   await until(async () => (await ask(page, 'round', { action: 'score' })).startsWith('Playing'), 'a round begins');
//
// A page has `app`, `ask(name, args)` and `aim(device, from, to)` too, for what has to happen from frame to frame.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import * as ours from '../../host/abi.js';
import { open } from './browser.mjs';

// Runs in the page, before anything of it does and again after a reload.
function helpers({ abi, saves, wasm }) {
  if (!Object.getOwnPropertyDescriptor(window, 'app')?.get) {
    // What a test's own `window.app = …` would set is what this finds.
    Object.defineProperty(window, 'app', { get: () => document.querySelector('blood-xr')?.app, set() {}, configurable: true });
  }
  window.ask = (name, args = {}) => JSON.parse(window.app.x.command(JSON.stringify({ op: 'tool', name, args }))).result;
  window.aim = (device, from, to) => {
    const [kind, side] = device.split('.');
    const held = window.headset[kind][side];
    held.position.set(...from);
    const d = to.map((v, i) => v - from[i]);
    const [yaw, pitch] = [Math.atan2(-d[0], -d[2]) / 2, Math.asin(d[1] / Math.hypot(...d)) / 2];
    held.quaternion.set(Math.cos(yaw) * Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch), -Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  };
  window.onPage = (place) => {
    const { input } = window.app.x;
    const through = (at, v) => [0, 1, 2, 3].map((r) => [0, 1, 2, 3].reduce((n, c) => n + input[at + c * 4 + r] * v[c], 0));
    const clip = through(abi.IN_VIEWS + 16, through(abi.IN_VIEWS, [...place, 1]));
    return { x: (clip[0] / clip[3] * 0.5 + 0.5) * innerWidth, y: (0.5 - clip[1] / clip[3] * 0.5) * innerHeight };
  };
  try {
    // Only for the first visit: after a reload what the world itself saved is there.
    if (saves && !sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      for (const [key, value] of Object.entries(saves)) localStorage.setItem(`bxr:${wasm}:${key}`, value);
    }
  } catch { /* about:blank has no storage */ }
}

/**
 * Opens a world of demos/ and waits until it has drawn `frames` frames. Takes what `open` in browser.mjs takes, and
 *   saves   what an earlier visit left behind, by the keys the world saves under
 *   root    another checkout to serve it from
 */
export async function visit(id, { frames = 20, saves = null, root = null, ...options } = {}) {
  const abi = root ? await import(pathToFileURL(`${root}/host/abi.js`).href) : ours;
  const it = await open(`/demos/${id}/`, { ...options, root, before: (page) => page.addInitScript(helpers, { abi: { ...abi }, saves, wasm: `/dist/${id}.wasm` }) });
  try {
    await it.page.waitForFunction((n) => window.app?.frames > n, frames, { timeout: 60_000 });
  } catch (error) {
    await it.close();
    throw new Error(`${id} did not start: ${it.errors.join('; ') || error.message}`, { cause: error });
  }
  return { ...it, abi };
}

/** Uses one of the world's own tools, as an agent does, and returns what it says. */
export const ask = (page, name, args = {}) => page.evaluate(([name, args]) => window.ask(name, args), [name, args]);

/** Where a place in the world, `[x, y, z]`, is on the page: `{ x, y }` in its pixels. */
export const onPage = (page, place) => page.evaluate((p) => window.onPage(p), place);

/** What the world has saved under a key, or undefined. */
export const saved = (page, key) => page.evaluate((key) => Object.entries({ ...localStorage }).find(([k]) => k.startsWith('bxr:') && k.endsWith(`:${key}`))?.[1], key);

/** Waits for `n` more frames of the world. */
export const frames = (page, n) => page.evaluate((n) => new Promise((done) => {
  const end = window.app.frames + n;
  const look = () => (window.app.frames >= end ? done() : requestAnimationFrame(look));
  look();
}), n);

/** Lets time run `times` as fast from here on, for a test that would otherwise wait. 1 is as usual. */
export const haste = (page, times) => page.evaluate(([times, dt]) => {
  const { x } = window.app;
  if (!x.usual) {
    x.usual = x.frame;
    x.frame = (...a) => { x.input[dt] *= window.haste; return x.usual(...a); };
  }
  window.haste = times;
}, [times, ours.IN_DT]);

/** Waits until `is()` holds, looking ten times a second. `message` says what never came. */
export async function until(is, message, ms = 25_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await is()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(`not within ${ms / 1000} s: ${message}`);
}

// ── A headset ───────────────────────────────────────────────────────────────────────────────────

/** Puts on the headset. `mode` is `vr` or `ar`. */
export async function enter(page, mode = 'vr') {
  await page.locator(`blood-xr button[data-mode="${mode}"]`).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  await page.waitForTimeout(700);
}

/** Holds a `controllers.left` or `hands.right` at `from`, pointing at `to`, both in the player's own space. */
export const aim = (page, device, from, to) => page.evaluate((a) => window.aim(...a), [device, from, to]);

/** Presses a button of a controller to `value`, from 0 to 1. A bare hand has only its pinch. */
export const button = (page, device, value, name = 'trigger') => page.evaluate(([device, value, name]) => {
  const [kind, side] = device.split('.');
  const held = window.headset[kind][side];
  if (kind === 'hands') held.updatePinchValue(value); else held.updateButtonValue(name, value);
}, [device, value, name]);

// ── A page ──────────────────────────────────────────────────────────────────────────────────────

/** A click that lasts as long as a person's. */
export async function press(page, { x, y }) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(70);
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.up();
  await page.waitForTimeout(120);
}

/** Drags from one place on the page to another, and holds still there for `rest` ms before letting go. */
export async function drag(page, a, b, rest = 350) {
  await page.mouse.move(a.x, a.y);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.waitForTimeout(rest);
  await page.mouse.up();
  await page.waitForTimeout(150);
}

/** Fingers on the page: `await touch('touchStart', [{ x, y }])`, then `touchMove`, and `touchEnd` with none. */
export async function fingers(page) {
  const cdp = await page.context().newCDPSession(page);
  return (type, points = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ id, ...p })) });
}
