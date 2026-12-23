// Plays demos/slicer the way a visitor would. The player here sees only what is drawn: it finds the
// rods among the instances the page hands to the GPU, and swings the mouse along them.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { compose } from '../../host/audio/score.js';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

const song = readFileSync('demos/slicer/song.blood', 'utf8');
const BPM = Number(song.match(/BPM: f32 = ([\d.]+)/)[1]);
const SEED = Number(song.match(/SEED: u32 = (\d+)/)[1]);
const PLANE = 1.6; // metres ahead that shapes are on their beat, on a page
const SPEED = 6;

test('the melody in the game is the one the host plays', () => {
  const tests = readFileSync('demos/slicer/rules_tests.blood', 'utf8');
  const listed = tests.match(/const MELODY[^=]*= \[([^\]]*)\]/)[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  const { stems } = compose({ bpm: BPM, seed: SEED });
  assert.deepEqual(stems.lead.map((n) => n.beat * 4), listed);
});

/** Installs `window.look()`: the shapes in sight, nearest first, in canvas shares and metres. */
async function eyes(page) {
  await page.evaluate((abi) => {
    const { app } = window;
    // The rod is the only mesh more than twice as long as it is thick that turns only about Z, so it is
    // found by its size: 2.44 by 0.17.
    let rod = -1;
    const { x } = app;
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
      let thick = 0;
      for (let k = 0; k < words; k += abi.VERTEX_STRIDE) {
        long = Math.max(long, data[k]);
        thick = Math.max(thick, data[k + 1]);
      }
      if (Math.abs(long - 1.22) < 0.001 && Math.abs(thick - 0.085) < 0.001) rod = id;
      x.e.blood_free(v, words * 4);
      x.e.blood_free(i, indices * 4);
    }
    window.look = () => {
      const seen = [];
      const v = x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 32);
      for (let d = 0; d < x.out[abi.OUT_DRAWS]; d++) {
        const at = d * abi.DRAW_STRIDE;
        if (x.draws[at + abi.DRAW_MESH] !== rod) continue;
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
    window.heard = {};
    const { play } = app.audio;
    app.audio.play = function (id, ...rest) {
      window.heard[id] = (window.heard[id] ?? 0) + 1;
      return play.call(this, id, ...rest);
    };
  }, { ...abi });
}

async function swingAt(page, shape, width, height) {
  const [x, y] = [shape.x * width, shape.y * height];
  const dx = Math.cos(shape.angle) * width * 0.11;
  const dy = -Math.sin(shape.angle) * width * 0.11;
  await page.mouse.move(x - dx, y - dy);
  await page.waitForTimeout(18);
  for (const u of [-0.5, 0, 0.5, 1]) {
    await page.mouse.move(x + dx * u, y + dy * u);
    await page.waitForTimeout(12);
  }
}

test('a visitor plays a whole round with the mouse, in time with the music', { timeout: 120_000 }, async (t) => {
  const [width, height] = [1280, 720];
  const { page, errors, close } = await open('/demos/slicer/', { viewport: { width, height } });
  t.after(close);
  await page.waitForFunction(() => window.app?.frames > 30);
  await eyes(page);

  // Untouched, it shows itself: shapes come and the blades cut them.
  await page.waitForTimeout(2600);
  await page.screenshot({ path: 'dist/shots/slicer-title.png' });
  await page.waitForFunction((slice) => window.heard[slice] >= 2, abi.SND_SLICE);

  // The start button is the one orange thing at the bottom of the panel in the middle.
  await page.mouse.move(width / 2, height * 0.795);
  await page.waitForTimeout(120);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  await page.evaluate(() => { window.heard = {}; });

  const lands = [];
  const from = Date.now();
  let shot = false;
  for (;;) {
    const { beat, seen, saved } = await page.evaluate(() => ({ ...window.look(), saved: { ...localStorage } }));
    if (Object.keys(saved).length) break;
    assert.ok(Date.now() - from < 90_000, 'the round ends');
    const next = seen.find((s) => s.depth > 0.8);
    // When a shape is a second or so away, its place says which beat it is coming for.
    const far = seen.find((s) => s.depth > 6 && s.depth < 8);
    if (far && beat !== abi.NO_BEAT && Date.now() - from > 12_000) lands.push(beat + ((far.depth - PLANE) / SPEED) * (BPM / 60));
    if (next && next.depth < 2.6) await swingAt(page, next, width, height);
    else await page.waitForTimeout(8);
    if (!shot && Date.now() - from > 40_000) {
      shot = true;
      await page.screenshot({ path: 'dist/shots/slicer-play.png' });
    }
  }

  const heard = await page.evaluate(() => window.heard);
  const best = Number(await page.evaluate(() => Object.entries({ ...localStorage }).find(([k]) => k.endsWith(':best-one'))[1]));
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'dist/shots/slicer-result.png' });
  assert.ok(heard[abi.SND_SLICE] > 100, `cut ${heard[abi.SND_SLICE]}`);
  assert.ok(best > 15_000, `scored ${best}`);

  // Shapes are due on beats, notes of the melody or the closing claps. The rod floats a few
  // centimetres in front of its shape, which is under 0.03 of a beat.
  const { stems, beats } = compose({ bpm: BPM, seed: SEED });
  const notes = new Set([...stems.lead.map((n) => n.beat), ...stems.drums.filter((d) => d.kind !== 'hat').map((d) => d.beat)]);
  const off = lands.map((b) => Math.min(...[...notes, beats].map((n) => Math.abs((((b - n) % beats) + beats) % beats))
    .map((d) => Math.min(d, beats - d)))).sort((a, b) => a - b);
  assert.ok(off.length > 100, `saw ${off.length}`);
  assert.ok(off[Math.floor(off.length * 0.95)] < 0.06, `95% land within ${off[Math.floor(off.length * 0.95)]} beats`);
  t.diagnostic(`cut ${heard[abi.SND_SLICE]}, scored ${best}, timing error at most ${off.at(-1).toFixed(3)} beats`);

  // Another round starts from the panel.
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.look().seen.length > 0);
  assert.deepEqual(errors, []);
});

test('in a headset both controllers have a blade', async (t) => {
  const { page, errors, close } = await open('/demos/slicer/', { headset: true });
  t.after(close);
  await page.waitForFunction(() => window.app && !document.querySelector('button').hidden);
  await eyes(page);
  await page.evaluate(() => {
    const { left, right } = window.headset.controllers;
    left.position.set(-0.2, 1.2, -0.35);
    right.position.set(0.2, 1.2, -0.35);
  });
  await page.click('button');
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  assert.equal(await page.evaluate((i) => window.app.x.input[i], abi.IN_VIEW_COUNT), 2);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'dist/shots/slicer-xr.png' });
  // Both swing back and forth across the whole field, and shapes come apart.
  await page.evaluate(() => {
    window.heard = {};
    const { left, right } = window.headset.controllers;
    const from = performance.now();
    const wave = () => {
      const a = Math.sin((performance.now() - from) / 90);
      const b = Math.sin((performance.now() - from) / 700) * 0.35;
      left.quaternion.set(b, 0.5 * a + 0.25, 0, 1);
      right.quaternion.set(b, 0.5 * a - 0.25, 0, 1);
      requestAnimationFrame(wave);
    };
    wave();
  });
  await page.waitForFunction((slice) => window.heard[slice] >= 4, abi.SND_SLICE, { timeout: 30_000 });
  await page.screenshot({ path: 'dist/shots/slicer-xr-cut.png' });
  assert.deepEqual(errors, []);
});
