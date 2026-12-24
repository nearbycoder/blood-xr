// "Change things" on a page: fetches the build of a world that can be changed, puts it in place of the
// running one, and keeps what somebody changed on their own device. See docs/CHANGING.md.
//
// `host/run.js` imports this only once somebody asks for it or has changed the world before. Nothing here
// listens to the network, to other windows or to the address of the page: only the person's own presses
// and this browser's own storage get to `Experience.edit`.
import * as abi from '../abi.js';
import { Experience } from '../core.js';
import { startModule } from '../start.js';
import { Reloader } from './reload.js';
import { Store } from './store.js';

/** Frames that a world has to live through before what was changed is kept, or what was kept is trusted. */
const CALM = 30;
const PROOF = 120;
/** Milliseconds a page waits for the bigger build before it opens the world as it was made. */
const PATIENCE = 15_000;
/** Milliseconds of a frame that making models may take. */
const BUILD_MS = 1.3;

const NOTES = {
  large: 'That is more than this browser keeps for one world, so the last changes will be gone next time.',
  storage: 'This browser isn\'t letting the page keep anything, so your changes will be gone next time.',
  absent: 'Your changes to this world couldn\'t be loaded, so it is as it was made. They are still kept.',
  harmful: 'Your changes stopped this world, so it is as it was made. "Put everything back" throws them away.',
  fell: 'This world stopped and was started again.',
  without: 'This world stopped because of your last changes, so it was started again without them.',
};

export class Edit {
  /** `{ on, loading, count, note }`, and while it is on `{ undo, redo, sky, alike, chosen }`. */
  state = { on: false, loading: false, count: 0, note: '', undo: 0, redo: 0, sky: false, alike: false, chosen: null };
  #app; #canvas; #store = null; #getting = null; #bar = null; #swapper = null;
  /** The instance that `drawn` last saw, and what it had to say. */
  /** Where the person should stand in a world of their own, until they do: `{ at, turn }`. */
  #stand = null;
  #x = null; #news = 0; #rev = -1; #calm = 0; #proof = 0; #code = ''; #inside = false;
  #listeners = new AbortController();

  constructor(app, canvas) {
    this.#app = app;
    this.#canvas = canvas;
    if (app.url) this.#store = storeOf(app);
    const { signal } = this.#listeners;
    // Closing the page soon after a change shouldn't lose it, and isn't the world's fault.
    addEventListener('pagehide', () => this.closing(), { signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.closing(); }, { signal });
  }

  get #can() { return Boolean(this.#app.x?.changeable) && !this.#app.error; }

  // ── Opening a world ──────────────────────────────────────────────────────────────────────────

  /**
   * The build of a world that takes changes: `{ x, build }`, or null if it can't be had. A developer's
   * server has only one build, which takes them already. `on.compiled()` hears when it has been downloaded.
   */
  async fetch(url, on = {}) {
    if (document.querySelector('meta[name="bxr-live"]')) return null;
    try {
      const { module, code } = await download(url);
      on.compiled?.();
      return { x: await startModule(module), build: code };
    } catch {
      return null;
    }
  }

  /** The same build, only downloaded and compiled, for host/ahead.js: `{ module, build }`. */
  async ahead(url, on) {
    const { module, code } = await download(url);
    on.compiled?.();
    return { module, build: code };
  }

  /** `host/run.js` calls this with a world that is about to run. Returns the one that should. */
  opened(x) {
    const app = this.#app;
    this.#store = storeOf(app);
    this.#stand = x.changeable ? app.world?.world.stand ?? null : null;
    this.#swapper = null;
    this.#getting = null;
    this.#code = app.build ?? '';
    this.#x = x;
    this.#rev = x.changeable ? x.edit({}).rev : -1;
    this.#calm = this.#proof = 0;
    this.#set({ on: false, loading: false, count: 0, note: '', undo: 0, redo: 0, chosen: null });
    const kept = this.#store.read();
    if (!kept) return x;
    if (!x.changeable) { this.#set({ note: NOTES.absent }); return x; }
    if (!this.#store.attempt()) { this.#set({ note: NOTES.harmful }); return x; }
    try {
      this.#apply(x, kept);
      return x;
    } catch {
      this.#set({ note: NOTES.harmful });
      const again = new Experience(new WebAssembly.Instance(x.module, {}).exports);
      again.module = x.module;
      app.restoreSaved(again);
      this.#x = again;
      // Counted from here, or what was left out would be written over with nothing.
      this.#rev = again.edit({}).rev;
      return again;
    }
  }

  /** The person went back to a world that `opened` has seen, so it holds its changes already. */
  returned(x) {
    this.#store = storeOf(this.#app);
    this.#stand = null;
    this.#swapper = null;
    this.#getting = null;
    this.#code = this.#app.build ?? '';
    this.#x = x;
    this.#rev = x.changeable ? x.edit({}).rev : -1;
    this.#calm = this.#proof = 0;
    this.#set({ on: false, loading: false, note: '', undo: 0, redo: 0, chosen: null });
    if (!x.changeable) return;
    // Nobody had pressed "Done", but coming back to things with a palette out is no welcome.
    this.press('off');
  }

  #apply(x, { changes, code }) {
    x.command(JSON.stringify({ op: 'apply', changes, same_code: code !== '' && code === this.#code }));
    this.#proof = PROOF;
    const { count, rev } = x.edit({});
    this.#rev = rev;
    this.#set({ count });
  }

  /** What is kept, for a world that starts again from the beginning. The second time in a row, nothing. */
  again(x, falls) {
    if (!x.changeable || !this.#store) return;
    const kept = falls === 1 && !this.#proof && this.#store.read();
    this.#calm = this.#proof = 0;
    this.#rev = -1;
    this.#stand = this.#app.world?.world.stand ?? null;
    if (kept) { try { this.#apply(x, kept); } catch { /* it opens as it was made */ } }
  }

  // ── For a world of one's own; see host/worlds ───────────────────────────────────────────────

  /** What is changed now: `{ changes, code }`, or null if this build can't say. */
  now() {
    if (!this.#can) return null;
    return { changes: JSON.parse(this.#app.x.command('{"op":"changes"}')).changes, code: this.#code };
  }

  /** Keeps from now on in `store` what is changed here. */
  keepIn(store) {
    if (this.#proof) this.#store?.proved();
    this.#calm = this.#proof = 0;
    this.#store = store;
  }

  /** Shows the person a sentence. */
  tell(note) { this.#set({ note }); }

  /** Keeps now what would be kept in a moment, also what no frame has shown yet. */
  settle() {
    if (!this.#can) return;
    let news = this.#calm > 0;
    try { news ||= this.#rev !== -1 && this.#app.x.edit({}).rev !== this.#rev; } catch { return; }
    if (news) this.#keep();
  }

  /** Where the person stands and which way they face: `{ at, turn }`, or null. */
  stands() {
    if (!this.#can || this.#stand) return this.#stand;
    const { at, turn } = this.#ask({ op: 'stand', head: this.#head() });
    return at ? { at, turn } : null;
  }

  #head() { return Array.from(this.#app.x.input.subarray(abi.IN_HEAD, abi.IN_HEAD + 7)); }
  #ask(request) { return JSON.parse(this.#app.x.command(JSON.stringify(request))); }

  /** Before a frame, while the input still says where the head is in the room. */
  arrive() {
    if (!this.#stand) return;
    const stand = this.#stand;
    this.#stand = null;
    if (this.#can) this.#ask({ op: 'stand', head: this.#head(), ...stand });
  }

  // ── On and off ───────────────────────────────────────────────────────────────────────────────

  async turn(on) {
    if (on && !this.#can) await (this.#getting ??= this.#get().finally(() => { this.#getting = null; }));
    if (this.#can && on !== this.state.on) this.press(on ? 'on' : 'off');
  }

  /** Fetches the build that can be changed and lets it take over where the running one is. */
  async #get() {
    const app = this.#app;
    if (!app.x || app.error) throw new Error('The experience is not running.');
    const { url } = app;
    this.#set({ loading: true, note: '' });
    try {
      const { module, code } = await download(url);
      if (app.url !== url) throw new Error('Another world was opened.');
      this.#swapper ??= this.#makeSwapper();
      const drawn = this.#swapper.take(module);
      await new Promise((done, fail) => {
        // It is in place before it has been drawn, and that is soon enough to press things.
        const look = () => (this.#can ? done() : setTimeout(look, 4));
        drawn.catch(fail);
        look();
      });
      app.build = this.#code = code;
      drawn.then(({ ok }) => { if (!ok) this.#set({ on: false, note: NOTES.fell }); });
    } catch (error) {
      this.#set({ loading: false, note: 'This world can\'t be changed right now. Check the connection and try again.' });
      throw error;
    }
    this.#set({ loading: false });
  }

  #makeSwapper() {
    return new Reloader(this.#app, { wrap() {}, again: (x, falls) => this.again(x, falls), stopped: false });
  }

  /** Does one thing by hand; engine/live/hand_acts.blood has the words. */
  press(what, arg = '') {
    if (!this.#can) return;
    try {
      this.#hear(this.#app.x.edit({ do: what, arg: String(arg) }));
    } catch (error) {
      if (this.#app.live) this.#app.live.trapped(error);
      else if (!this.trapped(error)) throw error;
    }
  }

  /** The world is about to be let go of. */
  closing() {
    this.settle();
    if (this.#proof) this.#store.proved();
    this.#calm = this.#proof = 0;
  }

  /** Starts the rules of things again, as on a new visit. What is kept stays as it is. */
  afresh() {
    if (!this.#can) return;
    try { this.#app.x.command('{"op":"again"}'); } catch (error) {
      if (this.#app.live) this.#app.live.trapped(error);
      else if (!this.trapped(error)) throw error;
    }
  }

  /** Puts everything back, here and in what is kept. */
  reset() {
    if (this.#can) {
      this.#app.x.command('{"op":"reset"}');
      this.press('');
    }
    this.#calm = 0;
    this.#store?.clear();
    this.#set({ count: 0, note: 'Everything is as it was made.' });
  }

  // ── Frames ───────────────────────────────────────────────────────────────────────────────────

  /** After each drawn frame. While nothing changes this compares a few numbers. */
  drawn() {
    this.#swapper?.drawn();
    const { x, xr } = this.#app;
    if (x !== this.#x) this.#met(x);
    if (!x?.changeable) return;
    const { out } = x;
    if (this.#proof && --this.#proof === 0) this.#store.proved();
    // On a developer's page host/live does it.
    if (out[abi.OUT_BUILDING] && !this.#app.live) this.#build(x);
    if (out[abi.OUT_EDITING] !== this.#news) {
      this.#news = out[abi.OUT_EDITING];
      this.press('');
    }
    if (out[abi.OUT_CHANGES] !== this.#rev) {
      if (this.#rev !== -1) this.#calm = CALM;
      this.#rev = out[abi.OUT_CHANGES];
    } else if (this.#calm && --this.#calm === 0) this.#keep();
    if (Boolean(xr) !== this.#inside) {
      this.#inside = Boolean(xr);
      this.#show();
    }
  }

  /** Makes models a little at a time, so that nobody in a headset feels it. */
  #build(x) {
    const from = performance.now();
    try {
      while (x.command('{"op":"work"}').includes('"building":true') && performance.now() - from < BUILD_MS);
    } catch (error) {
      if (!this.trapped(error)) throw error;
    }
  }

  /** Another build has taken over, in which nobody has turned anything on yet. */
  #met(x) {
    const { on } = this.state;
    this.#x = x;
    this.#news = 0;
    this.#rev = -1;
    this.#code = this.#app.build ?? '';
    if (!x?.changeable) return;
    // What it kept is said in terms of the new code from now on.
    if (this.#proof === 0) this.#calm = CALM;
    if (on) this.press('on');
  }

  #keep() {
    this.#calm = 0;
    if (!this.#can) return;
    let now;
    try { now = JSON.parse(this.#app.x.command('{"op":"changes"}')); } catch { return; }
    const why = this.#store.write(now.changes, this.#code);
    // Whatever was left out as harmful is gone from there now, and the world runs with this.
    if (!this.#proof) this.#store.proved();
    this.press('');
    if (why) this.#set({ note: NOTES[why] });
  }

  /** The world stopped. True if it is running again. `host/live` sees to that on a developer's page. */
  trapped(error) {
    if (!this.#can) return false;
    const mine = this.#calm > 0 || this.#proof > 0;
    this.#swapper ??= this.#makeSwapper();
    if (!this.#swapper.trapped(error)) return false;
    console.warn('[blood-xr]', error);
    this.#x = this.#app.x;
    this.#rev = -1;
    this.#news = 0;
    this.#calm = 0;
    this.#set({ on: false, chosen: null, note: mine ? NOTES.without : NOTES.fell });
    return true;
  }

  // ── What the page sees ───────────────────────────────────────────────────────────────────────

  #hear({ on, count, note, undo, redo, sky, alike, chosen = null }) {
    // While it is off, what the page itself has said stays. What was said while it was on doesn't.
    const said = on || note || this.state.on ? { note } : {};
    this.#set({ on, count, undo, redo, sky, alike, chosen, ...said });
  }

  #set(change) {
    const was = JSON.stringify(this.state);
    Object.assign(this.state, change);
    if (JSON.stringify(this.state) === was) return;
    this.#show();
    this.#app.dispatchEvent(new CustomEvent('edit', { detail: { ...this.state } }));
  }

  /** The bar is for a page. In a headset there is a palette by the hand. */
  async #show() {
    const { state } = this;
    if (!this.#bar && (state.on || state.loading || state.note)) {
      this.#bar = import('./bar.js').then(({ Bar }) => new Bar(this.#canvas, (what, arg) => this.press(what, arg)));
    }
    (await this.#bar)?.show(state, Boolean(this.#app.xr));
  }

  dispose() {
    this.#listeners.abort();
    this.#bar?.then((bar) => bar.remove());
  }
}

/** A world of one's own keeps its changes with the rest of it. */
const storeOf = (app) => app.world?.store ?? new Store(app.url);

/** The build beside `url` that takes changes, and a name for exactly that code. */
async function download(url) {
  const beside = new URL(url);
  beside.pathname = beside.pathname.replace(/\.wasm$/, '.edit.wasm');
  const response = await fetch(beside, { signal: AbortSignal.timeout(PATIENCE) });
  if (!response.ok) throw new Error(`There is no build of this world that can be changed (${response.status}).`);
  const bytes = await response.arrayBuffer();
  return { module: await WebAssembly.compile(bytes), code: codeName(new Uint8Array(bytes)) };
}

/** Tells builds apart. Nothing depends on nobody being able to forge it. */
export function codeName(bytes) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 0x01000193);
    b = Math.imul(b + bytes[i], 0x85ebca6b) ^ (b >>> 13);
  }
  return [a, b, bytes.length].map((n) => (n >>> 0).toString(36)).join('-');
}
