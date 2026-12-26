// Makes the sounds of Dry Fire: node demos/dry-fire/sounds.mjs [name...]
// It writes sounds/dry-*.ogg and the list of them in sounds.blood. Needs ffmpeg with libopus. With names it makes
// only those, for trying things out.
//
// A shot is three sounds. The report is the gun's own. What the hall and what the range give back comes from
// everywhere, so those are stereo and shared by all guns, and the game mixes them by where one stands.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { finish, highpass, loudness, modes, noise, RATE, seconds, seeded, soften, thump } from '../../host/audio/dsp.js';

const PREFIX = 'dry-';

// ── Tools ──────────────────────────────────────────────────────────────────────────────────────

/** One-pole low pass, in place. */
function dull(x, hz) {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / RATE);
  let y = 0;
  for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] = y; }
  return x;
}

/** Adds `x`, delayed and scaled, to `out`. */
function lay(out, x, at, gain) {
  const start = Math.round(at * RATE);
  const n = Math.min(x.length, out.length - start);
  for (let i = 0; i < n; i++) out[start + i] += x[i] * gain;
}

/** What a place, as a list of echoes, makes of a sound. */
function through(place, sound) {
  const out = new Float32Array(place.length + sound.length);
  for (let i = 0; i < place.length; i++) {
    const g = place[i];
    if (g === 0) continue;
    for (let k = 0; k < sound.length; k++) out[i + k] += g * sound[k];
  }
  return out;
}

// The partials of a small steel part lie as unevenly as those of a plate with free edges.
const PLATE = [1, 1.51, 1.94, 2.63, 3.17, 3.9, 4.48, 5.41, 6.2, 7.3, 8.6];

/** Steel meeting steel. `hz` is the lowest it rings at and `ring` for how long; `thud` is what is behind it. */
function part(out, random, { at = 0, gain = 1, hz = 2000, ring = 0.012, bright = 0.5, thud = 0 }) {
  noise(out, random, { at, gain: 0.9 * gain, attack: 0.0001, decay: 0.0007, from: 7000, q: 0.5 });
  noise(out, random, { at, gain: 0.5 * gain, attack: 0.0002, decay: 0.0028, from: hz * 1.4, q: 0.8 });
  modes(out, PLATE.map((r) => {
    const f = hz * r * (0.96 + 0.08 * random());
    return [f, (0.35 + 0.65 * random()) * r ** (bright - 1), ring * r ** -0.65 * (0.7 + 0.6 * random())];
  }), { at, gain: 0.34 * gain, attack: 0.0001, phase: 1.1 });
  if (thud) thump(out, { at, gain: 0.5 * thud * gain, from: 480, to: 185, drop: 0.005, attack: 0.0003, decay: 0.010, drive: 1.6 });
}

/** One surface dragged over another. It catches and lets go hundreds of times a second. */
function scrape(out, random, { at = 0, length, gain = 1, from = 2000, to = from, rough = 260, swell = 0.5 }) {
  const x = seconds(length);
  noise(x, random, { gain: 0.8, hump: length, from, to, sweep: length, q: 0.9 });
  noise(x, random, { gain: 0.35, hump: length, from: from * 2.6, to: to * 2.6, sweep: length, q: 1.2 });
  let grip = 1;
  let left = 0;
  for (let i = 0; i < x.length; i++) {
    if (left-- <= 0) { left = (RATE / rough) * (0.4 + 1.2 * random()); grip = 1; }
    grip *= 0.9935;
    const t = i / x.length;
    x[i] *= (0.28 + grip) * (1 - swell + swell * 2 * t);
  }
  lay(out, x, at, gain);
}

// ── Shots ──────────────────────────────────────────────────────────────────────────────────────

/**
 * What one hears a forearm behind a muzzle. A wave with a steep front whose push lasts `push` milliseconds,
 * and suction after; the same back from the bench, the floor and the roof; the gas that follows, whose treble
 * dies first; and the weight that one feels more than hears. An ear, like a microphone, is overloaded by it.
 */
function shot(o) {
  return (out, random) => {
    const { push, bright, dark, snap, gas, bark, weight, low, high, long, drive, hiss = 0, slow = 0 } = o;
    const wave = seconds(0.03);
    for (let i = 0; i < wave.length; i++) {
      const t = i / RATE - slow;
      const p = push / 1000;
      wave[i] = t < 0 ? Math.max(0, 1 + t / slow) ** 2 * 0.9 : (1 - t / p) * Math.exp(-t / p);
    }
    const x = seconds(o.length);
    lay(x, wave, 0, 2.2);
    for (const [at, back, hz] of [[0.0031, -0.55, 6000], [0.0088, 0.5, 4000], [0.0137, 0.42, 3200], [0.0205, -0.3, 2300], [0.0312, 0.22, 1700]]) lay(x, dull(wave.slice(), hz), at + slow, 2.2 * back);
    noise(x, random, { gain: 2.1, attack: 0.0002 + slow, decay: snap / 1000, from: bright, to: dark * 1.6, sweep: snap / 250, q: 0.45, type: 'low' });
    noise(x, random, { at: 0.001 + slow, gain: 1.15, attack: 0.002, decay: gas / 1000, from: bright * 0.6, to: dark, sweep: gas / 380, q: 0.55, type: 'low', flutter: 0.35 });
    noise(x, random, { at: slow, gain: 1.5, attack: 0.0006, decay: (gas / 1000) * 0.5, from: bark * 1.5, to: bark * 0.7, sweep: 0.05, q: 1.7 });
    thump(x, { at: slow * 0.5, gain: weight * 0.42, from: high * 1.25, to: low * 1.15, drop: long / 1900, attack: 0.0006 + slow, decay: long / 1300, drive: 2.6 });
    if (hiss) noise(x, random, { at: 0.001, gain: hiss, attack: 0.0006, decay: 0.012, from: 7600, to: 4200, sweep: 0.03, q: 0.8 });
    for (let i = 0; i < x.length; i++) out[i] += Math.tanh(x[i] * drive * 0.55);
    o.metal?.(out, random);
  };
}

// ── Places ─────────────────────────────────────────────────────────────────────────────────────

/** The hall as echoes: every way from the muzzle to an ear by walls, floor and roof. Its front is open. */
function hall(random, side, power) {
  const size = { x: 8.4, y: 3.3, z: 7.1 };
  const from = { x: 4.0, y: 1.5, z: 1.2 };
  const ear = { x: 4.0 + side * 0.09, y: 1.65, z: 1.9 };
  const out = seconds(1.5);
  const groups = Array.from({ length: 7 }, () => seconds(1.5));
  const ways = (n, long, at, to) => [[2 * n * long + at - to, Math.abs(2 * n)], [2 * n * long - at - to, Math.abs(2 * n - 1)]];
  for (let nx = -20; nx <= 20; nx++) for (let ny = -40; ny <= 40; ny++) for (let nz = 0; nz <= 1; nz++) {
    for (const [dx, bx] of ways(nx, size.x, from.x, ear.x)) for (const [dy, by] of ways(ny, size.y, from.y, ear.y)) {
      // Only what goes to the back wall once comes back at all.
      const dz = nz ? 2 * size.z - from.z - ear.z : from.z - ear.z;
      const bounces = bx + by + nz;
      if (bounces === 0) continue;
      const d = Math.hypot(dx, dy, dz);
      const t = d / 343 + (random() - 0.5) * 0.0011 * bounces;
      if (t < 0.002 || t > 1.4) continue;
      const group = groups[Math.min(bounces - 1, 6)];
      const spread = Math.min(bounces, 6);
      // Rough walls smear an echo a little more each time.
      for (let k = 0; k < spread; k++) group[Math.min(Math.round((t + random() * 0.0009 * bounces) * RATE), group.length - 1)] += ((random() < 0.5 ? -1 : 1) * 0.9 ** bounces) / d / Math.sqrt(spread);
    }
  }
  groups.forEach((g, i) => { dull(g, 11000 / (1 + i * 0.42)); lay(out, g, 0, 1); });
  // The tin of the roof hums after it.
  modes(out, [[163, 0.0014, 0.16], [241, 0.0014, 0.15], [388, 0.0012, 0.12], [617, 0.001, 0.09]], { at: 0.006, attack: 0.01, gain: power, phase: side });
  return out;
}

/** The range as echoes: the bank at the end, the banks beside it, the trees behind and the hills far off. */
function range(random, side, { hills, crack }) {
  const length = 3.4;
  const out = seconds(length);
  const add = (at, gain, spread, count, hz) => {
    const g = seconds(length);
    for (let k = 0; k < count; k++) {
      const t = at + spread * random() ** 1.5;
      if (t < length) g[Math.floor(t * RATE)] += ((random() * 2 - 1) * gain * (1 - (0.75 * (t - at)) / spread)) / Math.sqrt(count) * 3;
    }
    lay(out, dull(dull(g, hz), hz * 1.8), 0, 1);
  };
  // A bullet faster than sound drags its crack along the ground, all the way to the bank.
  if (crack) add(0.012, 0.75 * crack, 0.30, 900, 5200);
  add(0.018, 0.55, 0.12, 400, 2600);
  // Which side answers first is another one for each ear.
  add(0.085 + side * 0.011, 0.55, 0.10, 260, 2400);
  add(0.150 - side * 0.014, 0.5, 0.13, 300, 2000);
  add(0.292, 0.95, 0.09, 200, 1700);
  add(0.34, 0.55, 0.5, 900, 1250);
  add(0.62 + side * 0.03, 0.42, 0.5, 700, 950);
  add(1.02 - side * 0.05, 0.34 * hills, 0.65, 700, 700);
  add(1.55 + side * 0.06, 0.26 * hills, 0.8, 700, 520);
  add(2.2, 0.13 * hills, 1.0, 600, 400);
  return out;
}

/** The push of a shot as a distant wall gets it: no treble left, and its length kept. */
function pulse(random, { low, long, bright }) {
  const x = seconds(long * 5);
  noise(x, random, { gain: 1, attack: 0.0006, decay: long, from: bright, to: bright * 0.35, sweep: long * 3, q: 0.55, type: 'low' });
  thump(x, { gain: 0.45, from: low * 3.2, to: low * 1.3, drop: long * 0.5, attack: 0.001, decay: long, drive: 1.6 });
  return x;
}

const inHall = (o) => (out, random, side) => lay(out, through(hall(seeded(o.seed + (side > 0 ? 1 : 0)), side, o.tin), pulse(random, o)), 0, 1);
const overRange = (o) => (out, random, side) => lay(out, through(range(seeded(o.seed + (side > 0 ? 1 : 0)), side, o), pulse(random, o)), 0, 1);

// ── Everything ─────────────────────────────────────────────────────────────────────────────────

/** A case dropped on `on`: a small brass bell with no clapper, which jumps a few times. */
function brass(on, seed) {
  return (out, random) => {
    const own = seeded(seed);
    const f = 3300 + own() * 500;
    // Low partials of a thin tube closed at one end, in pairs because no case is quite round.
    const rings = [1, 1.018, 1.62, 1.65, 2.31, 2.35, 2.9].map((r, i) => [f * r, [0.5, 0.35, 0.9, 0.7, 0.45, 0.3, 0.2][i] * (0.7 + 0.6 * own()), (on === 'wood' ? 0.016 : 0.062) * r ** -0.8]);
    const jumps = on === 'wood' ? [[0, 1], [0.061, 0.24]] : [[0, 1], [0.071 + own() * 0.03, 0.3], [0.128 + own() * 0.04, 0.13], [0.166 + own() * 0.04, 0.06]];
    for (const [at, gain] of jumps) {
      noise(out, random, { at, gain: 0.6 * gain, attack: 0.0001, decay: 0.0009, from: 8200, q: 0.6 });
      modes(out, rings.map(([hz, g, d]) => [hz * (0.995 + 0.01 * own()), g * (0.6 + 0.8 * own()), d * (0.6 + 0.4 * gain)]), { at, gain: 0.5 * gain, attack: 0.0001 });
      if (on === 'wood') { modes(out, [[410, 0.9, 0.012], [760, 0.7, 0.009], [1320, 0.4, 0.006]], { at, gain: 0.9 * gain, attack: 0.0004 }); }
    }
  };
}

/** A paper or plastic hull with a brass foot. */
function hull(on) {
  return (out, random) => {
    for (const [at, gain] of [[0, 1], [0.083, 0.34], [0.142, 0.14]]) {
      thump(out, { at, gain: 0.7 * gain, from: 720, to: 430, drop: 0.004, attack: 0.0003, decay: 0.008 });
      noise(out, random, { at, gain: 0.45 * gain, attack: 0.0003, decay: 0.004, from: 1900, q: 0.9 });
      modes(out, [[905, 0.6, 0.012], [1530, 0.5, 0.010], [2380, 0.3, 0.007], [3900, on === 'wood' ? 0.08 : 0.3, 0.022], [5250, on === 'wood' ? 0.05 : 0.2, 0.017]], { at, gain: 0.7 * gain, attack: 0.0002 });
      if (on === 'wood') modes(out, [[285, 0.9, 0.018], [530, 0.6, 0.012]], { at, gain: gain * 0.8, attack: 0.0006 });
    }
  };
}

/** A slab of steel on chains. */
function steel({ hz, ring, chain }) {
  return (out, random) => {
    noise(out, random, { gain: 1.1, attack: 0.0001, decay: 0.0025, from: 5200, q: 0.5 });
    thump(out, { gain: 0.9, from: hz * 0.9, to: hz * 0.45, drop: 0.004, attack: 0.0003, decay: 0.012, drive: 2 });
    const f = [1, 1.012, 1.73, 1.75, 2.33, 2.95, 3.02, 3.91, 4.6, 5.8, 7.1];
    modes(out, f.map((r, i) => [hz * r, [0.6, 0.45, 0.85, 0.6, 0.7, 0.5, 0.4, 0.42, 0.3, 0.2, 0.12][i], ring * r ** -0.9]), { gain: 0.5, attack: 0.0002 });
    for (let i = 0; i < chain; i++) part(out, random, { at: 0.09 + random() * 0.55, gain: 0.02 + random() * 0.045, hz: 2300 + random() * 1800, ring: 0.02 });
  };
}

/** A fine evening beside a field: air in the leaves, crickets here and there, and somebody's bird. */
function evening(out, random, side) {
  const own = seeded(404);
  const length = out.length / RATE;
  noise(out, random, { gain: 0.13, attack: 0.01, decay: 1e4, from: 260, to: 330, sweep: length, q: 0.4, type: 'low', flutter: 0.4 });
  const leaves = seconds(length);
  noise(leaves, random, { gain: 0.075, attack: 0.01, decay: 1e4, from: 2600, to: 3100, sweep: length, q: 0.5, flutter: 0.6 });
  for (let i = 0; i < leaves.length; i++) leaves[i] *= 0.55 + 0.45 * Math.sin((2 * Math.PI * i) / RATE / 5.3 + side * 0.5);
  lay(out, leaves, 0, 1);
  for (let c = 0; c < 9; c++) {
    const hz = 3900 + own() * 1500;
    const beat = 0.42 + own() * 0.5;
    const pulses = 3 + Math.floor(own() * 2);
    const near = 0.02 + 0.09 * own() ** 3;
    const where = own() * 2 - 1;
    const gain = near * (1 + side * where * 0.75);
    const begin = own() * beat;
    for (let t = begin; t < length - 0.2; t += beat * (0.985 + 0.03 * own())) {
      for (let k = 0; k < pulses; k++) {
        const at = t + k * 0.021;
        const start = Math.floor(at * RATE);
        for (let i = 0; i < 0.015 * RATE && start + i < out.length; i++) out[start + i] += gain * Math.sin(Math.PI * i / (0.015 * RATE)) ** 2 * Math.sin((2 * Math.PI * hz * i) / RATE);
      }
    }
  }
}

function bird(out, random) {
  let at = 0.02;
  for (const [length, from, to, wave] of [[0.09, 3300, 4100, 0], [0.07, 4200, 3500, 0], [0.22, 3000, 3300, 28], [0.08, 4600, 3700, 0], [0.16, 3900, 3100, 0]]) {
    let phase = 0;
    const start = Math.floor(at * RATE);
    const n = Math.floor(length * RATE);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      phase += (2 * Math.PI * (from + (to - from) * t + (wave ? 260 * Math.sin((2 * Math.PI * wave * i) / RATE) : 0))) / RATE;
      out[start + i] += Math.sin(phase) * Math.sin(Math.PI * t) ** 1.4 + 0.12 * Math.sin(2 * phase) * Math.sin(Math.PI * t) ** 2;
    }
    at += length + 0.035 + random() * 0.05;
  }
  // It sits in a tree across the field.
  const dry = out.slice();
  for (const [t, g] of [[0.031, 0.3], [0.067, 0.22], [0.118, 0.16], [0.19, 0.1]]) lay(out, dull(dry.slice(), 3000), t, g);
}

const boom = (out, random, side) => {
  const near = shot({ length: 1.2, push: 9, bright: 5200, dark: 240, snap: 22, gas: 190, bark: 150, weight: 2.6, low: 27, high: 120, long: 260, drive: 2.6 });
  const x = seconds(1.2);
  near(x, seeded(31));
  lay(out, x, 0, 1);
  noise(out, random, { at: 0.03, gain: 0.32, attack: 0.05, decay: 0.42, from: 900, to: 160, sweep: 1.1, q: 0.6, type: 'low', flutter: 0.9 });
  const far = through(range(seeded(900 + side), side, { hills: 1.6, crack: 0 }), pulse(random, { low: 38, long: 0.05, bright: 900 }));
  lay(out, far, 0, 0.16 / Math.max(0.02, Math.abs(far.reduce((m, v) => Math.max(m, Math.abs(v)), 0))) * 1.6);
  // What went up comes down.
  const own = seeded(77 + side);
  for (let i = 0; i < 16; i++) { const at = 0.7 + own() * 1.7; part(out, own, { at, gain: 0.02 + 0.05 * own(), hz: 700 + own() * 1900, ring: 0.03, thud: 0.6 }); }
};

/** `[seconds, loudness, how]`, and `true` for one that needs two channels. */
const SOUNDS = {
  // The guns, in the order of the wall.
  pistol: [0.34, -12.5, shot({ length: 0.34, push: 0.34, bright: 11000, dark: 1300, snap: 3, gas: 19, bark: 1150, weight: 0.9, low: 92, high: 260, long: 17, drive: 2.6 })],
  revolver: [0.42, -12, shot({ length: 0.42, push: 0.42, bright: 9500, dark: 950, snap: 4, gas: 27, bark: 820, weight: 1.2, low: 74, high: 220, long: 26, drive: 2.7, hiss: 0.9, metal: (o, r) => modes(o, [[1460, 0.05, 0.05], [2290, 0.04, 0.04], [3480, 0.025, 0.03]], { at: 0.004 }) })],
  pump: [0.62, -11, shot({ length: 0.62, push: 1.1, bright: 7400, dark: 480, snap: 7, gas: 58, bark: 330, weight: 2.1, low: 41, high: 150, long: 74, drive: 2.5, metal: (o, r) => modes(o, [[236, 0.07, 0.09], [471, 0.05, 0.08], [1180, 0.025, 0.06]], { at: 0.008 }) })],
  classic: [0.44, -12, shot({ length: 0.44, push: 0.62, bright: 7000, dark: 760, snap: 4.5, gas: 32, bark: 610, weight: 1.6, low: 60, high: 185, long: 34, drive: 2.4 })],
  frontier: [0.56, -12, shot({ length: 0.56, push: 1.0, bright: 5200, dark: 520, snap: 7, gas: 52, bark: 440, weight: 1.9, low: 50, high: 150, long: 52, drive: 2.1, slow: 0.0004, hiss: 0.35, metal: (o, r) => modes(o, [[980, 0.05, 0.06], [1720, 0.04, 0.05]], { at: 0.005 }) })],
  double: [0.72, -10.5, shot({ length: 0.72, push: 1.3, bright: 8800, dark: 420, snap: 9, gas: 74, bark: 255, weight: 2.5, low: 35, high: 135, long: 92, drive: 2.8 })],
  lever: [0.5, -12, shot({ length: 0.5, push: 0.8, bright: 4800, dark: 600, snap: 5, gas: 38, bark: 390, weight: 1.5, low: 58, high: 160, long: 40, drive: 2.1, metal: (o, r) => modes(o, [[1210, 0.09, 0.07], [1930, 0.07, 0.055], [2740, 0.05, 0.04], [3820, 0.03, 0.03]], { at: 0.003 }) })],
  bolt: [0.7, -11, shot({ length: 0.7, push: 0.75, bright: 12500, dark: 620, snap: 6, gas: 66, bark: 560, weight: 1.9, low: 42, high: 165, long: 66, drive: 3.1 })],
  carbine: [0.5, -11.5, shot({
    length: 0.5, push: 0.46, bright: 16000, dark: 1500, snap: 4, gas: 30, bark: 1850, weight: 1.0, low: 78, high: 230, long: 22, drive: 3.6,
    // The spring in its stock sings beside one's cheek.
    metal: (o, r) => modes(o, [[655, 0.03, 0.09], [1306, 0.035, 0.08], [1964, 0.03, 0.07], [2618, 0.02, 0.06], [3290, 0.012, 0.05]], { at: 0.026, attack: 0.006 }),
  })],
  battle: [0.64, -11, shot({ length: 0.64, push: 0.7, bright: 14000, dark: 820, snap: 5.5, gas: 50, bark: 880, weight: 1.8, low: 47, high: 180, long: 50, drive: 3.3 })],
  smg: [0.26, -13, shot({ length: 0.26, push: 0.3, bright: 8800, dark: 1500, snap: 2.6, gas: 13, bark: 1500, weight: 0.9, low: 112, high: 280, long: 12, drive: 2.5, metal: (o, r) => part(o, r, { at: 0.03, gain: 0.13, hz: 1250, ring: 0.02 }) })],
  flintlock: [0.85, -12, shot({ length: 0.85, push: 2.6, bright: 2900, dark: 330, snap: 15, gas: 105, bark: 215, weight: 2.3, low: 36, high: 105, long: 100, drive: 2.0, slow: 0.0035 })],

  hall: [1.1, -17, inHall({ seed: 11, low: 120, long: 0.006, bright: 5200, tin: 0.7 }), true],
  hall_big: [1.5, -15.5, inHall({ seed: 23, low: 58, long: 0.013, bright: 4200, tin: 1.5 }), true],
  range: [2.4, -19, overRange({ seed: 41, low: 105, long: 0.010, bright: 2600, hills: 0.55, crack: 0.25 }), true],
  range_big: [3.4, -16.5, overRange({ seed: 53, low: 52, long: 0.024, bright: 2800, hills: 1.25, crack: 1 }), true],
  range_deep: [3.2, -16.5, overRange({ seed: 67, low: 40, long: 0.034, bright: 1500, hills: 1.2, crack: 0 }), true],
  boom: [3.4, -11, boom, true],

  tick: [0.07, -21, (o, r) => { part(o, r, { hz: 3100, ring: 0.007, bright: 0.7 }); part(o, r, { at: 0.0085, gain: 0.35, hz: 4200, ring: 0.005 }); }],
  cock: [0.16, -19, (o, r) => { scrape(o, r, { length: 0.05, gain: 0.16, from: 2600, rough: 420 }); part(o, r, { at: 0.032, gain: 0.5, hz: 3300, ring: 0.006 }); part(o, r, { at: 0.058, gain: 1, hz: 2150, ring: 0.014, thud: 0.4 }); part(o, r, { at: 0.064, gain: 0.35, hz: 4400, ring: 0.007 }); }],
  fall: [0.14, -18, (o, r) => { part(o, r, { gain: 1, hz: 2050, ring: 0.012, thud: 0.8 }); part(o, r, { at: 0.0032, gain: 0.45, hz: 3900, ring: 0.008 }); }],
  back: [0.2, -19, (o, r) => { scrape(o, r, { length: 0.075, gain: 0.42, from: 2100, to: 3300, rough: 330 }); part(o, r, { at: 0.068, gain: 1, hz: 1750, ring: 0.014, thud: 0.5 }); part(o, r, { at: 0.079, gain: 0.3, hz: 3300, ring: 0.01 }); modes(o, [[2870, 0.04, 0.05], [4310, 0.03, 0.04]], { at: 0.069 }); }],
  shut: [0.24, -18.0, (o, r) => { scrape(o, r, { length: 0.03, gain: 0.35, from: 3300, to: 2300, rough: 480 }); part(o, r, { at: 0.024, gain: 1.15, hz: 1420, ring: 0.02, thud: 1.1 }); part(o, r, { at: 0.0315, gain: 0.55, hz: 2650, ring: 0.014 }); part(o, r, { at: 0.044, gain: 0.16, hz: 3600, ring: 0.01 }); }],
  draw: [0.28, -18, (o, r) => { scrape(o, r, { length: 0.13, gain: 0.5, from: 1250, to: 2250, rough: 210 }); part(o, r, { at: 0.118, gain: 1, hz: 1080, ring: 0.022, thud: 0.8 }); part(o, r, { at: 0.13, gain: 0.35, hz: 2300, ring: 0.014 }); }],
  slam: [0.34, -15.5, (o, r) => { scrape(o, r, { length: 0.045, gain: 0.4, from: 2200, to: 1500, rough: 300 }); part(o, r, { at: 0.038, gain: 1.2, hz: 860, ring: 0.032, thud: 1.5 }); part(o, r, { at: 0.046, gain: 0.7, hz: 1640, ring: 0.024 }); part(o, r, { at: 0.061, gain: 0.22, hz: 2900, ring: 0.016 }); modes(o, [[655, 0.05, 0.07], [1306, 0.04, 0.06]], { at: 0.04 }); }],
  lift: [0.17, -20, (o, r) => { scrape(o, r, { length: 0.07, gain: 0.3, from: 1700, to: 2500, rough: 240 }); part(o, r, { at: 0.062, gain: 0.9, hz: 1500, ring: 0.014, thud: 0.6 }); }],
  pump_back: [0.26, -16, (o, r) => { part(o, r, { gain: 0.35, hz: 2100, ring: 0.01 }); scrape(o, r, { at: 0.004, length: 0.10, gain: 0.7, from: 1050, to: 1900, rough: 190 }); part(o, r, { at: 0.092, gain: 1.1, hz: 780, ring: 0.026, thud: 1.3 }); part(o, r, { at: 0.103, gain: 0.5, hz: 1750, ring: 0.016 }); modes(o, [[236, 0.12, 0.05], [471, 0.09, 0.045]], { at: 0.093 }); }],
  pump_shut: [0.28, -15.5, (o, r) => { scrape(o, r, { length: 0.085, gain: 0.6, from: 1800, to: 1150, rough: 230 }); part(o, r, { at: 0.076, gain: 1.2, hz: 960, ring: 0.024, thud: 1.4 }); part(o, r, { at: 0.084, gain: 0.75, hz: 2050, ring: 0.016 }); part(o, r, { at: 0.103, gain: 0.25, hz: 3100, ring: 0.012 }); modes(o, [[252, 0.1, 0.045]], { at: 0.077 }); }],
  lever_open: [0.24, -17.5, (o, r) => { part(o, r, { gain: 0.5, hz: 2500, ring: 0.009 }); scrape(o, r, { at: 0.006, length: 0.09, gain: 0.45, from: 1700, to: 2700, rough: 280 }); part(o, r, { at: 0.082, gain: 1, hz: 1230, ring: 0.024, thud: 0.8 }); part(o, r, { at: 0.092, gain: 0.45, hz: 2900, ring: 0.014 }); }],
  lever_shut: [0.24, -17, (o, r) => { scrape(o, r, { length: 0.07, gain: 0.42, from: 2600, to: 1700, rough: 320 }); part(o, r, { at: 0.062, gain: 1.1, hz: 1380, ring: 0.024, thud: 1 }); part(o, r, { at: 0.071, gain: 0.6, hz: 2350, ring: 0.016 }); }],
  swing: [0.2, -20, (o, r) => { part(o, r, { gain: 0.45, hz: 3000, ring: 0.007 }); scrape(o, r, { at: 0.006, length: 0.05, gain: 0.22, from: 2700, rough: 500 }); part(o, r, { at: 0.052, gain: 0.9, hz: 1650, ring: 0.02, thud: 0.5 }); for (let i = 0; i < 3; i++) part(o, r, { at: 0.075 + i * 0.022, gain: 0.16 - i * 0.04, hz: 3700, ring: 0.005 }); }],
  break_open: [0.3, -17, (o, r) => { part(o, r, { gain: 0.7, hz: 1700, ring: 0.014, thud: 0.6 }); scrape(o, r, { at: 0.01, length: 0.12, gain: 0.22, from: 900, to: 1400, rough: 150 }); part(o, r, { at: 0.118, gain: 0.9, hz: 640, ring: 0.03, thud: 1.4 }); }],
  break_shut: [0.34, -15, (o, r) => { part(o, r, { at: 0.004, gain: 1.3, hz: 560, ring: 0.045, thud: 2 }); part(o, r, { at: 0.010, gain: 0.7, hz: 1500, ring: 0.026 }); part(o, r, { at: 0.022, gain: 0.35, hz: 2600, ring: 0.014 }); modes(o, [[310, 0.12, 0.08], [742, 0.08, 0.06]], { at: 0.004 }); }],
  seat: [0.22, -17.5, (o, r) => { scrape(o, r, { length: 0.034, gain: 0.35, from: 1500, to: 900, rough: 300 }); thump(o, { at: 0.03, gain: 0.8, from: 380, to: 140, drop: 0.009, attack: 0.0006, decay: 0.018, drive: 1.8 }); part(o, r, { at: 0.031, gain: 0.55, hz: 1250, ring: 0.014 }); part(o, r, { at: 0.040, gain: 0.7, hz: 2900, ring: 0.009 }); }],
  slip: [0.22, -22, (o, r) => { part(o, r, { gain: 0.8, hz: 2700, ring: 0.007 }); scrape(o, r, { at: 0.008, length: 0.16, gain: 0.45, from: 1100, to: 2300, rough: 260 }); }],
  round: [0.12, -20.5, (o, r) => { scrape(o, r, { length: 0.034, gain: 0.3, from: 2800, to: 4000, rough: 520 }); part(o, r, { at: 0.029, gain: 0.8, hz: 2900, ring: 0.008 }); modes(o, [[5230, 0.10, 0.026], [6810, 0.07, 0.02]], { at: 0.030 }); }],
  shell: [0.16, -20, (o, r) => { scrape(o, r, { length: 0.06, gain: 0.45, from: 900, to: 1500, rough: 260 }); thump(o, { at: 0.052, gain: 0.7, from: 520, to: 260, drop: 0.005, attack: 0.0005, decay: 0.010 }); part(o, r, { at: 0.056, gain: 0.7, hz: 2200, ring: 0.009 }); }],
  ping: [0.75, -18, (o, r) => { part(o, r, { gain: 0.7, hz: 2300, ring: 0.02 }); modes(o, [[2790, 0.9, 0.13], [2812, 0.6, 0.12], [4630, 0.6, 0.085], [6950, 0.35, 0.05], [8800, 0.2, 0.03]], { gain: 0.8, attack: 0.0004 }); }],

  brass_1: [0.42, -20, brass('stone', 5)], brass_2: [0.42, -20, brass('stone', 19)], brass_3: [0.42, -20, brass('stone', 88)],
  brass_wood: [0.16, -21, brass('wood', 7)],
  brass_roll: [0.62, -26, (o, r) => {
    // It rolls on its rim in a curve, slower and slower, over every grain of the floor.
    let at = 0;
    for (let i = 0; i < 34 && at < 0.55; i++) { const g = (1 - at / 0.6) ** 1.4 * (0.35 + 0.65 * r()); noise(o, r, { at, gain: 0.4 * g, attack: 0.0002, decay: 0.0012, from: 6400, q: 0.8 }); modes(o, [[5480, 0.5, 0.012], [7900, 0.4, 0.009], [3390, 0.25, 0.014]], { at, gain: 0.35 * g, attack: 0.0002 }); at += (0.008 + at * 0.028) * (0.7 + 0.6 * r()); }
  }],
  hull: [0.26, -21, hull('stone')], hull_wood: [0.24, -21, hull('wood')],

  gong: [1.7, -16, steel({ hz: 540, ring: 0.42, chain: 6 })],
  plate: [0.75, -16.5, (o, r) => { steel({ hz: 1180, ring: 0.085, chain: 0 })(o, r); part(o, r, { at: 0.21, gain: 0.5, hz: 760, ring: 0.05, thud: 1 }); part(o, r, { at: 0.29, gain: 0.2, hz: 840, ring: 0.04, thud: 0.6 }); part(o, r, { at: 0.335, gain: 0.08, hz: 900, ring: 0.03 }); }],
  can: [0.4, -18, (o, r) => { noise(o, r, { gain: 0.9, attack: 0.0002, decay: 0.004, from: 3900, q: 0.5 }); modes(o, [[870, 0.6, 0.03], [1430, 0.7, 0.028], [2180, 0.7, 0.024], [3120, 0.6, 0.018], [4410, 0.4, 0.013]], { gain: 0.8, attack: 0.0002 }); for (const [at, g] of [[0.12, 0.25], [0.19, 0.15], [0.24, 0.08]]) modes(o, [[930, 0.6, 0.02], [1510, 0.7, 0.018], [2290, 0.6, 0.014]], { at, gain: g, attack: 0.0003 }); }],
  glass: [0.75, -17, (o, r) => {
    noise(o, r, { gain: 1.2, attack: 0.0002, decay: 0.009, from: 6800, q: 0.45 });
    noise(o, r, { at: 0.006, gain: 0.4, attack: 0.006, decay: 0.05, from: 7800, q: 0.7, flutter: 0.8 });
    for (let i = 0; i < 90; i++) { const at = 0.002 + r() ** 1.9 * 0.6; const f = 2300 + r() ** 1.4 * 8800; modes(o, [[f, 0.5, 0.004 + r() * 0.03], [f * 1.71, 0.25, 0.003 + r() * 0.012]], { at, gain: (0.25 + 0.75 * r()) * (1 - at * 1.35) ** 2, attack: 0.0001 }); }
  }],
  fruit: [0.6, -16, (o, r) => {
    thump(o, { gain: 1.2, from: 260, to: 62, drop: 0.02, attack: 0.0006, decay: 0.036, drive: 2.4 });
    noise(o, r, { gain: 1, attack: 0.0006, decay: 0.03, from: 3400, to: 420, sweep: 0.08, q: 0.6, type: 'low' });
    for (let i = 0; i < 26; i++) { const at = 0.05 + r() ** 1.3 * 0.45; noise(o, r, { at, gain: 0.35 * (1 - at * 1.7), attack: 0.002, decay: 0.005 + r() * 0.012, from: 500 + r() * 1500, to: 400, sweep: 0.02, q: 2.2 }); }
  }],
  paper: [0.1, -21, (o, r) => { noise(o, r, { gain: 1, attack: 0.0002, decay: 0.0035, from: 3400, q: 0.5 }); noise(o, r, { at: 0.004, gain: 0.3, attack: 0.002, decay: 0.012, from: 1500, q: 0.8, flutter: 0.6 }); thump(o, { gain: 0.5, from: 380, to: 190, drop: 0.004, attack: 0.0004, decay: 0.008 }); }],
  earth: [0.7, -18.5, (o, r) => {
    thump(o, { gain: 1.2, from: 170, to: 58, drop: 0.014, attack: 0.0006, decay: 0.03, drive: 2 });
    noise(o, r, { gain: 0.9, attack: 0.0006, decay: 0.024, from: 2600, to: 420, sweep: 0.06, q: 0.6, type: 'low' });
    for (let i = 0; i < 60; i++) { const at = 0.07 + r() ** 1.2 * 0.55; noise(o, r, { at, gain: 0.14 * r() * (1 - at * 1.35), attack: 0.0004, decay: 0.002 + r() * 0.004, from: 900 + r() * 3600, q: 1.1 }); }
  }],
  wood: [0.2, -18, (o, r) => { modes(o, [[205, 0.8, 0.03], [387, 0.8, 0.022], [702, 0.6, 0.014], [1190, 0.4, 0.009], [1930, 0.25, 0.006]], { attack: 0.0004 }); noise(o, r, { gain: 0.7, attack: 0.0002, decay: 0.005, from: 2600, q: 0.6 }); }],
  whine: [0.75, -21, (o, r) => {
    let phase = 0;
    for (let i = 0; i < 0.74 * RATE; i++) {
      const t = i / RATE;
      phase += (2 * Math.PI * (3300 * Math.exp(-t * 1.7) + 60 * Math.sin(2 * Math.PI * 61 * t))) / RATE;
      const spin = 0.55 + 0.45 * Math.sin(2 * Math.PI * (118 - 60 * t) * t);
      o[i] += (Math.sin(phase) + 0.35 * Math.sin(2.02 * phase)) * Math.min(t / 0.004, 1) * Math.exp(-t / 0.16) * spin * 0.8;
    }
    noise(o, r, { gain: 0.9, attack: 0.0002, decay: 0.004, from: 4200, q: 0.5 });
    noise(o, r, { at: 0.004, gain: 0.12, attack: 0.01, decay: 0.16, from: 4600, to: 1500, sweep: 0.5, q: 2 });
  }],
  clatter: [0.32, -17, (o, r) => { for (const [at, g] of [[0, 1], [0.052, 0.4], [0.087, 0.2]]) { modes(o, [[168, 0.9, 0.034], [312, 0.8, 0.026], [575, 0.5, 0.016], [1040, 0.3, 0.01]], { at, gain: g, attack: 0.0005 }); part(o, r, { at: at + 0.001, gain: 0.45 * g, hz: 1350 + at * 6000, ring: 0.018 }); } }],
  drop: [0.42, -15.5, (o, r) => { for (const [at, g] of [[0, 1], [0.076, 0.45], [0.134, 0.24], [0.171, 0.1]]) part(o, r, { at, gain: g, hz: 980 + at * 3500, ring: 0.034, bright: 0.75, thud: 1.2 }); }],
  tap: [0.12, -21, (o, r) => { modes(o, [[330, 0.8, 0.016], [610, 0.6, 0.012], [1080, 0.3, 0.007]], { attack: 0.0004 }); part(o, r, { gain: 0.35, hz: 2100, ring: 0.01 }); }],
  slap: [0.11, -20, (o, r) => { thump(o, { gain: 0.9, from: 230, to: 110, drop: 0.007, attack: 0.0012, decay: 0.014 }); noise(o, r, { gain: 0.9, attack: 0.0008, decay: 0.010, from: 1300, to: 700, sweep: 0.02, q: 0.6, type: 'low' }); part(o, r, { at: 0.004, gain: 0.14, hz: 2300, ring: 0.008 }); }],
  hiss: [0.4, -19, (o, r) => { noise(o, r, { gain: 1, attack: 0.003, decay: 0.05, from: 5200, to: 1500, sweep: 0.14, q: 0.5, flutter: 0.9 }); noise(o, r, { at: 0.02, gain: 0.3, attack: 0.02, decay: 0.09, from: 2600, to: 900, sweep: 0.3, q: 0.6, flutter: 1 }); thump(o, { gain: 0.4, from: 230, to: 90, drop: 0.02, attack: 0.004, decay: 0.04 }); }],
  pour: [0.32, -23, (o, r) => { for (let i = 0; i < 24; i++) { const at = r() * 0.25; modes(o, [[3900 + r() * 3600, 0.6, 0.012 + r() * 0.012], [2300 + r() * 900, 0.3, 0.008]], { at, gain: 0.25 + r() * 0.5, attack: 0.0002 }); noise(o, r, { at, gain: 0.25, attack: 0.0002, decay: 0.0012, from: 7000, q: 0.7 }); } }],
  motor: [0.6, -25, (o, r) => { modes(o, [[96, 0.5, 9], [192, 0.4, 9], [288, 0.24, 9], [672, 0.10, 9], [1344, 0.05, 9]], { attack: 0.05 }); noise(o, r, { gain: 0.3, hump: 0.6, from: 900, q: 0.7, flutter: 0.8 }); for (let t = 0.02; t < 0.55; t += 0.043) part(o, r, { at: t, gain: 0.05, hz: 1900, ring: 0.008 }); }],
  buzz: [0.32, -16.5, (o) => { modes(o, [[1960, 0.8, 9], [3920, 0.3, 9], [5880, 0.16, 9], [7840, 0.07, 9]], { attack: 0.002 }); }],
  bell: [1.4, -19.5, (o, r) => { noise(o, r, { gain: 0.35, attack: 0.0002, decay: 0.0012, from: 6500, q: 0.8 }); modes(o, [[1568, 0.7, 0.34], [1573, 0.4, 0.3], [3225, 0.45, 0.2], [4310, 0.35, 0.15], [5870, 0.25, 0.09], [8120, 0.12, 0.05]], { attack: 0.0003 }); }],
  bird: [0.95, -24, bird],
  evening: [13, -36, evening, true],
};

// Handed over in this order, and `Ear.shots` is the first twelve.
const GUNS = Object.keys(SOUNDS).slice(0, 12);

function wav(channels) {
  const n = channels[0].length;
  const wide = channels.length * 2;
  const b = Buffer.alloc(44 + n * wide);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * wide, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels.length, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * wide, 28); b.writeUInt16LE(wide, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * wide, 40);
  channels.forEach((x, c) => x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * wide + c * 2)));
  return b;
}

/** Both sides brought to one loudness together, so that neither moves. */
function finishTwo(sides, target, fade) {
  for (const x of sides) {
    highpass(x, 45);
    const n = Math.min(Math.round(fade * RATE), x.length);
    for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
  }
  const dry = sides.map((x) => x.slice());
  let gain = 1;
  for (let pass = 0; pass < 6; pass++) {
    gain *= 10 ** ((target - Math.max(...sides.map(loudness))) / 20);
    sides.forEach((x, c) => { for (let i = 0; i < x.length; i++) x[i] = soften(dry[c][i] * gain); });
  }
  return sides;
}

const here = new URL('./sounds/', import.meta.url);
mkdirSync(here, { recursive: true });
const names = Object.keys(SOUNDS);
const only = process.argv.slice(2);
const file = (name) => `${PREFIX}${name.replaceAll('_', '-')}.ogg`;
let total = 0;
names.forEach((name) => {
  if (only.length && !only.includes(name)) return;
  const [length, level, make, two] = SOUNDS[name];
  // By its own name, so that adding a sound changes no other.
  const seed = [...name].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7);
  const sides = (two ? [-1, 1] : [0]).map((side) => {
    const out = seconds(length);
    make(out, seeded(seed + side + 1), side);
    return out;
  });
  if (name === 'evening') {
    // Two of these overlap for two seconds wherever the next one begins.
    for (const x of sides) for (let i = 0; i < 2 * RATE; i++) { const s = Math.sin((Math.PI / 2) * (i / (2 * RATE))); x[i] *= s; x[x.length - 1 - i] *= s; }
  }
  const done = two ? finishTwo(sides, level, name === 'evening' ? 0.001 : length * 0.3) : [finish(sides[0], level)];
  const rate = name === 'evening' ? '48k' : two ? '80k' : GUNS.includes(name) ? '96k' : '64k';
  // Bit for bit the same each time, so that only a sound that was changed shows up as changed.
  const data = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', rate, '-fflags', '+bitexact', '-flags:a', '+bitexact', '-map_metadata', '-1', '-f', 'ogg', 'pipe:1'], { input: wav(done) });
  total += data.length;
  writeFileSync(new URL(file(name), here), data);
});
if (!only.length) {
  const kept = new Set(names.map(file));
  for (const old of readdirSync(here)) if (old.startsWith(PREFIX) && !kept.has(old)) unlinkSync(new URL(old, here));
  const rest = names.slice(GUNS.length);
  const load = (n) => n === 'pistol' || n === 'buzz' ? n : `one(mut w, "${n.replaceAll('_', '-')}")`;
  writeFileSync(new URL('./sounds.blood', import.meta.url), `/// Written by sounds.mjs, with the files in sounds/.
namespace dry_fire

/// The synthesised sounds, by their numbers with the host.
@derive(Copy)
pub struct Ear {
    /// The report of each gun, in the order of the wall.
    pub shots: [u32; ${GUNS.length}]
${rest.map((n) => `    pub ${n}: u32`).join('\n')}
}

@inline(never)
priv fn one(mut w: bxr.World, name: str) -> u32 { w.load_sound("sounds/${PREFIX}\${name}.ogg") }

pub fn Ear.new(mut w: bxr.World, pistol: u32, buzz: u32) -> Ear {
    Ear {
        shots: [${GUNS.map(load).join(', ')}]
${rest.map((n) => `        ${n}: ${load(n)}`).join('\n')}
    }
}
`);
}
console.log(`${only.length || names.length} sounds, ${(total / 1024).toFixed(0)} KB`);
