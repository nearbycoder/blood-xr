// The shelf for somebody's own worlds on a page from their own server, which keeps them too: in
// ~/.blood-xr/worlds, for every device that is paired. The page works with what is in its browser, as
// anywhere else, so that nothing waits for the network and nothing is lost while the server is away. This
// brings the two in step: before worlds are listed or opened, a little after a change, and when somebody
// comes back to the page.
import { WorldFault, newId, read } from '../worlds/format.js';
import { Shelf } from '../worlds/shelf.js';

const AT = '/live/worlds';
/** Milliseconds after a change before the server is told. A world that is being built changes all the time. */
const SOON = 2500;
/** Milliseconds that the page waits for a server that doesn't answer, and that an answer counts as new. */
const PATIENCE = 4000, NEW = 500;
/** Milliseconds until a server that was away is asked again. */
const AGAIN = 20_000;

const ask = (path = '', options = {}) => fetch(`${AT}${path}`, { signal: AbortSignal.timeout(options.body || path ? 60_000 : PATIENCE), ...options });
const json = async (path) => { const r = await ask(path); if (!r.ok) throw new Error(`The server says ${r.status}.`); return r.json(); };
const send = async (path, value) => {
  const r = await ask(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  if (!r.ok && r.status !== 409) throw new Error((await r.json().catch(() => null))?.error ?? `The server says ${r.status}.`);
  return r.ok;
};

export class HomeShelf extends Shelf {
  #running = null; #at = -Infinity; #timer = 0; #waiting = false; #reached = false; #told = false; #worlds = null;
  #seen = () => { if (document.hidden ? this.#waiting : this.#worlds?.app.world) this.sync(true); };

  constructor(factory) {
    super(factory);
    document.addEventListener('visibilitychange', this.#seen);
  }

  /** `worlds` is told before what is open is replaced here, and after. */
  watch(worlds) { this.#worlds = worlds; }

  dispose() {
    clearTimeout(this.#timer);
    document.removeEventListener('visibilitychange', this.#seen);
  }

  /** Said where somebody can bring a world from a file. */
  note = 'Things in a world from a file get plain names here, also in one that you saved yourself, and your agent isn’t told what its texts say.';

  /** `{ world, less }` of a world out of a file, with names in plain words, see tools/live/brought.mjs. Without the server it can't come in. */
  async plain(world) {
    const r = await ask('', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(world) }).catch(() => null);
    if (r?.status === 422) throw new WorldFault((await r.json()).error);
    if (!r?.ok) throw new WorldFault('Your computer has to look through a file first, and it can’t be reached.');
    const { world: clean, less } = await r.json();
    return { world: read(clean), less };
  }

  get lasting() { return super.lasting || this.#reached; }

  // ── What changes something, or shows it ──────────────────────────────────────────────────────

  async list() { await this.sync(); return super.list(); }

  async put(world, since, slight) {
    const kept = await super.put(world, since, slight);
    if (kept) this.#soon();
    return kept;
  }

  async remove(id, gone) {
    await super.remove(id, gone);
    this.#waiting = true;
    await this.sync(true);
  }

  async forget(id) {
    const card = (await this.cards()).find((w) => w.id === id);
    await super.forget(id);
    if (card?.step) await ask(`/${id}?since=${card.step}`, { method: 'DELETE' }).catch(() => {});
  }

  /**
   * Has the server put back the code that one had as the build `source`, '' for before it had any of its own.
   * Resolves to the build that it is now, or null if that can't be done.
   */
  async code(id, source) {
    const r = await ask(`/${id}/code?source=${encodeURIComponent(source)}`, { method: 'POST', body: '{}', signal: AbortSignal.timeout(180_000) }).catch(() => null);
    return r?.ok ? (await r.json()).source : null;
  }

  async versions(id) {
    await this.#versions(id).catch((error) => this.#away(error));
    return super.versions(id);
  }

  async changeVersions(id, change) {
    await super.changeVersions(id, change);
    // Not waited for: it can be megabytes, and the next time they are looked at the rest follows.
    this.sync().then(() => this.#versions(id)).catch((error) => this.#away(error));
  }

  // ── In step ──────────────────────────────────────────────────────────────────────────────────

  #away(error) {
    if (!this.#told) console.info('[blood-xr] Worlds stay in this browser for now:', error.message);
    this.#told = true;
  }

  #soon(ms = SOON) {
    this.#waiting = true;
    // A page that is hidden may be about to go.
    if (document.hidden && ms === SOON) return void this.sync(true);
    this.#timer ||= setTimeout(() => { this.#timer = 0; this.sync(true); }, ms);
  }

  /** Has both know the same. Never fails: without the server the browser's own are all there is. `anyway` asks even if it was just asked. */
  sync(anyway = false) {
    if (this.#running) return anyway ? this.#running.then(() => this.sync()) : this.#running;
    if (!anyway && !this.#waiting && performance.now() - this.#at < NEW) return Promise.resolve();
    clearTimeout(this.#timer);
    this.#timer = 0;
    this.#waiting = false;
    const run = () => this.#all().then(() => { this.#told = false; }, (error) => { this.#away(error); this.#soon(AGAIN); });
    // Two tabs at it at once would each make a copy of what doesn't fit together.
    this.#running = (navigator.locks ? navigator.locks.request('bxr-worlds', run) : run()).finally(() => {
      this.#running = null;
      this.#at = performance.now();
    });
    return this.#running;
  }

  async #all() {
    const there = new Map((await json('')).map((w) => [w.id, w]));
    this.#reached = true;
    const here = new Map((await this.cards()).map((w) => [w.id, w]));
    let fault = null;
    for (const id of new Set([...here.keys(), ...there.keys()])) {
      // One that can't be read or sent doesn't keep the others from it.
      try { await this.#one(id, here.get(id), there.get(id)); } catch (error) { fault = error; }
    }
    if (fault) throw fault;
  }

  async #one(id, here, there) {
    if (here && here.changed === there?.changed) return here.step === here.changed ? undefined : this.mark(id, here.changed);
    const news = here && here.changed !== here.step;
    // Unless the other has news too, a new picture is as good as any.
    const changedHere = news && !here.slight;
    // One the server has no longer was lost there. What is thrown away is kept and says so.
    if (here && (!there || (news && there.changed === here.step) || (changedHere && there.gone))) return this.#send(id, there?.changed ?? 0);
    // Changed in both places. If one of them only threw it away, the other counts.
    if (changedHere && !here.gone) await this.#part(id);
    const world = await json(`/${id}`);
    const now = (await this.cards()).find((w) => w.id === id)?.changed;
    if (now !== here?.changed) return;
    await this.replace({ ...read(world), ...(world.gone && { gone: world.gone }) }, now);
    this.#worlds?.renewed(id);
  }

  async #send(id, since) {
    const world = await this.whole(id);
    if (!world) return;
    if (await send(`/${id}?since=${since}`, world)) {
      await this.mark(id, world.changed);
      if (!since) await this.#versions(id);
    } else this.#waiting = true;
  }

  /** What was made of it here becomes a world of its own, so that the other's can take its place. */
  async #part(id) {
    if (await this.#worlds?.part(id)) return;
    const world = await this.whole(id);
    const now = Date.now();
    const copy = { ...world, id: newId(), name: await this.freeName(world.name), changed: now };
    await super.put(copy);
    await this.#send(copy.id, 0);
  }

  async #versions(id) {
    if (!(await this.cards()).some((w) => w.id === id && w.step)) return;
    const [there, here] = [await json(`/${id}/versions`), await this.allVersions(id)];
    const kept = new Map(here.map((v) => [v.id, v])), known = new Map(there.map((v) => [v.id, v]));
    const more = [];
    for (const v of there) {
      if (v.gone ? kept.get(v.id) && !kept.get(v.id).gone : !kept.has(v.id)) more.push(v.gone ? { id: v.id, at: v.at, gone: true } : await json(`/${id}/versions/${v.id}`));
    }
    for (const v of here) if (!known.has(v.id) || (v.gone && !known.get(v.id).gone)) await send(`/${id}/versions/${v.id}`, v);
    if (more.length) await this.addVersions(id, more);
  }
}
