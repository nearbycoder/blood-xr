// Times whole frames of the atrium in Node, from where a visitor stands in each room:
//   node tools/live/publish.mjs atrium && node demos/atrium/bench.mjs [file.wasm ...]
import { readFileSync } from 'node:fs';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const files = process.argv.slice(2);
if (!files.length) files.push('dist/atrium.publish.wasm');
// Where a headset's wearer is, measured from the middle of the building, and which way they face.
const PLACES = {
  court: [0, 4.8, 0], arches: [0, -6, Math.PI / 2], engine: [-4.55, -16, 0], frame: [-7.4, 3.1, Math.PI / 2],
  workshop: [4.55, -16, 0], headsets: [7.9, 3.1, -Math.PI / 2],
};

/** A headset that looks level from a place. The visitor starts at z = 4.8, so that comes off. */
function look(input, [x, z, yaw]) {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const at = [x, 1.6, z - 4.8];
  input.set([...at, 0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], abi.IN_HEAD);
  for (let i = 0; i < 2; i++) {
    const eye = i ? 0.032 : -0.032;
    const p = [at[0] + c * eye, at[1], at[2] - s * eye];
    const v = abi.IN_VIEWS + i * abi.VIEW_STRIDE;
    input.set([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, s * p[2] - c * p[0], -p[1], -s * p[0] - c * p[2], 1], v);
    input.set([0.9, 0, 0, 0, 0, 0.95, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], v + 16);
  }
}

for (const file of files) {
  console.log(`${file}, ${(readFileSync(file).length / 1024).toFixed(0)} KB, Node ${process.version}`);
  for (const [name, place] of Object.entries(PLACES)) {
    const x = await Experience.load(readFileSync(file));
    x.input[abi.IN_MODE] = abi.MODE_VR;
    x.input[abi.IN_VIEW_COUNT] = 2;
    x.input[abi.IN_DT] = 1 / 72;
    let at = PLACES.court;
    const step = () => {
      // Every frame, because a frame turns the poses into the building's own space and puts them back.
      look(x.input, at);
      x.input[abi.IN_TIME] += 1 / 72;
      x.frame();
    };
    for (let i = 0; i < 5; i++) step();
    at = place;
    for (let i = 0; i < 300; i++) step();
    let best = Infinity;
    for (let r = 0; r < 25; r++) {
      const t = performance.now();
      for (let i = 0; i < 120; i++) step();
      best = Math.min(best, (performance.now() - t) / 120);
    }
    const { out } = x;
    console.log(
      `${name.padEnd(9)} ${(best * 1000).toFixed(0).padStart(5)} us`,
      `  ${out[abi.OUT_DRAWS]} draws, ${out[abi.OUT_TRIANGLES]} triangles, ${out[abi.OUT_INSTANCES]} of ${out[abi.OUT_ENTITIES]} things`,
    );
  }
}
