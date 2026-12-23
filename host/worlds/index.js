// Worlds of somebody's own: making one, saving one, opening one and saying which there are. By hand
// through list.js, and in words through an agent on a developer's computer. See docs/WORLDS.md.
//
// A world is a page of this site with `#world=` and its id behind it, so it is gone to like any other:
// inside a headset, by the browser's back button, after a reload and from a link.
import { ExperienceError } from '../core.js';
import { nowAt, settle, startOf, worldsAt } from '../navigate.js';
import { BLANK, MOST, WorldFault, begin, card, empty, isStart, line, read } from './format.js';
import { Shelf } from './shelf.js';

/** Milliseconds after a change before it is written, so that a hundred at once are written once. */
const SOON = 400;
/** Milliseconds between pictures that nobody asked for. */
const FRESH = 20_000;
const CARD = { size: 480, shape: 16 / 9 };
/** Times in a row that a world may stop right after its changes went in before they are left out. */
const TRIES = 2;

const NOTES = {
  full: 'This browser has no room left, so the last changes to this world aren\'t kept. Make some room and change something again.',
  passing: 'This browser isn\'t letting the page keep anything, so your worlds will be gone when you close it.',
  twice: 'This world was changed in another window too. So that nothing is lost, this one goes on as a copy.',
};

const late = (id) => `bxr-late:${id}`;
const forget = (key) => { try { localStorage.removeItem(key); } catch { /* there is nothing there */ } };

/** `world` with what its page had no time left to keep, or null. Not if it was changed elsewhere after that. */
function lastOf(world) {
  const key = late(world.id);
  try {
    const text = localStorage.getItem(key);
    if (!text) return null;
    const { since, changes, code, saves } = JSON.parse(text);
    if (since.includes(world.changed)) return read({ ...world, changes, code, saves });
  } catch { /* it is no use */ }
  forget(key);
  return null;
}

/** The world somebody is in, when it is one of their own. It keeps itself. */
class Own {
  /** What a reload would find. Changed in place. */
  world;
  #worlds; #timer = 0; #writing = Promise.resolve(); #since; #dirty = false; #pictured = 0;

  constructor(worlds, world) {
    this.#worlds = worlds;
    this.world = world;
    this.#since = world.changed;
  }

  get id() { return this.world.id; }
  get name() { return this.world.name; }
  /** What it is called and for, without its contents. */
  get card() { const { picture, ...rest } = card(this.world); return rest; }

  // ── What host/edit keeps, in the shape of its own `Store` ────────────────────────────────────

  #count(change) {
    // At once, because a page that hangs never gets to write anything later.
    const key = `bxr-tries:${this.id}`;
    try {
      const before = Number(localStorage.getItem(key)) || 0;
      if (change === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(before + change));
      return before;
    } catch { return 0; }
  }

  store = {
    read: () => (empty(this.world.changes) ? null : { changes: this.world.changes, code: this.world.code }),
    write: (changes, code = '') => {
      const next = empty(changes) ? {} : changes;
      const text = JSON.stringify(next);
      if (text.length > MOST.changes) return 'large';
      if (text === JSON.stringify(this.world.changes) && code === this.world.code) return '';
      Object.assign(this.world, { changes: next, code });
      this.soon();
      return '';
    },
    clear: () => { this.world.changes = {}; this.#count(null); this.soon(); },
    attempt: () => this.#count(1) < TRIES || (this.#count(-1), false),
    proved: () => { this.#count(null); },
  };

  /** One of the values the experience keeps by itself between visits. */
  keep(key, value) {
    if (this.world.saves[key] === value) return;
    const saves = { ...this.world.saves, [key]: value };
    if (JSON.stringify(saves).length > MOST.saves) return;
    this.world.saves = saves;
    this.soon();
  }

  // ── Writing ──────────────────────────────────────────────────────────────────────────────────

  soon() {
    this.#dirty = true;
    if (this.#worlds.hasty) return this.hurry();
    this.#timer ||= setTimeout(() => this.flush(), SOON);
  }

  /**
   * A page that closes is gone before IndexedDB has answered it, so what changed in its last moments is
   * also put where that takes no waiting. `take` finds it there.
   */
  #jot() {
    const { changes, code, saves, changed } = this.world;
    try { localStorage.setItem(late(this.id), JSON.stringify({ since: [this.#since, changed], changes, code, saves })); } catch { /* the other way may still do */ }
  }

  /** Writes what isn't written yet, both ways, since the page may be going. */
  hurry() {
    if (!this.#dirty) return;
    this.#jot();
    this.flush();
  }

  /** Writes what isn't written yet. Resolves to '' or why it couldn't. */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = 0;
    if (!this.#dirty) return this.#writing;
    this.#dirty = false;
    this.world.changed = Math.max(Date.now(), this.#since + 1);
    const now = structuredClone(this.world);
    this.#writing = this.#writing.then(() => this.#write(now));
    return this.#writing;
  }

  async #write(world) {
    const { shelf } = this.#worlds;
    try {
      if (await shelf.put(world, this.#since)) {
        this.#since = world.changed;
        if (!this.#dirty) forget(late(this.id));
        return '';
      }
      const { id, made } = begin({ name: '' });
      Object.assign(this.world, { id, made, name: await this.#worlds.freeName(world.name) });
      Object.assign(world, { id, made, name: this.world.name });
      await shelf.put(world);
      this.#since = world.changed;
      this.#worlds.moved(this, NOTES.twice);
      return '';
    } catch (error) {
      console.warn('[blood-xr]', error);
      this.#worlds.say(NOTES.full);
      return 'full';
    }
  }

  /** Takes a picture for its card, unless the last one is new enough. */
  async picture(anyway = false) {
    const now = performance.now();
    if (!anyway && this.#pictured && now - this.#pictured < FRESH) return;
    this.#pictured = now;
    const picture = await this.#worlds.app.picture(CARD).catch(() => '');
    if (!picture || picture.length > MOST.picture) return;
    this.world.picture = picture;
    this.soon();
  }
}

export class Worlds {
  shelf;
  app;
  #list = null; #page = null; #asked = false; #warned = false; #going = false; #listeners = new AbortController();

  constructor(app, shelf = new Shelf()) {
    this.app = app;
    this.shelf = shelf;
    app.addEventListener('edit', () => {
      // Drawing the view again costs a headset a frame, so there it waits until somebody saves or leaves.
      if (app.world && !app.xr) app.world.picture();
    });
    const { signal } = this.#listeners;
    // Whether this hears of it before or after host/edit has handed over the last changes is chance.
    const going = (is) => () => { this.#going = is; if (this.hasty) app.world?.hurry(); };
    document.addEventListener('visibilitychange', going(false), { signal });
    addEventListener('pagehide', going(true), { signal });
    addEventListener('pageshow', going(false), { signal });
  }

  /** Whether there may be no later in which to write. */
  get hasty() { return this.#going || document.hidden; }

  dispose() { this.#listeners.abort(); }

  /** For `App.open`: the world of that id, about to be run by the experience at `from`. */
  async take(id, from) {
    let world;
    try { world = await this.shelf.get(id); } catch (error) { throw new ExperienceError('world', error.message, error); }
    if (!world || !from.pathname.endsWith(`/${world.start}.wasm`)) throw new ExperienceError('world', 'That world isn\'t kept in this browser.');
    const own = new Own(this, world);
    const last = lastOf(world);
    if (last) {
      own.world = last;
      own.soon();
    }
    return own;
  }

  /** Before another world takes the place of this one. */
  async leaving() {
    const { world } = this.app;
    if (!world) return;
    await Promise.race([world.picture(), new Promise((done) => setTimeout(done, 400))]);
  }

  // ── What can be done ─────────────────────────────────────────────────────────────────────────

  /** A card for each, the last changed first. */
  async list() {
    await this.app.world?.flush();
    return this.shelf.list();
  }

  /** Begins a world and goes there. Resolves to its card once it is running. */
  async make({ name = '', about = '', start = BLANK } = {}) {
    if (!isStart(start)) throw new WorldFault(`"${line(start, 60)}" isn't a world to start from.`);
    const wanted = line(name, MOST.name);
    const world = begin({ name: await this.freeName(wanted || 'New world'), named: Boolean(wanted), about: line(about, MOST.about), start });
    await this.#keep(world);
    try { await this.#go(world); } catch (error) {
      await this.shelf.remove(world.id);
      throw error;
    }
    return this.app.world?.card ?? card(world);
  }

  /** Goes to one of them, by its id or its name. */
  async open(which) {
    const found = await this.find(which);
    // Reading it again while it is being written would make two of it.
    if (found.id === this.app.world?.id) return this.app.world.card;
    await this.#go(found);
    return this.app.world?.card ?? found;
  }

  /**
   * Keeps what is here now, seen from here, starting here. In a world that isn't one's own that makes one,
   * and so does another name: the one it was stays as it is.
   */
  async save({ name = '', about = '' } = {}) {
    const { app } = this;
    const edit = await app.editor();
    app.keepNow();
    const wanted = line(name, MOST.name), purpose = line(about, MOST.about);
    const stand = edit.stands() ?? app.world?.world.stand ?? null;
    let own = app.world;
    const same = own && (!wanted || wanted === own.name || !own.world.named);
    if (same) {
      edit.settle();
      if (wanted && wanted !== own.name) Object.assign(own.world, { name: await this.freeName(wanted), named: true });
    } else {
      const start = own?.world.start ?? startOf(app);
      if (!start) throw new WorldFault('This world is part of somebody\'s page, so it can\'t be saved as one of yours.');
      const now = edit.now() ?? own?.store.read() ?? { changes: {}, code: '' };
      await own?.flush();
      const world = begin({ name: await this.freeName(wanted || `My ${start}`), named: Boolean(wanted), about: own?.world.about ?? '', start });
      Object.assign(world, { changes: empty(now.changes) ? {} : now.changes, code: now.code, saves: { ...app.saves() } });
      await this.#keep(world);
      own = new Own(this, world);
      app.world = own;
      edit.keepIn(own.store);
    }
    own.world.stand = stand;
    if (purpose) own.world.about = purpose;
    own.soon();
    await own.picture(true);
    const why = await own.flush();
    if (why) throw new WorldFault(NOTES[why]);
    this.moved(own);
    return own.card;
  }

  /** The card of one, by its id, its name, or part of it that only one has. */
  async find(which) {
    const all = await this.list();
    const wanted = line(which, 200).toLowerCase();
    const found = all.find((w) => w.id === which) ?? all.find((w) => w.name.toLowerCase() === wanted);
    if (found) return found;
    const near = wanted ? all.filter((w) => w.name.toLowerCase().includes(wanted)) : [];
    if (near.length === 1) return near[0];
    const names = (near.length ? near : all).slice(0, 12).map((w) => `"${w.name}"`).join(', ');
    throw new WorldFault(near.length ? `Several are called something like that: ${names}.` : all.length ? `There is no world called "${line(which, 60)}". There are ${names}.` : 'There are no saved worlds yet.');
  }

  /**
   * What an agent asks for: `{ do: 'new' | 'open' | 'save' | 'list', name, about, start, world }`. The
   * answer is what it needs to know next.
   */
  async do({ do: what, world, ...rest }) {
    const brief = ({ name, about, start, changed }) => ({ name, ...(about && { about }), starts_from: start, changed: new Date(changed).toISOString().slice(0, 16) });
    const lasts = () => (this.shelf.lasting ? {} : { note: NOTES.passing });
    if (what === 'list') {
      const all = await this.list();
      return { open: this.app.world?.name ?? null, worlds: all.slice(0, 40).map(brief), ...(all.length > 40 && { more: all.length - 40 }), ...lasts() };
    }
    if (what === 'new') return { opened: brief(await this.make(rest)), they: 'stand in it now', ...lasts() };
    if (what === 'open') return { opened: brief(await this.open(world ?? rest.name)), they: 'stand in it now' };
    if (what === 'save') return { saved: brief(await this.save(rest)), ...lasts() };
    throw new WorldFault('There is nothing like that to do with worlds.');
  }

  /** What the headset's menu asks for. */
  async asked(link) { return (await this.#inMenu()).asked(link); }

  async #inMenu() {
    this.#page ??= new (await import('./menu.js')).MenuPage(this);
    return this.#page;
  }

  /** The list for somebody without an agent: on the page, or in the menu while they are in a headset. */
  async show(canvas) {
    if (this.app.xr) return (await this.#inMenu()).show();
    this.#list ??= import('./list.js').then(({ List }) => new List(this, canvas));
    (await this.#list).show();
  }

  // ── Between them ─────────────────────────────────────────────────────────────────────────────

  async #keep(world) {
    // Asked once somebody has something to lose. Without it, a browser that runs out of room may clear it.
    if (!this.#asked) {
      this.#asked = true;
      navigator.storage?.persist?.().catch(() => {});
    }
    try { await this.shelf.put(world); } catch (error) {
      console.warn('[blood-xr]', error);
      throw new WorldFault('This browser has no room left for another world.');
    }
    if (!this.shelf.lasting && !this.#warned) {
      this.#warned = true;
      this.say(NOTES.passing);
    }
  }

  #go({ id, start }) { return settle(this.app, new URL(`${start}/#world=${id}`, worldsAt)); }

  /** `name`, or the first of `name 2`, `name 3` that nobody has. */
  async freeName(name) {
    const taken = new Set((await this.shelf.list()).map((w) => w.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    const short = name.replace(/ \d+$/, '').slice(0, MOST.name - 5);
    for (let n = 2; ; n++) if (!taken.has(`${short} ${n}`.toLowerCase())) return `${short} ${n}`;
  }

  /** The world on the page has another id or name now. */
  moved(own, note = '') {
    if (this.app.world !== own) return;
    nowAt(new URL(`${own.world.start}/#world=${own.id}`, worldsAt), own.name);
    this.app.tellWorld(note);
  }

  /** Something the person should know. */
  say(note) { this.app.tellWorld(note); }
}
