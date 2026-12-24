// Plays demos/dry-fire: a visitor with a mouse, and one in the emulated headset who loads by hand. Where
// things are comes from the world's own `where` verb, in metres; everything else is done with the devices.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });
const shot = (page, name) => page.screenshot({ path: `dist/shots/dry-fire-${name}.png` });
const FORWARD = [0, 0, 0, 1];

async function visit(t, options = {}) {
  const { page, errors, close } = await open('/demos/dry-fire/', options);
  t.after(close);
  await page.waitForFunction(() => {
    window.app = document.querySelector('blood-xr').app;
    return window.app?.frames > 10;
  }, null, { timeout: 30_000 });
  await page.evaluate((abi) => {
    const { x } = window.app;
    window.ask = (name, args = {}) => JSON.parse(x.command(JSON.stringify({ op: 'tool', name, args }))).result;
    window.where = () => {
      const now = JSON.parse(window.ask('where'));
      for (const hand of now.hands) hand.has = hand.has.split('.').pop();
      now.gun = Object.fromEntries(now.guns.map((g) => [g.id, { ...g, way: g.way.split('.').pop() }]));
      now.drill = now.drill.split('.').pop();
      return now;
    };
    // A place in the world, in pixels of the page.
    window.onPage = ([a, b, c]) => {
      const v = x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 32);
      const eye = [0, 1, 2].map((r) => v[r] * a + v[4 + r] * b + v[8 + r] * c + v[12 + r]);
      return [innerWidth * (0.5 + (0.5 * eye[0] * v[16]) / -eye[2]), innerHeight * (0.5 - (0.5 * eye[1] * v[21]) / -eye[2])];
    };
  }, { ...abi });
  // The first three are on the bench, once their models have arrived.
  await page.waitForFunction(() => window.where().guns.slice(0, 3).every((g) => g.here), null, { timeout: 30_000 });
  return { page, errors };
}

const where = (page) => page.evaluate(() => window.where());
const until = (page, what, arg) => page.waitForFunction(what, arg, { timeout: 15_000 });

test('a visitor with a mouse takes a gun, hits the paper, and loads it again', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t);
  const click = async (place) => {
    const [x, y] = await page.evaluate((p) => window.onPage(p), place);
    await page.mouse.move(x, y);
    await page.waitForTimeout(80);
    await page.mouse.down();
    await page.waitForTimeout(60);
    await page.mouse.up();
  };
  const gun = async (id) => (await where(page)).gun[id];

  await click((await gun('pistol')).mid);
  await until(page, () => window.where().hands[1].has === 'Gun');
  const before = (await gun('pistol')).rounds;

  // The sights come up with the right button, and what they cover is what gets hit.
  const paper = [0, 1.5, -(await where(page)).paper];
  const [x, y] = await page.evaluate((p) => window.onPage(p), paper);
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(500);
  for (let i = 0; i < 3; i++) {
    await page.mouse.down();
    await page.waitForTimeout(70);
    await page.mouse.up();
    await page.waitForTimeout(260);
  }
  await shot(page, 'page');
  await page.mouse.up({ button: 'right' });
  const after = await where(page);
  assert.equal(after.gun.pistol.shots, 3);
  assert.equal(after.gun.pistol.rounds, before - 3);
  assert.ok(after.holes >= 2, `three shots over the sights left ${after.holes} holes`);
  assert.ok(after.score >= 12, `and scored ${after.score}`);

  await page.keyboard.press('r');
  await until(page, (n) => window.where().gun.pistol.rounds >= n, before - 1);

  // Another gun straight from the bench: the first goes home by itself.
  await click(await gun('pump').then((g) => g.mid));
  await until(page, () => window.where().hands[1].gun === 'pump');
  assert.equal((await gun('pistol')).way, 'Loose');

  // Space starts the course, and an agent can see that it is on.
  await page.keyboard.press(' ');
  await until(page, () => window.where().drill !== 'Idle');
  assert.equal(await page.evaluate(() => window.ask('@busy')), 'a drill');
  assert.deepEqual(errors, []);
});

test('someone in a headset loads a pistol by hand, shoots, and throws it up', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await until(page, () => window.app.session);
  await page.waitForTimeout(600);

  // Devices are placed in the room, and the world says how far the room has been moved.
  const origin = await page.evaluate((abi) => {
    const { input } = window.app.x;
    window.headset.position.set(0, 1.6, 0);
    return new Promise((done) => setTimeout(() => done([0, 1, 2].map((i) => input[abi.IN_HEAD + i] - [0, 1.6, 0][i])), 200));
  }, { ...abi });
  const place = (side, p, q) => page.evaluate(([side, p, q]) => {
    const c = window.headset.controllers[side];
    c.position.set(...p);
    c.quaternion.set(...q);
  }, [side, p.map((v, i) => v - origin[i]), q]);
  const at = { left: [-0.25, 1.2, -0.1], right: [0.25, 1.2, -0.1] };
  const go = async (side, to, q = FORWARD, ms = 260) => {
    const from = at[side];
    const n = Math.round(ms / 16);
    for (let i = 1; i <= n; i++) {
      await place(side, from.map((v, k) => v + ((to[k] - v) * i) / n), q);
      await page.waitForTimeout(12);
    }
    at[side] = to;
    await page.waitForTimeout(80);
  };
  const press = async (side, button, value) => {
    await page.evaluate(([s, b, v]) => window.headset.controllers[s].updateButtonValue(b, v), [side, button, value]);
    await page.waitForTimeout(60);
  };
  const tap = async (side, button) => { await press(side, button, 1); await press(side, button, 0); };

  await place('left', at.left, FORWARD);
  await go('right', (await where(page)).gun.pistol.grip);
  await press('right', 'squeeze', 1);
  assert.equal((await where(page)).hands[1].has, 'Gun');
  const hold = [0.1, 1.42, -0.25];
  const tilt = [0.12, 0.28, 0.18, 0.93];
  await go('right', hold, tilt);

  // The magazine falls out, and the round in the chamber stays.
  const held = (await where(page)).gun.pistol.rounds;
  await tap('right', 'a-button');
  await page.waitForTimeout(500);
  assert.equal((await where(page)).gun.pistol.rounds, 1);

  // A fresh one from the bench goes up into the grip.
  const fresh = (await where(page)).magazines.find((m) => m.gun === 'pistol' && m.at[1] > 0.8);
  assert.ok(fresh, 'one lies on the bench');
  await go('left', fresh.at);
  await press('left', 'squeeze', 1);
  assert.equal((await where(page)).hands[0].has, 'Thing');
  await shot(page, 'magazine');
  await go('left', [0.09, 1.28, -0.24], tilt);
  await go('left', [0.1, 1.41, -0.25], tilt);
  await press('left', 'squeeze', 0);
  assert.ok((await where(page)).gun.pistol.rounds >= held - 1, 'it is loaded');
  await go('left', [-0.25, 1.2, -0.1]);

  await go('right', [0.05, 1.5, -0.35]);
  await tap('right', 'trigger');
  await tap('right', 'trigger');
  await shot(page, 'headset');
  assert.equal((await where(page)).gun.pistol.shots, 2);

  // Up in the air with a flick, and left to fall.
  await go('right', [0.1, 1.2, -0.3]);
  await go('right', [0.1, 1.45, -0.3], FORWARD, 110);
  await press('right', 'squeeze', 0);
  await until(page, () => window.where().gun.pistol.way === 'Loose');
  await shot(page, 'throw');
  await until(page, () => { const g = window.where().gun.pistol; return g.way === 'Loose' && g.mid[1] < 1.1; });

  // Wherever it fell, the bell brings it home.
  await page.evaluate(() => window.ask('tidy'));
  await until(page, () => { const g = window.where().gun.pistol; return g.mid[1] > 0.9 && Math.abs(g.mid[0]) < 0.6 && g.mid[2] < -0.3; });
  await shot(page, 'home');
  assert.deepEqual(errors, []);
});

test('bare fingers pick up a magazine and let it go', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await until(page, () => window.app.session);
  const palm = [0.25, 1.2, -0.2];
  const put = (p) => page.evaluate((p) => {
    window.headset.primaryInputMode = 'hand';
    const hand = window.headset.hands.right;
    hand.position.set(...p);
    hand.quaternion.set(0, 0, -0.7071, 0.7071);
  }, p);
  const pinch = (v) => page.evaluate((v) => window.headset.hands.right.updatePinchValue(v), v);
  await put(palm);
  await until(page, () => window.where().hands[1].at[1] > 1 && window.where().hands[1].tip[1] > 1);
  await page.waitForTimeout(500);
  const now = await where(page);
  // How far the fingertips are from the hand's own origin, with the room's place in it.
  const off = now.hands[1].tip.map((v, i) => v - palm[i]);
  const to = (p) => put(p.map((v, i) => v - off[i]));
  await to(now.magazines.find((m) => m.gun === 'pistol' && m.at[1] > 0.8).at);
  await page.waitForTimeout(400);
  await pinch(1);
  await until(page, () => window.where().hands[1].has === 'Thing');
  await to([0.05, 1.35, -0.4]);
  await page.waitForTimeout(400);
  await shot(page, 'fingers');
  await pinch(0);
  await until(page, () => window.where().hands[1].has === 'Nothing');
  assert.deepEqual(errors, []);
});
