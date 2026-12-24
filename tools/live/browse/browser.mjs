// The browser that is shown in the world: one page of a Chrome of its own, its picture as it changes,
// and what the person does to it. Nothing in here knows about headsets or agents.
//
// Pages are strangers. They are shown and never obeyed: they can't reach this computer or its
// network (guard.mjs), can't save a file, can't ask for the camera, the microphone or the place, and
// what is read out of them is only ever data.
import { EventEmitter } from 'node:events';
import { Chrome, BrowserFault, TRIM } from './chrome.mjs';
import { Guard } from './guard.mjs';
import { look, opened, reveal, state, writing } from './look.js';

export { BrowserFault };
/** The page's size in its own units. The picture is 1.5 times as fine. */
export const WIDTH = 1024, HEIGHT = 640, SHARPNESS = 1.5;
const READ_EVERY = 500;
const IDLE = 10 * 60_000, IDLE_WINDOW = 60 * 60_000;
const LARGEST_FILE = 40 << 20;
const PATIENCE = 8000;
/** How long one press, move or scroll may take before the next goes anyway. */
const ANSWERS_IN = 1000;

/**
 * Where a search goes. The first is where the browser starts, and `refuses` is how its address looks when
 * it wants to know whether a person is there. Bing's address is the one its own search box makes: with
 * less, the first page of a new browser shows most of its pictures as grey boxes.
 */
export const ENGINES = {
  google: { name: 'Google', home: 'https://www.google.com/imghp?hl=en', find: 'https://www.google.com/search?udm=2&hl=en&q=', refuses: /^https:\/\/www\.google\.[a-z.]+\/sorry\// },
  bing: { name: 'Bing', home: 'https://www.bing.com/images', find: 'https://www.bing.com/images/search?form=HDRSC2&first=1&q=' },
  wikimedia: { name: 'Wikimedia', home: 'https://commons.wikimedia.org/wiki/Special:MediaSearch?type=image', find: 'https://commons.wikimedia.org/wiki/Special:MediaSearch?type=image&search=' },
};

/** What was typed or said, as an address: itself if it is one, and a search for pictures otherwise. */
export function address(text, engine = 'google') {
  const typed = String(text).trim().slice(0, 2000);
  if (!typed) return (ENGINES[engine] ?? ENGINES.google).home;
  if (/^https?:\/\//i.test(typed)) {
    try { return new URL(typed).href; } catch { throw new BrowserFault('That is not a web address.'); }
  }
  if (/^[a-z][a-z0-9+.-]*:(?!\d)\S/i.test(typed)) throw new BrowserFault('This browser opens web addresses only.');
  if (/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:\d+)?([/?#]\S*)?$/u.test(typed) && !/^[\d.]+$/.test(typed)) {
    try { return new URL(`https://${typed}`).href; } catch { /* a search, then */ }
  }
  return (ENGINES[engine] ?? ENGINES.google).find + encodeURIComponent(typed).replaceAll('%20', '+');
}

const KEYS = {
  Enter: { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, Backspace: { code: 'Backspace', windowsVirtualKeyCode: 8 }, Delete: { code: 'Delete', windowsVirtualKeyCode: 46 },
  Tab: { code: 'Tab', windowsVirtualKeyCode: 9 }, Escape: { code: 'Escape', windowsVirtualKeyCode: 27 },
  ArrowLeft: { code: 'ArrowLeft', windowsVirtualKeyCode: 37 }, ArrowUp: { code: 'ArrowUp', windowsVirtualKeyCode: 38 }, ArrowRight: { code: 'ArrowRight', windowsVirtualKeyCode: 39 }, ArrowDown: { code: 'ArrowDown', windowsVirtualKeyCode: 40 },
};

/** Which kind of file this is, by how it begins. What a server calls it is only a claim. */
export function sniff(b) {
  const ascii = (from, to) => b.toString('latin1', from, to);
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(0, 4) === 'GIF8') return 'gif';
  if (ascii(4, 8) === 'ftyp' && /avi[fs]/.test(ascii(8, 32))) return 'avif';
  if (ascii(0, 4) === 'glTF' && b.readUInt32LE(4) === 2) return 'glb';
  return null;
}

/**
 * Events: `frame` (a JPEG, then a number to give to `shown`), `scrolled`, `page` ({ address, title, loading, back,
 * forward, typing }), `note` (something to tell the person) and `closed` (why).
 */
export class Browser extends EventEmitter {
  #windowId = null; #options; #chrome = null; #guard = null; #session; #target; #frame; #world = null; #idle = null; #reading = null; #queue = []; #busy = false; #frames = false; #starting = null; #closing = null; #closes = 0;
  page = { address: '', title: '', loading: false, back: false, forward: false, typing: false };
  engine = 'google';

  /** Whether the running one has a window on the computer's screen. */
  windowed = false;

  /** `home` is the bridge's own folder. `also` lets tests serve pages from here. `window()` says whether to open one. */
  constructor(options) {
    super();
    this.#options = options;
  }

  get open() { return this.#chrome !== null && !this.#chrome.gone; }

  /** Starts it if it isn't running, and goes somewhere. */
  async start(to = '') {
    await this.wake();
    return this.go(to);
  }

  /** Starts it if it isn't running, for whoever will want it in a moment. */
  async wake() { if (!this.open || this.#starting) await (this.#starting ??= this.#launch().finally(() => { this.#starting = null; })); }

  async #launch() {
    const { home, exe, also, find } = this.#options, closes = this.#closes;
    // A second Chrome on the same profile hands over to the first and ends, even while that one is on its way out.
    await this.#closing;
    const guard = this.#guard = await Guard.start({ also, find });
    guard.on('refused', (host) => { try { if (new URL(this.#wanted).hostname.replace(/^\[|\]$/g, '') === host) this.emit('note', 'That address is not on the public internet, and this browser opens nothing else.'); } catch { /* nothing asked for yet */ } });
    let chrome;
    try {
      if (closes !== this.#closes) throw new BrowserFault('The browser was closed.');
      const window = this.windowed = this.#options.window?.() === true;
      chrome = this.#chrome = new Chrome({ home, exe, proxy: guard.port, width: WIDTH, height: HEIGHT, sharpness: SHARPNESS, window });
      // Someone at the computer can quit it, and that is no fault.
      chrome.on('gone', () => this.#over(chrome, window ? 'window' : 'stopped'));
      const { targetInfos } = await chrome.send('Target.getTargets');
      this.#target = targetInfos.find((t) => t.type === 'page')?.targetId
        ?? (await chrome.send('Target.createTarget', { url: 'about:blank', ...(window ? { newWindow: true, background: true, width: WIDTH, height: HEIGHT + TRIM } : {}) })).targetId;
      this.#session = (await chrome.send('Target.attachToTarget', { targetId: this.#target, flatten: true })).sessionId;
      this.#listen(chrome);
      await Promise.all([
        chrome.send('Browser.setDownloadBehavior', { behavior: 'deny' }),
        chrome.send('Target.setDiscoverTargets', { discover: true }),
        this.#do('Page.enable'), this.#do('Page.setInterceptFileChooserDialog', { enabled: true }),
        this.#do('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 0, mobile: false }),
        this.#do('Page.setLifecycleEventsEnabled', { enabled: true }),
      ]);
      this.#frame = (await this.#do('Page.getFrameTree')).frameTree.frame.id;
      if (window) this.#windowId = (await chrome.send('Browser.getWindowForTarget', { targetId: this.#target })).windowId;
    } catch (e) {
      await this.close('stopped');
      throw e;
    }
    this.#awake();
    this.#reading = setInterval(() => this.#read(), READ_EVERY);
    this.#reading.unref();
  }

  #do(method, params) { return this.#chrome ? this.#chrome.send(method, params, this.#session) : Promise.reject(new BrowserFault('The browser is closed.')); }

  #listen(chrome) {
    const mine = (name, run) => chrome.on(name, (p, session) => { if (session === this.#session) run(p); });
    // The first picture of a page at its top is no scroll, which would hide what is under the pointer for a moment.
    let scrolled = '0 0';
    mine('Page.screencastFrame', (p) => {
      this.emit('frame', Buffer.from(p.data, 'base64'), p.sessionId);
      const now = `${p.metadata.scrollOffsetX} ${p.metadata.scrollOffsetY}`;
      if (now !== scrolled) { this.emit('scrolled'); this.#awake(); }
      scrolled = now;
    });
    mine('Page.frameNavigated', ({ frame }) => { if (!frame.parentId) { this.#frame = frame.id; this.#world = null; this.#moved(); this.#say({ address: frame.url, typing: false }); } });
    mine('Page.navigatedWithinDocument', ({ frameId, url }) => { if (frameId === this.#frame) { this.#say({ address: url }); this.#read(); } });
    mine('Page.frameStartedLoading', ({ frameId }) => { if (frameId === this.#frame) this.#say({ loading: true }); });
    // It can be read and used from here on. Some pages go on fetching for ever.
    mine('Page.domContentEventFired', () => { this.#say({ loading: false }); this.#read(); });
    mine('Page.frameStoppedLoading', ({ frameId }) => { if (frameId === this.#frame) { this.#say({ loading: false }); this.#read(); } });
    // A box a page opens would hold everything up and has nowhere to be shown, so it is answered with no.
    mine('Page.javascriptDialogOpening', ({ type, message }) => {
      this.#do('Page.handleJavaScriptDialog', { accept: type === 'alert' || type === 'beforeunload' }).catch(() => {});
      if (type !== 'beforeunload') this.emit('note', `The page says: ${String(message).slice(0, 200)}`);
    });
    mine('Inspector.targetCrashed', () => { this.emit('note', 'The page crashed.'); this.#do('Page.reload').catch(() => {}); });
    chrome.on('Target.targetDestroyed', ({ targetId }) => { if (targetId === this.#target && this.#chrome === chrome) this.close('window'); });
    chrome.on('Target.targetInfoChanged', ({ targetInfo: t }) => this.#other(t));
    chrome.on('Target.targetCreated', ({ targetInfo: t }) => this.#other(t));
  }

  /** The title, whether it takes text and where it can go back to: no event tells of these at the right time. */
  async #read() {
    this.#where();
    const now = await this.#ask(state).catch(() => null);
    if (now) this.#say(now);
  }

  // There is one page. What would have opened another goes there in this one.
  #others = new Set();
  #other({ type, targetId, url, openerId }) {
    if (type !== 'page' || targetId === this.#target || this.#others.has(targetId)) return;
    if (openerId && /^(about:blank)?$/.test(url)) return;
    // In a window, a tab that no page opened is one that the person at the computer wanted.
    if (this.windowed && !openerId) return;
    this.#others.add(targetId);
    this.#chrome?.send('Target.closeTarget', { targetId }).catch(() => {});
    if (/^https?:/.test(url)) this.#to(url).catch(() => {});
  }

  #say(change) {
    const next = { ...this.page, ...change };
    if (JSON.stringify(next) === JSON.stringify(this.page)) return;
    this.page = next;
    this.emit('page', next);
  }

  async #where() {
    const { currentIndex, entries } = await this.#do('Page.getNavigationHistory').catch(() => ({ currentIndex: 0, entries: [] }));
    // The first entry is the empty page it starts with.
    const first = entries[0]?.url === 'about:blank' ? 1 : 0;
    this.#say({ back: currentIndex > first, forward: currentIndex < entries.length - 1 });
  }

  #awake() {
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => this.close('idle'), this.#options.idle ?? (this.windowed ? IDLE_WINDOW : IDLE));
    this.#idle.unref();
  }

  /** A minimised window doesn't paint. Whoever uses it from the headset wants it back, and gets it. */
  async #raise() {
    if (this.#windowId === null || this.#raising) return;
    this.#raising = true;
    try {
      const { bounds } = await this.#chrome.send('Browser.getWindowBounds', { windowId: this.#windowId });
      if (bounds.windowState === 'minimized') await this.#chrome.send('Browser.setWindowBounds', { windowId: this.#windowId, bounds: { windowState: 'normal' } });
    } catch { /* it is closing */ } finally { this.#raising = false; }
  }
  #raising = false;

  // ── Going somewhere ──

  #wanted = '';
  async #to(url) {
    this.#wanted = url;
    this.#raise();
    this.#say({ address: url, loading: true });
    const { errorText } = await this.#do('Page.navigate', { url });
    if (errorText && errorText !== 'net::ERR_ABORTED') this.#say({ loading: false });
  }

  /** An address, or words to look for. Nothing goes to where the search begins. */
  async go(text = '') {
    this.#awake();
    await this.#to(address(text, this.engine));
    return this.page;
  }

  async turn(by) {
    this.#awake();
    const { currentIndex, entries } = await this.#do('Page.getNavigationHistory');
    const to = entries[currentIndex + by];
    if (!to || to.url === 'about:blank') return false;
    this.#wanted = to.url;
    await this.#do('Page.navigateToHistoryEntry', { entryId: to.id });
    return true;
  }
  back() { return this.turn(-1); }
  forward() { return this.turn(1); }
  async reload() { this.#awake(); await this.#do('Page.reload'); }

  // ── Its picture ──

  /** Begins or ends the pictures. One comes when something has changed, and the next after `shown`. */
  async watch(on) {
    if (on === this.#frames) return;
    this.#frames = on;
    if (!on) return void await this.#do('Page.stopScreencast').catch(() => {});
    // Between two sites there is a moment with no page to take a picture of.
    for (let tries = 0; this.#frames && this.open; tries++) {
      try { return void await this.#do('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: WIDTH * SHARPNESS, maxHeight: HEIGHT * SHARPNESS, everyNthFrame: 1 }); } catch (e) {
        if (tries > 50) { this.#frames = false; throw e; }
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }

  /** The whole picture again, for someone who has none yet. */
  async again() {
    if (!this.#frames) return;
    this.#frames = false;
    await this.#do('Page.stopScreencast').catch(() => {});
    await this.watch(true);
  }

  shown(number) { this.#do('Page.screencastFrameAck', { sessionId: number }).catch(() => {}); }

  // ── What the person does ──

  /**
   * `{ do: 'move' | 'press' | 'release', x, y }`, `{ do: 'scroll', x, y, dx, dy }`, `{ do: 'text', text }`
   * or `{ do: 'key', key }`, in the page's own units. A move or scroll that hasn't begun when the next
   * comes becomes part of it, so a slow page never runs behind the hand.
   */
  input(m) {
    if (!this.open) return;
    this.#awake();
    if (m.do === 'press' || m.do === 'scroll') this.#raise();
    const last = this.#queue.at(-1);
    if (last?.do === m.do && m.do === 'move') Object.assign(last, m);
    else if (last?.do === m.do && m.do === 'scroll') Object.assign(last, m, { dx: last.dx + m.dx, dy: last.dy + m.dy });
    else if (this.#queue.length < 200) this.#queue.push({ ...m });
    if (!this.#busy) this.#work();
  }

  #moved = () => {};
  async #work() {
    this.#busy = true;
    while (this.#queue.length) {
      // Chrome never answers for an event that was on its way while the page changed to another.
      let late;
      await Promise.race([this.#one(this.#queue.shift()).catch(() => {}), new Promise((ok) => { late = setTimeout(ok, ANSWERS_IN); this.#moved = ok; })]);
      clearTimeout(late);
    }
    this.#busy = false;
  }

  #down = false;
  async #one(m) {
    const x = Math.min(Math.max(Number(m.x) || 0, 0), WIDTH - 1), y = Math.min(Math.max(Number(m.y) || 0, 0), HEIGHT - 1);
    const mouse = (type, more) => this.#do('Input.dispatchMouseEvent', { type, x, y, ...more });
    if (m.do === 'move') return mouse('mouseMoved', this.#down ? { button: 'left', buttons: 1 } : {});
    if (m.do === 'press') { this.#down = true; await mouse('mouseMoved', {}); return mouse('mousePressed', { button: 'left', buttons: 1, clickCount: 1 }); }
    if (m.do === 'release') {
      this.#down = false;
      await mouse('mouseReleased', { button: 'left', clickCount: 1 });
      return this.#read();
    }
    if (m.do === 'scroll') return mouse('mouseWheel', { deltaX: Number(m.dx) || 0, deltaY: Number(m.dy) || 0 });
    if (m.do === 'text') return this.#do('Input.insertText', { text: String(m.text).slice(0, 2000) });
    if (m.do === 'key' && Object.hasOwn(KEYS, m.key)) {
      const key = { key: m.key, ...KEYS[m.key] };
      await this.#do('Input.dispatchKeyEvent', { type: key.text ? 'keyDown' : 'rawKeyDown', ...key });
      await this.#do('Input.dispatchKeyEvent', { type: 'keyUp', ...key, text: undefined });
    }
  }

  /**
   * Puts what someone said into the field at a place, or without one into the field that has the keyboard.
   * One for searching is emptied first, and then begins to search.
   */
  async dictate(text, x = null, y = null) {
    this.#awake();
    if (x !== null) for (const what of ['press', 'release']) await this.#one({ do: what, x, y });
    const into = await this.#ask(writing, x !== null);
    if (!into) throw new BrowserFault('Nothing there takes words. Point at a field, or use the button on the bar to search.');
    if (into.secret) throw new BrowserFault('Passwords are typed here, not spoken.');
    await this.#one({ do: 'text', text: into.space ? ` ${text}` : text });
    if (into.search) await this.#one({ do: 'key', key: 'Enter' });
  }

  /** Scrolls by so many screens, down or up. */
  scroll(screens) { this.input({ do: 'scroll', x: WIDTH / 2, y: HEIGHT / 2, dx: 0, dy: screens * HEIGHT * 0.85 }); }

  // ── Reading and taking ──

  /** Runs one of look.js's functions beside the page, where the page's scripts can't reach it. */
  async #ask(what, ...args) {
    this.#world ??= (await this.#do('Page.createIsolatedWorld', { frameId: this.#frame, worldName: 'blood-xr' })).executionContextId;
    const run = this.#do('Runtime.evaluate', { contextId: this.#world, expression: `(${what})(${args.map((a) => JSON.stringify(a)).join(',')})`, returnByValue: true, timeout: 1000 });
    let r;
    try { r = await run; } catch (e) { this.#world = null; throw e; }
    if (r.exceptionDetails) throw new BrowserFault('The page could not be read.');
    return r.result.value;
  }

  /** What is at a point: `{ kind: 'picture' | 'model' | 'field' | 'link' | 'page', rect, label, sources }`. */
  look(x, y) { return this.#ask(look, x, y); }

  /** The first `most` pictures of the page as it is now, in its order. None while another page is on its way. */
  async pictures(most) {
    const { address: at, found } = await this.#ask(look, 0, 0, most);
    return at === this.page.address ? found.map((p) => ({ ...p, page: at })) : [];
  }

  /** The file the page itself shows a picture with, `{ type, bytes }`, or null. It is here already, so nothing is asked for again. */
  async copy({ copy }) {
    const bytes = copy.startsWith('data:') ? await this.#fetch(copy)
      : await this.#do('Page.getResourceContent', { frameId: this.#frame, url: copy }).then((r) => Buffer.from(r.content, r.base64Encoded ? 'base64' : 'latin1'), () => this.#fetch(copy));
    const type = bytes && sniff(bytes);
    return type && type !== 'glb' && type !== 'avif' && bytes.length < 1 << 20 ? { type, bytes } : null;
  }

  /**
   * Google names no original until a picture is opened, so this opens it as a person would. Not if they have
   * gone somewhere else in the meantime: then the page is theirs.
   */
  async #larger({ page, copy, sources }) {
    if (!page || sources.some((s) => !/^data:|^https:\/\/[^/]*\.gstatic\.com\//.test(s)) || this.page.address !== page) return [];
    const at = await this.#ask(reveal, copy);
    if (!at) return [];
    for (const what of ['press', 'release']) await this.#one({ do: what, ...at });
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 60));
      const url = await this.#ask(opened).catch(() => null);
      if (url) return [url];
    }
    return [];
  }

  /**
   * The picture or model at a point, as large as it can be had: `{ kind, label, rect, bytes, type, from }`.
   * `from` is 'original' or 'screen'.
   */
  async take(x, y, thing = null) {
    this.#awake();
    const it = thing ?? await this.look(x, y);
    if (it.copy) it.sources = [...await this.#larger(it).catch(() => []), ...it.sources];
    const until = Date.now() + PATIENCE;
    let best = null;
    for (const url of it.sources) {
      const left = until - Date.now();
      if (left < 200) break;
      const bytes = await Promise.race([this.#fetch(url), new Promise((no) => setTimeout(no, left, null).unref())]).catch(() => null);
      const type = bytes && sniff(bytes);
      if (!type || (type === 'glb') !== (it.kind === 'model')) continue;
      if (!best || bytes.length > best.bytes.length) best = { bytes, type, from: 'original' };
      // The first is the original where a page names one, and any other is a copy of it.
      if (bytes.length > 60_000) break;
    }
    if (!best && it.kind === 'model') throw new BrowserFault('That model could not be fetched.');
    // One of `pictures` may be out of view, but its small copy is at hand.
    if (!best && it.bytes) best = { bytes: it.bytes, type: it.type, from: 'copy' };
    return { ...it, ...(best ?? await this.#clip(it.rect ?? around(x, y))) };
  }

  async #fetch(url) {
    if (url.startsWith('data:')) {
      const m = /^data:[^,]*?(;base64)?,(.*)$/s.exec(url);
      return m && Buffer.from(m[1] ? m[2] : decodeURIComponent(m[2]), m[1] ? 'base64' : 'latin1');
    }
    if (!/^https?:/.test(url)) return null;
    const { resource } = await this.#do('Network.loadNetworkResource', { frameId: this.#frame, url, options: { disableCache: false, includeCredentials: true } });
    if (!resource.success || !resource.stream) return null;
    const parts = [];
    let size = 0;
    try {
      for (let eof = false; !eof;) {
        const r = await this.#do('IO.read', { handle: resource.stream, size: 1 << 20 });
        const part = Buffer.from(r.data, r.base64Encoded ? 'base64' : 'utf8');
        parts.push(part);
        eof = r.eof;
        if ((size += part.length) > LARGEST_FILE) return null;
      }
    } finally { this.#do('IO.close', { handle: resource.stream }).catch(() => {}); }
    return Buffer.concat(parts);
  }

  /** The screen itself, for what has no file: a drawing, a canvas, or any piece of the page. */
  async #clip({ x, y, w, h }) {
    const { cssVisualViewport: v } = await this.#do('Page.getLayoutMetrics');
    const { data } = await this.#do('Page.captureScreenshot', { format: 'png', clip: { x: v.pageX + x, y: v.pageY + y, width: Math.max(w, 8), height: Math.max(h, 8), scale: Math.min(3, Math.max(1, 1000 / Math.max(w, h))) } });
    return { bytes: Buffer.from(data, 'base64'), type: 'png', from: 'screen' };
  }

  /** A JPEG of a part of what is shown, or of all of it, in base64. */
  async see(rect) {
    this.#awake();
    const { x, y, w, h } = rect ?? { x: 0, y: 0, w: WIDTH, h: HEIGHT };
    const { cssVisualViewport: v } = await this.#do('Page.getLayoutMetrics');
    const { data } = await this.#do('Page.captureScreenshot', { format: 'jpeg', quality: 80, clip: { x: v.pageX + x, y: v.pageY + y, width: Math.max(w, 8), height: Math.max(h, 8), scale: Math.min(2, Math.max(0.5, 1000 / Math.max(w, h))) } });
    return data;
  }

  // ── The end ──

  #over(chrome, why) {
    if (this.#chrome !== chrome) return;
    this.#chrome = null;
    this.#guard?.close();
    this.#guard = this.#world = this.#windowId = null;
    this.#frames = this.#down = false;
    this.#queue.length = 0;
    clearTimeout(this.#idle);
    clearInterval(this.#reading);
    this.page = { address: '', title: '', loading: false, back: false, forward: false, typing: false };
    this.emit('closed', why);
  }

  /** Resolves when its process has gone and its profile is free, whoever closed it. */
  async close(why = 'asked') {
    const chrome = this.#chrome;
    this.#closes++;
    if (chrome) {
      this.#over(chrome, why);
      const gone = this.#closing = chrome.close().finally(() => { if (this.#closing === gone) this.#closing = null; });
    } else { this.#guard?.close(); this.#guard = null; }
    await this.#closing;
  }
}

const around = (x, y) => {
  const w = 420, h = 420;
  return { x: Math.min(Math.max(x - w / 2, 0), WIDTH - w), y: Math.min(Math.max(y - h / 2, 0), HEIGHT - h), w, h };
};
