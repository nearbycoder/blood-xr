// Runs engine/sculpt beside the bridge: a block of numbers in, a figure file and the places of its picture's
// dots out. It takes a tenth of a second or more, so it has a thread of its own and nobody waits for it.
import { readFileSync, writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';

const FILE = 0x46525842, TRIANGLES = 2;

/** `job` is `{ code, block, n, most, size, look, figure, places }`: `code` the wasm, `look` the name of the picture to be. */
export function sculpt(job) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 512 } });
    const timer = setTimeout(() => { worker.terminate(); fail(new Error('Its shape took too long.')); }, 30_000);
    const over = (f) => (v) => { clearTimeout(timer); worker.terminate(); f(v); };
    worker.once('message', over(done));
    worker.once('error', over(fail));
    worker.postMessage(job);
  });
}

function work({ code, block, n, most, size, look, figure, places }) {
  const x = new WebAssembly.Instance(new WebAssembly.Module(code), {}).exports;
  const room = (bytes) => {
    const at = x.blood_alloc(bytes, 16) >>> 0;
    if (!at) throw new Error('There is not enough memory for its shape.');
    return at;
  };
  const numbers = readFileSync(block);
  if (numbers.length !== n ** 3 * 4) throw new Error('Its block has the wrong size.');
  const from = room(numbers.length), out = room(16);
  new Uint8Array(x.memory.buffer).set(numbers, from);
  const h = x.bxr_sculpt(from, n ** 3, n, most, size, out, 4);
  const [verts, indices, pieces, before] = new Uint32Array(x.memory.buffer, out, 4);
  if (!indices) throw new Error('There is no shape in it.');
  const v = room(verts * 32), i = room(indices * 4), p = room(size * size * 12);
  x.bxr_sculpt_take(h, v, verts * 8, i, indices, p, size * size * 3);
  const bytes = (at, length) => new Uint8Array(x.memory.buffer, at, length);
  writeFileSync(places, bytes(p, size * size * 12), { mode: 0o600 });
  // As engine/live/figures.blood reads it.
  const name = Buffer.from(look), head = Buffer.alloc(12 + Math.ceil(name.length / 4) * 4 + 8);
  [FILE, TRIANGLES, name.length].forEach((w, k) => head.writeUInt32LE(w, k * 4));
  name.copy(head, 12);
  head.writeUInt32LE(verts, head.length - 8);
  head.writeUInt32LE(indices, head.length - 4);
  writeFileSync(figure, Buffer.concat([head, bytes(v, verts * 32), bytes(i, indices * 4)]), { mode: 0o600 });
  return { triangles: indices / 3, vertices: verts, pieces, before };
}

if (!isMainThread) parentPort.once('message', (job) => parentPort.postMessage(work(job)));
