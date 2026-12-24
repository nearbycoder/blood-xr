// Compiles experiences, one at a time, and notices when their source changes. While nobody waits for one, it
// may compile another ahead of that; see early.mjs. Never two at once: `blood` gives the source to whichever
// began last, and the other fails.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, utimesSync, watch } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { folderOf, readable, toolEnv } from '../build.mjs';
import { lower } from './agents/process.mjs';
import { newest } from './early.mjs';

const TIMEOUT = 180_000;
/** What `blood` says when somebody else began to compile the same source, such as an agent in a terminal. */
const TAKEN = /superseded by a newer owner/;
const TRIES = 4;

/** Names a build by its code alone: the debug names hold a temporary file's name, new every time. */
export function codeId(wasm) {
  const hash = createHash('sha256');
  for (let at = 8; at < wasm.length;) {
    const from = at;
    const custom = wasm[at++] === 0;
    let size = 0;
    for (let shift = 0, more = true; more; shift += 7) { more = wasm[at] > 127; size += (wasm[at++] & 127) * 2 ** shift; }
    at += size;
    if (!custom) hash.update(wasm.subarray(from, at));
  }
  return hash.digest('hex').slice(0, 12);
}

export class Builder {
  #root;
  #calm;
  #out;
  #queue = Promise.resolve();
  #waiting = new Map();
  /** What has been compiled from source that was changed since. */
  #stale = new Set();
  /** What is being compiled, by name: its result. */
  #making = new Map();
  /** The one that is compiled ahead: `{ name, stop, over }`. */
  #early = null;
  /** The last good build of each experience: { id, bytes }. */
  good = new Map();

  /** With `calm`, builds give way to everything else on the computer. */
  constructor(root, { calm = false } = {}) {
    this.#root = root;
    this.#calm = calm;
    this.#out = join(root, 'dist', 'live');
    mkdirSync(this.#out, { recursive: true });
  }

  /** `{ ok, id, ms, bytes, diagnostics }`. Asking again before a build has begun joins it. */
  build(name) {
    const waiting = this.#waiting.get(name);
    if (waiting) return waiting;
    const run = this.#queue.then(async () => {
      this.#early?.stop();
      await this.#early?.over;
      this.#waiting.delete(name);
      return this.#compile(name);
    });
    this.#waiting.set(name, run);
    this.#queue = run.catch(() => {});
    return run;
  }

  /** Whether there is a build of its source as it is now, or was when it last compiled. */
  ready(name) { return this.good.has(name) && !this.#stale.has(name) && !this.#making.has(name); }

  /** The build of its source as it is, or the last good one if that doesn't compile. */
  async current(name) {
    if (!this.ready(name) && !this.#fromDisk(name)) {
      const making = this.#stale.has(name) ? null : await this.#making.get(name);
      if (!making || making.stopped) await this.build(name);
    }
    return this.good.get(name) ?? null;
  }

  /** Source was saved: that of one experience, or of the engine, which is in all of them. */
  changed(name = null) {
    for (const one of name ? [name] : [...this.good.keys(), ...this.#making.keys()]) this.#stale.add(one);
    if (this.#early && (!name || name === this.#early.name)) this.#early.stop();
  }

  /**
   * Compiles one that nobody waits for yet, out of the way of everything else this computer does. True if it had
   * to give way.
   */
  async early(name) {
    if (this.ready(name) || this.#early || this.#fromDisk(name)) return false;
    // What runs is compiled first, and most likely this too.
    for (let queue = null; queue !== this.#queue;) await (queue = this.#queue);
    if (this.ready(name) || this.#early) return false;
    const stopping = new AbortController();
    const over = this.#compile(name, stopping.signal);
    this.#early = { name, stop: () => stopping.abort(), over: over.catch(() => {}) };
    try { return Boolean((await over).stopped); } finally { this.#early = null; }
  }

  stop() { this.#early?.stop(); }

  /** Takes up a build from before this server started, if nothing has been saved since it was begun. */
  #fromDisk(name) {
    if (this.good.has(name) || this.#making.has(name)) return false;
    try {
      const file = join(this.#out, `${name}.wasm`);
      if (statSync(file).mtimeMs <= newest(this.#root, folderOf(name))) return false;
      const bytes = readFileSync(file);
      this.good.set(name, { id: codeId(bytes), bytes });
      return true;
    } catch { return false; }
  }

  #compile(name, stopping) {
    const result = this.#run(name, stopping).finally(() => { if (this.#making.get(name) === result) this.#making.delete(name); });
    this.#making.set(name, result);
    return result;
  }

  /** With `stopping`, a signal, it is compiled quietly. */
  async #run(name, stopping) {
    const started = performance.now(), begun = new Date();
    const last = join(this.#out, `${name}.wasm`), file = stopping ? join(this.#out, `${name}.early`) : last;
    this.#stale.delete(name);
    // --symbols keeps function names, so a trap names the function it happened in.
    const args = ['build', folderOf(name), '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--symbols', '-o', file];
    let code, text;
    for (let i = 0; i < (stopping ? 1 : TRIES); i++) {
      ({ code, text } = await this.#blood(args, stopping));
      if (code === 0 || !TAKEN.test(text)) break;
    }
    const ms = Math.round(performance.now() - started);
    const stopped = stopping && (stopping.aborted || TAKEN.test(text));
    // The build there is, if any, is still of what the source was before.
    if (stopped) {
      this.#stale.add(name);
      return { ok: false, stopped: true, ms, diagnostics: 'Something else had to be compiled first.' };
    }
    if (code !== 0) return { ok: false, ms, diagnostics: readable(stripVTControlCharacters(text)) || `blood exited with ${code}` };
    // Saved while it compiled counts as saved afterwards.
    utimesSync(file, begun, begun);
    if (stopping) renameSync(file, last);
    const bytes = readFileSync(last);
    const id = codeId(bytes);
    this.good.set(name, { id, bytes });
    return { ok: true, id, ms, bytes: bytes.length };
  }

  /** Runs the compiler to its end, or until `stopping`: `{ code, text }`. */
  #blood(args, stopping) {
    return new Promise((done) => {
      let text = '';
      const quiet = stopping && process.platform !== 'win32';
      // The quiet one is a group of its own, so that the linker it started stops with it.
      const child = spawn('blood', args, { cwd: this.#root, env: { ...toolEnv(), NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT, detached: Boolean(quiet) });
      const stop = () => { try { if (quiet) process.kill(-child.pid, 'SIGTERM'); else child.kill(); } catch { /* It has ended. */ } };
      if (stopping?.aborted) stop();
      stopping?.addEventListener('abort', stop, { once: true });
      if (this.#calm || stopping) lower(child.pid);
      const add = (d) => { if (text.length < 64_000) text += d; };
      child.stdout.on('data', add);
      child.stderr.on('data', add);
      child.on('error', (e) => done({ code: -1, text: e.code === 'ENOENT' ? 'The `blood` compiler was not found. Install it, or add it to PATH.' : e.message }));
      child.on('close', (code) => { stopping?.removeEventListener('abort', stop); done({ code, text }); });
    });
  }

  /** Calls `changed(folder, path)` for each source or asset file saved in `folder`. Returns a stop function. */
  watch(folder, changed) {
    const soon = new Map();
    const w = watch(join(this.#root, folder), { recursive: true }, (_, path) => {
      if (!path || !/\.(blood|html|js|css|glb|gltf|ktx2|png|jpg|webp|mp3|ogg|wav)$/.test(path)) return;
      // Editors write in several steps; the last one is the one that counts.
      clearTimeout(soon.get(path));
      soon.set(path, setTimeout(() => { soon.delete(path); changed(folder, path); }, 40));
    });
    w.on('error', () => {});
    return () => { w.close(); for (const t of soon.values()) clearTimeout(t); };
  }
}
