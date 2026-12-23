// The opening a world is seen through: two lids drawn as one path with a hole in it.
//
// The lids are redrawn only while they move, so a world that is running costs nothing extra.

export const still = matchMedia('(prefers-reduced-motion: reduce)');
const mix = (a, b, t) => a + (b - a) * t;
const inThenOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
const out = (t) => 1 - (1 - t) ** 3;

/**
 * The hole, for a box of `w` by `h` pixels. `open` runs from 0 (shut) to 1. `wide` runs from 0 to 1
 * and pushes the corners out, so more of the world shows. A shut eye is a line that sags, not a
 * straight one.
 */
export function opening(w, h, { top, bottom, open, wide }) {
  const middle = (top + bottom) / 2;
  const reach = w * mix(0.09, 0.5, wide);
  const sag = middle + (bottom - top) * 0.2;
  // A cubic's peak is three quarters of the way to its controls.
  const upper = mix(sag, middle + (top - middle) / 0.75, open);
  const lower = mix(sag, middle + (bottom - middle) / 0.75, open);
  const y = (n) => n.toFixed(1);
  const left = `${y(-reach)} ${y(middle + h * 0.015)}`;
  const right = `${y(w + reach)} ${y(middle - h * 0.01)}`;
  return `M${left}C${y(w * 0.2)} ${y(upper)} ${y(w * 0.7)} ${y(upper)} ${right}`
    + `C${y(w * 0.78)} ${y(lower)} ${y(w * 0.26)} ${y(lower)} ${left}Z`;
}

export class Eye {
  #box; #lids; #rim; #svg;
  #now = { open: 1, wide: 0, scroll: 0 };
  #run = 0;
  /** How far open the lids rest. */
  rest = 1;

  /** `frame` returns the hole's top and bottom in pixels for a box of the given size. */
  constructor(box, frame) {
    this.#box = box;
    this.frame = frame;
    this.#svg = box.querySelector('.lids');
    this.#lids = this.#svg.querySelectorAll('.lid');
    this.#rim = this.#svg.querySelector('.rim');
    this.rest = Number(box.dataset.rest ?? 1);
    this.#now.open = this.rest;
    const sizes = new ResizeObserver(() => this.#draw());
    // Whatever is laid over the lids can push the hole up, and it grows when the fonts arrive.
    for (const part of [box, box.querySelector('.words')]) if (part) sizes.observe(part);
    this.#draw();
  }

  #draw() {
    const { clientWidth: w, clientHeight: h } = this.#box;
    if (!w || !h) return;
    const { open, wide, scroll } = this.#now;
    const hole = opening(w, h, { ...this.frame(w, h, wide, this.#box), open: open * (1 - scroll), wide });
    this.#svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    for (const lid of this.#lids) lid.setAttribute('d', `M0 0H${w}V${h}H0Z${hole}`);
    this.#rim.setAttribute('d', hole);
  }

  /** Moves `open` or `wide` over `ms`. Resolves when it arrives, or when something else takes over. */
  to(goal, ms, ease = inThenOut) {
    const run = ++this.#run;
    const from = { ...this.#now };
    if (still.matches) ms = 0;
    return new Promise((done) => {
      let start = 0;
      const tick = (now) => {
        if (run !== this.#run) return done();
        start ||= now;
        const t = ms ? Math.min(1, (now - start) / ms) : 1;
        for (const key in goal) this.#now[key] = mix(from[key], goal[key], ease(t));
        this.#draw();
        if (t < 1) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
  }

  /** Shuts, waits for `change`, and opens again. */
  async blink(change) {
    if (!still.matches) await this.to({ open: 0 }, 130);
    try {
      await change();
    } finally {
      await this.to({ open: this.rest }, 650, out);
    }
  }

  widen(yes) { return this.to({ open: yes ? 1 : this.rest, wide: yes ? 1 : 0 }, 450); }

  /** Shuts the lids as the page scrolls away from the world. 0 is in full view, 1 is gone. */
  set scroll(amount) {
    if (still.matches || amount === this.#now.scroll) return;
    this.#now.scroll = amount;
    this.#draw();
  }
}
