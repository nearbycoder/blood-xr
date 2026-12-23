// A browser's Worker, made of Node's, and a way to look at what a module keeps outside its memory.
import { Worker as Thread } from 'node:worker_threads';

const SHIM = `
  const { parentPort, workerData } = require('node:worker_threads');
  globalThis.onmessage = null;
  globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, transfer);
  // Node's own keeps what comes before the script has asked for it, as a browser does.
  import(workerData).then(() => parentPort.on('message', (data) => globalThis.onmessage({ data })), (error) => { throw error; });
`;

export class FakeWorker {
  static made = 0;
  static running = 0;
  #thread;
  onmessage = null;
  onerror = null;
  constructor(url) {
    FakeWorker.made++;
    FakeWorker.running++;
    this.#thread = new Thread(SHIM, { eval: true, workerData: String(url) });
    this.#thread.on('message', (data) => this.onmessage?.({ data }));
    this.#thread.on('error', (error) => this.onerror?.({ message: error.message, preventDefault() {} }));
    this.#thread.on('exit', () => FakeWorker.running--);
  }
  postMessage(data, transfer) { this.#thread.postMessage(data, transfer); }
  terminate() { this.#thread.terminate(); }
}

function reader(wasm, at) {
  const number = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = wasm[at++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
  };
  return { number, byte: () => wasm[at++], get at() { return at; }, set at(to) { at = to; } };
}

const leb = (n) => { const out = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n); return out; };

/** The same module with every global it can change exported as `mut0`, `mut1` and so on, and how many there are. */
export function openUp(wasm) {
  const parts = [wasm.subarray(0, 8)];
  const changing = [];
  let start = false;
  const r = reader(wasm, 8);
  while (r.at < wasm.length) {
    const from = r.at, id = r.byte(), size = r.number(), body = r.at, end = body + size;
    if (id === 6) {
      const count = r.number();
      for (let i = 0; i < count; i++) {
        const type = r.byte();
        if (r.byte()) changing.push({ index: i, type });
        // The first value is one constant instruction and an end.
        const op = r.byte();
        if (op === 0x43) r.at += 4; else if (op === 0x44) r.at += 8; else r.number();
        if (r.byte() !== 0x0b) throw new Error('a global that starts as more than a constant');
      }
    }
    if (id === 8) start = true;
    if (id === 7) {
      const count = r.number();
      const more = changing.flatMap(({ index }, i) => { const name = Buffer.from(`mut${i}`); return [name.length, ...name, 3, ...leb(index)]; });
      const fresh = Buffer.concat([Buffer.from(leb(count + changing.length)), wasm.subarray(r.at, end), Buffer.from(more)]);
      parts.push(Buffer.from([7, ...leb(fresh.length)]), fresh);
    } else parts.push(wasm.subarray(from, end));
    r.at = end;
  }
  return { wasm: Buffer.concat(parts), globals: changing.length, start };
}
