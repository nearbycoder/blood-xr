// Makes the sounds the engine doesn't have (a club on glass, a ball in a cup, a rib that rings, a giant's
// laugh) and writes them into sounds.blood as data URLs, so the module needs no files beside it:
// node demos/nine-pints/sounds.mjs
import { writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

// A module hands the host at most 4 KB of text at a time, so each sound is 8-bit and keeps only the
// samples a second it needs.
const LIMIT = 4096;

/** A voice whose pitch follows `hz(t)`, with overtones, for `length` seconds. */
function voice(out, { at = 0, length, hz, gain, overtones, rough = 0 }) {
  let phase = 0;
  for (let i = 0; i < length * RATE; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * hz(t)) / RATE;
    const shape = Math.min(t / 0.012, 1) * Math.sin(Math.PI * Math.min(t / length, 1)) ** 0.7;
    const buzz = 1 - rough * (0.5 + 0.5 * Math.sin(2 * Math.PI * 61 * t));
    let v = 0;
    overtones.forEach((level, k) => { v += level * Math.sin(phase * (k + 1)); });
    out[Math.round(at * RATE) + i] += v * shape * buzz * gain;
  }
}

const bubble = (out, random, at, low, high, gain) => {
  const from = low + random() * (high - low);
  const long = 0.014 + random() * 0.022;
  voice(out, { at, length: long, hz: (t) => from * (1 + (t / long) * 0.9), gain, overtones: [1, 0.2] });
};

const SOUNDS = {
  TOCK: {
    says: 'Brass meets a glass ball full of blood.', rate: 15000, length: 0.19, level: -16,
    make(out, random) {
      modes(out, [[1840, 0.6, 0.022], [3130, 0.5, 0.013], [4720, 0.35, 0.008], [620, 0.5, 0.030]], { attack: 0.0003 });
      noise(out, random, { gain: 0.35, attack: 0.0003, decay: 0.004, from: 5200, to: 3000, q: 0.8 });
      thump(out, { gain: 0.4, from: 300, to: 150, drop: 0.01, decay: 0.03, drive: 1.5 });
      bubble(out, random, 0.045, 320, 420, 0.13);
    },
  },
  KNOCK: {
    says: 'The ball against a painted kerb.', rate: 11000, length: 0.2, level: -18,
    make(out, random) {
      modes(out, [[410, 0.7, 0.028], [980, 0.45, 0.016], [2240, 0.3, 0.008], [3400, 0.2, 0.005]], { attack: 0.0004 });
      noise(out, random, { gain: 0.25, attack: 0.0004, decay: 0.006, from: 2600, to: 1500, q: 0.9 });
    },
  },
  RATTLE: {
    says: 'It drops into a cup and rolls round the bottom.', rate: 9000, length: 0.33, level: -16,
    make(out, random) {
      [0, 0.055, 0.100, 0.137, 0.168, 0.194, 0.217, 0.238].forEach((at, i) => {
        const g = 0.86 ** i;
        modes(out, [[720 + 40 * (i % 3), 0.6, 0.03], [1540, 0.4, 0.018], [2700, 0.25, 0.008]], { at, gain: g, attack: 0.0004 });
        noise(out, random, { at, gain: 0.2 * g, attack: 0.0004, decay: 0.005, from: 3000, to: 1600, q: 0.9 });
      });
      thump(out, { gain: 0.6, from: 170, to: 78, drop: 0.02, decay: 0.05, drive: 2 });
    },
  },
  BONE_NOTE: {
    says: 'A rib rings like a bar of a xylophone. Its pitch at 1 is a C.', rate: 9000, length: 0.33, level: -17,
    make(out, random) {
      modes(out, [[523.25, 0.9, 0.085], [2093, 0.35, 0.028], [5230 * 0.8, 0.12, 0.009]], { attack: 0.0006 });
      noise(out, random, { gain: 0.16, attack: 0.0004, decay: 0.006, from: 2400, to: 1500, q: 0.9 });
    },
  },
  BOUNCE: {
    says: 'Something soft and wet throws the ball back.', rate: 9000, length: 0.3, level: -17,
    make(out, random) {
      voice(out, { length: 0.22, hz: (t) => 150 + 260 * Math.exp(-t * 16) + 26 * Math.sin(t * 80), gain: 0.7, overtones: [1, 0.4, 0.2] });
      noise(out, random, { gain: 0.5, attack: 0.001, decay: 0.02, from: 1500, to: 500, sweep: 0.05, q: 0.8, type: 'low' });
      for (let i = 0; i < 4; i++) bubble(out, random, 0.05 + random() * 0.16, 300, 800, 0.2);
    },
  },
  CLACK: {
    says: 'Teeth.', rate: 13000, length: 0.12, level: -20,
    make(out, random) {
      modes(out, [[1260, 0.6, 0.012], [2480, 0.5, 0.008], [4100, 0.35, 0.005]], { attack: 0.0003 });
      noise(out, random, { gain: 0.3, attack: 0.0003, decay: 0.004, from: 4200, to: 2400, q: 0.8 });
    },
  },
  ZAP: {
    says: 'A nerve takes hold.', rate: 10000, length: 0.29, level: -18,
    make(out, random) {
      voice(out, { length: 0.26, hz: (t) => 180 + 1500 * (t / 0.26) ** 2, gain: 0.5, overtones: [1, 0.8, 0.6, 0.5, 0.4], rough: 0.9 });
      noise(out, random, { gain: 0.45, hump: 0.24, from: 2400, to: 4200, sweep: 0.24, q: 1.1, flutter: 1.5 });
    },
  },
  SIZZLE: {
    says: 'The ball sinks in acid.', rate: 9500, length: 0.31, level: -17,
    make(out, random) {
      thump(out, { gain: 0.7, from: 210, to: 70, drop: 0.03, decay: 0.05, drive: 2 });
      noise(out, random, { gain: 0.6, attack: 0.001, decay: 0.03, from: 1800, to: 600, sweep: 0.05, q: 0.7, type: 'low' });
      noise(out, random, { at: 0.05, gain: 0.5, attack: 0.02, decay: 0.08, from: 3900, to: 2700, sweep: 0.2, q: 0.7, flutter: 0.9 });
      for (let i = 0; i < 7; i++) bubble(out, random, 0.03 + random() * 0.23, 260, 760, 0.28);
    },
  },
  GUSH: {
    says: 'Blood comes up, a lot of it.', rate: 8000, length: 0.37, level: -16,
    make(out, random) {
      thump(out, { gain: 0.9, from: 150, to: 46, drop: 0.05, decay: 0.08, drive: 2.4 });
      noise(out, random, { gain: 0.9, hump: 0.34, from: 500, to: 1700, via: 900, sweep: 0.3, q: 0.8, flutter: 1.2 });
      for (let i = 0; i < 10; i++) bubble(out, random, 0.06 + random() * 0.26, 240, 900, 0.26);
    },
  },
  SPLAT: {
    says: 'A handful of it lands.', rate: 8000, length: 0.26, level: -21,
    make(out, random) {
      noise(out, random, { gain: 1, attack: 0.001, decay: 0.022, from: 2300, to: 500, sweep: 0.05, q: 0.7, type: 'low' });
      for (let i = 0; i < 7; i++) bubble(out, random, 0.015 + random() * 0.18, 500, 1500, 0.26);
    },
  },
  GULP: {
    says: 'The giant swallows a pint.', rate: 7000, length: 0.4, level: -17,
    make(out, random) {
      voice(out, { length: 0.17, hz: (t) => 74 + 5200 * t * t, gain: 0.9, overtones: [0.8, 0.3, 0.1] });
      noise(out, random, { at: 0.10, gain: 0.5, hump: 0.2, from: 600, to: 1300, sweep: 0.2, q: 1.2, flutter: 1 });
      voice(out, { at: 0.19, length: 0.18, hz: (t) => 160 - 420 * t, gain: 0.7, overtones: [0.8, 0.35, 0.2] });
    },
  },
  ROLL: {
    says: 'A grain of a glass ball rolling over felt. One after another they are the whole of it.', rate: 6000, length: 0.17, level: -24,
    make(out, random) {
      noise(out, random, { gain: 0.9, hump: 0.16, from: 420, to: 520, sweep: 0.14, q: 1.1, flutter: 0.8 });
      noise(out, random, { gain: 0.25, hump: 0.15, from: 1500, to: 1300, sweep: 0.12, q: 1.6 });
    },
  },
  BUTTON: {
    says: 'A brass button jumps up and rings: two notes, a fifth apart.', rate: 9500, length: 0.31, level: -17,
    make(out, random) {
      modes(out, [[1568, 0.7, 0.06], [3920, 0.25, 0.02]], { attack: 0.0005 });
      modes(out, [[2349, 0.9, 0.085], [4300, 0.2, 0.02]], { at: 0.075, attack: 0.0005 });
      noise(out, random, { gain: 0.15, attack: 0.0004, decay: 0.005, from: 4000, to: 2500, q: 0.9 });
    },
  },
  LUB: {
    says: 'The first half of a heartbeat, heard through a chest.', rate: 4000, length: 0.3, level: -17,
    make(out, random) {
      thump(out, { gain: 1, from: 92, to: 47, drop: 0.03, attack: 0.008, decay: 0.05, drive: 2.6 });
      noise(out, random, { gain: 0.14, attack: 0.006, decay: 0.03, from: 210, q: 1, type: 'low' });
    },
  },
  DUB: {
    says: 'The second half, higher and shorter.', rate: 4000, length: 0.22, level: -19,
    make(out, random) {
      thump(out, { gain: 0.9, from: 128, to: 66, drop: 0.018, attack: 0.005, decay: 0.032, drive: 2.4 });
      noise(out, random, { gain: 0.12, attack: 0.004, decay: 0.02, from: 260, q: 1, type: 'low' });
    },
  },
  PIPE: {
    says: 'One pipe of a fairground organ, with a wheeze in it. Its pitch at 1 is a C.', rate: 9000, length: 0.33, level: -20,
    make(out, random) {
      noise(out, random, { gain: 0.10, attack: 0.006, decay: 0.05, from: 2400, q: 1.2 });
      voice(out, { length: 0.32, hz: (t) => 523.25 * (1 + 0.006 * Math.sin(t * 44)), gain: 0.6, overtones: [1, 0.35, 0.45, 0.12, 0.18, 0.05], rough: 0.10 });
    },
  },
  HA: {
    says: 'One ha of a very large man.', rate: 7000, length: 0.34, level: -15,
    make(out, random) {
      noise(out, random, { gain: 0.35, attack: 0.02, decay: 0.05, from: 900, to: 600, q: 0.8 });
      voice(out, { at: 0.02, length: 0.29, hz: (t) => 118 - 70 * t + 3 * Math.sin(t * 40), gain: 0.9, overtones: [0.7, 0.85, 0.75, 0.55, 0.6, 0.5, 0.22, 0.12], rough: 0.12 });
    },
  },
  SNORE: {
    says: 'He is asleep.', rate: 5000, length: 0.58, level: -22,
    make(out, random) {
      noise(out, random, { gain: 0.9, hump: 0.55, from: 240, to: 420, sweep: 0.5, q: 1.4, flutter: 1.6 });
      voice(out, { length: 0.55, hz: (t) => 46 + 12 * t, gain: 0.5, overtones: [0.6, 0.6, 0.5, 0.4, 0.3], rough: 0.9 });
    },
  },
};

/** Keeps one sample in every `by`, after taking out what the lower rate can't hold. `by` may be a fraction. */
function thin(x, by) {
  const half = Math.ceil(by * 12);
  return Float32Array.from({ length: Math.floor(x.length / by) }, (_, i) => {
    const mid = i * by;
    const first = Math.ceil(mid - half);
    let sum = 0;
    for (let k = first; k <= mid + half; k++) {
      const d = k - mid;
      const sinc = Math.abs(d) > 1e-6 ? Math.sin((Math.PI * d * 0.92) / by) / (Math.PI * d) : 0.92 / by;
      sum += (x[k] ?? 0) * sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
    }
    return sum;
  });
}

function wav(x, rate) {
  const b = Buffer.alloc(44 + x.length);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(x.length, 40);
  x.forEach((v, i) => b.writeUInt8(Math.max(0, Math.min(255, Math.round(128 + v * 127))), 44 + i));
  return b;
}

let text = '/// Written by sounds.mjs.\nnamespace nine_pints\n';
for (const [name, { says, rate, length, level, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), RATE / rate), rate).toString('base64')}`;
  if (url.length > LIMIT) throw new Error(`${name} is ${url.length} bytes of text, over ${LIMIT}`);
  text += `\n/// ${says}\nconst ${name}: str = "${url}"\n`;
  console.log(name, url.length);
}
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
