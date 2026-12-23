// Gets down a hall in an emulated headset with bare hands alone, and on a page with keys.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test, { before } from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';
import { buildFixture } from './portal.mjs';

const SHOTS = 'dist/shots';
before(() => { mkdirSync(SHOTS, { recursive: true }); buildFixture('moves'); });

/** Opens the hall. In a headset, both hands are bare and hang ready in front. */
async function enter(t, { headset = true } = {}) {
  const it = await open('/fixtures/moves/', { headset });
  t.after(it.close);
  const { page } = it;
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 10);
  if (headset) {
    await page.evaluate(() => {
      const { headset } = window;
      headset.primaryInputMode = 'hand';
      window.hand = (which, x, y, z, turn, pose) => {
        const h = headset.hands[which];
        h.position.set(x, y, z);
        h.quaternion.set(...turn);
        if (pose) h.poseId = pose;
      };
      for (const [which, side] of [['left', -1], ['right', 1]]) window.hand(which, side * 0.2, 1.05, -0.25, [0, 0, 0, 1], 'default');
    });
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => window.app.session && window.app.frames > 30);
  }
  return it;
}

/** Where the player's eyes are in the world, and the way they face, from the matrix the page is drawn with. */
const player = (page) => page.evaluate((at) => {
  const v = window.app.x.input.subarray(at, at + 16);
  const from = (i) => -(v[i] * v[12] + v[i + 1] * v[13] + v[i + 2] * v[14]);
  return { x: from(0), y: from(4), z: from(8), yaw: Math.atan2(v[2], v[10]) };
}, abi.IN_VIEWS);

/** Swings both fists in turn for some seconds, as someone jogging on the spot does. */
const jog = (page, seconds) => page.evaluate((seconds) => new Promise((done) => {
  const start = performance.now();
  const step = () => {
    const t = (performance.now() - start) / 1000;
    const s = Math.sin(t * 1.4 * 2 * Math.PI) * (t < seconds ? 0.16 : 0);
    for (const [which, side] of [['left', -1], ['right', 1]]) {
      window.hand(which, side * 0.2, 1.05 + side * s * 0.4, -0.25 - side * s, [0, 0, side * 0.6, 0.8], 'fist');
    }
    if (t < seconds) requestAnimationFrame(step); else done();
  };
  step();
}), seconds);

/** A right hand on edge with the palm facing in, tipped up by `pitch` and rolled clockwise by `roll`. */
const edgeOn = (pitch, roll = 0) => {
  const [a, b] = [pitch / 2, (-Math.PI / 2 - roll) / 2].map((h) => [Math.sin(h), Math.cos(h)]);
  return [a[0] * b[1], -a[0] * b[0], a[1] * b[0], a[1] * b[1]];
};

test('swinging bare hands runs down a hall, and a wall stops it', async (t) => {
  const { page, errors } = await enter(t);
  const start = await player(page);
  // Looking a little to one side changes nothing: the body still faces down the hall.
  await page.evaluate(() => window.headset.quaternion.set(0, Math.sin(0.2), 0, Math.cos(0.2)));
  const running = jog(page, 6);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/moves-run.png` });
  await running;
  const there = await player(page);
  assert.ok(start.z - there.z > 6, `ran from ${start.z} to ${there.z}`);
  assert.ok(Math.abs(there.x) < 1.2 && Math.abs(there.y - start.y) < 0.01, JSON.stringify(there));
  await page.waitForTimeout(700);
  const stopped = await player(page);
  await page.waitForTimeout(500);
  assert.ok(Math.abs((await player(page)).z - stopped.z) < 0.01, 'still sliding');
  // On through the gap and down to the far wall, which is at 21.
  for (let i = 0; i < 4 && (await player(page)).z > -20.5; i++) await jog(page, 4);
  const end = await player(page);
  assert.ok(end.z < -8 && end.z > -20.8, JSON.stringify(end));
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});

test('a bare hand teleports down a hall, facing the way the wrist turned', async (t) => {
  const { page, errors } = await enter(t);
  const start = await player(page);
  const aim = (turn, pose) => page.evaluate(([turn, pose]) => window.hand('right', 0.18, 1.25, -0.35, turn, pose), [turn, pose]);
  // Opened, it goes nowhere.
  await aim(edgeOn(0.1), 'finger-gun');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/moves-aim.png` });
  await aim(edgeOn(0.1), 'open');
  await page.waitForTimeout(500);
  assert.deepEqual(await player(page), start);

  await aim(edgeOn(0.1), 'finger-gun');
  await page.waitForTimeout(500);
  for (let i = 1; i <= 10; i++) { await aim(edgeOn(0.1, i * 0.07)); await page.waitForTimeout(30); }
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/moves-aim-turned.png` });
  await aim(edgeOn(0.1, 0.7), 'fist');
  await page.waitForTimeout(400);
  const there = await player(page);
  assert.ok(start.z - there.z > 3 && start.z - there.z < 7, JSON.stringify(there));
  assert.ok(there.yaw < -0.5 && there.yaw > -1.3, `faces ${there.yaw}`);
  assert.ok(Math.abs(there.y - start.y) < 0.01);
  await page.waitForTimeout(800);
  assert.deepEqual(await player(page), there, 'one landing for one closing');
  await page.screenshot({ path: `${SHOTS}/moves-landed.png` });
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});

test('ghost hands show how, until it is done, and the page remembers', async (t) => {
  const { page, errors } = await enter(t);
  await page.waitForTimeout(8200);
  await page.screenshot({ path: `${SHOTS}/moves-hint.png` });
  await jog(page, 2.5);
  assert.equal(await page.evaluate(() => localStorage.getItem('bxr.moves')), '1');
  assert.deepEqual(errors, []);
});

test('keys walk a page, and stop at its walls', async (t) => {
  const { page, errors } = await enter(t, { headset: false });
  await page.locator('blood-xr').click();
  const start = await player(page);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  const there = await player(page);
  assert.ok(start.z - there.z > 1.5 && start.z - there.z < 5, `walked from ${start.z} to ${there.z}`);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(3000);
  await page.keyboard.up('ArrowLeft');
  const side = await player(page);
  assert.ok(side.x < -2.6 && side.x > -2.8, `at the wall: ${side.x}`);
  await page.screenshot({ path: `${SHOTS}/moves-page.png` });
  assert.deepEqual(errors, []);
});
