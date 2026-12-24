// What somebody changed in a world, kept by their own browser and nowhere else.
//
// Storage can be missing, blocked, full, or hold anything at all: an older version of this file wrote
// it, or a person did. So everything here answers with "nothing" instead of throwing, and what is read
// is only ever parsed as JSON and handed to the world as data. The world checks every item again.

/** Letters of text a world's changes may take. A browser gives a whole site about five million. */
export const LARGEST = 256 * 1024;
const VERSION = 1;
/** Times in a row that a world may stop right after its changes went in before they are left out. */
const TRIES = 2;

const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const LISTS = ['things', 'added', 'painted', 'materials', 'looks', 'does'];

/** The changes in `text`, or null when it isn't what this file writes. */
export function read(text) {
  if (typeof text !== 'string' || text.length > LARGEST) return null;
  let kept;
  try { kept = JSON.parse(text); } catch { return null; }
  if (!plain(kept) || kept.v !== VERSION || typeof kept.code !== 'string' || !plain(kept.changes)) return null;
  const { changes } = kept;
  if (LISTS.some((name) => changes[name] !== undefined && !Array.isArray(changes[name]))) return null;
  return { changes, code: kept.code.slice(0, 64) };
}

/** Whether there is anything in it. */
export const empty = (changes) => !LISTS.some((name) => changes?.[name]?.length) && !Object.keys(changes?.env ?? {}).length;

export class Store {
  #key;
  #trying;
  #storage;

  /** `url` is the world's wasm file: its path is what tells one world from another. */
  constructor(url, storage = () => globalThis.localStorage) {
    this.#key = keyFor(url);
    this.#trying = `${this.#key}#tries`;
    // Asking for `localStorage` is itself what throws in some private windows.
    this.#storage = (act) => { try { return act(storage()); } catch { return undefined; } };
  }

  /** `{ changes, code }` from an earlier visit, or null. */
  read() { return read(this.#storage((s) => s.getItem(this.#key))); }

  /** Keeps `changes`. Returns '' or why it couldn't: 'large' or 'storage'. What was kept before then stays. */
  write(changes, code = '') {
    if (empty(changes)) { this.clear(); return ''; }
    const text = JSON.stringify({ v: VERSION, code, changes });
    if (text.length > LARGEST) return 'large';
    return this.#storage((s) => {
      s.setItem(this.#key, text);
      // Its room is taken now, so that counting works later when storage is full.
      if (s.getItem(this.#trying) === null) s.setItem(this.#trying, '0');
      return true;
    }) ? '' : 'storage';
  }

  clear() {
    this.#storage((s) => {
      s.removeItem(this.#key);
      s.removeItem(this.#trying);
    });
  }

  /** Call before changes go into a world, and `proved` once it has run with them. False: leave them out. */
  attempt() {
    const before = Number(this.#storage((s) => s.getItem(this.#trying))) || 0;
    if (before >= TRIES) return false;
    this.#storage((s) => s.setItem(this.#trying, String(before + 1)));
    return true;
  }

  proved() { this.#storage((s) => { if (s.getItem(this.#key) !== null) s.setItem(this.#trying, '0'); }); }
}

export const keyFor = (url) => `bxr-changes:${new URL(url).pathname}`;
