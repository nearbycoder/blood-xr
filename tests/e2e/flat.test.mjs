// The flat controls, driven by real browser input. Everything is asserted on the input buffer an
// experience would read.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { drawn, open } from './browser.mjs';

const RIGHT = abi.IN_HANDS + abi.HAND_STRIDE;
const LEFT = abi.IN_HANDS;

const FULL = '<canvas style="position:fixed;inset:0;width:100%;height:100%"></canvas>';
const EMBEDDED = `<div style="height:300px"></div>
  <canvas style="display:block;width:100%;height:400px;background:#345"></canvas>
  <input id="field" style="margin-top:20px"><div style="height:3000px"></div>`;

async function stage(t, body, { options = {}, viewport, touch = false, ...how } = {}) {
  const s = await open('/assets/icon.svg', { viewport, ...how });
  t.after(s.close);
  const { page } = s;
  const url = new URL('/flat-stage.html', page.url()).href;
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><style>body{margin:0}</style>${body}`,
  }));
  s.cdp = await page.context().newCDPSession(page);
  if (touch) await s.cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.goto(url);
  // The first page asks for a favicon that isn't there.
  s.problems = () => s.errors.filter((e) => !e.includes('404'));
  await page.evaluate(async (opts) => {
    const { createFlatControls } = await import('/host/flat/controls.js');
    const canvas = document.querySelector('canvas');
    const controls = createFlatControls(canvas, opts);
    const input = new Float32Array(1024);
    const s = (window.stage = { canvas, controls, input, log: [], frames: 0 });
    let last = 0;
    const write = (dt) => {
      controls.write(input, canvas.clientWidth, canvas.clientHeight, dt);
      s.frames++;
      s.log.push(Array.from(input));
    };
    const tick = (now) => {
      requestAnimationFrame(tick);
      if (!s.held) write(last ? (now - last) / 1000 : 0);
      last = now;
    };
    // Once held, frames come only when asked for, and take as long as they are told.
    s.step = (dt, n = 1) => { s.held = true; for (let i = 0; i < n; i++) write(dt); };
    requestAnimationFrame(tick);
  }, options);
  // `n` whole frames, after which every event sent so far has been seen.
  s.frames = (n = 3) => page.evaluate((n) => new Promise((done) => {
    const until = window.stage.frames + n;
    const poll = () => (window.stage.frames >= until ? done() : requestAnimationFrame(poll));
    poll();
  }), n);
  s.input = async (n) => { await s.frames(n); return page.evaluate(() => Array.from(window.stage.input)); };
  // The pointer's last event has arrived by the second of these animation frames.
  s.step = async (dt, n) => { await drawn(page); await page.evaluate(([dt, n]) => window.stage.step(dt, n), [dt, n]); };
  s.clear = () => page.evaluate(() => { window.stage.log.length = 0; });
  s.log = async () => { await s.frames(); return page.evaluate(() => window.stage.log); };
  s.touch = (type, ...points) => s.cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
  return s;
}

const turn = ([x, y, z, w], v) => {
  const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [
    v[0] + w * t[0] + y * t[2] - z * t[1],
    v[1] + w * t[1] + z * t[0] - x * t[2],
    v[2] + w * t[2] + x * t[1] - y * t[0],
  ];
};
const len = (v) => Math.hypot(...v);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const pos = (input, at) => input.slice(at, at + 3);
const forward = (input, at) => turn(input.slice(at + 3, at + 7), [0, 0, -1]);

/** The world point under NDC (x, y), `distance` from the eye, by the buffer's own matrices. */
function under(input, x, y, distance) {
  const v = input.slice(abi.IN_VIEWS, abi.IN_VIEWS + 16);
  const p = input.slice(abi.IN_VIEWS + 16, abi.IN_VIEWS + 32);
  const d = [x / p[0], y / p[5], -1];
  const n = distance / len(d);
  const eye = [0, 1, 2].map((r) => -(v[r * 4] * v[12] + v[r * 4 + 1] * v[13] + v[r * 4 + 2] * v[14]));
  return [0, 1, 2].map((r) => eye[r] + n * (v[r * 4] * d[0] + v[r * 4 + 1] * d[1] + v[r * 4 + 2] * d[2]));
}

/** How far the aim ray passes from a point. */
function miss(input, hand, point) {
  const o = pos(input, hand + abi.HAND_AIM);
  const f = forward(input, hand + abi.HAND_AIM);
  const to = sub(point, o);
  const along = to[0] * f[0] + to[1] * f[1] + to[2] * f[2];
  assert.ok(along > 0, 'the point is in front of the hand');
  return len(sub(to, f.map((v) => v * along)));
}

test('flat: the aim ray passes through what is under the cursor', async (t) => {
  const { page, input, problems } = await stage(t, FULL, { options: { lookAt: [1, 0.9, -2] } });
  let worst = 0;
  for (const distance of [3, 0.9, 12]) {
    await page.evaluate((d) => { window.stage.controls.distance = d; }, distance);
    await input(60);
    for (const [x, y] of [[640, 360], [0, 0], [1279, 719], [200, 600], [1100, 90]]) {
      await page.mouse.move(x, y);
      const now = await input();
      const nx = (x / 1280) * 2 - 1;
      const ny = 1 - (y / 720) * 2;
      assert.ok(Math.abs(now[abi.IN_DESKTOP] - nx) < 1e-6 && Math.abs(now[abi.IN_DESKTOP + 1] - ny) < 1e-6);
      worst = Math.max(worst, miss(now, RIGHT, under(now, nx, ny, distance)));
    }
  }
  console.log(`  worst miss ${(worst * 1000).toFixed(4)} mm`);
  assert.ok(worst < 0.001, `missed by ${worst * 1000} mm`);
  assert.deepEqual(problems(), []);
});

test('flat: told how far along its ray the hand found something, the ray settles there', async (t) => {
  const { page, input } = await stage(t, FULL);
  for (const [x, y] of [[640, 360], [300, 640]]) {
    await page.mouse.move(x, y);
    const before = await input(60);
    const target = under(before, (x / 1280) * 2 - 1, 1 - (y / 720) * 2, 0.95);
    const metres = len(sub(target, pos(before, RIGHT + abi.HAND_AIM)));
    await page.evaluate((m) => window.stage.controls.pointed(m), metres);
    assert.ok(miss(await input(60), RIGHT, target) < 0.001);
  }
});

test('flat: head, projection and resting hands are well formed', async (t) => {
  const { page, input } = await stage(t, FULL);
  await page.mouse.move(640, 360);
  // As an AR session would leave it.
  await page.evaluate((at) => { window.stage.input[at] = 1; }, abi.IN_BLEND);
  const now = await input();
  assert.equal(now[abi.IN_BLEND], abi.BLEND_OPAQUE);
  assert.deepEqual(pos(now, abi.IN_HEAD).map((v) => +v.toFixed(5)), [0, 1.6, 0]);
  assert.equal(now[abi.IN_MODE], abi.MODE_FLAT);
  assert.equal(now[abi.IN_DEVICE], abi.DEVICE_DESKTOP);
  for (const hand of [LEFT, RIGHT]) {
    assert.equal(now[hand + abi.HAND_KIND], abi.HAND_CONTROLLER);
    assert.equal(now[hand + abi.HAND_TRACKED], abi.TRACKED_GRIP | abi.TRACKED_AIM);
    assert.equal(now[hand + abi.HAND_BUTTONS], 0);
    for (const pose of [abi.HAND_GRIP, abi.HAND_AIM]) {
      assert.ok(Math.abs(len(now.slice(hand + pose + 3, hand + pose + 7)) - 1) < 1e-6);
    }
  }
  const aim = pos(now, RIGHT + abi.HAND_AIM);
  assert.ok(aim[0] > 0.05 && aim[1] < 1.5 && aim[2] < -0.3, `low, right and in front: ${aim}`);
  assert.ok(forward(now, LEFT + abi.HAND_AIM)[1] < -0.8, 'the idle hand points at the floor');
  // Wherever the cursor goes, the hand stays in the picture.
  for (const [width, height] of [[1280, 720], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const [x, y] of [[0.02, 0.5], [0.98, 0.5], [0.5, 0.9], [0.9, 0.2]]) {
      await page.mouse.move(x * width, y * height);
      const f = await input(4);
      const p = pos(f, RIGHT + abi.HAND_AIM);
      const depth = -p[2];
      const sx = (p[0] * f[abi.IN_VIEWS + 16]) / depth;
      const sy = ((p[1] - 1.6) * f[abi.IN_VIEWS + 21]) / depth;
      assert.ok(Math.abs(sx) < 1.1 && Math.abs(sy) < 1.1, `hand at ${sx.toFixed(2)}, ${sy.toFixed(2)} for ${x}, ${y}`);
    }
  }
  // The grip sits behind the nose of the controller, as on a real one.
  const back = len(sub(pos(now, RIGHT + abi.HAND_GRIP), aim));
  assert.ok(Math.abs(back - Math.hypot(0.05, 0.016)) < 1e-5);
  assert.ok(forward(now, RIGHT + abi.HAND_GRIP)[1] > 0.5, 'the grip leans up from the aim');

  const fovs = [];
  for (const [width, height] of [[1280, 720], [390, 844], [1600, 400]]) {
    await page.setViewportSize({ width, height });
    const p = await input(5);
    const at = abi.IN_VIEWS + 16;
    assert.ok(Math.abs(p[at + 5] / p[at] - width / height) < 1e-3, 'square pixels');
    fovs.push([2 * Math.atan(1 / p[at]), 2 * Math.atan(1 / p[at + 5])]);
  }
  const [wide, tall, banner] = fovs;
  assert.ok(Math.abs(wide[1] - 1.1) < 1e-3);
  assert.ok(tall[1] > wide[1] && tall[0] > 0.8, `portrait ${tall}`);
  assert.ok(banner[0] < 1.8, `banner ${banner}`);
});

test('flat: mouse buttons, and clicks shorter than a frame', async (t) => {
  const { page, input, clear, log } = await stage(t, FULL);
  await page.mouse.move(500, 300);
  await page.mouse.down();
  let now = await input();
  assert.equal(now[RIGHT + abi.HAND_BUTTONS], abi.BTN_TRIGGER);
  assert.equal(now[RIGHT + abi.HAND_TRIGGER], 1);
  assert.equal(now[abi.IN_DESKTOP + abi.DESK_BUTTONS], 1);
  await page.mouse.up();
  now = await input();
  assert.equal(now[RIGHT + abi.HAND_BUTTONS], 0);

  await clear();
  await page.evaluate(() => {
    const at = { clientX: 300, clientY: 300, bubbles: true, pointerId: 1, pointerType: 'mouse' };
    window.stage.canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1 }));
    window.stage.canvas.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 }));
  });
  let seen = (await log()).filter((f) => f[RIGHT + abi.HAND_BUTTONS] === abi.BTN_TRIGGER);
  assert.equal(seen.length, 1, 'an instant click lasts exactly one frame');

  // A right-click squeezes; a right drag looks, and does not.
  await clear();
  await page.mouse.click(640, 360, { button: 'right' });
  await input(15);
  seen = await log();
  assert.ok(seen.some((f) => f[RIGHT + abi.HAND_BUTTONS] === abi.BTN_SQUEEZE));
  assert.equal(seen.at(-1)[RIGHT + abi.HAND_BUTTONS], 0);

  await clear();
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(800, 300, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  seen = await log();
  assert.ok(seen.every((f) => f[RIGHT + abi.HAND_BUTTONS] === 0));
  const ahead = forward(seen.at(-1), abi.IN_HEAD);
  assert.ok(ahead[0] > 0.15 && ahead[1] > 0.05, `looked right and up: ${ahead}`);
  const look = seen.reduce((sum, f) => sum + f[abi.IN_DESKTOP + abi.DESK_LOOK_X], 0);
  assert.ok(Math.abs(Math.atan2(ahead[0], -ahead[2]) - look) < 1e-4, 'look deltas add up to the turn');
  // Turned away, the ray is still exact.
  const at = [(800 / 1280) * 2 - 1, 1 - (300 / 720) * 2];
  assert.ok(miss(seen.at(-1), RIGHT, under(seen.at(-1), ...at, 3)) < 0.001);

  // Right pressed while left is held arrives as a pointermove, not a pointerdown.
  await page.mouse.down();
  await page.mouse.down({ button: 'right' });
  now = await input();
  assert.equal(now[abi.IN_DESKTOP + abi.DESK_BUTTONS], 3);
  assert.equal(now[RIGHT + abi.HAND_BUTTONS] & abi.BTN_TRIGGER, abi.BTN_TRIGGER);
  await page.mouse.up({ button: 'right' });
  await page.mouse.up();
});

for (const pointerType of ['mouse', 'touch']) {
  test(`flat: a fast ${pointerType} drag picks up what was under the press`, async (t) => {
    const { page, clear, log, frames: warmup } = await stage(t, FULL, { viewport: { width: 2560, height: 1440 } });
    await warmup();
    await clear();
    // On the Workbench the two positions can be on different rows of the pile.
    // Deliver both events in one turn so there cannot be a frame between them.
    await page.evaluate((pointerType) => {
      const at = { bubbles: true, pointerId: 1, pointerType, buttons: 1 };
      const { canvas } = window.stage;
      canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, clientX: 1465, clientY: 809 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: 1493, clientY: 828 }));
    }, pointerType);
    const frames = (await log()).filter((f) => f[RIGHT + abi.HAND_BUTTONS] & abi.BTN_TRIGGER);
    assert.ok(frames.length >= 2);
    for (const [frame, x, y] of [[frames[0], 1465, 809], [frames[1], 1493, 828]]) {
      const nx = x / 1280 - 1;
      const ny = 1 - y / 720;
      assert.ok(Math.abs(frame[abi.IN_DESKTOP + abi.DESK_X] - nx) < 1e-6);
      assert.ok(Math.abs(frame[abi.IN_DESKTOP + abi.DESK_Y] - ny) < 1e-6);
      assert.ok(miss(frame, RIGHT, under(frame, nx, ny, 3)) < 0.001);
    }
    // Drop on the ring and get out of the way, all before the next frame.
    await page.evaluate((pointerType) => {
      const { canvas } = window.stage;
      const at = { bubbles: true, pointerId: 1, pointerType, clientX: 1805, clientY: 1032 };
      canvas.dispatchEvent(new PointerEvent('pointermove', { ...at, buttons: 1 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { ...at, pointerType: 'mouse', clientX: 80, clientY: 80 }));
    }, pointerType);
    // A touch has a preview frame without a trigger. Only inspect frames after the drag.
    const all = await log();
    const drop = all.findIndex((f, i) => i && all[i - 1][RIGHT + abi.HAND_TRIGGER] && !f[RIGHT + abi.HAND_TRIGGER]);
    assert.ok(drop > 0 && drop + 1 < all.length);
    assert.ok(miss(all[drop], RIGHT, under(all[drop], 1805 / 1280 - 1, 1 - 1032 / 720, 3)) < 0.001);
    assert.ok(miss(all[drop + 1], RIGHT, under(all[drop + 1], 80 / 1280 - 1, 1 - 80 / 720, 3)) < 0.001);
  });
}

test('flat: an upward flick throws up and forwards, and velocity settles', async (t) => {
  const { page, step, clear } = await stage(t, FULL);
  // How fast a flick is depends on the time between its frames, so that is given: on a busy machine 50 pixels a frame
  // would be a slower hand.
  const FRAME = 1 / 60;
  const last = (n) => page.evaluate((n) => window.stage.log.slice(-n), n);
  await page.mouse.move(640, 560);
  await step(FRAME, 12);
  await clear();
  for (let i = 1; i <= 7; i++) {
    await page.mouse.move(640, 560 - i * 50);
    await step(FRAME);
  }
  const frames = await last(7);
  assert.equal(frames.length, 7);
  let peak = frames[0];
  for (const f of frames) if (len(pos(f, RIGHT + abi.HAND_LINEAR_VEL)) > len(pos(peak, RIGHT + abi.HAND_LINEAR_VEL))) peak = f;
  const v = pos(peak, RIGHT + abi.HAND_LINEAR_VEL);
  const w = pos(peak, RIGHT + abi.HAND_ANGULAR_VEL);
  console.log(`  flick: ${v.map((n) => n.toFixed(2))} m/s, ${w.map((n) => n.toFixed(2))} rad/s`);
  assert.ok(v[1] > 0.8 && v[2] < -0.4 && Math.abs(v[0]) < 0.2 && len(v) < 15);
  assert.ok(w[0] > 0.5, 'tips backwards, about +X');

  await step(FRAME, 12);
  const [still] = await last(1);
  assert.ok(len(pos(still, RIGHT + abi.HAND_LINEAR_VEL)) < 1e-3);
  assert.ok(len(pos(still, RIGHT + abi.HAND_ANGULAR_VEL)) < 1e-3);

  // A sweep turns about +Y the other way: right is negative.
  await clear();
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(640 + (i * 260) / 6, 210);
    await step(FRAME);
  }
  const sweep = await last(6);
  assert.ok(Math.min(...sweep.map((f) => f[RIGHT + abi.HAND_ANGULAR_VEL + 1])) < -0.5);
});

test('flat: walking, limits, buttons and letting go on blur', async (t) => {
  const { page, input } = await stage(t, FULL, { options: { limits: { x: [-1, 1], z: [-0.8, 1] } } });
  await page.keyboard.down('w');
  let now = await input(6);
  assert.equal(now[abi.IN_DESKTOP + abi.DESK_MOVE_Z], -1);
  assert.ok(now[abi.IN_HEAD + 2] < -0.01, 'a page-filling canvas needs no click first');
  now = await input(60);
  assert.ok(Math.abs(now[abi.IN_HEAD + 2] + 0.8) < 1e-5, 'stops at the limit');
  await page.keyboard.up('w');
  await page.keyboard.down('ArrowRight');
  now = await input(10);
  assert.ok(now[abi.IN_HEAD] > 0.05);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  now = await input(40);
  assert.equal(now[abi.IN_DESKTOP + abi.DESK_MOVE_X], 0);
  const stopped = now[abi.IN_HEAD];
  assert.ok(Math.abs((await input(10))[abi.IN_HEAD] - stopped) < 1e-4);
  await page.keyboard.up('ArrowRight');

  for (const [key, button, bit] of [
    [' ', abi.BTN_PRIMARY, abi.KEY_SPACE], ['Shift', abi.BTN_PRIMARY, abi.KEY_SHIFT],
    ['q', abi.BTN_SECONDARY, abi.KEY_Q], ['e', abi.BTN_SQUEEZE, abi.KEY_E],
    ['r', 0, abi.KEY_R], ['Escape', 0, abi.KEY_ESCAPE],
  ]) {
    await page.keyboard.down(key);
    now = await input();
    assert.equal(now[RIGHT + abi.HAND_BUTTONS], button, key);
    assert.equal(now[abi.IN_DESKTOP + abi.DESK_KEYS], bit, key);
    await page.keyboard.up(key);
  }

  // Movement can drive the thumbstick instead of the head.
  await page.evaluate(() => { window.stage.controls.move = 'stick'; });
  const before = (await input(40)).slice(abi.IN_HEAD, abi.IN_HEAD + 3);
  await page.keyboard.down('w');
  now = await input(10);
  assert.equal(now[LEFT + abi.HAND_STICK_Y], -1);
  assert.ok(len(sub(pos(now, abi.IN_HEAD), before)) < 1e-4);
});

test('flat: the wheel reaches out, onto the line of sight', async (t) => {
  const { page, input } = await stage(t, FULL);
  await page.mouse.move(640, 360);
  const near = await input();
  await page.mouse.wheel(0, -1500);
  await input(1);
  const far = await input(40);
  assert.ok(far[RIGHT + abi.HAND_GRIP + 2] < near[RIGHT + abi.HAND_GRIP + 2] - 0.8);
  assert.ok(Math.abs(far[RIGHT + abi.HAND_AIM]) < 0.03, 'a far hand is under the cursor');
  assert.ok(miss(far, RIGHT, under(far, 0, 0, 3)) < 0.001);
  await page.mouse.wheel(0, 5000);
  assert.ok((await input(40))[RIGHT + abi.HAND_AIM + 2] > near[RIGHT + abi.HAND_AIM + 2]);
});

test('flat: pointer lock looks around from the centre', async (t) => {
  // Only the window in front may have the pointer, and what else is on the screen is not up to a test.
  const { page, input } = await stage(t, FULL, { headless: true });
  await page.evaluate(() => window.stage.canvas.addEventListener('click', () => window.stage.controls.lock(), { once: true }));
  await page.mouse.click(300, 200);
  await page.waitForFunction(() => window.stage.controls.locked);
  let now = await input();
  assert.equal(now[abi.IN_DESKTOP], 0);
  await page.mouse.move(500, 200, { steps: 4 });
  now = await input();
  assert.ok(forward(now, abi.IN_HEAD)[0] > 0.1);
  assert.ok(miss(now, RIGHT, under(now, 0, 0, 3)) < 0.001);
  await page.mouse.down({ button: 'right' });
  assert.equal((await input())[RIGHT + abi.HAND_BUTTONS], abi.BTN_SQUEEZE);
  await page.mouse.up({ button: 'right' });
  await page.evaluate(() => window.stage.controls.unlock());
  await page.waitForFunction(() => !window.stage.controls.locked);
});

test('flat: an embedded canvas shares the page until it is used', async (t) => {
  const { page, input } = await stage(t, EMBEDDED);
  const scroll = () => page.evaluate(() => scrollY);
  await drawn(page);
  await page.mouse.move(400, 450);
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => scrollY > 0);
  await page.waitForTimeout(400);
  const byKey = await scroll();
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);
  assert.ok(await scroll() > byKey, 'the wheel scrolls the page too');
  assert.equal((await input())[abi.IN_DESKTOP + abi.DESK_KEYS], 0);
  await page.evaluate(() => scrollTo(0, 0));

  // A drag that started elsewhere is not a press.
  await page.mouse.move(400, 100);
  await page.mouse.down();
  await page.mouse.move(400, 450, { steps: 3 });
  assert.equal((await input())[RIGHT + abi.HAND_BUTTONS], 0);
  await page.mouse.up();

  await page.mouse.click(400, 450);
  await page.keyboard.press(' ');
  await page.mouse.wheel(0, 200);
  await page.keyboard.down('w');
  const now = await input(20);
  assert.equal(await scroll(), 0, 'in use, it keeps the wheel and the keys');
  assert.ok(now[abi.IN_HEAD + 2] < 0);
  await page.keyboard.up('w');

  // Typing elsewhere is never movement.
  await page.click('#field');
  await page.keyboard.type('wasd qe');
  assert.equal(await page.inputValue('#field'), 'wasd qe');
  assert.equal((await input())[RIGHT + abi.HAND_BUTTONS], 0);

  await page.evaluate(() => window.stage.controls.dispose());
  assert.equal(await page.evaluate(() => document.querySelector('canvas').getAttribute('style')
    .includes('touch-action')), false);
});

test('flat: one finger points and presses, after it has aimed', async (t) => {
  const { touch, clear, log } = await stage(t, FULL, { touch: true, viewport: { width: 390, height: 844 } });
  await clear();
  await touch('touchStart', [100, 600]);
  await touch('touchEnd');
  let frames = await log();
  const nx = (100 / 390) * 2 - 1;
  const first = frames.findIndex((f) => Math.abs(f[abi.IN_DESKTOP] - nx) < 1e-5);
  const pressed = frames.map((f) => f[RIGHT + abi.HAND_BUTTONS]);
  assert.equal(pressed.filter((b) => b === abi.BTN_TRIGGER).length, 1, 'a tap is one press');
  assert.ok(first >= 0 && pressed.indexOf(abi.BTN_TRIGGER) > first, 'aims before it presses');
  assert.ok(miss(frames.at(-1), RIGHT, under(frames.at(-1), nx, 1 - (600 / 844) * 2, 3)) < 0.001);
  assert.equal(frames.at(-1)[abi.IN_DEVICE], abi.DEVICE_PHONE);
  assert.ok(frames.every((f) => len(pos(f, RIGHT + abi.HAND_LINEAR_VEL)) < 1e-6), 'landing is not a throw');

  await clear();
  await touch('touchStart', [100, 600]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [100 + i * 25, 600 - i * 40]);
  frames = await log();
  assert.equal(frames.at(-1)[RIGHT + abi.HAND_BUTTONS], abi.BTN_TRIGGER, 'held through the drag');
  assert.ok(Math.max(...frames.map((f) => len(pos(f, RIGHT + abi.HAND_LINEAR_VEL)))) > 0.5);
  await touch('touchEnd');
  assert.equal((await log()).at(-1)[RIGHT + abi.HAND_BUTTONS], 0);
});

test('flat: two fingers look and walk without pressing', async (t) => {
  const { page, touch, clear, log, input } = await stage(t, FULL, { touch: true, viewport: { width: 390, height: 844 } });
  await clear();
  // Place both points in one input event. A debugger round trip can outlast the pinch window.
  await touch('touchStart', [150, 400], [250, 400]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [150 - i * 10, 400], [250 - i * 10, 400]);
  let now = await input();
  assert.ok(forward(now, abi.IN_HEAD)[0] > 0.1, 'dragging the world left looks right');
  assert.ok(Math.abs(now[abi.IN_HEAD + 2]) < 0.05);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [70 - i * 8, 400], [170 + i * 8, 400]);
  now = await input(20);
  assert.ok(Math.hypot(now[abi.IN_HEAD], now[abi.IN_HEAD + 2]) > 0.5, 'spreading walks forward');
  await touch('touchEnd', [70, 400]);
  await touch('touchEnd');
  assert.ok((await log()).every((f) => f[RIGHT + abi.HAND_BUTTONS] === 0));

  await page.evaluate(() => { window.stage.controls.twoHands = true; });
  await touch('touchStart', [90, 500]);
  await touch('touchStart', [90, 500], [300, 500]);
  now = await input(10);
  assert.equal(now[LEFT + abi.HAND_BUTTONS], abi.BTN_TRIGGER);
  assert.equal(now[RIGHT + abi.HAND_BUTTONS], abi.BTN_TRIGGER);
  assert.ok(miss(now, LEFT, under(now, (90 / 390) * 2 - 1, 1 - (500 / 844) * 2, 3)) < 0.001);
  await touch('touchEnd');
});

test('flat: with drag="look", dragging looks around and only a click presses', async (t) => {
  const { page, input, clear, log } = await stage(t, FULL);
  await page.evaluate(() => { window.stage.controls.dragLooks = true; });
  await clear();
  await page.mouse.move(600, 360);
  await page.mouse.down();
  await page.mouse.move(400, 360, { steps: 8 });
  await page.mouse.up();
  const now = await input();
  assert.ok(forward(now, abi.IN_HEAD)[0] > 0.1, 'dragging the world left looks right');
  assert.ok((await log()).every((f) => f[RIGHT + abi.HAND_BUTTONS] === 0), 'and presses nothing');
  await clear();
  await page.mouse.click(500, 300);
  await input();
  assert.ok((await log()).some((f) => f[RIGHT + abi.HAND_BUTTONS] === abi.BTN_TRIGGER), 'a click presses');
});

test('flat: a swipe over an unused embedded canvas scrolls the page', async (t) => {
  const { page, touch, clear, log } = await stage(t, EMBEDDED, { touch: true, viewport: { width: 390, height: 844 } });
  const swipe = async () => {
    await touch('touchStart', [200, 600]);
    for (let i = 1; i <= 10; i++) await touch('touchMove', [200, 600 - i * 25]);
    await touch('touchEnd');
    await page.waitForTimeout(300);
    return page.evaluate(() => scrollY);
  };
  await clear();
  await swipe();
  // A busy machine scrolls late.
  await page.waitForFunction(() => scrollY > 100, null, { timeout: 10_000 });
  assert.ok((await log()).every((f) => f[RIGHT + abi.HAND_BUTTONS] === 0), 'and presses nothing');

  await page.waitForTimeout(1000);
  await page.evaluate(() => scrollTo(0, 0));
  await touch('touchStart', [200, 600]);
  await touch('touchEnd');
  assert.ok((await log()).some((f) => f[RIGHT + abi.HAND_BUTTONS] === abi.BTN_TRIGGER), 'a tap presses');
  assert.equal(await swipe(), 0, 'and from then on the canvas has the finger');
});
