import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../abi.js';
import { isZeroToOne, VIEW_FLOATS, writeView } from './view.js';

const NEAR = 0.1;
const FAR = 100;

/** A camera at (1, 2, 3) turned 90 degrees to the left, so it looks along -X. */
function camera(zeroToOne) {
  const input = new Float32Array(abi.IN_WORDS);
  input.set([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 3, -2, -1, 1], abi.IN_VIEWS);
  const zz = zeroToOne ? FAR / (NEAR - FAR) : (FAR + NEAR) / (NEAR - FAR);
  const wz = (zeroToOne ? 1 : 2) * ((FAR * NEAR) / (NEAR - FAR));
  // The off-centre terms are what a headset's eyes have.
  input.set([1.2, 0, 0, 0, 0, 1.5, 0, 0, -0.2, 0.1, zz, -1, 0, 0, wz, 0], abi.IN_VIEWS + 16);
  return input;
}

function project(out, x, y, z) {
  const row = (r) => out[r] * x + out[4 + r] * y + out[8 + r] * z + out[12 + r];
  return [row(0) / row(3), row(1) / row(3), row(2) / row(3)];
}

const close = (a, b, e = 1e-4) => assert.ok(Math.abs(a - b) < e, `${a} is not near ${b}`);

for (const zeroToOne of [false, true]) {
  test(`depth is reversed from ${zeroToOne ? '0..1' : '-1..1'}`, () => {
    const input = camera(zeroToOne);
    const out = new Float32Array(VIEW_FLOATS);
    writeView(out, 0, input, 0, zeroToOne);
    close(project(out, 1 - NEAR, 2, 3)[2], 1);
    close(project(out, 1 - FAR, 2, 3)[2], 0);
    assert.deepEqual([...out.subarray(16, 19)], [1, 2, 3]);
    assert.equal(isZeroToOne(input, abi.IN_VIEWS + 16, NEAR), zeroToOne);
  });
}

test('sky rays agree with the projection', () => {
  const out = new Float32Array(VIEW_FLOATS);
  writeView(out, 0, camera(false), 0, false);
  for (const [x, y] of [[-1, -1], [1, 0.5], [0, 0]]) {
    const at = [0, 1, 2].map((i) => out[16 + i] + 5 * (out[48 + i] + x * out[52 + i] + y * out[56 + i]));
    const ndc = project(out, ...at);
    close(ndc[0], x);
    close(ndc[1], y);
  }
});
