// What is being heard right now, out of a clock that moves in steps and a delay that is only guessed at.

/** `value` for `was`, leaning towards it over about `slowness` seconds, or there at once if it is far off or the first. */
const lean = (was, value, passed, slowness) => (Math.abs(value - was) < 0.08 ? was + (value - was) * (1 - Math.exp(-passed / slowness)) : value);

/**
 * The audio clock at the listener's ear. The browser's own moves in steps of up to 20 ms, so this one runs on the
 * page's timer and leans towards it. What the browser says of the delay to the ear changes too, by 8 ms from one
 * frame to the next and back, which taken at its word would have the music step backwards. All in seconds.
 */
export class Ear {
  #offset = NaN;
  #latency = NaN;
  #at = 0;

  /** For when the clock has stood still. */
  forget() { this.#offset = this.#latency = NaN; }

  /** The time heard at `tick` on the page's timer, when the audio clock says `clock`. */
  heard(clock, latency, tick) {
    const passed = tick - this.#at;
    this.#at = tick;
    this.#offset = lean(this.#offset, clock - tick, passed, 0.5);
    this.#latency = lean(this.#latency, latency, passed, 0.5);
    return tick + this.#offset - this.#latency;
  }
}
