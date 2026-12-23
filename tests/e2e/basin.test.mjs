// Plays with the basin: a mouse that scoops, dips, pours and rings, a finger, and a hand in a headset.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open as openPage } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

/** Opens the demo, with its running app as `window.app`. */
async function open(options) {
  const it = await openPage('/demos/basin/', options);
  await it.page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 30);
  return it;
}

/** What the basin says of itself, as an agent would hear it. */
const look = async (page) => {
  const said = await page.evaluate(() => JSON.parse(window.app.x.command(JSON.stringify({ op: 'tool', name: 'describe', args: {} }))).result);
  const number = (pattern) => +said.match(pattern)[1];
  return {
    said,
    beaker: number(/beaker is (\d+)%/), bowl: number(/bowl (\d+)%/), bell: number(/bell (\d+)%/),
    rings: number(/rung (\d+) times/), crowns: number(/thrown (\d+) crowns/), level: number(/stands ([\d.]+) cm/),
  };
};

/** Waits for something the basin says, for a computer that others keep busy. */
async function until(page, what, holds, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const now = await look(page);
    if (holds(now)) return now;
    assert.ok(Date.now() < end, `${what}: ${now.said}`);
    await page.waitForTimeout(100);
  }
}

const cost = (page) => page.evaluate(([draws, triangles]) => {
  const { out } = window.app.x;
  return { draws: out[draws], triangles: out[triangles] };
}, [abi.OUT_DRAWS, abi.OUT_TRIANGLES]);

// Where things are on a page of 1280 by 720. See the first screenshot.
const BOWL = [860, 560];
const BELL = [920, 456];

test('a bowl dipped in the pool comes up full, and pours out again', async (t) => {
  const { page, errors, close } = await open();
  t.after(close);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'dist/shots/basin.png' });
  assert.equal((await look(page)).bowl, 0);

  await page.mouse.move(...BOWL, { steps: 8 });
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.move(700, 540, { steps: 25 });
  await page.waitForTimeout(700);
  await page.mouse.move(690, 440, { steps: 25 });
  const full = await until(page, 'the bowl never filled', (now) => now.bowl > 60);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/basin-bowl.png' });
  assert.ok((await look(page)).bowl > full.bowl * 0.7, 'the bowl leaks');

  await page.mouse.move(660, 250, { steps: 25 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: 'dist/shots/basin-pour.png' });
  await until(page, 'the bowl never emptied', (now) => now.bowl < 25);
  const busy = await cost(page);
  assert.ok(busy.draws < 150 && busy.triangles < 200000, JSON.stringify(busy));
  await page.mouse.up();
  assert.deepEqual(errors, []);
});

test('the bell rings at a click and not at a glance', async (t) => {
  const { page, errors, close } = await open();
  t.after(close);
  await page.mouse.move(...BELL, { steps: 8 });
  await page.waitForTimeout(500);
  const before = (await look(page)).rings;
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await until(page, 'the bell is silent', (now) => now.rings === before + 1);
  assert.deepEqual(errors, []);
});

test('a finger stirs the pool, and left alone it throws a crown', async (t) => {
  const { page, errors, close } = await open();
  t.after(close);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', 560, 470);
  for (let i = 0; i < 20; i++) {
    await touch('touchMove', 560 + i * 8, 470 + Math.sin(i / 3) * 40);
    await page.waitForTimeout(25);
  }
  await page.screenshot({ path: 'dist/shots/basin-stir.png' });
  await touch('touchEnd');
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'dist/shots/basin-scoop.png' });
  await until(page, 'no drop fell', (now) => now.crowns > 0, 25000);
  assert.deepEqual(errors, []);
});

test('in a headset a hand lifts the bowl out of the pool', async (t) => {
  const { page, errors, close } = await open({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  /** Moves the right controller in a straight line. */
  const go = (to, ms, turn = 0) => page.evaluate(async ([to, ms, turn]) => {
    const { right } = window.headset.controllers;
    const from = right.position.toArray ? right.position.toArray() : [right.position.x, right.position.y, right.position.z];
    const start = performance.now();
    for (let k = 0; k < 1;) {
      k = Math.min((performance.now() - start) / ms, 1);
      right.position.set(...from.map((v, i) => v + (to[i] - v) * k));
      right.quaternion.set(0, 0, Math.sin((turn * k) / 2), Math.cos((turn * k) / 2));
      await new Promise((done) => setTimeout(done, 8));
    }
  }, [to, ms, turn]);
  const squeeze = (v) => page.evaluate((v) => window.headset.controllers.right.updateButtonValue('squeeze', v), v);

  // The basin stands 0.68 m ahead with its rim at 0.91 m, and the bowl on the rim to the right.
  await page.evaluate(() => { window.headset.quaternion.set(-0.3, 0, 0, 0.954); });
  await go([0.21, 0.99, -0.36], 300);
  await page.waitForTimeout(200);
  await squeeze(1);
  await go([0.12, 1.12, -0.58], 400);
  await go([0.05, 0.93, -0.66], 500, 0.9);
  await page.waitForTimeout(500);
  await go([0.05, 0.90, -0.66], 200, 0);
  await go([0.05, 1.20, -0.66], 900, 0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'dist/shots/basin-xr.png' });
  await until(page, 'the bowl came up empty', (now) => now.bowl > 40);
  await go([-0.02, 1.20, -0.66], 500, 2.4);
  await until(page, 'the bowl never emptied', (now) => now.bowl < 25);
  await squeeze(0);
  assert.equal(await page.evaluate((i) => window.app.x.input[i], abi.IN_VIEW_COUNT), 2);
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});
