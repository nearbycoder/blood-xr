// Makes every sound of the mill from arithmetic and writes them beside it: node demos/crusher/sounds.mjs (needs ffmpeg)
import { modes, noise, thump } from '../../host/audio/dsp.js';
import { bakeFiles, hall as room, swell, tone } from '../../tools/sounds.mjs';

const TAU = Math.PI * 2;

/** The mill's bare walls. */
const hall = (out, wet, size = 1.6) => room(out, wet, size, { back: [0.74, 0.72, 0.70, 0.69], bright: 0.38 });

/** Metal that slips and catches: many small knocks, close together, that ring at a wandering pitch. */
function creak(out, r, { at = 0, length, from, to, gap, ring = 0.02, gain = 1 }) {
  for (let t = 0; t < length; t += gap * (0.6 + r() * 0.8)) {
    const u = t / length;
    const f = (from + (to - from) * u) * (0.96 + r() * 0.08);
    modes(out, [[f, 1, ring], [f * 2.37, 0.6, ring * 0.7], [f * 4.13, 0.4, ring * 0.4], [f * 6.7, 0.2, ring * 0.25]], { at: at + t, gain: gain * Math.sin(Math.PI * Math.min(u * 0.9 + 0.1, 1)) * (0.5 + r() * 0.5) });
  }
}

/** Sheet metal struck: a crowd of partials that don't fit together. */
function sheet(out, r, { at = 0, low, count = 14, ring, gain = 1 }) {
  modes(out, Array.from({ length: count }, (_, k) => [low * (1 + k * 0.83 + r() * 0.5), (0.5 + r() * 0.5) / (1 + k * 0.22), ring / (1 + k * 0.28)]), { at, gain });
}

const SOUNDS = {
  // The arms. The hum is played over and over while they work, a little before the last one has gone.
  hum: [0.46, -27, (o, r) => { const s = (t) => Math.sin(Math.PI * Math.min(t / 0.45, 1)) ** 2; tone(o, { length: 0.45, hz: (t) => 96 + 6 * Math.sin(TAU * 31 * t), overtones: [0.7, 1, 0.5, 0.7, 0.3, 0.35, 0.2, 0.2, 0.1, 0.12], shape: s, gain: 0.6 }); noise(o, r, { gain: 0.55, hump: 0.45, from: 900, q: 1.1, flutter: 0.4 }); }],
  grab: [0.5, -19, (o, r) => { thump(o, { gain: 1, from: 190, to: 70, drop: 0.02, decay: 0.06, drive: 2 }); sheet(o, r, { low: 410, count: 9, ring: 0.10, gain: 0.6 }); noise(o, r, { at: 0.03, gain: 0.35, attack: 0.02, decay: 0.06, from: 3400, to: 1600, q: 0.8 }); }],
  groan: [0.62, -22, (o, r) => { creak(o, r, { length: 0.52, from: 210, to: 330, gap: 0.013, ring: 0.03 }); creak(o, r, { at: 0.04, length: 0.45, from: 620, to: 840, gap: 0.021, ring: 0.018, gain: 0.4 }); }],
  rip: [1.1, -15, (o, r) => { thump(o, { gain: 0.9, from: 210, to: 58, drop: 0.03, decay: 0.09, drive: 2.4 }); for (let i = 0; i < 20; i++) noise(o, r, { at: i * 0.016 + r() * 0.008, gain: 0.9 - i * 0.035, decay: 0.012, from: 1400 + r() * 3200, q: 0.8 }); sheet(o, r, { at: 0.05, low: 290, count: 16, ring: 0.30, gain: 0.55 }); creak(o, r, { at: 0.02, length: 0.3, from: 900, to: 380, gap: 0.011, ring: 0.02, gain: 0.7 }); hall(o, 0.5); }],
  // Blows.
  blow: [0.95, -14, (o, r) => { thump(o, { gain: 1.3, from: 165, to: 44, drop: 0.035, decay: 0.12, drive: 2.6 }); noise(o, r, { gain: 0.8, decay: 0.025, from: 1500, to: 400, type: 'low' }); sheet(o, r, { low: 176, count: 15, ring: 0.24, gain: 0.5 }); for (let i = 0; i < 6; i++) noise(o, r, { at: 0.03 + r() * 0.14, gain: 0.25, decay: 0.007, from: 1800 + r() * 2600 }); hall(o, 0.45); }],
  glass: [1.1, -18, (o, r) => { noise(o, r, { gain: 0.8, decay: 0.014, from: 5200, q: 0.7 }); for (let i = 0; i < 26; i++) { const f = 2300 + r() * 5200; modes(o, [[f, 0.8, 0.05 + r() * 0.05], [f * 1.62, 0.4, 0.03]], { at: 0.004 + (r() ** 2) * 0.6, gain: 0.25 + r() * 0.4 }); } hall(o, 0.3); }],
  drop: [0.75, -20, (o, r) => { thump(o, { gain: 0.6, from: 230, to: 90, drop: 0.015, decay: 0.04, drive: 1.6 }); sheet(o, r, { low: 340, count: 13, ring: 0.18, gain: 0.7 }); sheet(o, r, { at: 0.12, low: 390, count: 10, ring: 0.12, gain: 0.35 }); sheet(o, r, { at: 0.19, low: 410, count: 8, ring: 0.09, gain: 0.2 }); noise(o, r, { gain: 0.3, attack: 0.004, decay: 0.05, from: 2300, to: 700, type: 'low' }); hall(o, 0.4); }],
  land: [1.5, -13, (o, r) => { thump(o, { gain: 1.5, from: 130, to: 36, drop: 0.05, decay: 0.2, drive: 2.8 }); noise(o, r, { gain: 0.8, decay: 0.05, from: 900, to: 250, type: 'low' }); sheet(o, r, { low: 150, count: 16, ring: 0.26, gain: 0.5 }); for (let i = 0; i < 9; i++) sheet(o, r, { at: 0.09 + i * 0.055 + r() * 0.03, low: 420 + r() * 500, count: 5, ring: 0.05, gain: 0.35 - i * 0.03 }); noise(o, r, { at: 0.04, gain: 0.4, attack: 0.02, decay: 0.16, from: 3000, to: 700, sweep: 0.4 }); hall(o, 0.7); }],
  // The rollers. They turn over a grain that repeats, and bite.
  roll: [0.62, -23, (o, r) => { noise(o, r, { gain: 1, hump: 0.61, from: 150, q: 0.7, type: 'low', flutter: 0.6 }); for (let i = 0; i < 4; i++) { modes(o, [[118, 0.7, 0.05], [241, 0.45, 0.04], [387, 0.3, 0.025], [911, 0.12, 0.012]], { at: 0.11 + i * 0.12, gain: 0.5 * Math.sin(Math.PI * (0.2 + i * 0.2)) }); } }],
  bite: [1.0, -14, (o, r) => { thump(o, { gain: 1.1, from: 120, to: 40, drop: 0.04, decay: 0.14, drive: 3 }); creak(o, r, { length: 0.42, from: 520, to: 190, gap: 0.009, ring: 0.022, gain: 0.8 }); for (let i = 0; i < 24; i++) noise(o, r, { at: i * 0.015 + r() * 0.012, gain: 0.7 - i * 0.022, decay: 0.011, from: 600 + r() * 2600, q: 0.7 }); sheet(o, r, { at: 0.02, low: 210, count: 12, ring: 0.15, gain: 0.35 }); hall(o, 0.4); }],
  jam: [1.7, -15, (o, r) => { thump(o, { gain: 1.2, from: 200, to: 50, drop: 0.03, decay: 0.12, drive: 3 }); creak(o, r, { at: 0.03, length: 0.9, from: 1250, to: 760, gap: 0.007, ring: 0.02, gain: 0.7 }); tone(o, { at: 0.05, length: 1.4, hz: (t) => 34 + 74 * Math.exp(-t * 2.2), overtones: [0.4, 0.8, 0.9, 0.6, 0.6, 0.4, 0.3, 0.2], shape: swell(1.4, 0.03, 0.5), gain: 0.32 }); hall(o, 0.5); }],
  hiss: [1.2, -21, (o, r) => { noise(o, r, { gain: 1, attack: 0.012, decay: 0.24, from: 5200, to: 2600, sweep: 0.9, q: 0.6, flutter: 0.3 }); noise(o, r, { gain: 0.3, attack: 0.01, decay: 0.1, from: 900, to: 400 }); }],
  boom: [2.4, -11, (o, r) => { noise(o, r, { gain: 1.2, attack: 0.002, decay: 0.05, from: 3200, to: 500, sweep: 0.2, type: 'low' }); thump(o, { gain: 1.8, from: 120, to: 27, drop: 0.09, decay: 0.34, drive: 3 }); noise(o, r, { at: 0.02, gain: 1.1, attack: 0.03, decay: 0.32, from: 700, to: 110, sweep: 1, type: 'low', flutter: 0.7 }); for (let i = 0; i < 14; i++) sheet(o, r, { at: 0.35 + r() * 1.1, low: 500 + r() * 1300, count: 5, ring: 0.06, gain: 0.08 + r() * 0.12 }); hall(o, 0.9, 2); }],
  // The hoist.
  fall: [0.95, -20, (o, r) => { modes(o, [[690, 0.7, 0.05], [1610, 0.5, 0.04], [2950, 0.3, 0.02]]); thump(o, { gain: 0.6, from: 220, to: 90, drop: 0.015, decay: 0.04, drive: 1.6 }); for (let i = 0; i < 12; i++) modes(o, [[1700 + r() * 1700, 0.7, 0.02], [3900 + r() * 900, 0.3, 0.012]], { at: 0.06 + i * 0.042 + r() * 0.01, gain: 0.35 + r() * 0.35 }); noise(o, r, { at: 0.1, gain: 0.5, hump: 0.7, from: 300, to: 900, sweep: 0.6 }); }],
  bale: [1.2, -16, (o, r) => { thump(o, { gain: 1.4, from: 105, to: 42, drop: 0.03, decay: 0.12, drive: 2.2 }); sheet(o, r, { low: 230, count: 8, ring: 0.06, gain: 0.4 }); noise(o, r, { gain: 0.4, decay: 0.04, from: 600, to: 200, type: 'low' }); thump(o, { at: 0.17, gain: 0.4, from: 100, to: 50, drop: 0.02, decay: 0.06, drive: 2 }); hall(o, 0.5); }],
  // The shift.
  horn: [1.7, -17, (o) => { for (const f of [146.8, 185, 220]) tone(o, { length: 1.5, hz: (t) => f * (1 - 0.09 * Math.exp(-t * 14) - 0.05 * Math.max(t - 1.3, 0)), overtones: [0.7, 1, 0.8, 0.6, 0.55, 0.35, 0.28, 0.2, 0.12], shape: swell(1.5, 0.045, 0.28), gain: 0.3 }); hall(o, 0.7, 2); }],
  done: [1.4, -18, (o) => { for (const [at, k] of [[0, 1], [0.09, 1.335], [0.18, 2]]) modes(o, [[659 * k, 1, 0.34], [1318 * k, 0.45, 0.22], [1977 * k, 0.24, 0.12], [3520 * k, 0.12, 0.06]], { at }); }],
  point: [0.4, -23, (o) => { modes(o, [[784, 1, 0.09], [1568, 0.5, 0.06], [2360, 0.24, 0.03], [4700, 0.1, 0.012]]); }],
  miss: [0.7, -21, (o) => { for (const [at, f] of [[0, 220], [0.15, 164.8]]) tone(o, { at, length: 0.26, hz: f, overtones: [1, 0.7, 0.5, 0.35, 0.2], shape: swell(0.26, 0.012, 0.16) }); }],
  tick: [0.12, -22, (o, r) => { modes(o, [[1180, 1, 0.012], [2480, 0.6, 0.007], [410, 0.5, 0.012]]); noise(o, r, { gain: 0.3, decay: 0.003, from: 4200 }); }],
};

bakeFiles(import.meta.url, 'crusher', SOUNDS, { prefix: 'mill-' });
