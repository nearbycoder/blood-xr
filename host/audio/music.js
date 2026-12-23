// A generated track that gameplay can lock to: `position()` is the beat being heard right now.
import { toBuffer } from './mixer.js';
import { renderTrackAway } from './render.js';
import { BEATS, STEMS, compose } from './score.js';

export { compose };

class Track {
  #audio;
  #buffers = null;
  #gains = null;
  #out = null;
  #sources = [];
  #muted = new Map(STEMS.map((name) => [name, false]));
  #from = 0;
  #volume;

  constructor({ audio, bpm = 120, seed = 1, volume = 0.8 }) {
    if (!(bpm >= 40 && bpm <= 240)) throw new Error(`A track can run at 40 to 240 beats a minute, not ${bpm}.`);
    this.#audio = audio;
    this.#volume = volume;
    this.stems = STEMS;
    /** Length of the loop. */
    this.beats = BEATS;
    this.playing = false;
    /** The notes in each stem, for gameplay that wants to land on them. */
    this.score = compose({ bpm, seed });
    /** Beats a minute, corrected once rendered by parts in a million to fit whole samples. */
    this.bpm = bpm;
    this.ready = renderTrackAway({ bpm, seed }).then((track) => {
      this.bpm = track.bpm;
      this.#buffers = new Map(STEMS.map((name) => [name, toBuffer(track.stems[name])]));
    });
  }

  /**
   * Starts at `at` on the `audio.now()` clock, from a beat of the loop. All stems start on the same
   * sample. Returns false, and does nothing, before `ready` or while audio is off.
   */
  start(at = this.#audio.now() + 0.06, beat = 0) {
    if (!this.#buffers || !this.#audio.running) return false;
    this.stop();
    const ctx = this.#audio.context;
    const when = Math.max(at, ctx.currentTime);
    this.#out = new GainNode(ctx, { gain: this.#volume });
    this.#out.connect(this.#audio.musicInput);
    this.#gains = new Map();
    const into = (((beat % BEATS) + BEATS) % BEATS) * (60 / this.bpm);
    for (const name of STEMS) {
      const gain = new GainNode(ctx, { gain: this.#muted.get(name) ? 0 : 1 });
      const source = new AudioBufferSourceNode(ctx, { buffer: this.#buffers.get(name), loop: true });
      source.connect(gain).connect(this.#out);
      source.start(when, into);
      this.#gains.set(name, gain);
      this.#sources.push(source);
    }
    this.#from = when - beat * (60 / this.bpm);
    this.playing = true;
    return true;
  }

  /** Goes on from a beat that `position` gave. */
  resume(beat) { return this.start(undefined, beat); }

  stop(fade = 0.05) {
    if (!this.playing) return;
    this.playing = false;
    const now = this.#audio.now();
    this.#out.gain.setTargetAtTime(0, now, fade / 4);
    for (const source of this.#sources) source.stop(now + fade * 2);
    const out = this.#out;
    this.#sources[0].onended = () => out.disconnect();
    this.#sources = [];
  }

  /**
   * The beat being heard now, latency and all. Counts on past the loop, and is negative before the
   * start; 0 when stopped. Smooth from frame to frame, and allocates nothing.
   */
  position() {
    return this.playing ? ((this.#audio.heard() - this.#from) * this.bpm) / 60 : 0;
  }

  /** When a beat, counted as `position()` does, is due on the `audio.now()` clock. */
  timeOf(beat) {
    return this.#from + (beat * 60) / this.bpm;
  }

  /** Silences a stem, or brings it back, without losing its place. */
  mute(stem, on = true, fade = 0.03) {
    if (!this.#muted.has(stem)) throw new Error(`There is no stem called ${stem}. There are ${STEMS.join(', ')}.`);
    this.#muted.set(stem, on);
    if (this.playing) this.#gains.get(stem).gain.setTargetAtTime(on ? 0 : 1, this.#audio.now(), fade / 3);
  }

  setVolume(v, fade = 0.05) {
    this.#volume = Math.min(Math.max(v, 0), 1);
    if (this.playing) this.#out.gain.setTargetAtTime(this.#volume, this.#audio.now(), fade / 3);
  }
}

/** Makes a track for `audio`, a `createAudio()`. The same `bpm` and `seed` always give the same music. */
export function createTrack(options) {
  return new Track(options);
}
