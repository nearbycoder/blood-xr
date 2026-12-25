// Makes the sounds of a night flight, air and skin and a call and what answers, from arithmetic, and
// writes them into sounds/: node demos/noctule/sounds.mjs (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

/** What the walls of the valley and the houses give back: many faint copies, duller the later they come. */
function echoes(out, random, { gain, length, first = 0.02, dull = 0.35 }) {
  const dry = out.slice();
  const wet = new Float32Array(out.length);
  for (let k = 0; k < 90; k++) {
    const at = first + (length - first) * (k / 90) ** 1.3 * (0.9 + 0.2 * random());
    const by = Math.round(at * RATE);
    const g = (random() < 0.5 ? -1 : 1) * Math.exp(-3.2 * at / length) * (0.4 + 0.6 * random()) / 6;
    for (let i = by; i < out.length; i++) wet[i] += dry[i - by] * g;
  }
  let low = 0;
  for (let i = 0; i < out.length; i++) { low += (wet[i] - low) * dull; out[i] += low * gain; }
}

/** A mouth: `voice` through three resonances, each `[hz, gain]`. */
function mouth(out, random, { at, length, hz, gain, vowel, breath = 0.1 }) {
  let phase = 0;
  const state = vowel.map(() => [0, 0]);
  for (let i = 0; i < length * RATE; i++) {
    const t = i / RATE;
    phase += hz(t) / RATE;
    const x = (2 * (phase % 1) - 1) * (1 - breath) + (random() * 2 - 1) * breath;
    const shape = Math.min(t / 0.03, 1) * Math.min((length - t) / 0.08, 1);
    let v = 0;
    vowel.forEach(([f, g], k) => {
      const w = 2 * Math.sin(Math.PI * f / RATE);
      const z = state[k];
      z[0] += w * (x - z[0] * 0.12 - z[1]); z[1] += w * z[0];
      v += z[0] * g;
    });
    const n = Math.round(at * RATE) + i;
    if (n < out.length) out[n] += v * shape * gain;
  }
}

/** A voice whose pitch follows `hz(t)`, with overtones, for `length` seconds. */
function voice(out, { at = 0, length, hz, gain, overtones = [1], rough = 0, rise = 0.018, power = 0.7 }) {
  let phase = 0;
  for (let i = 0; i < length * RATE; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * hz(t)) / RATE;
    const shape = Math.min(t / rise, 1) * Math.sin(Math.PI * Math.min(0.5 + t / length / 2, 1)) ** power;
    const buzz = 1 - rough * (0.5 + 0.5 * Math.sin(2 * Math.PI * 71 * t));
    let v = 0;
    overtones.forEach((level, k) => { v += level * Math.sin(phase * (k + 1)); });
    const n = Math.round(at * RATE) + i;
    if (n < out.length) out[n] += v * shape * buzz * gain;
  }
}

const SOUNDS = {
  air: {
    says: 'A breath of wind. Laid over itself again and again it never repeats.', length: 1.7, level: -24,
    make(out, random) {
      noise(out, random, { gain: 0.8, hump: 1.7, from: 210, to: 300, sweep: 1.0, q: 0.8 });
      noise(out, random, { gain: 0.34, hump: 1.7, from: 560, to: 460, sweep: 1.2, q: 1.3, flutter: 0.12 });
      // Hiss is what tires ears.
      for (let pass = 0, low = 0; pass < 2; pass++, low = 0) for (let i = 0; i < out.length; i++) { low += (out[i] - low) * 0.10; out[i] = low; }
    },
  },
  rush: {
    says: 'Something goes by: a roof, an owl, a breath of steam.', length: 0.74, level: -22,
    make(out, random) {
      noise(out, random, { gain: 0.8, hump: 0.74, from: 330, to: 430, sweep: 0.5, q: 0.6 });
      noise(out, random, { gain: 0.3, hump: 0.74, from: 900, to: 760, sweep: 0.5, q: 1.1, flutter: 0.2 });
      for (let i = 0, low = 0; i < out.length; i++) { low += (out[i] - low) * 0.25; out[i] = low; }
    },
  },
  flap: {
    says: 'Skin catches the air and pushes it down.', length: 0.55, level: -18,
    make(out, random) {
      thump(out, { gain: 0.9, from: 118, to: 52, drop: 0.03, decay: 0.075, drive: 1.4 });
      noise(out, random, { gain: 0.75, hump: 0.16, from: 260, to: 1000, sweep: 0.08, q: 0.8 });
      noise(out, random, { at: 0.07, gain: 0.4, hump: 0.26, from: 900, to: 330, sweep: 0.15, q: 0.9 });
      noise(out, random, { at: 0.012, gain: 0.25, attack: 0.001, decay: 0.012, from: 2100, q: 1.3 });
    },
  },
  call: {
    says: 'Your call: a chirp too fast to follow, and its ring.', length: 0.9, level: -19,
    make(out, random) {
      voice(out, { length: 0.10, hz: (t) => 4600 * Math.exp(-t * 17) + 820, gain: 0.8, overtones: [0.8, 0.25], rise: 0.002, power: 1 });
      voice(out, { at: 0.02, length: 0.24, hz: (t) => 1240 - 900 * t, gain: 0.26, overtones: [0.8, 0.2, 0.1], rise: 0.01, power: 1.5 });
      thump(out, { gain: 0.5, from: 240, to: 70, drop: 0.02, decay: 0.05 });
      noise(out, random, { gain: 0.14, attack: 0.001, decay: 0.05, from: 4200, to: 1600, sweep: 0.08, q: 1.4 });
      echoes(out, random, { gain: 0.6, length: 0.65, dull: 0.5 });
    },
  },
  ping: {
    says: 'Something small answers from where it is.', length: 0.7, level: -22,
    make(out) {
      modes(out, [[1480, 0.6, 0.07], [2221, 0.3, 0.045], [2960, 0.14, 0.03], [744, 0.2, 0.09]], { attack: 0.002 });
      voice(out, { at: 0.055, length: 0.10, hz: (t) => 1980 + 2400 * t, gain: 0.16, overtones: [1], power: 1 });
    },
  },
  snap: {
    says: 'A moth, gone.', length: 0.29, level: -18,
    make(out, random) {
      noise(out, random, { gain: 0.8, attack: 0.0006, decay: 0.007, from: 2600, to: 1300, q: 1 });
      noise(out, random, { at: 0.032, gain: 0.55, attack: 0.0006, decay: 0.006, from: 1900, q: 1.2 });
      modes(out, [[784, 0.42, 0.075], [1176, 0.30, 0.06], [1568, 0.22, 0.05], [2352, 0.08, 0.03]], { at: 0.012, attack: 0.002 });
      thump(out, { gain: 0.35, from: 210, to: 95, drop: 0.012, decay: 0.022 });
    },
  },
  gulp: {
    says: 'Two swallows, on the wing.', length: 0.42, level: -17,
    make(out, random) {
      [0, 0.17].forEach((at) => {
        voice(out, { at, length: 0.09, hz: (t) => 170 + 2600 * t, gain: 0.7, overtones: [1, 0.3], power: 1 });
        thump(out, { at, gain: 0.6, from: 170, to: 62, drop: 0.018, decay: 0.05, drive: 1.8 });
        noise(out, random, { at: at + 0.05, gain: 0.25, hump: 0.07, from: 700, to: 1500, sweep: 0.05, q: 1.6 });
      });
    },
  },
  bell: {
    says: 'An old bell that something brushed past.', length: 3.6, level: -20,
    make(out, random) {
      // Two of each partial, a hair apart, so that it beats as cast bells do.
      const cast = [[131, 0.35, 1.9], [262, 0.5, 1.45], [313, 0.42, 1.1], [393, 0.24, 0.8], [524, 0.36, 0.75], [789, 0.2, 0.42], [1050, 0.16, 0.30], [1410, 0.1, 0.18], [1890, 0.06, 0.10], [2650, 0.05, 0.05]];
      modes(out, cast, { attack: 0.0016 });
      modes(out, cast.map(([f, g, d], i) => [f * (1 + 0.0021 * (1 + i % 3)), g * 0.6, d]), { attack: 0.0016, phase: 1 });
      noise(out, random, { gain: 0.05, attack: 0.001, decay: 0.02, from: 3000, q: 0.8 });
      echoes(out, random, { gain: 0.5, length: 1.6 });
    },
  },
  hoot: {
    says: 'The owl, far off: two notes, the second lower and longer.', length: 1.9, level: -20,
    make(out, random) {
      voice(out, { length: 0.17, hz: (t) => 402 + 60 * Math.sin(Math.PI * t / 0.17), gain: 0.6, overtones: [1, 0.12, 0.05], rise: 0.04, power: 1 });
      voice(out, { at: 0.25, length: 0.48, hz: (t) => 372 + 26 * Math.sin(Math.PI * t / 0.48) + 5 * Math.sin(2 * Math.PI * 11 * t), gain: 0.8, overtones: [1, 0.14, 0.05], rise: 0.06, power: 1 });
      noise(out, random, { at: 0.25, gain: 0.07, hump: 0.45, from: 700, q: 1.5 });
      echoes(out, random, { gain: 1.1, length: 1.2, dull: 0.25 });
    },
  },
  shriek: {
    says: 'The owl, coming.', length: 0.9, level: -18,
    make(out, random) {
      voice(out, { length: 0.32, hz: (t) => 1500 + 900 * Math.sin(Math.PI * t / 0.32) + 130 * Math.sin(2 * Math.PI * 47 * t), gain: 0.5, overtones: [0.6, 0.4, 0.2], rough: 0.7, rise: 0.01, power: 0.8 });
      noise(out, random, { gain: 0.5, hump: 0.32, from: 2300, to: 3300, sweep: 0.2, q: 1.3, flutter: 0.5 });
      echoes(out, random, { gain: 0.8, length: 0.6 });
    },
  },
  chime: {
    says: 'Through a ring: glass and a little gold.', length: 1.1, level: -20,
    make(out) {
      modes(out, [[660, 0.45, 0.34], [990, 0.38, 0.28], [1320, 0.3, 0.22], [1980, 0.18, 0.14], [2640, 0.08, 0.08], [3960, 0.04, 0.05]], { attack: 0.003 });
      modes(out, [[1485, 0.18, 0.2], [2227, 0.08, 0.12]], { at: 0.05, attack: 0.003 });
    },
  },
  gasp: {
    says: 'Somebody down there sees a bat.', length: 0.75, level: -20,
    make(out, random) {
      noise(out, random, { gain: 0.35, hump: 0.10, from: 1700, to: 2400, sweep: 0.08, q: 1.2 });
      mouth(out, random, { at: 0.11, length: 0.30, hz: (t) => 270 + 520 * Math.sin(Math.PI * Math.min(t / 0.34, 1)) ** 1.5, gain: 0.5, vowel: [[560, 1], [980, 0.8], [2500, 0.25]], breath: 0.18 });
      echoes(out, random, { gain: 0.6, length: 0.4 });
    },
  },
  murmur: {
    says: 'A night market from over its roofs: talk nobody could follow, and a cup set down.', length: 4.2, level: -25,
    make(out, random) {
      const vowels = [[[560, 1], [980, 0.8], [2500, 0.2]], [[390, 1], [1900, 0.4], [2600, 0.2]], [[660, 1], [1500, 0.5], [2400, 0.2]], [[320, 1], [800, 0.6], [2300, 0.1]]];
      for (let who = 0; who < 7; who++) {
        const pitch = [98, 118, 131, 190, 215, 108, 236][who];
        let t = 0.05 + random() * 0.7;
        while (t < 3.7) {
          const length = 0.09 + 0.16 * random();
          const tone = pitch * (0.9 + 0.35 * random());
          mouth(out, random, { at: t, length, hz: (x) => tone * (1.06 - 0.5 * x), gain: 0.10 + 0.13 * random(), vowel: vowels[Math.floor(random() * 4)], breath: 0.25 });
          t += length + (random() < 0.22 ? 0.5 * random() + 0.2 : 0.03);
        }
      }
      for (const at of [0.9, 2.6, 3.2]) modes(out, [[2100 + 900 * random(), 0.05, 0.05], [3900, 0.02, 0.03]], { at });
      echoes(out, random, { gain: 1.3, length: 0.5 });
      for (let i = 0; i < out.length; i++) out[i] *= Math.min(i / RATE / 0.8, 1, (out.length - i) / RATE / 0.9);
    },
  },
  lap: {
    says: 'The river against its quays.', length: 2.6, level: -26,
    make(out, random) {
      noise(out, random, { gain: 0.25, hump: 2.6, from: 420, to: 300, sweep: 1.5, q: 0.6 });
      for (let k = 0; k < 16; k++) {
        const at = random() * 2.2;
        const f = 380 + 700 * random();
        voice(out, { at, length: 0.05 + 0.07 * random(), hz: (t) => f * (1 + 5 * t), gain: 0.10 + 0.12 * random(), power: 1.2 });
      }
      for (let i = 0; i < out.length; i++) out[i] *= Math.min(i / RATE / 0.5, 1, (out.length - i) / RATE / 0.6);
    },
  },
  dog: {
    says: 'A dog, streets away.', length: 1.5, level: -23,
    make(out, random) {
      for (const [at, f] of [[0.02, 1], [0.34, 1.06], [0.86, 0.95]]) {
        mouth(out, random, { at, length: 0.13, hz: (t) => f * (300 + 260 * Math.sin(Math.PI * t / 0.13)), gain: 0.8, vowel: [[620, 1], [1150, 0.8], [2300, 0.2]], breath: 0.35 });
      }
      echoes(out, random, { gain: 1.5, length: 0.7, dull: 0.2 });
    },
  },
};

/** Keeps every second sample, after taking out what half the rate can't hold. */
function halve(x) {
  return Float32Array.from({ length: x.length >> 1 }, (_, i) => {
    let sum = 0;
    for (let k = -24; k <= 24; k++) sum += (x[i * 2 + k] ?? 0) * (k ? Math.sin(Math.PI * k * 0.47) / (Math.PI * k) : 0.47) * (0.5 + 0.5 * Math.cos(Math.PI * k / 25));
    return sum;
  });
}

function wav(x, rate) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2));
  return b;
}

const folder = new URL('./sounds/', import.meta.url);
mkdirSync(folder, { recursive: true });
let all = 0;
for (const [name, { length, level, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  const file = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '40k', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-map_metadata', '-1', '-f', 'ogg', 'pipe:1'], { input: wav(halve(finish(out, level)), RATE / 2) });
  writeFileSync(new URL(`night-${name}.ogg`, folder), file);
  all += file.length;
  console.log(name, file.length);
}
console.log('all', all);
