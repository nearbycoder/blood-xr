// Finds a picture of something for the agent, without the agent seeing any: searches, has one chosen among what
// comes, and makes it a thing in the world, with a few more to swap to. The search is the same one a person
// makes, in the same browser, one page of it and no more.
import { createHash, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { BrowserFault } from './browser.mjs';
import { nameOf } from './pluck.mjs';

/** Pictures to choose among, fewer than which it waits for more, and how many are kept. */
const MOST = 10, FEW = 5, KEPT = 4;
/** Milliseconds to wait for the page, for pictures on it, for more of them, and for a person to answer the search engine's question. */
const PATIENCE = 10_000, EMPTY = 2500, SETTLED = 350, ANSWER = 5 * 60_000;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Without anyone to look: as the search engine has them, but first those that are not very wide or tall. */
export function guess(pictures) {
  const odd = ({ rect: { w, h } }) => (Math.max(w / h, h / w) > 1.8 ? 1 : 0);
  return pictures.map((p, i) => i).sort((a, b) => odd(pictures[a]) - odd(pictures[b]) || a - b).slice(0, KEPT);
}

/** Whether these are tiles with nothing on them, which some search engines give to whoever they take for a machine. */
export const blank = (pictures) => pictures.length >= FEW && pictures.filter(({ bytes, rect: { w, h } }) => bytes.length < w * h * 0.03).length > pictures.length * 0.8;

const words = (text) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

export class Finder {
  #browser; #plucker; #put; #found = null; #busy = false; #ahead = null; #last = null;

  /** `put(peer, figure, how)` has the page stand it in the world, and says where it is. */
  constructor(browser, plucker, put) {
    this.#browser = browser;
    this.#plucker = plucker;
    this.#put = put;
  }

  get busy() { return this.#busy; }
  /** How many are left to swap to. */
  get more() { return this.#found ? this.#found.list.length - 1 : 0; }

  /**
   * Begins to look for `find` before anybody has asked for it, because somebody is about to. `find` then takes it
   * from there, or `forget` ends it.
   *
   * `asks()` is true while the search engine wants to know whether a person is there, and `arrived(address)`
   * whether an address is one of its pages with pictures. `other(real)` changes to another search engine, if there
   * is one left to try, and `real` is false if this one gave no real pictures. `chooser()` starts an agents/chooser.mjs, or gives null.
   */
  look(find, how) {
    if (this.#busy || this.#ahead?.called === find) return;
    this.forget();
    const found = this.#ahead = { called: find, list: [] };
    found.ready = this.#look(found, how);
    found.ready.catch(() => {});
  }

  /** What was begun by `look` is not wanted after all. */
  forget() {
    this.#ahead?.chooser?.close();
    if (this.#ahead) this.#drop(this.#ahead);
    this.#ahead = null;
  }

  async #look(found, { chooser, asks, arrived, other }) {
    const ms = found.ms = { began: Date.now() }, mark = (name) => { ms[name] = Date.now() - ms.began; };
    for (;;) {
      found.chooser = chooser?.() ?? null;
      try {
        await this.#browser.start(found.called);
        mark('opened');
        const pictures = await this.#pictures(asks, arrived);
        mark('pictures');
        if (this.#unreal(found.called, pictures)) throw Object.assign(new BrowserFault('The search engine gave no real pictures. Build it instead.'), { unreal: true });
        const chosen = await found.chooser?.pick(found.called, pictures).catch(() => null);
        mark('chosen');
        if (chosen?.length === 0) throw new BrowserFault('None of the first pictures shows just that. Try other words once, or build it.');
        found.looked = !!chosen;
        found.list = (chosen ?? guess(pictures)).map((i) => ({ ...pictures[i], id: randomUUID() }));
        if (!found.dropped) this.#made(found, found.list[0]).catch(() => {});
        return;
      } catch (e) {
        // A search engine that takes this for a machine may show nothing, or something else. That is its right.
        if (found.dropped || !(e instanceof BrowserFault) || !this.#browser.open || !other?.(!e.unreal)) throw e;
      } finally { found.chooser?.close(); }
    }
  }

  /** `how` as for `look`. */
  async find(peer, { find, name, at, height }, how) {
    if (this.#busy) throw new BrowserFault('It is still looking for the last thing. Ask for one at a time.');
    this.look(find, how);
    this.#busy = true;
    const found = this.#ahead, asked = Date.now();
    this.#ahead = null;
    try {
      this.#drop(this.#found);
      this.#found = null;
      Object.assign(found, { peer, name, at, height, stands: null });
      await found.ready;
      this.#found = found;
      const stands = await this.#stand(found);
      // The others are made in the meantime, so that changing to one is quick.
      this.#rest(found);
      return { ...stands, more: this.more, looked: found.looked, ms: { ...found.ms, asked: asked - found.ms.began, stands: Date.now() - found.ms.began } };
    } finally { this.#busy = false; }
  }

  /** The next one, in the place of the one that stands there. After the last comes the first again. */
  async another(peer) {
    const found = this.#found;
    if (!found || found.peer.page !== peer.page || found.list.length < 2) throw new BrowserFault('There is no other one. Search again with other words.');
    if (this.#busy) throw new BrowserFault('One moment, the last one is still being made.');
    this.#busy = true;
    found.peer = peer;
    try {
      found.list.push(found.list.shift());
      return { ...(await this.#stand(found)), more: this.more };
    } finally { this.#busy = false; }
  }

  /** Blank tiles, or the same as for the last search, though that was for something else altogether. */
  #unreal(called, pictures) {
    const last = this.#last, now = this.#last = { words: words(called), seen: new Set(pictures.map((p) => createHash('sha1').update(p.bytes).digest('hex'))) };
    if (blank(pictures)) return true;
    if (!last || now.seen.size < FEW || [...now.words].some((w) => last.words.has(w))) return false;
    return [...now.seen].filter((s) => last.seen.has(s)).length > now.seen.size * 0.8;
  }

  async #pictures(asks, arrived) {
    let until = Date.now() + PATIENCE, count = 0, since = 0, here = 0;
    const longest = Date.now() + ANSWER;
    for (;;) {
      await wait(40);
      if (!this.#browser.open) throw new BrowserFault('The browser was closed.');
      if (asks()) {
        if (Date.now() > longest) throw new BrowserFault('The search engine still wants to know whether they are a person.');
        until = Date.now() + PATIENCE;
        here = 0;
        continue;
      }
      const { address, loading } = this.#browser.page;
      if (!here && arrived(address) && !loading) { here = Date.now(); until = here + EMPTY; }
      const list = arrived(address) ? await this.#browser.pictures(MOST).catch(() => []) : [];
      if (list.length !== count) { count = list.length; since = Date.now(); }
      const enough = count >= MOST || (count >= FEW && Date.now() - since > SETTLED) || (count > 0 && Date.now() > until);
      if (enough) {
        const seen = await Promise.all(list.map(async (p) => ({ ...p, ...(await this.#browser.copy(p).catch(() => null)) })));
        const good = seen.filter((p) => p.bytes);
        if (good.length) return good;
      }
      if (Date.now() > until) throw new BrowserFault('The search brought no pictures.');
    }
  }

  #made(found, one) {
    return (one.made ??= (async () => {
      const got = await this.#browser.take(0, 0, one);
      // What comes later, such as a better shape, goes to wherever it stands.
      let first, failed;
      const ready = new Promise((ok, no) => { first = ok; failed = no; });
      this.#plucker.make(one.id, { ...got, at: null, called: found.called }, (m) => {
        if (one.figure) return void found.peer.ws.send(JSON.stringify({ type: 'browse', plucked: { id: one.id, ...m } }));
        one.figure = { id: one.id, ...m };
        first(one.figure);
      }).catch(failed);
      return ready;
    })().catch((e) => { one.made = null; throw e; }));
  }

  async #stand(found) {
    // One whose file can't be had is left out, and the next takes its turn.
    for (;;) {
      const one = found.list[0];
      let figure;
      try { figure = await this.#made(found, one); } catch (e) {
        found.list.shift();
        // The agent hears why, and another kind of error could quote a file from the web.
        if (!found.list.length) throw e instanceof BrowserFault ? e : Object.assign(new BrowserFault('None of the pictures could be made into a thing.'), { cause: e });
        continue;
      }
      one.stood = true;
      if (found.name) figure.name = nameOf(found.name);
      found.stands = await this.#put(found.peer, figure, { at: found.at, height: found.height, instead: found.stands?.name });
      return found.stands;
    }
  }

  async #rest(found) {
    for (const one of found.list.slice(1)) {
      if (this.#found !== found || !this.#browser.open) return;
      await this.#made(found, one).catch(() => {});
    }
  }

  /** What was made and never stood anywhere is of no use to anyone. */
  #drop(found) {
    if (!found) return;
    found.dropped = true;
    for (const one of found.list) one.made?.then(() => { if (!one.stood) rmSync(join(this.#plucker.folder, one.id), { recursive: true, force: true }); }, () => {});
  }

  close() { this.forget(); this.#drop(this.#found); this.#found = null; }
}
