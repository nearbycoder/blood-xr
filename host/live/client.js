// The page's end of the bridge. Nothing here waits on the network inside a frame, and losing the
// connection changes nothing about the running world: it keeps going and the page reconnects.
import * as abi from '../abi.js';
import { summary } from './changes.js';
import { Browse } from './browse.js';
import { Companion } from './companion.js';
import { forEar } from './ear.js';
import { Figures } from './figures.js';
import { Jobs } from './jobs.js';
import { Log } from './log.js';
import { Reloader } from '../edit/reload.js';
import { copyView, encode } from '../picture.js';
import { Stats } from './stats.js';
import { placed, whereabouts } from './where.js';

/** The bridge speaks every 5 seconds, so this much silence means the line is dead. */
const SILENCE = 12_000;
// Of a frame, for making models. At 90 Hz a frame has 11.
const BUILD_MS = 1.3;
const building = (reply) => reply.building || reply.results?.some((r) => r.building);
const READS = new Set(['describe', 'list', 'get', 'pick', 'outline', 'history', 'settled', 'tools', 'parts', 'draft', 'scene_plan']);
/** Milliseconds Y has to be down before it means talking and not opening the panel. */
const HOLD = 220;
/** What a step is called that nobody described here. */
const HAND = 'something by hand';
const MODES = ['flat', 'vr', 'ar'];
/** Milliseconds without a frame after which nobody is looking. */
const AWAY = 1500;
export class Client extends EventTarget {
  #app; #canvas; #ws = null; #retry = 0; #timer = 0; #heard = 0; #outbox = [];
  #worked = null;
  #reloader; #stats = new Stats(); #shots = []; #afterFrames = []; #mode = 0; #talkKey = false; #talksTo = this;
  #talkSince = 0; #pending = false; #waiting = false; #speaking = false; #askTimer = 0; #done = []; #undone = []; #words = new Map(); #did = []; #companion;
  #drawn = 0; #missed = false;
  #cursor = null; #clicked = null; #atStart = null; #atEnd = null; #unsaved = {}; #page = crypto.randomUUID();

  constructor(app, canvas) {
    super();
    this.#app = app;
    this.#canvas = canvas;
    this.state = {
      connected: false, agentListening: false, talking: false, device: '', phase: 'idle', stopped: null,
      agent: { id: null, name: '', working: false, asks: true, always: false }, agents: [], models: { list: [], model: '', effort: '' }, ask: null, change: '', canUndo: false, canRedo: false,
      voices: [], voice: null, speed: 1, muted: false,
    };
    this.log = new Log(this);
    this.jobs = new Jobs(this);
    // Undo passes over what is still being done.
    this.jobs.addEventListener('change', () => this.#set(this.#ways));
    this.figures = new Figures(this, app);
    this.browse = new Browse(this, app, this.figures);
    this.#companion = new Companion(this, app);
    app.addEventListener('edit', (e) => this.#byHand(e.detail));
    app.addEventListener('world', ({ detail }) => {
      if (detail.note) this.#note(detail.note);
      this.send({ type: 'opened', ...this.#where() });
    });
    this.#reloader = new Reloader(app, this);
    addEventListener('error', (e) => this.#problem('error', e.message || String(e.error)));
    addEventListener('unhandledrejection', (e) => this.#problem('error', String(e.reason?.message ?? e.reason)));
    for (const kind of ['error', 'warn']) {
      const real = console[kind];
      console[kind] = (...args) => { real.apply(console, args); this.#problem(kind, args.map(String).join(' ')); };
    }
    canvas.addEventListener('pointermove', (e) => { this.#cursor = this.#at(e); }, { passive: true });
    canvas.addEventListener('pointerdown', (e) => { this.#cursor = this.#at(e); this.#click(); }, { passive: true });
    // A headset wakes, or Wi-Fi returns: don't sit out the rest of a long wait.
    for (const [target, event] of [[document, 'visibilitychange'], [window, 'online'], [window, 'pageshow']]) {
      target.addEventListener(event, () => { if (!document.hidden && !this.state.connected) { this.#retry = 0; this.connect(); } });
    }
    setInterval(() => { if (this.#ws && performance.now() - this.#heard > SILENCE) this.#lost(); }, 3000);
  }

  // ── Connection ──

  connect() {
    clearTimeout(this.#timer);
    if (this.#ws) return;
    const ws = (this.#ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/live/socket`));
    ws.binaryType = 'arraybuffer';
    this.#heard = performance.now();
    ws.onopen = () => this.send({ type: 'hello', ...this.#where(), mode: MODES[this.#mode], page: this.#page, language: navigator.language });
    ws.onmessage = (e) => { this.#heard = performance.now(); if (ws !== this.#ws) return; if (typeof e.data === 'string') this.#take(JSON.parse(e.data)); else this.browse.picture(e.data); };
    ws.onclose = () => { if (ws === this.#ws) this.#lost(); };
  }

  /** What the page runs, for the bridge. */
  #where() { return { experience: this.experience, build: this.#app.build ?? '', world: this.#app.world?.card ?? null }; }

  get experience() { return /([^/]+)\.wasm$/.exec(this.#app.url.pathname)?.[1] ?? ''; }

  /**
   * Calls `told` if the server still has to compile the world at `url`. Asked only after a moment,
   * when it isn't there yet. Returns what calls that off.
   */
  building(url, told) {
    const name = /\/dist\/([^/]+)\.wasm$/.exec(url.pathname)?.[1];
    const ask = async () => {
      try {
        const { building } = await (await fetch(`/live/building/${encodeURIComponent(name)}`)).json();
        if (timer && building) told();
      } catch { /* It was only to be able to say so. */ }
    };
    let timer = name ? setTimeout(ask, 250) : 0;
    return () => { clearTimeout(timer); timer = 0; };
  }

  /** `host/run.js` calls this when the page has gone on to another experience. */
  opened() {
    this.#companion.adopt();
    this.browse.wrap(this.#app.x);
    this.figures.forget();
    this.#reloader = new Reloader(this.#app, this);
    this.#words.clear();
    this.#recall();
    this.#set({ stopped: null });
    this.#clicked = this.#atStart = null;
    // The line stays open, so whoever asked for another world hears how it went, and the conversation
    // goes on there. The app's 'world' event tells the bridge.
  }

  #lost() {
    const ws = this.#ws;
    this.#ws = null;
    if (ws) { ws.onclose = ws.onmessage = null; ws.close(); }
    this.#set({ connected: false, agentListening: false });
    // Whoever asked can't hear an answer now, and silence means no.
    this.decide(false);
    this.#emit('lost');
    const wait = Math.min(500 * 2 ** this.#retry++, 8000) * (0.7 + Math.random() * 0.6);
    this.#timer = setTimeout(async () => {
      // A refused socket gives no reason, so ask: a revoked device should stop trying.
      const me = await fetch('/live/me').catch(() => null);
      if (me?.status === 401) return this.#note('This device is no longer paired. Reload the page to enter a new code. The world keeps running.');
      this.connect();
    }, wait);
  }

  /** Sends the server a message of its own `type`. False if it can't be sent now. */
  send(message) {
    if (this.#ws?.readyState !== 1) return false;
    this.#ws.send(JSON.stringify(message));
    return true;
  }

  #set(change) {
    const { state } = this;
    Object.assign(state, change);
    state.phase = state.talking ? 'listening' : this.#speaking ? 'answering'
      : state.agent.working || (this.#pending && !this.#waiting) ? 'thinking' : this.#pending ? 'waiting' : 'idle';
    this.#emit('state', this.state);
  }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  #note(text) { this.#emit('note', { text }); }
  tellPerson(text) { this.#note(text); }
  /** Whether anybody can see and hear this page: nothing is drawn in a hidden tab, or for a headset that was taken off. */
  get #here() { return performance.now() - this.#drawn < AWAY; }
  get companion() { return this.#companion; }

  #problem(kind, text) {
    if (kind !== 'warn') this.#note(text);
    this.send({ type: 'problem', kind, text });
  }

  #take(m) {
    if (m.type === 'welcome') {
      this.#retry = 0;
      this.#set({ connected: true, agentListening: !!m.listening, device: m.name, browser: !!m.browser, browserWindow: !!m.browser_window, shapes: m.shapes ?? null });
      this.#voices({ ...m, ...this.#unsaved });
      if (Object.keys(this.#unsaved).length && this.send({ type: 'voice', ...this.#unsaved })) this.#unsaved = {};
      for (const held of this.#outbox.splice(0)) this.send(held);
    } else if (m.type === 'listening') {
      // An agent that waits for the next thing has finished with the last.
      if (m.on) this.#pending = false;
      this.#set({ agentListening: m.on });
    }
    else if (m.type === 'voice') { this.spoke ||= m.hear === true; this.#voices(m); }
    else if (m.type === 'note') this.#note(m.text);
    else if (m.type === 'build_failed') this.#note(`${m.compiled ? 'The new code doesn\'t run' : 'The code didn\'t compile'}, so nothing changed.\n${m.text}`);
    else if (m.type === 'ask') {
      this.#answer(m.method, m.params ?? {}).then(
        (value) => this.send({ type: 'result', id: m.id, value }),
        (e) => this.send({ type: 'result', id: m.id, error: e?.message ?? String(e) }),
      );
    }
    // For whoever else on the page talks to the server, as host/live/agent.js does.
    else if (m.type === 'browse' && 'window' in m) this.#set({ browserWindow: m.window });
    else if (m.type === 'browse' && 'more' in m) this.#set({ more: m.more });
    else if (m.type === 'browse' && 'shapes' in m) this.#set({ shapes: m.shapes });
    else this.#emit('message', m);
  }

  async #answer(method, params) {
    if (method === 'command') return this.command(params.request);
    if (method === 'point') return this.pointing();
    if (method === 'screenshot') return this.screenshot(params.size);
    if (method === 'stats') return { mode: MODES[this.#mode], ...this.#stats.read(this.#app, this.#companion.panel) };
    if (method === 'stand') return this.figures.place(params.figure, params);
    if (method === 'say') return this.#reply(params);
    if (method === 'here') { this.#missed ||= !this.#here; return { here: this.#here }; }
    if (method === 'worlds') return (await this.#app.worlds()).do(params);
    if (method === 'reload') return this.#renew(params);
    throw new Error(`This page doesn't know how to "${method}".`);
  }

  /**
   * Runs rebuilt code. `start` and `from` come with that of a world of the person's own that has code to itself, and
   * `world` is its id: it may not have had any until now.
   */
  async #renew({ url, build, start, from, world }) {
    const app = this.#app, own = app.world, was = app.build;
    if (world !== undefined && own?.id !== world) throw new Error('The person is in another world now.');
    if (own && start) await (await app.worlds()).before(own);
    const undo = start && start !== this.experience ? app.codeAt(new URL(`${start}.wasm`, app.url), new URL(`../${start}/`, app.base).href) : () => {};
    let result;
    const had = new Set(this.#named().map((e) => e.name));
    try { result = await this.#reloader.load(url); } catch (error) { undo(); throw error; }
    if (result.ok) {
      app.build = build;
      this.#companion.adopt();
      this.#set({ stopped: null });
      const x = app.x;
      this.#reloader.proved.then((why) => {
        if (why) {
          if (app.build === build) app.build = was;
          undo();
          this.send({ type: 'fell', build, text: why });
        } else if (own && start && app.world === own && app.x === x) own.runs({ start, from, source: build });
      });
    } else undo();
    this.#recall();
    this.#clicked = null;
    this.#note(result.ok ? 'New code is running.' : `The new code failed.\n${result.error}`);
    if (result.ok) {
      const { for_the_person: added, note_where } = whereabouts(this.#person(), this.#named().filter((e) => !had.has(e.name)));
      if (added) return { ...result, added: { for_the_person: added, ...(note_where && { note_where }) } };
    }
    return result;
  }

  // ── The world ──

  /**
   * One request to the world, or an array of them, or either as `{ by, do }` from work in the background. JavaScript
   * runs one thing at a time, so this is always between frames.
   */
  async command(sent) {
    const request = sent?.do ?? sent, by = sent?.do ? sent.by : '';
    if (!this.#reloader.editable) throw new Error('This build has no live editing: it was built for publishing.');
    if (this.stopped) throw new Error('The experience has stopped. Fix the source and rebuild; the page will pick it up.');
    const edits = [].concat(request).some((r) => !READS.has(r?.op) && !(r?.op === 'tool' && r.args?.draft));
    if (edits) this.#reloader.mark();
    let reply = this.#run(sent);
    // A seated machine needs both hands in view. Never move a headset camera.
    if (reply.ok && this.#mode === 0 && [].concat(request).some((r) => r?.op === 'workshop' && (r.arms || r.car))) {
      this.#app.controls.fov = 1.45;
      this.#app.controls.lookAt(0, 0.15, -5);
    }
    if (reply.ok && building(reply)) reply = await this.#build(request, reply);
    if (edits && reply.ok) this.#changed(request, reply, by);
    if (!edits || !reply.ok) return { reply };
    reply = { ...reply, ...whereabouts(this.#person(), placed(request)) };
    // Give the experience two frames to write over the edit, then see whether it did.
    if (!(await this.#frames(2))) return { reply };
    const { overwritten } = this.#run({ op: 'settled' });
    return overwritten?.length ? { reply, overwritten } : { reply };
  }

  /**
   * Waits for a model. `#make` makes it, a little after each frame, and the world shows each mesh as
   * it is ready. The answer is about the finished model.
   */
  async #build(request, reply) {
    let built;
    // A page that isn't drawing has nothing to keep smooth.
    do {
      this.#worked = null;
      const drawn = await this.#frames(1);
      // If the frame already spent its allowance, use that answer without doing an extra step.
      built = this.#worked ?? this.#run({ op: 'work', steps: drawn ? 1 : 100 });
    } while (built.building && !this.stopped);
    // In a batch, or after an undo, the reply says more than the last model does.
    if (Array.isArray(request)) return { ...reply, built };
    return reply.undone || reply.redone ? { ...reply, building: undefined } : built;
  }

  #run(request) {
    try {
      return JSON.parse(this.#app.x.command(JSON.stringify(request)));
    } catch (error) {
      const text = this.trapped(error);
      throw new Error(text || 'The experience stopped while answering.');
    }
  }

  /** Resolves true after `n` drawn frames, or false when the page isn't drawing. */
  #frames(n) {
    return new Promise((done) => {
      const timer = setTimeout(done, 400, false);
      this.#afterFrames.push({ n, done: () => { clearTimeout(timer); done(true); } });
    });
  }

  /** What the person is told about an edit. */
  #changed(request, reply, by) {
    let change;
    if (reply.undone || reply.redone) {
      this.#recall();
      change = reply.undone ? `Took back: ${this.#undone.at(-1)?.what ?? 'the last change'}` : `Put back: ${this.#done.at(-1)?.what ?? 'the last change'}`;
    } else {
      const what = summary(request, reply);
      if (!what) return;
      this.#recall(what);
      change = by ? `In the background: ${what}` : `Last change: ${what}`;
    }
    this.#set({ change, ...this.#ways });
  }

  /** Whether there is something for the person's own undo and redo. */
  get #ways() {
    const own = (s) => !s.by;
    return { canUndo: this.#done.some(own), canRedo: this.#undone.some(own) };
  }

  /** What the person changed by hand is in the same history, so undo here takes that back too. */
  #byHand({ undo, redo }) {
    if (undo === this.#done.length && redo === this.#undone.length) return;
    const before = this.#done.at(-1)?.n ?? 0;
    this.#recall();
    if (this.#done.at(-1)?.n > before && this.#done.at(-1).what === HAND) this.#set({ change: 'Last change: by hand' });
  }

  /**
   * Asks the world for its history. It outlives new code, less the steps of what that hasn't got, so every
   * step has a number that stays; the words for it are kept here. `what` was the newest.
   */
  #recall(what) {
    let steps = [[], []];
    // Between two worlds there is none to ask.
    if (this.#app.x && this.#reloader.editable && !this.stopped) try { ({ steps } = JSON.parse(this.#app.x.command('{"op":"history"}'))); } catch { /* It says so elsewhere. */ }
    const [done, undone] = steps, known = new Set([...this.#done, ...this.#undone].map((s) => s.n));
    // Numbers begin again with a world that did.
    if (!done.length && !undone.length) this.#words.clear();
    const last = Math.max(0, ...known);
    for (const { n } of [...done, ...undone]) if (n > last || !this.#words.has(n)) this.#words.set(n, HAND);
    if (what && done.length) this.#words.set(done.at(-1).n, what);
    const worded = (s) => ({ ...s, what: this.#words.get(s.n) });
    this.#done = done.map(worded);
    this.#undone = undone.map(worded);
    this.#set(this.#ways);
  }

  /** Takes back the last edit, or puts it back, for the person. The agent hears of it with their next words. */
  async undo(redo = false) {
    try {
      // What a job did in the background is taken back in the list of jobs.
      const { reply } = await this.command({ op: redo ? 'redo' : 'undo', by: '' });
      if (!reply.ok) return this.#note(reply.error);
      if (reply.note) this.#note(reply.note);
      this.#did.push(this.state.change);
      if (this.#did.length > 10) this.#did.shift();
    } catch (e) { this.#note(e.message); }
  }

  /** Why the experience stopped for good, or null while it runs. */
  get stopped() { return this.state.stopped ?? this.#app.error; }

  /** Every instance that is going to run passes through here. */
  wrap(x) {
    this.#companion.wrap(x);
    this.browse.wrap(x);
  }

  /** One that starts from the beginning gets what this device remembers. */
  again(x, falls) { this.#app.remembered(x, falls); }

  /** `host/run.js` calls this when the experience traps. True if there is still something to draw. */
  trapped(error) {
    const text = this.#reloader.trapped(error);
    if (text) this.#recall();
    else {
      this.#done = this.#undone = [];
      this.#set({ canUndo: false, canRedo: false });
    }
    const last = `${error.message}. It keeps stopping, so it was left stopped; fix the source and rebuild.`;
    if (!text && this.#companion.halt()) this.#set({ stopped: last });
    this.#problem('trap', text ?? last);
    return text ?? this.state.stopped;
  }

  /** `host/run.js` calls this after each frame has been drawn, while the canvas still holds it. */
  drawn(now, work) {
    this.#stats.frame(now, work);
    this.#reloader.drawn();
    this.#drawn = performance.now();
    // Something waited for them.
    if (this.#missed) { this.#missed = false; this.send({ type: 'back' }); }
    const { input } = this.#app.x;
    if (input[abi.IN_MODE] !== this.#mode) {
      this.#mode = input[abi.IN_MODE];
      this.send({ type: 'mode', mode: MODES[this.#mode] });
    }
    if (this.#mode !== 0) {
      // On the left controller, holding Y talks and tapping it opens the panel. While they point at a place for
      // words in the browser it types there, and otherwise it is the agent who hears.
      const held = (input[abi.IN_HANDS + abi.HAND_BUTTONS] & abi.BTN_SECONDARY) !== 0;
      if (held && !this.#talkSince) this.#talkSince = now;
      if (held && !this.#talkKey && now - this.#talkSince > HOLD) { this.#talkKey = true; this.#talksTo = this.browse.takesWords ? this.browse : this; this.#talksTo.talk(true); }
      if (!held && this.#talkSince) {
        if (this.#talkKey) this.#talksTo.talk(false); else this.#companion.toggle();
        this.#talkSince = 0;
        this.#talkKey = false;
      }
    }
    this.#app.reading = false;
    this.#companion.drawn(now, this.#mode);
    this.#app.reading ||= this.#mode !== 0 && this.browse.seen;
    if (this.#shots.length) this.#shoot();
    if (this.#app.x.out[abi.OUT_BUILDING]) this.#make();
    if (this.#afterFrames.length) {
      for (const w of this.#afterFrames) if (--w.n <= 0) w.done();
      this.#afterFrames = this.#afterFrames.filter((w) => w.n > 0);
    }
  }

  /** Goes on with a model. */
  #make() {
    const from = performance.now();
    try {
      do this.#worked = this.#run({ op: 'work' });
      while (this.#worked.building && performance.now() - from < BUILD_MS);
    } catch { /* it is told */ }
  }

  // ── What the person sees ──

  /** A picture for the agent. The companion panel is left out unless `panel` is true. */
  screenshot(size = 1024, { panel = false } = {}) {
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        this.#shots = this.#shots.filter((s) => s !== shot);
        fail(new Error('The page is not drawing: its tab is hidden or the headset is off.'));
      }, 4000);
      const shot = { panel, size: Math.min(Math.max(Number(size) || 1024, 128), 2048), done: (v) => { clearTimeout(timer); done(v); }, fail };
      this.#shots.push(shot);
    });
  }

  /** How much a headset draws of the world itself, before what live editing puts in front of it. */
  get ownDraws() {
    const { panel } = this.#companion;
    return (panel?.shown ? panel : this.browse.shown ? this.browse : null)?.own.draws;
  }

  /** Whether a label stands here, or a thing says something, that an agent wrote after it had read the web, see tools/live/foreign.mjs. */
  get #marked() {
    try { return /"web":true/.test(this.#app.x.command('{"op":"scene_plan"}')) || /"words_from_the_web":true/.test(this.#app.x.command('{"op":"describe"}')); } catch { return false; }
  }

  #shoot() {
    const { renderer, x } = this.#app;
    const inside = this.#mode !== 0;
    for (const { size, panel: withPanel, done, fail } of this.#shots.splice(0)) {
      const copy = copyView(renderer, x, this.#canvas, { size, inside, draws: withPanel ? undefined : this.ownDraws });
      // All that is told of the picture is read now, while it is what is there: by the time it is packed, words on it may be gone.
      const told = {
        width: copy.width, height: copy.height, mode: MODES[this.#mode],
        // It could have words of a stranger's on it, and whoever reads this should know. The conversation
        // on the panel counts too: it can show what the agent once read, after the agent has forgotten it.
        ...(this.figures.any || (withPanel || !inside) && this.browse.shown || this.#marked || withPanel && this.log.lines.some((l) => l.web) ? { web: true } : {}),
        ...(this.#mode === 2 ? { note: 'The room itself is missing: a page is not allowed to see the cameras.' } : {}),
      };
      encode(copy, 'image/jpeg', 0.85).then((url) => done({ image: url.slice(url.indexOf(',') + 1), type: 'image/jpeg', ...told }), fail);
    }
  }

  #at(e) {
    const r = this.#canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: 1 - ((e.clientY - r.top) / r.height) * 2 };
  }

  /** A ray through a point of the flat view, as `pick` takes it. */
  #ray({ x, y }) {
    const { input } = this.#app.x;
    const v = abi.IN_VIEWS, p = v + 16, h = abi.IN_HEAD;
    const dx = (x + input[p + 8]) / input[p], dy = (y + input[p + 9]) / input[p + 5];
    const row = (i) => input[v + i * 4] * dx + input[v + i * 4 + 1] * dy - input[v + i * 4 + 2];
    return { from: [input[h], input[h + 1], input[h + 2]], direction: [row(0), row(1), row(2)] };
  }

  #click() {
    if (this.#mode !== 0 || !this.#reloader.editable || this.stopped) return;
    const hit = this.#run({ op: 'pick', right: this.#ray(this.#cursor) }).right;
    this.#clicked = hit?.id ? hit : null;
    this.#emit('picked', this.#clicked);
  }

  clearPicked() {
    this.#clicked = null;
    this.#emit('picked', null);
  }

  /** Where the head is, which way it faces and what is to its right. */
  #person() {
    const head = Array.from(this.#app.x.input.subarray(abi.IN_HEAD, abi.IN_HEAD + 7));
    return { position: head.slice(0, 3).map(short), facing: turn(head, 0, 0, -1), right: turn(head, 1, 0, 0) };
  }

  /** Things with a name of their own near the person, for telling what new code has added. */
  #named() {
    if (!this.#reloader.editable || this.stopped) return [];
    const { entities = [] } = this.#run({ op: 'list', near: this.#person().position, limit: 100 });
    return entities.filter((e) => e.name && !e.name.includes('/') && e.shown !== false).map((e) => ({ name: e.name, position: e.world_position ?? e.position }));
  }

  /** Where the person is, and what each hand and their gaze point at. */
  pointing() {
    const { input } = this.#app.x;
    const pose = (at) => Array.from(input.subarray(at, at + 7));
    const head = pose(abi.IN_HEAD);
    const ask = { op: 'pick', head };
    if (this.#mode === 0) {
      if (this.#cursor) ask.right = this.#ray(this.#cursor);
    } else {
      for (const [i, hand] of ['left', 'right'].entries()) {
        const at = abi.IN_HANDS + i * abi.HAND_STRIDE;
        // A hand on the panel points at the panel.
        if (!input[at + abi.HAND_KIND] || this.#companion.panel?.caught(i) || this.browse.caught(i)) continue;
        const aim = pose(at + (input[at + abi.HAND_TRACKED] & abi.TRACKED_AIM ? abi.HAND_AIM : abi.HAND_GRIP));
        if (aim[3] || aim[4] || aim[5] || aim[6]) ask[hand] = aim;
      }
    }
    const out = { mode: MODES[this.#mode], person: this.#person() };
    // The bridge knows what is under the pointer in the page, and says so to the agent.
    if (this.browse.caught(0) || this.browse.caught(1)) out.browser = true;
    if (!this.#reloader.editable || this.stopped) return out;
    const { ok, best, ...hits } = this.#run(ask);
    if (this.#mode === 0) {
      out.cursor = hits.right ?? null;
      if (this.#clicked) out.clicked = this.#clicked;
      out.best = this.#clicked?.id ?? best;
    } else {
      out.right_hand = hits.right ?? null;
      out.left_hand = hits.left ?? null;
      out.best = best;
      // The hand that presses the talk button has just come from what it was pointing at.
      const before = !hits.right?.id && !hits.left?.id ? this.#companion.pointedBefore() : null;
      if (before) {
        out.pointed_at_just_before = before;
        out.best = before.id;
      }
    }
    out.looking_at = hits.head ?? null;
    return out;
  }

  // ── Talking ──

  /** Sends the agent a message. Kept and sent later if the connection is down. */
  say(text, how = 'typed') {
    text = text.trim();
    if (!text) return;
    if (/^(stop|cancel|stop it|never ?mind|be quiet)[\s.!]*$/i.test(text)) this.voice.quiet();
    // Turning speech into words can take a second, and by then they look elsewhere.
    const pointing = (how === 'spoken' && this.#atEnd) || this.pointing();
    this.#atEnd = null;
    const ref = crypto.randomUUID();
    const message = { type: 'said', text, how, pointing, ref };
    // People point while they say "this", and may have moved on by the end of the sentence.
    if (this.#atStart && this.#atStart.best !== pointing.best) message.pointing_at_start = this.#atStart;
    this.#atStart = null;
    if (this.#did.length) message.pointing.person_did = this.#did.splice(0);
    this.#pending = true;
    this.#waiting = !this.state.agentListening && !this.state.agent.working;
    this.spoke = how === 'spoken';
    if (!this.send(message)) {
      this.#outbox.push(message);
      if (this.#outbox.length > 20) this.#outbox.shift();
      this.#note('Not connected right now. This will be sent when the connection is back.');
    }
    this.#emit('said', { text, how, ref });
    this.#set({});
  }

  /** What a controller reports, for the server's log. A real headset is the only place to find that out. */
  controller(text) { if (!this.send({ type: 'controller', text })) this.#outbox.push({ type: 'controller', text }); }

  /** Push-to-talk. Call with true on press and false on release. */
  talk(on) {
    if (on) {
      if (!this.voice.supported) return this.#note('This browser has no speech recognition. Type instead.');
      this.#atStart = this.pointing();
      this.voice.start();
    } else {
      this.#atEnd = this.pointing();
      this.voice.stop();
    }
  }

  /** The person's words can't be heard here: the browser has no speech recognition. */
  get mute() { return !this.voice.supported; }

  hearing(talking) { this.#set({ talking }); }
  /** Whether an answer is being read, and when it began or will, as performance.now() counts. */
  speaking(on, at = performance.now()) {
    if (on) this.#emit('spoken', { at });
    if (on === this.#speaking) return;
    this.#speaking = on;
    this.#set({});
  }
  heardSoFar(text, final) { this.#emit('heard', { text, final }); }
  voiceProblem(text) { this.#note(text); }

  // ── Which voice answers are read in ──

  #voices({ voices = [], voice = null, speed = 1, muted = false }) { this.#set({ voices, voice, speed, muted }); }

  /** The computer remembers it for this device. */
  #prefer(change) {
    this.#set(change);
    if (!this.send({ type: 'voice', ...change })) Object.assign(this.#unsaved, change);
  }

  /** Answers are read in this voice from now on: an `id` from `state.voices`. */
  setVoice(id) { if (this.state.voices.some((v) => v.id === id)) this.#prefer({ voice: id }); }
  /** Reads a short line in a voice, to choose by. It changes nothing. */
  sampleVoice(id) { if (this.state.voices.some((v) => v.id === id)) this.voice.sample(id); }
  /** 0.8, 1, 1.25 or 1.5 times the voice's own pace. */
  setSpeed(speed) { this.#prefer({ speed }); }

  /** Whether answers are only shown. */
  get muted() { return this.state.muted; }
  set muted(on) {
    this.#prefer({ muted: on === true });
    if (on) this.voice.quiet();
  }

  // ── Which agent, and what it may do ──

  /**
   * Says who is on the other end: `{ id, name, working }`, any part of it, and with `agents`, a list of
   * `{ id, name }`, who else there is to choose from. The person's choice is a 'choose' event, and
   * their wish that it stops working is a 'stop' event. `models` is `{ list, model, effort }`: what the
   * agent can use, as `[{ id, name, about, older, efforts }]`, and what it uses now. Choosing among
   * those is a 'model' event, `{ model, effort }`.
   */
  setAgent({ agents = this.state.agents, models = this.state.models, ...change }) {
    if (change.working === false) this.#pending = false;
    this.#set({ agents, models, agent: { ...this.state.agent, ...change } });
  }

  /** Whether the agent has to ask before it acts on the computer. `always`, with false: not after reading the web either. */
  setAsking(on, always) { this.#emit('asking', { on, always }); }

  stop() {
    this.voice.quiet();
    this.#emit('stop', { agent: this.state.agent.id });
  }
  choose(id) { this.#emit('choose', { id }); }
  /** An empty conversation with the same agent. */
  renew() { this.#emit('renew', {}); }
  /** Another model, or another effort with the model there is. The conversation goes on. */
  useModel(model, effort) { this.#emit('model', { model, effort }); }

  /**
   * Asks the person to allow one thing: `{ id, text, title, seconds }`, and `yes` and `no` for what the
   * buttons say. `text` is shown whole, page by
   * page if it is long, so make it exactly what will happen. The answer is one 'decision' event,
   * `{ id, allow }`. It is false when they refuse, close the panel, or don't answer within `seconds`
   * (60 unless given), when the connection drops, and when another question comes. Null withdraws the
   * question without an answer.
   */
  ask(question) {
    this.decide(false, question === null);
    if (!question) return;
    this.#askTimer = setTimeout(() => this.decide(false), (question.seconds ?? 60) * 1000);
    this.#set({ ask: question });
  }

  decide(allow, quietly = false) {
    const { ask } = this.state;
    if (!ask) return;
    clearTimeout(this.#askTimer);
    this.#set({ ask: null });
    if (!quietly) this.#emit('decision', { id: ask.id, allow: allow === true });
  }

  #reply({ text, speak, n }) {
    // An agent that has said it already ends its turn without a word, or with a full stop.
    if (!/[^\s.]/.test(text ?? '')) { this.#pending = false; this.#set({}); return { shown: false, spoken: false }; }
    // Answer the way the person asked, and always aloud in a headset, where the page is out of sight.
    const aloud = (speak ?? (this.spoke || this.#mode !== 0)) && this.voice.canSpeak && !this.muted;
    this.#pending = false;
    this.#emit('reply', { text, spoken: aloud, n });
    if (aloud) this.voice.speak(forEar(text, this.#mode === 0 ? 'page' : 'panel'));
    this.#set({});
    return { shown: this.#mode === 0, spoken: aloud };
  }
}

const short = (n) => Math.round(n * 1000) / 1000;

function turn(pose, x, y, z) {
  const [, , , a, b, c, w] = pose;
  const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
  return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx].map(short);
}
