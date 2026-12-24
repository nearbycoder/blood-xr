// Breaker 09 played as people play it: with a mouse, a finger, controllers and bare hands, and to the end of a shift.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

async function visit(options) {
  const game = await open('/demos/crusher/', options);
  const { page } = game;
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 15 && !app.renderer.stats.compiling);
  if (options?.headset) {
    if (options.hands) await page.evaluate(() => { headset.primaryInputMode = 'hand'; });
    await page.evaluate(() => app.enter('immersive-vr'));
    const start = await page.evaluate(() => app.frames);
    await page.waitForFunction((n) => app.frames > n + 12, start);
  }
  await page.evaluate((abi) => {
    const { x } = app;
    window.haste = 1;
    const frame = x.frame.bind(x);
    x.frame = (...a) => { x.input[abi.IN_DT] *= window.haste; return frame(...a); };
    window.ask = (name, args = {}) => JSON.parse(x.command(JSON.stringify({ op: 'tool', name, args }))).result;
    window.now = () => JSON.parse(window.ask('shift'));
    // Where a place in the bay is on the page.
    window.at = (p) => {
      const view = x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 16);
      const proj = x.input.subarray(abi.IN_VIEWS + 16, abi.IN_VIEWS + 32);
      const times = (m, q) => [0, 1, 2, 3].map((r) => m[r] * q[0] + m[4 + r] * q[1] + m[8 + r] * q[2] + m[12 + r] * q[3]);
      const c = times(proj, times(view, [...p, 1]));
      return { x: (c[0] / c[3] * 0.5 + 0.5) * innerWidth, y: (0.5 - c[1] / c[3] * 0.5) * innerHeight };
    };
  }, { ...abi });
  game.now = () => page.evaluate(() => window.now());
  game.at = (p) => page.evaluate((p) => window.at(p), p);
  game.frames = (n) => page.evaluate((n) => new Promise((done) => { const end = app.frames + n; const look = () => (app.frames >= end ? done() : requestAnimationFrame(look)); look(); }), n);
  game.until = (what, timeout = 15000) => page.waitForFunction((what) => new Function('s', `return ${what}`)(window.now()), what, { timeout });
  return game;
}

/** The same shift with whatever presses: a click, a door pulled off, and the car dragged into the rollers. */
async function playPage(game, press, move, release) {
  let s = await game.now();
  const roof = await game.at([s.car[0], s.car[1] + 0.5, s.car[2]]);
  await press(roof);
  await game.frames(5);
  await release();
  await game.until('s.blows === 1 && s.stage === "on"');
  assert.equal((await game.now()).torn, 0, 'a short press only hits');
  // The nearer door is the one that can be seen from here.
  const door = await game.at([0.22, -0.05, -3.85]);
  await press(door);
  await game.frames(24);
  for (let i = 1; i <= 10; i++) { await move({ x: door.x + i * 14, y: door.y + i * 9 }); await game.frames(2); }
  await game.until('s.torn >= 1 && s.carries');
  await release();
  await game.until('!s.carries');
  s = await game.now();
  assert.equal(s.orders, 1, 'the first order is a door');
  // The door may still be on its way down.
  await game.frames(40);
  const from = await game.at([s.car[0], s.car[1] + 0.5, s.car[2]]);
  const mouth = await game.at([0, 1.2, -7.4]);
  await press(from);
  await game.frames(24);
  for (let i = 1; i <= 12; i++) { await move({ x: from.x + (mouth.x - from.x) * i / 12, y: from.y + (mouth.y - from.y) * i / 12 }); await game.frames(2); }
  await game.until('s.milling');
  await release();
  await game.until('s.cars === 1');
  await game.until('s.standing');
  assert.deepEqual(game.errors, []);
}

test('Breaker 09 is played with a mouse alone', async (t) => {
  const game = await visit();
  t.after(game.close);
  const { mouse } = game.page;
  await playPage(game, async (p) => { await mouse.move(p.x, p.y); await game.frames(3); await mouse.down(); }, (p) => mouse.move(p.x, p.y), () => mouse.up());
});

test('Breaker 09 is played with one finger, on a phone held upright', async (t) => {
  const game = await visit({ viewport: { width: 430, height: 860 } });
  t.after(game.close);
  const cdp = await game.page.context().newCDPSession(game.page);
  const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await playPage(game, (p) => touch('touchStart', p), (p) => touch('touchMove', p), () => touch('touchEnd'));
});

/** Hands that watch the claws and go on until those are where they should be, as people do. */
const steer = (page) => page.evaluate(() => {
  window.aims = { left: { to: null, on: 0, p: [-0.25, 1.35, -0.2] }, right: { to: null, on: 0, p: [0.25, 1.35, -0.2] } };
  const step = () => {
    const s = window.now();
    ['left', 'right'].forEach((side, i) => {
      const a = window.aims[side];
      if (a.to) [6.7, 4.6, 14].forEach((far, k) => {
        const e = (a.to[k] - s.claws[i][k]) / far;
        a.p[k] += Math.sign(e) * Math.min(Math.abs(e) * 0.07, 0.012);
      });
      if (headset.primaryInputMode === 'hand') { headset.hands[side].position.set(...a.p); headset.hands[side].updatePinchValue(a.on); }
      else { headset.controllers[side].position.set(...a.p); headset.controllers[side].updateButtonValue('trigger', a.on); }
    });
    setTimeout(step, 12);
  };
  step();
});

for (const hands of [false, true]) {
  const how = hands ? 'bare hands' : 'controllers';
  test(`Breaker 09 is played with ${how}: either one rips, both feed the mill`, async (t) => {
    const game = await visit({ headset: true, hands });
    t.after(game.close);
    const { page } = game;
    await steer(page);
    const go = (side, to, on) => page.evaluate(([side, to, on]) => Object.assign(window.aims[side], { to, on }), [side, to, on]);
    const near = (side, to) => page.waitForFunction(([i, to]) => Math.hypot(...window.now().claws[i].map((v, k) => v - to[k])) < 0.12, [side === 'left' ? 0 : 1, to], { timeout: 10000 });
    const plus = (a, b) => a.map((v, i) => v + b[i]);
    const rest = { left: [-2.1, 1.5, -3.8], right: [2.1, 1.5, -3.8] };
    for (const [i, side] of ['left', 'right'].entries()) {
      // A wheel for one hand and the near door for the other, whole car each time.
      await page.evaluate(() => window.ask('wreck', { number: 1 }));
      await go('left', rest.left, 0);
      await go('right', rest.right, 0);
      await game.frames(40);
      const s = await game.now();
      const part = side === 'left' ? s.bonnet : [0.22, -0.05, -3.9];
      const out = side === 'left' ? [-0.1, 1, 0.1] : [0.45, 0.1, 0.7];
      const off = (k) => plus(part, out.map((v) => v * k));
      await go(side, off(0.9), 0);
      await near(side, off(0.9));
      await go(side, off(0.1), 0);
      await game.frames(45);
      await go(side, off(0.1), 1);
      await game.frames(25);
      assert.equal((await game.now()).torn, i, 'holding on is not enough');
      await go(side, off(1.3), 1);
      await game.until(`s.torn === ${i + 1} && s.carries`);
      await go(side, rest[side], 1);
      await near(side, rest[side]);
      await go(side, rest[side], 0);
      await game.until('!s.carries');
    }
    const { car, stage } = await game.now();
    assert.equal(stage, 'on');
    const holds = { left: plus(car, [-0.5, 0.6, 0.3]), right: plus(car, [0.5, 0.6, -0.3]) };
    const both = async (by, on) => { for (const side of ['left', 'right']) await go(side, plus(holds[side], by), on); };
    await both([0, 0.9, 0], 0);
    await near('left', plus(holds.left, [0, 0.9, 0]));
    await near('right', plus(holds.right, [0, 0.9, 0]));
    await both([0, 0, 0], 0);
    await game.frames(50);
    await both([0, 0, 0], 1);
    await game.frames(25);
    await both([0, 0.9, -1], 1);
    await game.frames(30);
    await both([0, 1, -3.4], 1);
    await game.until('s.milling');
    await go('left', rest.left, 0);
    await go('right', rest.right, 0);
    await game.until('s.cars === 1');
    assert.deepEqual(game.errors, []);
  });
}

test('A shift of Breaker 09 runs out, keeps the best, and the next blow starts another', async (t) => {
  const game = await visit();
  t.after(game.close);
  const { page } = game;
  const hit = async () => {
    const { car } = await game.now();
    const p = await game.at([car[0], car[1] + 0.5, car[2]]);
    await page.mouse.move(p.x, p.y);
    await game.frames(3);
    await page.mouse.down();
    await game.frames(4);
    await page.mouse.up();
  };
  await hit();
  await game.until('s.stage === "on"');
  await page.evaluate(() => { window.haste = 5; });
  await game.until('s.stage === "over"', 40000);
  await page.evaluate(() => { window.haste = 1; });
  const end = await game.now();
  assert.ok(end.points > 0 && end.best === end.points, `${end.points} points, best ${end.best}`);
  // The next shift's first car comes down by itself.
  await game.until('s.standing');
  await page.waitForTimeout(3200);
  await hit();
  await game.until('s.stage === "on" && s.clock > 50');
  assert.equal((await game.now()).best, end.best);
  await page.reload();
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 15);
  const best = await page.evaluate(() => JSON.parse(JSON.parse(app.x.command(JSON.stringify({ op: 'tool', name: 'shift', args: {} }))).result).best);
  assert.equal(best, end.best);
  assert.deepEqual(game.errors, []);
});
