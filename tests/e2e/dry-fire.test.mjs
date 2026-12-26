// Plays demos/dry-fire: a visitor with a mouse, and one in the emulated headset who loads by hand. Where
// things are comes from the world's own `where` verb, in metres; everything else is done with the devices.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open, wait } from './browser.mjs';
import { enter, fingers, frames, onPage, press, saved, visit as play } from './play-kit.mjs';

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

/** Enters the headset with a controller in each hand, and hands back what moves them. */
async function controllers(page) {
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
  return { place, at, go, press, tap };
}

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
  await click([-0.62, 0.985, -1.02]);
  await frames(page, 6);
  assert.equal((await gun('pistol')).shots, 0, 'the bell used the click');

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
  const { place, at, go, press, tap } = await controllers(page);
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

// The page chooses its first hint from the primary pointer before the first tap.
async function touchScreen(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}

for (const phone of [false, true]) {
  test(`${phone ? 'a finger on a phone' : 'a mouse'} starts the course at the sign, knocks down six plates and reloads between pairs`, { timeout: wait(60_000) }, async (t) => {
    const { page, errors } = await visit(t, phone ? { viewport: { width: 844, height: 390 }, before: touchScreen } : {});
    const finger = phone && await fingers(page);
    const click = async (place) => {
      const [x, y] = await page.evaluate((p) => window.onPage(p), place);
      if (phone) await finger('touchStart', [{ x, y }]);
      else { await page.mouse.move(x, y); await page.waitForTimeout(60); await page.mouse.down(); }
      await page.waitForTimeout(70);
      if (phone) await finger('touchEnd');
      else await page.mouse.up();
      await page.waitForTimeout(260);
    };
    await click((await where(page)).gun.pistol.mid);
    await until(page, () => window.where().hands[1].has === 'Gun');
    await page.waitForTimeout(500);
    assert.equal((await where(page)).sign, true);
    await click([-1.55, 1.86, -8]);
    await until(page, () => window.where().drill === 'Run');
    assert.equal((await where(page)).task, 'plates');
    assert.equal((await where(page)).streak, 0, 'the sign starts the clock without awarding a hit');
    const plate = (k) => click([-3.35 + k * 0.32, 1.075, -12]);
    for (let k = 0; k < 6; k++) await plate(k);
    await until(page, () => window.where().drill === 'Done');
    await shot(page, phone ? 'phone-plates' : 'page-plates');
    // It goes on by itself, as a course does.
    await until(page, () => window.where().task === 'reload');
    await until(page, () => window.where().drill === 'Run');
    await plate(0);
    await plate(1);
    await until(page, () => window.where().stage === 1);
    const shots = (await where(page)).gun.pistol.shots;
    if (phone) await plate(2);
    else await page.keyboard.press('r');
    await until(page, () => window.where().stage === 2 && window.where().gun.pistol.next === 'Ready');
    await page.waitForTimeout(wait(550));
    assert.equal((await where(page)).gun.pistol.shots, shots, 'reloading never spends a shot');
    await plate(2);
    await plate(3);
    await until(page, () => window.where().drill === 'Done');
    assert.equal((await where(page)).down, 4);
    assert.deepEqual(errors, []);
  });
}

test('a portrait tap starts Six plates, landscape finishes it and a clean visit remembers it', { timeout: wait(60_000) }, async (t) => {
  const { page, errors, close } = await play('dry-fire', { viewport: { width: 390, height: 844 } });
  t.after(close);
  await touchScreen(page);
  const reload = async () => {
    await page.reload();
    await until(page, () => window.app?.frames > 15 && JSON.parse(ask('where')).guns[0].here);
  };
  await reload();
  assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
  const read = () => page.evaluate(() => JSON.parse(ask('where')));
  const finger = await fingers(page);
  const tap = async (point) => {
    await finger('touchStart', [point]);
    await page.waitForTimeout(wait(60));
    await finger('touchEnd');
    await page.waitForTimeout(wait(300));
  };
  await tap(await onPage(page, (await read()).guns[0].mid));
  await tap(await onPage(page, [-0.62, 0.985, -1.02]));
  assert.equal((await read()).guns[0].shots, 0, 'the bell is clear of the menu');
  // The left button below Rush, beside the score on a 390 by 844 phone.
  await tap({ x: 53, y: 296 });
  assert.equal((await read()).task, 'plates');
  await page.setViewportSize({ width: 844, height: 390 });
  await until(page, () => JSON.parse(ask('where')).drill === 'Phase.Run');
  for (const k of [0, 5, 1, 4, 2, 3]) await tap(await onPage(page, [-3.35 + k * 0.32, 1.075, -12]));
  await until(page, () => JSON.parse(ask('where')).drill === 'Phase.Done');
  const game = await read();
  assert.equal(game.down, 6);
  assert.equal(game.longest, 6);
  assert.ok(game.platesBest > 0);
  assert.equal(Number(await saved(page, 'plates')), game.platesBest);
  await reload();
  const back = await read();
  assert.equal(back.task, 'free');
  assert.equal(back.streak, 0);
  assert.equal(back.longest, 6, 'the last hit was less than three seconds before leaving');
  assert.equal(back.platesBest, game.platesBest);
  assert.deepEqual(errors, []);
});

test('the bench works with touch, mouse and a headset on the same page', { timeout: wait(60_000) }, async (t) => {
  const { page, errors, close } = await play('dry-fire', { viewport: { width: 844, height: 390 }, headset: true });
  t.after(close);
  const read = () => page.evaluate(() => JSON.parse(ask('where')));
  await until(page, () => JSON.parse(ask('where')).guns[0].here);
  const home = (await read()).guns[0].mid;
  const touch = await fingers(page);
  await touch('touchStart', [await onPage(page, home)]);
  await page.waitForTimeout(wait(65));
  await touch('touchEnd');
  await until(page, () => JSON.parse(ask('where')).hands[1].gun === 'pistol');
  assert.equal(await page.evaluate(() => !!app.session), false, 'Enter VR must leave the pistol clear');
  await page.waitForTimeout(wait(250));
  await press(page, await onPage(page, [0, 1.42, -15]));
  await until(page, () => JSON.parse(ask('where')).holes === 1);
  assert.ok((await read()).score >= 9);
  await page.keyboard.down('e');
  await until(page, () => JSON.parse(ask('where')).hands[1].gun === '');
  await page.keyboard.up('e');
  await enter(page);
  await frames(page, 30);
  await page.evaluate(() => app.session.end());
  await until(page, () => !app.session);
  await frames(page, 24);
  const back = await read();
  assert.ok(back.hands.every((h) => !h.gun));
  assert.ok(back.guns[0].mid.every((v, i) => Math.abs(v - home[i]) < 0.02), 'a page toss stays on the bench');
  const z = await page.evaluate((i) => app.x.input[i], abi.IN_HEAD + 2);
  assert.ok(Math.abs(z - 0.85) < 0.01, 'back at the same distance from the bench');
  assert.equal(back.guns[0].shots, 1);
  assert.deepEqual(errors, []);
});

test('Rush keeps a grip through a short gap and pauses when both controllers vanish', { timeout: wait(60_000) }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  const { go, press, tap } = await controllers(page);
  await go('right', (await where(page)).gun.pistol.grip);
  await press('right', 'squeeze', 1);
  await go('right', [0.16, 1.35, -0.32]);
  await page.evaluate(() => window.ask('drill', { which: 'rush' }));
  await until(page, () => window.where().drill === 'Run' && window.where().plates.some((p) => p === 1));
  await page.evaluate(() => { window.headset.controllers.right.connected = false; });
  await frames(page, 2);
  assert.equal((await where(page)).hands[1].has, 'Gun');
  await page.evaluate(() => {
    const c = window.headset.controllers.right;
    c.connected = true;
    c.updateButtonValue('squeeze', 1);
    c.updateButtonValue('trigger', 1);
  });
  await frames(page, 8);
  const back = await where(page);
  assert.equal(back.hands[1].has, 'Gun');
  assert.equal(back.gun.pistol.shots, 0);
  await press('right', 'trigger', 0);
  await tap('right', 'trigger');
  assert.equal((await where(page)).gun.pistol.shots, 1);
  const connect = (value) => page.evaluate((connected) => {
    for (const side of ['left', 'right']) window.headset.controllers[side].connected = connected;
  }, value);
  await connect(false);
  await until(page, () => window.where().paused);
  const lost = await where(page);
  await until(page, () => window.where().hands[1].has === 'Nothing');
  const off = await where(page);
  assert.equal(off.elapsed, lost.elapsed);
  assert.equal(off.missed, lost.missed);
  await connect(true);
  await until(page, (when) => window.where().elapsed > when, lost.elapsed);
  assert.equal((await where(page)).paused, false);
  assert.deepEqual(errors, []);
});

test('somebody left-handed shoots, loads with the other hand and starts the course', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  const { place, at, go, press, tap } = await controllers(page);
  await place('right', at.right, FORWARD);
  await go('left', (await where(page)).gun.pistol.grip);
  await press('left', 'squeeze', 1);
  assert.equal((await where(page)).hands[0].has, 'Gun');
  const tilt = [0.12, -0.28, -0.18, 0.93];
  await go('left', [-0.1, 1.42, -0.25], tilt);
  const held = (await where(page)).gun.pistol.rounds;
  await tap('left', 'x-button');
  await page.waitForTimeout(500);
  assert.equal((await where(page)).gun.pistol.rounds, 1);
  const fresh = (await where(page)).magazines.find((m) => m.gun === 'pistol' && m.at[1] > 0.8);
  await go('right', fresh.at);
  await press('right', 'squeeze', 1);
  assert.equal((await where(page)).hands[1].has, 'Thing');
  await go('right', [-0.09, 1.28, -0.24], tilt);
  await go('right', [-0.1, 1.41, -0.25], tilt);
  await press('right', 'squeeze', 0);
  assert.ok((await where(page)).gun.pistol.rounds >= held - 1, 'it is loaded');
  await go('right', [0.25, 1.2, -0.1]);
  await startAtSign(page, 'left', go, tap);
  assert.deepEqual(errors, []);
});

test('a panel press stays on the panel and the right grip still works after trying the trigger', { timeout: wait(60_000) }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  const { go, place, press, tap } = await controllers(page);
  const { gun, magazines } = await where(page);
  await go('left', [-1, 1.32, -0.1]);
  await press('left', 'trigger', 1);
  await place('left', magazines.find((m) => m.gun === 'pistol').at, FORWARD);
  await frames(page, 10);
  assert.equal((await where(page)).hands[0].has, 'Nothing');
  await press('left', 'trigger', 0);
  await go('left', [-0.25, 1.2, -0.1]);
  await go('right', gun.pistol.grip);
  await press('right', 'trigger', 1);
  await page.waitForTimeout(wait(150));
  assert.equal((await where(page)).hands[1].has, 'Nothing');
  await press('right', 'squeeze', 1);
  await until(page, () => window.where().hands[1].has === 'Gun');
  await press('right', 'trigger', 0);
  assert.equal((await where(page)).gun.pistol.shots, 0);
  await startAtSign(page, 'right', go, tap);
  assert.deepEqual(errors, []);
});

// Turn from where the gun points now to the sign.
async function startAtSign(page, side, go, tap) {
  const at = [side === 'left' ? -0.08 : 0.08, 1.45, -0.38];
  await go(side, at);
  await page.waitForTimeout(wait(300));
  const turn = (await where(page)).gun.pistol;
  const to = [-1.55, 1.86, -8].map((v, i) => v - turn.mid[i] - (i === 1 ? 0.02 : 0));
  const mul = (p, q) => [p[3] * q[0] + p[0] * q[3] + p[1] * q[2] - p[2] * q[1], p[3] * q[1] - p[0] * q[2] + p[1] * q[3] + p[2] * q[0], p[3] * q[2] + p[0] * q[1] - p[1] * q[0] + p[2] * q[3], p[3] * q[3] - p[0] * q[0] - p[1] * q[1] - p[2] * q[2]];
  const up = Math.asin(to[1] / Math.hypot(...to)) / 2;
  const left = Math.atan2(-to[0], -to[2]) / 2;
  const aim = mul(mul([0, Math.sin(left), 0, Math.cos(left)], [Math.sin(up), 0, 0, Math.cos(up)]), [-turn.turn[0], -turn.turn[1], -turn.turn[2], turn.turn[3]]);
  await go(side, at, aim);
  await tap(side, 'trigger');
  await shot(page, side);
  await until(page, () => window.where().drill === 'Wait');
  assert.equal((await where(page)).task, 'plates');
}
