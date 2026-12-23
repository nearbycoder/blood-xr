// Travels demos/bloodstream with a mouse, a finger and an emulated headset, and checks what is drawn.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { FARTHEST, centre } from '../../demos/bloodstream/path.js';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

/** Opens the demo, with its running app as `window.app`. */
async function visit(options) {
  const it = await open('/demos/bloodstream/', options);
  await it.page.waitForFunction(() => (window.app = document.querySelector('blood-xr')?.app)?.frames > 150);
  return it;
}

/** Cells drawn within 5 m whose middle is close to a point of the page, and the frame's cost. */
const look = (page, x = 0, y = 0, wide = 90) => page.evaluate(([abi, x, y, wide]) => {
  const { inst, out, input } = window.app.x;
  const v = input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 16);
  const p = input.subarray(abi.IN_VIEWS + 16, abi.IN_VIEWS + 32);
  let near = 0, cells = 0;
  for (let i = 0; i < out[abi.OUT_INSTANCES]; i++) {
    const k = i * abi.INSTANCE_STRIDE;
    // Walls are drawn at their own size, and cells are a good deal smaller than a metre.
    if (inst[k + abi.INST_SCALE] > 0.1) continue;
    cells++;
    const [a, b, c] = [inst[k], inst[k + 1], inst[k + 2]];
    const w = -(v[2] * a + v[6] * b + v[10] * c + v[14]);
    if (w < 0.3 || w > 5) continue;
    const sx = (p[0] * (v[0] * a + v[4] * b + v[8] * c + v[12]) / w * 0.5 + 0.5) * innerWidth;
    const sy = (0.5 - p[5] * (v[1] * a + v[5] * b + v[9] * c + v[13]) / w * 0.5) * innerHeight;
    if (Math.hypot(sx - x, sy - y) < wide) near++;
  }
  return { near, cells, draws: out[abi.OUT_DRAWS], triangles: out[abi.OUT_TRIANGLES] };
}, [{ ...abi }, x, y, wide]);

/** The mean of a few looks, because the blood comes in pulses. */
async function crowd(page, x, y, wide) {
  let sum = 0;
  for (let i = 0; i < 5; i++) {
    sum += (await look(page, x, y, wide)).near / 5;
    await page.waitForTimeout(60);
  }
  return sum;
}

const head = (page) => page.evaluate((i) => [...window.app.x.input.slice(i, i + 3)], abi.IN_HEAD);

test('the path for pages is the artery\'s own', () => {
  // demos/bloodstream/bloodstream_tests.blood holds `centre` in Blood to the same numbers.
  const near = (s, p) => centre(s).forEach((v, i) => assert.ok(Math.abs(v - p[i]) < 0.0005, `${s}: ${centre(s)}`));
  near(0, [0, 1.6, 0]);
  near(12, [0.81056, 2.03823, -12]);
  near(41, [0.56444, 1.57042, -41]);
  near(57, [0, 1.6, -57]);
  assert.equal(FARTHEST, 57);
});

test('the cursor parts the cells and a press scatters them', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  await page.screenshot({ path: 'dist/shots/bloodstream.png' });
  const [x, y] = [860, 330];
  const before = await crowd(page, x, y, 60);
  for (let i = 0; i < 20; i++) {
    await page.mouse.move(x + (i % 2) * 6, y);
    await page.waitForTimeout(80);
  }
  const parted = await crowd(page, x, y, 60);
  await page.screenshot({ path: 'dist/shots/bloodstream-parted.png' });
  assert.ok(before > 8 && parted < before * 0.6, `${before} cells were there, and ${parted} still are`);

  const crowded = await crowd(page, x, y, 190);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(250);
  const scattered = await crowd(page, x, y, 190);
  await page.screenshot({ path: 'dist/shots/bloodstream-scattered.png' });
  assert.ok(scattered < crowded * 0.75, `${crowded} cells were around, and ${scattered} still are`);
  assert.deepEqual(errors, []);
});

test('scrolling goes all the way to the heart, within the budget', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  // A press must not keep the wheel from the page.
  await page.mouse.click(860, 330);
  for (const [i, s] of [0, 9, 20, 30, 38, 46, 57].entries()) {
    const want = await page.evaluate((part) => (document.documentElement.scrollHeight - innerHeight) * part, s / FARTHEST);
    const at = await page.evaluate(() => scrollY);
    await page.mouse.wheel(0, want - at);
    await page.waitForFunction(([k, z]) => Math.abs(window.app.x.input[k] - z) < 0.2, [abi.IN_HEAD + 2, -s], { timeout: 15000 });
    const place = await head(page);
    const line = centre(-place[2]);
    assert.ok(Math.hypot(place[0] - line[0], place[1] - line[1]) < 0.02, `off the centre line at ${place}`);
    const it = await look(page);
    assert.ok(it.cells > 300, `only ${it.cells} cells at ${s} m`);
    assert.ok(it.draws < 60 && it.triangles < 150000, `${s} m: ${JSON.stringify(it)}`);
    await page.screenshot({ path: `dist/shots/bloodstream-${i}.png` });
  }
  assert.deepEqual(errors, []);
});

test('a finger scatters cells on a phone, and the page can still be swiped', async (t) => {
  const { page, errors, close } = await visit({ viewport: { width: 390, height: 844 } });
  t.after(close);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  const [x, y] = [220, 420];
  const before = await crowd(page, x, y, 60);
  await touch('touchStart', { x, y });
  await page.waitForTimeout(90);
  await touch('touchEnd');
  await page.waitForTimeout(250);
  const after = await crowd(page, x, y, 60);
  await page.screenshot({ path: 'dist/shots/bloodstream-phone.png' });
  assert.ok(after < before * 0.4, `${before} cells were there, and ${after} still are`);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('blood-xr').shadowRoot.querySelector('canvas')).touchAction), 'pan-y');
  assert.ok((await look(page)).triangles < 150000);
  assert.deepEqual(errors, []);
});

/** Where the visitor's left eye is along the artery. The view is written back with their travels in it. */
const depth = (page) => page.evaluate((i) => {
  const v = window.app.x.input.subarray(i, i + 16);
  return -(v[8] * v[12] + v[9] * v[13] + v[10] * v[14]);
}, abi.IN_VIEWS);

test('in a headset you stand still until you press on a disc', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  // Discs stand 7.5 m apart. Point at the next one.
  const next = centre(7.5).map((v, i) => v - centre(0)[i]);
  await page.evaluate((to) => {
    const { right, left } = window.headset.controllers;
    const from = [0.2, 1.35, -0.35];
    const d = to.map((v, i) => v - from[i]);
    const long = Math.hypot(...d);
    const [x, y, z] = d.map((v) => v / long);
    // The turn that takes -Z to d.
    const q = [y, -x, 0, 1 - z];
    const n = Math.hypot(...q);
    right.position.set(...from);
    right.quaternion.set(...q.map((v) => v / n));
    left.position.set(-0.25, 1.1, -0.3);
  }, next);
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate((i) => window.app.x.input[i], abi.IN_VIEW_COUNT), 2);
  assert.ok(Math.abs(await depth(page)) < 0.1, 'the visitor was moved');
  await page.screenshot({ path: 'dist/shots/bloodstream-vr.png' });
  const press = (v) => page.evaluate((v) => window.headset.controllers.right.updateButtonValue('trigger', v), v);
  await press(1);
  await page.waitForTimeout(200);
  await press(0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'dist/shots/bloodstream-vr-next.png' });
  assert.ok(Math.abs(await depth(page) + 7.5) < 0.1, `the visitor is at ${await depth(page)}, not on the next disc`);
  const it = await look(page);
  assert.ok(it.draws < 150 && it.triangles < 200000, JSON.stringify(it));
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});

test('in a headset the left stick walks up the artery', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  const push = (side, x, y) => page.evaluate(([side, x, y]) => window.headset.controllers[side].updateAxes('thumbstick', x, y), [side, x, y]);
  // Forward is negative in WebXR.
  await push('left', 0, -1);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'dist/shots/bloodstream-vr-walk.png' });
  await push('left', 0, 0);
  await page.waitForTimeout(500);
  const there = -(await depth(page));
  assert.ok(there > 3.5 && there < 7, `walked ${there} m`);
  await page.waitForTimeout(500);
  assert.ok(Math.abs(-(await depth(page)) - there) < 0.01, 'still moving');
  await page.screenshot({ path: 'dist/shots/bloodstream-vr-walked.png' });
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});

test('in a room the heart floats ahead of you', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter AR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'dist/shots/bloodstream-ar.png' });
  const it = await look(page);
  assert.ok(it.cells > 1000 && it.draws < 150 && it.triangles < 200000, JSON.stringify(it));
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});
