// One heart for the whole page. Everything that swells, drips or glows asks it what time it is.

// A beat brightens the page twice. Even racing, that stays under three times a second.
const CALM = 54, RACING = 88;
/** The second sound comes this far into a beat. */
const SECOND = 0.3;

const swell = (x) => (x < 0 ? 0 : (x / 0.07) * Math.exp(1 - x / 0.07));

export class Heart {
  /** Beats a minute. */
  rate = CALM;
  /** How far into this beat it is, 0 to 1. */
  phase = 0.6;
  /** 0 at rest, 1 at the height of a beat. */
  beat = 0;
  #audio = null;

  /** `hurry` is 0 for a page at rest and 1 for one flying past. */
  tick(dt, hurry) {
    const want = CALM + (RACING - CALM) * Math.min(1, hurry);
    this.rate += (want - this.rate) * (1 - Math.exp(-dt * (want > this.rate ? 2.2 : 0.5)));
    const before = this.phase;
    this.phase += (dt * this.rate) / 60;
    if (before < SECOND && this.phase >= SECOND) this.#thump(74, 46, 0.11, 0.34);
    if (this.phase >= 1) {
      this.phase %= 1;
      this.#thump(58, 34, 0.17, 0.6);
    }
    this.beat = Math.min(1, swell(this.phase) + 0.55 * swell(this.phase - SECOND));
  }

  get heard() { return this.#audio?.state === 'running'; }

  /** Call from a press: browsers only let a page make a sound after one. */
  async listen(on) {
    if (on) {
      this.#audio ??= new AudioContext();
      await this.#audio.resume();
    } else await this.#audio?.suspend();
  }

  #thump(from, to, long, loud) {
    if (!this.heard) return;
    const audio = this.#audio, now = audio.currentTime;
    const tone = new OscillatorNode(audio, { frequency: from });
    const gain = new GainNode(audio, { gain: 0 });
    tone.frequency.exponentialRampToValueAtTime(to, now + long);
    gain.gain.linearRampToValueAtTime(loud, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + long * 2.2);
    // Laptop speakers can't play notes this low, but they can play the harmonics a soft clip adds.
    const curve = Float32Array.from({ length: 65 }, (_, i) => Math.tanh((i / 32 - 1) * 2.4));
    tone.connect(new WaveShaperNode(audio, { curve })).connect(gain).connect(new BiquadFilterNode(audio, { frequency: 320 })).connect(audio.destination);
    tone.start(now);
    tone.stop(now + long * 2.4);
  }
}
