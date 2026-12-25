// Swapping the code under a running world: hot reload, the build that can be changed by hand taking
// over from the one that can't, and getting back up after a trap.
//
// Everything slow (download, compile, setting up) happens beside the frame loop. The swap itself is one
// synchronous step between two frames, so the session never sees a missing one. The old instance
// stays until the new one has drawn for a while; if the new one traps first, the old one resumes
// exactly where it stopped.
import { Experience } from '../core.js';
import { firstSnapshot, startModule } from '../start.js';

/** Frames the new code has to survive before the old instance is let go. */
const PROBATION = 120;
const OVERTAKEN = 'A newer build replaced this one before it was drawn.';

const TRAPS = {
  1: 'integer overflow', 2: 'division by zero', 3: 'shift out of bounds', 4: 'index out of bounds', 5: 'a requires contract was broken',
  6: 'an ensures contract was broken', 7: 'an arena ran out of memory', 8: 'the step budget ran out', 9: 'an assertion failed (often a despawned entity still in use)',
  10: 'text was cut inside a character', 11: 'the heap budget ran out', 17: 'an empty value was read', 18: 'use after free', 19: 'double free', 20: 'changed while being viewed',
};

/** A trap in words: what went wrong and in which Blood functions. */
export function explain(x, error) {
  if (!(error instanceof WebAssembly.RuntimeError)) return error?.message ?? String(error);
  let why = '';
  try {
    const at = x.e.__blood_last_trap_ptr?.();
    if (at) why = TRAPS[new Uint32Array(x.e.memory.buffer, at, 1)[0] & 0x7f] ?? '';
  } catch { /* the reason is a bonus */ }
  const stack = [];
  for (const line of String(error.stack).split('\n')) {
    // `at NAME (wasm://…:wasm-function[1]:0x2)`, or `NAME@http://…:wasm-function[1]:0x2` outside Chrome. NAME begins with
    // the module's own, and the first few are Blood's on its way to stopping.
    const name = /(?:\bat )?([^\s@]+)(?: \(|@)\S*wasm-function\[/.exec(line)?.[1].replace(/^(?:module\.wasm|\.tmp)\./, '');
    if (!name || /^_*blood_trap|^__|^\.L__blood/.test(name)) continue;
    // `blood$hello_hello.update$<hash>` is `hello.update`. A package can have such a line in its name.
    stack.push(name.replace(/^blood\$(.+?)_(?=\1\.)/, '').replace(/^blood\$[^_$.]*_/, '').replace(/^blood\$/, '').replace(/\$[0-9a-f]{8,}$/, ''));
  }
  return `The experience stopped: ${why || error.message}${stack.length ? `, in ${stack.slice(0, 5).join(', called by ')}` : ''}.`;
}

export class Reloader {
  #app;
  /**
   * `{ wrap(x), again(x, falls), stopped }`: what every instance gets, what one gets that starts again
   * with no world to carry over, and whether the running one has given up.
   */
  #live;
  /** How the running module's world looks before its first frame. */
  #base = null;
  /** A world known to be good, for getting back up after a trap. */
  #safe = null;
  /** Frames until the last edit has proved harmless. */
  #trial = 0;
  #previous = null;
  #left = 0;
  #settle = null;
  /** Whether the newest code got through its first frames: resolves to why it didn't, or ''. */
  proved = Promise.resolve('');
  #prove = null;
  /** Counts the builds that were to take over: only the newest may. */
  #taking = 0;
  #falls = [];

  constructor(app, live) { this.#app = app; this.#live = live; }

  get editable() { return editable(this.#app.x); }

  #start() { return (this.#base ??= this.#boot(this.#app.x.module).snapshot()); }

  /** A fresh instance: `setup` has run, nothing has been drawn. */
  #boot(module) {
    const x = new Experience(new WebAssembly.Instance(module, {}).exports);
    x.module = module;
    this.#app.restoreSaved(x);
    this.#live.wrap(x);
    return x;
  }

  /** Remember the world as it is. Called before each edit. */
  mark() {
    if (this.#left > 0) return;
    if (this.#trial === 0) this.#safe = this.#app.x.snapshot();
    this.#trial = PROBATION;
  }

  /** Loads rebuilt code and carries the world over. Resolves once it has drawn, or has failed. */
  async load(url) {
    const started = performance.now();
    const { url: at } = this.#app;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The rebuilt code could not be fetched (${response.status}).`);
    const module = await WebAssembly.compileStreaming(response);
    if (this.#app.url !== at) throw new Error('Another world was opened.');
    return this.take(module, started);
  }

  /** The same with code that is here already. */
  async take(module, started = performance.now()) {
    const ready = performance.now();
    const turn = ++this.#taking;
    const { url, x: from } = this.#app;
    const saved = this.#app.saved();
    // The running world goes on meanwhile: starting one can take longer than many frames.
    const [next, first] = await Promise.all([
      startModule(module, { saved, snapshot: true }),
      this.#base || !from?.e.bxr_snapshot ? this.#base : firstSnapshot(from.module, saved),
    ]);
    const fresh = next.first;
    next.first = null;
    const old = this.#app.x;
    if (!old || this.#app.url !== url || turn !== this.#taking) {
      next.free();
      throw new Error(!old ? 'The experience was closed.' : this.#app.url !== url ? 'Another world was opened.' : OVERTAKEN);
    }
    this.#base ??= first;
    this.#live.wrap(next);
    // From here to the end of the swap nothing awaits, so no frame can run in between.
    const swapping = performance.now();
    const { stopped } = this.#live;
    const both = Boolean(old.e.bxr_snapshot && next.e.bxr_resume);
    const base = both ? this.#start() : null;
    // Code that has stopped can't be asked for its world; the last good one will have to do.
    const now = both ? (stopped ? this.#safe : old.snapshot()) : null;
    const carried = now ? next.resume(base, now) : { ok: false, error: both ? 'There was no running world to carry over.' : 'This experience has no live-editing exports, so its world started afresh.' };
    if (!now) this.#live.again?.(next, 1);
    this.#settle?.({ ok: false, error: OVERTAKEN });
    this.#drop();
    this.#app.swap(next);
    this.#previous = stopped ? null : { x: old, base };
    this.#base = fresh;
    this.#safe = null;
    this.#trial = 0;
    this.#left = PROBATION;
    this.#prove?.('');
    this.proved = new Promise((done) => { this.#prove = done; });
    const swapped = performance.now();
    const drawn = await new Promise((done) => {
      this.#settle = done;
      // Nothing draws while the tab is hidden or the headset is off; the swap still stands.
      setTimeout(done, 3000, { ok: true, note: 'Swapped, but no frame has been drawn since: the page is hidden or the headset is off.' });
    });
    this.#settle = null;
    return { ...drawn, carried, ms: { fetch_and_compile: round(ready - started), start: round(swapping - ready), swap: round(swapped - swapping), until_drawn: round(performance.now() - started) } };
  }

  #drop() {
    try { this.#previous?.x.free(); } catch { /* it had trapped; its memory goes with it */ }
    this.#previous = null;
  }

  /** After each drawn frame. */
  drawn() {
    if (this.#trial > 0 && --this.#trial === 0) this.#safe = this.#app.x.snapshot();
    if (this.#left === 0) return;
    if (this.#left === PROBATION - 1) this.#settle?.({ ok: true });
    if (--this.#left === 0) { this.#drop(); this.#prove?.(''); }
  }

  /** The experience trapped. Returns what was done about it, or null when nothing could be. */
  trapped(error) {
    const { x } = this.#app;
    const text = explain(x, error);
    if (this.#previous) {
      const { x: old, base } = this.#previous;
      this.#previous = null;
      this.#left = 0;
      this.#app.swap(old);
      this.#base = base;
      this.#settle?.({ ok: false, fell: true, error: `${text} The rebuilt code was put aside and the earlier code is running again.` });
      this.#prove?.(text);
      return `${text} The rebuilt code was put aside and the earlier code is running again.`;
    }
    // The same code trapped. Start it again from before the last edit, but not for ever.
    const now = performance.now();
    this.#falls = this.#falls.filter((t) => t > now - 10_000);
    if (this.#falls.push(now) > 3) return null;
    try {
      const safe = this.#safe;
      const base = safe && this.#start();
      const next = this.#boot(x.module);
      if (safe) next.resume(base, safe);
      else this.#live.again?.(next, this.#falls.length);
      this.#app.swap(next);
      this.#left = 0;
      const when = !safe ? 'from the beginning' : this.#trial > 0 ? 'as it was before the last edits' : 'as it was soon after the last edit';
      this.#trial = 0;
      return `${text} It was started again ${when}.`;
    } catch {
      return null;
    }
  }
}

const editable = (x) => typeof x.e.bxr_command === 'function';
const round = (ms) => Math.round(ms * 10) / 10;
