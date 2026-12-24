// Sets an experience up away from the page, whose frames would wait for it: some worlds take most of a
// second on a fast computer. See host/start.js, which asks for it and puts the result to use.
import { Experience, told } from './core.js';

/** Small enough that writing one down takes the page about a millisecond. */
const PIECE = 1 << 20;
/** How many may be on their way. More would only be a third copy of everything. */
const AHEAD = 3;

let spare = [];
let returned = null;
let wanted = null;

/** An empty piece, once there is one. */
async function piece() {
  while (!spare.length) await new Promise((done) => { returned = done; });
  return spare.pop();
}

const empty = (bytes) => {
  const words = new BigUint64Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 8);
  for (let i = 0; i < words.length; i++) if (words[i] !== 0n) return false;
  return true;
};

async function start({ module, saved, snapshot, only, later }) {
  const x = Experience.of(module);
  for (const [key, value] of saved) x.restore(key, value);
  const first = snapshot && typeof x.e.bxr_snapshot === 'function' ? x.snapshot() : null;
  if (only) return void postMessage({ done: true, first }, first ? [first.buffer] : []);
  // Set up ahead of time, it stays here until somebody goes there.
  if (later) await new Promise((done) => { wanted = done; postMessage({ ready: true }); });
  // Growing in between would move everything, and nothing grows it from here on.
  const { buffer } = x.e.memory;
  postMessage({ booted: x.booted, bytes: buffer.byteLength });
  spare = Array.from({ length: AHEAD }, () => new Uint8Array(PIECE));
  for (let at = 0; at < buffer.byteLength; at += PIECE) {
    const from = new Uint8Array(buffer, at, Math.min(PIECE, buffer.byteLength - at));
    if (empty(from)) {
      postMessage({ at, length: from.length });
      continue;
    }
    const to = await piece();
    to.set(from);
    postMessage({ at, length: from.length, piece: to }, [to.buffer]);
  }
  postMessage({ done: true, first }, first ? [first.buffer] : []);
}

onmessage = ({ data }) => {
  if (data.wanted) return void wanted?.();
  if (data.piece) {
    spare.push(data.piece);
    returned?.();
    returned = null;
    return;
  }
  start(data).catch((thrown) => {
    // An error loses its class on the way, and its code is what counts.
    const { code, message, cause } = told(thrown);
    postMessage({ failed: { code, message, cause: String(cause?.stack ?? cause ?? thrown), trapped: thrown instanceof WebAssembly.RuntimeError } });
  });
};
