// Times whole frames in Node: the demo's own tree growing, then a hand that never stops drawing until
// the drawing is full. node demos/capillary/bench.mjs [file.wasm ...]
// The numbers compare builds on one computer. They say nothing about a headset.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const files = process.argv.slice(2);
if (!files.length) files.push('dist/capillary.wasm');
const HZ = 72;

async function open(file) {
  const x = await Experience.load(readFileSync(file));
  const { input } = x;
  const v = abi.IN_VIEWS;
  input[abi.IN_VIEW_COUNT] = 1;
  input[abi.IN_MODE] = abi.MODE_VR;
  input[abi.IN_DT] = 1 / HZ;
  input[abi.IN_RIG + 6] = 1;
  input[abi.IN_HEAD + 1] = 1.6;
  input[abi.IN_HEAD + 6] = 1;
  // As wide as both eyes of a headset together.
  const f = 1 / Math.tan(0.85);
  input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.6, 0, 1], v);
  input.set([f, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], v + 16);
  const hand = abi.IN_HANDS + abi.HAND_STRIDE;
  input[hand + abi.HAND_KIND] = abi.HAND_CONTROLLER;
  input[hand + abi.HAND_TRACKED] = abi.TRACKED_GRIP | abi.TRACKED_AIM;
  input[hand + abi.HAND_GRIP + 6] = 1;
  return x;
}

/** Draws a new line every two seconds, all over a space two metres wide. */
function draw(x, i) {
  const { input } = x;
  const at = abi.IN_HANDS + abi.HAND_STRIDE;
  const t = i / HZ;
  const p = [Math.sin(t * 0.61) * 0.9, 1.5 + Math.sin(t * 0.83 + 1) * 0.6, -1.2 + Math.sin(t * 0.37) * 0.5, 0, 0, 0, 1];
  input.set(p, at + abi.HAND_AIM);
  input.set(p, at + abi.HAND_GRIP);
  input[at + abi.HAND_TRIGGER] = i % (2 * HZ) < 1.8 * HZ ? 0.8 : 0;
}

function measure(x, name, first, frames, each) {
  const ms = new Float64Array(frames);
  let [seen, triangles, draws] = [0, 0, 0];
  for (let i = 0; i < frames; i++) {
    x.input[abi.IN_TIME] = (first + i) / HZ;
    each?.(x, first + i);
    const t = performance.now();
    x.frame();
    ms[i] = performance.now() - t;
    seen = Math.max(seen, x.out[abi.OUT_INSTANCES]);
    triangles = Math.max(triangles, x.out[abi.OUT_TRIANGLES]);
    draws = Math.max(draws, x.out[abi.OUT_DRAWS]);
  }
  ms.sort();
  const at = (q) => ms[Math.floor(q * (frames - 1))].toFixed(3);
  console.log(`  ${name}: median ${at(0.5)} ms, 95% under ${at(0.95)}, 99% under ${at(0.99)}, worst ${at(1)}`);
  console.log(`    most in view: ${seen} instances, ${triangles} triangles, ${draws} draws`);
}

for (const file of files) {
  console.log(`${file} on ${cpus()[0].model}`);
  const x = await open(file);
  measure(x, 'tree growing', 0, 20 * HZ);
  measure(x, 'tree grown', 20 * HZ, 10 * HZ);
  const y = await open(file);
  let i = 0;
  for (; i < 60 * HZ; i++) { draw(y, i); y.frame(); }
  measure(y, 'after a minute of drawing', i, 20 * HZ, draw);
  for (i += 20 * HZ; i < 600 * HZ; i++) { draw(y, i); y.frame(); }
  measure(y, 'after ten minutes', i, 20 * HZ, draw);
}
