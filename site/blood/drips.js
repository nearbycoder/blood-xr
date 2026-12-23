// Where blood hangs, swells, lets go and runs. Each beat of the heart pushes it a little further.

const random = (low, high) => low + Math.random() * (high - low);

export class Drips {
  #all = new Set();

  /**
   * `at()` gives the root's place in the window as `[x, y, scale]`, or null while it isn't there.
   * `room()` is how far below the root it may run. One that `falls` lets go and is gone.
   */
  add({ at, room, size, wait = random(0.3, 6), falls = false }) {
    const drip = { at, room, size, wait, falls, seed: random(0, 99), reach: random(0.35, 1), age: 0, long: 0, r: 0, broken: 0, fade: 1, speed: 0, y: 0 };
    this.#all.add(drip);
    return drip;
  }

  drop(drip) { this.#all.delete(drip); }

  tick(dt, beat) {
    for (const d of this.#all) {
      d.wait -= dt;
      if (d.wait > 0) continue;
      d.age += dt;
      const most = Math.max(d.size, Math.min(d.room(), 620) * d.reach);
      if (d.falls && d.long > d.size * 1.6) {
        // Free of its root, it falls as fast as the page lets it.
        d.speed = Math.min(d.speed + 1500 * dt, 1300);
        d.y += d.speed * dt;
        if (d.y > d.room()) this.#all.delete(d);
        continue;
      }
      const full = Math.min(1, d.age / 1.6);
      const left = 1 - d.long / most;
      // Something to read has come up below it, so it draws back.
      if (d.long > most) d.long += (most - d.long) * Math.min(1, dt * 9);
      d.r = d.size * full * (1 - 0.34 * Math.min(1, d.long / most));
      if (full > 0.6 && left > 0.02) d.long += d.size * (d.falls ? 9 : 1.1 + 9 * beat) * (0.12 + left) * dt;
      else if (left <= 0.02) {
        d.broken = Math.min(1, d.broken + dt / 5);
        if (d.broken === 1) d.fade = Math.max(0, d.fade - dt / 6);
        if (d.fade === 0) Object.assign(d, { wait: random(1, 9), age: 0, long: 0, broken: 0, fade: 1, reach: random(0.35, 1), seed: random(0, 99) });
      }
    }
  }

  /** Lets each one run as it would have in a while, for a page that keeps still. */
  settle() {
    for (const d of this.#all) d.wait = random(-6, 1);
    for (let i = 0; i < 240; i++) this.tick(1 / 30, 0.25);
  }

  list() {
    const found = [];
    for (const d of this.#all) {
      if (d.wait > 0 || d.r < 0.5) continue;
      const place = d.at();
      if (!place) continue;
      const [x, y, scale = 1] = place;
      if (d.y) {
        const r = d.r * scale;
        found.push({ x, y0: y + d.long + d.y - Math.min(r * 1.6, d.speed * 0.03), y1: y + d.long + d.y, r, thread: r * 0.55, root: 0, seed: d.seed });
        continue;
      }
      const r = d.r * scale * d.fade;
      found.push({ x, y0: y, y1: y + d.long * scale, r, thread: r * 0.4, root: d.r * 1.5 * scale * Math.min(1, d.long / (d.size * 3)) * (1 - d.broken * 0.7) * d.fade, seed: d.seed, broken: d.broken });
    }
    return found;
  }
}
