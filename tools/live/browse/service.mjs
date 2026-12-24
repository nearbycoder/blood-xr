// The browser as pages and agents of the bridge know it: who looks at it, what they do to it, and what
// they take out of it. The browser itself is browser.mjs.
//
// Two kinds of words come through here and must not be mixed up. What the person or the agent asks for
// is done. What a web page says or shows leaves by `look` alone, and whoever gives that to an agent has to
// take the agent's freedom away first: see agents/host.mjs.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCULPT } from '../../build.mjs';
import { Browser, BrowserFault, ENGINES } from './browser.mjs';
import { findChrome, profileIn } from './chrome.mjs';
import { Finder } from './find.mjs';
import { Plucker } from './pluck.mjs';
import { OFFER, Shaper } from './shaper.mjs';

/** A thing pointed at for this long before someone finished speaking of it is still "this". */
const JUST_NOW = 4000;

export class BrowseService {
  #bridge; #browser; #viewer = null; #plucker; #here = null; #at = null; #looking = false; #again = false; #later = null; #asked = ''; #called = ''; #chosen = false; #home; #window; #questioned = false; #field = false; #finder; #wondered = null; #early = 0; #shaper; #offered = false; #borrowed = null; #aside = '';

  /** `window` is for this run alone. Without it, what the person chose last counts, and at first there is none. */
  constructor(bridge, home, { exe = process.env.BXR_LIVE_BROWSER === 'off' ? null : findChrome(), also, idle, find, plucker, shaper, window } = {}) {
    this.#bridge = bridge;
    this.#home = home;
    this.#window = window ?? this.#kept().window === true;
    this.available = exe !== null;
    this.#browser = new Browser({ home, exe, also, idle, find, window: () => this.#window });
    this.#shaper = shaper ?? (plucker || !this.available ? null : new Shaper(home, join(home, 'plucked'), {
      allowed: this.#kept().shapes === true, code: async () => (await bridge.builder.current(SCULPT))?.bytes,
    }));
    this.#plucker = plucker ?? new Plucker(join(home, 'plucked'), home, { solid: this.#shaper });
    this.#shaper?.on('state', () => { bridge.tell({ type: 'browse', shapes: this.shapes }); bridge.emit('shapes', this.shapes); });
    this.#shaper?.on('trouble', (text) => bridge.emit('problem', { kind: 'browser', text: 'A thing from a picture keeps its first shape.', detail: text, device: 'The browser' }));
    this.#finder = new Finder(this.#browser, this.#plucker, async (peer, figure, how) => {
      const stands = await bridge.ask(peer, 'stand', { figure, ...how }, 20_000);
      this.#offer();
      return stands;
    });
    this.#browser.on('frame', (jpeg, n) => {
      const head = Buffer.alloc(5);
      head[0] = 1;
      head.writeUInt32LE(n, 1);
      this.#viewer?.ws.sendBytes(Buffer.concat([head, jpeg]));
    });
    let was = '';
    this.#browser.on('page', (page) => {
      // What was under the pointer went with the old page, even if the new one has the same in its place.
      if (page.address !== was) this.#here = null;
      was = page.address;
      if (this.#refused(page.address)) return;
      this.#answered(page.address);
      this.#tell({ page });
      if (!page.loading) this.#peek();
    });
    this.#browser.on('scrolled', () => this.#shifted());
    this.#browser.on('note', (note) => this.#tell({ note }));
    this.#browser.on('closed', (why) => { this.#here = this.#at = null; this.#field = this.#questioned = false; this.#tell({ closed: why }); this.#viewer = null; });
    bridge.on('left', (peer) => { if (peer === this.#viewer) this.#leave(); });
  }

  get open() { return this.#browser.open; }
  /** Whether it has a window on the computer's screen, now or the next time it opens. */
  get window() { return this.#window; }

  // ── What the person chose, in browse.json ──

  #kept() { try { return JSON.parse(readFileSync(join(this.#home, 'browse.json'), 'utf8')) ?? {}; } catch { return {}; } }

  #keep(what) {
    mkdirSync(this.#home, { recursive: true, mode: 0o700 });
    const file = join(this.#home, 'browse.json'), next = `${file}.${process.pid}`;
    writeFileSync(next, JSON.stringify({ ...this.#kept(), ...what }), { mode: 0o600 });
    renameSync(next, file);
  }

  /** How far it is with making whole things of pictures, and what there is to agree to. */
  get shapes() {
    const s = this.#shaper;
    return s && { state: s.state, part: s.part, why: s.why, ...(s.state === 'ask' ? { offer: OFFER } : {}) };
  }

  /** The person has said yes or no to the download. A yes is kept, and a no is for as long as the bridge runs. */
  allowShapes(yes) {
    if (!this.#shaper) return;
    if (!yes) return this.#shaper.refuse();
    this.#keep({ shapes: true });
    this.#shaper.allow();
  }

  /** Once, when there is a first thing that it would be better for. */
  #offer() {
    if (this.#offered || this.#shaper?.state !== 'ask') return;
    this.#offered = true;
    this.#bridge.tell({ type: 'browse', offer: true });
    this.#bridge.emit('shapes', { ...this.shapes, asks: true });
  }

  /** With a window on the computer or without. An open one closes and comes back at the same page. */
  async choose(window) {
    if (window === this.#window) return;
    this.#window = window;
    this.#keep({ window });
    this.#bridge.tell?.({ type: 'browse', window });
    if (!this.open) return;
    const { address } = this.#browser.page, peer = this.#viewer, asked = this.#asked, called = this.#called;
    await this.#browser.close('again');
    if (peer) await this.show(peer, /^https?:/.test(address) ? address : '');
    this.#asked = asked;
    this.#called = called;
  }

  /** Its cookies, history, sign-ins and answers, all of it. What was plucked is in worlds now, and stays. */
  async forget(peer) {
    await this.#browser.close('forgot');
    rmSync(profileIn(this.#home), { recursive: true, force: true, maxRetries: 5 });
    this.#asked = this.#called = '';
    this.#chosen = false;
    this.#browser.engine = 'google';
    peer?.ws.send(JSON.stringify({ type: 'note', text: 'The browser has forgotten everything: its history, cookies and sign-ins.' }));
  }
  get plucker() { return this.#plucker; }

  #tell(m) { this.#viewer?.ws.send(JSON.stringify({ type: 'browse', ...m })); }

  /** The page that looked at it has gone. It may come back: a headset sleeps, or loses its Wi-Fi for a moment. */
  #leave() {
    const page = this.#viewer.page;
    this.#viewer = null;
    this.#browser.watch(false).catch(() => {});
    const back = (peer) => {
      if (peer.page !== page || !this.open || this.#viewer) return;
      this.#show(peer).catch(() => {});
    };
    this.#bridge.once('joined', back);
  }

  async #show(peer) {
    if (this.#viewer && this.#viewer !== peer) this.#tell({ closed: 'moved' });
    this.#viewer = peer;
    this.#tell({ open: true, page: this.#browser.page, field: this.#field, ...this.#asking });
    await this.#browser.again();
    await this.#browser.watch(true);
  }

  // ── For the person and for an agent ──

  /**
   * Opens it in front of whoever is on `peer`: at an address, at a search, or where a search begins. What is taken out
   * there is named after `called`, which an agent that has read the web can't choose freely.
   */
  async show(peer, to = '', called = to) {
    if (!this.available) throw new BrowserFault('There is no Google Chrome on the computer, and the browser needs one.');
    const was = this.open;
    this.#asked = String(to);
    this.#called = String(called);
    if (was && this.#viewer === peer) this.#tell({ bring: !to });
    this.#plucker.prepare?.();
    if (!was || to) await this.#browser.start(to);
    if (this.#viewer !== peer) await this.#show(peer);
  }

  async act(what, { screens } = {}) {
    if (!this.open) throw new BrowserFault('The browser is not open.');
    if (what === 'back') return this.#browser.back();
    if (what === 'forward') return this.#browser.forward();
    if (what === 'reload') return this.#browser.reload();
    if (what === 'scroll') this.#shifted();
    if (what === 'scroll') return this.#browser.scroll(Math.min(Math.max(Number(screens) || 1, -20), 20));
    if (what === 'close') return this.#browser.close();
    if (what === 'engine') return this.#engine();
    throw new BrowserFault(`The browser can't do "${String(what).slice(0, 20)}".`);
  }

  /**
   * A search engine that asks whether a person is there gets no answer from here, and no disguise: the
   * same search goes to the next one, and the person is told. If they chose this one themselves, or have it
   * in a window, they see what it asks and can answer it.
   */
  #refused(address) {
    const b = this.#browser;
    if (!ENGINES[b.engine].refuses?.test(address)) return false;
    if (this.#chosen || this.#window || !this.#searches()) { this.#question(true); return false; }
    const was = ENGINES[b.engine].name;
    b.engine = 'bing';
    const { name } = ENGINES[b.engine];
    this.#tell({ engine: name, note: `${was} wants to know if you are a person, so this went to ${name}. The button beside the address changes it.` });
    b.go(this.#asked).catch(() => {});
    return true;
  }

  /** Tells them that the search engine asks, or that it no longer does. The button beside the address says what else there is. */
  #question(on) {
    if (on === this.#questioned) return;
    this.#questioned = on;
    this.#tell(this.#asking);
    if (on) this.#wondered?.();
  }
  get #asking() {
    const names = Object.keys(ENGINES), { engine } = this.#browser, { name } = ENGINES[engine];
    if (!this.#questioned) return { asks: null, engine: name };
    const other = ENGINES[names[(names.indexOf(engine) + 1) % names.length]].name;
    return { asks: { who: name, other, window: this.#window }, engine: `Use ${other}` };
  }

  /** They have answered. If that didn't lead to what they were looking for, this does. */
  #answered(address) {
    const b = this.#browser, engine = ENGINES[b.engine];
    if (!this.#questioned || !/^https?:/.test(address) || engine.refuses?.test(address)) return;
    this.#question(false);
    if (!this.#searches() || !this.#asked || !same(address, engine.home) || address.startsWith(engine.find)) return;
    b.go(this.#asked).catch(() => {});
  }

  /** Whether they are where words or nothing at all took them, and not at an address they gave. */
  #searches() { return !/^https?:|^\S+\.\S+$/.test(this.#asked); }

  async #engine() {
    this.#chosen = true;
    const names = Object.keys(ENGINES), b = this.#browser;
    b.engine = names[(names.indexOf(b.engine) + 1) % names.length];
    this.#questioned = false;
    this.#tell(this.#asking);
    await b.go(this.#searches() ? this.#asked : '');
  }

  /** Takes out what `peer` points at in the page. It comes loose by itself and stands beside them. */
  async pluck(peer) {
    if (!this.open || this.#viewer !== peer) throw new BrowserFault('The browser is not open in front of them.');
    const here = this.#recent();
    if (!here) throw new BrowserFault('They are not pointing at a picture in the browser. Ask them to point at one.');
    const id = crypto.randomUUID();
    this.#tell({ loosen: { id, rect: here.thing.rect } });
    this.#take(peer, id, here.x, here.y, here.thing);
    return { id, kind: here.thing.kind };
  }

  /**
   * Looks for `find` and stands a thing made of the best picture at `at`, `height` metres tall, or without a place
   * where they point. They don't have to have the browser in front of them, and it doesn't come there by itself.
   * `chooser()` starts an agents/chooser.mjs. Resolves to where it stands, or to what it waits for.
   */
  async find(peer, what, chooser = null) {
    if (!this.available) throw new BrowserFault('There is no Google Chrome on the computer, and the browser needs one.');
    this.#asked = what.find;
    this.#called = what.called ?? what.find;
    this.#plucker.prepare?.();
    // It may have asked already, if this was begun early.
    const wonders = new Promise((ok) => { this.#wondered = () => ok(null); if (this.#questioned) ok(null); });
    clearTimeout(this.#early);
    const job = this.#finder.find(peer, what, this.#ways(chooser)).then((r) => { this.#left(peer); return r; }).finally(() => {
      this.#back();
      if (this.#aside && this.#viewer !== peer) peer.ws.send(JSON.stringify({ type: 'note', text: this.#aside }));
      this.#aside = '';
    });
    const done = await Promise.race([job, wonders]);
    this.#wondered = null;
    if (done) return done;
    // Only a person can go on from here, so now they have to see it.
    const note = (text) => peer.ws.send(JSON.stringify({ type: 'note', text }));
    job.then((r) => note(`Here it is: ${r.name}.`), (e) => note(e instanceof BrowserFault ? e.message : 'The search did not work.'));
    if (this.#viewer !== peer) await this.#show(peer);
    const { name } = ENGINES[this.#browser.engine];
    return { waiting: `${name} asks if they are a person. They see it in the browser and can answer it, or press the button beside the address to use another search. Then it goes on by itself, so don't call this again.` };
  }

  /**
   * An agent is about to ask for `find`, or for something it hasn't said yet. Writing down the whole call takes
   * it a second or more, so what is needed for it begins now.
   */
  expect(find, chooser, called = find) {
    if (!this.available || this.#finder.busy) return;
    if (!find) { if (!this.#finder.more) this.#browser.wake().catch(() => {}); return; }
    this.#asked = find;
    this.#called = called;
    this.#plucker.prepare?.();
    this.#finder.look(find, this.#ways(chooser));
    // It may never come to that.
    clearTimeout(this.#early);
    this.#early = setTimeout(() => { this.#finder.forget(); this.#back(); }, 20_000).unref();
  }

  /** Back to the search engine that the last search left for a moment. */
  #back() {
    if (!this.#borrowed) return;
    this.#browser.engine = this.#borrowed;
    this.#borrowed = null;
    this.#tell(this.#asking);
  }

  #ways(chooser) {
    const first = this.#browser.engine;
    return {
      chooser, asks: () => this.#questioned,
      // One search is one page at one search engine, and at most one more at another.
      other: (real) => {
        const b = this.#browser, was = ENGINES[b.engine].name;
        if (b.engine !== first || b.engine === 'wikimedia') return false;
        // Not finding something says nothing about the next search. Being shown nothing real does.
        this.#borrowed = real ? b.engine : null;
        b.engine = 'wikimedia';
        const { name } = ENGINES[b.engine];
        this.#aside = real ? `${was} showed nothing that fits, so this looks at ${name}.` : `${was} gives this computer no real pictures any more, so searches go to ${name} for now.`;
        this.#tell({ ...this.#asking, note: this.#aside });
        return true;
      },
      arrived: (address) => { const { find, refuses } = ENGINES[this.#browser.engine]; return same(address, find) && !refuses?.test(address) && /[?&](q|search)=/.test(address); },
    };
  }

  /** The next best picture of the last search, in the place of the one that stands there. */
  async another(peer) {
    const r = await this.#finder.another(peer);
    this.#left(peer);
    return r;
  }

  #left(peer) { peer.ws.send(JSON.stringify({ type: 'browse', more: this.#finder.more })); }

  #recent() {
    const h = this.#here;
    return h && (h.now || Date.now() - h.at < JUST_NOW) ? h : null;
  }

  /**
   * What to pass on of something the person said, with what in the page it is about. Only what no page
   * can write: which kind of thing, and how large it is. Its words and its picture are a stranger's, and
   * an agent gets those from `look` alone.
   */
  told(peer, m) {
    const out = { pointing: m.pointing ?? null, pointing_at_start: m.pointing_at_start };
    if (!this.open || this.#viewer !== peer || !out.pointing) return out;
    const on = out.pointing.browser || out.pointing_at_start?.browser;
    const here = this.#recent();
    const at = here ? { kind: here.thing.kind, size_on_page: [Math.round(here.thing.rect.w), Math.round(here.thing.rect.h)] } : { kind: 'page' };
    return { ...out, pointing: { ...out.pointing, browser: on ? { open: true, pointing_at: at } : { open: true }, ...(on ? { best: 'browser' } : {}) } };
  }

  /** The words and the picture under the pointer, or of the whole page. Whoever is given this has read the web. */
  async look(peer) {
    if (!this.open || this.#viewer !== peer) throw new BrowserFault('The browser is not open in front of them.');
    const thing = this.#recent()?.thing;
    return { address: this.#browser.page.address, title: this.#browser.page.title, ...(thing ? { pointing_at: { kind: thing.kind, words: thing.label } } : {}), image: await this.#browser.see(thing?.rect) };
  }

  // ── From the page of the bridge ──

  heard(m, peer) {
    const oops = (e) => peer.ws.send(JSON.stringify({ type: 'note', text: e instanceof BrowserFault ? e.message : 'The browser could not do that.' }));
    if (m.do === 'open') return void this.show(peer, typeof m.to === 'string' ? m.to : '').catch(oops);
    if (m.do === 'another') return void this.another(peer).catch(oops);
    if (m.do === 'window') return void this.choose(m.on === true).catch(oops);
    if (m.do === 'shapes') return this.allowShapes(m.yes === true);
    // They ask for it themselves. After a yes that led to nothing there is no need to ask them once more.
    if (m.do === 'offer') return this.#shaper?.state === 'failed' ? this.allowShapes(true) : void peer.ws.send(JSON.stringify({ type: 'browse', offer: true }));
    if (m.do === 'forget') return void this.forget(peer).catch(oops);
    if (peer !== this.#viewer) return;
    if (m.do === 'shown') return void this.#browser.shown(Number(m.n));
    if (m.do === 'again') return void this.#browser.again().catch(() => {});
    if (m.do === 'go') { this.#asked = this.#called = String(m.to ?? ''); return void this.#browser.go(this.#asked).catch((e) => this.#tell({ note: e.message })); }
    if (m.do === 'input' && m.input && typeof m.input === 'object') return this.#input(m.input);
    if (m.do === 'dictate' && typeof m.text === 'string') return void this.#browser.dictate(m.text.slice(0, 2000), Number.isFinite(m.x) ? m.x : null, Number.isFinite(m.y) ? m.y : null).catch((e) => this.#tell({ note: e instanceof BrowserFault ? e.message : 'That could not be written there.' }));
    if (m.do === 'take' && /^[\w-]{8,64}$/.test(m.id)) return void this.#take(peer, m.id, Number(m.x), Number(m.y), null);
    if (['back', 'forward', 'reload', 'close', 'engine'].includes(m.do)) this.act(m.do).catch(oops);
  }

  #input(m) {
    this.#browser.input(m);
    if (m.do === 'move' || m.do === 'scroll') this.#at = { x: Number(m.x) || 0, y: Number(m.y) || 0 };
    if (m.do === 'move') { clearTimeout(this.#later); this.#peek(); } else if (m.do !== 'text' && m.do !== 'key') this.#shifted();
  }

  /** What is under a pointer after scrolling, or a press, is known once the page has moved, and it glides for a while. */
  #shifted() {
    if (this.#here?.now) { this.#here = { ...this.#here, now: false, at: Date.now() }; this.#tell({ under: null }); }
    clearTimeout(this.#later);
    this.#later = setTimeout(() => { this.#peek(); this.#later = setTimeout(() => this.#peek(), 350); }, 150);
  }

  /** What is under the pointer now, one look at a time. */
  async #peek() {
    if (this.#looking) { this.#again = true; return; }
    this.#looking = true;
    do {
      this.#again = false;
      const at = this.#at;
      if (!at || !this.open) break;
      const thing = await this.#browser.look(at.x, at.y).catch(() => null);
      const taken = thing && (thing.kind === 'picture' || thing.kind === 'model') ? thing : null;
      const was = this.#here?.now ? this.#here.thing : null;
      if (taken) this.#here = { ...at, thing: taken, at: Date.now(), now: true };
      else if (this.#here?.now) this.#here = { ...this.#here, now: false, at: Date.now() };
      if (this.#field !== (thing?.kind === 'field')) this.#tell({ field: this.#field = !this.#field });
      if (JSON.stringify(taken?.rect) !== JSON.stringify(was?.rect)) this.#tell({ under: taken && { rect: taken.rect, kind: taken.kind } });
      await new Promise((r) => setTimeout(r, 30));
    } while (this.#again);
    this.#looking = false;
  }

  // ── Taking something out ──

  async #take(peer, id, x, y, thing) {
    const say = (m) => peer.ws.send(JSON.stringify({ type: 'browse', plucked: { id, ...m } }));
    try {
      const t = Date.now();
      const got = await this.#browser.take(x, y, thing);
      // Where in the picture they point, for one that shows several things.
      const at = got.rect && got.from === 'original' ? [(x - got.rect.x) / got.rect.w, (y - got.rect.y) / got.rect.h] : null;
      await this.#plucker.make(id, { ...got, at, called: this.#called, title: this.#browser.page.title, taken: Date.now() - t }, (m) => { say(m); if (m.stage === 'solid') this.#offer(); });
    } catch (e) {
      say({ error: e instanceof BrowserFault ? e.message : 'That picture could not be taken out.' });
      if (!(e instanceof BrowserFault)) this.#bridge.emit('problem', { kind: 'browser', text: 'Something could not be taken out of the page.', detail: String(e.stack ?? e), device: peer.name });
    }
  }

  /** The file behind `/live/plucked/<path>`, or null. */
  file(path) {
    if (!/^[\w-]{1,64}\/[\w-]{1,40}\.(png|jpg|webp|gif|avif|glb|figure)$/.test(path)) return null;
    const file = join(this.#plucker.folder, path);
    return existsSync(file) ? file : null;
  }

  close() { clearTimeout(this.#early); this.#finder.close(); this.#plucker.close?.(); return this.#browser.close('bridge'); }
}

/** Whether both are on the same site. */
const same = (a, b) => { try { return new URL(a).hostname === new URL(b).hostname; } catch { return false; } };
