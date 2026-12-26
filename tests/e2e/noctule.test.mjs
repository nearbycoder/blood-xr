// Plays demos/noctule the way a visitor would: with a mouse and keys, a finger, two controllers and bare
// hands. What the game itself says about the flight is what is checked, and that the page has no errors.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open, wait } from './browser.mjs';
import { ask, haste, saved, visit as play } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

const WIDTH = 1280;
const HEIGHT = 720;
const shot = (page, name) => page.screenshot({ path: `dist/shots/noctule-${name}.png` });

async function visit(t, options = {}) {
  const { page, errors, close } = await open('/demos/noctule/', { viewport: { width: WIDTH, height: HEIGHT }, ...options });
  t.after(close);
  await page.waitForFunction(() => {
    window.app = document.querySelector('blood-xr').app;
    return window.app?.frames > 30;
  });
  await page.evaluate((abi) => {
    const { x } = window.app;
    window.ask = (name, args = {}) => JSON.parse(x.command(JSON.stringify({ op: 'tool', name, args }))).result;
    window.said = () => window.ask('flight', { action: 'status' });
    window.at = () => window.said().match(/At (-?\d+), (-?\d+), (-?\d+)/).slice(1).map(Number);
    window.drawn = () => ({ draws: x.out[abi.OUT_DRAWS], triangles: x.out[abi.OUT_TRIANGLES] });
    window.saved = (key) => Object.entries({ ...localStorage }).find(([k]) => k.endsWith(`:${key}`))?.[1];
  }, { ...abi });
  return { page, errors };
}

const said = (page) => page.evaluate(() => window.said());
const at = (page) => page.evaluate(() => window.at());
const until = (page, words, timeout = 10_000) => page.waitForFunction((words) => window.said().startsWith(words), words, { timeout });
const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

async function press(page, x, y) {
  await page.mouse.move(x * WIDTH, y * HEIGHT);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(500);
}

/** Waits until it has gone some way from where it was. */
const gets = (page, from, far, timeout = 15_000) => page.waitForFunction(([from, far]) => Math.hypot(...window.at().map((v, i) => v - from[i])) > far, [from, far], { timeout });

test('on a page the mouse, the keys and the menu fly it', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t);
  await page.waitForTimeout(900);
  await shot(page, 'menu');
  assert.match(await said(page), /^In the menu/);
  await press(page, 0.5, 0.41); // Fly
  await until(page, 'Perched (Free flight)');
  const ledge = await at(page);
  await page.keyboard.press('Space', { delay: 60 });
  await until(page, 'Flying (Free flight)');
  await gets(page, ledge, 12);

  // Steering to one side bends the flight, and Shift dives.
  await page.mouse.move(WIDTH * 0.95, HEIGHT * 0.5);
  await page.waitForTimeout(2500);
  await page.mouse.move(WIDTH * 0.5, HEIGHT * 0.5);
  const high = await at(page);
  await page.keyboard.down('Shift');
  await page.waitForFunction((y) => window.at()[1] < y - 6, high[1], { timeout: 12_000 });
  await page.keyboard.up('Shift');
  await page.keyboard.press('KeyE', { delay: 60 });
  await page.waitForTimeout(350);
  await shot(page, 'call');

  // Resting, and going on.
  await page.keyboard.press('KeyP', { delay: 60 });
  await until(page, 'Perched');
  await page.waitForTimeout(900);
  const roof = await at(page);
  await page.waitForTimeout(600);
  assert.ok(apart(await at(page), roof) < 2, 'it hangs still');
  await page.keyboard.press('Space', { delay: 60 });
  await until(page, 'Flying');
  await gets(page, roof, 5);

  await page.keyboard.press('Escape', { delay: 60 });
  await until(page, 'Paused');
  await page.waitForTimeout(1500);
  const still = await at(page);
  await page.waitForTimeout(500);
  assert.ok(apart(await at(page), still) < 2, 'a pause holds it still');
  await shot(page, 'pause');
  await page.keyboard.press('Escape', { delay: 60 });
  await until(page, 'Flying');
  assert.deepEqual(errors, []);
});

test('a hunt can be flown to its end, and the best is kept', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t);
  await page.evaluate(() => window.ask('flight', { action: 'start', mode: 'hunt' }));
  await until(page, 'Perched (Moth hunt)');
  await page.waitForTimeout(700);
  await page.keyboard.press('Space', { delay: 60 });
  await until(page, 'Flying (Moth hunt)');
  // Whoever just flies about catches some.
  await page.mouse.move(WIDTH * 0.62, HEIGHT * 0.5);
  await page.waitForFunction(() => Number(window.said().match(/: (\d+) points/)?.[1]) > 0, null, { timeout: 60_000 });
  await page.evaluate(() => window.ask('flight', { action: 'end' }));
  await until(page, 'Over (Moth hunt)');
  await page.waitForTimeout(900);
  await shot(page, 'result');
  assert.ok(Number(await page.evaluate(() => window.saved('hunt'))) > 0);
  const { draws, triangles } = await page.evaluate(() => window.drawn());
  assert.ok(draws > 10 && draws < 100 && triangles < 200_000, `${draws} draws, ${triangles} triangles`);
  assert.deepEqual(errors, []);
});

test('Again keeps newly earned wings and leaves the last hunt’s echo behind', { timeout: 60_000 }, async (t) => {
  const { page, errors, close } = await play('noctule', {
    viewport: { width: WIDTH, height: HEIGHT }, saves: { learnt: '15', rung: '31' },
  });
  t.after(close);
  const flight = (action) => ask(page, 'flight', { action, mode: 'hunt' });
  const reach = () => page.evaluate((at) => window.app.x.env[at], abi.ENV_LAMP_REACH);
  assert.match(await flight('status'), /Night book: 5 of 44/);
  await flight('start');
  await page.waitForFunction(() => window.ask('flight', { action: 'status' }).startsWith('Perched (Moth hunt)'));
  await page.mouse.move(WIDTH / 2, HEIGHT / 2);
  await haste(page, 4);
  await page.keyboard.down('KeyW');
  await page.keyboard.press('Space', { delay: wait(80) });
  // Above the spires is the sixth entry, enough for Moonlight.
  await page.waitForFunction(() => Object.entries(localStorage).some(([k, v]) => k.endsWith(':wings') && v === '1'));
  await page.keyboard.up('KeyW');
  await haste(page, 1);
  assert.equal(await saved(page, 'deeds'), '16');
  await page.keyboard.press('KeyE', { delay: wait(80) });
  assert.ok(await reach() > 0);
  await flight('end');
  await page.waitForTimeout(wait(700));
  await press(page, 0.5, 384 / HEIGHT); // Again
  assert.match(await flight('status'), /^Perched \(Moth hunt\): 0 points, 90 seconds left\./);
  assert.equal(await reach(), 0);
  await page.keyboard.press('Space', { delay: wait(80) });
  assert.match(await flight('status'), /^Flying \(Moth hunt\)/);
  assert.ok(await reach() > 0, 'the new launch makes a fresh call');
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 30);
  assert.match(await flight('status'), /Night book: 6 of 44/);
  assert.equal(await saved(page, 'wings'), '1');
  assert.deepEqual(errors, []);
});

test('what was kept before there was a night book still counts', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t);
  // Changing a setting shows under which name this world keeps things.
  await page.evaluate(() => window.ask('setting', { name: 'music', to: 'off' }));
  await page.waitForFunction(() => window.saved('music') === '0');
  await page.evaluate(() => {
    const ours = Object.keys(localStorage).find((k) => k.endsWith(':music')).slice(0, -'music'.length);
    for (const [key, value] of Object.entries({ hunt: '2600', bells: '1301', owl: '1200', bowls: '7', learnt: '15' })) localStorage.setItem(ours + key, value);
  });
  await page.reload();
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr')?.app)?.frames > 30);
  await page.evaluate(() => { window.ask = (name, args = {}) => JSON.parse(window.app.x.command(JSON.stringify({ op: 'tool', name, args }))).result; });
  const text = await page.evaluate(() => window.ask('flight', { action: 'status' }));
  assert.match(text, /moth hunt Best 2600 ★★○, the bells Best 2:10\.1 ★○○, the river No flight yet, the owl Outflown ★★★/);
  // Three bowls and six stars.
  assert.match(text, /Bowls found: 3 of 9\. Night book: 9 of 44/);
  assert.deepEqual(errors, []);
});

test('a finger steers by dragging and beats by tapping', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t);
  const finger = await page.context().newCDPSession(page);
  const touch = (type, x, y) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x * WIDTH, y: y * HEIGHT, id: 0 }] });
  await page.waitForTimeout(700);
  await touch('touchStart', 0.45, 0.41); // Fly
  await page.waitForTimeout(100);
  await touch('touchEnd');
  await until(page, 'Perched (Free flight)');
  await page.waitForTimeout(800);
  const ledge = await at(page);
  await touch('touchStart', 0.6, 0.6);
  await page.waitForTimeout(90);
  await touch('touchEnd');
  await until(page, 'Flying');
  await gets(page, ledge, 8);
  await touch('touchStart', 0.5, 0.6);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', 0.5 + i * 0.02, 0.6); await page.waitForTimeout(30); }
  await page.waitForTimeout(1200);
  await shot(page, 'finger');
  await touch('touchEnd');
  assert.match(await said(page), /^Flying/);
  assert.deepEqual(errors, []);
});

/** Holds both arms out, the left one higher by `tilt`. */
const spread = (page, kind, { wide = 0.62, up = 0, tilt = 0 } = {}) => page.evaluate(([kind, wide, up, tilt]) => {
  for (const side of ['left', 'right']) {
    const s = side === 'left' ? -1 : 1;
    window.headset[kind][side].position.set(s * wide, 1.38 + up - (s * tilt) / 2, -0.28);
  }
}, [kind, wide, up, tilt]);

/** One easy beat: the hands go down a little, and up again more slowly. */
const beat = (page, kind) => page.evaluate((kind) => new Promise((done) => {
  const from = performance.now();
  const step = () => {
    const t = (performance.now() - from) / 1000;
    const y = t < 0.22 ? -0.17 * (t / 0.22) : -0.17 * Math.max(0, 1 - (t - 0.22) / 0.4);
    for (const side of ['left', 'right']) window.headset[kind][side].position.set(side === 'left' ? -0.62 : 0.62, 1.38 + y, -0.28);
    if (t < 0.7) requestAnimationFrame(step); else done();
  };
  step();
}), kind);

async function enter(page) {
  await page.locator('blood-xr button[data-mode="vr"]').click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  await page.waitForTimeout(900);
}

test('a short seated stroke launches, and a controller that loses its pose stops banking', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  const seated = -0.35;
  await page.evaluate(() => window.headset.position.set(0, 1.25, 0));
  await spread(page, 'controllers', { wide: 0.32, up: seated });
  await enter(page);
  await page.evaluate(() => {
    window.ask('setting', { name: 'sitting', to: 'on' });
    window.ask('flight', { action: 'start', mode: 'free' });
  });
  await until(page, 'Perched');
  await page.waitForTimeout(wait(600));
  // Six centimetres in a fifth of a second. Hold the bottom so it is seen even on a slow frame.
  await page.evaluate(() => new Promise((done) => {
    const from = performance.now();
    const step = () => {
      const down = Math.min(1, (performance.now() - from) / 200);
      for (const side of ['left', 'right']) window.headset.controllers[side].position.y = 1.03 - 0.06 * down;
      if (down < 1) requestAnimationFrame(step); else done();
    };
    step();
  }));
  await until(page, 'Flying');
  const ledge = await at(page);
  await spread(page, 'controllers', { wide: 0.32, up: seated - 0.46, tilt: 0.15 });
  await gets(page, ledge, 18);
  assert.ok(Math.abs((await at(page))[2] - ledge[2]) <= 1, 'hands in the lap glide due west');
  await spread(page, 'controllers', { wide: 0.48, up: seated, tilt: 0.4 });
  await page.waitForTimeout(wait(400));
  // WebXR may continue reporting the buttons of a controller whose grip is out of sight.
  await page.evaluate(() => {
    const getPose = XRFrame.prototype.getPose;
    const right = [...window.app.session.inputSources].find((s) => s.handedness === 'right');
    XRFrame.prototype.getPose = function (space, ...args) {
      if (space === right.gripSpace || space === right.targetRaySpace) return null;
      return getPose.call(this, space, ...args);
    };
  });
  await spread(page, 'controllers', { wide: 0.48, up: seated });
  const heading = () => page.evaluate((at) => {
    const input = window.app.x.input;
    return 2 * Math.atan2(input[at + 4], input[at + 6]);
  }, abi.IN_HEAD);
  await gets(page, await at(page), 10);
  const straight = await heading();
  await gets(page, await at(page), 12);
  assert.ok(Math.abs(await heading() - straight) < 0.045, 'turn has eased out');
  assert.deepEqual(errors, []);
});

for (const [kind, name] of [['controllers', 'controllers'], ['hands', 'bare hands']]) {
  test(`in a headset, arms are wings with ${name}`, { timeout: 90_000 }, async (t) => {
    const { page, errors } = await visit(t, { headset: true });
    if (kind === 'hands') await page.evaluate(() => { window.headset.primaryInputMode = 'hand'; });
    await spread(page, kind);
    await enter(page);
    await shot(page, `xr-${kind}-menu`);
    assert.match(await said(page), /^In the menu/);
    const ledge = await at(page);
    // Two beats leave the menu without a button.
    await beat(page, kind);
    await beat(page, kind);
    await until(page, 'Flying (Free flight)');
    await gets(page, ledge, 12);
    const before = await at(page);
    await spread(page, kind, { tilt: 0.5 });
    await page.waitForTimeout(3000);
    await shot(page, `xr-${kind}`);
    const turned = await at(page);
    assert.ok(apart(turned, before) > 6);
    // Hands together at the chest dive.
    await spread(page, kind, { wide: 0.07, up: -0.08 });
    await page.waitForFunction((y) => window.at()[1] < y - 6, turned[1], { timeout: 12_000 });
    await spread(page, kind);
    if (kind === 'controllers') {
      const button = async (hand, id) => {
        for (const v of [1, 0]) {
          await page.evaluate(([hand, id, v]) => window.headset.controllers[hand].updateButtonValue(id, v), [hand, id, v]);
          await page.waitForTimeout(150);
        }
      };
      await button('left', 'squeeze');
      await page.waitForTimeout(300);
      await shot(page, 'xr-call');
      await button('right', 'a-button');
      await until(page, 'Perched');
      await page.waitForTimeout(900);
      await beat(page, kind);
      await until(page, 'Flying');
      await button('left', 'x-button');
      await until(page, 'Paused');
      await page.waitForTimeout(600);
      await shot(page, 'xr-pause');
      await button('left', 'x-button');
      await until(page, 'Flying');
    } else {
      // Both hands pinched for a moment is a rest.
      await page.evaluate(() => { for (const s of ['left', 'right']) window.headset.hands[s].updatePinchValue(1); });
      await until(page, 'Perched');
      await page.evaluate(() => { for (const s of ['left', 'right']) window.headset.hands[s].updatePinchValue(0); });
    }
    assert.deepEqual(errors, []);
  });
}
