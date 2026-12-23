// Compiles experiences, one at a time, and notices when their source changes.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, watch } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { folderOf, readable, toolEnv } from '../build.mjs';
import { lower } from './agents/process.mjs';

const TIMEOUT = 180_000;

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
    const run = this.#queue.then(() => { this.#waiting.delete(name); return this.#compile(name); });
    this.#waiting.set(name, run);
    this.#queue = run.catch(() => {});
    return run;
  }

  /** The last good build, compiling the first time. */
  async current(name) {
    if (!this.good.has(name)) await this.build(name);
    return this.good.get(name) ?? null;
  }

  async #compile(name) {
    const started = performance.now();
    const file = join(this.#out, `${name}.wasm`);
    // --symbols keeps function names, so a trap names the function it happened in.
    const args = ['build', folderOf(name), '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--symbols', '-o', file];
    const { code, text } = await new Promise((done) => {
      let text = '';
      const child = spawn('blood', args, { cwd: this.#root, env: { ...toolEnv(), NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT });
      if (this.#calm) lower(child.pid);
      const add = (d) => { if (text.length < 64_000) text += d; };
      child.stdout.on('data', add);
      child.stderr.on('data', add);
      child.on('error', (e) => done({ code: -1, text: e.code === 'ENOENT' ? 'The `blood` compiler was not found. Install it, or add it to PATH.' : e.message }));
      child.on('close', (code) => done({ code, text }));
    });
    const ms = Math.round(performance.now() - started);
    if (code !== 0) return { ok: false, ms, diagnostics: readable(stripVTControlCharacters(text)) || `blood exited with ${code}` };
    const bytes = readFileSync(file);
    const id = codeId(bytes);
    this.good.set(name, { id, bytes });
    return { ok: true, id, ms, bytes: bytes.length };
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
