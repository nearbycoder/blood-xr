import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

test('a frame starts from zeros, whatever the memory held before', () => {
  // Stands in for a module whose allocator returns blocks that starting up has used.
  const memory = new WebAssembly.Memory({ initial: 64 });
  new Uint8Array(memory.buffer).fill(0x7f);
  let next = 1024;
  const exports = {
    memory,
    blood_alloc: (bytes) => { const at = next; next += (bytes + 15) & ~15; return at; },
    blood_free() {},
    bxr_boot(at) {
      const words = new Uint32Array(memory.buffer, at, abi.CFG_WORDS);
      words[abi.CFG_VERSION] = abi.VERSION;
      words[abi.CFG_MAX_INSTANCES] = words[abi.CFG_MAX_DRAWS] = words[abi.CFG_MAX_EVENTS] = 4;
      return 1n;
    },
  };
  const { input } = new Experience(exports);
  assert.equal(input.length, abi.IN_WORDS);
  assert.ok(input.every((v) => v === 0));
});
