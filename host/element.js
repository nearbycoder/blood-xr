// <blood-xr src="game.wasm">: an experience on a page. See docs/EMBED.md.
//
// The player itself is imported when an experience first starts, so a page of posters stays light.
import { listAsked, onWorldPage, ownWorldIn } from './navigate.js';
import { supportedModes } from './xr/session.js';

const MODES = { vr: 'immersive-vr', ar: 'immersive-ar' };
const NAMES = { vr: 'VR', ar: 'AR' };

const STYLE = `
:host {
  display: block; position: relative; overflow: hidden; isolation: isolate;
  background: var(--bxr-background, #14161a); color: #fff; color-scheme: dark;
  font: 500 16px/1.4 var(--bxr-font, system-ui, sans-serif); -webkit-tap-highlight-color: transparent;
}
:host([hidden]) { display: none; }
:host([data-filled]) {
  position: fixed !important; inset: 0 !important; width: auto !important; height: auto !important;
  max-width: none !important; max-height: none !important; margin: 0 !important; border-radius: 0 !important;
  aspect-ratio: auto !important; z-index: 2147483647 !important;
}
[hidden] { display: none !important; }
/* The usual shape, for a page that gives none. On the host itself, a height would then decide the width. */
.stage { aspect-ratio: 16 / 9; }
canvas, .poster { position: absolute; inset: 0; width: 100%; height: 100%; display: block; border-radius: inherit; }
/* Moving the focus here from a script counts as visible even after a click, so the last input decides. */
canvas:focus-visible { outline: none; }
:host([data-keys]) canvas:focus-visible { outline: 3px solid #fff; outline-offset: -6px; }
.poster { object-fit: cover; transition: opacity 0.4s; pointer-events: none; }
.poster.gone { opacity: 0; }
.bar {
  position: absolute; left: 0; right: 0; bottom: var(--bxr-gap, 24px); padding: 0 var(--bxr-gap, 24px);
  display: flex; flex-wrap: wrap; gap: 12px; justify-content: center; pointer-events: none;
}
.bar > * { pointer-events: auto; }
button {
  font: inherit; font-weight: 600; min-height: 48px; padding: 0 24px; border: 0; cursor: pointer;
  border-radius: var(--bxr-radius, 8px); background: var(--bxr-accent, #b3121d); color: var(--bxr-on-accent, #fff);
}
button:disabled { cursor: default; opacity: 0.7; }
button.second, button.quiet { background: rgb(20 22 26 / 0.72); color: #fff; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.25); }
button:is(:focus-visible, .quiet:focus-visible) { outline: 3px solid #fff; outline-offset: 2px; box-shadow: 0 0 0 2px #000; }
/* Everything of the page's own is in this corner. The others are the experience's: games put a pause there. */
.corner { position: absolute; top: 12px; right: 12px; display: flex; gap: 8px; }
.corner button { min-height: 44px; width: 44px; padding: 0; display: grid; place-items: center; opacity: 0.8; }
.corner button:is(:hover, :focus-visible) { opacity: 1; }
.site {
  min-height: 44px; padding: 0 18px 0 12px; box-sizing: border-box; display: flex; align-items: center; gap: 8px;
  border-radius: var(--bxr-radius, 8px); background: rgb(20 22 26 / 0.72); box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.25);
  color: #fff; font-weight: 600; text-decoration: none;
}
/* What there is to change things with takes most of the top. */
:host([data-editing]) .site { display: none; }
@media (max-width: 640px) { .site { padding: 0 12px; } .site span { display: none; } }
.site:hover { background: rgb(20 22 26 / 0.9); }
.site:focus-visible { outline: 3px solid #fff; outline-offset: 2px; box-shadow: 0 0 0 2px #000; }
svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.loading, .message {
  position: absolute; left: 50%; top: 50%; translate: -50% -50%; box-sizing: border-box; border-radius: var(--bxr-radius, 8px);
  background: rgb(20 22 26 / 0.86); padding: 12px 18px;
}
/* A wait too short to notice shouldn't be announced. */
.loading { display: flex; align-items: center; gap: 12px; animation: appear 0.2s 0.4s backwards; }
.loading::before {
  content: ''; width: 16px; height: 16px; border-radius: 50%; border: 2px solid rgb(255 255 255 / 0.3);
  border-top-color: #fff; box-sizing: border-box; animation: turn 0.9s linear infinite;
}
/* On a small screen the tools for changing things take the bottom of it. */
@media (max-width: 640px) { :host([data-editing]) .bar { display: none; } }
/* On a phone, one row of them would reach a game's pause in the other corner. */
@media (max-width: 640px) { .corner { flex-wrap: wrap; justify-content: flex-end; max-width: 148px; } }
.message { width: max-content; max-width: min(calc(100% - 32px), 420px); padding: 20px; text-align: center; text-wrap: pretty; }
.message p { margin: 0 0 16px; }
@keyframes appear { from { opacity: 0; } }
@keyframes turn { to { rotate: 1turn; } }
@media (prefers-reduced-motion: reduce) {
  .poster { transition: none; }
  .loading::before { display: none; }
}
`;

// The canvas has a parent of its own, because the Immersive Web Emulator borrows it during a session
// and can only give it back to an element.
const MARKUP = `
<div class="stage"></div>
<img class="poster" part="poster" alt="" decoding="async" hidden>
<div class="bar" part="bar">
  <button part="button start" class="start" hidden>Start</button>
  <button part="button enter enter-vr" class="enter" data-mode="vr" hidden></button>
  <button part="button enter enter-ar" class="enter" data-mode="ar" hidden></button>
  <button part="button leave" class="leave quiet" hidden>Leave the headset</button>
</div>
<div class="corner">
  <a class="site" part="site" aria-label="Blood XR" title="Back to all of Blood XR" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 5l-7 7 7 7"/></svg><span>Blood XR</span></a>
  <button part="worlds" class="worlds quiet" aria-haspopup="dialog" aria-label="Your worlds" title="Your worlds" hidden>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM16.5 13v6M13.5 16h6"/></svg>
  </button>
  <button part="change" class="change quiet" aria-pressed="false" aria-label="Change things" title="Change things" hidden>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4L16 5l3 3L8 19zM13.5 7.5l3 3"/></svg>
  </button>
  <button part="settings" class="settings quiet" aria-haspopup="dialog" aria-label="Settings" title="Settings">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/></svg>
  </button>
  <button part="fill" class="fill quiet" aria-pressed="false">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>
  </button>
</div>
<div class="loading" part="loading" role="status" hidden>Loading…</div>
<div class="message" part="message" role="alert" hidden><p></p><button part="button dismiss"></button></div>
`;

let sheet = null;
const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

// A browser that keeps people in their headset from page to page says so here, soon after loading.
let granted = null;
globalThis.navigator?.xr?.addEventListener?.('sessiongranted', (event) => {
  granted = event.session?.mode ?? MODES.vr;
  document.querySelector('blood-xr[src]')?.start?.();
});

/**
 * Where to go back to from a page that is one of this site's own worlds, in `demos/<name>/` beside this
 * folder. Null on any other page, and in a frame, where the page around it says where it belongs.
 */
function siteOf() {
  const site = new URL('..', import.meta.url).href;
  const worlds = `${site}demos/`;
  return self === top && location.href.startsWith(worlds) && location.href.length > worlds.length ? site : null;
}

/**
 * Events: `ready`, `enter` (`detail.mode`), `leave` and `error` (`detail.error`, `.code`, `.message`
 * and `.fatal`, which says whether the experience has stopped). None of them bubble.
 */
export class BloodXR extends HTMLElement {
  static observedAttributes = ['src', 'poster', 'modes', 'activate', 'aria-label', 'offline', 'menu', 'home'];

  /** The running app from host/run.js, or null. */
  app = null;
  /** The same while its experience is still loading, when the headset can be entered already. */
  #early = null;
  #opened = null;
  /** 'idle', 'loading', 'running' or 'failed'. */
  state = 'idle';
  #parts = {};
  #canvas = null;
  #turn = 0;
  #starting = null;
  #entering = null;
  #device = { vr: false, ar: false };
  #seen = null;
  // Set by `stop()` and by failures: from then on, only a person starts it again.
  #resting = false;
  #webgl = false;
  #retry = null;
  #page = null;
  #choices = null;

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open', delegatesFocus: false });
    root.innerHTML = MARKUP;
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(STYLE);
    }
    root.adoptedStyleSheets = [sheet];
    const one = (selector) => root.querySelector(selector);
    this.#parts = {
      stage: one('.stage'), poster: one('.poster'), start: one('.start'), enter: [...root.querySelectorAll('.enter')], leave: one('.leave'),
      bar: one('.bar'), fill: one('.fill'), change: one('.change'), worlds: one('.worlds'), settings: one('.settings'), site: one('.site'),
      loading: one('.loading'), message: one('.message'), text: one('.message p'), dismiss: one('.message button'),
    };
    const { start, enter, leave, fill, change, worlds, dismiss, settings, site } = this.#parts;
    const back = siteOf();
    site.hidden = !back;
    if (back) site.href = back;
    settings.onclick = () => this.#choose();
    start.onclick = () => this.#startByHand();
    for (const button of enter) button.onclick = () => this.enter(button.dataset.mode).catch(() => {});
    leave.onclick = () => (this.app ?? this.#early)?.leave();
    fill.onclick = () => this.#toggleFill();
    change.onclick = () => {
      this.app?.edit(!this.app.editing).catch((error) => console.warn('[blood-xr]', error));
      this.#canvas?.focus({ preventScroll: true });
    };
    worlds.onclick = () => this.app?.showWorlds();
    dismiss.onclick = () => this.#retry();
    // Fetch the player when someone is about to press, so that the press feels quick.
    this.addEventListener('pointerenter', () => this.#wantsPress() && player(), { once: true });
  }

  connectedCallback() {
    if (this.#page) return; // moved within the page
    this.#page = new AbortController();
    const { signal } = this.#page;
    document.addEventListener('fullscreenchange', () => this.#showFill(), { signal });
    // On the window, because the key that brings the focus in is pressed outside. Only Tab counts: other
    // keys are for playing.
    addEventListener('keydown', ({ key }) => { if (key === 'Tab') this.toggleAttribute('data-keys', true); }, { signal, capture: true });
    addEventListener('pointerdown', () => this.toggleAttribute('data-keys', false), { signal, capture: true });
    this.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.hasAttribute('data-filled')) this.#toggleFill();
    }, { signal });
    addEventListener('hashchange', () => { if (this.app && listAsked(this.app)) this.app.showWorlds(); }, { signal });
    // A page's own link to them, kept out of the browser's history: nobody goes anywhere.
    document.addEventListener('click', (e) => {
      if (!this.app || !onWorldPage() || !e.target.closest?.('a[href="#worlds"]')) return;
      e.preventDefault();
      this.app.showWorlds();
    }, { signal });
    navigator.xr?.addEventListener?.('devicechange', () => this.#detect(), { signal });
    this.#seen = new IntersectionObserver((entries) => {
      if (entries.at(-1).isIntersecting && !this.#wantsPress()) this.start();
    }, { rootMargin: '25%' });
    this.#render();
    this.#detect();
    this.#watch();
    if (granted && this.src) this.start();
  }

  disconnectedCallback() {
    // A page that moves an element takes it out and puts it back at once.
    queueMicrotask(() => {
      if (this.isConnected || !this.#page) return;
      this.#page.abort();
      this.#page = null;
      this.#seen.disconnect();
      this.stop();
      this.#resting = false;
    });
  }

  /** Lets `moveBefore` move a running experience, headset session and all. */
  connectedMoveCallback() {}

  attributeChangedCallback(name, before, value) {
    if (before === value) return;
    const { poster } = this.#parts;
    if (name === 'poster') {
      poster.hidden = !value;
      if (value) poster.src = new URL(value, document.baseURI).href;
      else poster.removeAttribute('src');
    } else if (name === 'offline') {
      if (value !== null) import('./pwa/register.js').then(({ installOffline }) => installOffline(value || undefined));
    } else if (name === 'src' && this.#page) {
      this.#changeSource();
    } else if (name === 'activate' && this.#page) {
      this.#watch();
    }
    if (name === 'home' && this.app) this.app.home = value;
    if (this.#page) this.#render();
  }

  get src() { return this.getAttribute('src'); }
  set src(value) { this.setAttribute('src', value); }

  /** What the experience's own files and links are relative to. */
  get #base() { return new URL(this.getAttribute('base') ?? '', document.baseURI).href; }

  /** Whether people get the menu, in a headset and here. `menu="off"` is for a page with settings of its own. */
  get #hasMenu() { return this.getAttribute('menu') !== 'off'; }

  async #choose() {
    if (!this.#choices) {
      const { createChoices } = await import('./choices.js');
      this.#choices ??= createChoices(this.shadowRoot);
    }
    if (!this.#choices.open) this.#choices.showModal();
  }

  // ── Starting and stopping ────────────────────────────────────────────────────────────────────

  /** Starts the experience, if it isn't running. Resolves to the app, or null if it failed or was stopped. */
  start() {
    this.#resting = false;
    if (this.app && this.state !== 'failed') {
      this.#takeUp();
      return Promise.resolve(this.app);
    }
    this.#starting ??= this.#load().finally(() => { this.#starting = null; });
    return this.#starting;
  }

  /**
   * Ends the experience and any headset session, and gives the browser its WebGL context back. The
   * poster returns, with a button to start again.
   */
  async stop() {
    this.#turn++;
    this.#starting = null;
    this.#resting = true;
    const app = this.app ?? this.#early;
    this.app = this.#early = null;
    this.#hideMessage();
    this.#setState('idle');
    await this.#discard(app);
  }

  async #discard(app) {
    const canvas = this.#canvas;
    this.#canvas = null;
    this.#parts.poster.classList.remove('gone');
    if (canvas) canvas.hidden = true;
    await app?.dispose();
    canvas?.remove();
  }

  async #load() {
    const turn = ++this.#turn;
    const overtaken = () => turn !== this.#turn;
    const { src } = this;
    this.#hideMessage();
    // Not awaited: letting go of a failed one shouldn't hold up the next.
    const old = this.app ?? this.#early;
    this.app = this.#early = null;
    if (old || this.#canvas) this.#discard(old);
    if (!src) return null;
    this.#setState('loading');
    const canvas = document.createElement('canvas');
    canvas.setAttribute('part', 'canvas');
    canvas.setAttribute('role', 'application');
    this.#canvas = canvas;
    this.#label();
    this.#parts.stage.append(canvas);
    try {
      const { run } = await player();
      if (overtaken()) return null;
      let shown = false;
      const app = await run(canvas, new URL(src, document.baseURI).href, {
        renderer: this.#webgl ? 'webgl2' : this.getAttribute('renderer') ?? 'webgl2',
        font: this.getAttribute('font') ?? undefined,
        base: this.#base,
        world: onWorldPage() ? ownWorldIn(location) : null,
        home: this.getAttribute('home'),
        menu: this.#hasMenu,
        controls: { twoHands: this.getAttribute('fingers') === 'two', dragLooks: this.getAttribute('drag') === 'look' },
        onOpening: (app) => {
          if (overtaken()) return;
          this.#early = app;
          this.#opened?.(app);
          if (granted === MODES.vr) this.#takeUp();
        },
        // With the live server, the first picture can come before `run` is done and `app` is set.
        onStart: () => { shown = true; if (!overtaken() && this.app) this.#showing(); },
        onLeave: () => !overtaken() && this.#left(),
        onError: (error) => !overtaken() && this.#failed(error),
      });
      if (overtaken()) {
        app.dispose();
        return null;
      }
      this.app = app;
      this.#early = null;
      app.addEventListener('edit', () => !overtaken() && this.#render());
      app.addEventListener('world', () => !overtaken() && this.#render());
      if (app.world) document.title = app.world.name;
      this.#setState('running');
      if (shown) this.#showing();
      // The source may have changed while the first one loaded.
      if (src !== this.src) this.#changeSource();
      this.#takeUp();
      return app;
    } catch (error) {
      if (!overtaken()) {
        this.#early = null;
        this.#failed(error);
      }
      return null;
    }
  }

  /** Goes on with the session the last page was in, if there is one. */
  #takeUp() {
    if (!granted) return;
    const mode = granted;
    granted = null;
    this.#enter(mode).catch(() => {});
  }

  async #startByHand() {
    const app = await this.start();
    app?.enableAudio();
    // The button that had the focus is gone.
    if (app && this.#canvas && !this.shadowRoot.activeElement) this.#canvas.focus({ preventScroll: true });
  }

  #changeSource() {
    if (this.#starting && !this.app) return; // `#load` looks again when it is done
    if (!this.app || this.state === 'failed') {
      if (this.state === 'failed') this.start();
      else this.#watch();
      return;
    }
    if (this.src) this.app.open(new URL(this.src, document.baseURI).href, { base: this.#base, home: this.getAttribute('home') }).catch((error) => this.#report(error, false));
    else this.stop();
  }

  /** Waits to be scrolled into view, unless a press is needed. */
  #watch() {
    this.#seen.unobserve(this);
    if (!this.#wantsPress() && !this.app) this.#seen.observe(this);
  }

  /** Whether only a person may start it: when the page says so, or they prefer things to keep still. */
  #wantsPress() {
    return this.#resting || this.getAttribute('activate') === 'click' || Boolean(still?.matches);
  }

  // ── Headset ──────────────────────────────────────────────────────────────────────────────────

  async #detect() {
    this.#device = await supportedModes();
    this.#render();
  }

  /** The modes to offer, the page's favourite first. */
  #offered() {
    const asked = (this.getAttribute('modes') ?? 'vr ar').toLowerCase().split(/[\s,]+/);
    return asked.filter((name, i) => MODES[name] && this.#device[name] && asked.indexOf(name) === i
      && (!this.app?.x || this.app.x.supports(MODES[name])));
  }

  /** Enters 'vr' or 'ar'. Call it from a click. Rejects, after telling the person, if it can't. */
  enter(mode = 'vr') {
    return this.#enter(MODES[mode] ?? mode);
  }

  #enter(mode) {
    this.#entering ??= this.#open(mode).finally(() => {
      this.#entering = null;
      this.#render();
    });
    this.#render();
    return this.#entering;
  }

  async #open(mode) {
    this.#hideMessage();
    const waited = !this.app || this.state === 'failed';
    const app = waited ? await this.#startFor(mode) : this.app;
    if (!app) throw new Error('The experience did not start.');
    try {
      await this.#request(mode, app);
    } catch (error) {
      // The press ran out while the experience loaded. It is ready now, so the button will work.
      // And if the page stopped the experience meanwhile, there is nothing to explain.
      if ((this.app ?? this.#early) && !(waited && error.code === 'gesture')) this.#report(error, false);
      throw error;
    }
    this.#render();
    this.dispatchEvent(new CustomEvent('enter', { detail: { mode } }));
  }

  /** The app, as soon as it can go into the headset. For VR that is before its experience has loaded. */
  #startFor(mode) {
    const opened = new Promise((done) => { this.#opened = done; });
    if (this.#early) this.#opened(this.#early);
    const started = this.start();
    return mode === MODES.vr ? Promise.race([opened, started]) : started;
  }

  async #request(mode, app) {
    try {
      await app.enter(mode);
    } catch (error) {
      if (error.code !== 'renderer' || this.#webgl) throw error;
      // This headset can't show WebGPU, and a canvas can't change its mind.
      this.#webgl = true;
      await this.stop();
      if (!(await this.start())) throw error;
      await this.app.enter(mode);
    }
  }

  #left() {
    this.#render();
    if (this.state === 'running') this.#canvas?.focus({ preventScroll: true });
    this.dispatchEvent(new CustomEvent('leave'));
  }

  // ── What the person sees ─────────────────────────────────────────────────────────────────────

  #showing() {
    this.#parts.poster.classList.add('gone');
    this.#parts.loading.hidden = true;
    if (listAsked(this.app)) this.app.showWorlds();
    this.dispatchEvent(new CustomEvent('ready'));
  }

  #failed(error) {
    this.#resting = true;
    this.#setState('failed');
    this.#parts.poster.classList.remove('gone');
    this.#report(error, true);
  }

  #report(error, fatal) {
    const { message, text, dismiss } = this.#parts;
    text.textContent = explain(error);
    dismiss.textContent = fatal ? 'Start again' : 'Close';
    this.#retry = fatal ? () => this.#startByHand() : () => {
      this.#hideMessage();
      this.#canvas?.focus({ preventScroll: true });
    };
    message.hidden = false;
    this.#render();
    const detail = { error, code: error.code ?? 'stopped', message: text.textContent, fatal };
    this.dispatchEvent(new CustomEvent('error', { detail }));
    // A page's developer wants the cause, which the person has no use for.
    console.warn('[blood-xr]', error.cause ?? error);
  }

  #hideMessage() {
    this.#parts.message.hidden = true;
  }

  #setState(state) {
    this.state = state;
    this.#render();
  }

  #render() {
    const { start, enter, leave, bar, change, loading, message } = this.#parts;
    const { state } = this;
    const inside = Boolean((this.app ?? this.#early)?.xr);
    const offered = this.#offered();
    const failed = state === 'failed';
    start.hidden = !(state === 'idle' && this.#wantsPress() && this.src) || this.#entering !== null;
    // In a headset's browser, going in is the main thing to do.
    start.classList.toggle('second', offered.length > 0);
    leave.hidden = !inside;
    for (const button of enter) {
      const name = button.dataset.mode;
      const place = offered.indexOf(name);
      button.hidden = place < 0 || inside || failed || !this.src;
      button.style.order = place;
      button.classList.toggle('second', place > 0);
      button.disabled = this.#entering !== null;
      button.textContent = this.#entering && place === 0 ? 'Opening…' : `Enter ${NAMES[name]}`;
    }
    bar.hidden = failed;
    this.#parts.settings.hidden = state !== 'running' || !this.#hasMenu;
    this.#showFill();
    loading.hidden = state !== 'loading' || !message.hidden;
    const editing = Boolean(this.app?.editing);
    change.hidden = state !== 'running' || inside;
    change.setAttribute('aria-pressed', editing);
    // Elsewhere there is no page to go to for one, and a page of several has a place for them of its own.
    this.#parts.worlds.hidden = change.hidden || !onWorldPage();
    this.toggleAttribute('data-editing', editing && !inside);
    this.toggleAttribute('data-running', state === 'running');
    this.#label();
  }

  #label() {
    const { world } = this.app ?? {};
    const name = world ? [world.name, world.card.about].filter(Boolean).join('. ') : this.getAttribute('aria-label') ?? 'Interactive 3D scene';
    this.#canvas?.setAttribute('aria-label', name);
    this.#parts.start.setAttribute('aria-label', `Start: ${name}`);
  }

  async #toggleFill() {
    const root = this.shadowRoot;
    if (this.hasAttribute('data-filled')) this.removeAttribute('data-filled');
    else if (this.getRootNode().fullscreenElement === this) await document.exitFullscreen();
    else {
      // iPhones only allow it for video, and a frame may not have permission.
      try {
        await this.requestFullscreen({ navigationUI: 'hide' });
      } catch {
        this.toggleAttribute('data-filled', true);
      }
    }
    this.#showFill();
    if (root.activeElement === this.#parts.fill && this.#canvas) this.#canvas.focus({ preventScroll: true });
  }

  #showFill() {
    const { fill } = this.#parts;
    const filled = this.getRootNode().fullscreenElement === this || this.hasAttribute('data-filled');
    fill.hidden = this.state !== 'running' && !filled;
    fill.setAttribute('aria-pressed', filled);
    fill.setAttribute('aria-label', 'Fill the screen');
    fill.title = filled ? 'Leave full screen' : 'Fill the screen';
    fill.querySelector('path').setAttribute('d', filled
      ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5');
  }
}

const player = () => import('./run.js');

/** What went wrong, in words for whoever is looking at the page. */
function explain(error) {
  if (error.name === 'SessionError' || error.name === 'ExperienceError') return error.message;
  if (error instanceof WebAssembly.RuntimeError) return 'The experience stopped because of a mistake in it.';
  return 'The experience stopped unexpectedly.';
}

if (!customElements.get('blood-xr')) customElements.define('blood-xr', BloodXR);
