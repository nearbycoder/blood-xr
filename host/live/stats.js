// Frame timing, kept in a ring so that recording a frame allocates nothing.
import * as abi from '../abi.js';

const FRAMES = 512;

export class Stats {
  #gaps = new Float32Array(FRAMES);
  #work = new Float32Array(FRAMES);
  #next = 0;
  #count = 0;
  #last = 0;

  /** `work` is the milliseconds the experience and its draw calls took on this thread. */
  frame(now, work) {
    const gap = now - this.#last;
    this.#last = now;
    // A pause is a hidden tab or a headset taken off, not a slow frame.
    if (gap <= 0 || gap > 1000) return;
    this.#gaps[this.#next] = gap;
    this.#work[this.#next] = work;
    this.#next = (this.#next + 1) % FRAMES;
    if (this.#count < FRAMES) this.#count++;
  }

  /** `panel` is the companion panel, if there is one; what it draws is counted apart. */
  read(app, panel) {
    const { out } = app.x;
    const drawn = {
      ...(panel?.shown ? { ...panel.own, panel: { ...panel.added } } : { draws: out[abi.OUT_DRAWS], instances: out[abi.OUT_INSTANCES] }), triangles: out[abi.OUT_TRIANGLES],
      entities: out[abi.OUT_ENTITIES], culled: out[abi.OUT_CULLED],
    };
    if (!this.#count) return { frames: 0, ...drawn };
    const gaps = this.#gaps.slice(0, this.#count).sort();
    const work = this.#work.slice(0, this.#count).sort();
    const at = (a, q) => Math.round(a[Math.min(a.length - 1, Math.floor(a.length * q))] * 100) / 100;
    const typical = at(gaps, 0.5);
    return {
      frames: this.#count, fps: Math.round(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)),
      frame_ms: { typical, slow_1_percent: at(gaps, 0.99), worst: at(gaps, 1) },
      main_thread_ms: { typical: at(work, 0.5), slow_1_percent: at(work, 0.99), worst: at(work, 1) },
      late_frames: gaps.reduce((n, g) => n + (g > typical * 1.5), 0), ...drawn,
      renderer: app.renderer.kind,
    };
  }
}
