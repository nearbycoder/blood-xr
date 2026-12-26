// Plays demos/nine-pints the way a visitor would: with a swing of a controller, a pinch, a mouse, and on a table.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { ask, enter, fingers, frames, haste, visit as play } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

const WIDTH = 1280;
const HEIGHT = 720;
const shot = (page, name) => page.screenshot({ path: `dist/shots/nine-pints-${name}.png` });

async function visit(t, options = {}) {
  const { page, errors, close } = await play('nine-pints', options);
  t.after(close);
  await page.evaluate(() => {
    window.said = () => window.ask('round', { action: 'score' });
    window.saved = (key) => Object.entries({ ...localStorage }).find(([k]) => k.endsWith(`:${key}`))?.[1];
  });
  return { page, errors };
}

const said = (page) => page.evaluate(() => window.said());
const until = (page, words, timeout = 12_000) => page.waitForFunction((words) => window.said().includes(words), words, { timeout });

async function click(page, x, y) {
  await page.mouse.move(WIDTH * x, HEIGHT * y);
  await page.waitForTimeout(100);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
}

/** Gives the page a player whose right hand can hold a shaft anywhere. `kind` is `controllers` or `hands`. */
const equip = (page, kind) => page.evaluate(([abi, kind]) => {
  const { x } = window.app;
  const device = window.headset[kind].right;
  const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
  const dot = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => a.map((v) => v / Math.hypot(...a));
  const turn = ([qx, qy, qz, qw], v) => {
    const c = cross([qx, qy, qz], v);
    return add(add(v, c, 2 * qw), cross([qx, qy, qz], c), 2);
  };
  const back = ([a, b, c, d]) => [-a, -b, -c, d];
  const pose = (at) => ({ pos: [...x.input.subarray(at, at + 3)], rot: [...x.input.subarray(at + 3, at + 7)] });
  const right = abi.IN_HANDS + abi.HAND_STRIDE;
  // Where the hand holds a club, the way down its shaft, and the way it strikes, as club.blood has it.
  const hold = () => {
    if (kind === 'hands') {
      const joint = (j) => pose(right + abi.HAND_JOINTS + j * abi.JOINT_STRIDE);
      const [wrist, thumb, index, knuckle] = [0, 4, 9, 11].map(joint);
      return { top: add(thumb.pos.map((v) => v / 2), index.pos, 0.5), dir: unit(add(knuckle.pos, wrist.pos, -1)), face: turn(wrist.rot, [0, 1, 0]) };
    }
    const [grip, aim] = [pose(right + abi.HAND_GRIP), pose(right + abi.HAND_AIM)];
    const near = Math.sign(dot(grip.rot, aim.rot)) || 1;
    const rot = unit(add(grip.rot, aim.rot, near));
    return { top: grip.pos, dir: turn(rot, [0, 0, -1]), face: turn(grip.rot, [1, 0, 0]) };
  };
  const frame = (dir, face) => {
    const f = unit(add(face, dir, -dot(face, dir)));
    return [f, dir, cross(f, dir)];
  };
  const times = (columns, v) => [0, 1, 2].map((r) => columns.reduce((n, c, i) => n + c[r] * v[i], 0));
  const quat = (m) => {
    // From three columns.
    const [[a, d, g], [b, e, h], [c, f, i]] = m;
    const w = Math.sqrt(Math.max(0, 1 + a + e + i)) / 2;
    if (w > 0.05) return [(h - f) / (4 * w), (c - g) / (4 * w), (d - b) / (4 * w), w];
    const q = [Math.sqrt(Math.max(0, 1 + a - e - i)), Math.sqrt(Math.max(0, 1 - a + e - i)), Math.sqrt(Math.max(0, 1 - a - e + i))].map((v) => v / 2);
    const k = q.indexOf(Math.max(...q));
    if (k === 0) return [q[0], (b + d) / (4 * q[0]), (c + g) / (4 * q[0]), (h - f) / (4 * q[0])];
    if (k === 1) return [(b + d) / (4 * q[1]), q[1], (f + h) / (4 * q[1]), (c - g) / (4 * q[1])];
    return [(c + g) / (4 * q[2]), (f + h) / (4 * q[2]), q[2], (d - b) / (4 * q[2])];
  };
  const calm = () => { window.headset[kind].left.position.set(-0.3, 0.9, -0.1); device.position.set(0.25, 1.1, -0.35); device.quaternion.set(0, 0, 0, 1); };
  window.calm = calm;
  /** Learns how this hand sits in its device. Call it after `calm` has been seen. */
  window.learn = () => {
    const h = hold();
    const own = frame(h.dir, h.face);
    const off = add(h.top, [0.25, 1.1, -0.35], -1);
    window.grasp = (top, dir, face) => {
      // The turn that takes its own shaft and face to the ones that are wanted.
      const want = frame(dir, face);
      const m = [0, 1, 2].map((c) => [0, 1, 2].map((r) => own.reduce((n, o, k) => n + want[k][r] * o[c], 0)));
      device.quaternion.set(...quat(m));
      device.position.set(...add(top, times(m, off), -1));
    };
  };
  /** A place, and a direction, of the world as the room has it. The head of the last frame says where the room is. */
  window.room = (at, way) => {
    const head = pose(abi.IN_HEAD);
    const q = back(head.rot);
    return [add(turn(q, add(at, head.pos, -1)), [0, 1.6, 0]), turn(q, way)];
  };
  /** Draws back and swings through the ball at `at`, towards `way`. */
  window.swing = (at, way, far = 0.45) => new Promise((done) => {
    const [ball, to] = window.room(at, way);
    const hub = add(ball, [0, 1.25, 0]);
    const from = performance.now();
    const step = () => {
      const t = (performance.now() - from) / 1000 - 0.9;
      const smooth = (u) => u * u * (3 - 2 * u);
      const a = t < 0 ? -0.06 : t < 0.5 ? -0.06 - (far - 0.06) * smooth(t / 0.5) : -far * Math.cos(((t - 0.5) / 0.38) * (Math.PI / 2));
      const dir = add(to.map((v) => v * Math.sin(a)), [0, -Math.cos(a), 0]);
      window.grasp(add(hub, dir, 0.42), dir, add(to.map((v) => v * Math.cos(a)), [0, Math.sin(a), 0]));
      if (t < 1.1) requestAnimationFrame(step); else done();
    };
    step();
  });
}, [{ ...abi }, kind]);

const ready = async (page) => {
  await page.evaluate(() => window.calm());
  await page.waitForTimeout(250);
  await page.evaluate(() => window.learn());
};

// Where the first ball of the practice green lies, and that of a hole: see `home` in park.blood.
const GREEN = [[0, 0.1, 1.5], [0, 0, -1]];
const tee = (n) => {
  const a = 0.6616 + 0.62 * (n - 1);
  const way = [Math.sin(a), 0, -Math.cos(a)];
  return [[way[0] * 6.35, n === 1 ? 1.02 : 0.02, way[2] * 6.35], way];
};
const swing = (page, [at, way], far) => page.evaluate(([at, way, far]) => window.swing(at, way, far), [at, way, far]);

const button = async (page, id) => {
  for (const v of [1, 0]) {
    await page.evaluate(([id, v]) => window.headset.controllers.right.updateButtonValue(id, v), [id, v]);
    await page.waitForTimeout(150);
  }
};

test('in a headset a swing putts, a hole in one is written down, and A goes on', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await equip(page, 'controllers');
  await enter(page, 'vr');
  await ready(page);
  await shot(page, 'xr-start');
  await swing(page, GREEN);
  assert.match(await said(page), /practice green/);
  await page.waitForTimeout(300);
  await shot(page, 'xr-putt');

  // B opens the menu and closes it.
  await button(page, 'b-button');
  await page.waitForTimeout(500);
  await shot(page, 'xr-pause');
  await button(page, 'b-button');
  // The ball is at the player's side again, and one swing is one stroke.
  await ask(page, 'hole', { number: 1 });
  await until(page, 'On hole 1');
  await page.waitForTimeout(1200);
  await swing(page, tee(1), 0.5);
  await until(page, 'after 1 strokes');

  await ask(page, 'round', { action: 'restart hole' });
  await until(page, 'after 0 strokes');
  await page.waitForTimeout(900);
  await ask(page, 'putt', { speed: 3.28, left: 0.5 });
  await until(page, '1 of 9 holes in 1 strokes', 30_000);
  await page.waitForTimeout(900);
  await shot(page, 'xr-ace');
  assert.equal(await page.evaluate(() => window.saved('holes in one')), '1');
  await page.waitForTimeout(5200);
  await shot(page, 'xr-done');
  await button(page, 'a-button');
  await until(page, 'On hole 2');
  assert.deepEqual(errors, []);
});

const eye = (page) => page.evaluate((i) => Array.from(window.app.x.input.subarray(i, i + 3)), abi.IN_HEAD);

test('a seated trigger return stays up on the deck beside a short putt', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await page.evaluate(() => window.headset.position.set(0, 1.04, 0));
  await enter(page, 'vr');
  await ask(page, 'hole', { number: 1 });
  await until(page, 'On hole 1');
  await frames(page, 45);
  const [x, y, z] = await eye(page);
  assert.ok(Math.abs(y - 2.01) < 0.02);
  await haste(page, 4);
  await ask(page, 'putt', { speed: 1.42 });
  await frames(page, 96);
  await button(page, 'trigger');
  await frames(page, 24);
  const [afterX, afterY, afterZ] = await eye(page);
  assert.ok(Math.abs(afterY - y) < 0.02);
  assert.ok(Math.abs(Math.hypot(x - afterX, z - afterZ) - 1.704) < 0.04);
  assert.match(await said(page), /after 1 strokes/);
  assert.deepEqual(errors, []);
});

test('a bare hand holds the club in a pinch', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await page.evaluate(() => { window.headset.primaryInputMode = 'hand'; });
  await equip(page, 'hands');
  await enter(page, 'vr');
  await ask(page, 'hole', { number: 6 });
  await until(page, 'On hole 6');
  await page.waitForTimeout(1000);
  await page.evaluate(() => { window.calm(); window.headset.hands.right.updatePinchValue(1); });
  await page.waitForTimeout(400);
  await page.evaluate(() => window.learn());
  await shot(page, 'hands');
  await swing(page, tee(6), 0.4);
  await until(page, 'after 1 strokes');
  assert.deepEqual(errors, []);
});

test('on a page the mouse pulls back and lets go', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t);
  await page.waitForTimeout(700);
  await shot(page, 'menu');
  // Play is the red button, beside the giant.
  // The row under it is the round after midnight, which is shut until somebody has played one by day.
  await click(page, 0.27, 0.48);
  await page.waitForTimeout(400);
  assert.match(await said(page), /practice green/);
  await click(page, 0.27, 0.4125);
  await until(page, 'On hole 1');
  assert.doesNotMatch(await said(page), /midnight/);
  await page.waitForTimeout(900);
  const pull = async (dx, dy) => {
    await page.mouse.move(WIDTH * 0.55, HEIGHT * 0.6);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) { await page.mouse.move(WIDTH * 0.55 + (dx * i) / 8, HEIGHT * 0.6 + (dy * i) / 8); await page.waitForTimeout(20); }
    await page.waitForTimeout(150);
  };
  // Taken up and put down where it was, it means nothing.
  await pull(0, 0);
  await page.mouse.up();
  await pull(4, 150);
  await shot(page, 'pull');
  assert.match(await said(page), /after 0 strokes/);
  await page.mouse.up();
  await until(page, 'after 1 strokes');
  await page.waitForTimeout(1300);
  await shot(page, 'rolling');

  // The menu stops it, and Escape lets it go on.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await shot(page, 'pause');
  await page.keyboard.press('Escape');
  await ask(page, 'hole', { number: 1 });
  await page.waitForTimeout(700);
  await ask(page, 'putt', { speed: 3.28, left: 0.5 });
  await until(page, '1 of 9 holes in 1 strokes', 30_000);
  await page.waitForTimeout(600);
  await shot(page, 'ace');
  await page.waitForTimeout(5400);
  await shot(page, 'done');
  await page.keyboard.press('Enter');
  await until(page, 'On hole 2');
  assert.equal(await page.evaluate(() => window.saved('card')), '1 0 0 0 0 0 0 0 0');
  assert.deepEqual(errors, []);
});

test('a phone tap leaves the ball alone and a short finger pull strikes once', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { viewport: { width: 390, height: 844 }, frames: 40 });
  const touch = await fingers(page);
  const hold = async (y) => {
    await touch('touchStart', [{ x: 195, y }]);
    await frames(page, 10);
  };
  await hold(375);
  await touch('touchEnd');
  await until(page, 'On hole 1');
  await frames(page, 20);
  await hold(490);
  await touch('touchEnd');
  await frames(page, 6);
  assert.match(await said(page), /after 0 strokes/);
  await hold(490);
  await touch('touchMove', [{ x: 195, y: 600 }]);
  await frames(page, 6);
  await touch('touchCancel');
  await frames(page, 6);
  assert.match(await said(page), /after 0 strokes/);
  await hold(490);
  await touch('touchMove', [{ x: 195, y: 506 }]);
  await frames(page, 6);
  await shot(page, 'phone-aim');
  assert.match(await said(page), /after 0 strokes/);
  await touch('touchEnd');
  await until(page, 'after 1 strokes');
  await frames(page, 65);
  assert.match(await said(page), /after 1 strokes/);
  // Restart on the portrait card without also starting a pull.
  await touch('touchStart', [{ x: 56, y: 113 }]);
  await frames(page, 6);
  await touch('touchEnd');
  await until(page, 'after 0 strokes');
  await frames(page, 8);
  assert.match(await ask(page, 'round', { action: 'replay' }), /no putt/);
  assert.deepEqual(errors, []);
});

test('abandoned pulls and a change of players never charge the next ball', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { saves: { card: '2 3 0 0 0 0 0 0 0' } });
  await page.keyboard.press('Enter');
  await until(page, 'On hole 3');
  await page.keyboard.down('Space');
  await frames(page, 15);
  await page.keyboard.press('r');
  await frames(page, 30);
  await page.keyboard.up('Space');
  await frames(page, 6);
  assert.match(await said(page), /after 0 strokes/);
  await page.mouse.move(690, 375);
  await page.mouse.down();
  await frames(page, 5);
  await page.mouse.move(710, 525, { steps: 6 });
  await frames(page, 5);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await frames(page, 5);
  await page.mouse.up();
  assert.match(await said(page), /after 0 strokes/);
  await page.keyboard.down('Space');
  await frames(page, 30);
  await page.keyboard.up('Space');
  await until(page, 'after 1 strokes');
  await ask(page, 'players', { number: 4 });
  await frames(page, 4);
  assert.match(await said(page), /after 0 strokes. Player 1 of 4 plays/);
  assert.match(await ask(page, 'round', { action: 'replay' }), /no putt/);
  await ask(page, 'players', { number: 1 });
  assert.match(await said(page), /after 0 strokes.*2 of 9 holes in 5 strokes/);
  assert.deepEqual(errors, []);
});

test('the final replay follows the ball, restores the result and leaves the records alone', { timeout: 60_000 }, async (t) => {
  const saves = { card: '0 3 2 3 3 3 2 3 3', 'best round': '26', 'holes in one': '7', 'best midnight round': '25' };
  const { page, errors } = await visit(t, { frames: 40, saves });
  await haste(page, 8);
  await page.keyboard.press('Enter');
  await until(page, 'On hole 1');
  await frames(page, 8);
  await ask(page, 'putt', { speed: 3.28, left: 0.5 });
  await until(page, '9 of 9 holes in 23 strokes', 25_000);
  await frames(page, 64);
  await page.keyboard.press('Enter');
  await frames(page, 90);
  const before = await eye(page);
  const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  assert.ok(distance(before, tee(1)[0]) > 5);
  // The result must return after both ways of skipping, and at the end of the replay.
  for (const stop of ['button', 'Enter', 'finish']) {
    await click(page, 0.27, 0.62);
    await frames(page, 5);
    assert.ok(distance(await eye(page), tee(1)[0]) < 3);
    if (stop === 'button') await click(page, 0.16, 0.88);
    if (stop === 'Enter') await page.keyboard.press('Enter');
    await frames(page, stop === 'finish' ? 158 : 8);
    assert.ok(distance(await eye(page), before) < 0.05);
    assert.match(await said(page), /Best round 23\. Holes in one, ever: 8/);
  }
  await page.keyboard.press('Enter');
  await until(page, 'After midnight');
  assert.match(await said(page), /Best round 25\. Holes in one, ever: 8/);
  assert.equal(await page.evaluate(() => window.saved('best round')), '23');
  assert.equal(await page.evaluate(() => window.saved('holes in one')), '8');
  assert.deepEqual(errors, []);
});

test('after a full round there is one after midnight, with a card of its own', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { frames: 40, saves: { card: '2 2 2 0 0 0 0 0 0', 'best round': '21', buttons: '5' } });
  assert.match(await said(page), /3 of 9 holes in 6 strokes.*Best round 21.*Buttons found: 2 of 9/);
  await page.waitForTimeout(500);
  await click(page, 0.27, 0.48);
  await until(page, 'After midnight');
  await until(page, 'On hole 1');
  assert.match(await said(page), /0 of 9 holes/);
  await page.waitForTimeout(1500);
  await shot(page, 'midnight');
  // The round by day waits where it was left.
  assert.equal(await page.evaluate(() => window.saved('card')), '2 2 2 0 0 0 0 0 0');
  assert.deepEqual(errors, []);
});

test('two take turns at a hole, and the round of whoever plays alone is left as it was', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { frames: 40, saves: { card: '2 2 2 0 0 0 0 0 0', 'best round': '21' } });
  await page.waitForTimeout(500);
  // The third row is how many play.
  await click(page, 0.27, 0.548);
  await until(page, 'Player 1 of 2 plays');
  await page.waitForTimeout(400);
  await click(page, 0.27, 0.4125);
  await until(page, 'On hole 1');
  await page.waitForTimeout(900);
  await shot(page, 'player-1');
  await ask(page, 'putt', { speed: 3.28, left: 0.5 });
  await until(page, 'Strokes   1: 1   2: 0', 30_000);
  await page.waitForTimeout(6200);
  await shot(page, 'pass');
  await page.keyboard.press('Enter');
  await until(page, 'On hole 1, The Long Gut, par 2, after 0 strokes. Player 2 of 2 plays');
  await page.waitForTimeout(900);
  await shot(page, 'player-2');
  assert.equal(await page.evaluate(() => window.saved('card')), '2 2 2 0 0 0 0 0 0');
  await ask(page, 'players', { number: 1 });
  assert.match(await said(page), /3 of 9 holes in 6 strokes.*Best round 21/);
  assert.deepEqual(errors, []);
});

test('in the player’s own room a hole stands on the table', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await enter(page, 'ar');
  await ask(page, 'hole', { number: 8 });
  await until(page, 'On hole 8');
  await page.evaluate(() => {
    const { right, left } = window.headset.controllers;
    left.position.set(-0.4, 0.9, -0.1);
    right.position.set(0.3, 1.15, -0.4);
    window.headset.quaternion.set(Math.sin(-0.3), 0, 0, Math.cos(-0.3));
  });
  await page.waitForTimeout(700);
  await shot(page, 'ar');
  // Pull back 9 cm and let go.
  const set = (v) => page.evaluate((v) => window.headset.controllers.right.updateButtonValue('trigger', v), v);
  await set(1);
  for (let i = 1; i <= 9; i++) { await page.evaluate((z) => window.headset.controllers.right.position.set(0.3, 1.15, z), -0.4 + i * 0.01); await page.waitForTimeout(30); }
  await page.waitForTimeout(150);
  await shot(page, 'ar-pull');
  await set(0);
  await until(page, 'after 1 strokes');
  assert.deepEqual(errors, []);
});
