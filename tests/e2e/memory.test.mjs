// What an experience and the panel are given is empty at first, whatever its memory held before. No browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';
import { Panel } from '../../host/live/panel.js';

const module = new WebAssembly.Module(readFileSync('dist/hello.wasm'));
const Real = WebAssembly.Instance;

/** Instances whose memory comes full of ones, as it may after use. */
function used(t) {
  WebAssembly.Instance = class {
    constructor(...from) {
      const { exports } = new Real(...from);
      this.exports = { ...exports, blood_alloc: (bytes, align) => {
        const at = exports.blood_alloc(bytes, align) >>> 0;
        new Uint8Array(exports.memory.buffer, at, bytes).fill(0x3f);
        return at;
      } };
    }
  };
  t.after(() => { WebAssembly.Instance = Real; });
}

function inVR(x) {
  x.input[abi.IN_DT] = 1 / 72;
  x.input[abi.IN_VIEW_COUNT] = 2;
  x.input[abi.IN_MODE] = abi.MODE_VR;
  x.input.set([0, 1.6, 0, 0, 0, 0, 1], abi.IN_HEAD);
  for (let v = 0; v < 2; v++) {
    x.input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.6, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.1, 0], abi.IN_VIEWS + v * abi.VIEW_STRIDE);
  }
}

test('an experience starts with an empty frame', (t) => {
  used(t);
  const x = new Experience(new WebAssembly.Instance(module, {}).exports);
  assert.ok(x.input.every((v) => v === 0));
  assert.ok(x.out.every((v, i) => v === 0 || i === abi.OUT_MESH_REV || i === abi.OUT_MATERIAL_REV), 'and has drawn nothing');
});

test('the panel opens at its button', (t) => {
  used(t);
  const panel = Panel.create(module, () => {});
  const x = new Experience(new WebAssembly.Instance(module, {}).exports);
  panel.wrap(x);
  inVR(x);
  x.frame();
  assert.ok(!panel.open);
  panel.toggle();
  inVR(x);
  x.frame();
  assert.ok(panel.open);
  assert.ok(panel.added.draws > 0, 'and is drawn');
});
