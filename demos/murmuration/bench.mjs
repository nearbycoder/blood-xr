// Times whole frames in Node, with a mouse sweeping the sky: node demos/murmuration/bench.mjs [file.wasm ...]
// The numbers compare builds on one computer. They say nothing about a headset.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const files = process.argv.slice(2);
if (!files.length) files.push('dist/murmuration.wasm');
const HZ = 72;
const WARM = 1500; // long enough for every bird to arrive
const FRAMES = 3000;

async function open(file) {
  const x = await Experience.load(readFileSync(file));
  const { input } = x;
  const v = abi.IN_VIEWS;
  input[abi.IN_VIEW_COUNT] = 1;
  input[abi.IN_DT] = 1 / HZ;
  input[abi.IN_HEAD + 1] = 1.6;
  input[abi.IN_HEAD + 6] = 1;
  // The page's first view: 63 by 95 degrees, looking up a little.
  const f = 1 / Math.tan(0.55);
  const [s, c] = [Math.sin(0.16), Math.cos(0.16)];
  input.set([1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, -1.6 * c, 1.6 * s, 1], v);
  input.set([f / 1.78, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], v + 16);
  const hand = abi.IN_HANDS + abi.HAND_STRIDE;
  input[hand + abi.HAND_KIND] = abi.HAND_CONTROLLER;
  input[hand + abi.HAND_TRACKED] = abi.TRACKED_GRIP | abi.TRACKED_AIM;
  input[hand + abi.HAND_GRIP + 6] = 1;
  return x;
}

/** Points the hand somewhere new each frame, and scatters the flock every four seconds. */
function hand(x, i) {
  const { input } = x;
  input[abi.IN_TIME] = i / HZ;
  const at = abi.IN_HANDS + abi.HAND_STRIDE;
  const yaw = Math.sin(i / 90) * 0.5;
  input.set([0.15, 1.4, -0.4, Math.sin(0.12), Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], at + abi.HAND_AIM);
  input[at + abi.HAND_TRIGGER] = i % (4 * HZ) < 20 ? 1 : 0;
}

for (const file of files) {
  const x = await open(file);
  const ms = new Float64Array(FRAMES);
  let [seen, triangles, draws] = [0, 0, 0];
  for (let i = 0; i < WARM + FRAMES; i++) {
    hand(x, i);
    const t = performance.now();
    x.frame();
    if (i < WARM) continue;
    ms[i - WARM] = performance.now() - t;
    seen = Math.max(seen, x.out[abi.OUT_INSTANCES]);
    triangles = Math.max(triangles, x.out[abi.OUT_TRIANGLES]);
    draws = Math.max(draws, x.out[abi.OUT_DRAWS]);
  }
  ms.sort();
  const at = (q) => ms[Math.floor(q * (FRAMES - 1))].toFixed(3);
  console.log(`${file} on ${cpus()[0].model}: ${x.out[abi.OUT_ENTITIES]} entities`);
  console.log(`  frame, ms: median ${at(0.5)}, 95% under ${at(0.95)}, 99% under ${at(0.99)}, worst ${at(1)}`);
  console.log(`  most in view: ${seen} instances, ${triangles} triangles, ${draws} draws`);
}
