// Where somebody's own worlds are kept: this browser's IndexedDB. A list of cards is kept beside the
// worlds, so that showing it doesn't mean reading them all.
import { MOST, card, read } from './format.js';

const NAME = 'blood-xr';
const EDITION = 1;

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
        request.result.createObjectStore('cards', { keyPath: 'id' });
        request.result.createObjectStore('worlds', { keyPath: 'id' });
      };
      const db = await done(request);
      const forget = () => { this.#db = null; };
      // A newer version of this file in another tab is waiting for this one to let go.
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget;
      return db;
    })();
    return this.#db;
  }

  /** Runs `act(cards, worlds)` in one transaction: all of what it writes is kept, or none of it. */
  async #use(mode, act) {
    if (this.#passing) return act(this.#passing.cards, this.#passing.worlds);
    let db;
    try { db = await this.#open(); } catch {
      this.#db = null;
      this.#passing = { cards: new Passing(), worlds: new Passing() };
      return this.#use(mode, act);
    }
    const all = db.transaction(['cards', 'worlds'], mode);
    const kept = new Promise((ok, no) => {
      all.oncomplete = ok;
      all.onabort = () => no(all.error ?? new Error('It was not kept.'));
    });
    // Which of the two is told first differs between browsers, and only one of them is waited for.
    kept.catch(() => {});
    try {
      const result = await act(all.objectStore('cards'), all.objectStore('worlds'));
      await kept;
      return result;
    } catch (error) {
      try { all.abort(); } catch { /* it is over already */ }
      throw error;
    }
  }

  /** A card for each world, the last changed first. */
  async list() {
    const cards = await this.#use('readonly', (cards) => done(cards.getAll()));
    return cards.sort((a, b) => b.changed - a.changed);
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
    return kept ? read({ ...kept, picture: seen?.picture }) : null;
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

  remove(id) { return this.#use('readwrite', (cards, worlds) => { cards.delete(id); worlds.delete(id); }); }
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
