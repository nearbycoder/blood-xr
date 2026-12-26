// The signal path: spatial voices and music into a small room, a limiter and the speakers. It takes
// any AudioContext, so tests render it offline and look at what comes out.
import { RATE, highpass, noise, seeded, soften } from './dsp.js';

export const VOICES = 32;

// The compressor looks this far ahead, so everything is heard this much later.
export const LIMITER_DELAY = 0.006;
// A compressor lifts quiet sounds by its make-up gain, which nobody asked for. This undoes it.
const MAKEUP = 0.766;

const ROOM_SEND = 0.13;
const ROOM_SECONDS = 0.6;
// Voices of one sound started together, as when a pile of boxes lands. More only adds level.
const TOGETHER = 4;
const TOGETHER_SECONDS = 0.03;
const STEAL_FADE = 0.006;
// Cosine of the angle within which a used panner may be used again.
const SAME_WAY = 0.94;

/** A small furnished room: a few early reflections, then noise whose treble dies first. */
export function roomImpulse() {
  const sides = [];
  for (let side = 0; side < 2; side++) {
    const random = seeded(71 + side);
    const out = new Float32Array(Math.ceil(ROOM_SECONDS * RATE));
    noise(out, random, { at: 0.006, gain: 0.05, attack: 0.012, decay: 0.075, from: 420, q: 0.6 });
    noise(out, random, { at: 0.005, gain: 0.06, attack: 0.009, decay: 0.06, from: 1500, q: 0.6 });
    noise(out, random, { at: 0.004, gain: 0.035, attack: 0.006, decay: 0.034, from: 4800, q: 0.7 });
    for (const ms of side ? [5.3, 9.7, 14.9, 21.1, 28.7] : [4.1, 8.3, 13.7, 19.3, 30.1]) {
      noise(out, random, { at: ms / 1000, gain: 1.1 / ms, attack: 0.0003, decay: 0.0005, from: 2200, q: 0.5 });
    }
    highpass(out, 160);
    const fade = 0.05 * RATE;
    for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
    let energy = 0;
    for (const v of out) energy += v * v;
    const scale = 1 / Math.sqrt(energy);
    for (let i = 0; i < out.length; i++) out[i] *= scale;
    sides.push(out);
  }
  return sides;
}

/** Samples, one array per channel, as something the browser can play. */
export function toBuffer(channels) {
  const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate: RATE });
  channels.forEach((samples, i) => buffer.copyToChannel(samples, i));
  return buffer;
}

export class Mixer {
  #ctx;
  #bus;
  #room;
  #voices = Array.from({ length: VOICES }, () => ({
    id: 0, source: null, gain: null, panner: null, send: null, x: 0, y: 0, z: 0, spatial: false, start: -1, until: -1, strength: 0,
  }));
  #recent = new Map();
  #head = new Float64Array([NaN, 0, 0, 0, 0, 0, 1]);
  #way = new Float64Array(3);

  constructor(ctx) {
    this.#ctx = ctx;
    this.volume = new GainNode(ctx);
    this.music = new GainNode(ctx);
    this.#bus = new GainNode(ctx);
    this.#room = new ConvolverNode(ctx, { buffer: toBuffer(roomImpulse()), disableNormalization: true });
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -6, knee: 6, ratio: 20, attack: 0.002, release: 0.12 });
    // The compressor lets the first instant of a peak past, so the last word is a curve that bends
    // before full scale. It spans twice full scale, hence the halving on the way in.
    const trim = new GainNode(ctx, { gain: MAKEUP * 0.5 });
    const curve = new Float32Array(4097);
    for (let i = 0; i < curve.length; i++) curve[i] = soften((i / 2048 - 1) * 2, 0.75, 0.97);
    this.#bus.connect(this.volume);
    this.#room.connect(this.volume);
    this.music.connect(this.volume);
    this.volume.connect(limiter).connect(trim).connect(new WaveShaperNode(ctx, { curve })).connect(ctx.destination);
  }

  /** Voices sounding now. */
  get active() {
    const now = this.#ctx.currentTime;
    return this.#voices.reduce((n, v) => n + (v.until > now), 0);
  }

  /** Follows the head pose in a frame's input. Allocates nothing. */
  listen(input, at) {
    const head = this.#head;
    let moved = false;
    for (let i = 0; i < 7; i++) {
      // Below a tenth of a millimetre or a hundredth of a degree nobody can hear the difference.
      if (!(Math.abs(input[at + i] - head[i]) < 1e-4)) moved = true;
    }
    if (!moved) return;
    const first = Number.isNaN(head[0]);
    for (let i = 0; i < 7; i++) head[i] = input[at + i];
    const x = head[3]; const y = head[4]; const z = head[5]; const w = head[6];
    const fx = -2 * (x * z + w * y); const fy = -2 * (y * z - w * x); const fz = -1 + 2 * (x * x + y * y);
    const ux = 2 * (x * y - w * z); const uy = 1 - 2 * (x * x + z * z); const uz = 2 * (y * z + w * x);
    const ear = this.#ctx.listener;
    if (!ear.positionX) {
      // Firefox has no smooth way to move the listener.
      ear.setPosition(head[0], head[1], head[2]);
      ear.setOrientation(fx, fy, fz, ux, uy, uz);
      return;
    }
    // Eases between frames, which would otherwise be audible as a buzz while turning.
    const now = this.#ctx.currentTime;
    const ease = first ? 0.0001 : 0.015;
    ear.positionX.setTargetAtTime(head[0], now, ease);
    ear.positionY.setTargetAtTime(head[1], now, ease);
    ear.positionZ.setTargetAtTime(head[2], now, ease);
    ear.forwardX.setTargetAtTime(fx, now, ease);
    ear.forwardY.setTargetAtTime(fy, now, ease);
    ear.forwardZ.setTargetAtTime(fz, now, ease);
    ear.upX.setTargetAtTime(ux, now, ease);
    ear.upY.setTargetAtTime(uy, now, ease);
    ear.upZ.setTargetAtTime(uz, now, ease);
  }

  /**
   * Plays a buffer at a place, or in the listener's head if `x` is undefined. False if dropped. Within `carry`
   * metres it is as loud as it gets, and it falls with distance from there.
   */
  play(id, buffer, gain, pitch, x, y, z, carry = 1) {
    const now = this.#ctx.currentTime;
    if (this.#crowded(id, now)) return false;
    const spatial = x !== undefined;
    const reach = spatial ? this.#face(x, y, z, carry) : 1;
    const strength = gain * reach;
    const voice = this.#take(now, strength, spatial);
    if (!voice) return false;

    voice.id = id;
    voice.start = now;
    voice.until = now + buffer.duration / pitch + 0.02;
    voice.strength = strength;
    voice.gain.gain.setValueAtTime(gain, now);
    // The room hears a far sound better than the ear does, which is what makes it sound far.
    voice.send.gain.setValueAtTime(ROOM_SEND * Math.sqrt(reach), now);
    if (spatial) {
      voice.x = this.#way[0]; voice.y = this.#way[1]; voice.z = this.#way[2];
      voice.panner.refDistance = carry;
      voice.panner.positionX.setValueAtTime(x, now);
      voice.panner.positionY.setValueAtTime(y, now);
      voice.panner.positionZ.setValueAtTime(z, now);
    }
    const source = new AudioBufferSourceNode(this.#ctx, { buffer, playbackRate: pitch });
    source.connect(voice.gain);
    source.start(now);
    voice.source = source;
    return true;
  }

  #crowded(id, now) {
    let recent = this.#recent.get(id);
    if (!recent) this.#recent.set(id, (recent = { since: -1, count: 0 }));
    if (now - recent.since > TOGETHER_SECONDS) {
      recent.since = now;
      recent.count = 0;
    }
    return ++recent.count > TOGETHER;
  }

  // Leaves the direction from the head in `#way`, in head space, and returns the distance gain.
  #face(px, py, pz, carry) {
    const head = this.#head;
    const way = this.#way;
    const known = !Number.isNaN(head[0]);
    const x = known ? px - head[0] : px;
    const y = known ? py - head[1] : py;
    const z = known ? pz - head[2] : pz;
    const d = Math.hypot(x, y, z);
    if (d < 1e-3) {
      way[0] = way[1] = 0; way[2] = -1;
      return 1;
    }
    const qx = -head[3]; const qy = -head[4]; const qz = -head[5]; const qw = head[6];
    const tx = 2 * (qy * z - qz * y); const ty = 2 * (qz * x - qx * z); const tz = 2 * (qx * y - qy * x);
    way[0] = (x + qw * tx + qy * tz - qz * ty) / d;
    way[1] = (y + qw * ty + qz * tx - qx * tz) / d;
    way[2] = (z + qw * tz + qx * ty - qy * tx) / d;
    return carry / Math.max(d, carry);
  }

  // Chrome's HRTF panner crossfades from wherever it last played to its new direction over some
  // 40 ms, so a click on the right through a panner last used on the left comes out on the left.
  // So look for a free voice that already faces the right way, and give the voice a new panner if
  // there is none. Play settles into reusing the same few directions.
  #take(now, strength, spatial) {
    const way = this.#way;
    let best = null;
    let bestScore = -Infinity;
    let quietest = null;
    let least = Infinity;
    for (const v of this.#voices) {
      if (v.until <= now) {
        let score = v.gain ? -v.until / 1e6 - 1 : 0;
        if (v.gain && v.spatial === spatial) {
          const same = spatial ? v.x * way[0] + v.y * way[1] + v.z * way[2] : 1;
          if (same > SAME_WAY) score = 1 + same;
        }
        if (score > bestScore) {
          best = v;
          bestScore = score;
        }
      } else {
        const left = v.strength * (1 - (now - v.start) / (v.until - v.start));
        if (left < least || (left === least && v.start < quietest.start)) {
          quietest = v;
          least = left;
        }
      }
    }
    if (best) {
      if (bestScore <= 1) this.#rebuild(best, spatial);
      return best;
    }
    if (strength < least) return null;
    quietest.gain.gain.setTargetAtTime(0, now, STEAL_FADE / 3);
    quietest.source.stop(now + STEAL_FADE * 4);
    this.#rebuild(quietest, spatial, STEAL_FADE * 4);
    return quietest;
  }

  /** Fade one sound or every voice, releasing its slots for the very next cue. */
  clear(id = 0) {
    const now = this.#ctx.currentTime;
    if (id) this.#recent.delete(id);
    else this.#recent.clear();
    for (const voice of this.#voices) {
      if (!voice.gain || (id && voice.id !== id)) continue;
      const linger = voice.until > now ? STEAL_FADE * 4 : 0;
      if (linger) {
        voice.gain.gain.setTargetAtTime(0, now, STEAL_FADE / 3);
        voice.source.stop(now + linger);
      }
      this.#retire(voice, linger);
      voice.source = voice.gain = voice.send = voice.panner = null;
      voice.until = -1;
    }
  }

  #retire(voice, linger) {
    const { gain, send, panner } = voice;
    const retire = () => {
      gain?.disconnect();
      send?.disconnect();
      panner?.disconnect();
    };
    if (linger) setTimeout(retire, linger * 1000 + 50);
    else retire();
  }

  #rebuild(voice, spatial, linger = 0) {
    this.#retire(voice, linger);
    const ctx = this.#ctx;
    voice.gain = new GainNode(ctx);
    voice.send = new GainNode(ctx);
    voice.panner = spatial
      ? new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1, rolloffFactor: 1 })
      : null;
    voice.spatial = spatial;
    voice.gain.connect(voice.send).connect(this.#room);
    if (spatial) voice.gain.connect(voice.panner).connect(this.#bus);
    else voice.gain.connect(this.#bus);
  }
}
