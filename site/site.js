// Runs the worlds on the page: opens and shuts their eyes, and offers the headset when there is one.
import './element.js';
import { Eye, still } from './eye.js';

const HEADER = 72;
const worlds = [];

/** The front page's eye sits high, above the words; the others fill their box. */
const frames = {
  front(w, h, wide, box) {
    // Never over the words, however large someone has set their text.
    const low = Math.min(h * (w < 700 ? 0.55 : 0.66), box.querySelector('.words').offsetTop - 10);
    return { top: HEADER - wide * 26, bottom: low + wide * h * 0.015 };
  },
  band: (w, h, wide) => ({ top: h * 0.05 * (1 - wide), bottom: h * (0.95 + 0.05 * wide) }),
};

class World {
  constructor(box) {
    this.box = box;
    this.view = box.querySelector('blood-xr');
    this.note = box.querySelector('[data-note]');
    box.toggleAttribute('data-no-ar', !this.view.getAttribute('modes').includes('ar'));
    this.eye = new Eye(box, frames[box.dataset.eye] ?? frames.band);
    this.view.addEventListener('ready', () => {
      box.dataset.live = '';
      if (this.view.app?.xr) return;
      this.eye.blink(() => this.show());
    });
    // The element explains what went wrong, in place of the picture.
    this.view.addEventListener('error', () => { box.dataset.shown = ''; });
    if (this.view.getAttribute('activate') === 'click') {
      this.view.addEventListener('click', () => { if (!this.view.app) this.play(); });
    }
    this.view.addEventListener('enter', () => quiet(this));
    // The canvas takes focus when it is pressed, and by Tab.
    this.view.addEventListener('focusin', () => { quiet(this); this.eye.widen(true); });
    this.view.addEventListener('focusout', () => this.eye.widen(false));
  }

  /** Swaps the picture for the world behind it, while the lids are shut. */
  async show() { this.box.dataset.shown = ''; }

  /** Starts it, and hands it the keyboard. */
  async play() {
    quiet(this);
    this.box.scrollIntoView({ block: 'center', behavior: still.matches ? 'auto' : 'smooth' });
    await this.view.start();
    const inside = this.view.shadowRoot ?? this.view;
    inside.querySelector('canvas')?.focus({ preventScroll: true });
  }

  tell(text) { if (this.note) this.note.textContent = text; }

  async enter(mode) {
    quiet(this);
    try {
      await this.view.enter(mode);
      this.tell('');
    } catch (error) {
      // A browser only opens a headset soon after a press, and loading can take longer than that.
      if (error.code === 'gesture') this.tell('It’s ready now. Press once more.');
    }
  }

  /** Blinks, and is somewhere else. A headset session carries on. */
  async change({ go, modes, base }) {
    const whole = (url) => new URL(url, document.baseURI).href;
    const { app } = this.view;
    if (app) await this.eye.blink(() => app.open(whole(go), { base: whole(base) }));
    else {
      this.view.setAttribute('base', base);
      this.view.setAttribute('src', go);
    }
    this.view.setAttribute('modes', modes);
    this.box.toggleAttribute('data-no-ar', !modes.includes('ar'));
  }
}

/** Only one world runs at a time. */
function quiet(except) {
  for (const world of worlds) {
    if (world === except || !world.view.app || world.view.app.xr) continue;
    world.view.stop();
    delete world.box.dataset.live;
    delete world.box.dataset.shown;
    world.eye.widen(false);
  }
}

for (const box of document.querySelectorAll('[data-eye]')) worlds.push(new World(box));

/** The world a button belongs to: the one it stands with, or the one on the front page. */
function worldOf(button) {
  const box = button.closest('[data-world]')?.querySelector('[data-eye]');
  return worlds.find((w) => w.box === box) ?? worlds[0];
}

for (const button of document.querySelectorAll('[data-enter]')) {
  button.addEventListener('click', () => worldOf(button).enter(button.dataset.enter.replace('immersive-', '')));
}
for (const button of document.querySelectorAll('[data-start]')) {
  button.addEventListener('click', () => worldOf(button).play());
}

const choices = document.querySelectorAll('[data-go]');
const press = (chosen) => choices.forEach((b) => b.setAttribute('aria-pressed', String(b === chosen)));
for (const button of choices) {
  button.addEventListener('click', async () => {
    const [world] = worlds;
    const before = [...choices].find((b) => b.getAttribute('aria-pressed') === 'true');
    press(button);
    world.box.scrollIntoView({ block: 'start' });
    try {
      await world.change(button.dataset);
      world.tell('');
    } catch {
      press(before);
      world.tell(`${button.textContent} didn’t load, so you’re still in ${before.textContent}.`);
    }
  });
}

const front = worlds.find((w) => w.box.dataset.eye === 'front');
if (front) {
  addEventListener('scroll', () => {
    const { bottom, height } = front.box.getBoundingClientRect();
    if (bottom > -height) front.eye.scroll = Math.min(1, Math.max(0, 1 - bottom / height) * 1.5);
  }, { passive: true });
}

const can = (mode) => navigator.xr?.isSessionSupported(mode).catch(() => false) ?? false;
Promise.all([can('immersive-vr'), can('immersive-ar')]).then(([vr, ar]) => {
  const root = document.documentElement;
  root.classList.toggle('can-vr', vr);
  root.classList.toggle('can-ar', ar);
});
