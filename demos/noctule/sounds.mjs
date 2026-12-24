// Makes the sounds of a night flight (air, skin, a call and what answers) and writes them into
// sounds.blood as data URLs, so the module needs no files beside it: node demos/noctule/sounds.mjs
import { writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

// A module hands the host at most 4 KB of text at a time, so each sound is 8-bit and keeps only the
// samples a second it needs.
const LIMIT = 4096;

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
  AIR: {
    says: 'A breath of wind. Laid over itself again and again it never repeats.', rate: 4000, length: 0.74, level: -22,
    make(out, random) {
      noise(out, random, { gain: 0.8, hump: 0.74, from: 330, to: 430, sweep: 0.5, q: 0.6 });
      noise(out, random, { gain: 0.3, hump: 0.74, from: 900, to: 760, sweep: 0.5, q: 1.1, flutter: 0.2 });
    },
  },
  FLAP: {
    says: 'Skin catches the air and pushes it down.', rate: 8000, length: 0.36, level: -18,
    make(out, random) {
      thump(out, { gain: 0.9, from: 118, to: 52, drop: 0.03, decay: 0.075, drive: 1.4 });
      noise(out, random, { gain: 0.75, hump: 0.16, from: 260, to: 1000, sweep: 0.08, q: 0.8 });
      noise(out, random, { at: 0.07, gain: 0.4, hump: 0.26, from: 900, to: 330, sweep: 0.15, q: 0.9 });
      noise(out, random, { at: 0.012, gain: 0.25, attack: 0.001, decay: 0.012, from: 2100, q: 1.3 });
    },
  },
  CALL: {
    says: 'Your call: a chirp too fast to follow, and its ring.', rate: 10800, length: 0.27, level: -19,
    make(out, random) {
      voice(out, { length: 0.10, hz: (t) => 4600 * Math.exp(-t * 17) + 820, gain: 0.8, overtones: [0.8, 0.25], rise: 0.002, power: 1 });
      voice(out, { at: 0.02, length: 0.24, hz: (t) => 1240 - 900 * t, gain: 0.26, overtones: [0.8, 0.2, 0.1], rise: 0.01, power: 1.5 });
      thump(out, { gain: 0.5, from: 240, to: 70, drop: 0.02, decay: 0.05 });
      noise(out, random, { gain: 0.14, attack: 0.001, decay: 0.05, from: 4200, to: 1600, sweep: 0.08, q: 1.4 });
    },
  },
  PING: {
    says: 'Something small answers from where it is.', rate: 8000, length: 0.36, level: -22,
    make(out) {
      modes(out, [[1480, 0.6, 0.07], [2221, 0.3, 0.045], [2960, 0.14, 0.03], [744, 0.2, 0.09]], { attack: 0.002 });
      voice(out, { at: 0.055, length: 0.10, hz: (t) => 1980 + 2400 * t, gain: 0.16, overtones: [1], power: 1 });
    },
  },
  SNAP: {
    says: 'A moth, gone.', rate: 9600, length: 0.29, level: -18,
    make(out, random) {
      noise(out, random, { gain: 0.8, attack: 0.0006, decay: 0.007, from: 2600, to: 1300, q: 1 });
      noise(out, random, { at: 0.032, gain: 0.55, attack: 0.0006, decay: 0.006, from: 1900, q: 1.2 });
      modes(out, [[784, 0.42, 0.075], [1176, 0.30, 0.06], [1568, 0.22, 0.05], [2352, 0.08, 0.03]], { at: 0.012, attack: 0.002 });
      thump(out, { gain: 0.35, from: 210, to: 95, drop: 0.012, decay: 0.022 });
    },
  },
  GULP: {
    says: 'Two swallows, on the wing.', rate: 7000, length: 0.42, level: -17,
    make(out, random) {
      [0, 0.17].forEach((at) => {
        voice(out, { at, length: 0.09, hz: (t) => 170 + 2600 * t, gain: 0.7, overtones: [1, 0.3], power: 1 });
        thump(out, { at, gain: 0.6, from: 170, to: 62, drop: 0.018, decay: 0.05, drive: 1.8 });
        noise(out, random, { at: at + 0.05, gain: 0.25, hump: 0.07, from: 700, to: 1500, sweep: 0.05, q: 1.6 });
      });
    },
  },
  BELL: {
    says: 'An old bell that something brushed past.', rate: 4000, length: 0.74, level: -18,
    make(out) {
      modes(out, [[131, 0.35, 0.55], [262, 0.5, 0.42], [313, 0.42, 0.36], [393, 0.26, 0.28], [524, 0.38, 0.22], [789, 0.2, 0.13], [1050, 0.16, 0.08], [1410, 0.1, 0.05]], { attack: 0.0016 });
    },
  },
  HOOT: {
    says: 'The owl, far off: two notes, the second lower and longer.', rate: 4000, length: 0.74, level: -20,
    make(out, random) {
      voice(out, { length: 0.17, hz: (t) => 402 + 60 * Math.sin(Math.PI * t / 0.17), gain: 0.6, overtones: [1, 0.12, 0.05], rise: 0.04, power: 1 });
      voice(out, { at: 0.25, length: 0.48, hz: (t) => 372 + 26 * Math.sin(Math.PI * t / 0.48) + 5 * Math.sin(2 * Math.PI * 11 * t), gain: 0.8, overtones: [1, 0.14, 0.05], rise: 0.06, power: 1 });
      noise(out, random, { at: 0.25, gain: 0.07, hump: 0.45, from: 700, q: 1.5 });
    },
  },
  SHRIEK: {
    says: 'The owl, coming.', rate: 8800, length: 0.33, level: -18,
    make(out, random) {
      voice(out, { length: 0.32, hz: (t) => 1500 + 900 * Math.sin(Math.PI * t / 0.32) + 130 * Math.sin(2 * Math.PI * 47 * t), gain: 0.5, overtones: [0.6, 0.4, 0.2], rough: 0.7, rise: 0.01, power: 0.8 });
      noise(out, random, { gain: 0.5, hump: 0.32, from: 2300, to: 3300, sweep: 0.2, q: 1.3, flutter: 0.5 });
    },
  },
  CHIME: {
    says: 'Through a ring: glass and a little gold.', rate: 7600, length: 0.39, level: -19,
    make(out) {
      modes(out, [[660, 0.45, 0.16], [990, 0.38, 0.13], [1320, 0.3, 0.10], [1980, 0.18, 0.07], [2640, 0.08, 0.04]], { attack: 0.003 });
      modes(out, [[1485, 0.18, 0.09], [2227, 0.08, 0.05]], { at: 0.05, attack: 0.003 });
    },
  },
};

/** Keeps one sample in every `by`, after taking out what the lower rate can't hold. */
function thin(x, by) {
  const half = Math.ceil(by * 12);
  const at = (i, k) => {
    const d = k - i * by;
    const sinc = Math.abs(d) > 1e-6 ? Math.sin((Math.PI * d * 0.92) / by) / (Math.PI * d) : 0.92 / by;
    return sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
  };
  return Float32Array.from({ length: Math.floor(x.length / by) }, (_, i) => {
    let sum = 0;
    const mid = Math.round(i * by);
    for (let k = mid - half; k <= mid + half; k++) sum += (x[k] ?? 0) * at(i, k);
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

let text = '/// Written by sounds.mjs.\nnamespace noctule\n';
for (const [name, { says, rate, length, level, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), RATE / rate), rate).toString('base64')}`;
  if (url.length > LIMIT) throw new Error(`${name} is ${url.length} bytes of text, over ${LIMIT}`);
  text += `\n/// ${says}\nconst ${name}_WAV: str = "${url}"\n`;
  console.log(name, url.length);
}
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
