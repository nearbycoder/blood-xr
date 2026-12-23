// Plays demos/slicer the way a visitor would. The player here sees only what is drawn: it finds the
// seams among the instances the page hands to the GPU, and swings the mouse along them.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

const songs = JSON.parse(readFileSync('demos/slicer/songs/charts.json', 'utf8'));
const PLANE = 1.6; // metres ahead that shapes are on their beat, on a page
const SPEED = 6;
const WIDTH = 1280;
const HEIGHT = 720;

const shot = (page, name) => page.screenshot({ path: `dist/shots/slicer-${name}.png` });

/** Opens the page and installs `look()`: the shapes in sight, nearest first, in shares of the page and metres. */
async function visit(t, options = {}) {
  const { page, errors, close } = await open('/demos/slicer/', { viewport: { width: WIDTH, height: HEIGHT }, ...options });
  t.after(close);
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
    window.saved = (key) => Object.entries({ ...localStorage }).find(([k]) => k.endsWith(`:${key}`))?.[1];
    window.heard = {};
    const { play } = app.audio;
    app.audio.play = function (id, ...rest) {
      window.heard[id] = (window.heard[id] ?? 0) + 1;
      return play.call(this, id, ...rest);
    };
  }, { ...abi });
  return { page, errors };
}

async function press(page, x, y) {
  await page.mouse.move(x * WIDTH, y * HEIGHT);
  await page.waitForTimeout(150);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
}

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

  // Untouched, it shows itself: shapes come and the blades cut them.
  await page.waitForTimeout(3600);
  await shot(page, 'title');
  await page.waitForFunction((slice) => window.heard[slice] >= 2, abi.SND_SLICE);

  // The vessel in the middle starts the song named under it, which is the first of those with words.
  await press(page, 0.5, 0.68);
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
  await page.waitForTimeout(1200);
  await shot(page, 'result');
  assert.ok(heard[abi.SND_SLICE] > 80, `cut ${heard[abi.SND_SLICE]}`);
  assert.ok(best > 8000, `scored ${best}`);

  // Shapes are due on sixteenths where the recording has something to hear.
  const off = lands.map((b) => Math.abs(b * 4 - Math.round(b * 4)) / 4).sort((a, b) => a - b);
  const silent = lands.filter((b) => song.hits[Math.round(b * 4)] === '0' && song.notes[Math.round(b * 4)] === '.');
  assert.ok(off.length > 80, `saw ${off.length}`);
  assert.ok(off[Math.floor(off.length * 0.9)] < 0.07, `90% land within ${off[Math.floor(off.length * 0.9)]} beats`);
  assert.ok(silent.length < lands.length * 0.1, `${silent.length} of ${lands.length} land on nothing`);
  t.diagnostic(`cut ${heard[abi.SND_SLICE]}, scored ${best}, 90% within ${off[Math.floor(off.length * 0.9)].toFixed(3)} beats`);

  // Another round starts from the result.
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.look().beat < 0 && window.look().beat > -20, null, { timeout: 20_000 });
  assert.deepEqual(errors, []);
});

test('songs are chosen from the board with the mouse, and the choice is kept', async (t) => {
  const { page, errors } = await visit(t);
  const asked = [];
  page.on('request', (r) => { if (r.url().endsWith('.ogg')) asked.push(r.url().split('/').pop()); });
  await page.waitForTimeout(900);
  await press(page, 0.677, 0.735); // The golden vessel.
  await page.waitForTimeout(900);
  // Resting on a song plays the best of it.
  await page.mouse.move(WIDTH * 0.3, HEIGHT * 0.5);
  await page.waitForTimeout(1200);
  await shot(page, 'songs');
  assert.ok(asked.length >= 1, 'a preview was asked for');
  const resting = asked.at(-1);
  await press(page, 0.3, 0.505);
  await page.waitForFunction(() => window.saved('song'));
  assert.equal(await page.evaluate(() => window.saved('song')), `songs/${resting}`);
  // The arrow keys go to the next one.
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((was) => window.saved('song') !== was, `songs/${resting}`);
  assert.deepEqual(errors, []);
});

test('in a headset both controllers have a blade', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await aim(page, 'controllers.left', [-0.2, 1.2, -0.35], [-0.3, 1.3, -1.5]);
  await aim(page, 'controllers.right', [0.2, 1.2, -0.35], [0.3, 1.3, -1.5]);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  assert.equal(await page.evaluate((i) => window.app.x.input[i], abi.IN_VIEW_COUNT), 2);
  await page.waitForTimeout(2500);
  await shot(page, 'xr-title');
  // The trigger starts it, because blades waved about here might cut "All songs" first.
  await aim(page, 'controllers.right', [0.5, 1.25, -0.35], [0, 1.33, -0.8]);
  await page.waitForTimeout(500);
  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('trigger', 1));
  await page.waitForTimeout(250);
  await page.evaluate(() => window.headset.controllers.right.updateButtonValue('trigger', 0));
  await page.waitForFunction(() => window.look().beat < 8 && window.look().beat > -20);
  await aim(page, 'controllers.right', [0.2, 1.2, -0.35], [0.3, 1.3, -1.5]);
  await wave(page, 'controllers', 0.02);
  await page.waitForFunction((slice) => window.heard[slice] >= 4, abi.SND_SLICE, { timeout: 60_000 });
  await shot(page, 'xr');
  assert.deepEqual(errors, []);
});

test('bare hands choose a song with a pinch and cut with a blade in each fist', { timeout: 120_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  const pinch = async () => {
    await page.evaluate(() => window.headset.hands.right.updatePinchValue(1));
    await page.waitForTimeout(250);
    await page.evaluate(() => window.headset.hands.right.updatePinchValue(0));
    await page.waitForTimeout(250);
  };
  await page.evaluate(() => { window.headset.primaryInputMode = 'hand'; });
  await aim(page, 'hands.left', [-0.25, 0.85, -0.1], [-0.3, 0.8, -1.5]);
  await aim(page, 'hands.right', [0.5, 1.25, -0.35], [0.8, 1.4, -1.5]);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  await page.waitForTimeout(1500);
  await aim(page, 'hands.right', [0.5, 1.25, -0.35], [0.37, 1.27, -0.74]);
  await page.waitForTimeout(400);
  await pinch();
  await page.waitForTimeout(800);
  await aim(page, 'hands.right', [0.5, 1.25, -0.35], [-0.33, 1.06, -1.25]);
  await page.waitForTimeout(600);
  await shot(page, 'xr-songs');
  await pinch();
  await page.waitForFunction(() => window.saved('song') === 'songs/out-of-tokens.ogg');
  // Pinching at the vessel in the middle starts it.
  await page.waitForTimeout(1200);
  await aim(page, 'hands.right', [0.5, 1.25, -0.35], [0, 1.33, -0.8]);
  await page.waitForTimeout(500);
  await pinch();
  await page.evaluate(() => {
    const { left, right } = window.headset.hands;
    left.position.set(-0.22, 1.15, -0.35);
    right.position.set(0.22, 1.15, -0.35);
    left.poseId = right.poseId = 'fist';
  });
  await wave(page, 'hands', -0.25, Math.PI / 2);
  await page.waitForFunction(() => window.look().beat > 8, null, { timeout: 30_000 });
  await page.evaluate(() => { window.heard = {}; });
  await page.waitForFunction((slice) => window.heard[slice] >= 5, abi.SND_SLICE, { timeout: 60_000 });
  await shot(page, 'hands');
  assert.deepEqual(errors, []);
});
