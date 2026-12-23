// Where somebody's own worlds are kept: this browser's IndexedDB. A list of cards is kept beside the
// worlds, so that showing it doesn't mean reading them all. Versions to go back to are in a third place.
import { MOST, card, read, thinned } from './format.js';

const NAME = 'blood-xr';
const EDITION = 2;
const STORES = ['cards', 'worlds', 'versions'];
/** Milliseconds that a world somebody threw away can still be brought back. */
const REMEMBERED = 30 * 24 * 3600_000;

const done = (request) => new Promise((ok, no) => {
  request.onsuccess = () => ok(request.result);
  request.onerror = () => no(request.error);
});

export class Shelf {
  #factory;
  #db = null;
  /** Used instead when the browser won't keep anything, as in some private windows. */
  #passing = null;

  /** `factory` is given by tests. */
  constructor(factory = () => globalThis.indexedDB) { this.#factory = factory; }

  /** False when what is put here is gone once the page closes. Known after the first use. */
  get lasting() { return this.#passing === null; }

  #open() {
    this.#db ??= (async () => {
      // Asking for `indexedDB` can itself be refused.
      const request = this.#factory().open(NAME, EDITION);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      };
      // Another tab may have a newer version of this file, which only ever adds to what is here.
      const db = await done(request).catch((error) => {
        if (error?.name !== 'VersionError') throw error;
        return done(this.#factory().open(NAME));
      });
      const forget = () => { this.#db = null; };
      // A newer version of this file in another tab is waiting for this one to let go.
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget;
      return db;
    })();
    return this.#db;
  }

  /** Runs `act(cards, worlds, versions)` in one transaction: all of what it writes is kept, or none of it. */
  async #use(mode, act) {
    if (this.#passing) return act(...STORES.map((name) => this.#passing[name]));
    let db;
    try { db = await this.#open(); } catch {
      this.#db = null;
      this.#passing = Object.fromEntries(STORES.map((name) => [name, new Passing()]));
      return this.#use(mode, act);
    }
    const all = db.transaction(STORES, mode);
    const kept = new Promise((ok, no) => {
      all.oncomplete = ok;
      all.onabort = () => no(all.error ?? new Error('It was not kept.'));
    });
    // Which of the two is told first differs between browsers, and only one of them is waited for.
    kept.catch(() => {});
    try {
      const result = await act(...STORES.map((name) => all.objectStore(name)));
      await kept;
      return result;
    } catch (error) {
      try { all.abort(); } catch { /* it is over already */ }
      throw error;
    }
  }

  /** A card for each world, the last changed first. */
  async list() { return (await this.#cards()).filter((w) => !w.gone); }

  /** Those that were thrown away and can still be brought back, the last one first. */
  async thrown() { return (await this.#cards()).filter((w) => w.gone).sort((a, b) => b.gone - a.gone); }

  async #cards() {
    const cards = await this.#use('readonly', (cards) => done(cards.getAll()));
    const over = cards.filter((w) => w.gone && w.gone < Date.now() - REMEMBERED);
    if (over.length) this.#use('readwrite', (...stores) => { for (const { id } of over) for (const store of stores) store.delete(id); }).catch(() => {});
    return cards.filter((w) => !over.includes(w)).sort((a, b) => b.changed - a.changed);
  }

  /** `name`, or the first of `name 2`, `name 3` that nobody has. */
  async freeName(name) {
    const taken = new Set((await this.list()).map((w) => w.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    const short = name.replace(/ \d+$/, '').slice(0, MOST.name - 5);
    for (let n = 2; ; n++) if (!taken.has(`${short} ${n}`.toLowerCase())) return `${short} ${n}`;
  }

  /** A whole world, or null. Throws a `WorldFault` if what is kept there can't be read. */
  async get(id) {
    const [kept, seen] = await this.#use('readonly', (cards, worlds) => Promise.all([done(worlds.get(id)), done(cards.get(id))]));
    return kept && !seen?.gone ? read({ ...kept, changed: seen?.changed ?? kept.changed, picture: seen?.picture }) : null;
  }

  /**
   * Keeps a world. `since` is when it was last changed as far as the caller knows: if somebody else has
   * changed it after that, in another tab, nothing is written and this resolves to false.
   */
  put(world, since = 0) {
    const { picture, ...rest } = world;
    return this.#use('readwrite', async (cards, worlds) => {
      const there = await done(cards.get(world.id));
      if (there && there.changed > since) return false;
      worlds.put(rest);
      cards.put(card({ ...rest, picture }));
      return true;
    });
  }

  /** Deletes a world at once and for good. */
  forget(id) { return this.#use('readwrite', (...stores) => { for (const store of stores) store.delete(id); }); }

  /** Throws a world away, or takes one back out. A tab that still has it open goes on in a copy of its own. */
  remove(id, gone = true) {
    return this.#use('readwrite', async (cards) => {
      const there = await done(cards.get(id));
      if (!there) return;
      delete there.gone;
      cards.put(gone ? { ...there, gone: Date.now(), changed: Math.max(Date.now(), there.changed + 1) } : there);
    });
  }

  // ── Versions of one world ────────────────────────────────────────────────────────────────────

  /** Those of a world, the newest first, see `versionOf`. */
  async versions(id) { return (await this.#use('readonly', (_, __, versions) => done(versions.get(id))))?.list ?? []; }

  /** Changes the list of them with `change(list)`, in one go, and makes room. */
  changeVersions(id, change) {
    return this.#use('readwrite', async (_, __, versions) => {
      const list = (await done(versions.get(id)))?.list ?? [];
      const next = change(list);
      if (next !== list) versions.put({ id, list: thinned(next) });
    });
  }
}

/** As much of an object store as is used here, in memory. */
class Passing {
  #all = new Map();
  #answer(result) { const r = { result }; queueMicrotask(() => r.onsuccess?.()); return r; }
  getAll() { return this.#answer([...this.#all.values()].map((v) => structuredClone(v))); }
  get(id) { return this.#answer(structuredClone(this.#all.get(id))); }
  put(value) { this.#all.set(value.id, structuredClone(value)); }
  delete(id) { this.#all.delete(id); }
}
