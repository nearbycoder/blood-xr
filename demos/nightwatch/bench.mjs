// Times whole nights in Node, with a mouse that shoots all over the sky:
// node demos/nightwatch/bench.mjs [file.wasm ...]
// The numbers compare builds on one computer. They say nothing about a headset.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const files = process.argv.slice(2);
if (!files.length) files.push('dist/nightwatch.wasm');
const HZ = 72;
const FRAMES = 190 * HZ;

async function open(file) {
  const x = await Experience.load(readFileSync(file));
  const { input } = x;
  const v = abi.IN_VIEWS;
  input[abi.IN_VIEW_COUNT] = 1;
  input[abi.IN_DT] = 1 / HZ;
  input[abi.IN_HEAD + 1] = 1.6;
  input[abi.IN_HEAD + 6] = 1;
  const f = 1 / Math.tan(0.52);
  input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.6, 0, 1], v);
  input.set([f / 1.78, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], v + 16);
  const hand = abi.IN_HANDS + abi.HAND_STRIDE;
  input[hand + abi.HAND_KIND] = abi.HAND_CONTROLLER;
  input[hand + abi.HAND_TRACKED] = abi.TRACKED_GRIP | abi.TRACKED_AIM;
  input[hand + abi.HAND_GRIP + 6] = 1;
  input[hand + abi.HAND_AIM + 6] = 1;
  return x;
}

/** Presses, pulls down and lets go once a second, somewhere new each time. */
function mouse(x, i) {
  const { input } = x;
  input[abi.IN_TIME] = i / HZ;
  const shot = Math.floor(i / HZ);
  const t = (i % HZ) / HZ;
  const at = abi.IN_HANDS + abi.HAND_STRIDE;
  input[at + abi.HAND_TRIGGER] = t < 0.6 ? 1 : 0;
  input[at + abi.HAND_BUTTONS] = t < 0.6 ? abi.BTN_TRIGGER : 0;
  input[abi.IN_DESKTOP + abi.DESK_X] = Math.sin(shot * 1.9) * 0.6;
  input[abi.IN_DESKTOP + abi.DESK_Y] = 0.25 + Math.cos(shot * 2.7) * 0.3 - 0.42 * Math.min(t / 0.5, 1);
}

for (const file of files) {
  const x = await open(file);
  for (let i = 0; i < HZ; i++) x.frame();
  x.command('{"op":"tool","name":"begin","args":{}}');
  const ms = new Float64Array(FRAMES);
  let [seen, triangles, draws] = [0, 0, 0];
  for (let i = 0; i < FRAMES; i++) {
    mouse(x, i);
    const t = performance.now();
    x.frame();
    ms[i] = performance.now() - t;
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
