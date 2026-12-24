import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import test from 'node:test';
import { thin } from '../../tools/thin.mjs';

test('a tone is as loud at any lower rate, whether it divides the higher one or not', () => {
  const tone = Float32Array.from({ length: 48_000 }, (_, i) => Math.sin((2 * Math.PI * 500 * i) / 48_000));
  for (const rate of [4000, 7000, 9000, 11_000, 12_000, 22_050]) {
    const low = thin(tone, 48_000 / rate).slice(100, -100);
    const loud = Math.sqrt(low.reduce((sum, v) => sum + v * v, 0) / low.length);
    assert.ok(Math.abs(loud - Math.SQRT1_2) < 0.02, `${rate}: ${loud}`);
  }
});

test('no sound in a module is silence', () => {
  let heard = 0;
  for (const root of ['demos', 'engine']) for (const name of readdirSync(root)) {
    const file = `${root}/${name}/sounds.blood`;
    if (!existsSync(file)) continue;
    for (const [, sound, text] of readFileSync(file, 'utf8').matchAll(/const (\w+)[^\n]*"data:audio\/wav;base64,([^"]+)"/g)) {
      const samples = [...Buffer.from(text, 'base64').subarray(44)];
      // Silence with a click here and there is what a wrong rate leaves.
      const loud = samples.filter((v) => Math.abs(v - 128) > 2).length / samples.length;
      assert.ok(loud > 0.1, `${file}: ${sound} is ${Math.round(100 - loud * 100)}% silence`);
      heard++;
    }
  }
  assert.ok(heard > 40, `${heard}`);
});
