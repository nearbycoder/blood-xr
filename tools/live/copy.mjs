// A copy of the project for work that goes on beside the person, and the way back from it. Two are
// made: one to work in, and one that stays as the project was, so that what the work changed and what
// others changed meanwhile can be told apart, file by file. Where the disk can share the files between
// copies, as on a Mac, this takes half a second and no room.
import { execFile } from 'node:child_process';
import { chmodSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cp, mkdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

/** Made by tools, or too large and never part of a change. */
const LEFT_OUT = new Set(['.git', '.blood', 'dist', 'node_modules', 'masters', '__pycache__', '.DS_Store', 'worktrees']);
const CLONE = { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE };
const MARK = /^(<{7} |>{7} )/m;

export class CopyFault extends Error {}

const read = (file) => { try { return readFileSync(file); } catch { return null; } };
const same = (a, b) => (a === null || b === null ? a === b : a.equals(b));
/** `path` without links on the way, also when its end isn't there yet. */
function real(path) { try { return realpathSync(path); } catch { return join(real(dirname(path)), basename(path)); } }
const isText = (bytes) => bytes !== null && !bytes.includes(0);

/** Every file under `root` that counts, by its path with slashes. Links are left alone: they could lead anywhere. */
function filesOf(root, but) {
  const out = new Map();
  const walk = (at) => {
    for (const d of readdirSync(at, { withFileTypes: true })) {
      if (LEFT_OUT.has(d.name) || d.name.endsWith('.tmp')) continue;
      const file = join(at, d.name);
      if (at === root && d.name === but) continue;
      if (d.isDirectory()) walk(file);
      else if (d.isFile()) { const { size, mtimeMs } = lstatSync(file); out.set(relative(root, file).split(sep).join('/'), { size, mtimeMs }); }
    }
  };
  walk(root);
  return out;
}

/** The paths that differ between two trees. */
function differences(a, b, but) {
  const [one, two] = [filesOf(a, but), filesOf(b, but)], out = [];
  for (const [path, x] of one) {
    const y = two.get(path);
    if (!y || x.size !== y.size || (x.mtimeMs !== y.mtimeMs && !same(read(join(a, path)), read(join(b, path))))) out.push(path);
  }
  for (const path of two.keys()) if (!one.has(path)) out.push(path);
  return out.sort();
}

/** Puts `bytes` at `path`, or takes the file away for null. In one step, so that nobody reads half of it. */
function place(root, path, bytes, mode) {
  const file = join(root, path);
  if (bytes === null) return rmSync(file, { force: true });
  mkdirSync(dirname(file), { recursive: true });
  // A folder can be a link to somewhere else.
  if (!`${realpathSync(dirname(file))}${sep}`.startsWith(`${realpathSync(root)}${sep}`)) throw new CopyFault(`${path} leads out of the project.`);
  const next = `${file}.${process.pid}.tmp`;
  writeFileSync(next, bytes);
  if (mode !== undefined) chmodSync(next, mode);
  renameSync(next, file);
}

const modeOf = (file) => { try { return lstatSync(file).mode & 0o777; } catch { return undefined; } };

export class Copy {
  #root; #folder; #but;

  constructor(root, folder) {
    this.#root = realpathSync(root);
    this.#folder = folder;
    // Where these copies are kept can be inside the project, and is no part of it.
    const inside = relative(this.#root, real(folder)).split(sep)[0];
    this.#but = inside === '..' || isAbsolute(inside) ? undefined : inside;
    /** Where to work. */
    this.root = join(folder, 'work');
  }

  get #base() { return join(this.#folder, 'base'); }
  get made() { return existsSync(this.#base); }

  /** Copies the project as it is on disk now, whatever git thinks of it. */
  async make() {
    rmSync(this.#folder, { recursive: true, force: true });
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    chmodSync(this.#folder, 0o700);
    const counts = (from) => !from.endsWith('.tmp') && !LEFT_OUT.has(from.split(sep).at(-1));
    await Promise.all(readdirSync(this.#root).filter((d) => counts(d) && d !== this.#but).map((d) => cp(join(this.#root, d), join(this.root, d), { ...CLONE, filter: counts })));
    // From the copy and not from the project, which may have changed since.
    const half = join(this.#folder, 'half');
    await cp(this.root, half, CLONE);
    if (existsSync(join(this.#root, 'node_modules'))) await cp(join(this.#root, 'node_modules'), join(this.root, 'node_modules'), CLONE);
    renameSync(half, this.#base);
    return this;
  }

  /** What the work has changed. */
  changes() { return differences(this.root, this.#base, this.#but); }

  /** Writes into the copy alone. */
  write(path, text) { place(this.root, path, Buffer.from(text)); }

  /**
   * Brings what others changed in the project since into the copy, so that the work stands on top of
   * the project as it is now. Returns the files where both changed the same lines: the copy then has both
   * versions between marks, and somebody has to choose.
   */
  async catchUp() {
    const mine = new Set(this.changes()), torn = [];
    for (const path of differences(this.#root, this.#base, this.#but)) {
      const [now, was, work] = [this.#root, this.#base, this.root].map((r) => read(join(r, path)));
      const mode = modeOf(join(this.#root, path));
      if (!mine.has(path)) place(this.root, path, now, mode);
      else if (!same(now, work)) {
        if (isText(now) && isText(work) && (was === null || isText(was))) {
          const { bytes, clean } = await merged(work, was ?? Buffer.alloc(0), now, ['your change', 'as it was', 'as it is in the project now']);
          place(this.root, path, bytes);
          if (!clean) torn.push({ path, why: 'both changed the same lines' });
        } else torn.push({ path, why: now === null ? 'it was deleted in the project meanwhile' : work === null ? 'you deleted it, and it was changed in the project meanwhile' : 'it was changed in the project meanwhile, and can\'t be merged' });
      }
      place(this.#base, path, now, mode);
    }
    return torn;
  }

  /** The changed files that still have the marks of `catchUp` in them. */
  marked(paths) { return paths.filter((p) => { const b = read(join(this.root, p)); return isText(b) && MARK.test(b.toString('utf8')); }); }

  /**
   * Puts the work into the project, all of it in one go. Returns the files, or null when one of them has
   * changed since `catchUp`: then nothing is touched. `writing(path, text)` hears of each before it is written.
   */
  put(writing = () => {}) {
    const paths = this.changes();
    if (paths.some((p) => !same(read(join(this.#root, p)), read(join(this.#base, p))))) return null;
    this.#exchange(paths.map((path) => ({ path, before: read(join(this.#root, path)), after: read(join(this.root, path)), mode: modeOf(join(this.root, path)) })), writing);
    return paths;
  }

  /** Writes them, and puts everything back if one can't be. What was there is kept, for `takeBack`. */
  #exchange(files, writing) {
    for (const side of ['before', 'after']) {
      rmSync(join(this.#folder, side), { recursive: true, force: true });
      for (const f of files) if (f[side] !== null) place(this.#made(side), f.path, f[side], f.mode);
    }
    writeFileSync(join(this.#folder, 'put.json'), JSON.stringify(files.map((f) => f.path)));
    this.#write(files, writing);
  }

  #made(side) { const at = join(this.#folder, side); mkdirSync(at, { recursive: true }); return at; }

  #write(files, writing) {
    const done = [];
    try {
      for (const f of files) { writing(f.path, f.after?.toString('utf8') ?? null); done.push(f); place(this.#root, f.path, f.after, f.mode); }
    } catch (e) {
      for (const f of done) place(this.#root, f.path, f.before, f.mode);
      throw e instanceof CopyFault ? e : new CopyFault(`A file could not be written: ${e.message}`);
    }
  }

  /**
   * Takes out again what `put` put in, and leaves what changed since. Returns the files. Throws a
   * CopyFault, having touched nothing, if later changes stand on the same lines.
   */
  async takeBack(writing = () => {}) {
    let paths;
    try { paths = JSON.parse(readFileSync(join(this.#folder, 'put.json'), 'utf8')); } catch { throw new CopyFault('There is nothing of it to take back.'); }
    const files = [], stuck = [];
    for (const path of paths) {
      const now = read(join(this.#root, path)), was = read(join(this.#folder, 'before', path)), put = read(join(this.#folder, 'after', path));
      const mode = modeOf(join(this.#root, path)) ?? modeOf(join(this.#folder, 'before', path));
      if (same(now, was)) continue;
      if (same(now, put)) files.push({ path, before: now, after: was, mode });
      else if (isText(now) && isText(put) && isText(was)) {
        const { bytes, clean } = await merged(now, put, was, ['now', 'then', 'before']);
        if (clean) files.push({ path, before: now, after: bytes, mode }); else stuck.push(path);
      } else stuck.push(path);
    }
    // The merges took a moment, and somebody may have saved.
    for (const f of files) if (!same(read(join(this.#root, f.path)), f.before)) stuck.push(f.path);
    if (stuck.length) throw new CopyFault(`Later changes stand on top of it in ${stuck.join(', ')}, so it can't be taken back by itself.`);
    this.#write(files, writing);
    rmSync(join(this.#folder, 'put.json'));
    return files.map((f) => f.path);
  }

  /** Keeps what is needed to take it back, or with `work` to go on with it, and frees the rest. */
  tidy({ work = false } = {}) {
    for (const d of ['work/.blood', 'work/dist', ...(work ? [] : ['work', 'base'])]) rmSync(join(this.#folder, d), { recursive: true, force: true });
  }

  remove() { rmSync(this.#folder, { recursive: true, force: true }); }
}

let serial = 0;

/** Merges two changes of one text. Lines that both changed stay in, between marks, and it isn't `clean`. */
async function merged(ours, base, theirs, names) {
  // git compares files, so each version gets one, in a folder of its own beside nothing else.
  const at = join(realpathSync(process.env.TMPDIR ?? '/tmp'), `bxr-merge-${process.pid}-${++serial}`);
  mkdirSync(at, { mode: 0o700 });
  try {
    const files = [ours, base, theirs].map((bytes, i) => { const f = join(at, String(i)); writeFileSync(f, bytes); return f; });
    return await new Promise((done, fail) => {
      execFile('git', ['merge-file', '-p', ...names.flatMap((n) => ['-L', n]), ...files], { encoding: 'buffer', maxBuffer: 64 << 20 }, (e, out) => {
        // It ends with the number of places it couldn't merge, and with 128 or more when it failed.
        if (e && !(typeof e.code === 'number' && e.code > 0 && e.code < 128)) return fail(new CopyFault(`The changes could not be merged: ${e.message}`));
        done({ bytes: out, clean: !e });
      });
    });
  } finally { rmSync(at, { recursive: true, force: true }); }
}
