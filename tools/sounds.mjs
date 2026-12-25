// For the scripts that make a world's sounds from arithmetic (`demos/*/sounds.mjs`, `engine/*/sounds.mjs`): a few
// instruments on top of host/audio/dsp.js, and what turns them into files or text and writes `sounds.blood`.
// It is here and not in dsp.js because every page downloads that.
//
// The same script gives the same bytes every time, so that only a sound somebody changed shows up as changed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { finish, highpass, RATE, seconds, seeded } from '../host/audio/dsp.js';
import { thin } from './thin.mjs';

const TAU = Math.PI * 2;

// ── Instruments ─────────────────────────────────────────────────────────────────────────────────

/**
 * A voice whose pitch follows `hz(t)`, with overtones, that swells over `length` seconds and fades. `rough` from 0 to 1
 * makes it buzz, `buzz` times a second. `rise` is how long it takes to begin, and a small `power` holds it for longer.
 */
export function voice(out, { at = 0, length, hz, gain, overtones, rough = 0, buzz = 83, rise = 0.018, power = 0.7 }) {
  let phase = 0;
  for (let i = 0; i < length * RATE; i++) {
    const t = i / RATE;
    phase += (TAU * hz(t)) / RATE;
    const shape = Math.min(t / rise, 1) * Math.sin(Math.PI * Math.min(t / length, 1)) ** power;
    const shake = 1 - rough * (0.5 + 0.5 * Math.sin(TAU * buzz * t));
    let v = 0;
    overtones.forEach((level, k) => { v += level * Math.sin(phase * (k + 1)); });
    out[Math.round(at * RATE) + i] += v * shape * shake * gain;
  }
}

/** How loud a tone of `length` seconds is at `t`: straight up in `up` seconds, straight down in the last `down`. */
export const swell = (length, up, down) => (t) => Math.min(t / up, 1) * Math.min(Math.max((length - t) / down, 0), 1);

/**
 * A tone built from overtones, `shape(t)` loud, with its pitch a number or following `hz(t)`. With `breath`, air goes
 * through it, and `random` has to be given.
 */
export function tone(out, { at = 0, length, hz, overtones, shape, gain = 1, breath = 0, random = null }) {
  const start = Math.round(at * RATE);
  const n = Math.min(out.length - start, Math.floor(length * RATE));
  let phase = 0;
  let air = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    phase += (TAU * (typeof hz === 'function' ? hz(t) : hz)) / RATE;
    let v = 0;
    for (let k = 0; k < overtones.length; k++) v += overtones[k] * Math.sin(phase * (k + 1));
    if (random) air += (random() * 2 - 1 - air) * 0.35;
    out[start + i] += (v + air * breath) * shape(t) * gain;
  }
}

/**
 * A room behind the sound: four echoes that go round and get darker. `size` is 1 for a small hall, `back` how much of
 * each echo comes back, and `bright` how much of its treble.
 */
export function hall(out, wet, size = 1, { back = [0.77, 0.75, 0.73, 0.72], bright = 0.42 } = {}) {
  const dry = out.slice();
  [29.7, 37.1, 41.1, 43.7].forEach((ms, n) => {
    const d = Math.round((ms * size * RATE) / 1000);
    const line = new Float32Array(d);
    let low = 0;
    for (let i = 0, k = 0; i < out.length; i++, k = (k + 1) % d) {
      const v = line[k];
      low += (v - low) * bright;
      line[k] = dry[i] + low * back[n];
      out[i] += v * wet * 0.35;
    }
  });
}

// ── Files ───────────────────────────────────────────────────────────────────────────────────────

/** A mono wav file around samples that are bytes already. */
export function riff(data, rate, bits) {
  const b = Buffer.alloc(44);
  const wide = bits / 8;
  b.write('RIFF', 0); b.writeUInt32LE(36 + data.length, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * wide, 28); b.writeUInt16LE(wide, 32); b.writeUInt16LE(bits, 34);
  b.write('data', 36); b.writeUInt32LE(data.length, 40);
  return Buffer.concat([b, data]);
}

/** Samples from -1 to 1 as a wav of 16 bits. `full` is what 1 becomes. */
export function wav16(x, rate, full = 32767) {
  const b = Buffer.alloc(x.length * 2);
  x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * full), i * 2));
  return riff(b, rate, 16);
}

/**
 * Samples as a wav of 8 bits, which are few. With `carry`, part of each error goes into the next sample, which moves
 * the hiss up to where it is masked.
 */
export function wav8(x, rate, carry = false) {
  const b = Buffer.alloc(x.length);
  let error = 0;
  x.forEach((v, i) => {
    const want = 128 + v * 127 - error;
    const byte = Math.max(0, Math.min(255, Math.round(want)));
    if (carry) error = (byte - want) * 0.7;
    b.writeUInt8(byte, i);
  });
  return riff(b, rate, 8);
}

/** Half the samples, with what they can't hold taken out first. */
export function halve(x) {
  const reach = 16;
  const taps = Array.from({ length: reach * 2 + 1 }, (_, i) => {
    const d = i - reach;
    return (d ? Math.sin(Math.PI * d * 0.46) / (Math.PI * d) : 0.46) * (0.5 + 0.5 * Math.cos((Math.PI * d) / (reach + 1)));
  });
  return Float32Array.from({ length: x.length >> 1 }, (_, i) => {
    let sum = 0;
    for (let k = -reach; k <= reach; k++) sum += (x[i * 2 + k] ?? 0) * taps[k + reach];
    return sum;
  });
}

// ── Bakers ──────────────────────────────────────────────────────────────────────────────────────

/** What a module can hand the host at a time. */
const LIMIT = 4096;

/**
 * Writes each sound into `sounds.blood` beside `url` as a constant with a data URL, for a module that needs no files.
 * `sounds` is `{ NAME: { says, rate, length, level, make(out, random) } }`, with `level` in LUFS and `rate` in samples a
 * second: 8 bits each, so what fits in 4 KB is about 3,000 of them.
 *
 *   named     what a constant is called, from the sound's name
 *   carry     see `wav8`
 *   limit     the most bytes of text for one, or Infinity for a game that hands them over by itself
 *   most      the most samples of one, which is cut there
 *   before    changes the samples of a sound before they are levelled: `(out, sound)`
 *   thinner   the filter for the lower rate: `(samples, by)`
 *   after     what else goes into the file, from the list of names
 */
export function bakeText(url, namespace, sounds, { named = (n) => n, carry = false, limit = LIMIT, most = Infinity, before = null, thinner = thin, after = () => '' } = {}) {
  let text = `/// Written by sounds.mjs.\nnamespace ${namespace}\n`;
  for (const [name, sound] of Object.entries(sounds)) {
    const { says, rate, length, level, make } = sound;
    const out = seconds(Math.min(length, most / rate));
    make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
    before?.(out, sound);
    const data = `data:audio/wav;base64,${wav8(thinner(finish(out, level), RATE / rate), rate, carry).toString('base64')}`;
    if (data.length > limit) throw new Error(`${name} is ${data.length} bytes of text, over ${limit}`);
    text += `\n/// ${says}\nconst ${named(name)}: str = "${data}"\n`;
  }
  text += after(Object.keys(sounds));
  writeFileSync(new URL('./sounds.blood', url), text);
  console.log(`${Object.keys(sounds).length} sounds, ${(text.length / 1024).toFixed(1)} KB of text`);
}

/**
 * Writes each sound to `sounds/<prefix><name>.ogg` beside `url`, and a `Sounds` with a `load` to `sounds.blood`. Needs
 * ffmpeg. `sounds` is `{ name: [seconds, loudness in LUFS, make(out, random)] }`.
 *
 *   seed      what the random numbers of the first begin with, twice that for the second, and so on
 *   bits      bits a second, as ffmpeg takes them
 *   apart     load them through a function that isn't copied into each place, which is smaller from about ten on
 */
export function bakeFiles(url, namespace, sounds, { prefix = '', seed = 7919, bits = '64k', apart = true } = {}) {
  const here = new URL('./sounds/', url);
  mkdirSync(here, { recursive: true });
  const names = Object.keys(sounds);
  let total = 0;
  names.forEach((name, i) => {
    const [length, level, make] = sounds[name];
    const out = seconds(length);
    make(out, seeded(seed * (i + 1)));
    highpass(out, 32);
    const file = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', bits, '-fflags', '+bitexact', '-flags:a', '+bitexact', '-map_metadata', '-1', '-f', 'ogg', 'pipe:1'], { input: wav16(halve(finish(out, level)), RATE / 2) });
    total += file.length;
    writeFileSync(new URL(`${prefix}${name}.ogg`, here), file);
  });
  const load = (n) => (apart ? `one(mut w, "sounds/${prefix}${n}.ogg")` : `w.load_sound("sounds/${prefix}${n}.ogg")`);
  writeFileSync(new URL('./sounds.blood', url), `/// Written by sounds.mjs, with the files in sounds/.
namespace ${namespace}

@derive(Copy)
pub struct Sounds {
${names.map((n) => `    pub ${n}: u32`).join('\n')}
}
${apart ? '\n@inline(never)\npriv fn one(mut w: bxr.World, file: str) -> u32 { w.load_sound(file) }\n' : ''}
pub fn Sounds.load(mut w: bxr.World) -> Sounds {
    Sounds {
${names.map((n) => `        ${n}: ${load(n)}`).join('\n')}
    }
}
`);
  console.log(`${names.length} sounds, ${(total / 1024).toFixed(0)} KB`);
}
