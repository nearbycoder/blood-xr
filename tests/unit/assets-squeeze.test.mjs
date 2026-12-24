// What the blocks look like once a GPU has read them is in tests/e2e/squeeze.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { squeeze } from '../../host/assets/squeeze.js';

const picture = (width, height, at) => Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => at((i >> 2) % width, Math.floor((i >> 2) / width), i & 3));
const speckled = picture(8, 8, (x, y, c) => (c === 3 ? 255 : (x * 31 + y * 57 + c * 13) % 256));

test('each device gets the format it reads, with every mip level', () => {
  for (const [support, colour, plain] of [
    [{ api: 'webgl', astc: true, bptc: true }, 0x93d0, 0x93b0],
    [{ api: 'webgl', bptc: true }, 0x8e8d, 0x8e8c],
    [{ api: 'webgpu', astc: true }, 'astc-4x4-unorm-srgb', 'astc-4x4-unorm'],
    [{ api: 'webgpu', bptc: true }, 'bc7-rgba-unorm-srgb', 'bc7-rgba-unorm'],
  ]) {
    assert.equal(squeeze(speckled, 8, 8, 'colour', support).format, colour);
    const shape = squeeze(speckled, 8, 8, 'shape', support);
    assert.equal(shape.format, plain);
    assert.deepEqual([shape.width, shape.height], [8, 8]);
    assert.deepEqual(shape.levels.map((l) => l.length), [64, 16, 16, 16]);
  }
});

test('without either format, and for odd sizes, it stays plain', () => {
  const none = squeeze(speckled, 8, 8, 'plain', { api: 'webgpu' });
  assert.equal(none.format, 'rgba8unorm');
  assert.deepEqual(none.levels.map((l) => l.length), [256, 64, 16, 4]);
  assert.deepEqual([...none.levels[0]], [...speckled]);
  const odd = squeeze(picture(6, 4, () => 9), 6, 4, 'plain', { api: 'webgl', astc: true });
  assert.equal(odd.format, 0x8058);
});

test('a shape keeps its x in the colours and its y in alpha', () => {
  const { levels } = squeeze(picture(4, 4, (x, y, c) => [40, 200, 255, 255][c]), 4, 4, 'shape', { api: 'webgl' });
  assert.deepEqual([...levels[0].slice(0, 4)], [40, 40, 40, 200]);
  assert.deepEqual([...levels.at(-1)], [40, 40, 40, 200]);
});

test('colours are averaged as light, and other pictures as numbers', () => {
  const checks = picture(4, 4, (x, y, c) => (c === 3 || (x + y) % 2 ? 255 : 0));
  const last = (kind) => squeeze(checks, 4, 4, kind, { api: 'webgl' }).levels.at(-1)[0];
  assert.ok(last('colour') > 175 && last('colour') < 186, `${last('colour')}`);
  assert.equal(last('plain'), 128);
});
