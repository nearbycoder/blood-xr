// Red cells that drift through the dark parts of the page. They turn as they go, give way to the
// pointer and find their way round whatever stands in the stream.

const random = (low, high) => low + Math.random() * (high - low);

export class Cells {
  #all = [];

  constructor(count) {
    for (let i = 0; i < count; i++) {
      // Most are small and far; a few are close.
      const near = Math.random() ** 2.6;
      const axis = [random(-1, 1), random(-1, 1), random(-1, 1)];
      const long = Math.hypot(...axis) || 1;
      this.#all.push({ x: Math.random() * 2000, y: Math.random() * 1400, r: 7 + near * 34, near, vx: 0, vy: 0, axis: axis.map((v) => v / long), turn: random(0.2, 0.9), spin: random(0, 6), lit: 0.42 + near * 0.55 });
    }
  }

  /** `rocks` are boxes to flow round. `slid` is how far the page has scrolled since last time. */
  tick(dt, { w, h, beat, pointer, slid, rocks }) {
    const wide = w + 160, tall = h + 160;
    for (const c of this.#all) {
      const flow = (16 + 46 * c.near) * (0.55 + 1.5 * beat);
      let ax = (flow - c.vx) * 1.6, ay = (Math.sin(c.x * 0.006 + c.spin) * 12 - c.vy) * 1.6;
      const dx = c.x - pointer.x, dy = c.y - pointer.y, far = Math.hypot(dx, dy) || 1, near = 130 + c.r;
      if (pointer.here && far < near) {
        const push = (1 - far / near) ** 2 * (1500 + 26 * Math.hypot(pointer.vx, pointer.vy));
        ax += (dx / far) * push;
        ay += (dy / far) * push;
      }
      for (const b of rocks) {
        const px = Math.max(b.x, Math.min(c.x, b.x + b.w)), py = Math.max(b.y, Math.min(c.y, b.y + b.h));
        const inside = px === c.x && py === c.y;
        const ox = inside ? 0 : c.x - px, oy = inside ? (c.y > b.y + b.h / 2 ? 1 : -1) : c.y - py, gap = inside ? 0 : Math.hypot(ox, oy);
        if (gap > 60 + c.r) continue;
        const push = (1 - gap / (60 + c.r)) * 420, long = Math.hypot(ox, oy) || 1;
        ax += (ox / long) * push;
        ay += (oy / long) * push + Math.sign(oy || 1) * 30;
      }
      c.vx += ax * dt;
      c.vy += ay * dt;
      c.x += c.vx * dt;
      // Far ones move less when the page does.
      c.y += c.vy * dt - slid * (0.35 + 0.65 * c.near);
      c.x = ((((c.x + 80) % wide) + wide) % wide) - 80;
      c.y = ((((c.y + 80) % tall) + tall) % tall) - 80;
      c.spin += dt * c.turn * (1 + Math.hypot(c.vx, c.vy) * 0.012);
    }
  }

  /** The ones inside any of these bands of the window, and in front of none of these boxes. */
  list(bands, boxes) {
    const found = [];
    for (const c of this.#all) {
      const edge = Math.max(...bands.map((b) => Math.min(c.y - b.top, b.bottom - c.y)));
      if (edge < c.r) continue;
      let r = c.r;
      for (const b of boxes) r = Math.min(r, Math.max(b.x - c.x, c.x - b.x - b.w, b.y - c.y, c.y - b.y - b.h) + 6);
      if (r < 3) continue;
      const s = Math.sin(c.spin), k = Math.cos(c.spin), [ax, ay, az] = c.axis;
      found.push({ x: c.x, y: c.y, r, lit: c.lit * Math.min(1, (edge - c.r) / 90), ax: ax * k - az * s, ay, az: ax * s + az * k });
    }
    return found.sort((a, b) => a.r - b.r);
  }
}
