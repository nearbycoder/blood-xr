import assert from 'node:assert/strict';
import test from 'node:test';
import { renderTrack } from '../../host/audio/score.js';
import { RATE, analyse } from '../../tools/songs/analyse.mjs';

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
