// What people and agents read when a world's code stops.
import assert from 'node:assert/strict';
import test from 'node:test';
import { explain } from '../../host/edit/reload.js';

const stopped = (...lines) => Object.assign(new WebAssembly.RuntimeError('unreachable'), { stack: ['RuntimeError: unreachable', ...lines].join('\n') });
const asserted = () => {
  const memory = new WebAssembly.Memory({ initial: 1 });
  new Uint32Array(memory.buffer, 64, 1)[0] = 9;
  return { e: { memory, __blood_last_trap_ptr: () => 64 } };
};

test('a trap says what went wrong and in which functions, whichever way the page got the code', () => {
  const names = ['module.wasm..L__blood_wasm_record_trap_id', 'module.wasm.__blood_trap_assertion_failed_id', 'module.wasm.blood$foggy_harbour_foggy_harbour.update$0123456789abcdef', 'module.wasm.bxr_frame'];
  const from = {
    bytes: (name) => `    at ${name} (wasm://wasm/module.wasm-00ab5c1a:wasm-function[20]:0x272c)`,
    download: (name) => `    at ${name} (https://192.168.0.2:8443/live/1/hello.wasm?v=2:wasm-function[20]:0x272c)`,
    firefox: (name) => `${name}@https://192.168.0.2:8443/live/1/hello.wasm:wasm-function[20]:0x272c`,
  };
  for (const [way, line] of Object.entries(from)) {
    const said = explain(asserted(), stopped(...names.map(line), '    at Experience.frame (https://192.168.0.2:8443/host/core.js:184:12)'));
    assert.equal(said, 'The experience stopped: an assertion failed (often a despawned entity still in use), in foggy_harbour.update, called by bxr_frame.', way);
  }
});

test('without names in the build it still says why', () => {
  assert.equal(explain(asserted(), stopped('    at wasm://wasm/00a33992:wasm-function[20]:0x272c')), 'The experience stopped: an assertion failed (often a despawned entity still in use).');
});
