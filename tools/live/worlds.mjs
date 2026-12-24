// People's own worlds on this computer, a folder for each, so that every paired device has the same ones
// and none is lost with a browser's storage. The devices work with their own copy, and host/live/home.js
// keeps the two in step. What comes in is checked like a world from anywhere else, and never run.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MOST, REMEMBERED, isId, line, read } from '../../host/worlds/format.js';
import { brought } from './brought.mjs';

/** Bytes of one world, or one version of it. Letters outside English take up to three each. */
export const LARGEST = 32e6;
/** A device that has paired is trusted, but not with the whole disk. */
const WORLDS = 1000;

/** `status` is the one for the page that asked. */
export class WorldsFault extends Error {
  constructor(status, text) { super(text); this.status = status; }
}

const parse = (text) => { try { return JSON.parse(text); } catch { throw new WorldsFault(422, 'That isn\'t a world.'); } };
const checked = (value) => { try { return read(value); } catch (error) { throw new WorldsFault(422, error.message); } };
const looked = (text, root) => { const value = parse(text); try { return brought(value, root); } catch (error) { throw new WorldsFault(422, error.message); } };
const time = (t) => (Number.isFinite(t) && t > 0 && t < 8.6e15 ? t : null);

export class HomeWorlds {
  #folder; #seen = new Map();

  constructor(folder) { this.#folder = folder; }

  #file(id) { return join(this.#folder, id, 'world.json'); }
  #versions(id) { return join(this.#folder, id, 'versions'); }

  /** `brief(value)` of a JSON file, read again only when the file is another. Null if it can't be read. */
  #brief(file, brief) {
    try {
      const { mtimeMs, size } = statSync(file);
      const seen = this.#seen.get(file);
      if (seen?.mtimeMs === mtimeMs && seen.size === size) return seen.brief;
      const now = brief(JSON.parse(readFileSync(file, 'utf8')));
      this.#seen.set(file, { mtimeMs, size, brief: now });
      return now;
    } catch {
      this.#seen.delete(file);
      return null;
    }
  }

  #names(folder) { try { return readdirSync(folder); } catch { return []; } }

  #write(file, value) {
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
    // Whole or not at all, whatever happens to this computer meanwhile.
    const making = `${file}.${process.pid}`;
    writeFileSync(making, JSON.stringify(value), { mode: 0o600 });
    renameSync(making, file);
  }

  #card(id) { return this.#brief(this.#file(id), ({ changed, gone, name, web, start, source }) => ({ id, changed, ...(gone && { gone }), name, web, start, source })); }

  /** `{ id, changed, gone }` of each. `gone` is when it was thrown away. */
  list() {
    return this.#names(this.#folder).filter(isId).flatMap((id) => {
      const card = this.#card(id);
      if (!card) return [];
      const { changed, gone } = card;
      if (!(gone < Date.now() - REMEMBERED)) return [{ id, changed, ...(gone && { gone }) }];
      this.#delete(id);
      return [];
    });
  }

  /** `{ id, name, gone, sources }` of each that starts from `start`. `sources` are the builds it and its versions had. */
  from(start) {
    return this.list().map(({ id }) => this.#card(id)).filter((w) => w.start === start)
      .map(({ id, name, web, gone, source }) => ({ id, name, web, gone, sources: [source ?? '', ...this.#sources(id)] }));
  }

  /** The text of one, or null. */
  get(id) { try { return readFileSync(this.#file(id), 'utf8'); } catch { return null; } }

  /**
   * Keeps one. `since` is when it was last changed as far as the device knows, or 0 for one that is new
   * here. If another device has changed it since, nothing is written and this is false.
   */
  put(id, text, since) {
    const value = parse(text);
    const world = checked(value);
    if (world.id !== id) throw new WorldsFault(422, 'That is another world.');
    const there = this.#card(id);
    if (there && there.changed !== since) return false;
    if (!there && this.list().length >= WORLDS) throw new WorldsFault(507, 'There are too many worlds on this computer.');
    this.#write(this.#file(id), { ...world, ...(time(value.gone) && { gone: value.gone }) });
    return true;
  }

  /** Deletes one for good, if it is still what the device knows. */
  drop(id, since) {
    if (this.#card(id)?.changed !== since) return false;
    this.#delete(id);
    return true;
  }

  #delete(id) {
    rmSync(join(this.#folder, id), { recursive: true, force: true });
    for (const file of this.#seen.keys()) if (file.startsWith(join(this.#folder, id))) this.#seen.delete(file);
  }

  // ── Versions of one ──────────────────────────────────────────────────────────────────────────

  /** `{ id, name, at, gone }` of each. Those that are `gone` were removed, and only say so. */
  versions(id) { return this.#versionFiles(id).map(({ source: _, ...v }) => v); }

  #versionFiles(id) {
    const folder = this.#versions(id);
    return this.#names(folder).filter((f) => f.endsWith('.json') && isId(f.slice(0, -5)))
      .flatMap((f) => this.#brief(join(folder, f), ({ name, at, gone, source }) => ({ id: f.slice(0, -5), name, at, ...(gone && { gone: true }), source })) ?? []);
  }

  #sources(id) { return this.#versionFiles(id).map(({ source }) => source ?? ''); }

  version(id, which) { try { return readFileSync(join(this.#versions(id), `${which}.json`), 'utf8'); } catch { return null; } }

  putVersion(id, which, text) {
    const value = parse(text);
    if (value?.id !== which || !time(value.at)) throw new WorldsFault(422, 'That isn\'t a version.');
    if (!this.#card(id)) throw new WorldsFault(404, 'That world isn\'t here.');
    const file = join(this.#versions(id), `${which}.json`);
    if (value.gone) this.#write(file, { id: which, at: value.at, name: '', gone: true });
    else {
      const { changes, code, saves, stand, source } = checked({ ...value, v: 1, start: 'blank' });
      this.#write(file, { id: which, name: line(value.name, MOST.name), at: value.at, ...(value.web === true && { web: true }), changes, code, saves, stand, source });
    }
    // The oldest make room, as they do on the device.
    const all = this.versions(id).sort((a, b) => b.at - a.at);
    const over = (some, most) => all.filter(some).slice(most);
    for (const v of [...over((v) => v.gone, MOST.removed), ...over((v) => !v.gone && !v.name, MOST.passing), ...over((v) => v.name, MOST.versions)]) rmSync(join(this.#versions(id), `${v.id}.json`), { force: true });
  }
}

/**
 * Answers what a paired device asks below `/live/worlds`. `mayWrite` is whether it asked from a page of
 * ours. `root` has the code that worlds start from. A world sent to `/live/worlds` itself is one out of a file, which is
 * looked through and given back, not kept. Resolves to `[status, text]`.
 */
export async function answer(worlds, req, path, mayWrite, root) {
  const [id, versions, which, ...more] = path.slice('/live/worlds'.length).split('/').slice(1);
  const known = (value) => (value === null ? [404, ''] : [200, value]);
  const get = req.method === 'GET', since = Number(new URL(req.url, 'http://x').searchParams.get('since') ?? 0);
  if (more.length || (id !== undefined && !isId(id)) || (versions !== undefined && versions !== 'versions') || (which !== undefined && !isId(which))) return [404, ''];
  if (!get && !mayWrite) return [403, ''];
  if (id === undefined && get) return [200, JSON.stringify(worlds.list())];
  if (id === undefined && req.method !== 'POST') return [405, ''];
  if (get) return versions === undefined ? known(worlds.get(id)) : which === undefined ? [200, JSON.stringify(worlds.versions(id))] : known(worlds.version(id, which));
  if (req.method === 'DELETE' && versions === undefined) return [worlds.drop(id, since) ? 200 : 409, ''];
  if (id !== undefined && req.method !== 'PUT' || (versions !== undefined && which === undefined)) return [405, ''];
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    if ((bytes += chunk.length) > LARGEST) return [413, ''];
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    if (id === undefined) return [200, JSON.stringify(looked(text, root))];
    if (which === undefined) return [worlds.put(id, text, since) ? 200 : 409, ''];
    worlds.putVersion(id, which, text);
    return [200, ''];
  } catch (error) {
    // A full disk is said to the device too, which goes on with its own copy.
    return [error.status ?? 507, JSON.stringify({ error: error.message })];
  }
}
