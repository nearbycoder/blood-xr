// Times whole frames in Node at places along the artery: node demos/bloodstream/bench.mjs [file.wasm] [--split]
import { readFileSync } from 'node:fs';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';
import { FARTHEST, centre } from './path.js';

const bytes = readFileSync(process.argv.slice(2).find((a) => a.endsWith('.wasm')) ?? 'dist/bloodstream.wasm');
let t = performance.now();
const x = await Experience.load(bytes);
console.log(`start-up ${(performance.now() - t).toFixed(0)} ms`);
let { input } = x;
const f = 1 / Math.tan(0.55);
const v = abi.IN_VIEWS;

/** Looks along -Z from s metres in, with the mouse's hand pointing ahead. */
function stand(s, wide) {
  const [px, py, pz] = centre(s);
  // The buffers move when memory grows.
  input = x.input;
  input[abi.IN_VIEW_COUNT] = 1;
  input[abi.IN_DT] = 1 / 72;
  input.set([px, py, pz, 0, 0, 0, 1], abi.IN_HEAD);
  input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -px, -py, -pz, 1], v);
  input.set([f / wide, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], v + 16);
  const h = abi.IN_HANDS + abi.HAND_STRIDE;
  input[h + abi.HAND_KIND] = abi.HAND_CONTROLLER;
  input[h + abi.HAND_TRACKED] = abi.TRACKED_GRIP | abi.TRACKED_AIM;
  input.set([px + 0.13, py - 0.16, pz - 0.5, 0, 0, 0, 1], h + abi.HAND_GRIP);
  input.set([px + 0.13, py - 0.16, pz - 0.55, 0, Math.sin(x.input[0]) * 0.1, 0, 0.995], h + abi.HAND_AIM);
}

const each = [];
const keep = { setMesh: (id, vertices, indices) => { each[id] = indices.length / 3; }, setMaterials() {} };

/** Triangles of the last frame's five largest draws. */
function largest() {
  const parts = [];
  for (let at = 0; at < x.out[abi.OUT_DRAWS] * abi.DRAW_STRIDE; at += abi.DRAW_STRIDE) {
    const count = x.draws[at + abi.DRAW_COUNT];
    const mesh = x.draws[at + abi.DRAW_MESH];
    parts.push([count * each[mesh], `${count} x ${each[mesh]}`]);
  }
  return parts.sort((p, q) => q[0] - p[0]).slice(0, 8).map((p) => p[1]).join(', ');
}

for (const s of [0, 8, 12, 20, 30, 40, 50, FARTHEST]) {
  const times = [];
  let most = 0;
  for (let i = 0; i < 600; i++) {
    input[abi.IN_TIME] += 1 / 72;
    stand(s, 16 / 9);
    t = performance.now();
    x.frame();
    times.push(performance.now() - t);
    most = Math.max(most, x.out[abi.OUT_TRIANGLES]);
  }
  x.sync(keep);
  times.sort((a, b) => a - b);
  const at = (p) => times[Math.floor(times.length * p)].toFixed(2);
  console.log(`${String(s).padStart(3)} m  median ${at(0.5)} ms  p95 ${at(0.95)} ms  ${x.out[abi.OUT_DRAWS]} draws  at most ${most} triangles  ${x.out[abi.OUT_INSTANCES]} things`);
  if (process.argv.includes('--split')) console.log(`      ${largest()}`);
}
