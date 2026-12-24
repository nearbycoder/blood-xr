// Uses demos/playground as people do: orders like an agent's, keys on a page, and the seat of a car
// in an emulated headset.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open as openPage } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

async function visit(options) {
  const it = await openPage('/demos/playground/', options);
  await it.page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 20, null, { timeout: 60000 });
  return it;
}

/** What an agent would send, and what it is told. */
const ask = (page, name, args) => page.evaluate(([name, args]) => JSON.parse(window.app.x.command(JSON.stringify({ op: 'tool', name, args }))).result, [name, args]);
const shot = (page, name) => page.screenshot({ path: `dist/shots/playground-${name}.png` });

test('a track and a car are asked for, and the car is driven with keys', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  assert.match(await ask(page, 'things', {}), /Nothing yet/);
  const laid = await ask(page, 'track', { shape: 'oval', car: 'comet hopper', ride: true });
  assert.match(laid, /Laid a track of \d+ m.*They sit in it now/);
  await page.waitForTimeout(1500);
  const before = await ask(page, 'things', {});
  await page.keyboard.down('w');
  await page.waitForTimeout(3500);
  await page.keyboard.up('w');
  await shot(page, 'track');
  const place = (s) => s.match(/comet hopper \(\d+\) at \[([-\d.]+),([-\d.]+),([-\d.]+)\]/).slice(1).map(Number);
  const [a, b] = [place(before), place(await ask(page, 'things', {}))];
  assert.ok(Math.hypot(b[0] - a[0], b[2] - a[2]) > 25, `it went from ${a} to ${b}`);
  assert.match(await ask(page, 'world', { remove: 'all' }), /are gone/);
  assert.match(await ask(page, 'things', {}), /Nothing yet/);
  assert.deepEqual(errors, []);
});

test('what was built a moment before the page goes is there when it comes back', async (t) => {
  const { page, close } = await visit();
  t.after(close);
  await ask(page, 'track', { shape: 'oval' });
  await page.reload();
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr')?.app)?.frames > 20, null, { timeout: 60000 });
  assert.doesNotMatch(await ask(page, 'things', {}), /Nothing yet/);
});

test('in a headset the car is driven with triggers, and with both hands on the wheel', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.evaluate(async () => {
    headset.stereoEnabled = false;
    headset.controllers.left.position.set(-0.3, 1.0, -0.3);
    headset.controllers.right.position.set(0.3, 1.0, -0.3);
    await app.enter('immersive-vr');
  });
  await page.waitForTimeout(500);
  await ask(page, 'track', { shape: 'oval', car: 'comet hopper', ride: true });
  await page.waitForTimeout(1500);
  const speed = async () => {
    const place = async () => (await ask(page, 'things', {})).match(/comet hopper \(\d+\) at \[([-\d.]+),([-\d.]+),([-\d.]+)\]/).slice(1).map(Number);
    const a = await place();
    const from = Date.now();
    await page.waitForTimeout(400);
    const b = await place();
    return [Math.hypot(b[0] - a[0], b[2] - a[2]) / ((Date.now() - from) / 1000), b];
  };
  await page.evaluate(() => headset.controllers.right.updateButtonValue('trigger', 1));
  await page.waitForTimeout(2500);
  const [fast, before] = await speed();
  assert.ok(fast > 8, `the trigger makes it go: ${fast} m/s`);
  await shot(page, 'seat');
  // Both hands take the wheel and turn it to the left.
  await page.evaluate(() => { for (const side of ['left', 'right']) headset.controllers[side].updateButtonValue('squeeze', 1); });
  await page.waitForTimeout(200);
  await page.evaluate(() => { headset.controllers.left.position.y -= 0.1; headset.controllers.right.position.y += 0.1; });
  await page.waitForTimeout(350);
  await shot(page, 'wheel');
  const [, left] = await speed();
  assert.ok(Math.abs(left[2] - before[2]) > 0.3, `the wheel leads it off its line: ${before} to ${left}`);
  await page.evaluate(() => { for (const side of ['left', 'right']) { headset.controllers[side].updateButtonValue('squeeze', 0); headset.controllers[side].position.y = 1; } });
  await page.evaluate(() => { headset.controllers.right.updateButtonValue('trigger', 0); headset.controllers.left.updateButtonValue('trigger', 1); });
  await page.waitForTimeout(3000);
  const [slow] = await speed();
  assert.ok(slow < fast * 0.6, `the left trigger brakes: ${slow} m/s after ${fast}`);
  assert.match(await ask(page, 'world', { ride: false }), /out/);
  await page.waitForTimeout(500);
  await shot(page, 'out');
  assert.deepEqual(errors, []);
});

test('bare hands close round a wheel, push it to go, turn it, and pull it to stop', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.evaluate(async () => {
    headset.stereoEnabled = false;
    headset.primaryInputMode = 'hand';
    window.put = (left, right, pose) => {
      headset.hands.left.position.set(-0.2, ...left);
      headset.hands.right.position.set(0.2, ...right);
      for (const side of ['left', 'right']) headset.hands[side].poseId = pose;
    };
    put([1.1, -0.35], [1.1, -0.35], 'default');
    await app.enter('immersive-vr');
  });
  await page.waitForTimeout(500);
  await ask(page, 'track', { shape: 'oval', car: 'comet hopper', ride: true });
  await page.waitForTimeout(1500);
  const place = async () => (await ask(page, 'things', {})).match(/comet hopper \(\d+\) at \[([-\d.]+),([-\d.]+),([-\d.]+)\]/).slice(1).map(Number);
  const speed = async () => {
    const [a, from] = [await place(), Date.now()];
    await page.waitForTimeout(400);
    const b = await place();
    return [Math.hypot(b[0] - a[0], b[2] - a[2]) / ((Date.now() - from) / 1000), b];
  };
  const hands = async (left, right, pose, seconds) => { await page.evaluate((a) => put(...a), [left, right, pose]); await page.waitForTimeout(seconds * 1000); };
  await hands([1.1, -0.35], [1.1, -0.35], 'fist', 0.4);
  assert.ok((await speed())[0] < 0.5, 'closing the hands alone moves nothing');
  await hands([1.1, -0.48], [1.1, -0.48], 'fist', 2.5);
  await shot(page, 'bare-hands');
  const [fast, before] = await speed();
  assert.ok(fast > 8, `pushing the wheel makes it go: ${fast} m/s`);
  await hands([1.0, -0.48], [1.2, -0.48], 'fist', 0.5);
  await shot(page, 'bare-turn');
  const [, after] = await speed();
  assert.ok(Math.abs(after[2] - before[2]) > 0.3, `turning it leads the car off its line: ${before} to ${after}`);
  await hands([1.1, -0.2], [1.1, -0.2], 'fist', 2.5);
  const [slow] = await speed();
  assert.ok(slow < fast * 0.6, `pulling it brakes: ${slow} m/s after ${fast}`);
  assert.deepEqual(errors, []);
});

test('on a phone the page has pedals, and one press puts someone in a car on a track', async (t) => {
  const { page, errors, close } = await visit({ viewport: { width: 844, height: 390 } });
  t.after(close);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await page.reload();
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr')?.app)?.frames > 20, null, { timeout: 60000 });
  await page.getByRole('button', { name: 'Drive' }).click();
  await page.waitForTimeout(1500);
  const place = async () => (await ask(page, 'things', {})).match(/comet hopper \(\d+\) at \[([-\d.]+),([-\d.]+),([-\d.]+)\], they ride it/).slice(1).map(Number);
  const a = await place();
  const go = await page.getByRole('button', { name: 'Go', exact: true }).boundingBox();
  const at = { x: go.x + go.width / 2, y: go.y + go.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await page.waitForTimeout(2500);
  await shot(page, 'phone');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const b = await place();
  assert.ok(Math.hypot(b[0] - a[0], b[2] - a[2]) > 12, `the pedal moved it from ${a} to ${b}`);
  assert.deepEqual(errors, []);
});

test('one press starts a race of karts, and a click fires at the rivals', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  await page.getByRole('button', { name: 'Race', exact: true }).click();
  await page.waitForTimeout(1500);
  assert.match(await ask(page, 'things', {}), /a race of 6 over 3 laps (waits on the grid|counts down), they are 6th/);
  await page.waitForFunction(() => /is on/.test(JSON.parse(window.app.x.command(JSON.stringify({ op: 'tool', name: 'things', args: {} }))).result), null, { timeout: 15000 });
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(1500);
  await page.keyboard.up('ShiftLeft');
  await shot(page, 'race');
  assert.match(await ask(page, 'things', {}), /the blaster hit \d+ times/);
  assert.match(await ask(page, 'track', { race: true, laps: 2 }), /starts again.*2 laps/);
  assert.deepEqual(errors, []);
});

test('in a headset the right hand holds a toy blaster in a race, and its grip fires', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.evaluate(async () => {
    headset.stereoEnabled = false;
    headset.controllers.left.position.set(-0.25, 1.15, -0.35);
    headset.controllers.right.position.set(0.16, 1.32, -0.45);
    await app.enter('immersive-vr');
  });
  await page.waitForTimeout(500);
  await ask(page, 'track', { race: true });
  await page.waitForFunction(() => /is on/.test(JSON.parse(window.app.x.command(JSON.stringify({ op: 'tool', name: 'things', args: {} }))).result), null, { timeout: 15000 });
  await page.evaluate(() => headset.controllers.right.updateButtonValue('squeeze', 1));
  await page.waitForTimeout(700);
  await shot(page, 'blaster');
  await page.waitForTimeout(800);
  // The front button of the left hand fires ahead, for when both hands are on the wheel.
  await page.evaluate(() => { headset.controllers.right.updateButtonValue('squeeze', 0); headset.controllers.left.updateButtonValue('x-button', 1); });
  await page.waitForTimeout(1000);
  assert.match(await ask(page, 'things', {}), /the blaster hit \d+ times/);
  assert.deepEqual(errors, []);
});

test('a detailed model is given physics and driven', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  const edit = (request) => page.evaluate((r) => JSON.parse(window.app.x.command(JSON.stringify(r))), request);
  const wheel = { use: 'wheel', axis: 'x', at: [0.8, 0.34, 1.3], copies: [2, 0, 0, -2.6], mirror: true, moves: 'spin' };
  const made = await edit({ op: 'model', name: 'red one', position: [0, 0, -6], parts: { hull: { box: [1.7, 0.5, 4.1], at: [0, 0.55, 0], look: 'red car paint' }, cabin: { box: [1.3, 0.45, 1.7], at: [0, 1, -0.2], look: 'tinted glass' }, wheel } });
  assert.equal(made.ok, true, made.error);
  await page.waitForFunction(() => window.app.x.command('{"op":"get","entity":"red one"}').match(/"triangles":[1-9]/));
  assert.match(await ask(page, 'build', { wear: 'red one', ride: true }), /^Built "red one".*They sit in it now/);
  const place = async () => (await edit({ op: 'get', entity: 'red one' })).position;
  await page.waitForTimeout(1500);
  const from = await place();
  await page.keyboard.down('w');
  await page.waitForTimeout(2500);
  await page.keyboard.up('w');
  await page.waitForTimeout(300);
  const to = await place();
  await shot(page, 'model');
  assert.ok(Math.hypot(to[0] - from[0], to[2] - from[2]) > 15, `it went from ${from} to ${to}`);
  assert.match(await ask(page, 'build', { wear: 'blue one' }), /no model called "blue one"/);
  assert.match(await ask(page, 'world', { remove: 'red one' }), /still stands there/);
  assert.match(await ask(page, 'things', {}), /Nothing yet/);
  assert.deepEqual(errors, []);
});

test('a first visit finds barrels to shoot and a kart to get in, and an emptied plain stays empty', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  const barrels = async () => (await ask(page, 'things', {})).match(/powder barrel \(/g)?.length ?? 0;
  const before = await barrels();
  assert.ok(before >= 4);
  // Clicks about where the foot of the near tower is, until one of them hits.
  const at = await page.evaluate(() => { const c = document.querySelector('blood-xr').getBoundingClientRect(); return { w: c.width, h: c.height }; });
  let left = before;
  for (const dx of [0.03, 0.02, 0.04, 0.01, 0.05]) {
    for (const dy of [0.56, 0.58, 0.6]) {
      await page.mouse.click(at.w * (0.5 + dx), at.h * dy);
      await page.waitForTimeout(250);
      left = await barrels();
      if (left < before) break;
    }
    if (left < before) break;
  }
  await shot(page, 'first-shot');
  assert.ok(left < before, 'a barrel went off');
  await page.keyboard.down('e');
  await page.waitForTimeout(150);
  await page.keyboard.up('e');
  await page.waitForFunction(() => /they ride it/.test(JSON.parse(window.app.x.command(JSON.stringify({ op: 'tool', name: 'things', args: {} }))).result), null, { timeout: 5000 });
  assert.match(await ask(page, 'things', {}), /kart \(\d+\) at \[[^\]]+\], they ride it/);
  await page.getByRole('button', { name: 'Take something' }).click();
  await page.getByRole('button', { name: 'Clear everything' }).click();
  await page.waitForTimeout(2200);
  assert.match(await ask(page, 'things', {}), /^Nothing yet: an empty plain/);
  await page.reload();
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr')?.app)?.frames > 20, null, { timeout: 60000 });
  assert.match(await ask(page, 'things', {}), /^Nothing yet: an empty plain/);
  assert.deepEqual(errors, []);
});

test('in a headset the menu starts a challenge, and leads back to what they had built', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.evaluate(async () => {
    headset.stereoEnabled = false;
    headset.controllers.left.position.set(-0.25, 1.15, -0.35);
    headset.controllers.right.position.set(0.25, 1.15, -0.35);
    await app.enter('immersive-vr');
    window.aim = (to) => {
      const c = headset.controllers.right;
      const d = [to[0] - c.position.x, to[1] - c.position.y, to[2] - c.position.z];
      const [yaw, pitch] = [Math.atan2(-d[0], -d[2]) / 2, Math.asin(d[1] / Math.hypot(...d)) / 2];
      c.quaternion.set(Math.cos(yaw) * Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch), -Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    };
  });
  await page.waitForTimeout(500);
  const press = async (side, button) => {
    await page.evaluate(([s, b]) => headset.controllers[s].updateButtonValue(b, 1), [side, button]);
    await page.waitForTimeout(200);
    await page.evaluate(([s, b]) => headset.controllers[s].updateButtonValue(b, 0), [side, button]);
    await page.waitForTimeout(300);
  };
  await ask(page, 'world', { remove: 'all' });
  await ask(page, 'build', { from: 'crane' });
  await press('left', 'y-button');
  // The third of six, in the middle of the page.
  const head = await page.evaluate(() => headset.position.y);
  await page.evaluate((y) => aim([-0.16, y - 0.1, -0.72]), head);
  await page.waitForTimeout(300);
  await shot(page, 'menu');
  await press('right', 'trigger');
  await page.waitForTimeout(1800);
  await shot(page, 'big-jump');
  assert.match(await ask(page, 'things', {}), /They play "Big jump".*comet hopper \(\d+\) at \[[^\]]+\], they ride it/);
  assert.doesNotMatch(await ask(page, 'things', {}), /crane/);
  await press('left', 'y-button');
  await page.evaluate((y) => aim([0, y + 0.155, -0.785]), head);
  await page.waitForTimeout(300);
  await shot(page, 'ride-menu');
  await press('right', 'trigger');
  await page.waitForTimeout(1800);
  const things = await ask(page, 'things', {});
  assert.match(things, /crane/);
  assert.doesNotMatch(things, /hopper|runway/);
  assert.deepEqual(errors, []);
});

test('the page offers the challenges too', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  await page.getByRole('button', { name: 'Take something' }).click();
  await page.getByRole('button', { name: 'Ring flight' }).click();
  await page.waitForTimeout(2500);
  await page.keyboard.down('Space');
  await page.waitForTimeout(2500);
  await shot(page, 'rings');
  await page.keyboard.up('Space');
  const up = Number((await ask(page, 'things', {})).match(/helicopter \(\d+\) at \[[-\d.]+,([-\d.]+)/)[1]);
  assert.ok(up > 4, `Space lifts it: ${up} m`);
  assert.match(await ask(page, 'play', {}), /Ring flight: not played/);
  assert.deepEqual(errors, []);
});
