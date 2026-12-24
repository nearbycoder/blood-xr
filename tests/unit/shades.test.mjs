import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as abi from '../../host/abi.js';

test('every shade has a number of its own, small enough for the renderers', () => {
  const shades = Object.entries(abi).filter(([name]) => name.startsWith('SHADE_'));
  const taken = new Map();
  for (const [name, n] of shades) {
    assert.ok(!taken.has(n), `${name} and ${taken.get(n)} are both ${n}`);
    assert.ok(n < 128, `${name} is ${n}, and there are seven bits for it`);
    taken.set(n, name);
  }
});

test('the numbers written into the WebGPU shaders are those of the engine', () => {
  let checked = 0;
  for (const file of ['shaders', 'surfaces', 'gore']) {
    for (const [, name, n] of readFileSync(new URL(`../../host/gpu/${file}.js`, import.meta.url), 'utf8').matchAll(/^const ([A-Z_]+) = (\d+)u;/gm)) {
      if (!(`SHADE_${name}` in abi)) continue;
      assert.equal(Number(n), abi[`SHADE_${name}`], `${name} in host/gpu/${file}.js`);
      checked++;
    }
  }
  assert.ok(checked > 8);
});
