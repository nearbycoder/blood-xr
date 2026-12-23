// A song from a file that gameplay can lock to: `position()` is the beat being heard right now.
import { RATE } from './dsp.js';

// The last one decoded. A song is tens of megabytes once decoded, so only one is kept: enough to go
// from hearing it in a menu to playing it without a wait.
let kept = { href: '', buffer: null };

async function decode(url) {
  if (kept.href === url.href) return kept.buffer;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load the song ${url}: ${response.status}.`);
  const bytes = await response.arrayBuffer();
  // Its own context, because the one that plays doesn't exist until somebody presses something.
  const buffer = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(bytes);
  kept = { href: url.href, buffer };
  return buffer;
}

class Song {
  #audio;
  #buffer = null;
  #out = null;
  #source = null;
  #zero = 0;
  #offset;
  #from;
  #volume;

  constructor({ audio, url, bpm, offset = 0, volume = 0.8, from = 0 }) {
    if (!(bpm >= 40 && bpm <= 240)) throw new Error(`A song can run at 40 to 240 beats a minute, not ${bpm}.`);
    this.#audio = audio;
    this.#offset = offset;
    this.#from = from;
    this.#volume = Math.min(Math.max(volume, 0), 1);
    this.bpm = bpm;
    this.playing = false;
    this.ready = decode(url).then((buffer) => { this.#buffer = buffer; });
  }

  /** Starts it, or goes on `from` a beat. Returns false, and does nothing, before `ready` or while audio is off. */
  start(from = this.#from) {
    if (!this.#buffer || !this.#audio.running) return false;
    this.stop();
    const ctx = this.#audio.context;
    const beat = 60 / this.bpm;
    const now = ctx.currentTime + 0.06;
    this.#zero = now - from * beat;
    const into = this.#offset + from * beat;
    const out = new GainNode(ctx, { gain: into > 0 ? 0 : this.#volume });
    if (into > 0) out.gain.setValueAtTime(0, now).linearRampToValueAtTime(this.#volume, now + 0.25);
    out.connect(this.#audio.musicInput);
    const source = new AudioBufferSourceNode(ctx, { buffer: this.#buffer });
    source.connect(out);
    source.onended = () => {
      out.disconnect();
      if (this.#source === source) this.playing = false;
    };
    source.start(now + Math.max(-into, 0), Math.max(into, 0));
    this.#out = out;
    this.#source = source;
    this.playing = true;
    return true;
  }

  /** Goes on from a beat that `position` gave. */
  resume(beat) { return this.start(beat); }

  stop(fade = 0.12) {
    if (!this.playing) return;
    this.playing = false;
    const now = this.#audio.now();
    this.#out.gain.cancelScheduledValues(now);
    this.#out.gain.setTargetAtTime(0, now, fade / 4);
    this.#source.stop(now + fade * 2);
  }

  setVolume(v, fade = 0.05) {
    this.#volume = Math.min(Math.max(v, 0), 1);
    if (!this.playing) return;
    const now = this.#audio.now();
    // A ramp still fading the song in would win over this.
    this.#out.gain.cancelScheduledValues(now);
    this.#out.gain.setTargetAtTime(this.#volume, now, fade / 3);
  }

  /** The beat being heard now, latency and all. Smooth from frame to frame, and allocates nothing. */
  position() {
    return this.playing ? ((this.#audio.heard() - this.#zero) * this.bpm) / 60 : 0;
  }
}

/** Plays `url` through `audio`, a `createAudio()`. `offset` is where beat 0 falls in it, in seconds. */
export function createSong(options) {
  return new Song(options);
}
