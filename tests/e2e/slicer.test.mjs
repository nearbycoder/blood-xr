// Plays demos/slicer the way a visitor would. The player here sees only what is drawn: it finds the
// seams among the instances the page hands to the GPU, and swings the mouse along them.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { decode } from '../../tools/songs/score.mjs';
import { open, wait } from './browser.mjs';
import { fingers } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

const songs = JSON.parse(readFileSync('demos/slicer/songs/charts.json', 'utf8'));
// The results instrumental uses the song player, not one of the short cues.
const clips = ['red', 'gold-blade', 'seam', 'miss', 'seam-guide', 'hands-guide', 'first-cut-call', 'eight', 'complete', 'best', 'full', 'out'];
const PLANE = 1.6; // metres ahead that shapes are on their beat, on a page
const SPEED = 6;
const WIDTH = 1280;
const HEIGHT = 720;

const shot = (page, name) => page.screenshot({ path: `dist/shots/slicer-${name}.png` });

/** Opens the page and installs `look()`: the shapes in sight, nearest first, in shares of the page and metres. */
async function visit(t, options = {}) {
  const { page, errors, close } = await open('/demos/slicer/', { viewport: { width: WIDTH, height: HEIGHT }, ...options });
  t.after(close);
  await listen(page);
  return { page, errors };
}

async function listen(page) {
  await page.waitForFunction(() => {
    window.app = document.querySelector('blood-xr').app;
    return window.app?.frames > 30;
  });
  await page.evaluate((abi) => {
    const { app } = window;
    const { x } = app;
    // Nothing else is exactly as long as a seam, 1.62 from its middle.
    const seams = new Set();
    for (let id = 0; id < x.out[abi.OUT_MESH_COUNT]; id++) {
      x.e.bxr_mesh_info(x.h, id, x.at.scratch, abi.MESH_INFO_WORDS);
      const [vertices, indices] = x.scratch;
      const words = vertices * abi.VERTEX_STRIDE;
      if (!words) continue;
      const v = x.e.blood_alloc(words * 4, 16) >>> 0;
      const i = x.e.blood_alloc(indices * 4, 16) >>> 0;
      x.e.bxr_copy_mesh(x.h, id, v, words, i, indices);
      const data = new Float32Array(x.e.memory.buffer, v, words);
      let long = 0;
      for (let k = 0; k < words; k += abi.VERTEX_STRIDE) long = Math.max(long, data[k]);
      if (Math.abs(long - 1.62) < 0.001) seams.add(id);
      x.e.blood_free(v, words * 4);
      x.e.blood_free(i, indices * 4);
    }
    window.look = () => {
      const seen = [];
      const v = x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 32);
      for (let d = 0; d < x.out[abi.OUT_DRAWS]; d++) {
        const at = d * abi.DRAW_STRIDE;
        if (!seams.has(x.draws[at + abi.DRAW_MESH])) continue;
        const first = x.draws[at + abi.DRAW_FIRST];
        for (let i = first; i < first + x.draws[at + abi.DRAW_COUNT]; i++) {
          const p = x.inst.subarray(i * abi.INSTANCE_STRIDE, (i + 1) * abi.INSTANCE_STRIDE);
          const eye = [0, 1, 2].map((r) => v[r] * p[0] + v[4 + r] * p[1] + v[8 + r] * p[2] + v[12 + r]);
          seen.push({
            depth: -eye[2],
            x: 0.5 + (0.5 * eye[0] * v[16]) / -eye[2],
            y: 0.5 - (0.5 * eye[1] * v[21]) / -eye[2],
            angle: 2 * Math.atan2(p[abi.INST_ROT + 2], p[abi.INST_ROT + 3]),
          });
        }
      }
      return { beat: x.input[abi.IN_BEAT], seen: seen.sort((a, b) => a.depth - b.depth) };
    };
    // Which screen is showing, and where on the page everything is that can be pressed.
    window.screenNow = () => {
      const { result } = JSON.parse(x.command('{"op":"tool","name":"screen"}'));
      const now = JSON.parse(result);
      const v = x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 32);
      for (const item of now.items) {
        const [a, b, c] = item.at;
        const eye = [0, 1, 2].map((r) => v[r] * a + v[4 + r] * b + v[8 + r] * c + v[12 + r]);
        item.x = 0.5 + (0.5 * eye[0] * v[16]) / -eye[2];
        item.y = 0.5 - (0.5 * eye[1] * v[21]) / -eye[2];
      }
      return now;
    };
    window.saved = (key) => Object.entries({ ...localStorage }).find(([k]) => k.endsWith(`:${key}`))?.[1];
    window.heard = {};
    window.played = [];
    window.sounds = Object.fromEntries([...x.loads]
      .filter(([key]) => key.startsWith(`${abi.LOAD_SOUND} `))
      .map(([key, url]) => [key.split(' ')[1], url.split('/').pop().split('.')[0]]));
    const { play } = app.audio;
    app.audio.play = function (id, ...rest) {
      window.heard[id] = (window.heard[id] ?? 0) + 1;
      const ok = play.call(this, id, ...rest);
      if (ok && id >= abi.SND_USER) window.played.push({ name: window.sounds[id], at: this.now(), gain: rest[0], near: rest[2] === undefined });
      return ok;
    };
    window.times = (name) => window.played.filter((s) => s.name === name).length;
  }, { ...abi });
}

/** Observe the existing mixer at its output and the actual start and stop times of longer sources. */
async function watchOutput(page) {
  await page.evaluate(() => {
    window.musicStarts = [];
    const { start } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 5) {
        const entry = { duration: this.buffer.duration, from: args[0], until: null };
        window.musicStarts.push(entry);
        this.addEventListener('ended', () => { entry.until = this.context.currentTime; });
      }
      return start.apply(this, args);
    };
    const { connect } = AudioNode.prototype;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to === this.context.destination && this.context instanceof AudioContext) {
        const meter = new AnalyserNode(this.context, { fftSize: 4096 });
        connect.call(this, meter);
        const data = new Float32Array(meter.fftSize);
        window.peak = () => {
          meter.getFloatTimeDomainData(data);
          let peak = 0;
          for (const v of data) peak = Math.max(peak, Math.abs(v));
          return peak;
        };
        AudioNode.prototype.connect = connect;
      }
      return connect.call(this, to, ...rest);
    };
  });
}

const screen = (page) => page.evaluate(() => window.screenNow());
const arrives = (page, name) => page.waitForFunction((name) => {
  const now = window.screenNow();
  return now.screen === name && now.ready;
}, name, { timeout: 20_000 });

/** Finds something to press, once the screen takes presses. */
async function find(page, act, arg = 0) {
  const it = await page.waitForFunction(([act, arg]) => {
    const now = window.screenNow();
    return now.ready && now.items.find((i) => i.act === act && i.arg === arg);
  }, [act, arg], { timeout: 20_000 });
  return it.jsonValue();
}

/** Waits for so many frames. A busy computer can take a second over one, when sound starts for example. */
async function frames(page, n) {
  const from = await page.evaluate(() => window.app.frames);
  await page.waitForFunction((to) => window.app.frames >= to, from + n);
}

async function click(page, x, y) {
  await page.mouse.move(x * WIDTH, y * HEIGHT);
  await frames(page, 4);
  await page.mouse.down();
  await frames(page, 4);
  await page.mouse.up();
  await frames(page, 4);
}

async function key(page, name) {
  await page.keyboard.down(name);
  await frames(page, 3);
  await page.keyboard.up(name);
  await frames(page, 3);
}

/** Presses something on a page with the mouse. */
async function press(page, act, arg) {
  const { x, y } = await find(page, act, arg);
  await click(page, x, y);
}

/** Points the right hand at something in a headset, and pulls the trigger or pinches. */
async function pull(page, kind, act, arg) {
  const { at } = await find(page, act, arg);
  const hold = (v) => page.evaluate(([kind, v]) => {
    const { right } = window.headset[kind];
    if (kind === 'hands') right.updatePinchValue(v);
    else right.updateButtonValue('trigger', v);
  }, [kind, v]);
  await aim(page, `${kind}.right`, HAND, at);
  await page.waitForTimeout(500);
  await frames(page, 10);
  await hold(1);
  await page.waitForTimeout(250);
  await frames(page, 6);
  await hold(0);
  await frames(page, 6);
}
const HAND = [0.22, 1.2, -0.35];

const beat = (page) => page.evaluate(() => window.look().beat);
const score = (page) => page.evaluate(() => JSON.parse(app.x.command('{"op":"tool","name":"round","args":{"action":"score"}}')).result);

/** One quick swing along a seam. */
async function swingAt(page, shape) {
  const [x, y] = [shape.x * WIDTH, shape.y * HEIGHT];
  const dx = Math.cos(shape.angle) * WIDTH * 0.11;
  const dy = -Math.sin(shape.angle) * WIDTH * 0.11;
  await page.mouse.move(x - dx, y - dy);
  await page.waitForTimeout(18);
  for (const u of [-0.5, 0, 0.5, 1]) {
    await page.mouse.move(x + dx * u, y + dy * u);
    await page.waitForTimeout(12);
  }
}

/** Points something held at a place, all in the player's space. */
const aim = (page, device, from, to) => page.evaluate(([device, from, to]) => {
  const [kind, side] = device.split('.');
  const held = window.headset[kind][side];
  held.position.set(...from);
  const d = to.map((v, i) => v - from[i]);
  const long = Math.hypot(...d);
  const [yaw, pitch] = [Math.atan2(-d[0], -d[2]) / 2, Math.asin(d[1] / long) / 2];
  held.quaternion.set(Math.cos(yaw) * Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch), -Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
}, [device, from, to]);

/** Both hands swing back and forth across the whole field. A fist has its thumb up, `roll` from palm down. */
const wave = (page, kind, lift, roll = 0) => page.evaluate(([kind, lift, roll]) => {
  window.heard = {};
  const { left, right } = window.headset[kind];
  const from = performance.now();
  const swing = () => {
    const a = Math.sin((performance.now() - from) / 90);
    const b = Math.sin((performance.now() - from) / 700) * 0.3 + lift;
    const [s, c] = [Math.sin(roll / 2), Math.cos(roll / 2)];
    // Up and across, after the roll.
    for (const [hand, y, z] of [[left, 0.5 * a + 0.2, s], [right, 0.5 * a - 0.2, -s]]) {
      hand.quaternion.set(b * c + y * z, y * c - b * z, z, c);
    }
    requestAnimationFrame(swing);
  };
  swing();
}, [kind, lift, roll]);

test('a visitor plays a whole song with the mouse, in time with it', { timeout: 300_000 }, async (t) => {
  const { page, errors } = await visit(t);
  await watchOutput(page);

  // Untouched, it shows itself: shapes come and the blades cut them.
  await page.waitForTimeout(3600);
  await shot(page, 'title');
  await page.waitForFunction((slice) => window.heard[slice] >= 2, abi.SND_SLICE);
  assert.ok(await page.evaluate(() => !app.audio.context && !played.length && !musicStarts.length));

  // The first click only wakes it. Then it is Play, a song, and Play.
  await click(page, 0.5, 0.5);
  await page.waitForTimeout(600);
  await shot(page, 'menu');
  await press(page, 'songs');
  await page.waitForTimeout(600);
  assert.equal((await screen(page)).screen, 'songs');
  // A stranger is offered the gentle pace. This one is after more.
  await press(page, 'pace', 1);
  assert.equal(await page.evaluate(() => window.saved('pace')), '2');
  await press(page, 'play');
  await page.waitForFunction(() => window.look().beat > -20 && window.look().beat < 0, null, { timeout: 20_000 });
  await page.evaluate(() => { window.heard = {}; });

  const song = songs[0];
  const lands = [];
  const from = Date.now();
  let shots = 0;
  for (;;) {
    const { beat, seen, best } = await page.evaluate((key) => ({ ...window.look(), best: window.saved(key) }), `best ${song.file} 1`);
    if (best) break;
    assert.ok(Date.now() - from < 150_000, 'the round ends');
    const next = seen.find((s) => s.depth > 0.8);
    // When a shape is a second or so away, its place says which beat it is coming for.
    const far = seen.find((s) => s.depth > 6 && s.depth < 8);
    if (far && beat > 8) lands.push(beat + ((far.depth - PLANE) / SPEED) * (song.bpm / 60));
    if (next && next.depth < 2.6) await swingAt(page, next);
    else await page.waitForTimeout(8);
    if (shots === 0 && beat > 122 && next?.depth > 5 && next.depth < 7) {
      shots = 1;
      await page.mouse.move(WIDTH * 0.7, HEIGHT * 0.66);
      await shot(page, 'play');
    } else if (shots === 1 && beat > 132 && next && next.depth < 2.6) {
      // Straight after a swing, while the halves are still close together.
      shots = 2;
      await shot(page, 'cut');
    }
  }

  const heard = await page.evaluate(() => window.heard);
  const best = Number(await page.evaluate((key) => window.saved(key), `best ${song.file} 1`));
  const events = await page.evaluate(() => window.played);
  const lines = events.filter((s) => s.near).map((s) => s.name);
  assert.deepEqual(lines.slice(0, 3), ['seam-guide', 'first-cut-call', 'eight']);
  assert.equal(lines.length, 4);
  assert.ok(['complete', 'full'].includes(lines[3]));
  assert.equal(events.filter((s) => s.name === 'gold-blade').length, heard[abi.SND_SLICE]);
  assert.ok(events.some((s) => s.name === 'seam' && !s.near));
  await page.waitForTimeout(1600);
  await page.waitForFunction(() => musicStarts.some((s) => s.duration === 12) && window.peak() > 0.01);
  await shot(page, 'result');
  assert.equal((await screen(page)).screen, 'results');
  assert.ok(heard[abi.SND_SLICE] > 80, `cut ${heard[abi.SND_SLICE]}`);
  assert.ok(best > 8000, `scored ${best}`);
  // The grade goes on the list of songs, and nobody has to be shown how again.
  assert.ok(Number(await page.evaluate((key) => window.saved(key), `mark ${song.file} 1`)) > 40);
  assert.equal(await page.evaluate(() => window.saved('learnt')), '1');

  // Project observed depth back to the cutting plane on the host audio clock.
  // The mouse uses the single-hand chart, including unquantised attacks.
  const arrivals = decode(song.score, 1, true).map(n => n.ms);
  const off = lands.map(b => Math.min(...arrivals.map(ms =>
    Math.abs((song.offset + b * 60 / song.bpm) * 1000 - ms)))).sort((a, b) => a - b);
  assert.ok(off.length > 80, `saw ${off.length}`);
  const p90 = off[Math.floor(off.length * 0.9)];
  assert.ok(p90 < 30, `90% land within ${p90} ms`);
  t.diagnostic(`cut ${heard[abi.SND_SLICE]}, scored ${best}, 90% within ${p90.toFixed(1)} ms`);

  // Another round of the same song starts from the result.
  await key(page, 'Space');
  await page.waitForFunction(() => window.look().beat < 0 && window.look().beat > -20, null, { timeout: 20_000 });
  await page.waitForFunction(() => musicStarts.find((s) => s.duration === 12).until !== null);
  const starts = await page.evaluate(() => window.musicStarts);
  assert.equal(starts.filter((s) => s.duration === 12).length, 1);
  assert.equal(starts.filter((s) => s.until === null).length, 1);
  assert.ok(starts.at(-2).until <= starts.at(-1).from, 'the cue ended before the fresh chart');
  assert.equal(await page.evaluate(() => window.saved('song')), song.file);
  assert.deepEqual(errors, []);
});

test('a song is chosen with the mouse, and only Play starts it', async (t) => {
  const { page, errors } = await visit(t);
  const asked = [];
  page.on('request', (r) => { if (r.url().endsWith('.ogg')) asked.push(r.url().split('/').pop()); });
  await click(page, 0.5, 0.5);
  await press(page, 'songs');
  await arrives(page, 'songs');
  const before = (await screen(page)).items.filter((i) => i.act === 'pick');
  // The wheel turns the list.
  await page.mouse.move(before[4].x * WIDTH, before[4].y * HEIGHT);
  await page.mouse.wheel(0, 300);
  await page.waitForFunction((first) => window.screenNow().items.find((i) => i.act === 'pick').arg !== first, before[0].arg);
  const first = await page.evaluate(() => window.saved('song'));
  const chosen = (await screen(page)).items.filter((i) => i.act === 'pick')[5].arg;
  await press(page, 'pick', chosen);
  await page.waitForFunction((first) => window.saved('song') !== first, first);
  const file = await page.evaluate(() => window.saved('song'));
  // It can be heard, and nothing has started.
  await page.waitForTimeout(1500);
  await shot(page, 'songs');
  assert.equal(`songs/${asked.at(-1)}`, file);
  assert.equal((await screen(page)).screen, 'songs');
  // The other list, and back out.
  await press(page, 'shelf', 1);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.saved('song')), file);
  await key(page, 'Escape');
  await arrives(page, 'menu');
  assert.deepEqual(errors, []);
});

test('a song in progress can be paused and ended, and never changed', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t);
  // All of this with keys: Enter presses what most people want next.
  await key(page, 'Enter');
  await arrives(page, 'menu');
  await key(page, 'Enter');
  await arrives(page, 'songs');
  await key(page, 'ArrowDown');
  await key(page, 'ArrowDown');
  await page.waitForFunction((file) => window.saved('song') === file, songs[2].file);
  const file = await page.evaluate(() => window.saved('song'));
  await key(page, 'Enter');
  await arrives(page, 'playing');
  await page.waitForFunction(() => window.look().seen.some((s) => s.depth < 6), null, { timeout: 30_000 });
  const late = [];
  page.on('request', (r) => { if (r.url().endsWith('.ogg')) late.push(r.url()); });

  // Everything that chooses a song elsewhere does nothing here.
  for (const name of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Space', 'r']) await key(page, name);
  await page.mouse.wheel(0, 400);
  for (const [x, y] of [[0.3, 0.5], [0.5, 0.66], [0.7, 0.75]]) await click(page, x, y);
  await page.waitForTimeout(300);
  assert.equal((await screen(page)).screen, 'playing');
  assert.equal(await page.evaluate(() => window.saved('song')), file);
  assert.deepEqual(late, []);

  // The button in the corner stops the music and the shapes.
  await press(page, 'pause');
  await arrives(page, 'paused');
  await shot(page, 'paused');
  const still = async () => (await page.evaluate(() => window.look().seen.filter((s) => s.depth > 3))).map((s) => s.depth.toFixed(3));
  const was = await still();
  await page.waitForTimeout(500);
  assert.deepEqual(await still(), was);
  assert.ok(await beat(page) < -100, 'no music');

  // It goes on after a count, a little before where it was.
  await press(page, 'resume');
  await page.waitForFunction(() => window.screenNow().screen === 'counting');
  await arrives(page, 'playing');
  await page.waitForFunction(() => window.look().beat > 0, null, { timeout: 15_000 });

  // The song used to continue when focus moved to another window without hiding this one.
  await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
  await arrives(page, 'paused');
  const frozen = await score(page);
  assert.match(frozen, /^Paused, beat/);
  await frames(page, 24);
  assert.equal(await score(page), frozen);
  assert.ok(await beat(page) < -100);

  // Leaving during a count needs another explicit resume. There is no audio clock to detect this one.
  await press(page, 'resume');
  await page.waitForFunction(() => window.screenNow().screen === 'counting');
  await hideFor(page, wait(600));
  await arrives(page, 'paused');
  await press(page, 'resume');
  await arrives(page, 'playing');
  await page.waitForFunction(() => window.look().beat > 0);
  await hideFor(page, 2600);
  await arrives(page, 'paused');

  await press(page, 'restart');
  await press(page, 'sure');
  await arrives(page, 'playing');
  assert.match(await score(page), /score 0, cut 0, missed 0, 0 in a row/);
  assert.equal(await page.evaluate(() => window.saved('song')), file);
  await key(page, 'p');
  await arrives(page, 'paused');

  // Ending it takes two presses, and leads back to the same song.
  await press(page, 'end');
  await find(page, 'sure');
  assert.equal((await screen(page)).screen, 'paused');
  await press(page, 'sure');
  await arrives(page, 'songs');
  assert.equal(await page.evaluate(() => window.saved('song')), file);
  assert.deepEqual(errors, []);
});

/** A hidden page has no sound and gets no frames. */
async function hideFor(page, ms) {
  await page.evaluate(() => {
    const next = window.requestAnimationFrame;
    const waiting = [];
    window.requestAnimationFrame = (f) => waiting.push(f);
    window.show = () => {
      window.requestAnimationFrame = next;
      for (const f of waiting) next(f);
    };
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(ms);
  await page.evaluate(() => {
    delete document.hidden;
    delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
    window.show();
  });
}

test('settings are kept for the next visit', async (t) => {
  const { page, errors } = await visit(t);
  await click(page, 0.5, 0.5);
  await press(page, 'settings');
  await press(page, 'pace', 2);
  await press(page, 'words', 1);
  await press(page, 'calm', 0);
  await press(page, 'losing', 1);
  await press(page, 'timing', 1);
  await press(page, 'volume', 8);
  await page.waitForTimeout(400);
  await shot(page, 'settings');
  const kept = () => page.evaluate(() => ['pace', 'no-words', 'calm', 'timing', 'no-losing', 'volume'].map((k) => window.saved(k)));
  const all = await kept();
  assert.deepEqual(all.slice(0, 5), ['3', '1', '1', '261', '1']);
  assert.ok(Number(all[5]) >= 5 && Number(all[5]) <= 7, `volume ${all[5]}`);
  // Verify the actual controls on a new visit, including the offset behind the timing buttons.
  await page.reload();
  await listen(page);
  await click(page, 0.5, 0.5);
  await press(page, 'settings');
  await arrives(page, 'settings');
  const { items } = await screen(page);
  const selected = Object.fromEntries(items.filter((i) => i.on).map((i) => [i.act, i.arg]));
  assert.deepEqual(selected, { pace: 2, words: 1, calm: 0, losing: 1 });
  assert.equal(items.find((i) => i.act === 'volume').arg, Number(all[5]) - 1);
  assert.deepEqual(await kept(), all);
  await press(page, 'timing', 0);
  await page.waitForFunction(() => window.saved('timing') === '251');
  assert.deepEqual(errors, []);
});

test('sound files decode cleanly and only the selected channels reach the output', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t);
  assert.deepEqual(await page.evaluate(() => Object.values(sounds).sort()), [...clips].sort());
  assert.ok(await page.evaluate(() => !performance.getEntriesByType('resource').some((r) => r.name.endsWith('/vespers.ogg'))));
  const levels = await page.evaluate(async (files) => {
    const decoder = new OfflineAudioContext(2, 1, 48000);
    const rows = [];
    for (const name of files) {
      const r = await fetch(`sounds/${name}.ogg`);
      const bytes = await r.arrayBuffer();
      const size = bytes.byteLength;
      const clip = await decoder.decodeAudioData(bytes);
      const a = clip.getChannelData(0);
      let peak = 0, energy = 0;
      for (const v of a) { peak = Math.max(peak, Math.abs(v)); energy += v * v; }
      rows.push({ name, size, seconds: clip.duration, channels: clip.numberOfChannels, peak, rms: Math.sqrt(energy / a.length) });
    }
    return rows;
  }, [...clips, 'vespers']);
  for (const { name, seconds, channels, peak, rms } of levels) {
    assert.equal(channels, name === 'vespers' ? 2 : 1, name);
    assert.ok(name === 'vespers' ? seconds === 12 : seconds > 0.1 && seconds < 2, name);
    assert.ok(peak < 0.9 && rms > 0.02 && rms < 0.21, `${name} peak ${peak}, RMS ${rms}`);
  }
  t.diagnostic(`${levels.length} decoded clips, ${levels.reduce((n, l) => n + l.size, 0)} bytes`);
  await watchOutput(page);
  assert.ok(await page.evaluate(() => !app.audio.context));
  await click(page, 0.5, 0.5);
  await press(page, 'settings');
  await press(page, 'sound');
  await page.waitForFunction(() => window.peak?.() > 0.02);
  const mute = async (act) => {
    const { x, y } = await find(page, act, 10);
    await page.mouse.move(x * WIDTH, y * HEIGHT);
    await page.mouse.down();
    await frames(page, 5);
    // The middle changed the value. The slider must still belong to this press.
    await page.mouse.move(WIDTH * 0.46, y * HEIGHT);
    await frames(page, 5);
    await page.mouse.up();
    await find(page, act, 0);
  };
  await mute('music');
  await mute('effects');
  await page.waitForFunction(() => window.peak() < 0.0001);
  await shot(page, 'sound');
  await page.reload();
  await listen(page);
  await watchOutput(page);
  await click(page, 0.5, 0.5);
  await press(page, 'settings');
  await press(page, 'sound');
  await find(page, 'music', 0);
  await find(page, 'effects', 0);
  await find(page, 'voice', 10);
  // Focus starts at master volume, then moves one slider at a time.
  for (const keyName of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowLeft']) await key(page, keyName);
  await find(page, 'voice', 8);
  await key(page, 'Escape');
  await find(page, 'sound');
  await key(page, 'Escape');
  await press(page, 'songs');
  await page.waitForFunction(() => window.look().beat > 0);
  assert.ok(await page.evaluate(() => window.peak() < 0.0001 && app.audio.running));
  // The already decoded preview becomes the chart, even with the network gone.
  // Chrome can ask again for the tab icon after a reload, outside the game's loader.
  await page.route('**/assets/icon.svg', (r) => r.fulfill({ path: 'assets/icon.svg' }));
  await page.context().setOffline(true);
  await press(page, 'play');
  await page.waitForFunction(() => times('seam-guide') === 1 && window.peak() > 0.03);
  const voice = await page.evaluate(() => played.find((s) => s.near));
  assert.ok(Math.abs(voice.gain - 0.85 * 0.64) < 0.001);
  await page.waitForFunction(() => window.look().beat > 2 && window.look().seen.length);
  assert.ok(await page.evaluate(() => window.peak() < 0.0001 && played.length === 1));
  assert.deepEqual(errors, []);
});

test('a late blade sample and guide do not replay after a missed download window', { timeout: 90_000 }, async (t) => {
  const gate = Promise.withResolvers();
  t.after(gate.resolve);
  const { page, errors } = await visit(t, {
    before: (page) => page.route(/\/sounds\/(gold-blade|first-cut-call)\.ogg$/, async (r) => { await gate.promise; await r.continue(); }),
  });
  await click(page, 0.5, 0.5);
  await press(page, 'songs');
  await press(page, 'play');
  await arrives(page, 'playing');
  const strike = async () => {
    const shape = await page.waitForFunction(() => window.look().seen.find((s) => s.depth > 2.1 && s.depth < 2.6));
    await swingAt(page, await shape.jsonValue());
  };
  for (let i = 0; i < 4 && !(await page.evaluate(() => heard[Object.keys(sounds).find((id) => sounds[id] === 'first-cut-call')])); i++) await strike();
  assert.match(await score(page), /cut [1-9]/);
  assert.ok(await page.evaluate((id) => heard[id] > 0 && !times('gold-blade') && !times('first-cut-call'), abi.SND_SLICE));
  gate.resolve();
  await page.waitForFunction(() => performance.getEntriesByType('resource').some((r) => r.name.endsWith('/first-cut-call.ogg')));
  await page.waitForTimeout(wait(700));
  assert.equal(await page.evaluate(() => times('gold-blade') + times('first-cut-call')), 0);
  for (let i = 0; i < 4 && !await page.evaluate(() => times('gold-blade')); i++) await strike();
  assert.ok(await page.evaluate(() => times('gold-blade') > 0 && !times('first-cut-call')));
  assert.deepEqual(errors, []);
});

test('a finger cuts in portrait and a swipe back through pause is not a tap', { timeout: 90_000 }, async (t) => {
  const viewport = { width: 390, height: 844 };
  const { page, errors } = await visit(t, { viewport });
  const touch = await fingers(page);
  const at = ({ x, y }) => ({ x: x * viewport.width, y: y * viewport.height });
  const tap = async (point) => {
    await touch('touchStart', [point]);
    await frames(page, 5);
    await touch('touchEnd');
    await frames(page, 4);
  };
  await tap(at({ x: 0.5, y: 0.5 }));
  await tap(at(await find(page, 'songs')));
  await tap(at(await find(page, 'play')));
  await arrives(page, 'playing');
  await page.evaluate(() => { window.heard = {}; });
  // A finger can start anywhere. Put it down to one side of the next seam, then sweep across.
  for (let i = 0; i < 4; i++) {
    const next = await page.waitForFunction(() => window.look().seen.find((s) => s.depth > 2.5 && s.depth < 3.4));
    const shape = await next.jsonValue();
    const { x, y } = at(shape);
    const along = (s) => ({ x: x + s * Math.cos(shape.angle), y: y - s * Math.sin(shape.angle) });
    await touch('touchStart', [along(-76)]);
    await frames(page, 2);
    for (const s of [-40, 0, 40, 76]) { await touch('touchMove', [along(s)]); await frames(page, 1); }
    await touch('touchEnd');
    await frames(page, 3);
    if (await page.evaluate((id) => window.heard[id] > 0, abi.SND_SLICE)) break;
  }
  assert.ok(await page.evaluate((id) => window.heard[id] > 0, abi.SND_SLICE));
  assert.ok(await page.evaluate(() => times('gold-blade') > 0 && times('first-cut-call') === 1 && times('seam-guide') === 1));
  const pause = at(await find(page, 'pause'));
  await touch('touchStart', [pause]);
  await frames(page, 6);
  await touch('touchMove', [at({ x: 0.5, y: 0.5 })]);
  await frames(page, 3);
  await touch('touchMove', [pause]);
  await frames(page, 3);
  await touch('touchEnd');
  await frames(page, 4);
  assert.equal((await screen(page)).screen, 'playing');
  await tap(pause);
  await arrives(page, 'paused');
  assert.deepEqual(errors, []);
});

test('in a headset both controllers point in the menus and have a blade in a song', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await aim(page, 'controllers.left', [-0.22, 1.2, -0.35], [-0.3, 1.3, -1.5]);
  await aim(page, 'controllers.right', HAND, [0.3, 1.3, -1.5]);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  assert.equal(await page.evaluate((i) => window.app.x.input[i], abi.IN_VIEW_COUNT), 2);
  await arrives(page, 'menu');
  await page.waitForTimeout(800);
  await shot(page, 'xr-title');
  await pull(page, 'controllers', 'songs');
  await pull(page, 'controllers', 'play');
  await arrives(page, 'playing');
  await wave(page, 'controllers', 0.02);
  await page.waitForFunction((slice) => window.heard[slice] >= 4, abi.SND_SLICE, { timeout: 60_000 });
  await page.waitForFunction(() => times('red') && times('gold-blade'));
  assert.ok(await page.evaluate(() => times('hands-guide') === 1 && times('seam-guide') === 0));
  await shot(page, 'xr');
  // B stops it, in the middle of a swing.
  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('b-button', 1));
  await arrives(page, 'paused');
  await page.waitForTimeout(500);
  assert.equal((await screen(page)).screen, 'paused');
  await shot(page, 'xr-paused');
  // Leave and put the headset back on while still holding B. The next press is the resume.
  const frozen = await score(page);
  await page.evaluate(() => app.session.end());
  await page.waitForFunction(() => !app.session);
  await arrives(page, 'paused');
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => app.session);
  await frames(page, 40);
  assert.equal((await screen(page)).screen, 'paused');
  assert.equal(await score(page), frozen);
  await page.evaluate(() => headset.controllers.right.updateButtonValue('b-button', 0));
  await frames(page, 10);
  const cuts = await page.evaluate((id) => window.heard[id], abi.SND_SLICE);
  await page.evaluate(() => headset.controllers.right.updateButtonValue('b-button', 1));
  await arrives(page, 'playing');
  await page.waitForFunction(([id, n]) => window.heard[id] > n, [abi.SND_SLICE, cuts]);
  assert.equal(await page.evaluate(() => times('hands-guide')), 1, 'no second opening on XR re-entry');
  assert.deepEqual(errors, []);
});

test('bare hands choose a song with a pinch and cut with a blade in each fist', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await page.evaluate(() => { window.headset.primaryInputMode = 'hand'; });
  await aim(page, 'hands.left', [-0.25, 0.85, -0.1], [-0.3, 0.8, -1.5]);
  await aim(page, 'hands.right', HAND, [0.8, 1.4, -1.5]);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  await arrives(page, 'menu');
  await pull(page, 'hands', 'songs');
  await arrives(page, 'songs');
  const third = (await screen(page)).items.filter((i) => i.act === 'pick')[2].arg;
  await pull(page, 'hands', 'pick', third);
  await page.waitForFunction((file) => window.saved('song') === file, songs[2].file);
  await page.waitForTimeout(500);
  await shot(page, 'xr-songs');
  assert.equal((await screen(page)).screen, 'songs');
  await pull(page, 'hands', 'play');
  await arrives(page, 'playing');
  await page.evaluate(() => {
    const { left, right } = window.headset.hands;
    left.position.set(-0.22, 1.15, -0.35);
    right.position.set(0.22, 1.15, -0.35);
    left.poseId = right.poseId = 'fist';
  });
  await wave(page, 'hands', -0.25, Math.PI / 2);
  await page.waitForFunction((slice) => window.heard[slice] >= 3, abi.SND_SLICE, { timeout: 60_000 });
  await shot(page, 'hands');
  assert.deepEqual(errors, []);
});
