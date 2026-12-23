// Plays speech while the rest of it is still being made. Each piece is set to start on the very sample
// where the one before it ends, in a context that runs at the speech's own rate, so nothing is resampled
// at a join.

/** Samples a second, 16 bits each, as tools/live/speak.py makes them. */
export const RATE = 24_000;
/** Seconds of sound in hand before it starts, against the network's hiccups, and until the first sample. */
const LEAD = 0.12, SOON = 0.02;
/** Seconds to fall silent in. Cut off dead, it would click. */
const FADE = 0.012;

export class Player {
  #context; #make; #now = null;
  /** Times that the sound ran out before more had come, over the life of the page. */
  gaps = 0;

  constructor(make = () => new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' })) { this.#make = make; }

  /** Has the sound ready to start. Browsers allow that only after the person has done something. */
  wake() {
    this.#context ??= this.#make();
    if (this.#context.state === 'suspended') this.#context.resume().catch(() => {});
    return this.#context;
  }

  /** Plays a stream of bytes to its end. `started(at)` is told when, in milliseconds as performance.now() counts. */
  async play(stream, started = () => {}) {
    this.stop();
    const context = this.wake();
    const out = context.createGain();
    out.connect(context.destination);
    const mine = this.#now = { out, sources: new Set(), reader: stream.getReader() };
    const { reader } = mine;
    let odd = new Uint8Array(0), held = [], waiting = 0, first = -1, sent = 0, last = null;
    const go = () => {
      const { currentTime } = context;
      if (first >= 0 && (first + sent) / RATE < currentTime) { this.gaps++; first = -1; }
      if (first < 0) {
        first = Math.ceil((currentTime + SOON) * RATE);
        if (!sent) started(performance.now() + (first / RATE - currentTime + (context.baseLatency ?? 0)) * 1000);
        sent = 0;
      }
      for (const samples of held) {
        const source = last = context.createBufferSource();
        source.buffer = context.createBuffer(1, samples.length, RATE);
        source.buffer.copyToChannel(samples, 0);
        source.connect(out);
        source.start((first + sent) / RATE);
        source.onended = () => mine.sources.delete(source);
        mine.sources.add(source);
        sent += samples.length;
      }
      held = [];
      waiting = 0;
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (this.#now !== mine) return;
        if (done) break;
        const bytes = new Uint8Array(odd.length + value.length);
        bytes.set(odd);
        bytes.set(value, odd.length);
        const count = bytes.length >> 1;
        odd = bytes.slice(count * 2);
        if (!count) continue;
        const view = new DataView(bytes.buffer);
        const samples = new Float32Array(count);
        for (let i = 0; i < count; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
        held.push(samples);
        waiting += count;
        const playing = first >= 0 && (first + sent) / RATE > context.currentTime;
        if (playing || waiting >= LEAD * RATE) go();
      }
    } finally {
      // What there is of a broken answer is still worth hearing.
      if (this.#now === mine && held.length) go();
    }
    if (last && mine.sources.has(last)) await new Promise((over) => { mine.over = over; last.addEventListener('ended', over); });
    if (this.#now === mine) this.#now = null;
  }

  /** Silence, at once. */
  stop() {
    const mine = this.#now;
    this.#now = null;
    if (!mine) return;
    mine.reader.cancel().catch(() => {});
    const t = this.#context.currentTime;
    mine.out.gain.setValueAtTime(1, t);
    mine.out.gain.linearRampToValueAtTime(0, t + FADE);
    for (const source of mine.sources) source.stop(t + FADE + 0.01);
    mine.over?.();
  }
}
