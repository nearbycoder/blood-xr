// Times start-up and whole frames in Node: node demos/heart/bench.mjs [file.wasm ...]
// The numbers compare builds on one computer. They say nothing about a headset.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const files = process.argv.slice(2);
if (!files.length) files.push('dist/heart.wasm');
const HZ = 72;

/** A page's first view, with a mouse for a hand. */
function sit({ input }) {
  const v = abi.IN_VIEWS;
  input[abi.IN_VIEW_COUNT] = 1;
  input[abi.IN_DT] = 1 / HZ;
  input[abi.IN_HEAD + 1] = 1.6;
  input[abi.IN_HEAD + 6] = 1;
  for (let i = 0; i < 4; i++) input[v + i * 5] = 1;
  input[v + 13] = -1.6;
  const f = 1 / Math.tan(0.55);
  input.set([f / 1.78, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], v + 16);
  const hand = abi.IN_HANDS + abi.HAND_STRIDE;
  input[hand + abi.HAND_KIND] = abi.HAND_CONTROLLER;
  input[hand + abi.HAND_TRACKED] = abi.TRACKED_GRIP | abi.TRACKED_AIM;
  input[hand + abi.HAND_GRIP + 6] = input[hand + abi.HAND_AIM + 6] = 1;
}

for (const file of files) {
  const bytes = readFileSync(file);
  const starts = [];
  let x;
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    x = await Experience.load(bytes);
    starts.push(performance.now() - t);
  }
  console.log(`${file} on ${cpus()[0].model}: ready in ${Math.min(...starts).toFixed(0)} ms at best, ${Math.max(...starts).toFixed(0)} at worst`);
  sit(x);
  // Left alone, the page slices the heart after 9 s and takes it apart 18 s later, so one run sees it all.
  for (const [name, from] of [['whole', 60], ['sliced', HZ * 11], ['apart', HZ * 29]]) {
    x = await Experience.load(bytes);
    sit(x);
    const ms = [];
    let [draws, triangles] = [0, 0];
    for (let i = 0; i < from + HZ * 7; i++) {
      // The cursor moves over the heart, so something is always being named.
      const hover = name === 'whole' ? 0.2 : 0.25;
      x.input[abi.IN_DESKTOP + abi.DESK_X] = Math.sin(i / 40) * hover;
      x.input[abi.IN_DESKTOP + abi.DESK_Y] = Math.cos(i / 53) * hover - 0.1;
      const t = performance.now();
      x.frame();
      if (i < from) continue;
      ms.push(performance.now() - t);
      draws = Math.max(draws, x.out[abi.OUT_DRAWS]);
      triangles = Math.max(triangles, x.out[abi.OUT_TRIANGLES]);
    }
    ms.sort((a, b) => a - b);
    const at = (q) => ms[Math.floor(q * (ms.length - 1))].toFixed(3);
    console.log(`  ${name.padEnd(7)} median ${at(0.5)} ms, 95% under ${at(0.95)}, worst ${at(1)}; ${draws} draws, ${triangles} triangles`);
  }
}
