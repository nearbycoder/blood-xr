// Plays demos/heart with a mouse, a finger and in an emulated headset, and reads what it does from
// the instances it draws.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open as openPage } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

// Where things are on a 1280 by 720 page. See dist/shots/heart.png.
const HEART = [655, 330];
const SLICE = [840, 494];
const APART = [844, 530];

/** Opens the demo, with its running app as `window.app`. */
async function visit(options) {
  const it = await openPage('/demos/heart/', options);
  await it.page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 30, null, { timeout: 60000 });
  await it.page.evaluate((abi) => {
    /** Every drawn instance, with what it is made of. */
    window.look = () => {
      const { inst, draws, out, materials } = window.app.x;
      const all = [];
      for (let d = 0; d < out[abi.OUT_DRAWS]; d++) {
        const k = d * abi.DRAW_STRIDE;
        const flags = materials[draws[k + abi.DRAW_MATERIAL] * abi.MATERIAL_STRIDE + abi.MAT_FLAGS];
        for (let i = 0; i < draws[k + abi.DRAW_COUNT]; i++) {
          const at = (draws[k + abi.DRAW_FIRST] + i) * abi.INSTANCE_STRIDE;
          all.push({ mesh: draws[k + abi.DRAW_MESH], flags, words: [...inst.subarray(at, at + abi.INSTANCE_STRIDE)] });
        }
      }
      return all;
    };
    /** The pieces of the heart: what has a second shape. */
    window.pieces = () => window.look().filter((i) => i.flags & abi.MATF_MORPH);
  }, { ...abi });
  return it;
}

const state = (page) => page.evaluate((abi) => {
  const pieces = window.pieces();
  const spread = Math.hypot(...[0, 1, 2].map((a) => {
    const at = pieces.map((p) => p.words[a]);
    return Math.max(...at) - Math.min(...at);
  }));
  const count = new Map();
  for (const i of window.look()) if (!i.flags) count.set(i.mesh, (count.get(i.mesh) ?? 0) + 1);
  const { out } = window.app.x;
  return {
    pieces: pieces.length, spread, turn: pieces[0].words.slice(4, 8), cut: pieces.some((p) => p.flags & abi.MATF_CUT),
    most: Math.max(...count.values()), draws: out[abi.OUT_DRAWS], triangles: out[abi.OUT_TRIANGLES],
  };
}, { ...abi });

/** Beats a minute, from how often the ventricles close. */
const rate = (page, seconds) => page.evaluate(([word, ms]) => new Promise((done) => {
  const beats = [];
  const start = performance.now();
  let was = 1;
  const step = () => {
    const now = performance.now();
    const squeeze = window.pieces()[0].words[word];
    if (was < 0.5 && squeeze >= 0.5) beats.push(now);
    was = squeeze;
    if (now - start < ms) requestAnimationFrame(step);
    else done(((beats.length - 1) * 60000) / (beats[beats.length - 1] - beats[0]));
  };
  step();
}), [abi.INST_PARAM, seconds * 1000]);

test('clicks in rhythm drive the heart, and it settles when they stop', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  await page.screenshot({ path: 'dist/shots/heart.png' });
  await page.mouse.move(...HEART);
  const rest = await rate(page, 5);
  assert.ok(rest > 60 && rest < 72, `at rest it beats ${rest} times a minute`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'dist/shots/heart-named.png' });

  // Twice a second for six seconds, and still going while it is measured.
  const clicks = (async () => {
    const start = Date.now();
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(Math.max(0, start + i * 480 - Date.now()));
      await page.mouse.down();
      await page.waitForTimeout(60);
      await page.mouse.up();
    }
  })();
  await page.waitForTimeout(4000);
  const driven = await rate(page, 5);
  await page.screenshot({ path: 'dist/shots/heart-driven.png' });
  await clicks;
  assert.ok(driven > 110 && driven < 140, `a click every 480 ms is 125 a minute, not ${driven}`);

  await page.waitForTimeout(14000);
  const later = await rate(page, 4);
  assert.ok(later < driven - 25, `it still beats ${later} times a minute`);
  assert.deepEqual(errors, []);
});

test('the mouse turns it, slices it with blood inside, and takes it apart', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  const before = await state(page);
  assert.ok(!before.cut);
  await page.mouse.move(...HEART);
  await page.mouse.down();
  await page.mouse.move(HEART[0] + 260, HEART[1] - 40, { steps: 12 });
  await page.mouse.up();
  const turned = await state(page);
  const dot = Math.abs(before.turn.reduce((n, v, i) => n + v * turned.turn[i], 0));
  assert.ok(dot < 0.95, 'a drag across the page did not turn it');
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'dist/shots/heart-turned.png' });

  await page.mouse.click(...SLICE);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'dist/shots/heart-sliced.png' });
  const sliced = await state(page);
  assert.ok(sliced.cut, 'nothing is cut');
  assert.ok(sliced.most > 100, `only ${sliced.most} blood cells show`);
  assert.ok(sliced.draws < 150 && sliced.triangles < 200000, JSON.stringify(sliced));

  await page.mouse.click(...SLICE);
  await page.waitForTimeout(600);
  await page.mouse.click(...APART);
  await page.waitForTimeout(3000);
  await page.mouse.move(20, 20);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/heart-apart.png' });
  const apart = await state(page);
  assert.ok(!apart.cut);
  assert.ok(apart.spread > before.spread * 1.35, `it spread from ${before.spread} m to ${apart.spread} m`);
  await page.mouse.click(...APART);
  await page.waitForTimeout(3000);
  const whole = await state(page);
  assert.ok(Math.abs(whole.spread - before.spread) < 0.06, 'it did not close again');
  assert.deepEqual(errors, []);
});

test('a finger taps the pace on a phone', async (t) => {
  const { page, errors, close } = await visit({ viewport: { width: 390, height: 780 } });
  t.after(close);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/heart-phone.png' });
  const cdp = await page.context().newCDPSession(page);
  const start = Date.now();
  const taps = (async () => {
    for (let i = 0; i < 16; i++) {
      await page.waitForTimeout(Math.max(0, start + i * 500 - Date.now()));
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 360 }] });
      await page.waitForTimeout(120);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
  })();
  await page.waitForTimeout(3500);
  const driven = await rate(page, 4);
  await taps;
  assert.ok(driven > 104 && driven < 136, `a tap every half second is 120 a minute, not ${driven}`);
  assert.deepEqual(errors, []);
});

test('it hangs in a real room, and a hand holds it, turns it and sets its pace', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter AR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 90);
  await page.waitForTimeout(500);
  const before = await state(page);
  // Reach into it, squeeze, and roll the wrist.
  const hold = (x, y, z, roll) => page.evaluate(([x, y, z, roll]) => {
    const { right } = window.headset.controllers;
    right.position.set(x, y, z);
    right.quaternion.set(0, 0, Math.sin(roll / 2), Math.cos(roll / 2));
  }, [x, y, z, roll]);
  await hold(0.03, 1.5, -0.68, 0);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('squeeze', 1));
  await page.waitForTimeout(200);
  for (let i = 1; i <= 8; i++) {
    await hold(0.03 + 0.01 * i, 1.5, -0.68, -0.1 * i);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'dist/shots/heart-ar.png' });
  const held = await state(page);
  const dot = Math.abs(before.turn.reduce((n, v, i) => n + v * held.turn[i], 0));
  assert.ok(dot < 0.96, 'the heart did not follow the wrist');

  const start = Date.now();
  const pulls = (async () => {
    for (let i = 0; i < 16; i++) {
      await page.waitForTimeout(Math.max(0, start + i * 500 - Date.now()));
      await page.evaluate(() => window.headset.controllers.right.updateButtonValue('trigger', 1));
      await page.waitForTimeout(140);
      await page.evaluate(() => window.headset.controllers.right.updateButtonValue('trigger', 0));
    }
  })();
  await page.waitForTimeout(3500);
  const driven = await rate(page, 4);
  await pulls;
  assert.ok(driven > 104 && driven < 136, `a pull every half second is 120 a minute, not ${driven}`);
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});

test('in VR both eyes see it in its theatre', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 90);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'dist/shots/heart-vr.png' });
  assert.equal(await page.evaluate((i) => window.app.x.input[i], abi.IN_VIEW_COUNT), 2);
  const seen = await state(page);
  assert.ok(seen.draws < 150 && seen.triangles < 200000, JSON.stringify(seen));
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});
