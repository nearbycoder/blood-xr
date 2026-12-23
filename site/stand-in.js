// A small stand-in for the page element, with the same attributes, events and members, so the site
// can be built before the real one lands. `site/element.js` says which of the two is used.
import { run } from '../host/run.js';

class BloodXR extends HTMLElement {
  /** The running app, or null. */
  app = null;
  #starting = null;
  #watch = null;

  connectedCallback() {
    if (this.getAttribute('activate') === 'click' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.#watch = new IntersectionObserver(([entry]) => entry.isIntersecting && this.start());
    this.#watch.observe(this);
  }

  disconnectedCallback() { this.stop(); }

  start() {
    this.#watch?.disconnect();
    this.#starting ??= this.#start();
    return this.#starting;
  }

  async #start() {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', this.getAttribute('aria-label') ?? 'A 3D world. Drag to look around.');
    canvas.setAttribute('role', 'application');
    this.append(canvas);
    try {
      this.app = await run(canvas, this.getAttribute('src'), {
        onLeave: () => this.dispatchEvent(new Event('leave')),
        onError: (error) => this.#fail(error),
      });
      this.dispatchEvent(new Event('ready'));
    } catch (error) {
      canvas.remove();
      this.#fail(error);
    }
    return this.app;
  }

  #fail(error) { this.dispatchEvent(new CustomEvent('error', { detail: error })); }

  async enter(mode = 'vr') {
    await this.start();
    const xr = await this.app.enter(`immersive-${mode}`);
    this.dispatchEvent(new Event('enter'));
    return xr;
  }

  stop() {
    this.app?.dispose();
    this.app = null;
    this.#starting = null;
    this.querySelector('canvas')?.remove();
  }
}

if (!customElements.get('blood-xr')) customElements.define('blood-xr', BloodXR);
