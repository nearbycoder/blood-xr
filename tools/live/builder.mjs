// Compiles experiences, one at a time, and notices when their source changes. While nobody waits for one, it
// may compile another ahead of that; see early.mjs. Never two at once: `blood` gives the source to whichever
// began last, and the other fails.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, renameSync, statSync, utimesSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { HERE, stage } from '../apart.mjs';
import { OWN, folderOf, readable, toolEnv } from '../build.mjs';
import { lower } from './agents/process.mjs';
import { newest } from './early.mjs';
import { tries } from './tries.mjs';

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
  #own;
  /** The good build before the one there is, of worlds with code of their own: they may have to go back to it. */
  #before = new Map();
  /** Builds of those that stopped in the world as it was, with what they said. */
  #fell = new Map();
  /** Why the newest code of one of those doesn't run, by name, while an older one does. */
  why = new Map();
  /** The last good build of each experience: { id, bytes }. */
  good = new Map();

  /**
   * With `calm`, builds give way to everything else on the computer. `own`, an `Own`, keeps the sources of the
   * worlds that have code of their own. Those are built apart, and tried before anybody gets them.
   */
  constructor(root, { calm = false, own = null } = {}) {
    this.#own = own;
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
      const built = making && !making.stopped ? making : await this.build(name);
      if (!built.ok) await this.#rescue(name);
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
      if (statSync(file).mtimeMs <= newest(this.#root, folderOf(name, this.#root))) return false;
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
    const folder = folderOf(name, this.#root), own = folder.startsWith(`${OWN}/`);
    const last = join(this.#out, `${name}.wasm`), file = stopping ? join(this.#out, `${name}.early`) : own ? join(this.#out, `${name}.next`) : last;
    this.#stale.delete(name);
    let code, text, fault = '';
    let place = null;
    try {
      if (own) place = await stage(this.#root, name);
      ({ code, text } = await this.#build(folder, file, place?.cwd, stopping));
      if (own && code === 0) {
        fault = this.#fell.get(codeId(readFileSync(file))) ?? (await tries(file, { calm: this.#calm || Boolean(stopping) }));
        if (!fault) this.#own?.keep(name, place.source, codeId(readFileSync(file)), file);
      }
    } catch (error) {
      if (!own) throw error;
      ({ code, text } = { code: -1, text: error.message });
    } finally { place?.done(); }
    const ms = Math.round(performance.now() - started);
    const stopped = stopping && (stopping.aborted || TAKEN.test(text));
    // The build there is, if any, is still of what the source was before.
    if (stopped) {
      this.#stale.add(name);
      return { ok: false, stopped: true, ms, diagnostics: 'Something else had to be compiled first.' };
    }
    if (code !== 0 || fault) {
      const diagnostics = fault ? `It stopped as it began. ${fault}` : readable(stripVTControlCharacters(text)) || `blood exited with ${code}`;
      if (own) this.why.set(name, diagnostics);
      return { ok: false, ms, diagnostics, ...(fault && { compiled: true }) };
    }
    this.why.delete(name);
    // Saved while it compiled counts as saved afterwards.
    utimesSync(file, begun, begun);
    if (file !== last) renameSync(file, last);
    const bytes = readFileSync(last);
    const id = codeId(bytes);
    if (own && this.good.has(name) && this.good.get(name).id !== id) this.#before.set(name, this.good.get(name));
    this.good.set(name, { id, bytes });
    return { ok: true, id, ms, bytes: bytes.length };
  }

  /** Compiles `folder` into `file`: `{ code, text }`. */
  async #build(folder, file, cwd = this.#root, stopping = null) {
    // --symbols keeps function names, so a trap names the function it happened in.
    const args = ['build', folder, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--symbols', ...(cwd === this.#root ? [] : HERE), '-o', file];
    let result;
    for (let i = 0; i < (stopping ? 1 : TRIES); i++) {
      result = await this.#blood(args, cwd, stopping);
      if (result.code === 0 || !TAKEN.test(result.text)) break;
    }
    return result;
  }

  // ── Worlds with code of their own ────────────────────────────────────────────────────────────

  /**
   * A new build of one ran by itself, but stopped with `why` in the world as it was. Whoever comes next gets the
   * one before, until its source is another.
   */
  async refuse(name, id, why) {
    if (!this.#own || !folderOf(name, this.#root).startsWith(`${OWN}/`) || this.good.get(name)?.id !== id) return;
    this.#fell.set(id, why);
    this.#own.bad(name, id);
    this.why.set(name, `It stopped soon after it began. ${why}`);
    const before = this.#before.get(name);
    this.good.delete(name);
    if (before) this.#serve(name, before.bytes);
    else await this.#rescue(name);
  }

  #serve(name, bytes) {
    const file = join(this.#out, `${name}.back`);
    writeFileSync(file, bytes);
    // The next start of this server finds it here, and takes it for a build of the source as it is.
    renameSync(file, join(this.#out, `${name}.wasm`));
    this.good.set(name, { id: codeId(bytes), bytes });
  }

  /**
   * Finds something to run for a world whose code as it is doesn't: the newest of the sources that were kept, or
   * of those in `from`, that runs with the engine and the host of today, as it was compiled then or compiled now.
   * Whether there was one.
   */
  async #rescue(name, from = null) {
    if (!this.#own || !folderOf(name, this.#root).startsWith(`${OWN}/`)) return false;
    const file = join(this.#out, `${name}.back`);
    // What ran a moment ago may be from before the engine or the host changed.
    if (!from && this.good.has(name) && !(await tries(join(this.#out, `${name}.wasm`)))) return true;
    from ??= this.#own.good(name).slice(0, 4);
    for (const kept of from) {
      const wasm = this.#own.compiled(name, kept);
      if (!wasm || await tries(wasm)) continue;
      copyFileSync(wasm, file);
      this.#serve(name, readFileSync(file));
      return true;
    }
    for (const kept of from) {
      const place = await stage(this.#root, name, { source: this.#own.source(name, kept) });
      try {
        if ((await this.#build(place.folder, file, place.cwd)).code !== 0 || await tries(file)) continue;
      } finally { place.done(); }
      this.#serve(name, readFileSync(file));
      return true;
    }
    return false;
  }

  /** Has a world run a source that was kept, which is its source by now. Resolves to its build, or null if it can't. */
  async back(name, kept) {
    const was = this.good.get(name);
    const built = await this.build(name);
    if (built.ok) return this.good.get(name);
    this.good.delete(name);
    if (await this.#rescue(name, [kept])) return this.good.get(name);
    if (was) this.#serve(name, was.bytes);
    return null;
  }

  /** Runs the compiler to its end, or until `stopping`: `{ code, text }`. */
  #blood(args, cwd, stopping) {
    return new Promise((done) => {
      let text = '';
      const quiet = stopping && process.platform !== 'win32';
      // The quiet one is a group of its own, so that the linker it started stops with it.
      const child = spawn('blood', args, { cwd, env: { ...toolEnv(), NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT, detached: Boolean(quiet) });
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
