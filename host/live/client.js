// The page's end of the bridge. Nothing here waits on the network inside a frame, and losing the
// connection changes nothing about the running world: it keeps going and the page reconnects.
import * as abi from '../abi.js';
import { Reloader } from './reload.js';
import { Stats } from './stats.js';

/** The bridge speaks every 5 seconds, so this much silence means the line is dead. */
const SILENCE = 12_000;
const READS = new Set(['describe', 'list', 'get', 'pick', 'history', 'settled', 'tools']);
const MODES = ['flat', 'vr', 'ar'];

export class Client extends EventTarget {
  #app; #canvas; #ws = null; #retry = 0; #timer = 0; #heard = 0; #outbox = [];
  #reloader; #stats = new Stats(); #shots = []; #afterFrames = []; #mode = 0; #talkKey = false;
  #cursor = null; #clicked = null; #atStart = null; #page = crypto.randomUUID();

  constructor(app, canvas) {
    super();
    this.#app = app;
    this.#canvas = canvas;
    this.#reloader = new Reloader(app);
    this.state = { connected: false, agentListening: false, talking: false, device: '' };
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
    this.#heard = performance.now();
    ws.onopen = () => this.#send({ type: 'hello', experience: this.experience, mode: MODES[this.#mode], build: this.#app.build ?? '', page: this.#page });
    ws.onmessage = (e) => { this.#heard = performance.now(); if (ws === this.#ws) this.#take(JSON.parse(e.data)); };
    ws.onclose = () => { if (ws === this.#ws) this.#lost(); };
  }

  get experience() { return /([^/]+)\.wasm$/.exec(this.#app.url.pathname)?.[1] ?? ''; }

  /** `host/run.js` calls this when the page has gone on to another experience. */
  opened() {
    this.#reloader = new Reloader(this.#app);
    this.#clicked = this.#atStart = null;
    // The bridge learns what a page runs when it connects.
    const ws = this.#ws;
    this.#ws = null;
    if (ws) { ws.onclose = ws.onmessage = null; ws.close(); }
    this.connect();
  }

  #lost() {
    const ws = this.#ws;
    this.#ws = null;
    if (ws) { ws.onclose = ws.onmessage = null; ws.close(); }
    this.#set({ connected: false, agentListening: false });
    const wait = Math.min(500 * 2 ** this.#retry++, 8000) * (0.7 + Math.random() * 0.6);
    this.#timer = setTimeout(async () => {
      // A refused socket gives no reason, so ask: a revoked device should stop trying.
      const me = await fetch('/live/me').catch(() => null);
      if (me?.status === 401) return this.#note('This device is no longer paired. Reload the page to enter a new code. The world keeps running.');
      this.connect();
    }, wait);
  }

  #send(message) {
    if (this.#ws?.readyState !== 1) return false;
    this.#ws.send(JSON.stringify(message));
    return true;
  }

  #set(change) {
    Object.assign(this.state, change);
    this.#emit('state', this.state);
  }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  #note(text) { this.#emit('note', { text }); }

  #problem(kind, text) {
    if (kind !== 'warn') this.#note(text);
    this.#send({ type: 'problem', kind, text });
  }

  #take(m) {
    if (m.type === 'welcome') {
      this.#retry = 0;
      this.#set({ connected: true, agentListening: !!m.listening, device: m.name });
      for (const held of this.#outbox.splice(0)) this.#send(held);
    } else if (m.type === 'listening') this.#set({ agentListening: m.on });
    else if (m.type === 'note') this.#note(m.text);
    else if (m.type === 'build_failed') this.#note(`The code didn't compile, so nothing changed.\n${m.text}`);
    else if (m.type === 'ask') {
      this.#answer(m.method, m.params ?? {}).then(
        (value) => this.#send({ type: 'result', id: m.id, value }),
        (e) => this.#send({ type: 'result', id: m.id, error: e?.message ?? String(e) }),
      );
    }
  }

  async #answer(method, params) {
    if (method === 'command') return this.command(params.request);
    if (method === 'point') return this.pointing();
    if (method === 'screenshot') return this.screenshot(params.size);
    if (method === 'stats') return { mode: MODES[this.#mode], ...this.#stats.read(this.#app) };
    if (method === 'say') return this.#reply(params);
    if (method === 'reload') {
      const result = await this.#reloader.load(params.url);
      if (result.ok) this.#app.build = params.build;
      this.#clicked = null;
      this.#note(result.ok ? 'New code is running.' : `The new code failed.\n${result.error}`);
      return result;
    }
    throw new Error(`This page doesn't know how to "${method}".`);
  }

  // ── The world ──

  /** One request to the world, or an array of them. JavaScript runs one thing at a time, so this is always between frames. */
  async command(request) {
    if (!this.#reloader.editable) throw new Error('This build has no live editing: it was built for publishing.');
    if (this.#app.error) throw new Error('The experience has stopped. Fix the source and rebuild; the page will pick it up.');
    const edits = [].concat(request).some((r) => !READS.has(r?.op));
    if (edits) this.#reloader.mark();
    const reply = this.#run(request);
    if (!edits || !reply.ok) return { reply };
    // Give the experience two frames to write over the edit, then see whether it did.
    if (!(await this.#frames(2))) return { reply };
    const { overwritten } = this.#run({ op: 'settled' });
    return overwritten?.length ? { reply, overwritten } : { reply };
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

  /** `host/run.js` calls this when the experience traps. True if something is running again. */
  trapped(error) {
    const text = this.#reloader.trapped(error);
    this.#problem('trap', text ?? `${error.message}. It keeps stopping, so it was left stopped; fix the source and rebuild.`);
    return text;
  }

  /** `host/run.js` calls this after each frame has been drawn, while the canvas still holds it. */
  drawn(now, work) {
    this.#stats.frame(now, work);
    this.#reloader.drawn();
    const { input } = this.#app.x;
    if (input[abi.IN_MODE] !== this.#mode) {
      this.#mode = input[abi.IN_MODE];
      this.#send({ type: 'mode', mode: MODES[this.#mode] });
    }
    if (this.#mode !== 0) {
      // Hold Y on the left controller to talk.
      const held = (input[abi.IN_HANDS + abi.HAND_BUTTONS] & abi.BTN_SECONDARY) !== 0;
      if (held !== this.#talkKey) { this.#talkKey = held; this.talk(held); }
    }
    if (this.#shots.length) this.#shoot();
    if (this.#afterFrames.length) {
      for (const w of this.#afterFrames) if (--w.n <= 0) w.done();
      this.#afterFrames = this.#afterFrames.filter((w) => w.n > 0);
    }
  }

  // ── What the person sees ──

  screenshot(size = 1024) {
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        this.#shots = this.#shots.filter((s) => s !== shot);
        fail(new Error('The page is not drawing: its tab is hidden or the headset is off.'));
      }, 4000);
      const shot = { size: Math.min(Math.max(Number(size) || 1024, 128), 2048), done: (v) => { clearTimeout(timer); done(v); }, fail };
      this.#shots.push(shot);
    });
  }

  #shoot() {
    const { renderer, x } = this.#app;
    const canvas = this.#canvas;
    const { width, height } = canvas;
    if (this.#mode !== 0) {
      // The headset's own picture can't be read back, so draw the left eye's view again here.
      const { input } = x;
      const p = abi.IN_VIEWS + 16;
      const aspect = Math.abs(input[p + 5] / input[p]) || 1;
      canvas.width = 1024;
      canvas.height = Math.round(1024 / aspect);
      renderer.drawFlat(x);
    }
    for (const { size, done, fail } of this.#shots.splice(0)) {
      const k = Math.min(1, size / Math.max(canvas.width, canvas.height));
      const copy = new OffscreenCanvas(Math.max(1, Math.round(canvas.width * k)), Math.max(1, Math.round(canvas.height * k)));
      const c = copy.getContext('2d');
      c.drawImage(canvas, 0, 0, copy.width, copy.height);
      copy.convertToBlob({ type: 'image/jpeg', quality: 0.85 }).then(dataUrl).then((url) => done({
        image: url.slice(url.indexOf(',') + 1), type: 'image/jpeg', width: copy.width, height: copy.height, mode: MODES[this.#mode],
        ...(this.#mode === 2 ? { note: 'The room itself is missing: a page is not allowed to see the cameras.' } : {}),
      }), fail);
    }
    // Setting a size clears the canvas, so only when it was changed.
    if (this.#mode !== 0) Object.assign(canvas, { width, height });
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
    if (this.#mode !== 0 || !this.#reloader.editable || this.#app.error) return;
    const hit = this.#run({ op: 'pick', right: this.#ray(this.#cursor) }).right;
    this.#clicked = hit?.id ? hit : null;
    this.#emit('picked', this.#clicked);
  }

  clearPicked() {
    this.#clicked = null;
    this.#emit('picked', null);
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
        if (!input[at + abi.HAND_KIND]) continue;
        const aim = pose(at + (input[at + abi.HAND_TRACKED] & abi.TRACKED_AIM ? abi.HAND_AIM : abi.HAND_GRIP));
        if (aim[3] || aim[4] || aim[5] || aim[6]) ask[hand] = aim;
      }
    }
    const out = { mode: MODES[this.#mode], person: { position: head.slice(0, 3).map(short), facing: turn(head, 0, 0, -1), right: turn(head, 1, 0, 0) } };
    if (!this.#reloader.editable || this.#app.error) return out;
    const { ok, best, ...hits } = this.#run(ask);
    if (this.#mode === 0) {
      out.cursor = hits.right ?? null;
      if (this.#clicked) out.clicked = this.#clicked;
      out.best = this.#clicked?.id ?? best;
    } else {
      out.right_hand = hits.right ?? null;
      out.left_hand = hits.left ?? null;
      out.best = best;
    }
    out.looking_at = hits.head ?? null;
    return out;
  }

  // ── Talking ──

  /** Sends the agent a message. Kept and sent later if the connection is down. */
  say(text, how = 'typed') {
    text = text.trim();
    if (!text) return;
    const pointing = this.pointing();
    const message = { type: 'said', text, how, pointing };
    // People point while they say "this", and may have moved on by the end of the sentence.
    if (this.#atStart && this.#atStart.best !== pointing.best) message.pointing_at_start = this.#atStart;
    this.#atStart = null;
    this.spoke = how === 'spoken';
    if (!this.#send(message)) {
      this.#outbox.push(message);
      if (this.#outbox.length > 20) this.#outbox.shift();
      this.#note('Not connected right now. This will be sent when the connection is back.');
    }
    this.#emit('said', { text, how });
  }

  /** Push-to-talk. Call with true on press and false on release. */
  talk(on) {
    if (on) {
      if (!this.voice.supported) return this.#note('This browser has no speech recognition. Type instead.');
      this.#atStart = this.pointing();
      this.voice.start();
    } else this.voice.stop();
  }

  hearing(talking) { this.#set({ talking }); }
  heardSoFar(text, final) { this.#emit('heard', { text, final }); }
  voiceProblem(text) { this.#note(text); }

  #reply({ text, speak }) {
    // Answer the way the person asked, and always aloud in a headset, where the page is out of sight.
    const aloud = (speak ?? (this.spoke || this.#mode !== 0)) && this.voice.canSpeak && !this.muted;
    this.#emit('reply', { text, spoken: aloud });
    if (aloud) this.voice.speak(text);
    return { shown: this.#mode === 0, spoken: aloud };
  }
}

const short = (n) => Math.round(n * 1000) / 1000;

function turn(pose, x, y, z) {
  const [, , , a, b, c, w] = pose;
  const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
  return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx].map(short);
}

const dataUrl = (blob) => new Promise((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(r.result);
  r.onerror = () => fail(r.error);
  r.readAsDataURL(blob);
});
