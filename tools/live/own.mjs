// People's own worlds that have code of their own. A saved world is a record of what is different from the world
// it starts from. Once something in it needs code, it gets a folder in worlds/, beside demos/, that begins as a
// copy of what it started from; so all that was built in it still fits, and from then on it starts from that.
//
// Git leaves worlds/ out, so the folder alone would be easy to lose. Each source that has been compiled and has
// run is therefore kept, in ~/.blood-xr/worlds/code/<name>/, whole: it is what "back" goes back to, what a world
// runs when its newest code is no good, and what brings the folder back when it has gone.
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ABOUT, PLAIN, aboutOf, mirror, standardOf } from '../apart.mjs';
import { OWN, folderOf, ownWorlds } from '../build.mjs';
import { refused } from '../new.mjs';

/** Sources that are kept of one world, and how many of the newest keep what was compiled of them too. */
const MOST = 30, COMPILED = 3;

export class OwnFault extends Error {}

/** Every file in it that says what the world does, by its path. What tools write isn't part of that. */
function digest(folder) {
  const hash = createHash('sha256');
  const walk = (at) => {
    for (const d of readdirSync(at, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const file = join(at, d.name);
      if (d.isDirectory()) walk(file);
      else if (d.isFile() && !(at === folder && [ABOUT, 'exports.blood'].includes(d.name)) && d.name !== '.DS_Store') {
        const bytes = readFileSync(file);
        hash.update(`${relative(folder, file).split(sep).join('/')}\0${bytes.length}\0`).update(bytes);
      }
    }
  };
  walk(folder);
  return hash.digest('hex').slice(0, 24);
}

/** "Foggy harbour!" as the name of a folder. */
const slug = (name) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'world';

/** Whether `name` is the name of a world of theirs with code in the project or copy at `root`. */
export const isOwn = (root, name) => folderOf(name, root).startsWith(`${OWN}/`);

export class Own {
  #root; #kept;
  /** Says which sources of a world its record and versions still point to. */
  needed = () => [];

  /** `kept` is the folder where sources are kept. */
  constructor(root, kept) {
    this.#root = root;
    this.#kept = kept;
  }

  // ── Folders ──────────────────────────────────────────────────────────────────────────────────

  /** The name of the code that the world with this id has of its own, or null. */
  of(id) { return (id && ownWorlds(this.#root).find((name) => this.#about(name).for === id)) || null; }

  #about(name) { return aboutOf(join(this.#root, OWN, name)); }

  /** A name for its folder that nothing on this server has, in demos/ least of all. */
  #free(name, id) {
    const root = this.#root;
    const base = slug(name);
    for (let n = 1; ; n++) {
      const one = n === 1 ? base : `${base}-${n}`;
      const mine = aboutOf(join(this.#kept, one)).for === id;
      if (!refused(one) && !existsSync(join(root, 'demos', one)) && !existsSync(join(root, OWN, one)) && (mine || !existsSync(join(this.#kept, one)))) return one;
    }
  }

  /**
   * Gives the world `{ id, name, start }` code of its own: a copy of what it starts from. Returns its name.
   */
  begin({ id, name, start }) {
    const root = this.#root;
    const from = join(root, folderOf(start, root));
    if (!existsSync(join(from, 'package.blood'))) throw new OwnFault(`The code of "${start}" isn't here, so nothing can be added to it.`);
    const mine = this.#free(name, id), at = join(root, OWN, mine), making = `${at}.tmp`;
    rmSync(making, { recursive: true, force: true });
    mkdirSync(join(root, OWN), { recursive: true });
    cpSync(from, making, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (f) => !f.endsWith('.DS_Store') });
    const space = mine.replaceAll('-', '_'), was = /^namespace (\S+)/m.exec(readFileSync(join(from, 'exports.blood'), 'utf8'))?.[1];
    const each = (folder, change) => {
      for (const d of readdirSync(folder, { withFileTypes: true })) {
        const file = join(folder, d.name);
        if (d.isDirectory()) each(file, change);
        else if (/\.(blood|html|mjs)$/.test(d.name)) {
          const text = readFileSync(file, 'utf8'), next = change(d.name, text);
          if (next !== text) writeFileSync(file, next);
        }
      }
    };
    each(making, (file, text) => {
      if (file === 'package.blood') return text.replace(/^( *name: )"[^"]*"/m, `$1"${space}"`);
      if (file.endsWith('.blood')) return text.replace(/^namespace (\S+)/m, (line, name) => (name === was ? `namespace ${space}` : line));
      return text.replaceAll(`dist/${start}.`, `dist/${mine}.`);
    });
    // Known to be as the tools made it, so that they may make it again. One changed by hand is somebody's.
    const exports = standardOf(join(making, 'exports.blood'));
    const plain = exports === standardOf(join(root, PLAIN)) || exports === aboutOf(from).exports;
    writeFileSync(join(making, ABOUT), `${JSON.stringify({ v: 1, for: id, from: aboutOf(from).from ?? start, began: digest(making), ...(plain && { exports }) })}\n`);
    renameSync(making, at);
    // How it is before anything is changed, to go back to.
    rmSync(join(this.#kept, mine), { recursive: true, force: true });
    this.#add(mine, at, { first: true });
    return mine;
  }

  /** What it began from, for whoever hasn't got its code. */
  from(name) { return this.#about(name).from ?? name; }

  /** The id of the world it was made for. Copies of that may start from it too. */
  whose(name) { return this.#about(name).for ?? null; }

  /** Whether nothing has been changed in it since it began. */
  pristine(name) { return this.#about(name).began === digest(join(this.#root, OWN, name)); }

  /** Takes its folder away, and what was kept, for one that never came to anything. */
  forget(name) {
    for (const folder of [join(this.#root, OWN, name), join(this.#kept, name)]) rmSync(folder, { recursive: true, force: true });
  }

  // ── What was kept ────────────────────────────────────────────────────────────────────────────

  /** Each kept source, the newest first: `{ key, at, digest, builds, good, first }`. `good` is whether it compiled and ran. */
  kept(name) {
    let keys;
    try { keys = readdirSync(join(this.#kept, name)); } catch { return []; }
    return keys.filter((k) => /^\d{4}-/.test(k)).sort().reverse()
      .flatMap((key) => { try { return { key, ...JSON.parse(readFileSync(join(this.#kept, name, key, 'about.json'), 'utf8')) }; } catch { return []; } });
  }

  source(name, { key }) { return join(this.#kept, name, key, 'source'); }
  /** What was compiled of it, or null. */
  compiled(name, { key }) { const file = join(this.#kept, name, key, 'build.wasm'); return existsSync(file) ? file : null; }

  #say(name, { key, ...about }) {
    const file = join(this.#kept, name, key, 'about.json');
    writeFileSync(`${file}.tmp`, JSON.stringify(about));
    renameSync(`${file}.tmp`, file);
  }

  #add(name, folder, more = {}) {
    const last = this.kept(name)[0], now = Math.max(Date.now(), (last?.at ?? 0) + 1);
    const key = new Date(now).toISOString().replace(/[:.]/g, '-'), at = join(this.#kept, name, key);
    mkdirSync(join(this.#kept, name), { recursive: true, mode: 0o700 });
    rmSync(`${at}.tmp`, { recursive: true, force: true });
    mkdirSync(`${at}.tmp`, { mode: 0o700 });
    cpSync(folder, join(`${at}.tmp`, 'source'), { recursive: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE });
    const about = { at: now, digest: digest(folder), builds: [], good: false, ...more };
    writeFileSync(join(`${at}.tmp`, 'about.json'), JSON.stringify(about));
    renameSync(`${at}.tmp`, at);
    // So that it is known whose they are, also when the folder has gone.
    copyFileSync(join(folder, ABOUT), join(this.#kept, name, ABOUT));
    return { key, ...about };
  }

  /** The source in `folder` was compiled as the build `id`, in the file `wasm`, and it ran. */
  keep(name, folder, id, wasm) {
    const same = this.kept(name)[0];
    const it = same?.digest === digest(folder) ? same : this.#add(name, folder);
    this.#say(name, { ...it, builds: [...new Set([...it.builds, id])].slice(-20), good: true });
    copyFileSync(wasm, join(this.#kept, name, it.key, 'build.wasm'), constants.COPYFILE_FICLONE);
    this.#thin(name);
  }

  /** It did run at first, but not in the world as it was. */
  bad(name, id) {
    const it = this.kept(name).find((k) => k.builds.at(-1) === id);
    if (it) this.#say(name, { ...it, good: false });
  }

  #thin(name) {
    const all = this.kept(name), needed = new Set(this.needed(name));
    // The newest may yet turn out to stop later on, and then the one before it is the last that ran.
    const last = all.filter((k) => k.good).slice(0, 2);
    let compiled = 0, more = 0;
    for (const k of all) {
      const stays = last.includes(k) || k.first || k.builds.some((b) => needed.has(b));
      if (!stays && ++more > MOST) rmSync(join(this.#kept, name, k.key), { recursive: true, force: true });
      else if (!k.good || ++compiled > COMPILED) rmSync(join(this.#kept, name, k.key, 'build.wasm'), { force: true });
    }
  }

  /** The kept source that the build `id` was made of. '' is how it was before it had any of its own. */
  find(name, id) { return this.kept(name).find((k) => (id ? k.builds.includes(id) : k.first)) ?? null; }

  /** The kept sources that ran, the newest first. */
  good(name) { return this.kept(name).filter((k) => k.good); }

  /**
   * Makes the world's folder what a kept source is. What is in it now is kept first, even if it never ran.
   * `writing(path, text)` hears of each file of code before it is written.
   */
  restore(name, entry, writing = () => {}) {
    const home = join(this.#root, OWN, name), from = this.source(name, entry);
    if (existsSync(join(home, 'package.blood'))) {
      const now = digest(home);
      if (!this.kept(name).some((k) => k.digest === now)) this.#add(name, home);
    }
    const tell = (at) => {
      for (const d of readdirSync(at, { withFileTypes: true })) {
        if (d.isDirectory()) tell(join(at, d.name));
        else if (d.name.endsWith('.blood')) writing(relative(from, join(at, d.name)).split(sep).join('/'), readFileSync(join(at, d.name), 'utf8'));
      }
    };
    tell(from);
    mirror(from, home, { fresh: true });
  }

  /** Brings a world's folder back that has gone, as after a fresh copy of the project. Whether it did. */
  revive(name) {
    if (!/^[a-z][a-z0-9-]*$/.test(name) || existsSync(join(this.#root, 'demos', name)) || existsSync(join(this.#root, OWN, name))) return false;
    const [last] = this.good(name), it = last ?? this.kept(name)[0];
    if (!it) return false;
    this.restore(name, it);
    return true;
  }
}
