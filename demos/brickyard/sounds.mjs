// Makes the yard's own sounds from arithmetic and writes them beside it: node demos/brickyard/sounds.mjs (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { finish, highpass, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

const TAU = Math.PI * 2;

/** Where a mouth rings, for each vowel. */
const VOWELS = { a: [850, 1350, 2900], e: [500, 2000, 2800], i: [320, 2500, 3300], u: [360, 800, 2500], o: [520, 950, 2600] };

/** One small voice that glides from one pitch and one vowel to the next. */
function say(out, r, { at = 0, length, pitch, vowels, gain = 1, shake = 0.02 }) {
  const start = Math.round(at * RATE);
  const n = Math.min(out.length - start, Math.floor(length * RATE));
  const along = (list, u) => { const x = u * (list.length - 1); const k = Math.min(Math.floor(x), list.length - 2); return [list[k], list[k + 1], x - k]; };
  const many = 14;
  const phase = new Float64Array(many + 1);
  const trill = 6.5 + r() * 2;
  let level = new Float64Array(many + 1);
  for (let i = 0; i < n; i++) {
    const t = i / RATE, u = t / length;
    const [p, q, k] = along(pitch, u);
    const hz = p * (q / p) ** k * (1 + shake * Math.sin(TAU * trill * t) * Math.min(t * 6, 1));
    if (i % 128 === 0) {
      const [v, w, m] = along(vowels, u);
      const ring = VOWELS[v].map((f, j) => f * (VOWELS[w][j] / f) ** m * 1.18);
      level = level.map((_, h) => (h ? ring.reduce((s, f, j) => s + [1, 0.55, 0.22][j] / (1 + ((h * hz - f) / (110 + 60 * j)) ** 2), 0.03) / h ** 0.35 : 0));
    }
    let v = 0;
    for (let h = 1; h <= many; h++) { phase[h] += (TAU * hz * h) / RATE; v += Math.sin(phase[h]) * level[h]; }
    out[start + i] += v * gain * Math.min(t / 0.018, 1) * Math.min((length - t) / 0.06, 1);
  }
}

/** A bright toy horn. */
function horn(out, { at, length, hz, gain = 1 }) {
  const start = Math.round(at * RATE);
  const n = Math.min(out.length - start, Math.floor(length * RATE));
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const shape = Math.min(t / 0.02, 1) * Math.min((length - t) / 0.12, 1) * (0.72 + 0.28 * Math.exp(-t * 6));
    let v = 0;
    for (let h = 1; h <= 9; h++) v += Math.sin(TAU * hz * h * t + Math.sin(TAU * 5.4 * t) * 0.05 * h) * Math.exp(-h * (0.32 + 0.25 * Math.exp(-t * 20))) * (h % 2 ? 1 : 0.8);
    out[start + i] += v * shape * gain;
  }
}

/** Open air: two late, dull echoes from the hills. */
function hills(out, wet) {
  const dry = out.slice();
  for (const [ms, k, dull] of [[190, 0.5, 0.10], [330, 0.34, 0.07], [520, 0.2, 0.05]]) {
    const d = Math.round((ms * RATE) / 1000);
    let low = 0;
    for (let i = d; i < out.length; i++) { low += (dry[i - d] - low) * dull; out[i] += low * wet * k; }
  }
}

/** A toy brick that falls on others. */
const clack = (o, r, at, gain) => { const f = 900 + r() * 1700; modes(o, [[f, 1, 0.012], [f * 2.31, 0.5, 0.007], [f * 0.47, 0.6, 0.016]], { at, gain }); noise(o, r, { at, gain: gain * 0.4, decay: 0.004, from: 2600 + r() * 2000 }); };

/** Name: seconds, loudness in LUFS, and how it is made. */
const SOUNDS = {
  // The little people.
  yay: [1.15, -19, (o, r) => { for (let i = 0; i < 6; i++) { const p = 330 + r() * 230; say(o, r, { at: r() * 0.12, length: 0.7 + r() * 0.3, pitch: [p, p * 1.55, p * 1.42, p * 1.1], vowels: ['i', 'e', 'i', 'i'], gain: 0.5, shake: 0.03 }); } for (let i = 0; i < 26; i++) noise(o, r, { at: 0.1 + r() * 0.8, gain: 0.13, decay: 0.008, from: 1500 + r() * 1400, q: 1.2 }); }],
  hi: [0.36, -24, (o, r) => say(o, r, { length: 0.3, pitch: [430, 620, 560], vowels: ['a', 'e', 'i'] })],
  oop: [0.26, -23, (o, r) => say(o, r, { length: 0.2, pitch: [340, 760], vowels: ['u', 'u'] })],
  eek: [0.62, -21, (o, r) => say(o, r, { length: 0.55, pitch: [690, 980, 520], vowels: ['a', 'a', 'o'], shake: 0.05 })],
  // Guns and what they do.
  gun: [1.5, -13, (o, r) => { noise(o, r, { gain: 1.4, decay: 0.012, from: 2600, to: 900, type: 'low' }); thump(o, { gain: 2, from: 170, to: 38, drop: 0.045, decay: 0.16, drive: 3.4 }); noise(o, r, { at: 0.008, gain: 1.0, attack: 0.01, decay: 0.12, from: 900, to: 160, sweep: 0.4, type: 'low', flutter: 0.5 }); hills(o, 1); }],
  bang: [2.3, -11, (o, r) => { noise(o, r, { gain: 1.6, decay: 0.03, from: 4200, to: 700, sweep: 0.12, type: 'low' }); thump(o, { gain: 2.2, from: 140, to: 27, drop: 0.08, decay: 0.32, drive: 3.4 }); noise(o, r, { at: 0.015, gain: 1.3, attack: 0.02, decay: 0.3, from: 1000, to: 110, sweep: 0.9, type: 'low', flutter: 0.7 }); for (let i = 0; i < 30; i++) clack(o, r, 0.25 + r() ** 1.5 * 1.4, 0.10 + r() * 0.14); hills(o, 1.2); }],
  thud: [0.7, -14, (o, r) => { thump(o, { gain: 1.5, from: 210, to: 55, drop: 0.022, decay: 0.08, drive: 2.8 }); noise(o, r, { gain: 0.6, decay: 0.03, from: 1500, to: 350, type: 'low' }); for (let i = 0; i < 14; i++) clack(o, r, 0.012 + r() ** 1.6 * 0.36, 0.35 - i * 0.015); }],
  crumble: [2.2, -15, (o, r) => { noise(o, r, { gain: 0.8, hump: 1.7, from: 260, to: 120, type: 'low', flutter: 0.8 }); for (let i = 0; i < 110; i++) { const t = r() ** 1.3 * 1.9; clack(o, r, t, (0.22 + r() * 0.35) * Math.sin(Math.PI * Math.min(t / 2.0 + 0.12, 1))); } thump(o, { at: 0.35, gain: 0.9, from: 110, to: 40, drop: 0.05, decay: 0.16, drive: 2 }); thump(o, { at: 0.8, gain: 0.7, from: 95, to: 38, drop: 0.05, decay: 0.18, drive: 2 }); hills(o, 0.6); }],
  slow: [1.1, -22, (o, r) => { noise(o, r, { gain: 1, attack: 0.05, decay: 0.3, from: 1800, to: 130, sweep: 0.8, type: 'low' }); thump(o, { gain: 1.2, from: 120, to: 30, drop: 0.3, decay: 0.32, drive: 1.6 }); }],
  // Battles.
  drum: [1.0, -17, (o, r) => { for (const at of [0, 0.2, 0.4]) { thump(o, { at, gain: at ? 0.8 : 1.1, from: 180, to: 72, drop: 0.03, decay: 0.12, drive: 1.8 }); noise(o, r, { at, gain: 0.3, decay: 0.02, from: 700, type: 'low' }); } hills(o, 0.5); }],
  won: [1.9, -17, (o) => { const g = 392; for (const [at, n, l] of [[0, 1, 0.14], [0.15, 1, 0.14], [0.3, 1, 0.14], [0.45, 4 / 3, 0.36], [0.82, 1.26, 0.12], [0.95, 4 / 3, 0.12]]) horn(o, { at, length: l, hz: g * n, gain: 0.6 }); for (const n of [1, 4 / 3, 5 / 3, 2]) horn(o, { at: 1.09, length: 0.72, hz: g * n, gain: 0.36 }); hills(o, 0.5); }],
  lost: [1.2, -20, (o) => { for (const [at, hz, l] of [[0, 311, 0.24], [0.27, 294, 0.24], [0.54, 233, 0.6]]) horn(o, { at, length: l, hz, gain: 0.7 }); }],
  star: [0.9, -20, (o) => modes(o, [[1046, 1, 0.22], [2092, 0.5, 0.16], [3140, 0.25, 0.1], [5230, 0.14, 0.05]])],
};

/** Half the samples, with what they can't hold taken out first. */
function halve(x) {
  const reach = 16;
  const taps = Array.from({ length: reach * 2 + 1 }, (_, i) => { const d = i - reach; return (d ? Math.sin(Math.PI * d * 0.46) / (Math.PI * d) : 0.46) * (0.5 + 0.5 * Math.cos((Math.PI * d) / (reach + 1))); });
  return Float32Array.from({ length: x.length >> 1 }, (_, i) => { let sum = 0; for (let k = -reach; k <= reach; k++) sum += (x[i * 2 + k] ?? 0) * taps[k + reach]; return sum; });
}

function wav(x, rate) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}

const here = new URL('./sounds/', import.meta.url);
mkdirSync(here, { recursive: true });
const names = Object.keys(SOUNDS);
let total = 0;
names.forEach((name, i) => {
  const [length, level, make] = SOUNDS[name];
  const out = seconds(length);
  make(out, seeded(6151 * (i + 1)));
  highpass(out, 32);
  // Bit for bit the same each time, so that only a sound that was changed shows up as changed.
  const file = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '56k', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-map_metadata', '-1', '-f', 'ogg', 'pipe:1'], { input: wav(halve(finish(out, level)), RATE / 2) });
  total += file.length;
  writeFileSync(new URL(`yard-${name}.ogg`, here), file);
});
writeFileSync(new URL('./sounds.blood', import.meta.url), `/// Written by sounds.mjs, with the files in sounds/.
namespace brickyard

@derive(Copy)
pub struct Sounds {
${names.map((n) => `    pub ${n}: u32`).join('\n')}
}

@inline(never)
priv fn one(mut w: bxr.World, file: str) -> u32 { w.load_sound(file) }

pub fn Sounds.load(mut w: bxr.World) -> Sounds {
    Sounds {
${names.map((n) => `        ${n}: one(mut w, "sounds/yard-${n}.ogg")`).join('\n')}
    }
}
`);
console.log(`${names.length} sounds, ${(total / 1024).toFixed(0)} KB`);
