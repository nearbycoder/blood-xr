// Worlds of somebody's own: making one, saving one, opening one and saying which there are. By hand
// through list.js, and in words through an agent on a developer's computer. See docs/WORLDS.md.
//
// A world is a page of this site with `#world=` and its id behind it, so it is gone to like any other:
// inside a headset, by the browser's back button, after a reload and from a link.
import { ExperienceError } from '../core.js';
import { homeOf, nowAt, placeOf, settle, startOf, worldsAt } from '../navigate.js';
import { BLANK, MOST, UNREAD, WorldFault, ago, alike, asOf, begin, card, empty, isStart, line, marked, newId, read, versionOf } from './format.js';
import { bring, fileName, pack } from './file.js';
import { Shelf } from './shelf.js';

/** Milliseconds after a change before it is written, so that a hundred at once are written once. */
const SOON = 400;
/** Milliseconds between pictures that nobody asked for. */
const FRESH = 20_000;
const CARD = { size: 480, shape: 16 / 9 };
/** Times in a row that a world may stop right after its changes went in before they are left out. */
const TRIES = 2;
/** Milliseconds of building between versions that nobody asked for. */
const APART = 10 * 60_000;

const NOTES = {
  full: 'This browser has no room left, so the last changes to this world aren\'t kept. Make some room and change something again.',
  passing: 'This browser isn\'t letting the page keep anything, so your worlds will be gone when you close it.',
  twice: 'This world was changed in another window or on another device too. So that nothing is lost, this one goes on as a copy.',
  stale: 'Another of your devices has changed this world. Open it again from your worlds to see that. If you change it here instead, this one goes on as a copy.',
};

const late = (id) => `bxr-late:${id}`;
const forget = (key) => { try { localStorage.removeItem(key); } catch { /* there is nothing there */ } };

/** `world` with what its page had no time left to keep, or null. Not if it was changed elsewhere after that. */
function lastOf(world) {
  const key = late(world.id);
  try {
    const text = localStorage.getItem(key);
    if (!text) return null;
    const { since, changes, code, saves, start, from, source } = JSON.parse(text);
    if (since.includes(world.changed)) return read({ ...world, changes, code, saves, ...(source && { start, from, source }) });
  } catch { /* it is no use */ }
  forget(key);
  return null;
}

/** The world somebody is in, when it is one of their own. It keeps itself. */
class Own {
  /** What a reload would find. Changed in place. */
  world;
  #worlds; #timer = 0; #writing = Promise.resolve(); #since; #dirty = false; #slight = false; #pictured = 0; #built = false; #shut = false; #anyway = false; #versioned = performance.now();
  /** Set once another device has changed it, and this one still shows how it was. */
  stale = false;

  constructor(worlds, world) {
    this.#worlds = worlds;
    this.world = world;
    this.#since = world.changed;
  }

  get id() { return this.world.id; }
  get name() { return this.world.name; }
  /** What it is called and for, without its contents. */
  get card() { const { picture, ...rest } = card(this.world); return rest; }

  /** It runs the build `source` of code of its own from now on, called `start`. It began from the world `from`. */
  runs({ start, from, source }) {
    const { world } = this;
    if (world.start === start && world.source === source) return;
    const moved = world.start !== start;
    Object.assign(world, { start, from, source });
    this.#built = true;
    this.soon();
    if (moved) this.#worlds.moved(this, '', true);
  }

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
      this.#built = true;
      this.soon();
      return '';
    },
    clear: () => { this.world.changes = {}; this.#built = true; this.#count(null); this.soon(); },
    attempt: () => this.#count(1) < TRIES || (this.#count(-1), false),
    proved: () => { this.#count(null); },
  };

  /** One of the values the experience keeps by itself between visits. */
  keep(key, value) {
    if (this.world.saves[key] === value) return;
    const saves = { ...this.world.saves, [key]: value };
    if (JSON.stringify(saves).length > MOST.saves) return;
    this.world.saves = saves;
    this.#built = true;
    this.soon();
  }

  // ── Writing ──────────────────────────────────────────────────────────────────────────────────

  /** From now on nothing that happens here is written: it has been thrown away, or is about to be another version. */
  shut() { this.#shut = true; }

  /** That didn't happen, so it goes on. What is here counts again, whatever was written meanwhile, unless `anyway` is false. */
  reopen(anyway = true) {
    this.#shut = false;
    if (!anyway) return;
    this.#anyway = true;
    this.soon();
  }

  /** Whether something here isn't written yet. */
  get dirty() { return this.#dirty; }

  /** `slight` if only its picture is new, which is no reason to keep both when another device changed it too. */
  soon(slight = false) {
    if (this.#shut) return;
    this.#slight = slight && (this.#slight || !this.#dirty);
    this.#dirty = true;
    if (this.#worlds.hasty) return this.hurry();
    this.#timer ||= setTimeout(() => this.flush(), SOON);
  }

  /**
   * A page that closes is gone before IndexedDB has answered it, so what changed in its last moments is
   * also put where that takes no waiting. `take` finds it there.
   */
  #jot() {
    const { changes, code, saves, changed, start, from, source } = this.world;
    try { localStorage.setItem(late(this.id), JSON.stringify({ since: [this.#since, changed], changes, code, saves, start, from, source })); } catch { /* the other way may still do */ }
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
    const slight = this.#slight;
    this.#slight = false;
    this.#writing = this.#writing.then(() => this.#write(now, slight));
    return this.#writing;
  }

  async #write(world, slight) {
    const { shelf } = this.#worlds;
    try {
      if (await shelf.put(world, this.#anyway ? Infinity : this.#since, slight)) {
        this.#anyway = false;
        this.#since = world.changed;
        if (!this.#dirty) forget(late(this.id));
        if (performance.now() - this.#versioned > APART) this.version();
        return '';
      }
      return await this.#copy(world);
    } catch (error) { return this.#full(error); }
  }

  #full(error) {
    console.warn('[blood-xr]', error);
    this.#worlds.say(NOTES.full);
    return 'full';
  }

  /** From here on this is another world, which begins as `world`. */
  async #copy(world) {
    const { shelf } = this.#worlds;
    const { id, made } = begin({ name: '' });
    Object.assign(this.world, { id, made, name: await shelf.freeName(world.name) });
    Object.assign(world, { id, made, name: this.world.name });
    await shelf.put(world);
    this.#since = world.changed;
    this.stale = false;
    this.#worlds.moved(this, NOTES.twice);
    return '';
  }

  /** Goes on as a copy, because another device's is about to take this one's place. Resolves like `flush`. */
  branch() {
    this.#writing = this.#writing.then(() => this.#copy(structuredClone(this.world))).catch((error) => this.#full(error));
    return this.#writing;
  }

  /**
   * Keeps how it is now as a version to go back to. Without a `name` only if none is like it already,
   * and without a word if there is no room.
   */
  async version(name = '', web = false) {
    this.#versioned = performance.now();
    const now = structuredClone({ ...versionOf(this.world, name), ...(web && { web }) });
    const add = (list) => {
      if (!name) return list.some((v) => alike(v, now)) || (empty(now.changes) && !Object.keys(now.saves).length && !now.source) ? list : [now, ...list];
      if (list.filter((v) => v.name).length >= MOST.versions) throw new WorldFault(`There are ${MOST.versions} versions with a name already. Throw one away first.`);
      return [now, ...list.filter((v) => v.name.toLowerCase() !== name.toLowerCase())];
    };
    try { await this.#worlds.shelf.changeVersions(this.id, add); } catch (error) {
      if (!name) return;
      throw error instanceof WorldFault ? error : new WorldFault('This browser has no room left for another version.');
    }
  }

  /** Takes a picture for its card, unless the last one is new enough. */
  async picture(anyway = false) {
    const now = performance.now();
    if (!anyway && this.#pictured && now - this.#pictured < FRESH) return;
    // Whoever only looks around changes nothing. It would come between what other devices do to it.
    if (!anyway && !this.#built) return;
    this.#pictured = now;
    this.#built = false;
    const picture = await this.#worlds.app.picture(CARD).catch(() => '');
    if (!picture || picture.length > MOST.picture) return;
    this.world.picture = picture;
    this.soon(true);
  }
}

/** What a version is called: its name, or when it was. To the second, because new code can come twice in a minute. */
export const label = ({ name, at }) => name || new Date(at).toISOString().slice(0, 19);

/** The one of `all` that `which` means: its id, its name, or part of it that only one has. */
function pick(all, which, none) {
  const wanted = line(which, 200).toLowerCase();
  const found = all.find((w) => w.id === which) ?? all.find((w) => w.name.toLowerCase() === wanted);
  if (found) return found;
  const near = wanted ? all.filter((w) => w.name.toLowerCase().includes(wanted)) : [];
  if (near.length === 1) return near[0];
  const names = (near.length ? near : all).slice(0, 12).map((w) => `"${w.name}"`).join(', ');
  throw new WorldFault(near.length ? `Several are called something like that: ${names}.` : all.length ? `There is no world called "${line(which, 60)}". There are ${names}.` : none);
}

export class Worlds {
  shelf;
  app;
  #list = null; #page = null; #asked = false; #warned = false; #going = false; #listeners = new AbortController();

  constructor(app, shelf = new Shelf()) {
    this.app = app;
    this.shelf = shelf;
    shelf.watch?.(this);
    app.addEventListener('edit', () => {
      // Drawing the view again costs a headset a frame, so there it waits until somebody saves or leaves.
      // Nor are the marks around what is chosen part of the world.
      if (app.world && !app.xr && !app.editing) app.world.picture();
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

  dispose() {
    this.#listeners.abort();
    this.shelf.dispose?.();
  }

  /** For `App.open`: the world of that id, about to be run by the experience at `from`. */
  async take(id, from) {
    let world;
    await this.shelf.sync();
    try { world = await this.shelf.get(id); } catch (error) { throw new ExperienceError('world', error.message, error); }
    const last = world && lastOf(world), start = (last ?? world)?.start;
    if (!world || !from.pathname.endsWith(`/${start}.wasm`)) throw Object.assign(new ExperienceError('world', 'That world isn\'t kept in this browser.'), { start });
    const own = new Own(this, world);
    if (last) {
      own.world = last;
      own.soon();
    }
    // How they found it, before they change anything.
    own.version();
    return own;
  }

  /** The picture of one that is on its way, for the room between worlds, or null. */
  async shot(own) { return own.world.picture ? (await import('./shots.js')).shotOf(own.world.picture) : null; }

  /** Before another world takes the place of this one. */
  async leaving() {
    const { world } = this.app;
    if (!world) return;
    await Promise.race([world.picture(!world.world.picture), new Promise((done) => setTimeout(done, 400))]);
  }

  // ── What can be done ─────────────────────────────────────────────────────────────────────────

  /** A card for each, the last changed first. */
  async list() {
    await this.app.world?.flush();
    return this.shelf.list();
  }

  /** Begins a world and goes there. Resolves to its card once it is running. */
  async make({ name = '', about = '', start = BLANK, web = [] } = {}) {
    if (!isStart(start)) throw new WorldFault(`"${line(start, 60)}" isn't a world to start from.`);
    const wanted = line(name, MOST.name);
    const world = begin({ name: await this.shelf.freeName(wanted || 'New world'), named: Boolean(wanted), about: line(about, MOST.about), start });
    marked(world, { name: web.includes('name'), about: web.includes('about') });
    await this.#keep(world);
    try { await this.#go(world); } catch (error) {
      await this.shelf.forget(world.id);
      throw error;
    }
    return this.app.world?.card ?? card(world);
  }

  /** Goes to one of them, by its id or its name. */
  async open(which) {
    const found = await this.find(which);
    // Reading it again while it is being written would make two of it.
    const own = this.app.world;
    if (found.id === own?.id) {
      if (own.stale) await this.#again(own, false);
      return this.app.world?.card ?? found;
    }
    await this.#go(found);
    return this.app.world?.card ?? found;
  }

  /**
   * Keeps what is here now, seen from here, starting here. In a world that isn't one's own that makes one,
   * and so does another name: the one it was stays as it is.
   */
  async save({ name = '', about = '', web = [] } = {}) {
    const { app } = this;
    const edit = await app.editor();
    app.keepNow();
    const wanted = line(name, MOST.name), purpose = line(about, MOST.about);
    const stand = edit.stands() ?? app.world?.world.stand ?? null;
    let own = app.world;
    const same = own && (!wanted || wanted === own.name || !own.world.named);
    if (same) {
      edit.settle();
      if (wanted && wanted !== own.name) marked(Object.assign(own.world, { name: await this.shelf.freeName(wanted), named: true }), { name: web.includes('name') });
    } else {
      const start = own?.world.start ?? startOf(app);
      if (!start) throw new WorldFault('This world is part of somebody\'s page, so it can\'t be saved as one of yours.');
      const now = edit.now() ?? own?.store.read() ?? { changes: {}, code: '' };
      await own?.flush();
      const world = begin({ name: await this.shelf.freeName(wanted || `My ${start}`), named: Boolean(wanted), about: own?.world.about ?? '', start });
      const { from, source } = own?.world ?? {};
      Object.assign(world, { changes: empty(now.changes) ? {} : now.changes, code: now.code, saves: { ...app.saves() }, ...(from && { from, source }) });
      marked(world, { name: web.includes('name'), about: own?.world.web?.includes('about') });
      await this.#keep(world);
      own = new Own(this, world);
      app.world = own;
      edit.keepIn(own.store);
    }
    own.world.stand = stand;
    if (purpose) marked(Object.assign(own.world, { about: purpose }), { about: web.includes('about') });
    own.soon();
    await own.picture(true);
    const why = await own.flush();
    if (why) throw new WorldFault(NOTES[why]);
    this.moved(own);
    return own.card;
  }

  // ── Versions of the open one ─────────────────────────────────────────────────────────────────

  #open(what) {
    const { world } = this.app;
    if (!world) throw new WorldFault(`This isn't a world of their own yet, so there is ${what}. Saving it makes it one.`);
    return world;
  }

  /** `{ id, name, at, web }` of each, the newest first. `name` is '' for those kept by themselves. */
  async versions() { return this.app.world ? (await this.shelf.versions(this.app.world.id)).map(({ id, name, at, web }) => ({ id, name, at, ...(web && { web }) })) : []; }

  /** Keeps how the open world is now under a name, to go back to. The same name takes the place of the older one. */
  async keepVersion(name, web = false) {
    const own = this.#open('nothing to go back to');
    const wanted = line(name, MOST.name);
    if (!wanted) throw new WorldFault('A version needs a name.');
    await this.#settled(own);
    await own.version(wanted, web);
    return wanted;
  }

  async dropVersion(id) { await this.shelf.changeVersions(this.#open('no version').id, (list) => list.filter((v) => v.id !== id)); }

  /** Keeps how the open world is now as a version, because its code is about to be another. */
  async before(own) {
    const edit = await this.app.editor();
    this.app.keepNow();
    edit.settle();
    await own.version();
  }

  /** Has everything that was changed until now in `own.world`, and written. */
  async #settled(own) {
    const edit = await this.app.editor();
    this.app.keepNow();
    edit.settle();
    own.world.stand = edit.stands() ?? own.world.stand;
    own.soon();
    await own.flush();
  }

  /**
   * Makes the open world what it was at a version, by its id, its name, part of it, or when it was. How it
   * is now is kept as a version first, so this can be undone the same way. Resolves to `{ to, until }`, the labels of both.
   */
  async back(which) {
    const own = this.#open('nothing to go back to');
    const all = await this.shelf.versions(own.id);
    if (!all.length) throw new WorldFault('There is no earlier version of this world yet.');
    const wanted = line(which, 200).toLowerCase();
    const near = wanted ? all.filter((v) => label(v).toLowerCase().includes(wanted)) : [];
    const found = all.find((v) => v.id === which) ?? all.find((v) => label(v).toLowerCase() === wanted) ?? (near.length === 1 ? near[0] : null);
    if (!found) throw new WorldFault(`Say which: ${(near.length ? near : all).slice(0, 12).map((v) => `"${label(v)}"`).join(', ')}.`);
    await this.#settled(own);
    await own.version();
    const until = (await this.shelf.versions(own.id)).find((v) => alike(v, own.world));
    const next = asOf(own.world, found);
    // Its code first. If that can't be had any more, nothing has changed.
    if ((own.world.source ?? '') !== (next.source ?? '') && own.world.from) {
      const now = await this.shelf.code?.(own.id, next.source ?? '');
      if (!now) throw new WorldFault('The code this world had then can\'t be brought back, so it stays as it is.');
      next.source = now;
    }
    own.shut();
    try {
      const since = own.world.changed;
      if (!(await this.shelf.put({ ...next, changed: Math.max(Date.now(), since + 1) }, since))) throw new WorldFault(NOTES.twice);
    } catch (error) {
      own.reopen(false);
      own.soon();
      throw error;
    }
    await this.#again(own, true);
    return { to: label(found), until: until ? label(until) : null };
  }

  /** Opens the open world once more, as it is on the shelf. If that fails, what is here counts if it is `ours`. */
  async #again(own, ours) {
    const { app } = this;
    own.shut();
    try {
      const { name, start } = (await this.shelf.cards()).find((w) => w.id === own.id) ?? own.world;
      // On another device it may have got code of its own.
      const moved = start !== startOf(app);
      const [url, base] = moved ? [new URL(`${start}.wasm`, app.url), new URL(`${start}/`, worldsAt).href] : [app.url, app.base];
      if (!(await app.open(url, { base, name, world: own.id }))) throw new WorldFault('Another world was opened in the meantime.');
      if (moved) this.moved(app.world, '', true);
    } catch (error) {
      if (app.world === own) own.reopen(ours);
      throw error;
    }
    if (app.world?.name !== own.name) this.moved(app.world);
  }

  // ── What other devices do, told by host/live/home.js ─────────────────────────────────────────

  /** Another device's is about to take the place of this one, which was changed here too. Resolves to whether it is safe as a copy. */
  async part(id) {
    const own = this.app.world;
    return own?.id === id && (await own.branch()) === '';
  }

  /** What is kept of one is what another device made of it now. */
  async renewed(id) {
    const { app } = this;
    const own = app.world;
    if (own?.id !== id || !(await this.has(id, false))) return;
    own.stale = true;
    // On a page it is simply there. In a headset everything around them would go away for a moment, and
    // somebody who is building would lose their place.
    if (app.xr || app.editing || own.dirty) return this.say(NOTES.stale);
    await this.#again(own, false).catch((error) => console.warn('[blood-xr]', error));
  }

  // ── All of them ──────────────────────────────────────────────────────────────────────────────

  /** A copy of one under another name, which stays on the shelf. The versions of the first don't come along. */
  async copy(which, name = '', web = false) {
    const { id } = await this.find(which);
    const { world: own } = this.app;
    if (own?.id === id) await this.#settled(own);
    const world = await this.shelf.get(id);
    const now = Date.now();
    Object.assign(world, { id: newId(), name: await this.shelf.freeName(line(name, MOST.name) || world.name), named: true, made: now, changed: now });
    if (line(name, MOST.name)) marked(world, { name: web });
    await this.#keep(world);
    return card(world);
  }

  /** One of them as a file, to be kept or given away: `{ name, text }`. Without its versions. */
  async toFile(which) {
    const { id } = await this.find(which);
    if (this.app.world?.id === id) await this.#settled(this.app.world);
    const world = await this.shelf.get(id);
    return { name: fileName(world.name), text: pack(world), note: world.from ? ' It holds what was built, but not the code of its own that this world has, which stays on your computer.' : '' };
  }

  /** Puts the worlds in some files on the shelf. Resolves to a sentence that says which, and what was wrong with others. */
  fromFiles(files) { return bring(files, { shelf: this.shelf, worldsAt, keep: (world) => this.#keep(world) }); }

  async rename(which, name, web = false) {
    const found = await this.find(which);
    const wanted = line(name, MOST.name);
    if (!wanted) throw new WorldFault('A world needs a name.');
    // Only its capitals may be different.
    const free = wanted.toLowerCase() === found.name.toLowerCase() ? wanted : await this.shelf.freeName(wanted);
    const { world: own } = this.app;
    if (own?.id === found.id) {
      marked(Object.assign(own.world, { name: free, named: true }), { name: web });
      own.soon();
      await own.flush();
      this.moved(own);
      return own.card;
    }
    const world = marked(Object.assign(await this.shelf.get(found.id), { name: free, named: true }), { name: web });
    await this.shelf.put(world, world.changed);
    return card(world);
  }

  /**
   * Throws one away, once the person has said yes to the page itself: whoever else asks for this, and
   * whatever they may do without a question, this one is always put to the person. Resolves to its card, or
   * null if they didn't say yes. `restore` takes it back out for a month.
   */
  async remove(which, canvas) {
    const found = await this.find(which);
    const yes = await this.#asks(`Throw away ${found.name}? You can bring it back for 30 days.`, 'Throw away', canvas);
    if (!yes) return null;
    const { app } = this;
    const own = app.world?.id === found.id ? app.world : null;
    await own?.flush();
    own?.shut();
    await this.shelf.remove(found.id);
    if (own) {
      const start = own.world.from ?? own.world.start;
      const to = start === BLANK ? homeOf(app) : null;
      await settle(app, to ?? new URL(`${start}/`, worldsAt), { replace: true });
    }
    return found;
  }

  /** Those that were thrown away and can still be had back. */
  thrown() { return this.shelf.thrown(); }

  async restore(which) {
    const found = pick(await this.thrown(), which, 'There is nothing to bring back.');
    const name = await this.shelf.freeName(found.name);
    await this.shelf.remove(found.id, false);
    return name === found.name ? found : this.rename(found.id, name, found.web?.includes('name'));
  }

  /** A question for the person, on the page or in the headset's menu. Silence is no. */
  async #asks(question, yes, canvas) {
    if (this.app.xr) return (await this.#inMenu()).confirm(question, yes);
    return (await this.#onPage(canvas)).confirm(question, yes);
  }

  /** The card of one, by its id, its name, or part of it that only one has. */
  async find(which) { return pick(await this.list(), which, 'There are no saved worlds yet.'); }

  /**
   * What an agent asks for: `{ do, name, about, start, world, version }`. The answer is what it needs to
   * know next. `web` lists which of its texts are to be marked, and with `hide` it isn't told those that are.
   */
  async do({ do: what, world, version, hide = false, web = [], ...rest }) {
    try { return await this.#done(what, { world, version, hide, web, ...rest }); } catch (error) {
      if (!hide || !(error instanceof WorldFault)) throw error;
      // It may list what there is.
      const texts = [...await this.shelf.cards(), ...await this.versions()].filter((w) => w.web === true || w.web?.includes('name')).map((w) => w.name).sort((a, b) => b.length - a.length);
      throw new WorldFault(texts.reduce((text, name) => text.replaceAll(name, UNREAD), error.message));
    }
  }

  async #done(what, { world, version, hide, web, ...rest }) {
    const told = (w, k) => (hide && w.web?.includes(k) ? UNREAD : w[k]);
    // One whose name it isn't told can still be opened, by its id.
    const brief = (w) => ({ name: told(w, 'name'), ...(told(w, 'name') !== w.name && { world: w.id }), ...(w.about && { about: told(w, 'about') }), starts_from: w.from ?? w.start, ...(w.from && { has_its_own_code: true }), changed: new Date(w.changed).toISOString().slice(0, 16) });
    const called = (v) => (hide && v.web ? UNREAD : label(v));
    const lasts = () => (this.shelf.lasting ? {} : { note: NOTES.passing });
    if (what === 'list') {
      const [all, versions, thrown] = [await this.list(), await this.versions(), await this.thrown()];
      return {
        open: this.app.world ? told(this.app.world.card, 'name') : null, ...(versions.length && { versions_of_it: versions.slice(0, 20).map((v) => ({ version: called(v), kept: ago(v.at) })) }),
        worlds: all.slice(0, 40).map(brief), ...(all.length > 40 && { more: all.length - 40 }),
        ...(thrown.length && { thrown_away: thrown.slice(0, 20).map((w) => told(w, 'name')) }), ...lasts(),
      };
    }
    if (what === 'new') return { opened: brief(await this.make({ ...rest, web })), they: 'stand in it now', ...lasts() };
    if (what === 'open') return { opened: brief(await this.open(world ?? rest.name)), they: 'stand in it now' };
    if (what === 'save') {
      const saved = brief(await this.save({ ...rest, web }));
      return { saved, ...(version && { version: await this.keepVersion(version, web.includes('version')) }), ...lasts() };
    }
    if (what === 'back') {
      const versions = await this.versions(), { to, until } = await this.back(version ?? '');
      const safe = (name) => (versions.some((v) => hide && v.web && v.name === name) ? UNREAD : name);
      return { back_to: safe(to), ...(until && { until_now: safe(until), note: 'How it was until now is that version, to go back to.' }) };
    }
    const which = world ?? this.app.world?.id ?? '';
    if (what === 'copy') return { copied_to: brief(await this.copy(which, rest.name, web.includes('name'))), they: 'are still where they were' };
    if (what === 'rename') return { renamed: brief(await this.rename(which, rest.name, web.includes('name'))) };
    if (what === 'delete') {
      const gone = await this.remove(which);
      return gone ? { thrown_away: told(gone, 'name'), note: '"restore" brings it back for 30 days.' } : { kept: true, note: 'They were asked and didn\'t say yes.' };
    }
    if (what === 'restore') return { restored: brief(await this.restore(world ?? rest.name)) };
    throw new WorldFault('There is nothing like that to do with worlds.');
  }

  /** Whether one of that id is kept here. */
  async has(id, ask = true) {
    if (ask) await this.shelf.sync();
    return (await this.shelf.cards()).some((w) => w.id === id && !w.gone);
  }

  /**
   * The folder that a world starts from now, or null if it is gone. An address that somebody kept, or goes back
   * to, may be from before it had code of its own.
   */
  async placeOf(id) {
    if (!(await this.has(id))) return null;
    const world = await this.shelf.get(id).catch(() => null);
    return world && (lastOf(world) ?? world).start;
  }

  /** Gets one ready that somebody in a headset seems about to go to. Without an `id` it is one that is yet to be made. */
  expect({ start, id }) { this.app.expect(id ? placeOf(id, start) : new URL(`${start}/`, worldsAt), true); }

  /** What the headset's menu says somebody points at. */
  async soon(link) { (await this.#inMenu()).soon(link); }

  /** What the headset's menu asks for. */
  async asked(link) { return (await this.#inMenu()).asked(link); }

  async #inMenu() {
    this.#page ??= new (await import('./menu.js')).MenuPage(this);
    return this.#page;
  }

  /** The list for somebody without an agent: on the page, or in the menu while they are in a headset. */
  async show(canvas) {
    if (this.app.xr) return (await this.#inMenu()).show();
    (await this.#onPage(canvas)).show();
  }

  #onPage(canvas = this.app.canvas) {
    this.#list ??= import('./list.js').then(({ List }) => new List(this, canvas));
    return this.#list;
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

  async #go({ id, start, name }) {
    if (!(await settle(this.app, placeOf(id, start), { name }))) throw new WorldFault('They turned back on the way there.');
  }

  /** The world on the page has another id or name now. With `folder` it starts from another world too. */
  moved(own, note = '', folder = false) {
    if (this.app.world !== own) return;
    nowAt(placeOf(own.id, own.world.start), own.name, folder);
    this.app.tellWorld(note);
  }

  /** Something the person should know. */
  say(note) { this.app.tellWorld(note); }
}
