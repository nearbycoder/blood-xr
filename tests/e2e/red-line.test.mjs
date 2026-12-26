// Rides demos/red-line as a visitor would: with a mouse, with a thumb, and with two controllers or bare
// hands in a headset. Places are given in the carriage's own space, whose eyes are 1.58 m up.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { wait } from './browser.mjs';
import { ask, button, enter, frames, onPage as placeOnPage, saved, until, visit } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

const KNOB_BACK = [0.36, 1.155, -0.461];
const KNOB_AHEAD = [0.36, 1.136, -0.769];
const LANTERN = [-0.47, 1.27, -0.66];
const RIDE = [0.74, 1.84, -1.22];
const FEZ = [-0.8, 1.37, -0.71];

const ready = (page) => page.waitForFunction(() => window.app?.frames > 60);

/** What the ride itself would carry through a hot reload. */
const ride = (page) => page.evaluate(() => {
  const text = new TextDecoder().decode(document.querySelector('blood-xr').app.x.snapshot());
  return JSON.parse(text.match(/\{\\?"at\\?".*?\}/)[0].replaceAll('\\', ''));
});

/** Where a place on the carriage is on the page, while it stands in the station, 6 m along the line. */
const onPage = async (page, [x, y, z]) => Object.values(await placeOnPage(page, [x, y, z - 6]));

test('red-line: a mouse looks about, puts on a hat, takes the lantern and rides', async (t) => {
  const { page, errors, close } = await visit('red-line');
  t.after(close);
  await ready(page);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'dist/shots/red-line-station.png' });

  // Dragging the picture to the right looks left, and presses nothing.
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(700, 330, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  assert.equal((await ride(page)).go, 0);
  await page.mouse.click(...await onPage(page, FEZ));
  await until(async () => (await ride(page)).hat === 4, 'the fez is on', 3000);
  await page.mouse.move(700, 330);
  await page.mouse.down();
  await page.mouse.move(400, 330, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  await page.mouse.click(...await onPage(page, LANTERN));
  await until(async () => (await ride(page)).lantern === 1, 'the lantern is in the hand', 3000);

  await page.mouse.click(...await onPage(page, RIDE));
  await until(async () => (await ride(page)).at > 9, 'the carriage rolls', 12000);
  await page.screenshot({ path: 'dist/shots/red-line-leaving.png' });
  // The keys are the lever as well.
  await page.keyboard.down('s');
  await page.waitForTimeout(200);
  await page.keyboard.up('s');
  await until(async () => (await ride(page)).go === 0, 'S pulls the lever back', 3000);
  await page.keyboard.down('w');
  await page.waitForTimeout(200);
  await page.keyboard.up('w');
  await until(async () => (await ride(page)).go === 1, 'W pushes it ahead', 3000);

  // Through every room, a moment in each.
  for (const name of ['gallery', 'banquet', 'mirrors', 'crypt', 'spider', 'organ', 'brink', 'run', 'cathedral']) {
    await ask(page, 'scene', { name });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `dist/shots/red-line-${name}.png` });
    assert.equal((await ride(page)).home, 0);
  }
  await ask(page, 'scene', { metres: 403.5 });
  await until(async () => (await ride(page)).home === 1, 'the carriage comes home', 12000);
  assert.equal((await ride(page)).rides, 1);
  await page.waitForTimeout(400);

  // The next visit knows that somebody has ridden, and has their hat ready.
  await page.reload();
  await ready(page);
  const again = await ride(page);
  assert.equal(again.rides, 1);
  assert.equal(again.hat, 4);
  assert.deepEqual(errors, []);
});

test('red-line: a mouse catches rings by pointing where they go by', async (t) => {
  const { page, errors, close } = await visit('red-line');
  t.after(close);
  await ready(page);
  await listen(page);
  await page.waitForTimeout(wait(400));
  await page.mouse.click(...await onPage(page, RIDE));
  await until(async () => (await ride(page)).go === 1, 'the lever is ahead', wait(3000));
  await ask(page, 'scene', { metres: 246 });
  await ask(page, 'ride');
  // Metres along the line, to the right of the seat and up from the rails, as in rings.blood.
  const rings = [[258, -0.66, 1.4], [262, 0.66, 1.4], [266, -0.66, 1.4], [270, 0.66, 1.4], [275.5, 0.64, 1.52], [281, -0.68, 1.26], [288.5, 0.68, 1.26], [297.5, -0.64, 1.52]];
  for (const [metres, x, y] of rings) {
    // Where it will be when it is two metres away. Nothing is pressed.
    const [px, py] = await page.evaluate(([x, y, proj]) => {
      const lens = window.app.x.input;
      return [(0.5 + x / 2 * lens[proj] / 2) * innerWidth, (0.5 - y / 2 * lens[proj + 5] / 2) * innerHeight];
    }, [x, y - 1.58, abi.IN_VIEWS + 16]);
    await page.mouse.move(px, py);
    await until(async () => (await ride(page)).at > metres - 0.8, `the ring at ${metres} m`, 15000);
  }
  const bits = (await ride(page)).rings.toString(2).replaceAll('0', '').length;
  assert.ok(bits >= 5, `${bits} rings`);
  await until(async () => (await ride(page)).at > 299, 'the overhead hand rattles', wait(4000));
  const brass = await page.evaluate(() => window.heard);
  assert.equal(brass.filter((file) => file === 'sounds/catch.mp3').length, bits);
  assert.equal(brass.filter((file) => file === 'sounds/rack.mp3').length, 2);
  assert.deepEqual(errors, []);
});

test('red-line: a thumb on a phone looks about and starts the ride', async (t) => {
  const { page, errors, close } = await visit('red-line', { viewport: { width: 390, height: 844 } });
  t.after(close);
  await ready(page);
  await page.waitForTimeout(600);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  // A page this narrow shows little to the sides, so the menu has come in to where it is seen at once.
  const button = await page.evaluate((V) => {
    const wide = 0.95 / document.querySelector('blood-xr').app.x.input[V + 16];
    return [Math.min(Math.max(1.22 * wide - 0.33, 0), 0.74), 1.84, Math.min(-1.22, -0.33 / wide)];
  }, abi.IN_VIEWS);
  const seen = async () => { const [x, y] = await onPage(page, button); return x > 60 && x < 330 && y > 120 && y < 780; };
  assert.ok(await seen(), 'the button is on the page before anybody looks about');
  await page.screenshot({ path: 'dist/shots/red-line-phone.png' });
  // The hook itself starts off the left of this narrow screen.
  const [hookX] = await onPage(page, LANTERN);
  assert.ok(hookX < 0);
  const [lampX, lampY] = await onPage(page, [button[0], 1.54, button[2]]);
  for (const holder of [1, 2, 1]) {
    await touch('touchStart', lampX, lampY);
    await frames(page, 3);
    await touch('touchEnd');
    await until(async () => (await ride(page)).lantern === holder, 'the lantern from the panel', wait(3000));
  }
  // A thumb that drags looks about, there and back, and presses nothing.
  const drag = async (from, by) => {
    await touch('touchStart', from, 640);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', from + i * by, 640); await page.waitForTimeout(16); }
    await touch('touchEnd');
    await page.waitForTimeout(200);
  };
  await drag(300, -22);
  assert.ok(!await seen(), 'looking to the side takes it out of the middle');
  await drag(80, 22);
  assert.equal((await ride(page)).go, 0);
  const [x, y] = await onPage(page, button);
  assert.ok(x > 10 && x < 380, `the button is on the page, at ${x}`);
  await touch('touchStart', x, y);
  await page.waitForTimeout(60);
  await touch('touchEnd');
  await until(async () => (await ride(page)).at > 7, 'the carriage rolls', 10000);
  assert.equal((await ride(page)).lantern, 1);
  assert.deepEqual(errors, []);
});

test('red-line: seated hands pass the lantern on release and recover it after tracking loss', async (t) => {
  const { page, errors, close } = await visit('red-line', { headset: true });
  t.after(close);
  await ready(page);
  await page.evaluate(() => {
    const { left, right } = window.headset.controllers;
    window.headset.position.set(0, 1.14, 0);
    left.position.set(-0.47, 0.93, -0.66);
    right.position.set(0.05, 0.90, -0.38);
  });
  await enter(page);
  const heldBy = (i) => until(async () => (await ride(page)).lantern === i, `holder ${i}`, wait(3500));
  await page.evaluate(() => window.headset.controllers.left.updateButtonValue('squeeze', 1));
  await heldBy(0);
  await page.evaluate(() => window.headset.controllers.left.position.set(-0.05, 0.90, -0.38));
  for (const i of [1, 0]) {
    await page.waitForTimeout(wait(500));
    await page.evaluate((i) => {
      const { left, right } = window.headset.controllers;
      left.updateButtonValue('squeeze', 1 - i);
      right.updateButtonValue('squeeze', i);
    }, i);
    await heldBy(i);
  }
  await page.evaluate(() => { window.headset.controllers.left.connected = false; });
  await frames(page, 2);
  assert.equal((await ride(page)).lantern, 0, 'a brief occlusion is harmless');
  await heldBy(2);
  await page.evaluate(() => {
    const { right } = window.headset.controllers;
    right.position.set(-0.47, 0.93, -0.66);
    right.updateButtonValue('squeeze', 1);
  });
  await heldBy(1);
  assert.deepEqual(errors, []);
});

for (const kind of ['controllers', 'hands']) {
  test(`red-line: in a headset, ${kind} take the lever ahead and back`, async (t) => {
    const { page, errors, close } = await visit('red-line', { headset: true });
    t.after(close);
    await ready(page);
    await page.evaluate((kind) => {
      const { headset } = window;
      if (kind === 'hands') headset.primaryInputMode = 'hand';
      window.put = (side, [x, y, z], pressed) => {
        const device = headset[kind][side];
        // The rider's eyes are at 1.6 m here, and 1.58 m above the rails.
        device.position.set(x, y + 0.02, z);
        if (kind === 'hands') device.updatePinchValue(pressed ? 1 : 0);
        else device.updateButtonValue('squeeze', pressed ? 1 : 0);
      };
      window.put('left', [-0.2, 1.1, -0.3], false);
      window.put('right', [0.3, 1.2, -0.3], false);
    }, kind);
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app.session);
    await page.waitForTimeout(1200);
    const put = async (at, pressed, ms) => { await page.evaluate((a) => window.put('right', ...a), [at, pressed]); await page.waitForTimeout(ms); };
    const pull = async (from, to) => {
      await put(from, false, 250);
      await put(from, true, 250);
      for (let i = 1; i <= 10; i++) await put(from.map((v, k) => v + (to[k] - v) * i / 10), true, 30);
      await put(to, true, 150);
      await put(to, false, 250);
    };
    await pull(KNOB_BACK, KNOB_AHEAD);
    await until(async () => (await ride(page)).at > 7, 'the carriage rolls', 10000);
    assert.equal((await ride(page)).go, 1);
    await page.screenshot({ path: `dist/shots/red-line-${kind}.png` });
    await pull(KNOB_AHEAD, KNOB_BACK);
    await until(async () => (await ride(page)).go === 0, 'and stops', 4000);
    await page.waitForTimeout(2500);
    const { at } = await ride(page);
    await page.waitForTimeout(300);
    assert.equal((await ride(page)).at, at);
    assert.deepEqual(errors, []);
  });
}

for (const kind of ['controllers', 'hands']) {
  test(`red-line: in a headset, ${kind} wind the box and catch rings`, async (t) => {
    const { page, errors, close } = await visit('red-line', { headset: true });
    t.after(close);
    await ready(page);
    await page.evaluate((kind) => {
      const { headset } = window;
      if (kind === 'hands') headset.primaryInputMode = 'hand';
      window.put = (side, [x, y, z], pressed) => {
        const device = headset[kind][side];
        device.position.set(x, y + 0.02, z);
        if (kind === 'hands') device.updatePinchValue(pressed ? 1 : 0);
        else device.updateButtonValue('squeeze', pressed ? 1 : 0);
      };
      window.put('left', [-0.3, 1.0, -0.3], false);
      window.put('right', [0.3, 1.0, -0.3], false);
    }, kind);
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app.session);
    await page.waitForTimeout(1200);
    // The left hand has the handle on its side, as the right one would.
    await ask(page, 'ride');
    await ask(page, 'scene', { metres: 233.5, stay: 1.95 });
    await ask(page, 'ride');
    await page.waitForTimeout(500);
    const stay = async () => (await ride(page)).stay2;
    const wind = (a, pressed) => page.evaluate(([a, pressed]) => window.put('left', [-0.325, 1.34 + 0.115 * Math.cos(a), -0.87 - 0.115 * Math.sin(a)], pressed), [a, pressed]);
    await wind(0, false);
    await page.waitForTimeout(250);
    await wind(0, true);
    await page.waitForTimeout(150);
    const from = Date.now();
    for (let a = 0; await stay() < 6.7 && Date.now() - from < 20_000; a += 0.22) { await wind(a, true); await page.waitForTimeout(20); }
    // By itself it would have waited 4.5 seconds before it so much as began.
    assert.ok(Date.now() - from < 9000, 'the box plays as fast as it is wound');
    await wind(0, false);

    // Then both hands out at the sides, all the way down.
    await ask(page, 'scene', { metres: 250 });
    await ask(page, 'ride');
    await page.evaluate(() => { window.put('left', [-0.62, 1.42, -0.35], false); window.put('right', [0.62, 1.42, -0.35], false); });
    await until(async () => (await ride(page)).at > 304, 'the run is over', 20000);
    const bits = (await ride(page)).rings.toString(2).replaceAll('0', '').length;
    assert.ok(bits >= 6, `${bits} rings`);
    await page.screenshot({ path: `dist/shots/red-line-rings-${kind}.png` });
    assert.deepEqual(errors, []);
  });
}

// Tap the host's final mix without connecting a second output. Record actual spatial playback and
// the song requests separately, so a dropped sound or a late second request cannot pass unnoticed.
async function listen(page) {
  await page.evaluate((A) => {
    const { x, audio } = window.app;
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to instanceof AudioDestinationNode && to.context instanceof AudioContext) {
        const ear = to.context.createAnalyser();
        ear.fftSize = 4096;
        connect.call(this, ear);
        const data = new Float32Array(ear.fftSize);
        window.level = () => { ear.getFloatTimeDomainData(data); return Math.max(...data.map(Math.abs)); };
      }
      return connect.call(this, to, ...rest);
    };
    window.heard = [];
    window.songs = [];
    const play = audio.play.bind(audio);
    audio.play = (...args) => {
      const ok = play(...args);
      if (ok) window.heard.push(x.loads.get(`${A.LOAD_SOUND} ${args[0]}`));
      return ok;
    };
    const frame = x.frame.bind(x);
    x.frame = (...args) => {
      const result = frame(...args);
      for (let i = 0; i < x.out[A.OUT_EVENTS]; i++) {
        const k = i * A.EVENT_STRIDE;
        if (x.events[k] === A.EVENT_SONG) window.songs.push([x.text(x.events[k + 1]), x.eventFloats[k + 5]]);
      }
      return result;
    };
    window.beat = () => x.input[A.IN_BEAT];
  }, { ...abi });
}

test('red-line: sound files decode with headroom, the conductor waits for a press and the lever resumes his line', async (t) => {
  const { page, errors, close } = await visit('red-line');
  t.after(close);
  await listen(page);
  const lengths = { 'last-train': 3.68, 'mind-the-drop': 3.53, 'still-breathing': 3.20, 'all-five': 3.77, 'under-the-line': 26, catch: 0.49, rack: 1.28, 'rose-bell': 5.84 };
  const mixes = await page.evaluate(async (files) => {
    const { RATE, loudness, peak } = await import('/host/audio/dsp.js');
    const ctx = new OfflineAudioContext(1, 1, RATE);
    const out = [];
    for (const name of files) {
      const response = await fetch(`sounds/${name}.mp3`);
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      const samples = buffer.getChannelData(0);
      out.push([name, buffer.duration, peak(samples), loudness(samples)]);
    }
    return out;
  }, Object.keys(lengths));
  for (const [file, seconds, peak, loud] of mixes) {
    assert.ok(Math.abs(seconds - lengths[file]) < 0.04, `${file} lasts ${seconds} s`);
    assert.ok(peak < 0.97 && loud > -25 && loud < -13, `${file} peaks at ${peak}, loudest 200 ms ${loud} LUFS`);
  }
  await ready(page);
  assert.deepEqual(await page.evaluate(() => [window.app.audio.running, window.heard, window.songs]), [false, [], []]);
  await page.mouse.click(...await onPage(page, RIDE));
  await page.waitForFunction(() => window.beat() > 0.2 && window.level() > 0.04);
  await ask(page, 'stop');
  await page.waitForFunction((no) => window.beat() === no, abi.NO_BEAT);
  const volume = (value) => page.evaluate(async ([key, value]) => (await import('/host/settings.js')).settings.choose(key, value), [abi.CHOICE_VOLUME, value]);
  await volume(0);
  await page.waitForFunction(() => window.level() < 0.0001);
  await ask(page, 'ride');
  await page.waitForFunction(() => window.beat() > 0.55);
  assert.ok(await page.evaluate(() => window.level() < 0.0001), 'master mute includes the conductor');
  await volume(0.8);
  await page.waitForFunction(() => window.level() > 0.03);
  const songs = await page.evaluate(() => window.songs);
  assert.deepEqual(songs.map(([s]) => s), ['sounds/last-train.mp3', 'sounds/last-train.mp3']);
  assert.ok(songs[0][1] === 0 && songs[1][1] > 0.1);
  await ask(page, 'scene', { metres: 363, stay: 2.4 });
  await page.waitForFunction(() => window.heard.includes('sounds/rose-bell.mp3'));
  await frames(page, 8);
  assert.equal(await page.evaluate(() => window.heard.filter((file) => file === 'sounds/rose-bell.mp3').length), 1);
  assert.deepEqual(errors, []);
});

test('red-line: sound settings on a phone survive a reload, a late warning cannot start in the next room', async (t) => {
  const { page, errors, close } = await visit('red-line', { viewport: { width: 390, height: 844 } });
  t.after(close);
  await ready(page);
  const cdp = await page.context().newCDPSession(page);
  await page.waitForTimeout(wait(600));
  const x = await page.evaluate((v) => 1.22 * 0.95 / window.app.x.input[v + 16] - 0.33, abi.IN_VIEWS);
  const tap = async (dx, y) => {
    const yaw = Math.atan2(-x, 1.22);
    const [a, b] = await onPage(page, [x + dx * Math.cos(yaw), y, -1.22 - dx * Math.sin(yaw)]);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a, y: b }] });
    await frames(page, 4);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await frames(page, 8);
  };
  await tap(0.125, 1.64);
  // The next screen ignores held fingers for its first 300 ms.
  await page.waitForTimeout(wait(400));
  for (const [y, mask] of [[1.835, 1], [1.73, 3], [1.625, 7], [1.52, 15], [1.52, 7]]) {
    await tap(0, y);
    assert.equal(await saved(page, 'quiet'), String(mask));
  }
  await listen(page);
  await tap(0, 1.41);
  await page.waitForTimeout(wait(400));
  assert.equal((await ride(page)).quiet, 7);
  await tap(0, 1.84);
  await until(async () => (await ride(page)).at > 6.5, 'a silent departure', wait(6000));
  assert.deepEqual(await page.evaluate(() => window.songs), []);
  assert.ok(await page.evaluate(() => !window.heard.some((name) => name?.startsWith('sounds/'))));
  await page.reload();
  await ready(page);
  await page.waitForTimeout(wait(600));
  assert.equal((await ride(page)).quiet, 7);
  await listen(page);
  await tap(0.125, 1.64);
  await page.waitForTimeout(wait(400));
  await tap(0, 1.73);
  assert.equal(await saved(page, 'quiet'), '5');
  await tap(0, 1.41);
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route('**/mind-the-drop.mp3', async (route) => { await waiting; await route.continue(); });
  await ask(page, 'scene', { metres: 222.43 });
  await ask(page, 'ride');
  await page.waitForFunction(() => window.songs.length === 1);
  await until(async () => (await ride(page)).at > 223.5, 'the warning deadline passed', wait(8000));
  const arrived = page.waitForResponse('**/mind-the-drop.mp3');
  release();
  await arrived;
  await page.waitForTimeout(450);
  assert.equal(await page.evaluate(() => window.beat()), abi.NO_BEAT);
  assert.deepEqual(await page.evaluate(() => window.songs), [['sounds/mind-the-drop.mp3', 0]]);
  assert.deepEqual(errors, []);
});

test('red-line: sound follows a headset menu, returning to the page and boarding another train', async (t) => {
  const { page, errors, close } = await visit('red-line', { headset: true });
  t.after(close);
  // The standalone game has no hall to prefetch when its headset menu opens.
  await page.locator('blood-xr').evaluate((el) => el.setAttribute('home', ''));
  await listen(page);
  await enter(page);
  await ask(page, 'scene', { metres: 106.95 });
  await ask(page, 'ride');
  await page.waitForFunction(() => window.beat() > 0.4 && window.level() > 0.005);
  await button(page, 'controllers.left', 1, 'menu');
  await page.waitForFunction(() => window.app.menu.open);
  await button(page, 'controllers.left', 0, 'menu');
  await frames(page, 6);
  const held = await page.evaluate(() => window.beat());
  await frames(page, 15);
  assert.equal(await page.evaluate(() => window.beat()), held);
  await page.evaluate(() => window.app.menu.show(false));
  await page.waitForFunction((before) => window.beat() > before + 0.2, held);
  await page.evaluate(() => window.app.session.end());
  await page.waitForFunction((before) => !window.app.session && window.beat() > before + 0.5, held);
  // Scrolling away from the player suspends the audio clock. Returning must not replay the cue.
  const player = page.locator('blood-xr');
  await player.evaluate((el) => { el.style.transform = 'translateY(130vh)'; });
  await page.waitForFunction(() => !window.app.audio.running);
  const offscreen = await page.evaluate(() => window.app.audio.now());
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.app.audio.now()), offscreen);
  await player.evaluate((el) => { el.style.transform = ''; });
  await page.waitForFunction((paused) => window.app.audio.now() > paused + 0.25, offscreen);
  await ask(page, 'scene', { metres: 400.95 });
  await page.waitForFunction(() => window.songs.length >= 2 && window.beat() > 0.2);
  await until(async () => (await ride(page)).home, 'the carriage returns', wait(10000));
  await ask(page, 'ride');
  await page.waitForFunction(() => window.songs.length >= 3 && window.beat() > 0.2);
  assert.deepEqual(await page.evaluate(() => window.songs), [['sounds/under-the-line.mp3', 0], ['sounds/still-breathing.mp3', 0], ['sounds/last-train.mp3', 0]]);
  assert.deepEqual(errors, []);
});
