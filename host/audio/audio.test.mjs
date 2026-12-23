import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../abi.js';
import { RATE, loudness, peak } from './dsp.js';
import { BEATS, STEMS, compose, renderTrack } from './score.js';
import { SOUNDS, VARIATIONS, synthesize, targetOf } from './sounds.js';

const NAMES = Object.fromEntries(Object.entries(abi).filter(([k]) => /^SND_(?!USER)/.test(k)).map(([k, v]) => [v, k]));
const ms = (n) => Math.round((n / 1000) * RATE);

test('the meter reads what BS.1770 says it should', () => {
  // A full-scale 997 Hz sine on one channel is -3.01 LUFS.
  const sine = Float32Array.from({ length: RATE }, (_, i) => Math.sin((2 * Math.PI * 997 * i) / RATE));
  assert.ok(Math.abs(loudness(sine) + 3.01) < 0.05, `${loudness(sine)}`);
});

test('every sound in the contract is built in, clean and level', () => {
  assert.deepEqual([...SOUNDS].sort((a, b) => a - b), Object.keys(NAMES).map(Number).sort((a, b) => a - b));
  let low = Infinity;
  let high = -Infinity;
  for (const id of SOUNDS) {
    for (let v = 0; v < VARIATIONS; v++) {
      const x = synthesize(id, v);
      const name = `${NAMES[id]} ${v}`;
      assert.ok(x.every(Number.isFinite), `${name} has a NaN`);
      assert.ok(peak(x) < 0.891, `${name} peaks at ${peak(x)}, above -1 dBFS`);
      assert.ok(x.length < RATE * 1.3, `${name} is long`);
      // Silent at both ends, and no step into or out of the sound.
      assert.ok(Math.abs(x[0]) < 0.002 && Math.abs(x.at(-1)) < 1e-5, `${name} starts at ${x[0]}`);
      assert.ok(peak(x.subarray(0, 3)) < 0.06, `${name} jumps in at ${peak(x.subarray(0, 3))}`);
      assert.ok(peak(x.subarray(x.length - ms(4))) < 0.003, `${name} is cut off`);
      const mean = x.reduce((a, b) => a + b, 0) / x.length;
      assert.ok(Math.abs(mean) < 0.002, `${name} has an offset of ${mean}`);
      const level = loudness(x);
      assert.ok(Math.abs(level - targetOf(id)) < 0.5, `${name} is ${level} LUFS, not ${targetOf(id)}`);
      low = Math.min(low, level);
      high = Math.max(high, level);
    }
  }
  console.log(`  ${low.toFixed(1)} to ${high.toFixed(1)} LUFS`);
  assert.ok(high - low < 8.5, 'the whole set stays within 8.5 LU');
});

test('variations differ, and come out the same every time', () => {
  for (const id of SOUNDS) {
    const [a, b, again] = [synthesize(id, 0), synthesize(id, 1), synthesize(id, 0)];
    assert.deepEqual(a, again);
    let difference = 0;
    let energy = 0;
    for (let i = 0; i < a.length; i++) {
      difference += (a[i] - b[i]) ** 2;
      energy += a[i] ** 2;
    }
    assert.ok(difference > energy * 0.05, `${NAMES[id]} repeats itself`);
  }
});

test('a track loops without a seam', () => {
  for (const [bpm, seed] of [[120, 1], [97, 2], [173, 5]]) {
    const track = renderTrack({ bpm, seed });
    assert.ok(Math.abs(track.bpm / bpm - 1) < 2e-6);
    const length = track.stems.drums[0].length;
    assert.ok(Math.abs(length / RATE - (BEATS * 60) / track.bpm) < 1e-9);
    const mix = new Float32Array(length);
    for (const name of STEMS) {
      for (const x of track.stems[name]) {
        assert.equal(x.length, length);
        assert.ok(x.every(Number.isFinite));
        // The step across the seam is no bigger than the steps the note there makes anyway.
        let near = 0;
        for (let i = 1; i < ms(2); i++) near = Math.max(near, Math.abs(x[i] - x[i - 1]), Math.abs(x.at(-i) - x.at(-i - 1)));
        assert.ok(Math.abs(x[0] - x.at(-1)) <= near * 1.5 + 1e-4, `${name} clicks at the loop: ${x[0] - x.at(-1)}, ${near}`);
      }
      track.stems[name][0].forEach((v, i) => { mix[i] += v; });
    }
    assert.ok(peak(mix) < 0.8, `the mix peaks at ${peak(mix)}`);
  }
});

test('a score is a pure function of tempo and seed, on the grid and in key', () => {
  assert.deepEqual(compose({ bpm: 128, seed: 9 }), compose({ bpm: 128, seed: 9 }));
  const roots = new Set();
  for (let seed = 1; seed < 40; seed++) {
    const { stems, root } = compose({ seed });
    roots.add(JSON.stringify(stems.lead));
    for (const name of STEMS) {
      assert.ok(stems[name].length > 7);
      for (const note of stems[name]) {
        assert.ok(note.beat >= 0 && note.beat < BEATS && Number.isInteger(note.beat * 4));
        if (name === 'drums') continue;
        const step = (((note.midi - root) % 12) + 12) % 12;
        assert.ok([0, 2, 3, 5, 7, 8, 10].includes(step), `seed ${seed}: ${name} plays ${step}`);
      }
    }
  }
  assert.ok(roots.size > 35, 'seeds sound different');
});
