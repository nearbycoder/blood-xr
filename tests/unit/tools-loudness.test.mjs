// The sums of tools/loudness.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { falls, levels } from '../../tools/loudness.mjs';

const near = (is, want) => assert.ok(Math.abs(is - want) < 0.05, `${is} is not about ${want}`);
const ear = [0, 1.6, 0];

test('distance takes 6 dB for each doubling, from where the sound carries to', () => {
  assert.equal(falls([0, 1.6, -0.3], ear), 0);
  near(falls([0, 1.6, -2], ear), 6.02);
  near(falls([0, 1.6, -10], ear), 20);
  assert.equal(falls([0, 1.6, -10], ear, 10), 0);
  near(falls([0, 1.6, -40], ear, 10), 12.04);
  // Inside the head, and an older world whose events say nothing of how far they carry.
  assert.equal(falls([NaN, 0, 0], ear), 0);
  near(falls([0, 1.6, -2], ear, 0), 6.02);
});

test('sounds are listed by what arrives, and those that are lost are named', () => {
  const heard = [
    { id: 0, gain: 1, place: [NaN, 0, 0], ear }, // A deliberately silent action.
    { id: 1, gain: 1, place: [0, 1.6, -0.5], ear }, { id: 1, gain: 0.5, place: [0, 1.6, -0.5], ear }, { id: 1, gain: 9, place: [0, 1.6, -0.5], ear },
    { id: 2, gain: 1, place: [0, 1.6, -20], ear }, { id: 3, gain: 1, place: [NaN, 0, 0], ear }, { id: 4, gain: 0.01, place: [NaN, 0, 0], ear },
  ];
  const known = { 1: { level: -20, name: 'shot' }, 2: { level: -20, name: 'moan' }, 3: { name: 'gone' }, 4: { level: -20, name: 'tick' } };
  const list = levels(heard, known);
  const by = Object.fromEntries(list.map((s) => [s.name, s]));
  assert.ok(!list.some((sound) => sound.id === 0));
  assert.equal(list[0].name, 'shot');
  assert.deepEqual([by.shot.times, by.shot.level, by.shot.warning], [3, -20, '']);
  near(by.shot.quietest, -26.02);
  near(by.shot.loudest, -20 + 12.04);
  near(by.moan.level, -46.02);
  assert.match(by.moan.warning, /26 dB under the loudest/);
  assert.match(by.tick.warning, /hardly to be heard/);
  assert.match(by.gone.warning, /could not be read/);
  assert.deepEqual([by.moan.farthest, by.tick.farthest], [20, 0]);
  assert.deepEqual(levels([], {}), []);
});
