import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { renderTrack } from '../../host/audio/score.js';
import { RATE, analyse } from '../../tools/songs/analyse.mjs';
import { arrange, decode, encode, listen } from '../../tools/songs/score.mjs';
import { attacks, measure } from '../../tools/songs/audit.mjs';

// Music drawn on a known grid, after a silence, at half the rate it is drawn at.
function drawn({ bpm, seed, lead, beats }) {
  const track = renderTrack({ bpm, seed });
  const stems = Object.values(track.stems);
  const loop = stems[0][0].length;
  const out = new Float32Array(Math.round((lead + (beats * 60) / track.bpm) * RATE));
  for (let i = Math.ceil(lead * RATE); i < out.length; i++) {
    const at = Math.round(i * 2 - lead * RATE * 2) % loop;
    for (const [side] of stems) out[i] += side[at] * 1.5;
  }
  return { samples: out, bpm: track.bpm };
}

for (const song of [{ bpm: 127, seed: 5, lead: 1.37, beats: 64 }, { bpm: 92, seed: 9, lead: 0.62, beats: 64 }, { bpm: 158, seed: 23, lead: 2.05, beats: 96 }]) {
  test(`the beat of a song at ${song.bpm} is found from a wrong guess`, () => {
    const { samples, bpm } = drawn(song);
    const found = analyse(samples, { bpm: song.bpm * 1.03 });
    assert.ok(Math.abs(found.bpm - bpm) < 0.02, `${found.bpm} beats a minute`);
    const beats = ((found.offset - song.lead) * bpm) / 60;
    assert.ok(Math.abs(beats - Math.round(beats)) * (60 / bpm) < 0.005, `${beats} beats away`);
    assert.ok(found.drift.every((d) => Math.abs(d) < 0.004), `drifts ${found.drift}`);
    assert.equal(found.hits.length, found.beats * 4);
    assert.equal(found.energy.length, found.beats / 4);
  });
}

test('off-grid syllables rise with the tune and held tones stay empty', () => {
  const samples = new Float32Array(3 * RATE);
  const times = [300, 1343, 2111];
  for (const [k, ms] of times.entries()) {
    for (let i = 0; i < 0.6 * RATE; i++) {
      samples[ms * 24 + i] = 0.45 * Math.sin(2 * Math.PI * (220 + 110 * k) * i / RATE);
    }
  }
  const t = { file: 'test', bpm: 120, beats: 6, energy: '88', offset: 0 };
  const words = times.map(ms => ({ w: 'la', at: ms / 1000, to: ms / 1000 + 0.6 }));
  const events = arrange(t, listen(samples), [{ words }]);
  assert.equal(events.length, times.length);
  for (const [i, e] of events.entries()) {
    assert.ok(Math.abs(e.ms - times[i]) < 10);
    assert.equal(e.kind, 'tune');
    if (i) assert.ok(e.row > events[i - 1].row);
  }
  assert.deepEqual(decode(encode(events), 2).map(n => n.ms), events.map(e => e.ms));
  assert.deepEqual(listen(new Float32Array(RATE)), []);
});

test('the independent audit counts both sides of a pair but only one accent', () => {
  const x = new Float32Array(48000);
  for (const i of [6000, 24000]) x[i] = 1;
  const peaks = attacks(x);
  const result = measure([500, 500, 1300], peaks, 0, 4000);
  assert.equal(result.matched, 2);
  assert.equal(result.covered, 1);
  assert.equal(result.strong, 2);
});

test('single-hand rounds are subsets at every pace and leave time for a swing', () => {
  const tracks = JSON.parse(readFileSync(new URL('../../demos/slicer/songs/charts.json', import.meta.url)));
  for (const t of tracks) {
    for (let level = 0; level <= 2; level++) {
      const hands = decode(t.score, level);
      const times = new Set(hands.map(n => n.ms));
      const solo = decode(t.score, level, true);
      assert.ok(solo.every((n, i) => times.has(n.ms) && (!i || n.ms - solo[i - 1].ms >= 400)), t.file);
      assert.ok(hands.every((n, i) => !i || n.ms - hands[i - 1].ms >= (n.pair || hands[i - 1].pair ? 385 : 255)), t.file);
    }
  }
});

test('a returning line repeats the same moves at its own swung times', () => {
  const t = { file: 'test', bpm: 120, beats: 16, energy: '7777', offset: 0 };
  const lines = [0, 4].map(start => ({
    words: ['here', 'we', 'go'].map((w, i) => ({ w, at: start + i, to: start + i + .8 })),
  }));
  const peaks = [0, 1005, 2010, 4020, 4995, 6015].map((ms, i) => ({
    ms, strength: 2, kick: 0, lead: 2, snare: 0, hat: 0, tone: .7, pitch: 60 + (i % 3) * 4 + (i >= 3 ? 3 : 0),
  }));
  const events = arrange(t, peaks, lines);
  assert.deepEqual(events.map(p => p.ms), peaks.map(p => p.ms));
  const contour = e => [e.row, e.turn, e.width];
  assert.deepEqual(events.slice(0, 3).map(contour), events.slice(3).map(contour));
});

test('a kick is low, a clap is horizontal and a hat stays close', () => {
  const t = { file: 'test', bpm: 120, beats: 8, energy: '66', offset: 0 };
  const peaks = ['kick', 'snare', 'hat'].map((kind, i) => ({
    ms: i * 1000, strength: 1, kick: 0, lead: 0, snare: 0, hat: 0, tone: 0, pitch: 60, [kind]: 1,
  }));
  const [kick, clap, hat] = arrange({ ...t, mix: [1, 1, 1, 1] }, peaks, []);
  assert.equal(kick.row, -3);
  assert.equal(clap.turn, 0);
  assert.equal(hat.width, 0);
});
