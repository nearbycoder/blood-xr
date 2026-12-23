// Times whole frames of demos/bench-world in Node: node demos/bench-world/bench.mjs [file.wasm ...]
import { readFileSync } from 'node:fs';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const files = process.argv.slice(2);
if (!files.length) files.push('dist/bench-world.wasm');
const MODES = ['static', 'moving', 'churn 500', 'batch', 'blended', 'children', 'one pick'];

async function open(file, n, mode) {
  const x = await Experience.load(readFileSync(file));
  const { input } = x;
  const v = abi.IN_VIEWS;
  input[abi.IN_VIEW_COUNT] = 1;
  for (let i = 0; i < 4; i++) input[v + i * 5] = 1;
  const f = 1 / Math.tan(0.55);
  input.set([f / 1.7, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], v + 16);
  input[abi.IN_DESKTOP + abi.DESK_X] = n;
  input[abi.IN_DESKTOP + abi.DESK_Y] = mode;
  return x;
}

function round(x, frames) {
  const t = performance.now();
  for (let i = 0; i < frames; i++) x.frame();
  return ((performance.now() - t) / frames) * 1000;
}

// Two is next to nothing, and the least that asks for this and not for the headset's benchmark.
for (const n of [2, 1000, 10000, 50000]) {
  for (let mode = 0; mode < MODES.length; mode++) {
    if (n === 2 && mode) continue;
    const xs = await Promise.all(files.map((file) => open(file, n, mode)));
    const best = files.map(() => Infinity);
    const frames = Math.max(20, Math.min(2000, 4e6 / (n + 500)));
    // Interleaved rounds, so a clock change hits every file alike.
    for (let r = 0; r < 15; r++) xs.forEach((x, i) => (best[i] = Math.min(best[i], round(x, frames))));
    const { out } = xs[0];
    console.log(
      `${String(n).padStart(6)} ${MODES[mode].padEnd(10)}`,
      best.map((us) => `${us.toFixed(1)} us`.padStart(11)).join(''),
      `  drawn ${out[abi.OUT_INSTANCES]} in ${out[abi.OUT_DRAWS]}`,
    );
  }
}
