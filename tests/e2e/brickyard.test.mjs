// Plays demos/brickyard with the mouse, by touch and in an emulated headset.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { wait } from './browser.mjs';
import { drag, enter, fingers, frames, onPage as placeOnPage, press, visit } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

// The middle of the board, on a page and for eyes at 1.6 m.
const PAGE = [0, 0.92, -0.70];
const HERE = [0, 0.94, -0.70];
const BUTTON = [0.495, 0.02, 0.215];
/** Where the trays have a 2x2 brick, and a place on the castle's pond for it. */
const TRAY = [-0.1755, 0.022, 0.306];
const POND = [0.168, 0.008, 0.144];
/** Where the trays have a 3x2 brick, and the two places in the castle's heart that wait for one. */
const HEART_TRAY = [-0.117, 0.022, 0.306];
const HEART = [[-0.036, 0.18, 0], [0.036, 0.18, 0]];
const WHOLE = /(?=.*(^| )4,0,\d,13,21,9( |;|$))(?=.*(^| )4,0,\d,16,21,9( |;|$))(?=.*(^| )12,0,\d,13,24,9( |;|$))/;
const PUT = /(^| )3,0,\d,22,1,15( |;|$)/;

/** Waits until the castle has built itself. */
async function settled(page) {
  await page.waitForFunction(() => window.app?.frames > 5);
  await page.waitForTimeout(2200);
}

/** Where a point of the table is on the page. */
const onPage = (page, [x, y, z], at = PAGE) => placeOnPage(page, [x + at[0], y + at[1], z + at[2]]);

const saved = (page, key) => page.evaluate((k) => localStorage[Object.keys(localStorage).find((name) => name.endsWith(`brickyard.wasm:${k}`))] ?? '', key);
const until = (page, key, what) => page.waitForFunction(([k, source]) => {
  const name = Object.keys(localStorage).find((n) => n.endsWith(`brickyard.wasm:${k}`));
  return name && new RegExp(source).test(localStorage[name]);
}, [key, what.source], { timeout: 15000 });

// Count only what the browser really played. A dropped or undecoded sound doesn't count.
const listen = (page) => page.evaluate(({ LOAD_SOUND, EVENT_SONG, EVENT_STRIDE, OUT_EVENTS }) => {
  const { x, audio } = window.app;
  const play = audio.play.bind(audio);
  const frame = x.frame.bind(x);
  window.heard = { songs: [], cues: [] };
  audio.play = (id, ...args) => {
    const ok = play(id, ...args);
    if (ok) heard.cues.push(x.loads.get(`${LOAD_SOUND} ${id}`)?.slice(0, 48) ?? id);
    return ok;
  };
  x.frame = (...args) => {
    const result = frame(...args);
    for (let i = 0; i < x.out[OUT_EVENTS] * EVENT_STRIDE; i += EVENT_STRIDE) {
      if (x.events[i] === EVENT_SONG) heard.songs.push([x.text(x.events[i + 1]), x.eventFloats[i + 2]]);
    }
    return result;
  };
}, { ...abi });

const beat = (page) => page.evaluate((i) => app.x.input[i], abi.IN_BEAT);

test('sound: all files decode, the saved switches work and the master silences the actual mix', async (t) => {
  const { page, errors, close } = await visit('brickyard', { saves: { mix: '0' } });
  t.after(close);
  await listen(page);
  // A tap on the host's output, after its limiter. No extra connection to the speaker.
  await page.evaluate(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...args) {
      if (dest === this.context.destination) {
        AudioNode.prototype.connect = connect;
        const meter = new AnalyserNode(this.context, { fftSize: 4096 });
        const data = new Float32Array(meter.fftSize);
        connect.call(this, meter);
        window.level = () => {
          meter.getFloatTimeDomainData(data);
          return data.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
        };
      }
      return connect.call(this, dest, ...args);
    };
  });
  assert.equal(await page.evaluate(() => app.audio.running), false);
  assert.equal(await beat(page), abi.NO_BEAT);
  await press(page, { x: 112, y: 89 });
  await press(page, { x: 52, y: 140 });
  await press(page, { x: 65, y: 226 });
  assert.deepEqual(await page.evaluate(() => heard), { songs: [], cues: [] });
  await press(page, { x: 90, y: 263 });
  await until(page, 'mix', /^1$/);
  await page.waitForFunction((i) => app.x.input[i] > 0 && window.level?.() > 0.005, abi.IN_BEAT);
  const master = (v) => page.evaluate(async ([key, value]) => (await import('/host/settings.js')).settings.choose(key, value), [abi.CHOICE_VOLUME, v]);
  await master(0);
  await page.waitForFunction(() => level() < 0.00001);
  await master(0.5);
  await page.waitForFunction(() => level() > 0.005);
  assert.deepEqual(await page.evaluate(() => heard.songs), [['sounds/brick-by-brick.mp3', 112]]);
  const files = await page.evaluate(async () => {
    const { RATE, peak, loudness } = await import('/host/audio/dsp.js');
    const ctx = new OfflineAudioContext(2, 1, RATE);
    const urls = [...app.x.loads.values()].filter((url) => url.startsWith('sounds/'));
    const all = [];
    for (const url of urls.concat(heard.songs[0][0])) {
      const res = await fetch(url);
      const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
      const samples = buffer.getChannelData(0);
      all.push({ url, length: buffer.duration, peak: peak(samples), db: loudness(samples) });
    }
    return all;
  });
  assert.deepEqual(files.map((f) => f.url).sort(), readdirSync('demos/brickyard/sounds').sort().map((file) => 'sounds/' + file));
  for (const f of files) {
    assert.ok(f.peak > 0.05 && f.peak < 0.99 && f.db > -30 && f.db < -9, JSON.stringify(f));
    if (f.url.endsWith('.mp3') && f !== files.at(-1)) assert.ok(f.length < 2.1 && f.db > -19 && f.db < -14, JSON.stringify(f));
  }
  assert.ok(files.at(-1).length > 50);
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 25);
  await listen(page);
  assert.equal(await beat(page), abi.NO_BEAT);
  await press(page, { x: 65, y: 226 });
  await page.waitForFunction((i) => app.x.input[i] > 0, abi.IN_BEAT);
  assert.deepEqual(await page.evaluate(() => heard.cues), []);
  await press(page, { x: 90, y: 263 });
  await until(page, 'mix', /^0$/);
  await page.waitForFunction(([i, none]) => app.x.input[i] === none, [abi.IN_BEAT, abi.NO_BEAT]);
  assert.deepEqual(errors, []);
});

/** What the world asks to have drawn for each eye. */
const light = async (page) => {
  const s = await page.evaluate(([draws, triangles]) => ({ draws: window.app.x.out[draws], triangles: window.app.x.out[triangles], both: { ...window.app.renderer.stats } }), [abi.OUT_DRAWS, abi.OUT_TRIANGLES]);
  assert.ok(s.draws < 150 && s.triangles < 300000, JSON.stringify(s));
  return s;
};

test('with a mouse: a brick snaps on, is there again next time, and cannons bring it all down', async (t) => {
  const { page, errors, close } = await visit('brickyard');
  t.after(close);
  await settled(page);
  await page.screenshot({ path: 'dist/shots/brickyard-flat.png' });
  await light(page);
  const a = await onPage(page, TRAY);
  const b = await onPage(page, POND);
  await page.mouse.move(a.x, a.y);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: 'dist/shots/brickyard-ghost.png' });
  await page.mouse.up();
  await until(page, 'build', PUT);

  // Into the castle and out again, with the panel's red button.
  const table = await light(page);
  await press(page, { x: 84, y: 227 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'dist/shots/brickyard-inside.png' });
  const inside = await light(page);
  assert.ok(inside.draws < table.draws - 15, `there are no trays inside: ${JSON.stringify([table, inside])}`);

  await page.reload();
  await settled(page);
  // The brick is really there: another one dropped at the same place lands on top of it.
  await page.mouse.move(a.x, a.y);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y - 12, { steps: 12 });
  await page.waitForTimeout(350);
  await page.mouse.up();
  await until(page, 'build', /(^| )3,0,\d,\d+,4,\d+( |;|$)/);
  assert.match(await saved(page, 'build'), PUT);
  const intact = await saved(page, 'build');
  await press(page, await onPage(page, BUTTON));
  await page.waitForTimeout(250);
  for (const [x, y] of [[-0.2, 0.05], [0.24, 0.05], [0, 0.05], [-0.1, 0.05], [0.1, 0.05], [-0.2, 0.02], [0.24, 0.02], [-0.05, 0.03], [0.05, 0.02], [0.12, 0.02], [-0.12, 0.02], [0, 0.02], [0.2, 0.02], [-0.16, 0.02]]) {
    await press(page, await onPage(page, [x, y, 0.02]));
    if (x === 0 && y === 0.05) await page.screenshot({ path: 'dist/shots/brickyard-cannons.png' });
  }
  await until(page, 'best1', /^\d+$/);
  await light(page);
  await page.screenshot({ path: 'dist/shots/brickyard-down.png' });
  await press(page, await onPage(page, BUTTON));
  await page.waitForTimeout(3800);
  await page.screenshot({ path: 'dist/shots/brickyard-rewound.png' });
  assert.equal(await saved(page, 'build'), intact, 'a demolition changes nothing that was built');
  // After rewind a ball may reuse the physics slot of a brick. Hit a tower again, keep the
  // partial collapse and take it back. A restarted world would have lost the demolition.
  await press(page, await onPage(page, [-0.21, 0.06, 0]));
  await frames(page, 24);
  await press(page, { x: 145, y: 226 });
  await until(page, 'build', /; loose /);
  await press(page, { x: 51, y: 190 });
  await until(page, 'build', new RegExp(`^${intact}$`));
  assert.deepEqual(errors, []);
});

test('a quarter turn beside a wall and on two floors saves just the bricks set down', async (t) => {
  let build = 'board 5,1,0,10,0,8 5,2,0,14,0,8';
  const { page, errors, close } = await visit('brickyard', { saves: { build } });
  t.after(close);
  await settled(page);
  const tray = await onPage(page, HEART_TRAY);
  for (const [x, y] of [[18, 0], [12, 3], [12, 6]]) {
    // The centre of the 2 by 3 footprint on its supporting surface.
    const at = await onPage(page, [(x + 1 - 16) * 0.024, y * 0.008, -0.012]);
    await page.mouse.move(tray.x, tray.y);
    await frames(page, 3);
    await page.mouse.down();
    await frames(page, 3);
    await page.mouse.move(at.x, at.y, { steps: 8 });
    await page.keyboard.down('r');
    await frames(page, 5);
    await page.keyboard.up('r');
    await frames(page, 12);
    await page.mouse.up();
    await page.mouse.move(tray.x, tray.y);
    build += ` 4,0,1,${x},${y},8`;
    await until(page, 'build', new RegExp(`^${build}$`));
  }
  await press(page, tray);
  await frames(page, 8);
  await page.reload();
  await settled(page);
  assert.equal(await saved(page, 'build'), build);
  assert.deepEqual(errors, []);
});

test('a half-built Heart survives reload and a full-size visit, then Keep can be undone', async (t) => {
  const build = 'board 5,1,0,10,0,8 5,2,0,14,0,8';
  const { page, errors, close } = await visit('brickyard', { saves: { build } });
  t.after(close);
  const step = () => press(page, { x: 65, y: 226 });
  await press(page, { x: 112, y: 89 });
  await press(page, { x: 52, y: 140 });
  for (let i = 0; i < 3; i++) await step();
  const part = /^board 10,13,0,14,0,8 3,1,0,15,1,9 14,0,1,16,4,9 14,0,3,14,4,9$/;
  await until(page, 'draft0', part);
  const elapsed = Number(await saved(page, 'time0'));
  assert.ok(elapsed > 0);
  assert.equal(await saved(page, 'build'), build);
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 35);
  // A step can add several bricks. Undo takes just that step back.
  await step();
  await until(page, 'draft0', /^board( [^ ]+){7}$/);
  await press(page, { x: 145, y: 226 });
  await until(page, 'draft0', part);
  assert.ok(Number(await saved(page, 'time0')) > elapsed);
  for (let i = 0; i < 6; i++) await step();
  await until(page, 'stars', /^10{14}$/);
  await until(page, 'draft0', /^board( [^ ]+){20}$/);
  const complete = await saved(page, 'draft0');
  const table = await light(page);
  // The completed plan offers a visit at full scale in place of the placement button.
  await step();
  await frames(page, 48);
  const inside = await light(page);
  assert.ok(inside.draws < table.draws - 15, JSON.stringify({ inside, table }));
  assert.equal(await saved(page, 'build'), build);
  await step();
  await frames(page, 48);
  await press(page, { x: 225, y: 226 });
  await until(page, 'build', new RegExp(`^${complete}$`));
  assert.equal(await saved(page, 'draft0'), '');
  await press(page, { x: 51, y: 190 });
  await until(page, 'build', new RegExp(`^${build}$`));
  assert.deepEqual(errors, []);
});

test('the first visit: two bricks make the heart whole, and a first fort comes down for stars', async (t) => {
  const { page, errors, close } = await visit('brickyard');
  t.after(close);
  await settled(page);
  await listen(page);
  assert.doesNotMatch(await saved(page, 'build'), WHOLE, 'the heart waits for whoever comes');
  // Aimed as roughly as people aim: a finger's width over the place that glows.
  for (const at of HEART) {
    const to = await onPage(page, at);
    await drag(page, await onPage(page, HEART_TRAY), { x: to.x, y: to.y - 14 });
  }
  await until(page, 'build', WHOLE);
  await page.screenshot({ path: 'dist/shots/brickyard-heart.png' });
  const mine = await saved(page, 'build');
  // Battles, and the first fort.
  await frames(page, 35);
  await press(page, { x: 175, y: 88 });
  await page.waitForTimeout(250);
  await press(page, { x: 64, y: 101 });
  await page.waitForTimeout(2600);
  await light(page);
  await page.screenshot({ path: 'dist/shots/brickyard-fort.png' });
  const raider = await onPage(page, [0.012, 0.15, 0]);
  for (let i = 0; i < 4 && !await saved(page, 'stars'); i++) {
    await press(page, raider);
    await page.waitForTimeout(1500);
  }
  await until(page, 'stars', /[1-3]/);
  const earned = (await saved(page, 'stars'))[8] === '3';
  const voice = await page.evaluate(() => heard.cues.filter((url) => String(url).endsWith('.mp3')));
  assert.deepEqual(voice, ['sounds/one-more.mp3', 'sounds/raiders.mp3', ...(earned ? ['sounds/three-stars.mp3'] : [])]);
  await page.screenshot({ path: 'dist/shots/brickyard-stars.png' });
  assert.equal(await saved(page, 'build'), mine, 'a battle leaves alone what was built');
  assert.deepEqual(errors, []);
});

/** Drives a page's emulated controller so that its fingertips are at a place of the table, pointing down. */
async function reach(page, hand, [x, y, z], trigger, ms = 250, at = HERE) {
  await page.evaluate(async ([hand, to, trigger, ms]) => {
    const c = window.headset.controllers[hand];
    c.quaternion.set(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
    c.updateButtonValue('trigger', trigger ? 1 : 0);
    const from = [c.position.x, c.position.y, c.position.z];
    const start = performance.now();
    for (let k = 0; k < 1;) {
      await new Promise((done) => setTimeout(done, 8));
      k = Math.min((performance.now() - start) / ms, 1);
      c.position.set(...from.map((v, i) => v + (to[i] - v) * k));
    }
  }, [hand, [x + at[0], y + at[1] + 0.045, z + at[2]], trigger, ms]);
}

/** Takes a 2x2 brick out of the trays and puts it on the pond. */
async function place(page, at = HERE) {
  const above = ([x, y, z], up = 0.12) => [x, y + up, z];
  await reach(page, 'right', above(TRAY), false, 250, at);
  await reach(page, 'right', TRAY, false, 200, at);
  await reach(page, 'right', TRAY, true, 80, at);
  await reach(page, 'right', above(TRAY), true, 150, at);
  await reach(page, 'right', above(POND, 0.10), true, 350, at);
  await reach(page, 'right', above(POND, 0.024), true, 250, at);
  await reach(page, 'right', above(POND, 0.024), true, 150, at);
  await page.screenshot({ path: `dist/shots/brickyard-hold-${at === HERE ? 'vr' : 'ar'}.png` });
  await reach(page, 'right', above(POND, 0.024), false, 80, at);
  await reach(page, 'right', above(POND, 0.2), false, 200, at);
}

const lookDown = (page) => page.evaluate(() => window.headset.quaternion.set(-0.27, 0, 0, 0.963));

test('a lost controller and leaving VR cancel unfinished moves without changing the saved wall', async (t) => {
  const build = 'board 5,1,0,10,0,8 5,2,0,14,0,8';
  const { page, errors, close } = await visit('brickyard', { headset: true, saves: { build } });
  t.after(close);
  await lookDown(page);
  await enter(page);
  const take = async (at, to) => {
    await reach(page, 'right', at, false);
    await frames(page, 5);
    await reach(page, 'right', at, true, 100);
    await reach(page, 'right', to, true);
    await frames(page, 8);
  };
  const expectWall = async () => {
    // Let both the tracker's grace period and the delayed save finish.
    await page.waitForTimeout(wait(1200));
    assert.equal(await saved(page, 'build'), build);
  };
  await take(HEART_TRAY, [-0.09, 0.043, -0.024]);
  await page.evaluate(() => { window.headset.controllers.right.connected = false; });
  await expectWall();
  await page.evaluate(() => {
    const hand = window.headset.controllers.right;
    hand.updateButtonValue('trigger', 0);
    hand.connected = true;
  });
  const lift = () => take([-0.096, 0.018, -0.024], [-0.10, 0.155, 0.065]);
  await lift();
  await page.evaluate(() => { window.headset.primaryInputMode = 'hand'; });
  await expectWall();
  await page.evaluate(() => {
    window.headset.controllers.right.updateButtonValue('trigger', 0);
    window.headset.primaryInputMode = 'controller';
  });
  await lift();
  await page.evaluate(() => window.app.session.end());
  await page.waitForFunction(() => !window.app.session);
  await expectWall();
  // The wall is still solid. A new piece can sit on top of the brick lifted in VR.
  await drag(page, await onPage(page, HEART_TRAY), await onPage(page, [-0.108, 0.024, -0.024]));
  await until(page, 'build', /^board 5,1,0,10,0,8 5,2,0,14,0,8 4,0,0,10,3,8$/);
  assert.deepEqual(errors, []);
});

test('in VR: a brick out of the trays, a finger on the red button, a cannon in each hand', async (t) => {
  const { page, errors, close } = await visit('brickyard', { headset: true });
  t.after(close);
  await listen(page);
  await lookDown(page);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app?.session && window.app.frames > 60);
  await page.waitForTimeout(1800);
  await reach(page, 'left', [-0.2, 0.2, 0.2], false);
  await place(page);
  await until(page, 'build', PUT);
  await page.waitForFunction((i) => app.x.input[i] > 0, abi.IN_BEAT);
  await page.evaluate(() => app.menu.show());
  await page.waitForFunction(() => app.menu.open);
  await frames(page, 4);
  const held = await beat(page);
  await frames(page, 15);
  assert.equal(await beat(page), held);
  await page.evaluate(() => app.menu.show(false));
  await page.waitForFunction(([i, was]) => app.x.input[i] > was, [abi.IN_BEAT, held]);
  await light(page);
  // A finger's width into the red button.
  await reach(page, 'right', [BUTTON[0], 0.08, BUTTON[2]], false);
  await reach(page, 'right', [BUTTON[0], -0.005, BUTTON[2]], false, 200);
  await reach(page, 'right', [BUTTON[0], 0.15, BUTTON[2]], false, 200);
  // The cannons follow the hands. Both fire, at one part of the castle after another.
  await page.evaluate(() => {
    window.fire = async (left, right, y) => {
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      for (const [hand, x, to] of [['left', -0.25, left], ['right', 0.25, right]]) {
        const c = window.headset.controllers[hand];
        c.position.set(x, 1.3, -0.15);
        const d = [to - x, y - 1.3, -0.70 + 0.15];
        const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
        const yaw = Math.atan2(-d[0], -d[2]);
        const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)];
        c.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);
      }
      const pull = (v) => { for (const hand of ['left', 'right']) window.headset.controllers[hand].updateButtonValue('trigger', v); };
      await wait(300);
      pull(1);
      await wait(160);
      pull(0);
    };
  });
  await page.evaluate(() => window.fire(-0.2, 0.24, 1.03));
  await page.screenshot({ path: 'dist/shots/brickyard-vr-cannons.png' });
  for (const [a, b] of [[-0.2, 0.24], [-0.05, 0.05], [-0.12, 0.12], [-0.2, 0.24], [0, 0], [-0.1, 0.16], [-0.16, 0.1]]) {
    await page.evaluate(([a, b]) => window.fire(a, b, 0.97), [a, b]);
    await page.waitForTimeout(250);
  }
  await until(page, 'best1', /^\d+$/);
  await light(page);
  await page.screenshot({ path: 'dist/shots/brickyard-vr-down.png' });
  const { cues, songs } = await page.evaluate(() => heard);
  assert.equal(songs.length, 1);
  for (const cue of ['lift', 'brick-snap', 'recoil', 'tumble']) assert.ok(cues.includes(`sounds/${cue}.ogg`), cue);
  await page.evaluate(() => app.session.end());
  await page.waitForFunction(() => !app.session);
  await frames(page, 10);
  assert.ok((await beat(page)) > held);
  assert.equal(await page.evaluate(() => heard.songs.length), 1);
  assert.deepEqual(errors, []);
});

test('in a real room it lies on the table that is there', async (t) => {
  const { page, errors, close } = await visit('brickyard', { headset: true });
  t.after(close);
  await page.addInitScript({ content: `
    window.headset = new IWER.XRDevice({ ...IWER.metaQuest3, environmentBlendModes: { 'immersive-vr': 'opaque', 'immersive-ar': 'alpha-blend' } });
    window.headset.installRuntime({ forceInstall: true });
    window.headset.position.set(0, 1.6, 0);
    const planes = new Set();
    const plane = async (session, pos, x, z, semanticLabel) => {
      const floor = await session.requestReferenceSpace('local-floor');
      const planeSpace = floor.getOffsetReferenceSpace(new XRRigidTransform({ x: pos[0], y: pos[1], z: pos[2] }));
      const polygon = [[-x, -z], [x, -z], [x, z], [-x, z]].map(([x, z]) => ({ x, y: 0, z }));
      planes.add({ planeSpace, polygon, semanticLabel, orientation: 'horizontal', lastChangedTime: 1 });
    };
    window.furnish = async (session) => {
      await plane(session, [0, 0, 0], 3, 3, 'floor');
      await plane(session, [0.1, 0.72, -0.95], 1.0, 0.5, 'table');
    };
    Object.defineProperty(XRFrame.prototype, 'detectedPlanes', { get: () => planes });` });
  await page.reload();
  await lookDown(page);
  await page.getByRole('button', { name: 'Enter AR' }).click();
  await page.waitForFunction(() => window.app?.session);
  await page.evaluate(() => window.furnish(window.app.session));
  await page.waitForTimeout(3200);
  await page.screenshot({ path: 'dist/shots/brickyard-ar.png' });
  // On the table's top, as near to its front edge as the brickyard's own top fits.
  await place(page, [0, 0.72 + 0.028, -0.95 + 0.5 - 0.365 - 0.06]);
  await until(page, 'build', PUT);
  assert.deepEqual(errors, []);
});

test('on a phone everything is in view, and a finger picks up bricks', async (t) => {
  const { page, errors, close } = await visit('brickyard', { viewport: { width: 390, height: 780 } });
  t.after(close);
  await settled(page);
  await listen(page);
  await page.screenshot({ path: 'dist/shots/brickyard-phone.png' });
  const wide = [await onPage(page, [-0.38, 0, 0.36]), await onPage(page, [0.54, 0, 0.215])];
  assert.ok(wide[0].x > 0 && wide[1].x < 390, `it reaches from ${wide[0].x} to ${wide[1].x}`);
  const touch = await fingers(page);
  const a = await onPage(page, TRAY);
  const b = await onPage(page, POND);
  await touch('touchStart', [a]);
  for (let i = 1; i <= 16; i++) {
    await touch('touchMove', [{ x: a.x + (b.x - a.x) * i / 16, y: a.y + (b.y - a.y) * i / 16 }]);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(500);
  await touch('touchEnd');
  await until(page, 'build', PUT);
  await page.waitForFunction((i) => app.x.input[i] > 0, abi.IN_BEAT);
  assert.ok(await page.evaluate(() => heard.cues.includes('sounds/brick-snap.ogg')));
  for (const [x, mask] of [[275, 3], [205, 1], [135, 0]]) {
    await touch('touchStart', [{ x, y: 217 }]);
    await frames(page, 4);
    await touch('touchEnd');
    await until(page, 'mix', new RegExp('^' + mask + '$'));
  }
  assert.equal(await page.evaluate(() => heard.songs.length), 1);
  assert.deepEqual(errors, []);
});
