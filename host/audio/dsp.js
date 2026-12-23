// Sound as plain arithmetic: the layers every built-in sound and the music are made of, and the
// loudness meter that levels them. Nothing here needs a browser.

export const RATE = 48000;

/** A small seeded generator (mulberry32), so a sound is the same on every machine. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const seconds = (s) => new Float32Array(Math.ceil(s * RATE));

// A raised-cosine attack then an exponential fall: no step anywhere for the ear to catch.
const envelope = (t, attack, decay) =>
  (t < attack ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attack) : Math.exp((attack - t) / decay));

/**
 * Filtered noise. The cutoff glides `from` → `to` over `sweep` seconds; with `via` it passes through
 * that frequency half-way. The band is as loud wherever it is, so `gain` alone balances layers.
 * `hump` swaps the struck envelope for one that swells and fades. `type` is 'band' or 'low'.
 */
export function noise(out, random, o) {
  const { at = 0, gain = 1, attack = 0.001, decay = 0.05, from, to = from, via = 0, sweep = decay * 3, q = 0.8, type = 'band', hump = 0, flutter = 0 } = o;
  const start = Math.round(at * RATE);
  const length = Math.min(out.length - start, Math.ceil((hump || attack + decay * 8) * RATE));
  const k = 1 / q;
  let low = 0;
  let band = 0;
  let wobble = 0;
  for (let i = 0; i < length; i++) {
    const t = i / RATE;
    const s = Math.min(t / sweep, 1);
    const hz = via
      ? (s < 0.5 ? from * (via / from) ** (s * 2) : via * (to / via) ** (s * 2 - 1))
      : from * (to / from) ** s;
    // A state-variable filter that stays stable while its cutoff moves.
    const g = Math.tan(Math.PI * Math.min(hz / RATE, 0.45));
    const a = 1 / (1 + g * (g + k));
    const x = random() * 2 - 1;
    const high = (x - low - (g + k) * band) * a;
    const v = g * high + band;
    band = g * high + v;
    const w = g * v + low;
    low = g * v + w;
    wobble += (random() * 2 - 1 - wobble) * 0.004;
    const shape = hump ? Math.sin(Math.PI * Math.min(t / hump, 1)) ** 2 : envelope(t, attack, decay);
    // A band this wide keeps this fraction of white noise's power.
    const width = Math.min((1.57 * hz * (type === 'low' ? 1 : k)) / (RATE / 2), 1);
    const level = (type === 'low' ? w : v * k) / Math.sqrt(width);
    out[start + i] += level * shape * gain * (1 + flutter * wobble * 12);
  }
}

/** A struck object: decaying partials, each `[hz, gain, decay]`. */
export function modes(out, partials, { at = 0, gain = 1, attack = 0.0008, phase = 0 } = {}) {
  const start = Math.round(at * RATE);
  for (const [hz, level, decay] of partials) {
    if (hz > RATE * 0.45) continue;
    const length = Math.min(out.length - start, Math.ceil((attack + decay * 8) * RATE));
    const step = (2 * Math.PI * hz) / RATE;
    for (let i = 0; i < length; i++) {
      out[start + i] += Math.sin(phase + step * i) * envelope(i / RATE, attack, decay) * level * gain;
    }
  }
}

/** A body that drops in pitch from `from` to `to` hertz; `drive` adds the overtones small speakers need. */
export function thump(out, { at = 0, gain = 1, from, to, drop = 0.03, attack = 0.002, decay = 0.1, drive = 0 }) {
  const start = Math.round(at * RATE);
  const length = Math.min(out.length - start, Math.ceil((attack + decay * 8) * RATE));
  let phase = 0;
  const norm = drive ? 1 / Math.tanh(drive) : 1;
  for (let i = 0; i < length; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * (to + (from - to) * Math.exp(-t / drop))) / RATE;
    // Driving the enveloped wave, so it cleans up as it fades.
    const wave = Math.sin(phase) * envelope(t, attack, decay);
    out[start + i] += (drive ? Math.tanh(wave * drive) * norm : wave) * gain;
  }
}

/** In-place second-order filter. */
export function biquad(x, b0, b1, b2, a1, a2) {
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    x[i] = y;
  }
}

export function highpass(x, hz) {
  const w = (2 * Math.PI * hz) / RATE;
  const c = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  biquad(x, (1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - alpha) / a0);
}

/**
 * Loudness of a mono sound in LUFS: ITU-R BS.1770 weighting over its loudest 200 ms, which is about
 * how long the ear adds up. A shorter sound is measured as if silence followed.
 */
export function loudness(samples) {
  const pad = Math.round(0.2 * RATE);
  const x = new Float32Array(samples.length + pad);
  x.set(samples);
  biquad(x, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
  biquad(x, 1, -2, 1, -1.99004745483398, 0.99007225036621);
  let sum = 0;
  let most = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i] * x[i];
    if (i >= pad) sum -= x[i - pad] * x[i - pad];
    if (sum > most) most = sum;
  }
  return -0.691 + 10 * Math.log10(most / pad + 1e-12);
}

export function peak(samples) {
  let most = 0;
  for (let i = 0; i < samples.length; i++) most = Math.max(most, Math.abs(samples[i]));
  return most;
}

/** Straight up to `knee`, then bends towards `ceiling` and never reaches it. */
export function soften(v, knee = 0.6, ceiling = 0.89) {
  const a = Math.abs(v);
  if (a <= knee) return v;
  const room = ceiling - knee;
  return Math.sign(v) * (knee + room * Math.tanh((a - knee) / room));
}

/** Removes rumble, closes both ends on silence and brings the sound to `target` LUFS. */
export function finish(out, target, fade = 0.012) {
  highpass(out, 28);
  const n = Math.min(Math.round(fade * RATE), out.length);
  for (let i = 0; i < n; i++) out[out.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
  // Softening the peaks costs loudness, so settle on the level in a few rounds.
  const dry = out.slice();
  let gain = 1;
  for (let round = 0; round < 5; round++) {
    gain *= 10 ** ((target - loudness(out)) / 20);
    for (let i = 0; i < out.length; i++) out[i] = soften(dry[i] * gain);
  }
  return out;
}
