// Paints town.webp: node tools/build.mjs noctule && node demos/noctule/bake.mjs
//
// The town from straight above, north at the top, for the shade that lights it (SHADE_TOWN in
// engine/abi/abi.blood). Red is the light of lamps and windows on the ground, green how much of the moon
// and the sky gets down there, and blue how paved it is. The game itself says what is where: see
// bake.blood. Run it again after moving a house, a lamp or a fir, which a test in folk_tests.blood notices.
// It needs cwebp, and takes under a minute on a laptop.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { deflateSync, crc32 } from 'node:zlib';

const SIDE = 1024;

if (!isMainThread) {
  const { Experience } = await import('../../host/core.js');
  const x = await Experience.load(readFileSync(new URL('../../dist/noctule.wasm', import.meta.url)));
  for (let row = workerData.first; row < SIDE; row += workerData.by) {
    const text = x.command(JSON.stringify({ op: 'tool', name: 'survey', args: { row } }));
    parentPort.postMessage([row, Buffer.from(text.match(/[0-9a-f]{8192}/)[0], 'hex')]);
  }
} else {
  const map = Buffer.alloc(SIDE * SIDE * 4);
  const by = Math.max(availableParallelism() >> 1, 1);
  await Promise.all(Array.from({ length: by }, (_, first) => new Promise((done, fail) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { first, by } });
    worker.on('message', ([row, bytes]) => map.set(bytes, row * SIDE * 4));
    worker.on('error', fail).on('exit', done);
  })));
  // Under a building goes what is next to it, so that no edge of a wall reads something else.
  for (let left = 1; left;) {
    left = 0;
    const old = Buffer.from(map);
    for (let k = 0; k < SIDE * SIDE; k++) {
      if (!old[k * 4 + 3]) continue;
      const near = [k - 1, k + 1, k - SIDE, k + SIDE].filter((o) => o >= 0 && o < SIDE * SIDE && !old[o * 4 + 3]);
      if (!near.length) { left++; continue; }
      for (let c = 0; c < 3; c++) map[k * 4 + c] = near.reduce((sum, o) => sum + old[o * 4 + c], 0) / near.length;
      map[k * 4 + 3] = 0;
    }
  }
  // Beyond the picture its last texels go on for ever: a meadow with nothing over it.
  const rows = Buffer.alloc((SIDE * 3 + 1) * SIDE);
  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      const edge = Math.min(1, Math.min(x, y, SIDE - 1 - x, SIDE - 1 - y) / 12);
      for (let c = 0; c < 3; c++) {
        const v = map[(y * SIDE + x) * 4 + c] / 255 * edge + [0, 1, 0.12][c] * (1 - edge);
        // Textures are kept as colours are, with more steps in the dark.
        rows[y * (SIDE * 3 + 1) + 1 + x * 3 + c] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
      }
    }
  }
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.from([0, 0, SIDE >> 8, SIDE & 255, 0, 0, SIDE >> 8, SIDE & 255, 8, 2, 0, 0, 0]);
  const png = join(tmpdir(), `noctule-town-${process.pid}.png`);
  writeFileSync(png, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
  const out = fileURLToPath(new URL('town.webp', import.meta.url));
  execFileSync('cwebp', ['-quiet', '-q', '82', '-sharp_yuv', '-m', '6', png, '-o', out]);
  if (process.argv.includes('--png')) console.log(png); else rmSync(png);
  console.log(`town.webp, ${(readFileSync(out).length / 1024).toFixed(0)} KB`);
}
