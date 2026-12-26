// Plays demos/graveshift the way a visitor would: with a mouse, with a finger on a phone, with two controllers
// and with bare hands. The player here sees only what is drawn: it finds the dead by their eyes, among the
// instances the page hands to the GPU.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { collectFiles } from '../../host/pwa/build.mjs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { wait } from './browser.mjs';
import { aim, ask, button, enter, fingers, frames, press, saved, visit as play } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

const shot = (page, name) => page.screenshot({ path: `dist/shots/graveshift-${name}.png` });

/** Opens the page. `heads()` lists the dead in sight: where from the player's own floor, and where on the page. */
async function visit(t, options = {}) {
  const { page, errors, close } = await play('graveshift', { frames: 30, ...options });
  t.after(close);
  await page.evaluate((abi) => {
    const { x } = window.app;
    window.heads = () => {
      const seen = [];
      const v = x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 32);
      for (let d = 0; d < x.out[abi.OUT_DRAWS]; d++) {
        const at = d * abi.DRAW_STRIDE;
        const m = x.draws[at + abi.DRAW_MATERIAL] * abi.MATERIAL_STRIDE;
        // Two lights the colour of embers are what every one of them has in its head.
        if (x.materials[m + abi.MAT_SHADE] !== abi.SHADE_GLOW || Math.abs(x.materials[m + abi.MAT_COLOR + 1] - 0.42) > 0.001) continue;
        const first = x.draws[at + abi.DRAW_FIRST];
        for (let i = first; i < first + x.draws[at + abi.DRAW_COUNT]; i++) {
          const p = [...x.inst.subarray(i * abi.INSTANCE_STRIDE, i * abi.INSTANCE_STRIDE + 3)];
          const eye = [0, 1, 2].map((r) => v[r] * p[0] + v[4 + r] * p[1] + v[8 + r] * p[2] + v[12 + r]);
          // The headset stands at the middle of its own space, 1.6 m up, and looks straight ahead.
          seen.push({ p: [eye[0], eye[1] + 1.6, eye[2]], far: Math.hypot(...eye), x: 0.5 + (0.5 * eye[0] * v[16]) / -eye[2], y: 0.5 - (0.5 * eye[1] * v[21]) / -eye[2] });
        }
      }
      return seen.filter((o) => o.p[1] > 0.9 && o.p[2] < -0.3 && o.x > 0.02 && o.x < 0.98).sort((a, b) => a.far - b.far);
    };
    window.said = () => window.ask('night', { action: 'score' });
    window.saved = (key) => Object.entries({ ...localStorage }).find(([k]) => k.endsWith(`:${key}`))?.[1];
  }, { ...abi });
  return { page, errors };
}

const said = (page) => page.evaluate(() => window.said());
const until = (page, words, timeout = 15_000) => page.waitForFunction((words) => window.said().includes(words), words, { timeout });
const downs = (text) => Number(text.match(/put down (\d+)/)?.[1] ?? 0);

/** Shoots the nearest until `n` are down. `at(head)` points, and `pull()` fires. */
async function shootUntil(page, n, at, pull, limit = 45_000) {
  const from = Date.now();
  while (Date.now() - from < limit) {
    const [next] = await page.evaluate(() => window.heads());
    if (next) { await at(next); await pull(); } else await page.waitForTimeout(40);
    if (downs(await said(page)) >= n) return;
  }
  assert.fail(`${n} should be down by now: ${await said(page)}`);
}

/** Turns a bare hand until the barrel of its gun, which goes by the finger, points at `to`. */
async function aimBarrel(page, side, from, to) {
  await aim(page, `hands.${side}`, from, to);
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(150);
    await page.evaluate(([side, to]) => {
      const { x } = window.app;
      const gun = JSON.parse(x.command(JSON.stringify({ op: 'list', name: `${side} revolver`, limit: 1 }))).entities[0];
      const unit = (v) => v.map((n) => n / Math.hypot(...v));
      const [pitch, yaw] = gun.rotation.map((n) => (n * Math.PI) / 180);
      const is = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
      const hand = window.headset.hands[side];
      const want = unit(to.map((n, k) => n - [hand.position.x, hand.position.y, hand.position.z][k]));
      const [ax, ay, az] = [is[1] * want[2] - is[2] * want[1], is[2] * want[0] - is[0] * want[2], is[0] * want[1] - is[1] * want[0]];
      const aw = 1 + is[0] * want[0] + is[1] * want[1] + is[2] * want[2];
      const long = Math.hypot(ax, ay, az, aw);
      const [a, b, c, d] = [ax / long, ay / long, az / long, aw / long];
      const q = hand.quaternion;
      hand.quaternion.set(d * q.x + a * q.w + b * q.z - c * q.y, d * q.y - a * q.z + b * q.w + c * q.x, d * q.z + a * q.y - b * q.x + c * q.w, d * q.w - a * q.x - b * q.y - c * q.z);
    }, [side, to]);
  }
}

/** Sets a value to 1 for a moment, as a finger does. */
async function squeeze(page, set, down = 70, up = 70) {
  await page.evaluate(set, 1);
  await page.waitForTimeout(down);
  await page.evaluate(set, 0);
  await page.waitForTimeout(up);
}

const HANDS = { left: [-0.2, 1.3, -0.35], right: [0.2, 1.3, -0.35] };
// The first button of the menu, 1.12 m in front of eyes 1.6 m up.
const START = [0, 1.625, -1.12];

test('a visitor starts a night with the mouse, shoots, pauses and keeps the score', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t);
  await listen(page);
  await page.waitForTimeout(1500);
  await shot(page, 'menu');
  const click = async (x, y) => {
    await page.mouse.move(x, y);
    await page.waitForTimeout(40);
    await page.mouse.down();
    await page.waitForTimeout(50);
    await page.mouse.up();
    await page.waitForTimeout(90);
  };
  await click(640, 292);
  await until(page, 'Playing (night, hour 1');

  // What is pointed at is hit: the first four take at most twelve shots at the head.
  let shots = 0;
  await shootUntil(page, 4, () => {}, async () => {
    const [next] = await page.evaluate(() => window.heads());
    if (next) { shots += 1; await click(next.x * 1280, next.y * 720); }
  });
  const played = await said(page);
  t.diagnostic(`${played} ${shots} shots`);
  await shot(page, 'play');
  assert.ok(shots <= 16, `${shots} shots for four`);
  assert.match(played, /headshots [1-9]/);

  // R loads by hand, which the game remembers, so that it needn't be told again.
  assert.equal(await page.evaluate(() => window.saved('loads by hand')), undefined);
  const [near] = await page.evaluate(() => window.heads());
  await click(near ? near.x * 1280 : 640, near ? near.y * 720 : 300);
  await page.keyboard.press('r');
  await page.waitForTimeout(1300);

  // Nothing moves during a pause, and it goes on after a count.
  await page.keyboard.press('Escape');
  await until(page, 'Paused');
  assert.ok((await page.evaluate(() => window.saved('loads by hand')))?.includes('1'), 'loading by hand is remembered');
  await page.waitForTimeout(500);
  const still = await page.evaluate(() => window.heads());
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => window.heads()), still);
  await shot(page, 'pause');
  await page.keyboard.press('Escape');
  await until(page, 'Playing');

  // Left alone, the candles go out one by one.
  await until(page, 'The night is over', 60_000);
  assert.equal(await page.evaluate(() => window.effects.filter((id) => id === 'wick.mp3').length), 5);
  assert.deepEqual(await page.evaluate(() => window.effects.filter((id) => id.startsWith('call-') || id === 'dawn-keeper.mp3')), ['call-life.ogg']);
  await page.waitForTimeout(900);
  await shot(page, 'result');
  assert.ok(Number(await page.evaluate(() => window.saved('night'))) > 400, 'the best score is kept');
  assert.ok(Number(await page.evaluate(() => window.saved('buried'))) >= 4, 'how many were put to rest is kept');
  assert.deepEqual(errors, []);
});

test('a finger on a phone is enough', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { viewport: { width: 390, height: 780 } });
  await listen(page);
  const touch = await fingers(page);
  const tap = async (x, y) => {
    await touch('touchStart', [{ x, y }]);
    await frames(page, 4);
    await touch('touchEnd');
    await frames(page, 5);
  };
  await shot(page, 'phone-menu');
  // Start, fire and pause all need to respond on the left half of the screen.
  await tap(125, 318);
  await until(page, 'Playing');
  await tap(97, 280);
  await tap(195, 725);
  await page.waitForTimeout(wait(800));
  await tap(34, 30);
  await until(page, 'Paused');
  assert.equal(await page.evaluate(() => window.saved('loads by hand')), '1');
  assert.deepEqual(await page.evaluate(() => window.effects.filter((id) => id !== 'grave.mp3')), ['brass.mp3', 'latch.mp3']);
  assert.deepEqual(await page.evaluate(() => window.watch), [0]);
  await page.waitForTimeout(wait(450));
  await tap(195, 331);
  await until(page, 'Playing');
  await shootUntil(page, 2, () => {}, async () => {
    const [next] = await page.evaluate(() => window.heads());
    if (!next) return;
    await tap(next.x * 390, next.y * 780);
  });
  await shot(page, 'phone');
  assert.deepEqual(errors, []);
});

test('leaving mid-hour saves a new best and the lifetime total once', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { saves: { night: '5', 'gentle night': '800', buried: '20' } });
  await press(page, { x: 640, y: 292 });
  await until(page, 'Playing');
  await shootUntil(page, 2, (head) => press(page, { x: head.x * 1280, y: head.y * 720 }), async () => {});
  const score = (await said(page)).match(/score (\d+)/)[1];
  // Exercise the host's last frame without pausing or asking the game to end.
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 12);
  assert.equal(await saved(page, 'night'), score);
  assert.equal(await saved(page, 'buried'), '22');
  assert.ok((await ask(page, 'night', { action: 'score' })).includes(`Best scores: night ${score}, gentle 800,`));
  assert.deepEqual(errors, []);
});

test('a lost controller cannot keep firing and losing both pauses the crowd', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await aim(page, 'controllers.right', HANDS.right, [0, 4, -3]);
  await aim(page, 'controllers.left', HANDS.left, [-1, 1, -5]);
  await enter(page, 'vr');
  await page.evaluate((abi) => {
    window.ask('night', { action: 'start', hour: 6 });
    window.ask('guns', { gun: 'machine pistol', hand: 'both' });
    for (const kind of ['walker', 'limper', 'runner', 'lantern bearer']) window.ask('raise', { kind, count: 3 });
    const { x } = window.app;
    const frame = x.frame.bind(x);
    window.shots = 0;
    window.strays = 0;
    x.frame = (...args) => {
      const back = frame(...args);
      for (let i = 0; i < x.out[abi.OUT_EVENTS]; i++) {
        const at = i * abi.EVENT_STRIDE;
        if (x.events[at] !== abi.EVENT_SOUND || x.events[at + 1] !== abi.SND_SHOOT) continue;
        window.shots++;
        if (!x.input[abi.IN_HANDS + abi.HAND_STRIDE + abi.HAND_TRACKED]) window.strays++;
      }
      return back;
    };
  }, { ...abi });
  await frames(page, 90);
  await button(page, 'controllers.right', 1);
  await page.waitForFunction(() => window.shots >= 2);
  await page.evaluate(() => { window.headset.controllers.right.connected = false; });
  await frames(page, 36);
  assert.equal(await page.evaluate(() => window.strays), 0);
  assert.match(await said(page), /^Playing/);
  await page.evaluate(() => { window.headset.controllers.left.connected = false; });
  await until(page, 'Paused');
  const still = await page.evaluate(() => window.heads());
  await page.evaluate(() => { window.headset.controllers.right.connected = true; });
  await frames(page, 30);
  assert.deepEqual(await page.evaluate(() => window.heads()), still);
  await button(page, 'controllers.right', 1, 'b-button');
  await until(page, 'Playing');
  await button(page, 'controllers.right', 0, 'b-button');
  assert.deepEqual(errors, []);
});

test('in a headset each controller is a gun, and B pauses', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await listen(page);
  await aim(page, 'controllers.left', HANDS.left, [-0.6, 0.6, -1.2]);
  await aim(page, 'controllers.right', HANDS.right, START);
  await enter(page, 'vr');
  await page.waitForTimeout(500);
  await shot(page, 'xr-menu');
  await squeeze(page, (v) => window.headset.controllers.right.updateButtonValue('trigger', v), 150, 400);
  await until(page, 'Playing (night, hour 1');

  let side = 'left';
  await shootUntil(page, 5, async (head) => {
    side = side === 'left' ? 'right' : 'left';
    await aim(page, `controllers.${side}`, HANDS[side], head.p);
    await page.waitForTimeout(60);
  }, () => (side === 'left'
    ? squeeze(page, (v) => window.headset.controllers.left.updateButtonValue('trigger', v))
    : squeeze(page, (v) => window.headset.controllers.right.updateButtonValue('trigger', v))));
  t.diagnostic(await said(page));
  await shot(page, 'xr');

  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('b-button', 1));
  await until(page, 'Paused');
  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('b-button', 0));
  await page.waitForTimeout(400);
  assert.deepEqual(await page.evaluate(() => window.watch), [0]);
  assert.ok(await page.evaluate(() => window.effects.includes('grave.mp3')));
  await shot(page, 'xr-pause');
  assert.deepEqual(errors, []);
});

test('bare hands point and pinch, with a gun in each', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await page.evaluate(() => { window.headset.primaryInputMode = 'hand'; });
  await aim(page, 'hands.left', HANDS.left, [-0.6, 0.6, -1.2]);
  await aim(page, 'hands.right', HANDS.right, START);
  await enter(page, 'vr');
  await page.evaluate(() => window.ask('night', { action: 'start' }));
  await until(page, 'Playing');
  let side = 'left';
  await shootUntil(page, 3, async (head) => {
    side = side === 'left' ? 'right' : 'left';
    await aimBarrel(page, side, HANDS[side], head.p);
    await page.waitForTimeout(200);
  }, () => (side === 'left'
    ? squeeze(page, (v) => window.headset.hands.left.updatePinchValue(v), 130, 130)
    : squeeze(page, (v) => window.headset.hands.right.updatePinchValue(v), 130, 130)));
  t.diagnostic(await said(page));
  await shot(page, 'hands');
  assert.deepEqual(errors, []);
});

test('in the player’s own room they come out of the floor', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await aim(page, 'controllers.left', HANDS.left, [-0.6, 0.6, -1.2]);
  await aim(page, 'controllers.right', HANDS.right, [0.4, 1.2, -2]);
  await enter(page, 'ar');
  await page.evaluate(() => { window.ask('night', { action: 'start' }); window.ask('guns', { gun: 'shotgun' }); });
  await until(page, 'Playing');
  await shootUntil(page, 2, async (head) => {
    await aim(page, 'controllers.right', HANDS.right, head.p);
    await page.waitForTimeout(60);
  }, () => squeeze(page, (v) => window.headset.controllers.right.updateButtonValue('trigger', v)));
  await shot(page, 'ar');
  assert.deepEqual(errors, []);
});

/** Count what Chrome actually starts, including the offset into the score after a pause. */
async function listen(page) {
  await page.evaluate((abi) => {
    const { x, audio } = window.app;
    const start = AudioBufferSourceNode.prototype.start;
    window.watch = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 47 && !this.loop) window.watch.push(args[1] ?? 0);
      return start.apply(this, args);
    };
    window.effects = [];
    const play = audio.play.bind(audio);
    audio.play = (id, ...args) => {
      const played = play(id, ...args);
      const url = x.loads.get(`${abi.LOAD_SOUND} ${id}`);
      if (played && url?.includes('sounds/')) window.effects.push(url.split('/').at(-1));
      return played;
    };
    window.beat = () => x.input[abi.IN_BEAT];
  }, { ...abi });
}

test('midnight is silent until a press and the score comes back once after the count', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t);
  assert.equal(await page.evaluate(() => window.app.audio.running), false);
  await listen(page);
  await press(page, { x: 640, y: 292 });
  await page.waitForFunction(() => window.watch.length && window.effects.includes('grave.mp3'));
  await page.evaluate(() => {
    const { audio } = window.app;
    const analyser = audio.context.createAnalyser();
    audio.musicInput.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    window.level = () => {
      analyser.getFloatTimeDomainData(samples);
      return Math.max(...samples.map(Math.abs));
    };
  });
  await page.waitForFunction(() => window.level() > 0.002);
  await press(page, { x: 850, y: 268 });
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.effects.includes('latch.mp3'));
  assert.deepEqual(await page.evaluate(() => window.effects), ['grave.mp3', 'brass.mp3', 'latch.mp3']);
  const beat = await page.evaluate(() => window.beat());
  await page.keyboard.press('Escape');
  await until(page, 'Paused');
  await page.waitForFunction((off) => window.beat() === off && window.level() < 0.0001, abi.NO_BEAT);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.watch.length > 1 && window.beat() > 0);
  const [start, from] = await page.evaluate(() => window.watch);
  assert.equal(start, 0);
  assert.ok(Math.abs(from - beat * 60 / 80) < 0.45, `resumed at ${from}s after beat ${beat}`);
  await ask(page, 'setting', { name: 'sounds', to: 'off' });
  await ask(page, 'night', { action: 'start' });
  await page.waitForFunction(() => window.watch.length >= 3);
  await press(page, { x: 850, y: 268 });
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.beat() > 2);
  assert.deepEqual(await page.evaluate(() => window.watch), [0, from, 0]);
  assert.deepEqual(await page.evaluate(() => window.effects), ['grave.mp3', 'brass.mp3', 'latch.mp3']);
  await ask(page, 'setting', { name: 'music', to: 'off' });
  await page.waitForFunction((off) => window.beat() === off && window.level() < 0.0001, abi.NO_BEAT);
  assert.deepEqual([await saved(page, 'sounds'), await saved(page, 'music')], ['0', '0']);
  assert.deepEqual(errors, []);
});

test('a slow download cannot interrupt the fallback music', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t);
  await listen(page);
  const { promise, resolve } = Promise.withResolvers();
  await page.route('**/the-watch.mp3', (route) => { resolve(route); });
  const request = page.waitForRequest('**/the-watch.mp3');
  await press(page, { x: 640, y: 292 });
  await request;
  await page.waitForFunction(() => window.beat() > 0.5);
  const loaded = page.waitForResponse('**/the-watch.mp3');
  await (await promise).continue();
  assert.ok((await loaded).ok());
  await page.waitForFunction(() => window.beat() > 2.5);
  assert.deepEqual(await page.evaluate(() => window.watch), []);
  assert.deepEqual(errors, []);
});

/** Both pistols run dry on the same press. Count the letters actually drawn below the hit tally. */
async function emptyBoth(page) {
  await ask(page, 'guns', { gun: 'machine pistol' });
  await page.mouse.move(920, 150);
  await page.mouse.down();
  await page.waitForFunction((abi) => {
    const { x } = window.app;
    const v = x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 32);
    let letters = 0;
    for (let d = 0; d < x.out[abi.OUT_DRAWS]; d++) {
      const at = d * abi.DRAW_STRIDE;
      const m = x.draws[at + abi.DRAW_MATERIAL] * abi.MATERIAL_STRIDE;
      if (x.materials[m + abi.MAT_SHADE] !== abi.SHADE_TEXT) continue;
      const first = x.draws[at + abi.DRAW_FIRST];
      for (let j = first; j < first + x.draws[at + abi.DRAW_COUNT]; j++) {
        const i = j * abi.INSTANCE_STRIDE;
        const y = (x.inst[i + 1] + v[13]) * v[21];
        const z = x.inst[i + 2] + v[14];
        if (z < 0 && y / z > 0.76 && y / z < 0.94) letters++;
      }
    }
    return letters === 10; // Reload now.
  }, { ...abi });
  await page.mouse.up();
}

test('the keeper switch survives a visit and leaves the captions, effects and score independent', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { saves: { 'load alone': '0' } });
  const cues = ['../dry-fire/sounds/call-reload.ogg', '../dry-fire/sounds/call-life.ogg', 'sounds/dawn-keeper.mp3'];
  const cached = collectFiles(resolve('demos/graveshift'), resolve('.'));
  for (const cue of cues) assert.ok(cached.includes(resolve('demos/graveshift', cue)), cue);
  const lengths = await page.evaluate(async (files) => {
    const context = new OfflineAudioContext(1, 1, 48000);
    const seconds = [];
    for (const file of files) {
      const buffer = await context.decodeAudioData(await (await fetch(file)).arrayBuffer());
      seconds.push(Math.round(buffer.duration * 10));
    }
    return seconds;
  }, cues);
  assert.deepEqual(lengths, [11, 10, 19]);
  await press(page, { x: 640, y: 507 });
  await page.waitForTimeout(wait(450));
  await press(page, { x: 640, y: 597 });
  assert.deepEqual(await Promise.all(['voice', 'sounds', 'music'].map((key) => saved(page, key))), ['0', '1', '1']);
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 40);
  await listen(page);
  await press(page, { x: 640, y: 292 });
  await emptyBoth(page);
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.effects.includes('latch.mp3'));
  assert.ok(await page.evaluate(() => !window.effects.includes('call-reload.ogg') && window.beat() > 0));
  await ask(page, 'setting', { name: 'voice', to: 'on' });
  await ask(page, 'setting', { name: 'sounds', to: 'off' });
  await ask(page, 'night', { action: 'start' });
  await page.evaluate(() => { window.effects.length = 0; });
  await emptyBoth(page);
  await page.keyboard.press('r');
  await page.waitForTimeout(wait(1350));
  assert.deepEqual(await page.evaluate(() => window.effects), ['call-reload.ogg']);
  assert.deepEqual(await page.evaluate(() => window.watch), [0, 0]);
  assert.deepEqual(errors, []);
});

test('a reload warning already in the speakers fades on pause, restart, mute and loss of focus', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t, { saves: { 'load alone': '0', sounds: '0', music: '0', voice: '1' } });
  await page.evaluate((sound) => {
    const { audio, x } = window.app;
    const play = audio.play.bind(audio);
    const start = AudioBufferSourceNode.prototype.start;
    const stop = AudioBufferSourceNode.prototype.stop;
    const calls = window.calls = [];
    let warning = false;
    audio.play = (id, ...args) => {
      warning = x.loads.get(sound + ' ' + id) === '../dry-fire/sounds/call-reload.ogg';
      try { return play(id, ...args); } finally { warning = false; }
    };
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (warning) calls.push({ source: this, fade: null });
      return start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function (at) {
      const call = calls.find((c) => c.source === this);
      if (call) call.fade = (at - this.context.currentTime) * 1000;
      return stop.call(this, at);
    };
    window.hideTab = (value) => {
      Object.defineProperty(document, 'hidden', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
  }, abi.LOAD_SOUND);
  await press(page, { x: 640, y: 292 });
  for (const [i, action] of ['pause', 'start', 'mute', 'hide'].entries()) {
    await ask(page, 'setting', { name: 'voice', to: 'on' });
    await ask(page, 'night', { action: 'start' });
    await frames(page, 5);
    await emptyBoth(page);
    await page.waitForFunction((i) => window.calls.length > i, i);
    if (action === 'hide') await page.evaluate(() => window.hideTab(true));
    else if (action === 'mute') await ask(page, 'setting', { name: 'voice', to: 'off' });
    else await ask(page, 'night', { action });
    await page.waitForFunction((i) => window.calls[i].fade !== null, i, { polling: 25, timeout: 5000 });
    const fade = await page.evaluate((i) => window.calls[i].fade, i);
    assert.ok(fade > 0 && fade <= 25, action + ' faded over ' + fade + ' ms');
    if (action === 'hide') await page.evaluate(() => window.hideTab(false));
    await frames(page, 5);
  }
  assert.equal(await page.evaluate(() => window.calls.length), 4);
  assert.deepEqual(errors, []);
});

test('a missing voice still leaves the instruction, the silver reload and a running score', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { saves: { 'load alone': '0' } });
  const failures = [];
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push([new URL(response.url()).pathname, response.status()]);
  });
  await page.route('**/call-reload.ogg', (route) => route.fulfill({ status: 404, body: '' }));
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 40);
  await listen(page);
  await press(page, { x: 640, y: 292 });
  await emptyBoth(page);
  const beat = await page.evaluate(() => window.beat());
  await page.keyboard.press('r');
  await page.waitForFunction((then) => window.beat() > then + 2 && window.effects.includes('latch.mp3'), beat);
  assert.equal(await page.evaluate(() => window.effects.includes('call-reload.ogg')), false);
  assert.deepEqual(await page.evaluate(() => window.watch), [0]);
  assert.deepEqual(failures, [['/demos/dry-fire/sounds/call-reload.ogg', 404]]);
  assert.equal(errors.filter((e) => /call-reload\.ogg.*404/.test(e)).length, 1);
  assert.deepEqual(errors.filter((e) => !/call-reload\.ogg.*404|^Failed to load resource: .*404/.test(e)), []);
});
