// Makes the sounds the engine doesn't have (wet cuts, bone, a well, a heart) and writes them into
// sounds.blood as data URLs, so the module needs no files beside it: node demos/viscera/sounds.mjs
import { writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';
import { thin } from '../../tools/thin.mjs';

// A module hands the host at most 4 KB of text at a time, so each sound is 8-bit and keeps only the
// samples a second it needs. Sharp attacks come from the engine's own sounds, played with these.
const LIMIT = 4096;

/** A voice whose pitch follows `hz(t)`, with overtones, for `length` seconds. */
function voice(out, { at = 0, length, hz, gain, overtones, rough = 0 }) {
  let phase = 0;
  for (let i = 0; i < length * RATE; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * hz(t)) / RATE;
    const shape = Math.min(t / 0.018, 1) * Math.sin(Math.PI * Math.min(t / length, 1)) ** 0.7;
    const buzz = 1 - rough * (0.5 + 0.5 * Math.sin(2 * Math.PI * 83 * t));
    let v = 0;
    overtones.forEach((level, k) => { v += level * Math.sin(phase * (k + 1)); });
    out[Math.round(at * RATE) + i] += v * shape * buzz * gain;
  }
}

/** Something soft and full of liquid gives way: a slap, a low squelch, and small bubbles that close. */
function squish(out, random, { slap, squelch, bubbles, length }) {
  noise(out, random, { gain: 0.9, attack: 0.0008, decay: 0.012, from: slap, to: slap * 0.35, sweep: 0.03, q: 0.7 });
  thump(out, { gain: 0.65, from: 190, to: 62, drop: 0.018, decay: 0.04, drive: 2 });
  noise(out, random, { at: 0.012, gain: 0.8, hump: length * 0.75, from: squelch, to: squelch * 2.3, via: squelch * 0.6, sweep: length * 0.7, q: 3.2, flutter: 1.3 });
  for (let i = 0; i < bubbles; i++) {
    const from = 260 + random() * 620;
    const long = 0.014 + random() * 0.022;
    voice(out, { at: 0.03 + random() * (length - 0.09), length: long, hz: (t) => from * (1 + (t / long) * 0.9), gain: 0.30, overtones: [1, 0.2] });
  }
}

const SOUNDS = {
  WET_ONE: { says: 'A clean wet cut.', rate: 9000, length: 0.32, level: -17, make: (out, random) => squish(out, random, { slap: 3600, squelch: 620, bubbles: 6, length: 0.3 }) },
  WET_TWO: { says: 'A slower, deeper one.', rate: 8000, length: 0.36, level: -17, make: (out, random) => squish(out, random, { slap: 2500, squelch: 410, bubbles: 9, length: 0.34 }) },
  WET_THREE: { says: 'A short slap of one.', rate: 11000, length: 0.24, level: -17, make: (out, random) => squish(out, random, { slap: 4400, squelch: 900, bubbles: 4, length: 0.2 }) },
  CRUNCH: {
    says: 'Bone gives.', rate: 11000, length: 0.24, level: -17,
    make(out, random) {
      for (let i = 0; i < 7; i++) {
        const at = i * 0.013 + random() * 0.008;
        modes(out, [[620 + random() * 500, 0.5, 0.008], [1500 + random() * 900, 0.4, 0.005], [2900, 0.25, 0.003]], { at, gain: 1 - i * 0.1, attack: 0.0004 });
        noise(out, random, { at, gain: 0.5, attack: 0.0005, decay: 0.007, from: 2800, to: 1300, q: 0.9 });
      }
      thump(out, { gain: 0.5, from: 240, to: 90, drop: 0.012, decay: 0.03, drive: 2 });
    },
  },
  SPLAT: {
    says: 'A handful of blood lands on tile.', rate: 8000, length: 0.3, level: -20,
    make(out, random) {
      noise(out, random, { gain: 1, attack: 0.001, decay: 0.022, from: 2300, to: 500, sweep: 0.05, q: 0.7, type: 'low' });
      for (let i = 0; i < 8; i++) {
        const from = 500 + random() * 1000;
        const long = 0.012 + random() * 0.016;
        voice(out, { at: 0.015 + random() * 0.2, length: long, hz: (t) => from * (1 + (t / long) * 0.7), gain: 0.26, overtones: [1] });
      }
    },
  },
  GULP: {
    says: 'The well lets something go.', rate: 7000, length: 0.38, level: -20,
    make(out, random) {
      voice(out, { length: 0.16, hz: (t) => 88 + 900 * t * t * 9, gain: 0.8, overtones: [0.8, 0.3, 0.1] });
      noise(out, random, { at: 0.09, gain: 0.6, hump: 0.2, from: 700, to: 1500, sweep: 0.2, q: 1.2, flutter: 1 });
      for (let i = 0; i < 5; i++) {
        const from = 300 + random() * 500;
        voice(out, { at: 0.12 + random() * 0.2, length: 0.03, hz: (t) => from * (1 + t * 26), gain: 0.3, overtones: [1] });
      }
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
  DEEP: {
    says: 'Something large and heavy is opened.', rate: 7000, length: 0.42, level: -15,
    make(out, random) {
      thump(out, { gain: 1, from: 150, to: 44, drop: 0.04, decay: 0.09, drive: 2.6 });
      squish(out, random, { slap: 1700, squelch: 260, bubbles: 10, length: 0.4 });
    },
  },
  POP: {
    says: 'An eye.', rate: 11000, length: 0.2, level: -16,
    make(out, random) {
      voice(out, { length: 0.05, hz: (t) => 240 + 9000 * t, gain: 1, overtones: [1, 0.3] });
      noise(out, random, { at: 0.03, gain: 0.9, attack: 0.0008, decay: 0.02, from: 3000, to: 900, sweep: 0.05, q: 0.8 });
      for (let i = 0; i < 5; i++) { const from = 600 + random() * 900; voice(out, { at: 0.06 + random() * 0.1, length: 0.02, hz: (t) => from * (1 + t * 30), gain: 0.3, overtones: [1] }); }
    },
  },
  WHEEZE: {
    says: 'The air goes out of a lung.', rate: 8000, length: 0.36, level: -18,
    make(out, random) {
      noise(out, random, { gain: 0.8, attack: 0.001, decay: 0.014, from: 3000, to: 900, sweep: 0.03, q: 0.7 });
      noise(out, random, { at: 0.02, gain: 0.9, hump: 0.3, from: 1500, to: 480, sweep: 0.3, q: 2.2, flutter: 1.6 });
      voice(out, { at: 0.03, length: 0.28, hz: (t) => 330 - 620 * t, gain: 0.35, overtones: [0.7, 0.5, 0.35, 0.2], rough: 0.7 });
    },
  },
  CLAPS: {
    says: 'A few pairs of gloves, some way off.', rate: 9000, length: 0.32, level: -19,
    make(out, random) {
      for (let i = 0; i < 6; i++) noise(out, random, { at: i * 0.046 + random() * 0.03, gain: 0.5 + random() * 0.5, attack: 0.001, decay: 0.012 + random() * 0.01, from: 900 + random() * 900, to: 700, q: 1.3 });
    },
  },
  OOH: {
    says: 'A house full of people draws its breath.', rate: 7000, length: 0.42, level: -17,
    make(out, random) {
      for (let i = 0; i < 7; i++) {
        const from = 150 + random() * 190;
        voice(out, { at: random() * 0.05, length: 0.3 + random() * 0.07, hz: (t) => from * (1.12 - 0.8 * t), gain: 0.2, overtones: [0.7, 1, 0.55, 0.16, 0.1], rough: 0.15 });
      }
      noise(out, random, { gain: 0.18, hump: 0.36, from: 900, to: 600, sweep: 0.3, q: 1 });
    },
  },
  HISS: {
    says: 'Acid on tile.', rate: 11000, length: 0.27, level: -20,
    make(out, random) {
      modes(out, [[2300, 0.4, 0.03], [3900, 0.3, 0.02], [5200, 0.2, 0.012]], { attack: 0.0004 });
      noise(out, random, { at: 0.01, gain: 0.8, attack: 0.01, decay: 0.06, from: 3600, to: 2600, sweep: 0.2, q: 0.7, flutter: 0.9 });
    },
  },
};

function wav(x, rate) {
  const b = Buffer.alloc(44 + x.length);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(x.length, 40);
  x.forEach((v, i) => b.writeUInt8(Math.max(0, Math.min(255, Math.round(128 + v * 127))), 44 + i));
  return b;
}

let text = '/// Written by sounds.mjs.\nnamespace viscera\n';
for (const [name, { says, rate, length, level, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), RATE / rate), rate).toString('base64')}`;
  if (url.length > LIMIT) throw new Error(`${name} is ${url.length} bytes of text, over ${LIMIT}`);
  text += `\n/// ${says}\nconst ${name}: str = "${url}"\n`;
  console.log(name, url.length);
}
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
