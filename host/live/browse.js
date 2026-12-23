// The web browser that stands in the world, from the page's side: shows its picture, tells the bridge
// what the person does to it, and turns a picture they pull out of it into a thing in the world.
//
// The browser runs on the computer that serves this page, see tools/live/browse. Nothing a web page says
// or does arrives here except as pixels and as a few short texts that are only ever shown.
import * as abi from '../abi.js';
import { Experience } from '../core.js';
import { Beside, textureOf } from './beside.js';

// Mirrors engine/browse/browse.blood.
const STRIDE = 9;
const MOVED = 1, PRESSED = 2, SCROLLED = 3, KEYED = 4, CHOSE = 5, PULLED = 6, PLACED = 7;
const BACK = 1, FORWARD = 2, RELOAD = 3, ADDRESS = 4, ENGINE = 5, CLOSE = 6, TALK = 7;
const TEX_PAGE = 2, TEX_PICTURE = 3;
const TAKEN = 28, PINNED = 16, SEEN = 32;
const PAGE_W = 1024;
/** Between two pictures of the page, in milliseconds. */
const APART = 33;
const HELP = 'Point at a picture. Pull it out, or hold still on it.';
const NAMED = { Backspace: 8, Enter: 13, Escape: 27 };

/** The one question that is asked from here and not by an agent. */
const SHAPES = 'shapes';

export class Browse extends EventTarget {
  #live; #app; #beside = null; #starting = null; #x = null; #page = {}; #sent = {}; #bitmap = null; #entry = null; #quiet = false;
  // One message after another: the first has to wait until the panel is there.
  #turn = Promise.resolve();
  #acts = null; #under = null; #notes = 0; #pulls = []; #figures;
  // Where words that are spoken go now: `{ to: 'search' | 'page', at, text }`. And what is there to say instead of the help.
  #hears = null; #field = false; #pressed = false; #asks = null;
  open = false;

  constructor(live, app, figures) {
    super();
    this.#live = live;
    this.#app = app;
    this.#figures = figures;
    live.addEventListener('message', ({ detail }) => { if (detail.type === 'browse') this.#turn = this.#turn.then(() => this.#heard(detail)).catch((e) => console.error(e)); });
    live.addEventListener('message', ({ detail }) => {
      if (detail.type !== 'browse') return;
      if (detail.offer) this.askShapes();
      // Answered in another headset, or at the computer.
      if (detail.shapes && detail.shapes.state !== 'ask' && live.state.ask?.id === SHAPES) live.ask(null);
    });
    live.addEventListener('decision', ({ detail }) => { if (detail.id === SHAPES) live.send({ type: 'browse', do: 'shapes', yes: detail.allow }); });
    live.addEventListener('lost', () => { if (this.open) this.#note('The connection is gone. The page comes back with it.'); });
    // The world's own keys would walk away while someone types an address.
    addEventListener('keydown', (e) => this.#key(e), true);
    addEventListener('wheel', (e) => this.#wheel(e), { capture: true, passive: false });
  }

  /** Opens it, and goes somewhere: an address, words to look for, or where a search begins. */
  show(to) { return this.#live.send({ type: 'browse', do: 'open', to }); }
  close() { this.#live.send({ type: 'browse', do: 'close' }); }

  /** With a window on the computer that serves the page, or without. */
  inWindow(on) { this.#live.send({ type: 'browse', do: 'window', on }); }
  /** Its history, cookies and sign-ins, for good. */
  forget() { this.#live.send({ type: 'browse', do: 'forget' }); }

  /** Whether the computer may fetch what makes whole things of pictures. It waits its turn after an agent's question. */
  askShapes() {
    const { shapes, ask, connected } = this.#live.state;
    if (!connected || shapes?.state !== 'ask' || ask?.id === SHAPES) return;
    if (ask) return void setTimeout(() => this.askShapes(), 3000);
    this.#live.ask({ id: SHAPES, title: 'Whole things from pictures?', brief: 'There is a question about shapes. Open to read it.', text: shapes.offer, seconds: 300 });
  }

  /** The world has another instance, or another renderer. */
  wrap(x) {
    this.#x = x;
    this.#beside?.wrap(x);
    if (this.#beside) this.#beside.forget();
    if (this.open) this.#live.send({ type: 'browse', do: 'again' });
  }

  caught(hand) { return this.#beside?.caught(hand) ?? false; }
  get shown() { return this.#beside?.shown ?? false; }
  /** How much was drawn before it. */
  get own() { return this.#beside?.own; }
  get instance() { return this.#beside?.instance; }
  /** Where the room stands in the world. */
  get rig() { return { ...this.#beside?.rig }; }
  get page() { return this.#page; }
  get under() { return this.#under; }
  /** Whether it stays at a place in the world, instead of following. */
  get pinned() { return ((this.#beside?.instance.out[TAKEN] ?? 0) & PINNED) !== 0; }
  /** Whether it is in front of the person's eyes, more or less. */
  get seen() { return this.shown && (this.#beside.instance.out[TAKEN] & SEEN) !== 0; }
  /** Nothing hangs between the page and the world. */
  get idle() { return this.#pulls.length === 0; }
  get keysShown() { return this.#sent.keys === 'true'; }
  /** Where the keyboard stands in the room, how tall it is, and how tall its line of text. */
  get keysPose() {
    const me = this.#beside.instance, at = this.#acts.at;
    me.e.bxr_browse_keys(me.h, at, 9);
    const [x, y, z, qx, qy, qz, qw, high, line] = new Float32Array(me.e.memory.buffer, at, 9);
    return { pos: [x, y, z], rot: [qx, qy, qz, qw], high, line };
  }

  // ── Speaking, in place of typing ──

  /** Whether they are at a place for words: an address they began, or a field they point at or have pressed. */
  get takesWords() { return this.seen && (this.#entry !== null || this.#field || this.#pressed && !!this.#page.typing); }
  /** Whether it is the browser that listens, and not the agent. */
  get listening() { return this.#hears !== null; }

  /**
   * Hold to talk, for the browser. The words are typed where they are, and no agent hears them. `to` is
   * 'search' or 'page'; without it, wherever they would type.
   */
  talk(on, to = this.#entry !== null ? 'search' : 'page') {
    const { voice } = this.#live;
    if (!on) { if (this.#hears) voice.stop(); return; }
    if (this.#hears) return;
    if (!voice.supported) return this.#note('This browser has no speech recognition. Type instead.');
    const hears = { to, at: to === 'page' && this.#field ? this.#mouse : null, text: '' };
    voice.start({
      soon: true,
      hearing: (now) => {
        this.#hears = now ? hears : null;
        this.#tell({ listening: now });
        this.#hint();
        this.#paged(this.#page);
      },
      heardSoFar: (text) => { hears.text = to === 'search' ? wished(text) : text; this.#paged(this.#page); },
      say: (text) => this.#said(text.trim(), hears),
      voiceProblem: (text) => { if (text) this.#note(text); },
    });
  }

  #said(text, { to, at }) {
    if (!this.open) return;
    if (to === 'page') return void this.#live.send({ type: 'browse', do: 'dictate', text, ...(at && { x: at[0], y: at[1] }) });
    this.#entry = null;
    this.#live.send({ type: 'browse', do: 'go', to: wished(text) });
    this.#paged(this.#page);
  }

  // ── From the bridge ──

  async #heard(m) {
    if (m.closed) return this.#shut(m.closed);
    if (m.open) await this.#start();
    if (!this.#beside) return;
    if (m.page) this.#paged(m.page);
    if ('field' in m) { this.#field = m.field; this.#hint(); }
    if ('asks' in m) { this.#asks = m.asks; this.#hint(); }
    if ('under' in m) this.#look(m.under);
    if (m.engine) this.#tell({ engine: m.engine });
    if (m.note) this.#note(m.note);
    if (m.bring) this.#tell({ bring: true });
    // The agent took it out for them, so it comes loose by itself.
    if (m.loosen) { this.#pulls.push({ id: m.loosen.id }); this.#crop(m.loosen.rect); this.#tell({ loosen: m.loosen.rect }); }
    if (m.plucked) this.#plucked(m.plucked);
  }

  /** Bytes from the bridge that aren't a message: the page's picture. */
  async picture(data) {
    const view = new DataView(data);
    if (view.getUint8(0) !== 1) return;
    const n = view.getUint32(1, true), order = ++this.#came;
    let bitmap = null;
    try {
      bitmap = await createImageBitmap(new Blob([new Uint8Array(data, 5)], { type: 'image/jpeg' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch { /* half a picture: the next one will do */ }
    // Two can be on their way at once, and the older may be ready last.
    if (bitmap && this.open && order > this.#latest) {
      this.#latest = order;
      this.#app.renderer?.setTexture(textureOf(TEX_PAGE), bitmap);
      this.#bitmap?.close();
      this.#bitmap = bitmap;
      this.pictures++;
    }
    // Only now is the next one sent, so a slow connection shows fewer pictures and never old ones. While
    // a page scrolls there are at most 30 a second: each is a texture that a headset has to take in.
    const now = performance.now(), at = Math.max(now, this.#next);
    this.#next = at + APART;
    if (at - now > 1) await new Promise((r) => setTimeout(r, at - now));
    this.#live.send({ type: 'browse', do: 'shown', n });
  }
  #next = 0; #came = 0; #latest = 0; #mouse = [0, 0];
  /** How many have been shown. */
  pictures = 0;

  async #start() {
    this.open = true;
    this.#beside ?? await (this.#starting ??= (async () => {
      const me = await Experience.load(fetch('/dist/browse.wasm'));
      const at = me.e.blood_alloc(64 * STRIDE * 4, 16) >>> 0;
      this.#acts = { at, words: 64 * STRIDE };
      this.#sent = {};
      const { companion } = this.#live;
      this.#beside = new Beside(me, {
        before: (rig, again) => {
          const panel = companion?.panel;
          me.e.bxr_browse_where(me.h, (panel?.caught(0) ? 1 : 0) | (panel?.caught(1) ? 2 : 0), again ? 1 : 0, rig.x, rig.y, rig.z, 2 * Math.atan2(rig.half, rig.w));
        },
        fixed: () => (me.out[TAKEN] & PINNED) !== 0,
        after: () => this.#take(),
        failed: (error) => { console.error('The browser stopped:', error); this.#beside = null; this.open = false; this.close(); },
      });
      this.#beside.wrap(this.#x ?? this.#app.x);
      if (!this.#app.x.sync) return;
    })().finally(() => { this.#starting = null; }));
    if (!this.#beside) return;
    this.#beside.busy = true;
    this.#tell({ shown: true, speech: this.#live.voice?.supported ?? false });
    this.#hint();
    this.dispatchEvent(new Event('change'));
  }

  #shut(why) {
    this.open = false;
    if (this.#hears) this.#live.voice.stop();
    this.#entry = this.#asks = null;
    this.#field = this.#pressed = false;
    this.#page = {};
    this.#tell({ shown: false, keys: false });
    // One frame more, so that the hands it had are given back.
    setTimeout(() => { if (!this.open && this.#beside && !this.#pulls.length) this.#beside.busy = false; }, 100);
    if (why === 'idle') this.#live.tellPerson('The browser closed, because nobody used it for a while.');
    if (why === 'window') this.#live.tellPerson('The browser was closed at the computer.');
    if (why === 'stopped') this.#live.tellPerson('The browser stopped. Open it again to go on.');
    this.dispatchEvent(new Event('change'));
  }

  #paged(page) {
    const was = this.#page;
    this.#page = page;
    if (page.address !== was.address) { this.#look(null); this.#quiet = this.#pressed = false; }
    if (!page.typing) this.#quiet = false;
    const host = short(page.address);
    const heard = this.#hears && (this.#hears.text ? `“${this.#hears.text.length > 54 ? `…${this.#hears.text.slice(-53)}` : this.#hears.text}”` : 'Listening…');
    this.#tell({ address: heard ? heard : this.#entry !== null ? this.#entry : page.loading ? `${host}  …` : page.title ? `${host}   ${page.title}`.slice(0, 58) : host, back: page.back, forward: page.forward });
    this.#keys();
  }

  #look(under) {
    this.#under = under;
    this.#tell({ under: under?.rect ?? {} });
  }

  #note(text, seconds = 8) {
    this.#tell({ note: text.slice(0, 110) });
    clearTimeout(this.#notes);
    this.#notes = setTimeout(() => this.#hint(), seconds * 1000);
  }

  /** What is said under the page while there is nothing else to say. */
  #hint() {
    clearTimeout(this.#notes);
    const { input } = this.#app.x;
    const button = input[abi.IN_MODE] !== abi.MODE_FLAT && input[abi.IN_HANDS] === abi.HAND_CONTROLLER && this.#live.voice?.supported;
    this.#tell({
      note: this.#hears ? (this.#hears.to === 'search' ? 'The browser listens. Let go to search for it.' : 'The browser listens. Let go to write it in the field.')
        : this.#asks ? `${this.#asks.who} asks if you are a person. Answer it here${this.#asks.window ? ' or at the computer' : ''}, or press “Use ${this.#asks.other}”.`
          : this.#field && button ? 'Hold Y and speak to write in here.' : HELP,
    });
  }

  // ── Typing ──

  /** The keyboard is there while an address is typed, and while something on the page takes text. */
  #keys() {
    const flat = this.#app.x.input[abi.IN_MODE] === abi.MODE_FLAT;
    const on = this.#entry !== null || (this.#page.typing && !this.#quiet);
    this.#tell({ keys: on && !flat, entry: this.#entry !== null ? `${this.#entry}▏`.replace('▏', '_') : 'Typing on the page' });
    if (this.#entry !== null && !this.#hears) this.#tell({ address: `${this.#entry}_` });
  }

  #typed(code) {
    if (code === NAMED.Escape) {
      if (this.#entry !== null) this.#entry = null; else this.#quiet = true;
      return this.#paged(this.#page);
    }
    if (this.#entry === null) {
      return this.#input(code === 8 || code === 13 ? { do: 'key', key: code === 8 ? 'Backspace' : 'Enter' } : { do: 'text', text: String.fromCodePoint(code) });
    }
    if (code === NAMED.Enter) {
      const to = this.#entry;
      this.#entry = null;
      this.#live.send({ type: 'browse', do: 'go', to });
      return this.#paged(this.#page);
    }
    this.#entry = code === 8 ? this.#entry.slice(0, -1) : (this.#entry + String.fromCodePoint(code)).slice(0, 300);
    this.#keys();
  }

  #key(e) {
    if (!this.open || !this.shown || e.metaKey || e.ctrlKey || e.altKey || !(this.#entry !== null || this.#page.typing)) return;
    if (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable]') || e.composedPath?.()[0]?.localName === 'textarea' || e.composedPath?.()[0]?.localName === 'input') return;
    const code = NAMED[e.key] ?? ([...e.key].length === 1 ? e.key.codePointAt(0) : null);
    if (code === null && !/^(Arrow|Tab|Delete)/.test(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (code !== null) this.#typed(code); else if (this.#entry === null) this.#input({ do: 'key', key: e.key });
  }

  /** Over the page the wheel is the page's, and doesn't move the hand. */
  #wheel(e) {
    if (e.ctrlKey || !this.caught(1) || this.#app.x.input[abi.IN_MODE] !== abi.MODE_FLAT) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    this.#look(null);
    this.#input({ do: 'scroll', x: this.#mouse[0], y: this.#mouse[1], dx: e.deltaX * unit, dy: e.deltaY * unit });
  }

  // ── From the panel ──

  #tell(change) {
    const next = {};
    for (const [key, value] of Object.entries(change)) {
      const text = JSON.stringify(value);
      // These are things to do, and doing one twice is not the same as once.
      if (key !== 'bring' && key !== 'loosen' && key !== 'arrived' && this.#sent[key] === text) continue;
      this.#sent[key] = text;
      next[key] = value;
    }
    const me = this.#beside?.instance;
    if (!me || !Object.keys(next).length) return;
    const bytes = new TextEncoder().encode(JSON.stringify(next));
    const at = me.e.blood_alloc(bytes.length, 16) >>> 0;
    if (!at) return;
    new Uint8Array(me.e.memory.buffer, at, bytes.length).set(bytes);
    me.e.bxr_browse_tell(me.h, at, bytes.length);
    me.e.blood_free(at, bytes.length);
  }

  #input(m) { this.#live.send({ type: 'browse', do: 'input', input: m }); }

  /** What the person did in this frame. */
  #take() {
    const me = this.#beside.instance, { at, words } = this.#acts;
    const n = me.e.bxr_browse_acts(me.h, at, words);
    if (!n) return;
    const list = new Float32Array(me.e.memory.buffer, at, n * STRIDE);
    for (let i = 0; i < n; i++) {
      const [kind, a, b, c, d, ...rest] = list.subarray(i * STRIDE, (i + 1) * STRIDE);
      if (kind === MOVED) { this.#mouse = [a, b]; this.#input({ do: 'move', x: a, y: b }); }
      else if (kind === PRESSED) { this.#pressed = this.#field; this.#input({ do: 'press', x: a, y: b }); this.#input({ do: 'release', x: a, y: b }); }
      else if (kind === SCROLLED) { this.#look(null); this.#input({ do: 'scroll', x: a, y: b, dx: c, dy: d }); }
      else if (kind === KEYED) this.#typed(a);
      else if (kind === CHOSE) this.#chose(a, b);
      else if (kind === PULLED && this.#pulls.at(-1)?.id === undefined) this.#pulled(a, b);
      else if (kind === PLACED) this.#placed([a, b, c, d, ...rest.slice(0, 3)], rest[3]);
    }
  }

  #chose(what, how) {
    // From the bar it is a search, and from the keyboard it goes where the keyboard types.
    if (what === TALK) return this.talk(how > 0, how === 2 ? undefined : 'search');
    if (what === CLOSE) return this.close();
    if (what === ADDRESS) { this.#entry = this.#entry === null ? '' : null; return this.#paged(this.#page); }
    this.#live.send({ type: 'browse', do: { [BACK]: 'back', [FORWARD]: 'forward', [RELOAD]: 'reload', [ENGINE]: 'engine' }[what] });
  }

  // ── Out of the page and into the world ──

  /** What was pulled out hangs in the hand as the page shows it, until the real thing is ready. */
  async #crop(rect) {
    if (!this.#bitmap || !rect) return;
    const k = this.#bitmap.width / PAGE_W;
    const piece = await createImageBitmap(this.#bitmap, Math.max(0, rect.x * k), Math.max(0, rect.y * k), Math.max(1, rect.w * k), Math.max(1, rect.h * k)).catch(() => null);
    if (piece) this.#app.renderer?.setTexture(textureOf(TEX_PICTURE), piece);
  }

  #pulled(x, y) {
    const id = crypto.randomUUID();
    this.#pulls.push({ id, at: performance.now() });
    this.#crop(this.#under?.rect);
    this.#note('Let go where it should stand.');
    this.#live.send({ type: 'browse', do: 'take', x, y, id });
  }

  #placed(pose, height) {
    const pull = this.#pulls.at(-1);
    if (!pull) return;
    pull.place = { pose: this.#beside.toWorld(pose), height };
    this.#stand(pull);
  }

  #plucked(m) {
    if (m.error) {
      this.#pulls = this.#pulls.filter((p) => p.id !== m.id);
      this.#tell({ arrived: true });
      return this.#note(m.error);
    }
    if (m.note) this.#note(m.note, 30);
    if (!m.name) return;
    const pull = this.#pulls.find((p) => p.id === m.id);
    if (pull) { pull.figure = m; this.#stand(pull); } else this.#figures.better(m).catch((e) => this.#note(e.message));
  }

  /** Both the place and the thing are known. */
  async #stand(pull) {
    if (!pull.place || !pull.figure) return;
    this.#pulls = this.#pulls.filter((p) => p !== pull);
    try { await this.#figures.stand(pull.figure, pull.place); } catch (e) { this.#note(e.message); }
    this.#tell({ arrived: true });
    if (!this.open && this.#beside) this.#beside.busy = false;
  }
}

/** The recogniser ends a sentence, and nobody looks for a full stop. */
const wished = (text) => text.replace(/[\s.…!?。]+$/u, '');

/** An address, without what nobody reads. */
const short = (address = '') => {
  try { const u = new URL(address); return u.host.replace(/^www\./, '') + (u.pathname.length > 1 && u.pathname.length < 20 ? u.pathname : ''); } catch { return 'Search or type an address'; }
};
