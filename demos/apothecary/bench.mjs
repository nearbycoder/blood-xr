// Times whole frames of demos/apothecary in Node, calm and with the busiest wonders going on:
// node demos/apothecary/bench.mjs [file.wasm]
import { readFileSync } from 'node:fs';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const x = await Experience.load(readFileSync(process.argv[2] ?? 'dist/apothecary.wasm'));
const { input } = x;
input[abi.IN_VIEW_COUNT] = 1;
input[abi.IN_DT] = 1 / 72;
input[abi.IN_HEAD + 1] = 1.5;
input[abi.IN_HEAD + 2] = 0.3;
input[abi.IN_HEAD + 6] = 1;
input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.5, -0.3, 1], abi.IN_VIEWS);
input.set([0.9, 0, 0, 0, 0, 1.6, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], abi.IN_VIEWS + 16);
const sink = { setMesh() {}, setMaterials() {}, streamMesh() {} };
let time = 0;
function run(name, frames) {
  const times = [];
  let draws = 0, triangles = 0;
  for (let i = 0; i < frames; i++) {
    time += 1 / 72;
    x.input[abi.IN_TIME] = time;
    const t = performance.now();
    x.frame();
    times.push(performance.now() - t);
    x.sync(sink);
    draws = Math.max(draws, x.out[abi.OUT_DRAWS]);
    triangles = Math.max(triangles, x.out[abi.OUT_TRIANGLES]);
  }
  const sorted = (l) => [...l].sort((a, b) => a - b);
  // Other work on the computer only ever adds time, so the quickest stretch is the truest.
  let best = Infinity;
  for (let i = 0; i + 24 <= frames; i += 12) best = Math.min(best, sorted(times.slice(i, i + 24))[12]);
  const all = sorted(times);
  console.log(`${name.padEnd(16)} best ${best.toFixed(3)} median ${all[frames >> 1].toFixed(3)} p95 ${all[Math.floor(frames * 0.95)].toFixed(3)} ms, ${draws} draws, ${triangles} triangles`);
}
const verb = (name, args = {}) => JSON.parse(x.command(JSON.stringify({ op: 'tool', name, args }))).result;
run('warming up', 200);
run('calm', 300);
for (const number of [2, 6, 12, 15, 18, 20, 21, 29, 37]) {
  const name = verb('wonder', { number });
  run(name, 300);
  verb('tidy');
  run('  tidied', 90);
}
