// The baker that every world's sounds.mjs goes through.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { RATE } from '../../host/audio/dsp.js';
import { bakeText, hall, halve, tone, voice, wav16, wav8 } from '../../tools/sounds.mjs';

test('a wav says what is in it, and loud samples are cut instead of wrapping round', () => {
  const wide = wav16([0, 1, -1, 3, -3], 24000);
  assert.deepEqual(
    [wide.toString('latin1', 0, 4), wide.readUInt32LE(4), wide.readUInt32LE(24), wide.readUInt32LE(28), wide.readUInt16LE(34), wide.readUInt32LE(40)],
    ['RIFF', 46, 24000, 48000, 16, 10],
  );
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => wide.readInt16LE(44 + i * 2)), [0, 32767, -32767, 32767, -32767]);
  const narrow = wav8([0, 1, -1, 3, -3], 6000);
  assert.deepEqual([...narrow.subarray(44)], [128, 255, 1, 255, 0]);
  assert.equal(wav8([], 6000).length, 44);
});

test('carrying the error keeps the level of what is too quiet for 8 bits', () => {
  const quiet = new Float32Array(4000).fill(0.3 / 127);
  const mean = (b) => b.subarray(44).reduce((n, v) => n + v - 128, 0) / 4000;
  assert.equal(mean(wav8(quiet, 8000)), 0);
  assert.ok(mean(wav8(quiet, 8000, true)) > 0.1);
});

test('half the samples keep a low tone and lose one they cannot hold', () => {
  const at = (hz) => Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE));
  const peak = (x) => x.subarray(100, -100).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.equal(halve(at(500)).length, 2400);
  assert.ok(peak(halve(at(500))) > 0.95);
  assert.ok(peak(halve(at(20000))) < 0.01);
});

test('an instrument stays inside its time, and a hall only goes on after it', () => {
  const out = new Float32Array(RATE);
  voice(out, { at: 0.25, length: 0.25, hz: () => 220, gain: 0.5, overtones: [1, 0.5] });
  tone(out, { at: 0.9, length: 0.5, hz: 440, overtones: [1], shape: () => 0.2 });
  assert.ok(out.subarray(0, RATE / 4).every((v) => v === 0));
  assert.ok(out.subarray(RATE / 2 + 1, RATE * 0.9 - 1).every((v) => v === 0));
  assert.ok(out.every(Number.isFinite));
  hall(out, 0.3);
  assert.ok(out.subarray(0, RATE / 4).every((v) => v === 0));
  assert.ok(out.subarray(RATE / 2 + 1, RATE * 0.9).some((v) => v !== 0));
});

test('the same sounds give the same file, and one that is too long is refused by name', (t) => {
  // What is built goes to dist/, which git leaves alone.
  const folder = new URL('../../dist/test-sounds/', import.meta.url);
  mkdirSync(folder, { recursive: true });
  t.mock.method(console, 'log', () => {});
  const read = () => readFileSync(new URL('sounds.blood', folder), 'utf8');
  const hiss = (length) => ({
    HISS: { says: 'Air.', rate: 6000, length, level: -20, make: (out, random) => out.forEach((_, i) => { out[i] = random() - 0.5; }) },
  });
  bakeText(folder, 'game', hiss(0.1), { named: (n) => `S_${n}` });
  const first = read();
  bakeText(folder, 'game', hiss(0.1), { named: (n) => `S_${n}` });
  assert.equal(read(), first);
  assert.match(first, /namespace game\n\n\/\/\/ Air\.\nconst S_HISS: str = "data:audio\/wav;base64,UklGR/);
  assert.throws(() => bakeText(folder, 'game', hiss(1)), /HISS is \d+ bytes of text, over 4096/);
  assert.equal(read(), first, 'a refused sound leaves the file alone');
});
