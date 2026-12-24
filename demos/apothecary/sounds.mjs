// Makes this world's sounds and writes them into sounds.blood as data URLs: node demos/apothecary/sounds.mjs
import { writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

// A module hands the host at most 4 KB of text at a time, so each sound is 8-bit and keeps only the
// samples a second it needs.
const LIMIT = 4096;

/** A voice whose pitch follows `hz(t)`, with overtones, for `length` seconds. */
function voice(out, { at = 0, length, hz, gain, overtones, rough = 0, swell = 0.018, fade = 0.7}) {
  let phase = 0;
  for (let i = 0; i < length * RATE; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * hz(t)) / RATE;
    const shape = Math.min(t / swell, 1) * Math.sin(Math.PI * Math.min(t / length, 1)) ** fade;
    const buzz = 1 - rough * (0.5 + 0.5 * Math.sin(2 * Math.PI * 83 * t));
    let v = 0;
    overtones.forEach((level, k) => { v += level * Math.sin(phase * (k + 1)); });
    out[Math.round(at * RATE) + i] += v * buzz * shape * gain;
  }
}

const drip = (out, at, from, long, gain, rise = 1.1) => voice(out, { at, length: long, hz: (t) => from * (1 + (t / long) * rise), gain, overtones: [1, 0.18] });

const SOUNDS = {
  PLOP: {
    says: 'Something goes into the cauldron.', rate: 8000, length: 0.34, level: -17,
    make(out, random) {
      thump(out, { gain: 0.5, from: 210, to: 80, drop: 0.02, decay: 0.05, drive: 1.6 });
      drip(out, 0.035, 330, 0.09, 0.9, 1.6);
      for (let i = 0; i < 6; i++) drip(out, 0.09 + random() * 0.18, 500 + random() * 900, 0.016 + random() * 0.02, 0.22);
      noise(out, random, { gain: 0.35, attack: 0.001, decay: 0.03, from: 2400, to: 700, sweep: 0.05, q: 0.7, type: 'low' });
    },
  },
  POUR: {
    says: 'A little of a liquid running into more of it.', rate: 8000, length: 0.36, level: -22,
    make(out, random) {
      noise(out, random, { gain: 0.28, hump: 0.34, from: 1500, to: 1900, sweep: 0.3, q: 1.2, flutter: 1.2 });
      for (let i = 0; i < 15; i++) drip(out, 0.01 + random() * 0.3, 380 + random() * 900, 0.018 + random() * 0.03, 0.4, 0.9);
    },
  },
  SMASH: {
    says: 'Glass on stone.', rate: 11000, length: 0.27, level: -15,
    make(out, random) {
      noise(out, random, { gain: 1, attack: 0.0004, decay: 0.012, from: 4200, to: 2600, q: 0.6 });
      for (let i = 0; i < 16; i++) modes(out, [[2100 + random() * 3000, 0.5, 0.02 + random() * 0.03], [3600 + random() * 1700, 0.3, 0.015]], { at: random() ** 2 * 0.17, gain: 0.55, attack: 0.0004 });
    },
  },
  CORK: {
    says: 'A cork leaves a bottle.', rate: 9000, length: 0.2, level: -15,
    make(out, random) {
      thump(out, { gain: 1, from: 620, to: 240, drop: 0.012, decay: 0.022, drive: 1.8 });
      noise(out, random, { at: 0.004, gain: 0.5, attack: 0.001, decay: 0.03, from: 1800, to: 900, sweep: 0.05, q: 1.4 });
      voice(out, { at: 0.006, length: 0.07, hz: (t) => 420 + 3200 * t, gain: 0.5, overtones: [1, 0.3] });
    },
  },
  BOOM: {
    says: 'A small mistake.', rate: 5500, length: 0.54, level: -12,
    make(out, random) {
      thump(out, { gain: 1.2, from: 130, to: 38, drop: 0.06, attack: 0.002, decay: 0.16, drive: 3.4 });
      noise(out, random, { gain: 0.9, attack: 0.001, decay: 0.09, from: 1700, to: 260, sweep: 0.18, q: 0.6, type: 'low' });
      noise(out, random, { at: 0.08, gain: 0.4, attack: 0.03, decay: 0.16, from: 500, to: 160, sweep: 0.3, q: 0.7, type: 'low', flutter: 0.8 });
    },
  },
  MEOW: {
    says: 'The cat has a remark.', rate: 7500, length: 0.4, level: -19,
    make(out) {
      voice(out, { length: 0.38, hz: (t) => 520 + 420 * Math.sin(Math.PI * Math.min(t / 0.30, 1)) - 180 * t, gain: 0.8, overtones: [0.7, 0.55, 0.42, 0.25, 0.16, 0.1], swell: 0.05, fade: 0.8 });
    },
  },
  PURR: {
    says: 'A quarter second of being content.', rate: 4500, length: 0.6, level: -20,
    make(out, random) {
      for (let i = 0; i < 15; i++) {
        const at = i * 0.039;
        thump(out, { at, gain: 0.7 * Math.sin(Math.PI * (i + 0.7) / 15.6) ** 0.5, from: 105, to: 70, drop: 0.006, decay: 0.010, drive: 2 });
        noise(out, random, { at, gain: 0.16, attack: 0.002, decay: 0.012, from: 420, to: 260, q: 0.9 });
      }
    },
  },
  CROAK: {
    says: 'The frog, on being handled.', rate: 7000, length: 0.3, level: -17,
    make(out) {
      for (let i = 0; i < 9; i++) voice(out, { at: i * 0.022, length: 0.03, hz: () => 160 + i * 9, gain: 0.9 * Math.sin(Math.PI * (i + 1) / 10), overtones: [0.5, 0.7, 0.9, 0.6, 0.5, 0.4, 0.2], swell: 0.003, fade: 1 });
      voice(out, { at: 0.2, length: 0.09, hz: (t) => 240 + 1400 * t, gain: 0.5, overtones: [0.7, 0.8, 0.4, 0.2], rough: 0.4 });
    },
  },
  AAH: {
    says: 'One note of a bass who has no lungs. Sung at 196 Hz.', rate: 5500, length: 0.54, level: -17,
    make(out) {
      const f0 = 196;
      const formant = (hz) => Math.exp(-(((hz - 640) / 160) ** 2)) + 0.6 * Math.exp(-(((hz - 1080) / 180) ** 2)) + 0.22 * Math.exp(-(((hz - 2450) / 260) ** 2));
      const overtones = Array.from({ length: 13 }, (_, k) => formant(f0 * (k + 1)) + 0.10 / (k + 1));
      voice(out, { length: 0.54, hz: (t) => f0 * (1 + 0.012 * Math.sin(2 * Math.PI * 5.6 * t) * Math.min(t * 5, 1)), gain: 0.8, overtones, swell: 0.05, fade: 0.4 });
    },
  },
  CRACKLE: {
    says: 'A spark jumps.', rate: 11000, length: 0.12, level: -17,
    make(out, random) {
      for (let i = 0; i < 9; i++) noise(out, random, { at: random() * 0.07, gain: 1 - i * 0.07, attack: 0.0003, decay: 0.003 + random() * 0.004, from: 3000 + random() * 2000, q: 0.7 });
    },
  },
  FIZZ: {
    says: 'Something starts to work.', rate: 11000, length: 0.27, level: -24,
    make(out, random) {
      noise(out, random, { gain: 0.7, hump: 0.26, from: 3000, to: 5000, sweep: 0.25, q: 0.7, flutter: 0.8 });
      for (let i = 0; i < 18; i++) noise(out, random, { at: random() * 0.24, gain: 0.6, attack: 0.0004, decay: 0.002, from: 4200, q: 1 });
    },
  },
  POP: {
    says: 'A bubble that had it coming.', rate: 10000, length: 0.09, level: -18,
    make(out, random) {
      voice(out, { length: 0.045, hz: (t) => 700 + 16000 * t, gain: 1, overtones: [1, 0.2], swell: 0.002 });
      noise(out, random, { gain: 0.5, attack: 0.0004, decay: 0.004, from: 3500, q: 0.8 });
    },
  },
  BELL: {
    says: 'The bell that puts a room to rights.', rate: 7500, length: 0.4, level: -16,
    make(out) {
      modes(out, [[1046, 0.9, 0.30], [2093, 0.5, 0.18], [2510, 0.45, 0.14], [3380, 0.25, 0.08], [1052, 0.4, 0.30]], { attack: 0.0006 });
    },
  },
  BREATH: {
    says: 'The bellows.', rate: 8000, length: 0.36, level: -19,
    make(out, random) {
      noise(out, random, { gain: 1, hump: 0.34, from: 380, to: 900, via: 1500, sweep: 0.3, q: 0.8, type: 'low' });
      voice(out, { at: 0.02, length: 0.2, hz: (t) => 120 - 100 * t, gain: 0.25, overtones: [0.6, 0.4, 0.5, 0.2], rough: 0.8 });
    },
  },
  GRIND: {
    says: 'Stone on something that was whole.', rate: 9000, length: 0.24, level: -18,
    make(out, random) {
      thump(out, { gain: 0.4, from: 260, to: 150, drop: 0.01, decay: 0.02, drive: 1.5 });
      for (let i = 0; i < 12; i++) noise(out, random, { at: random() * 0.15, gain: 0.7, attack: 0.0006, decay: 0.008, from: 1500 + random() * 1800, to: 900, q: 0.9 });
    },
  },
  PAGE: {
    says: 'A page is turned.', rate: 9000, length: 0.3, level: -22,
    make(out, random) {
      noise(out, random, { gain: 0.8, hump: 0.24, from: 900, to: 2600, via: 1800, sweep: 0.22, q: 0.7, flutter: 1.1 });
      noise(out, random, { at: 0.2, gain: 0.5, attack: 0.001, decay: 0.02, from: 1600, to: 700, q: 0.7 });
    },
  },
  DING: {
    says: 'A glass is asked its note. 880 Hz.', rate: 6000, length: 0.5, level: -18,
    make(out) { modes(out, [[880, 1, 0.4], [882.5, 0.5, 0.4], [2030, 0.18, 0.12], [2380, 0.1, 0.06]], { attack: 0.004 }); },
  },
  GROW: {
    says: 'Green things in a hurry.', rate: 6000, length: 0.5, level: -20,
    make(out, random) {
      for (let i = 0; i < 16; i++) {
        const at = i * 0.028 + random() * 0.02;
        voice(out, { at, length: 0.022, hz: (t) => 180 + random() * 20 + i * 16 + 600 * t, gain: 0.5, overtones: [0.6, 0.5, 0.4, 0.3], swell: 0.003, rough: 0.6 });
      }
      noise(out, random, { gain: 0.35, hump: 0.48, from: 700, to: 2300, sweep: 0.45, q: 0.8, flutter: 1.2 });
    },
  },
  THUNDER: {
    says: 'Weather, at arm’s length.', rate: 5000, length: 0.6, level: -14,
    make(out, random) {
      noise(out, random, { gain: 0.9, attack: 0.001, decay: 0.03, from: 2200, to: 700, q: 0.6 });
      for (let i = 0; i < 6; i++) noise(out, random, { at: 0.03 + i * 0.07 + random() * 0.04, gain: 0.8 - i * 0.1, attack: 0.012, decay: 0.08, from: 330, to: 110, q: 0.7, type: 'low' });
      thump(out, { at: 0.02, gain: 0.7, from: 90, to: 40, drop: 0.08, decay: 0.2, drive: 2.5 });
    },
  },
  HUM: {
    says: 'The pot is thinking of a tune.', rate: 4000, length: 0.7, level: -20,
    make(out) { voice(out, { length: 0.69, hz: (t) => 220 + 1.5 * Math.sin(t * 30), gain: 0.8, overtones: [0.8, 0.35, 0.2, 0.06], swell: 0.2, fade: 1.2 }); },
  },
  CLACK: {
    says: 'Bone taps bone.', rate: 9000, length: 0.12, level: -17,
    make(out) { modes(out, [[1180, 1, 0.016], [2350, 0.6, 0.009], [3300, 0.3, 0.005]], { attack: 0.0004 }); },
  },
  WONDER: {
    says: 'Three notes for something new in the book.', rate: 6500, length: 0.46, level: -17,
    make(out) {
      [[0, 659], [0.09, 880], [0.18, 1319]].forEach(([at, hz]) => modes(out, [[hz, 0.8, 0.2], [hz * 2.01, 0.25, 0.09], [hz * 3.02, 0.1, 0.04]], { at, attack: 0.003 }));
    },
  },
  SPLAT: {
    says: 'Something soft arrives.', rate: 8000, length: 0.26, level: -18,
    make(out, random) {
      noise(out, random, { gain: 1, attack: 0.001, decay: 0.022, from: 2300, to: 500, sweep: 0.05, q: 0.7, type: 'low' });
      for (let i = 0; i < 7; i++) drip(out, 0.015 + random() * 0.17, 500 + random() * 1000, 0.012 + random() * 0.016, 0.26);
    },
  },
};


/** Keeps one sample in every `by`, after taking out what the lower rate can't hold. */
function thin(x, by) {
  const half = Math.round(by * 12);
  const taps = Array.from({ length: half * 2 + 1 }, (_, i) => {
    const d = i - half;
    const sinc = d ? Math.sin((Math.PI * d * 0.92) / by) / (Math.PI * d) : 0.92 / by;
    return sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
  });
  return Float32Array.from({ length: Math.floor(x.length / by) }, (_, i) => {
    // A rate that doesn't divide the engine's falls between two of its samples.
    const at = (t) => { const j = Math.floor(t), f = t - j; return (x[j] ?? 0) * (1 - f) + (f ? (x[j + 1] ?? 0) * f : 0); };
    let sum = 0;
    for (let k = -half; k <= half; k++) sum += at(i * by + k) * taps[k + half];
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

let text = '/// Written by sounds.mjs.\nnamespace apothecary\n';
for (const [name, { says, rate, length, level, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), RATE / rate), rate).toString('base64')}`;
  if (url.length > LIMIT) throw new Error(`${name} is ${url.length} bytes of text, over ${LIMIT}`);
  text += `\n/// ${says}\nconst S_${name}: str = "${url}"\n`;
  console.log(name, url.length);
}

const names = Object.keys(SOUNDS);
const low = (n) => n.toLowerCase();
text += `
pub struct Sounds {
${names.map((n) => `    /// ${SOUNDS[n].says}\n    pub ${low(n)}: u32`).join('\n')}
}

pub fn Sounds.new(mut w: bxr.World) -> Sounds {
    Sounds {
${names.map((n) => `        ${low(n)}: w.load_sound(S_${n})`).join('\n')}
    }
}
`;
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
