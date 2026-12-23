// Times whole frames of demos/basin in Node, still, running and stirred: node demos/basin/bench.mjs [file.wasm]
import { readFileSync } from 'node:fs';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const x = await Experience.load(readFileSync(process.argv[2] ?? 'dist/basin.wasm'));
const { input } = x;
input[abi.IN_VIEW_COUNT] = 1;
input[abi.IN_DT] = 1 / 72;
input[abi.IN_HEAD + 1] = 1.36;
input[abi.IN_HEAD + 6] = 1;
input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.36, -0.3, 1], abi.IN_VIEWS);
input.set([0.9, 0, 0, 0, 0, 1.6, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], abi.IN_VIEWS + 16);
const times = [];
let mesh = 0;
const sink = {
  setMesh() {}, setMaterials() {},
  streamMesh(id, v, words, i, count) { mesh = words / 8; },
};
for (let i = 0; i < +(process.argv[3] ?? 720); i++) {
  x.input[abi.IN_TIME] = i / 72;
  const t = performance.now();
  x.frame();
  const mid = performance.now();
  x.sync(sink);
  times.push([mid - t, performance.now() - mid]);
}
console.log(x.command(JSON.stringify({ op: 'tool', name: 'describe', args: {} })));
const part = (from, to, k) => times.slice(from, to).map((t) => t[k]).sort((a, b) => a - b);
for (const [name, from, to] of [['first 100', 0, 100], ['later', times.length - 300, times.length]]) {
  const t = part(from, to, 0), s = part(from, to, 1);
  const at = (l, q) => l[Math.floor((l.length - 1) * q)].toFixed(3);
  // Other work on the computer only ever adds time, so the quickest stretch is the truest.
  let best = Infinity;
  for (let i = from; i + 24 <= to; i += 12) best = Math.min(best, +at(part(i, i + 24, 0), 0.5));
  console.log(`${name}: frame best ${best.toFixed(3)} median ${at(t, 0.5)} p95 ${at(t, 0.95)} max ${at(t, 1)} ms, sync median ${at(s, 0.5)} p95 ${at(s, 0.95)}, ${mesh} vertices`);
}
