// Plays the flock with a mouse, and checks what it does from the instances it draws.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open as openPage } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

/** Opens the demo, with its running app as `window.app`. */
async function open(options) {
  const it = await openPage('/demos/murmuration/', options);
  await it.page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 60);
  return it;
}

/** Where on the page the birds are: their mean x from -1 to 1, and how many are near a point. */
const look = (page, x = 0, y = 0) => page.evaluate(([abi, px, py]) => {
  const { inst, draws, out, input } = window.app.x;
  const v = input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 16);
  const p = input.subarray(abi.IN_VIEWS + 16, abi.IN_VIEWS + 32);
  // The birds are by far the largest draw.
  let at = 0;
  for (let d = 0; d < out[abi.OUT_DRAWS]; d++) {
    if (draws[d * abi.DRAW_STRIDE + abi.DRAW_COUNT] > draws[at + abi.DRAW_COUNT]) at = d * abi.DRAW_STRIDE;
  }
  const count = draws[at + abi.DRAW_COUNT];
  let sum = 0, near = 0;
  for (let i = 0; i < count; i++) {
    const k = (draws[at + abi.DRAW_FIRST] + i) * abi.INSTANCE_STRIDE;
    const [a, b, c] = [inst[k], inst[k + 1], inst[k + 2]];
    const w = -(v[2] * a + v[6] * b + v[10] * c + v[14]);
    const sx = (p[0] * (v[0] * a + v[4] * b + v[8] * c + v[12])) / w;
    const sy = (p[5] * (v[1] * a + v[5] * b + v[9] * c + v[13])) / w;
    sum += sx;
    if (Math.hypot(sx - px, sy - py) < 0.28) near++;
  }
  return { count, x: sum / count, near, draws: out[abi.OUT_DRAWS], triangles: out[abi.OUT_TRIANGLES] };
}, [{ ...abi }, x, y]);

/** How many letters are drawn. */
const letters = (page) => page.evaluate((abi) => {
  const { draws, out, materials } = window.app.x;
  let n = 0;
  for (let d = 0; d < out[abi.OUT_DRAWS]; d++) {
    const k = d * abi.DRAW_STRIDE;
    if (materials[draws[k + abi.DRAW_MATERIAL] * abi.MATERIAL_STRIDE + abi.MAT_SHADE] === abi.SHADE_TEXT) n += draws[k + abi.DRAW_COUNT];
  }
  return n;
}, { ...abi });

test('the cursor leads the flock across the sky and a press scatters it', async (t) => {
  const { page, errors, close } = await open();
  t.after(close);
  await page.screenshot({ path: 'dist/shots/murmuration.png' });

  // A hand is never quite still, and a mouse that is has been let go of.
  const lead = async (x, y) => {
    for (let i = 0; i < 12; i++) {
      await page.mouse.move(x + (i % 2) * 60, y, { steps: 10 });
      await page.waitForTimeout(350);
    }
  };
  await lead(1000, 230);
  const right = await look(page);
  await lead(220, 230);
  const left = await look(page);
  assert.ok(right.x - left.x > 0.4, `the flock went from ${right.x} to ${left.x}`);

  const spot = [(250 / 1280) * 2 - 1, 1 - (230 / 720) * 2];
  await page.mouse.move(250, 230);
  const before = await look(page, ...spot);
  assert.ok(before.near > 1000, `only ${before.near} birds came to the cursor`);
  await page.screenshot({ path: 'dist/shots/murmuration-led.png' });
  await page.mouse.down();
  await page.waitForTimeout(700);
  const after = await look(page, ...spot);
  await page.screenshot({ path: 'dist/shots/murmuration-scattered.png' });
  await page.mouse.up();
  assert.ok(after.near < before.near * 0.6, `${before.near} birds were there, and ${after.near} still are`);

  assert.ok(left.draws < 150 && left.triangles < 200000, JSON.stringify(left));
  assert.deepEqual(errors, []);
});

test('a click shows the numbers and a tap puts them away', async (t) => {
  const { page, errors, close } = await open();
  t.after(close);
  const quiet = await letters(page);
  // The switch hangs low and to the left. See the screenshot.
  await page.mouse.move(456, 664, { steps: 5 });
  await page.waitForTimeout(250);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'dist/shots/murmuration-numbers.png' });
  assert.ok(await letters(page) > quiet + 80, 'no words came up');

  // A finger turns them off again.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 456, y: 664 }] });
  await page.waitForTimeout(250);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  assert.ok(await letters(page) <= quiet, 'the sheet is still up');
  assert.deepEqual(errors, []);
});

test('both eyes see it in a headset, and a trigger works there', async (t) => {
  const { page, errors, close } = await open({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  await page.evaluate(() => {
    const { right } = window.headset.controllers;
    right.position.set(0.2, 1.35, -0.35);
    right.quaternion.set(0.2, 0, 0, 0.98);
  });
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate((i) => window.app.x.input[i], abi.IN_VIEW_COUNT), 2);
  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('trigger', 1));
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'dist/shots/murmuration-xr.png' });
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});
