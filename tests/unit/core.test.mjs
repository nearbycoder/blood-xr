import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

test('the shared buffers start empty, whatever the memory held before', () => {
  const memory = new WebAssembly.Memory({ initial: 4 });
  new Uint8Array(memory.buffer).fill(0x5a);
  let top = 64;
  const x = new Experience({
    memory,
    blood_alloc: (bytes) => (top += Math.ceil(bytes / 16) * 16) - Math.ceil(bytes / 16) * 16,
    bxr_boot(at) {
      const cfg = new Uint32Array(memory.buffer, at, abi.CFG_WORDS);
      cfg[abi.CFG_VERSION] = abi.VERSION;
      cfg[abi.CFG_MAX_INSTANCES] = cfg[abi.CFG_MAX_DRAWS] = cfg[abi.CFG_MAX_EVENTS] = 4;
      return 1n;
    },
  });
  for (const name in x.size) {
    assert.equal(x[name].length, x.size[name]);
    assert.ok(x[name].every((v) => v === 0), name);
  }
});
