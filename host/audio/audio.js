// Sound for an experience: built-in and loaded sounds at places in the world, heard from the head.
import * as abi from '../abi.js';
import { RATE } from './dsp.js';
import { LIMITER_DELAY, Mixer, toBuffer } from './mixer.js';
import { renderSounds } from './render.js';
import { SOUNDS, VARIATIONS, synthesize } from './sounds.js';

const PLAYABLE = new Set(SOUNDS);

class AudioEngine {
  #ctx = null;
  #mixer = null;
  #sounds = new Map();
  #last = new Map();
  #loads = new Map();
  #volume = 1;
  #offset = NaN;
  #tickAt = 0;

  /** Extra output delay in seconds, for headphones that don't report theirs. A page can calibrate it. */
  latencyOffset = 0;

  constructor() {
    /** Settles once every built-in sound is made. Playing doesn't have to wait for it. */
    this.ready = renderSounds((id, variation, samples) => this.#keep(id, variation, samples));
  }

  /** The AudioContext, or null before the first `resume`. */
  get context() { return this.#ctx; }
  get running() { return this.#ctx?.state === 'running'; }
  /** Voices sounding now. */
  get voices() { return this.#mixer?.active ?? 0; }

  /** Call from a click, a key press or on entering a session. Resolves to whether sound is on. */
  async resume() {
    // Asking too early earns a console warning and a promise that never settles.
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return false;
    try {
      this.#open();
      if (!this.running) await this.#ctx.resume();
    } catch {
      return false;
    }
    return this.running;
  }

  async suspend() {
    if (this.running) await this.#ctx.suspend();
  }

  /** Moves the ears to the head pose in a frame's input. */
  listen(input) {
    if (this.running) this.#mixer.listen(input, abi.IN_HEAD);
  }

  /**
   * Plays a sound at a place in the world; leave the place out for one inside the head. Before
   * `resume`, or while suspended, it is dropped, not queued. Returns whether it plays. Within `carry`
   * metres it is as loud as it gets: 1 for what a hand does, more for what should be heard from afar.
   */
  play(id, gain = 1, pitch = 1, x, y, z, carry = 1) {
    if (!this.running || !(gain > 0) || !(pitch > 0)) return false;
    if (x !== undefined && !Number.isFinite(x + y + z)) return false;
    const buffer = this.#pick(id);
    if (!buffer) return false;
    return this.#mixer.play(id, buffer, Math.min(gain, 4), Math.min(Math.max(pitch, 0.1), 8), x, y, z, carry > 0 && carry < Infinity ? carry : 1);
  }

  /** Keeps a sound file, given as its bytes or a URL, under an id from `SND_USER` up. Works before `resume`. */
  async load(id, source) {
    const turn = (this.#loads.get(id) ?? 0) + 1;
    this.#loads.set(id, turn);
    let bytes = source;
    if (!(source instanceof ArrayBuffer)) {
      const response = await fetch(source);
      if (!response.ok) throw new Error(`Could not load the sound ${source}: ${response.status}.`);
      bytes = await response.arrayBuffer();
    }
    const decoder = this.#ctx ?? new OfflineAudioContext(1, 1, RATE);
    const buffer = await decoder.decodeAudioData(bytes);
    // Two loads of one id can finish in either order. The later call wins.
    if (this.#loads.get(id) === turn) this.#sounds.set(id, [buffer]);
  }

  /** Master volume, 0 to 1, without a click. */
  setVolume(v) {
    this.#volume = Math.min(Math.max(v, 0), 1);
    this.#mixer?.volume.gain.setTargetAtTime(this.#volume, this.#ctx.currentTime, 0.02);
  }

  /** The clock to schedule on, in seconds: what is being computed now. */
  now() {
    return this.#ctx?.currentTime ?? 0;
  }

  /**
   * The same clock at the listener's ear: what is being heard now. The browser's own clock moves in
   * steps of up to 20 ms, so this one runs on the page's timer and leans towards it.
   */
  heard() {
    const ctx = this.#ctx;
    if (!ctx) return 0;
    const latency = (ctx.outputLatency || ctx.baseLatency || 0) + LIMITER_DELAY + this.latencyOffset;
    if (ctx.state !== 'running') {
      this.#offset = NaN;
      return ctx.currentTime - latency;
    }
    const tick = performance.now() / 1000;
    const offset = ctx.currentTime - tick;
    const error = offset - this.#offset;
    if (Math.abs(error) < 0.08) this.#offset += error * (1 - Math.exp((this.#tickAt - tick) / 0.5));
    else this.#offset = offset;
    this.#tickAt = tick;
    return tick + this.#offset - latency;
  }

  /** Where music connects: past the voices, before the limiter. Null before `resume`. */
  get musicInput() { return this.#mixer?.music ?? null; }

  async dispose() {
    this.#mixer = null;
    const ctx = this.#ctx;
    this.#ctx = null;
    await ctx?.close();
  }

  #open() {
    if (this.#ctx) return;
    this.#ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: RATE });
    this.#mixer = new Mixer(this.#ctx);
    this.#mixer.volume.gain.value = this.#volume;
  }

  #keep(id, variation, samples) {
    if (this.#loads.has(id)) return;
    let list = this.#sounds.get(id);
    if (!list) this.#sounds.set(id, (list = []));
    list[variation] ??= toBuffer([samples]);
  }

  #pick(id) {
    let list = this.#sounds.get(id);
    if (list && !PLAYABLE.has(id)) return list[0];
    if (this.#loads.has(id)) return list?.[0];
    if (!PLAYABLE.has(id)) return null;
    // Any variation but the last one heard.
    const last = this.#last.get(id) ?? -1;
    let v = Math.floor(Math.random() * (VARIATIONS - 1));
    if (v >= last && last >= 0) v++;
    this.#last.set(id, v);
    if (!list?.[v]) {
      // Asked for before the worker got to it.
      this.#keep(id, v, synthesize(id, v));
      list = this.#sounds.get(id);
    }
    return list[v];
  }
}

export function createAudio() {
  return new AudioEngine();
}
