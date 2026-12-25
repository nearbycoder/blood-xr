// Rides demos/red-line as a visitor would: with a mouse, with a thumb, and with two controllers or bare
// hands in a headset. Places are given in the carriage's own space, whose eyes are 1.58 m up.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { wait } from './browser.mjs';
import { ask, enter, frames, onPage as placeOnPage, until, visit } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

const KNOB_BACK = [0.36, 1.155, -0.461];
const KNOB_AHEAD = [0.36, 1.136, -0.769];
const LANTERN = [-0.47, 1.27, -0.66];
const RIDE = [0.74, 1.84, -1.22];
const FEZ = [-0.8, 1.37, -0.71];

const ready = (page) => page.waitForFunction(() => window.app?.frames > 60);

/** What the ride itself would carry through a hot reload. */
const ride = (page) => page.evaluate(() => {
  const text = new TextDecoder().decode(document.querySelector('blood-xr').app.x.snapshot());
  return JSON.parse(text.match(/\{\\?"at\\?".*?\}/)[0].replaceAll('\\', ''));
});

/** Where a place on the carriage is on the page, while it stands in the station, 6 m along the line. */
const onPage = async (page, [x, y, z]) => Object.values(await placeOnPage(page, [x, y, z - 6]));

test('red-line: a mouse looks about, puts on a hat, takes the lantern and rides', async (t) => {
  const { page, errors, close } = await visit('red-line');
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
  await until(async () => (await ride(page)).hat === 4, 'the fez is on', 3000);
  await page.mouse.move(700, 330);
  await page.mouse.down();
  await page.mouse.move(400, 330, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  await page.mouse.click(...await onPage(page, LANTERN));
  await until(async () => (await ride(page)).lantern === 1, 'the lantern is in the hand', 3000);

  await page.mouse.click(...await onPage(page, RIDE));
  await until(async () => (await ride(page)).at > 9, 'the carriage rolls', 12000);
  await page.screenshot({ path: 'dist/shots/red-line-leaving.png' });
  // The keys are the lever as well.
  await page.keyboard.down('s');
  await page.waitForTimeout(200);
  await page.keyboard.up('s');
  await until(async () => (await ride(page)).go === 0, 'S pulls the lever back', 3000);
  await page.keyboard.down('w');
  await page.waitForTimeout(200);
  await page.keyboard.up('w');
  await until(async () => (await ride(page)).go === 1, 'W pushes it ahead', 3000);

  // Through every room, a moment in each.
  for (const name of ['gallery', 'banquet', 'mirrors', 'crypt', 'spider', 'organ', 'brink', 'run', 'cathedral']) {
    await ask(page, 'scene', { name });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `dist/shots/red-line-${name}.png` });
    assert.equal((await ride(page)).home, 0);
  }
  await ask(page, 'scene', { metres: 403.5 });
  await until(async () => (await ride(page)).home === 1, 'the carriage comes home', 12000);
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

test('red-line: a mouse catches rings by pointing where they go by', async (t) => {
  const { page, errors, close } = await visit('red-line');
  t.after(close);
  await ready(page);
  await ask(page, 'ride');
  await ask(page, 'scene', { metres: 246 });
  await ask(page, 'ride');
  // Metres along the line, to the right of the seat and up from the rails, as in rings.blood.
  const rings = [[258, -0.66, 1.4], [262, 0.66, 1.4], [266, -0.66, 1.4], [270, 0.66, 1.4], [275.5, 0.64, 1.52], [281, -0.68, 1.26], [288.5, 0.68, 1.26], [297.5, -0.64, 1.52]];
  for (const [metres, x, y] of rings) {
    // Where it will be when it is two metres away. Nothing is pressed.
    const [px, py] = await page.evaluate(([x, y, proj]) => {
      const lens = window.app.x.input;
      return [(0.5 + x / 2 * lens[proj] / 2) * innerWidth, (0.5 - y / 2 * lens[proj + 5] / 2) * innerHeight];
    }, [x, y - 1.58, abi.IN_VIEWS + 16]);
    await page.mouse.move(px, py);
    await until(async () => (await ride(page)).at > metres - 0.8, `the ring at ${metres} m`, 15000);
  }
  const bits = (await ride(page)).rings.toString(2).replaceAll('0', '').length;
  assert.ok(bits >= 5, `${bits} rings`);
  assert.deepEqual(errors, []);
});

test('red-line: a thumb on a phone looks about and starts the ride', async (t) => {
  const { page, errors, close } = await visit('red-line', { viewport: { width: 390, height: 844 } });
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
  // The hook itself starts off the left of this narrow screen.
  const [hookX] = await onPage(page, LANTERN);
  assert.ok(hookX < 0);
  const [lampX, lampY] = await onPage(page, [button[0], 1.54, button[2]]);
  for (const holder of [1, 2, 1]) {
    await touch('touchStart', lampX, lampY);
    await frames(page, 3);
    await touch('touchEnd');
    await until(async () => (await ride(page)).lantern === holder, 'the lantern from the panel', wait(3000));
  }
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
  await until(async () => (await ride(page)).at > 7, 'the carriage rolls', 10000);
  assert.equal((await ride(page)).lantern, 1);
  assert.deepEqual(errors, []);
});

test('red-line: seated hands pass the lantern on release and recover it after tracking loss', async (t) => {
  const { page, errors, close } = await visit('red-line', { headset: true });
  t.after(close);
  await ready(page);
  await page.evaluate(() => {
    const { left, right } = window.headset.controllers;
    window.headset.position.set(0, 1.14, 0);
    left.position.set(-0.47, 0.93, -0.66);
    right.position.set(0.05, 0.90, -0.38);
  });
  await enter(page);
  const heldBy = (i) => until(async () => (await ride(page)).lantern === i, `holder ${i}`, wait(3500));
  await page.evaluate(() => window.headset.controllers.left.updateButtonValue('squeeze', 1));
  await heldBy(0);
  await page.evaluate(() => window.headset.controllers.left.position.set(-0.05, 0.90, -0.38));
  for (const i of [1, 0]) {
    await page.waitForTimeout(wait(500));
    await page.evaluate((i) => {
      const { left, right } = window.headset.controllers;
      left.updateButtonValue('squeeze', 1 - i);
      right.updateButtonValue('squeeze', i);
    }, i);
    await heldBy(i);
  }
  await page.evaluate(() => { window.headset.controllers.left.connected = false; });
  await frames(page, 2);
  assert.equal((await ride(page)).lantern, 0, 'a brief occlusion is harmless');
  await heldBy(2);
  await page.evaluate(() => {
    const { right } = window.headset.controllers;
    right.position.set(-0.47, 0.93, -0.66);
    right.updateButtonValue('squeeze', 1);
  });
  await heldBy(1);
  assert.deepEqual(errors, []);
});

for (const kind of ['controllers', 'hands']) {
  test(`red-line: in a headset, ${kind} take the lever ahead and back`, async (t) => {
    const { page, errors, close } = await visit('red-line', { headset: true });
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
    await until(async () => (await ride(page)).at > 7, 'the carriage rolls', 10000);
    assert.equal((await ride(page)).go, 1);
    await page.screenshot({ path: `dist/shots/red-line-${kind}.png` });
    await pull(KNOB_AHEAD, KNOB_BACK);
    await until(async () => (await ride(page)).go === 0, 'and stops', 4000);
    await page.waitForTimeout(2500);
    const { at } = await ride(page);
    await page.waitForTimeout(300);
    assert.equal((await ride(page)).at, at);
    assert.deepEqual(errors, []);
  });
}

for (const kind of ['controllers', 'hands']) {
  test(`red-line: in a headset, ${kind} wind the box and catch rings`, async (t) => {
    const { page, errors, close } = await visit('red-line', { headset: true });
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
    await ask(page, 'ride');
    await ask(page, 'scene', { metres: 233.5, stay: 1.95 });
    await ask(page, 'ride');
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
    await ask(page, 'scene', { metres: 250 });
    await ask(page, 'ride');
    await page.evaluate(() => { window.put('left', [-0.62, 1.42, -0.35], false); window.put('right', [0.62, 1.42, -0.35], false); });
    await until(async () => (await ride(page)).at > 304, 'the run is over', 20000);
    const bits = (await ride(page)).rings.toString(2).replaceAll('0', '').length;
    assert.ok(bits >= 6, `${bits} rings`);
    await page.screenshot({ path: `dist/shots/red-line-rings-${kind}.png` });
    assert.deepEqual(errors, []);
  });
}
