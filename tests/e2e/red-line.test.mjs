// Rides demos/red-line as a visitor would: with a mouse, with a thumb, and with two controllers or bare
// hands in a headset. Places are given in the carriage's own space, whose eyes are 1.58 m up.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

const KNOB_BACK = [0.36, 1.155, -0.461];
const KNOB_AHEAD = [0.36, 1.136, -0.769];
const LANTERN = [-0.47, 1.27, -0.66];
const RIDE = [0.74, 1.84, -1.22];
const FEZ = [-0.8, 1.37, -0.71];

const ready = (page) => page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 60);

/** What the ride itself would carry through a hot reload. */
const ride = (page) => page.evaluate(() => {
  const text = new TextDecoder().decode(document.querySelector('blood-xr').app.x.snapshot());
  return JSON.parse(text.match(/\{\\?"at\\?".*?\}/)[0].replaceAll('\\', ''));
});

const tool = (page, name, args = {}) => page.evaluate(([name, args]) => document.querySelector('blood-xr').app.x.command(JSON.stringify({ op: 'tool', name, args })), [name, args]);

/** Where a place on the carriage is on the page, while it stands in the station, 6 m along the line. */
const onPage = (page, [x, y, z]) => page.evaluate(([p, V]) => {
  const { x: { input } } = document.querySelector('blood-xr').app;
  const by = (m, v) => [0, 1, 2, 3].map((r) => m[r] * v[0] + m[r + 4] * v[1] + m[r + 8] * v[2] + m[r + 12] * v[3]);
  const [cx, cy, , w] = by(input.slice(V + 16, V + 32), by(input.slice(V, V + 16), p));
  return [(cx / w * 0.5 + 0.5) * innerWidth, (0.5 - cy / w * 0.5) * innerHeight];
}, [[x, y, z - 6, 1], abi.IN_VIEWS]);

async function until(what, seconds, message) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (await what()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(`not within ${seconds} s: ${message}`);
}

test('red-line: a mouse looks about, puts on a hat, takes the lantern and rides', async (t) => {
  const { page, errors, close } = await open('/demos/red-line/');
  t.after(close);
  await ready(page);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'dist/shots/red-line-station.png' });

  // Dragging the picture to the right looks left, and presses nothing.
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(700, 330, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  assert.equal((await ride(page)).go, 0);
  await page.mouse.click(...await onPage(page, FEZ));
  await until(async () => (await ride(page)).hat === 4, 3, 'the fez is on');
  await page.mouse.move(700, 330);
  await page.mouse.down();
  await page.mouse.move(400, 330, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  await page.mouse.click(...await onPage(page, LANTERN));
  await until(async () => (await ride(page)).lantern === 1, 3, 'the lantern is in the hand');

  await page.mouse.click(...await onPage(page, RIDE));
  await until(async () => (await ride(page)).at > 9, 12, 'the carriage rolls');
  await page.screenshot({ path: 'dist/shots/red-line-leaving.png' });
  // The keys are the lever as well.
  await page.keyboard.down('s');
  await page.waitForTimeout(200);
  await page.keyboard.up('s');
  await until(async () => (await ride(page)).go === 0, 3, 'S pulls the lever back');
  await page.keyboard.down('w');
  await page.waitForTimeout(200);
  await page.keyboard.up('w');
  await until(async () => (await ride(page)).go === 1, 3, 'W pushes it ahead');

  // Through every room, a moment in each.
  for (const name of ['gallery', 'banquet', 'mirrors', 'crypt', 'spider', 'organ', 'brink', 'run', 'cathedral']) {
    await tool(page, 'scene', { name });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `dist/shots/red-line-${name}.png` });
    assert.equal((await ride(page)).home, 0);
  }
  await tool(page, 'scene', { metres: 403.5 });
  await until(async () => (await ride(page)).home === 1, 12, 'the carriage comes home');
  assert.equal((await ride(page)).rides, 1);
  await page.waitForTimeout(400);

  // The next visit knows that somebody has ridden, and has their hat ready.
  await page.reload();
  await ready(page);
  const again = await ride(page);
  assert.equal(again.rides, 1);
  assert.equal(again.hat, 4);
  assert.deepEqual(errors, []);
});

test('red-line: a thumb on a phone looks about and starts the ride', async (t) => {
  const { page, errors, close } = await open('/demos/red-line/', { viewport: { width: 390, height: 844 } });
  t.after(close);
  await ready(page);
  await page.waitForTimeout(600);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  // A page this narrow shows little to the sides, so the menu has come in to where it is seen at once.
  const button = await page.evaluate((V) => {
    const wide = 0.95 / document.querySelector('blood-xr').app.x.input[V + 16];
    return [Math.min(Math.max(1.22 * wide - 0.33, 0), 0.74), 1.84, Math.min(-1.22, -0.33 / wide)];
  }, abi.IN_VIEWS);
  const seen = async () => { const [x, y] = await onPage(page, button); return x > 60 && x < 330 && y > 120 && y < 780; };
  assert.ok(await seen(), 'the button is on the page before anybody looks about');
  await page.screenshot({ path: 'dist/shots/red-line-phone.png' });
  // A thumb that drags looks about, there and back, and presses nothing.
  const drag = async (from, by) => {
    await touch('touchStart', from, 640);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', from + i * by, 640); await page.waitForTimeout(16); }
    await touch('touchEnd');
    await page.waitForTimeout(200);
  };
  await drag(300, -22);
  assert.ok(!await seen(), 'looking to the side takes it out of the middle');
  await drag(80, 22);
  assert.equal((await ride(page)).go, 0);
  const [x, y] = await onPage(page, button);
  assert.ok(x > 10 && x < 380, `the button is on the page, at ${x}`);
  await touch('touchStart', x, y);
  await page.waitForTimeout(60);
  await touch('touchEnd');
  await until(async () => (await ride(page)).at > 7, 10, 'the carriage rolls');
  assert.deepEqual(errors, []);
});

for (const kind of ['controllers', 'hands']) {
  test(`red-line: in a headset, ${kind} take the lever ahead and back`, async (t) => {
    const { page, errors, close } = await open('/demos/red-line/', { headset: true });
    t.after(close);
    await ready(page);
    await page.evaluate((kind) => {
      const { headset } = window;
      if (kind === 'hands') headset.primaryInputMode = 'hand';
      window.put = (side, [x, y, z], pressed) => {
        const device = headset[kind][side];
        // The rider's eyes are at 1.6 m here, and 1.58 m above the rails.
        device.position.set(x, y + 0.02, z);
        if (kind === 'hands') device.updatePinchValue(pressed ? 1 : 0);
        else device.updateButtonValue('squeeze', pressed ? 1 : 0);
      };
      window.put('left', [-0.2, 1.1, -0.3], false);
      window.put('right', [0.3, 1.2, -0.3], false);
    }, kind);
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app.session);
    await page.waitForTimeout(1200);
    const put = async (at, pressed, ms) => { await page.evaluate((a) => window.put('right', ...a), [at, pressed]); await page.waitForTimeout(ms); };
    const pull = async (from, to) => {
      await put(from, false, 250);
      await put(from, true, 250);
      for (let i = 1; i <= 10; i++) await put(from.map((v, k) => v + (to[k] - v) * i / 10), true, 30);
      await put(to, true, 150);
      await put(to, false, 250);
    };
    await pull(KNOB_BACK, KNOB_AHEAD);
    await until(async () => (await ride(page)).at > 7, 10, 'the carriage rolls');
    assert.equal((await ride(page)).go, 1);
    await page.screenshot({ path: `dist/shots/red-line-${kind}.png` });
    await pull(KNOB_AHEAD, KNOB_BACK);
    await until(async () => (await ride(page)).go === 0, 4, 'and stops');
    await page.waitForTimeout(2500);
    const { at } = await ride(page);
    await page.waitForTimeout(300);
    assert.equal((await ride(page)).at, at);
    assert.deepEqual(errors, []);
  });
}

for (const kind of ['controllers', 'hands']) {
  test(`red-line: in a headset, ${kind} wind the box and catch rings`, async (t) => {
    const { page, errors, close } = await open('/demos/red-line/', { headset: true });
    t.after(close);
    await ready(page);
    await page.evaluate((kind) => {
      const { headset } = window;
      if (kind === 'hands') headset.primaryInputMode = 'hand';
      window.put = (side, [x, y, z], pressed) => {
        const device = headset[kind][side];
        device.position.set(x, y + 0.02, z);
        if (kind === 'hands') device.updatePinchValue(pressed ? 1 : 0);
        else device.updateButtonValue('squeeze', pressed ? 1 : 0);
      };
      window.put('left', [-0.3, 1.0, -0.3], false);
      window.put('right', [0.3, 1.0, -0.3], false);
    }, kind);
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app.session);
    await page.waitForTimeout(1200);
    // The left hand has the handle on its side, as the right one would.
    await tool(page, 'ride');
    await tool(page, 'scene', { metres: 233.5, stay: 1.95 });
    await tool(page, 'ride');
    await page.waitForTimeout(500);
    const stay = async () => (await ride(page)).stay2;
    const wind = (a, pressed) => page.evaluate(([a, pressed]) => window.put('left', [-0.325, 1.34 + 0.115 * Math.cos(a), -0.87 - 0.115 * Math.sin(a)], pressed), [a, pressed]);
    await wind(0, false);
    await page.waitForTimeout(250);
    await wind(0, true);
    await page.waitForTimeout(150);
    const from = Date.now();
    for (let a = 0; await stay() < 6.7 && Date.now() - from < 20_000; a += 0.22) { await wind(a, true); await page.waitForTimeout(20); }
    // By itself it would have waited 4.5 seconds before it so much as began.
    assert.ok(Date.now() - from < 9000, 'the box plays as fast as it is wound');
    await wind(0, false);

    // Then both hands out at the sides, all the way down.
    await tool(page, 'scene', { metres: 250 });
    await tool(page, 'ride');
    await page.evaluate(() => { window.put('left', [-0.62, 1.42, -0.35], false); window.put('right', [0.62, 1.42, -0.35], false); });
    await until(async () => (await ride(page)).at > 304, 20, 'the run is over');
    const bits = (await ride(page)).rings.toString(2).replaceAll('0', '').length;
    assert.ok(bits >= 6, `${bits} rings`);
    await page.screenshot({ path: `dist/shots/red-line-rings-${kind}.png` });
    assert.deepEqual(errors, []);
  });
}
