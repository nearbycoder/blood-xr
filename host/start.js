// Starts experiences without holding up the page: setting one up can take longer than many frames, and in
// a headset a page that sends no frames is replaced by the headset's own waiting room.
//
// The module is compiled once. A worker makes an instance of it, sets that up and sends its memory over in
// pieces; the page makes another instance and writes the pieces into it. Nothing is set up twice. That is
// enough because an experience imports nothing and keeps nothing outside its memory: the stack pointer, the
// one global it changes, is back where it began whenever no call is running, and its function table never
// changes. `tests/unit/start.test.mjs` holds every world to that.
import { Experience, ExperienceError, told } from './core.js';

const PAGE = 65536;

/** Set once a worker couldn't be had here. From then on everything starts on the page's thread. */
let refused = false;
let waiting = null;

function hire() {
  const url = new URL('./start-worker.js', import.meta.url).href;
  try {
    return new Worker(url, { type: 'module' });
  } catch {
    // A worker script must share the page's origin. A blob does, and may import from elsewhere.
    const blob = URL.createObjectURL(new Blob([`import ${JSON.stringify(url)};`], { type: 'text/javascript' }));
    return new Worker(blob, { type: 'module' });
  }
}

/** Gets a worker ready while something else, such as a download, is still going on. */
export function prepare() {
  if (refused || waiting || typeof Worker !== 'function') return;
  try {
    waiting = hire();
    // One that can't be loaded says so once, perhaps before anybody has given it something to do.
    waiting.onerror = (event) => { event.preventDefault?.(); waiting = null; refused = true; };
  } catch {
    refused = true;
  }
}

/**
 * Runs one job in a worker of its own, which ends with it: that is what gives its memory back at once.
 * Resolves to its last word, or to false if the worker is no use here. Returns null if there is none to be had.
 */
function away(job, heard, hired = null) {
  prepare();
  const worker = waiting;
  waiting = null;
  if (!worker) return null;
  hired?.(worker);
  return new Promise((done, fail) => {
    const end = (settle, value) => { worker.terminate(); settle(value); };
    worker.onerror = worker.onmessageerror = (event) => {
      event.preventDefault?.();
      refused = true;
      end(done, false);
    };
    worker.onmessage = ({ data }) => {
      if (data.failed) {
        const { code, message, cause, trapped } = data.failed;
        // One that stops here would stop there as well. Anything else is worth trying the plain way.
        if (trapped || code === 'version' || code === 'memory') end(fail, new ExperienceError(code, message, new Error(cause)));
        else end(done, false);
        return;
      }
      if (data.done) return end(done, data);
      try {
        heard(data, worker);
      } catch (error) {
        end(fail, told(error));
      }
    };
    worker.postMessage(job);
  });
}

/**
 * Starts a compiled experience. Resolves to it, or rejects with an `ExperienceError`.
 *
 * `saved` is what it kept on earlier visits, as pairs. With `snapshot`, `first` on the result is its world
 * as it was then, before the first frame, or null for a build without snapshots.
 */
export async function startModule(module, { saved = [], snapshot = false } = {}) {
  const x = await startAway(module, { saved, snapshot });
  if (x) return x;
  try {
    const x = Experience.of(module);
    for (const [key, value] of saved) x.restore(key, value);
    x.first = snapshot && typeof x.e.bxr_snapshot === 'function' ? x.snapshot() : null;
    return x;
  } catch (error) {
    throw told(error);
  }
}

/**
 * Sets a compiled experience up in a worker and leaves it there: `{ start, drop }`. `start()` brings it here and
 * resolves to it, or to null if that can't be done in a worker. It rejects as `startModule` does. `drop()` lets
 * go of one that isn't wanted.
 */
export function startLater(module) {
  let worker = null, ready = false, wanted = false;
  const x = startAway(module, { later: true }, {
    hired: (it) => { worker = it; },
    ready: () => { ready = true; if (wanted) worker.postMessage({ wanted }); },
  });
  x.catch(() => {}); // Whoever calls `start` hears it.
  return {
    start() {
      wanted = true;
      if (ready) worker.postMessage({ wanted });
      return x;
    },
    drop: () => worker?.terminate(),
  };
}

async function startAway(module, job, on = {}) {
  let e = null, booted = null, had = 0;
  const heard = (data, worker) => {
    if (data.ready) return on.ready();
    if (data.booted) {
      ({ booted } = data);
      e = new WebAssembly.Instance(module, {}).exports;
      had = e.memory.buffer.byteLength;
      if (data.bytes > had) e.memory.grow((data.bytes - had) / PAGE);
      return;
    }
    const { at, length, piece } = data;
    const to = new Uint8Array(e.memory.buffer, at, length);
    if (piece) {
      to.set(piece.subarray(0, length));
      worker.postMessage({ piece }, [piece.buffer]);
    } else if (at < had) to.fill(0); // What it was made with. Memory it grew by is empty already.
  };
  const done = await away({ module, saved: [], ...job }, heard, on.hired);
  if (!done) return null;
  const x = new Experience(e, booted);
  x.module = module;
  x.first = done.first;
  return x;
}

/** The world of a module as it is before its first frame, or null for a build without snapshots. */
export async function firstSnapshot(module, saved = []) {
  const done = await away({ module, saved, snapshot: true, only: true });
  if (done) return done.first;
  const x = Experience.of(module);
  for (const [key, value] of saved) x.restore(key, value);
  return typeof x.e.bxr_snapshot === 'function' ? x.snapshot() : null;
}
