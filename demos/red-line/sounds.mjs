// Rebuild the synthesized instruments and effects with node demos/red-line/sounds.mjs (needs ffmpeg).
// The MP3s loaded by audio.blood are separate recordings.
// The instruments are one note each. The waltz in tune.blood plays them higher and lower.
import { biquad, modes, noise, RATE, thump } from '../../host/audio/dsp.js';
import { bakeFiles, hall, swell, tone } from '../../tools/sounds.mjs';

const TAU = Math.PI * 2;

/** A buzzing voice through the resonances of a mouth: `mouth` is [hz, narrowness, level] three times. */
function mouth(out, { at = 0, length, hz, mouth: formants, shape, gain = 1, rough = 0, random }) {
  const n = Math.floor(length * RATE);
  const buzz = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    phase += hz(t) / RATE;
    const p = phase % 1;
    buzz[i] = (Math.exp(-p * 7) * (1 - p) * 2 - 0.27) + (random() * 2 - 1) * rough;
  }
  for (const [f, q, level] of formants) {
    const x = buzz.slice();
    const w = (TAU * f) / RATE;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    biquad(x, alpha / a0, 0, -alpha / a0, (-2 * Math.cos(w)) / a0, (1 - alpha) / a0);
    const start = Math.round(at * RATE);
    for (let i = 0; i < n && start + i < out.length; i++) out[start + i] += x[i] * shape(i / RATE) * level * gain;
  }
}

const vowel = { ah: [[730, 7, 1], [1090, 9, 0.6], [2440, 12, 0.25]], oo: [[310, 6, 1], [870, 9, 0.35], [2240, 12, 0.08]], eh: [[530, 7, 1], [1840, 10, 0.5], [2480, 12, 0.25]] };

const SOUNDS = {
  // Instruments. Each is middle C or an octave from it, as tune.blood knows.
  calliope: [0.62, -19, (o, r) => { tone(o, { length: 0.6, hz: (t) => 523.25 * (1 - 0.03 * Math.exp(-t * 60)) * (1 + 0.004 * Math.sin(TAU * 6 * t)), overtones: [1, 0.34, 0.22, 0.05], shape: swell(0.6, 0.025, 0.16), breath: 0.7, random: r }); noise(o, r, { gain: 0.5, decay: 0.02, from: 2600, q: 1 }); }],
  box: [1.5, -20, (o) => modes(o, [[1046.5, 1, 0.42], [2093.7, 0.34, 0.22], [3150, 0.12, 0.10], [5890, 0.22, 0.05], [8200, 0.08, 0.02]])],
  harpsichord: [0.9, -20, (o, r) => { modes(o, Array.from({ length: 22 }, (_, k) => [261.63 * (k + 1) * (1 + 0.00018 * k * k), 1 / (1 + k * 0.45) * (0.55 + 0.45 * Math.abs(Math.sin((k + 1) * 0.41))), 0.34 / (1 + k * 0.16)])); noise(o, r, { gain: 0.35, decay: 0.006, from: 3800, q: 0.7 }); }],
  pipe: [1.15, -19, (o, r) => { tone(o, { length: 1.1, hz: (t) => 261.63 * (1 + 0.002 * Math.sin(TAU * 5.4 * t)), overtones: [1, 0.72, 0.42, 0.44, 0.16, 0.24, 0.07, 0.20, 0.04, 0.07], shape: swell(1.1, 0.045, 0.3), breath: 0.22, random: r }); tone(o, { length: 1.1, hz: 263.0, overtones: [0.3, 0.28, 0.2, 0.18], shape: swell(1.1, 0.06, 0.3), random: r }); noise(o, r, { gain: 0.25, attack: 0.004, decay: 0.03, from: 1800, q: 0.9 }); hall(o, 0.5, 1.6); }],
  pedal: [1.5, -18, (o, r) => { tone(o, { length: 1.3, hz: 65.41, overtones: [1, 0.8, 0.55, 0.5, 0.3, 0.32, 0.16, 0.24, 0.10, 0.12], shape: swell(1.3, 0.07, 0.35), breath: 0.12, random: r }); hall(o, 0.4, 1.8); }],
  choir: [2.6, -21, (o, r) => { for (const [k, d] of [[1, 0], [1.006, 1.3], [0.994, 2.6], [2.003, 4]]) mouth(o, { length: 2.4, hz: (t) => 261.63 * k * (1 + 0.007 * Math.sin(TAU * 5.1 * t + d)), mouth: vowel.ah, shape: swell(2.4, 0.42, 0.9), gain: k > 1.5 ? 0.35 : 1, rough: 0.05, random: r }); hall(o, 0.9, 1.9); }],
  // What figures do.
  glass: [1.1, -20, (o, r) => { modes(o, [[2210, 1, 0.24], [3390, 0.6, 0.18], [5120, 0.45, 0.10], [7350, 0.22, 0.05]]); modes(o, [[2480, 0.7, 0.2], [4010, 0.4, 0.12]], { at: 0.013 }); noise(o, r, { gain: 0.3, decay: 0.004, from: 6500 }); }],
  rattle: [0.7, -21, (o, r) => { for (let i = 0; i < 13; i++) { const at = 0.02 + i * 0.038 + r() * 0.022; const f = 700 + r() * 1100; modes(o, [[f, 1, 0.011], [f * 1.83, 0.5, 0.007], [f * 2.9, 0.3, 0.004]], { at, gain: 0.5 + r() * 0.5 }); } }],
  chuckle: [1.5, -19, (o, r) => { for (let i = 0; i < 7; i++) mouth(o, { at: 0.03 + i * 0.165 + (i > 3 ? 0.03 * (i - 3) : 0), length: 0.13, hz: (t) => (158 - i * 7) * (1 - t * 1.1), mouth: i % 2 ? vowel.eh : vowel.ah, shape: swell(0.13, 0.014, 0.08), gain: 1 - i * 0.07, rough: 0.28, random: r }); hall(o, 0.45); }],
  coo: [0.75, -21, (o, r) => { mouth(o, { length: 0.62, hz: (t) => 640 + 260 * Math.sin(Math.min(t / 0.5, 1) * Math.PI) + 14 * Math.sin(TAU * 8 * t), mouth: [[700, 4, 1], [1500, 6, 0.3], [2600, 9, 0.1]], shape: swell(0.62, 0.05, 0.25), rough: 0.06, random: r }); hall(o, 0.4); }],
  gasp: [0.8, -23, (o, r) => { noise(o, r, { gain: 1, hump: 0.62, from: 900, to: 2600, sweep: 0.5, q: 1.4, flutter: 0.4 }); mouth(o, { at: 0.12, length: 0.4, hz: (t) => 260 + 260 * t, mouth: vowel.oo, shape: swell(0.4, 0.1, 0.2), gain: 0.25, rough: 0.5, random: r }); hall(o, 0.4); }],
  flap: [0.42, -24, (o, r) => { for (let i = 0; i < 4; i++) noise(o, r, { at: i * 0.085, gain: 1 - i * 0.12, hump: 0.07, from: 500 + r() * 300, to: 1500, sweep: 0.06, q: 0.9 }); }],
  scuttle: [0.6, -25, (o, r) => { for (let i = 0; i < 18; i++) modes(o, [[1900 + r() * 2300, 1, 0.004], [900 + r() * 500, 0.4, 0.006]], { at: i * 0.029 + r() * 0.01, gain: 0.4 + 0.6 * r() }); }],
  step: [0.4, -21, (o, r) => { thump(o, { gain: 0.8, from: 170, to: 70, drop: 0.02, decay: 0.05, drive: 1.6 }); modes(o, [[410, 0.6, 0.03], [905, 0.4, 0.018], [1770, 0.2, 0.008]]); noise(o, r, { gain: 0.3, decay: 0.012, from: 1500 }); }],
  gulp: [1.9, -18, (o, r) => { mouth(o, { length: 1.5, hz: (t) => 62 + 26 * Math.sin(t * 2.4) + 5 * Math.sin(TAU * 11 * t), mouth: [[260, 4, 1], [640, 6, 0.6], [1500, 8, 0.15]], shape: swell(1.5, 0.3, 0.6), rough: 0.35, random: r }); for (let i = 0; i < 16; i++) { const f = 180 + r() * 420; const at = 0.25 + r() * 1.3; tone(o, { at, length: 0.07, hz: (t) => f * (1 + t * 11), overtones: [1], shape: swell(0.07, 0.008, 0.05), gain: 0.5 }); } hall(o, 0.7, 1.5); }],
  // The carriage and what it runs on.
  clack: [0.35, -24, (o, r) => { for (const [at, g] of [[0, 1], [0.074, 0.75]]) { thump(o, { at, gain: 0.7 * g, from: 190, to: 95, drop: 0.012, decay: 0.03, drive: 1.4 }); modes(o, [[620, 0.35, 0.03], [1480, 0.22, 0.02], [2630, 0.10, 0.012]], { at, gain: g }); noise(o, r, { at, gain: 0.25 * g, decay: 0.008, from: 2100 }); } }],
  roll: [1.3, -27, (o, r) => { noise(o, r, { gain: 1, hump: 1.28, from: 130, q: 0.7, type: 'low', flutter: 0.8 }); noise(o, r, { gain: 0.28, hump: 1.28, from: 720, q: 1.6, flutter: 1 }); }],
  wind: [1.5, -26, (o, r) => { noise(o, r, { gain: 1, hump: 1.48, from: 420, via: 900, to: 480, sweep: 1.4, q: 1.3, flutter: 0.7 }); }],
  creak: [1.3, -23, (o, r) => { let at = 0.02; for (let i = 0; i < 44 && at < 1.15; i++) { const u = at / 1.15; const f = 330 + 260 * Math.sin(u * 3.4); modes(o, [[f, 1, 0.014], [f * 2.31, 0.55, 0.009], [f * 3.9, 0.3, 0.005]], { at, gain: 0.35 + 0.65 * Math.sin(u * Math.PI) }); at += 0.013 + 0.026 * (1 - Math.sin(u * Math.PI)) + r() * 0.006; } }],
  slam: [0.9, -18, (o, r) => { thump(o, { gain: 1, from: 150, to: 52, drop: 0.03, decay: 0.09, drive: 2 }); noise(o, r, { gain: 0.7, decay: 0.03, from: 900, to: 300, type: 'low' }); modes(o, [[240, 0.4, 0.07], [530, 0.25, 0.04]]); thump(o, { at: 0.16, gain: 0.35, from: 130, to: 60, drop: 0.03, decay: 0.05, drive: 1.5 }); hall(o, 0.4, 1.3); }],
  lever: [0.6, -19, (o, r) => { for (let i = 0; i < 3; i++) modes(o, [[1240 + i * 130, 0.6, 0.012], [2900, 0.3, 0.006]], { at: i * 0.055, gain: 0.6 }); thump(o, { at: 0.17, gain: 1, from: 210, to: 74, drop: 0.02, decay: 0.07, drive: 1.8 }); modes(o, [[690, 0.5, 0.06], [1610, 0.35, 0.05], [3150, 0.2, 0.03]], { at: 0.17 }); noise(o, r, { at: 0.17, gain: 0.3, decay: 0.012, from: 2500 }); }],
  bell: [1.9, -18, (o) => { for (const [at, g] of [[0, 1], [0.11, 0.45]]) modes(o, [[1396, 1, 0.55], [2790, 0.55, 0.34], [3770, 0.42, 0.22], [5630, 0.24, 0.12], [7480, 0.12, 0.06]], { at, gain: g }); }],
  tick: [0.12, -25, (o, r) => { modes(o, [[1750, 1, 0.006], [3300, 0.6, 0.004], [560, 0.5, 0.010]]); noise(o, r, { gain: 0.3, decay: 0.003, from: 4200 }); }],
  chain: [0.45, -23, (o, r) => { for (let i = 0; i < 5; i++) modes(o, [[1900 + r() * 1700, 0.8, 0.028], [4200 + r() * 900, 0.4, 0.014], [820, 0.4, 0.02]], { at: i * 0.045 + r() * 0.012, gain: 0.4 + r() * 0.6 }); thump(o, { gain: 0.6, from: 160, to: 80, drop: 0.02, decay: 0.05, drive: 1.5 }); }],
  // Moments.
  splash: [0.9, -20, (o, r) => { thump(o, { gain: 0.5, from: 200, to: 60, drop: 0.03, decay: 0.05, drive: 2 }); noise(o, r, { gain: 0.9, attack: 0.004, decay: 0.09, from: 2600, to: 500, sweep: 0.2, type: 'low' }); for (let i = 0; i < 16; i++) { const f = 480 + r() * 1100; tone(o, { at: 0.06 + r() * 0.6, length: 0.035, hz: (t) => f * (1 + t * 20), overtones: [1], shape: swell(0.035, 0.004, 0.02), gain: 0.22 }); } hall(o, 0.5, 1.4); }],
  drip: [0.7, -27, (o) => { tone(o, { length: 0.05, hz: (t) => 900 + 14000 * t * t * 9, overtones: [1], shape: swell(0.05, 0.003, 0.035) }); hall(o, 1.2, 1.6); }],
  rip: [0.4, -24, (o, r) => { for (let i = 0; i < 26; i++) noise(o, r, { at: i * 0.011 + r() * 0.004, gain: 0.5 + r() * 0.5, decay: 0.004, from: 2200 + r() * 3000, q: 0.9 }); }],
  snap: [0.7, -18, (o, r) => { noise(o, r, { gain: 1, decay: 0.012, from: 2600, to: 900 }); modes(o, [[147, 0.9, 0.12], [294.6, 0.5, 0.09], [443, 0.3, 0.06], [742, 0.2, 0.03]]); hall(o, 0.4); }],
  whoosh: [0.9, -21, (o, r) => { noise(o, r, { gain: 1, hump: 0.85, from: 300, via: 1700, to: 260, sweep: 0.8, q: 1.2 }); }],
  boing: [1.0, -19, (o) => { tone(o, { length: 0.95, hz: (t) => 190 + 130 * Math.sin(TAU * 11 * t) * Math.exp(-t * 3), overtones: [1, 0.6, 0.45, 0.2, 0.2], shape: (t) => Math.exp(-t * 3.4) * Math.min(t / 0.004, 1) }); }],
  sting: [2.2, -13, (o, r) => { for (const f of [146.8, 155.6, 220, 233.1, 311.1, 466.2]) tone(o, { length: 1.9, hz: (t) => f * (1 + 0.05 * Math.exp(-t * 22)) * (1 + 0.006 * Math.sin(TAU * 7 * t)), overtones: [1, 0.8, 0.7, 0.5, 0.42, 0.3, 0.2, 0.15], shape: (t) => Math.min(t / 0.006, 1) * Math.exp(-t * 1.9), gain: 0.22, random: r }); thump(o, { gain: 1.3, from: 160, to: 42, drop: 0.05, decay: 0.24, drive: 2.4 }); noise(o, r, { gain: 0.8, decay: 0.12, from: 2600, to: 700, sweep: 0.3 }); hall(o, 0.6, 1.7); }],
  honk: [0.75, -18, (o, r) => { for (const [at, l, f] of [[0, 0.17, 311], [0.22, 0.42, 233]]) tone(o, { at, length: l, hz: (t) => f * (1 - 0.12 * Math.exp(-t * 40)), overtones: [1, 0.9, 0.8, 0.55, 0.5, 0.3, 0.25, 0.12], shape: swell(l, 0.012, 0.09), breath: 0.2, random: r }); }],
  flash: [1.2, -19, (o, r) => { noise(o, r, { gain: 1, attack: 0.002, decay: 0.05, from: 4200, to: 900, sweep: 0.15 }); thump(o, { gain: 0.8, from: 220, to: 70, drop: 0.02, decay: 0.05, drive: 2 }); tone(o, { at: 0.12, length: 0.95, hz: (t) => 2400 + 3600 * t, overtones: [1], shape: swell(0.95, 0.3, 0.4), gain: 0.07 }); }],
  flare: [0.9, -23, (o, r) => { noise(o, r, { gain: 1, attack: 0.05, decay: 0.11, from: 240, to: 900, sweep: 0.25, type: 'low', flutter: 0.6 }); noise(o, r, { gain: 0.4, attack: 0.02, decay: 0.05, from: 2800, q: 0.8 }); hall(o, 0.5, 1.5); }],
  pop: [0.5, -21, (o, r) => { thump(o, { gain: 1, from: 420, to: 130, drop: 0.012, decay: 0.03, drive: 1.4 }); for (let i = 0; i < 9; i++) noise(o, r, { at: 0.03 + r() * 0.3, gain: 0.25, decay: 0.006, from: 3200 + r() * 3000 }); }],
  // What came later. Each name seeds its own noise by its place in this list, so new ones go at the end.
  squeak: [0.32, -23, (o, r) => { tone(o, { length: 0.11, hz: (t) => 2300 + 1500 * Math.sin(Math.min(t / 0.11, 1) * Math.PI), overtones: [1, 0.3, 0.12], shape: swell(0.11, 0.008, 0.05), breath: 0.3, random: r }); tone(o, { at: 0.13, length: 0.15, hz: (t) => 2900 - 5200 * t, overtones: [1, 0.35, 0.1], shape: swell(0.15, 0.008, 0.09), gain: 0.8, breath: 0.3, random: r }); }],
  brake: [0.75, -23, (o, r) => { tone(o, { length: 0.72, hz: (t) => 1720 + 60 * Math.sin(TAU * 27 * t) + 40 * Math.sin(TAU * 11 * t), overtones: [1, 0.55, 0.4, 0.1], shape: swell(0.72, 0.09, 0.3), gain: 0.35, random: r }); tone(o, { length: 0.72, hz: (t) => 1235 + 45 * Math.sin(TAU * 33 * t), overtones: [1, 0.7, 0.3], shape: swell(0.72, 0.05, 0.3), gain: 0.25, random: r }); noise(o, r, { gain: 0.8, hump: 0.7, from: 2600, q: 0.9, flutter: 0.9 }); }],
  purr: [1.3, -21, (o, r) => { for (let i = 0; i < 27; i++) { const at = 0.02 + i * 0.044; const g = Math.sin((i / 27) * Math.PI); thump(o, { at, gain: 0.7 * g, from: 150, to: 84, drop: 0.014, decay: 0.022, drive: 1.3 }); noise(o, r, { at, gain: 0.16 * g, decay: 0.012, from: 620, q: 1.2 }); } hall(o, 0.3); }],
  fruit: [0.5, -20, (o, r) => { thump(o, { gain: 0.9, from: 260, to: 88, drop: 0.016, decay: 0.045, drive: 1.8 }); noise(o, r, { gain: 0.9, attack: 0.002, decay: 0.035, from: 1900, to: 420, sweep: 0.09, q: 0.9 }); for (let i = 0; i < 9; i++) { const f = 520 + r() * 900; tone(o, { at: 0.05 + r() * 0.22, length: 0.035, hz: (t) => f * (1 + 9 * t), overtones: [1, 0.2], shape: swell(0.035, 0.004, 0.02), gain: 0.22 + 0.2 * r(), random: r }); } }],
  clap: [0.6, -17, (o, r) => { for (const [at, g] of [[0, 1], [0.009, 0.7], [0.021, 0.4]]) noise(o, r, { at, gain: g, attack: 0.001, decay: 0.014, from: 1500, to: 900, q: 0.8 }); thump(o, { gain: 0.8, from: 240, to: 110, drop: 0.01, decay: 0.03, drive: 1.6 }); hall(o, 0.35, 1.7); }],
};

bakeFiles(import.meta.url, 'red_line', SOUNDS, { apart: false });
