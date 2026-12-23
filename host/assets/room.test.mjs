import assert from 'node:assert/strict';
import test from 'node:test';
import { roomPicture } from './room.js';

test('the room picture has linear mips, a warm fitting on +Y and tiling scratch detail', () => {
  const { width, height, format, levels } = roomPicture('bxr-room:5,3,7,0,2.9,0,6,0.6,0.02,0.45');
  assert.equal(format, 0x8058);
  const pixel = (x, y, k) => levels[0][4 * (x + width * y) + k];
  assert.ok(pixel(768, 256, 0) > 210 && pixel(768, 256, 2) < 40);
  assert.ok(pixel(620, 256, 0) < 30);
  assert.ok(levels[0].subarray(0, width * 2).some((v, i) => (i % 4 === 1) && v > 0));
  for (const [i, level] of levels.entries()) assert.equal(level.length, (width >> i) * (height >> i) * 4);
  assert.equal(levels.at(-1).length, 8);
  assert.throws(() => roomPicture('bxr-room:1,2,3,NaN'));
});
