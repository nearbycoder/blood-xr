import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { generate } from '../../tools/gen-abi.mjs';

test('host/abi.js matches engine/abi/abi.blood', () => {
  assert.equal(readFileSync(new URL('../../host/abi.js', import.meta.url), 'utf8'), generate());
});
