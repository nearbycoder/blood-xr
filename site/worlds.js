// The playable worlds. Each runs in a <blood-xr> of its own, and no more than two run at once: every
// one costs a graphics context, and they share one chip with the blood.
import './element.js';

export const still = matchMedia('(prefers-reduced-motion: reduce)');
const coarse = matchMedia('(pointer: coarse)');
const AT_ONCE = 2;
/** How long something has to stay in the middle of the window before it wakes. */
const DWELL = 350;

class World {
  constructor(box) {
    this.box = box;
    this.view = box.querySelector('blood-xr');
    this.note = box.querySelector('[data-note]');
    this.opened = false;
    this.used = 0;
    this.view.addEventListener('ready', () => { box.dataset.live = ''; });
    // It says itself what went wrong, so the picture has to make way.
    this.view.addEventListener('error', (e) => { if (e.detail?.fatal !== false) box.dataset.live = ''; });
  }

  get running() { return this.view.state === 'running' || this.view.state === 'loading'; }
  get inHeadset() { return Boolean(this.view.app?.xr); }

  async start() {
    this.used = performance.now();
    try { await this.view.start(); } catch { /* It has said so itself. */ }
  }

  async stop() {
    if (!this.running || this.inHeadset) return;
    delete this.box.dataset.live;
    await this.view.stop();
  }

  tell(text) { if (this.note) this.note.textContent = text; }

  /** Has to be called straight from a press. */
  async enter(mode) {
    this.used = performance.now();
    try {
      await this.view.enter(mode);
      this.tell('');
    } catch (error) {
      // A browser opens a headset only soon after a press, and loading can take longer than that.
      if (error.code === 'gesture') this.tell('It’s ready now. Press once more.');
    }
  }
}

/** The artery behind the front page. Scrolling carries you along it. */
export class Stage extends World {
  #centre = null;
  #far = 0;
  #at = 0;

  constructor(box) {
    super(box);
    const { path } = box.dataset;
    if (path) import(new URL(path, document.baseURI).href).then((m) => { this.#centre = m.centre; this.#far = m.FARTHEST; }, () => {});
    // A focused canvas keeps the wheel for itself, and here the wheel is how you travel.
    this.view.addEventListener('focusin', () => (this.view.shadowRoot?.activeElement ?? document.activeElement)?.blur());
  }

  /** `along` is 0 at the start and 1 at the heart. */
  travel(along, dt) {
    const { app } = this.view;
    if (!app?.controls || !this.#centre || app.xr) return;
    app.controls.speed = 0;
    this.#at += (along * this.#far - this.#at) * (1 - Math.exp(-dt * 5));
    app.controls.place(...this.#centre(this.#at));
  }
}

export class Gallery {
  worlds = [];
  open = null;
  #due = null;
  #timer = 0;
  #over = null;

  /** `cover(x, y, change)` hides the page behind something, runs `change`, and shows it again. */
  constructor(boxes, { stage, cover }) {
    this.stage = stage;
    this.cover = cover;
    for (const box of boxes) {
      const world = new World(box);
      this.worlds.push(world);
      const chamber = box.querySelector('.chamber');
      chamber.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') { this.#over = world; this.look(); } });
      chamber.addEventListener('pointerleave', () => { if (this.#over === world) this.#over = null; });
      // Of worlds side by side only one is in the middle, so keys can choose between them as a pointer does.
      box.addEventListener('focusin', () => { if (!still.matches) { this.#over = world; this.look(); } });
      box.addEventListener('focusout', () => { if (this.#over === world) this.#over = null; });
      box.querySelector('.chamber > button')?.addEventListener('click', (e) => this.show(world, e));
      for (const b of box.querySelectorAll('[data-open]')) b.addEventListener('click', (e) => this.show(world, e));
      for (const b of box.querySelectorAll('[data-shut]')) b.addEventListener('click', (e) => this.hide(e));
      for (const b of box.querySelectorAll('[data-enter]')) b.addEventListener('click', () => { this.#only(world); world.enter(b.dataset.enter); });
      world.view.addEventListener('enter', () => this.#only(world));
    }
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.open && !document.pointerLockElement) this.hide(); });
    addEventListener('popstate', () => { if (this.open) this.#swap(null); });
  }

  /** Wakes what the visitor is looking at, and lets the rest sleep. Call it when the page moves. */
  look() {
    if (this.open) return;
    const h = innerHeight;
    let best = null, least = h * 0.42;
    for (const world of this.worlds) {
      const { top, bottom } = world.box.querySelector('.chamber').getBoundingClientRect();
      world.away = bottom < -40 || top > h + 40;
      const off = Math.abs((top + bottom) / 2 - h / 2);
      if (off < least) [best, least] = [world, off];
      if (world.away) {
        world.stop();
        if (this.#over === world) this.#over = null;
      }
    }
    const want = this.#over ?? (still.matches || navigator.connection?.saveData || document.documentElement.classList.contains('tired') ? null : best);
    if (want === this.#due) return;
    this.#due = want;
    clearTimeout(this.#timer);
    if (want && !want.running) this.#timer = setTimeout(() => { this.#make(want); want.start(); }, this.#over ? 90 : DWELL);
  }

  /** Makes room for one more. */
  #make(world) {
    const running = [this.stage, ...this.worlds].filter((w) => w && w !== world && w.running).sort((a, b) => a.used - b.used);
    while (running.length >= AT_ONCE) running.shift().stop();
  }

  #only(world) {
    for (const other of [this.stage, ...this.worlds]) if (other && other !== world) other.stop();
  }

  show(world, event) {
    if (this.open) return;
    history.pushState({ world: world.box.id }, '', `#${world.box.id}`);
    const [x, y] = from(event, world.box);
    this.cover(x, y, async () => {
      this.#only(world);
      this.#swap(world);
      // Not for ever: the element shows how far it has got.
      await Promise.race([world.start(), new Promise((done) => setTimeout(done, 1600))]);
      (world.view.shadowRoot ?? world.view).querySelector('canvas')?.focus({ preventScroll: true });
    });
  }

  hide(event) {
    const [x, y] = from(event, this.open.box);
    this.cover(x, y, () => { history.back(); return new Promise((done) => addEventListener('popstate', () => done(), { once: true })); });
  }

  #swap(world) {
    const last = this.open;
    this.open = world;
    for (const w of [last, world]) w?.box.toggleAttribute('data-open', w === world);
    document.documentElement.classList.toggle('inside', Boolean(world));
    // Everything else is out of reach while one world fills the window.
    for (const e of document.querySelectorAll('header, footer, main > *, #worlds > section')) e.inert = Boolean(world) && !e.contains(world.box);
    for (const w of this.worlds) if (w !== world) w.box.inert = Boolean(world);
    if (last) {
      last.box.querySelector('[data-open]')?.focus({ preventScroll: true });
      this.#due = null;
      this.look();
    }
    dispatchEvent(new Event('swap'));
  }
}

function from(event, box) {
  if (event?.clientX) return [event.clientX, event.clientY];
  const r = (event?.currentTarget ?? box).getBoundingClientRect();
  return [r.x + r.width / 2, Math.min(innerHeight, Math.max(0, r.y + r.height / 2))];
}

/** A page that is touched must still scroll, so a world on it takes no touches until it is opened. */
document.documentElement.classList.toggle('touch', coarse.matches);

const can = (mode) => navigator.xr?.isSessionSupported(mode).catch(() => false) ?? false;
Promise.all([can('immersive-vr'), can('immersive-ar')]).then(([vr, ar]) => {
  document.documentElement.classList.toggle('can-vr', vr);
  document.documentElement.classList.toggle('can-ar', ar);
});
