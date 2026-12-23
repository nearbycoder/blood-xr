import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

test('an experience starts with empty buffers, whatever was in memory before', () => {
  const memory = new WebAssembly.Memory({ initial: 4 });
  new Uint8Array(memory.buffer).fill(0xff);
  let next = 16;
  const x = new Experience({
    memory,
    blood_alloc(bytes) {
      const at = next;
      next += Math.ceil(bytes / 16) * 16;
      return at;
    },
    bxr_boot(cfg) {
      const words = new Uint32Array(memory.buffer, cfg, abi.CFG_WORDS).fill(0);
      words[abi.CFG_VERSION] = abi.VERSION;
      words[abi.CFG_MAX_INSTANCES] = words[abi.CFG_MAX_DRAWS] = words[abi.CFG_MAX_EVENTS] = 8;
      return 1n;
    },
  });
  for (const name in x.size) assert.ok(new Uint32Array(memory.buffer, x.at[name], x.size[name]).every((word) => word === 0), name);
});
