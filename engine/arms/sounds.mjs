// Makes the sounds of guns, flesh, brass and the dead, and writes them into sounds.blood as data URLs, so
// that a module needs no files beside it: node engine/arms/sounds.mjs
import { writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

// A module hands the host at most 4 KB of text at a time, so each sound is 8-bit and keeps only the
// samples a second it needs. The sharpest attacks come from the engine's own sounds, played with these.
const LIMIT = 4096;

/** A throat: a buzz whose pitch follows `hz(t)`, heard through two formants that move. */
function throat(out, random, { at = 0, length, hz, gain, from, to, breath = 0.3, rattle = 0 }) {
  const start = Math.round(at * RATE);
  let phase = 0;
  const f = [0, 0, 0, 0];
  let wobble = 0;
  for (let i = 0; i < length * RATE && start + i < out.length; i++) {
    const t = i / RATE;
    const u = t / length;
    wobble += (random() * 2 - 1 - wobble) * 0.002;
    phase += (hz(t) * (1 + wobble * 6)) / RATE;
    const saw = 2 * (phase - Math.floor(phase)) - 1;
    const gate = 1 - rattle * (0.5 + 0.5 * Math.sin(2 * Math.PI * 27 * t + wobble * 40));
    const x = (saw * (1 - breath) + (random() * 2 - 1) * breath) * gate;
    let v = 0;
    for (let k = 0; k < 2; k++) {
      const c = from[k] + (to[k] - from[k]) * u;
      const g = 2 * Math.sin((Math.PI * c) / RATE);
      const high = x - f[k * 2] - 0.16 * f[k * 2 + 1];
      f[k * 2 + 1] += g * high;
      f[k * 2] += g * f[k * 2 + 1];
      v += f[k * 2 + 1] * (k ? 0.6 : 1);
    }
    out[start + i] += v * Math.sin(Math.PI * Math.min(u, 1)) ** 0.6 * gain;
  }
}

const SOUNDS = {
  REVOLVER: {
    says: 'A heavy revolver, with the yard behind it.', rate: 7000, length: 0.43, level: -12,
    make(out, random) {
      noise(out, random, { gain: 1.6, attack: 0.0003, decay: 0.012, from: 2600, to: 900, sweep: 0.03, q: 0.5 });
      thump(out, { gain: 1.5, from: 260, to: 52, drop: 0.016, decay: 0.06, drive: 4 });
      noise(out, random, { at: 0.012, gain: 0.8, attack: 0.004, decay: 0.09, from: 900, to: 240, sweep: 0.25, q: 0.5, type: 'low' });
    },
  },
  BLAST: {
    says: 'Both barrels of a short shotgun.', rate: 5600, length: 0.54, level: -10,
    make(out, random) {
      noise(out, random, { gain: 1.8, attack: 0.0004, decay: 0.022, from: 1900, to: 500, sweep: 0.05, q: 0.45 });
      thump(out, { gain: 1.9, from: 190, to: 38, drop: 0.024, decay: 0.10, drive: 5 });
      noise(out, random, { at: 0.014, gain: 1.1, attack: 0.006, decay: 0.13, from: 620, to: 150, sweep: 0.35, q: 0.5, type: 'low' });
    },
  },
  RATTLE: {
    says: 'One shot of a machine pistol.', rate: 11000, length: 0.27, level: -15,
    make(out, random) {
      noise(out, random, { gain: 1.4, attack: 0.0003, decay: 0.009, from: 3300, to: 1300, sweep: 0.02, q: 0.6 });
      thump(out, { gain: 1.1, from: 310, to: 82, drop: 0.010, decay: 0.028, drive: 3 });
      modes(out, [[1870, 0.25, 0.010], [3140, 0.18, 0.007]], { at: 0.028, gain: 0.8 });
      noise(out, random, { at: 0.01, gain: 0.35, attack: 0.003, decay: 0.05, from: 900, to: 320, q: 0.6, type: 'low' });
    },
  },
  OPEN: {
    says: 'A gun is opened and the brass falls out.', rate: 9000, length: 0.32, level: -20,
    make(out, random) {
      modes(out, [[1240, 0.7, 0.012], [2710, 0.5, 0.008], [3900, 0.3, 0.005]], { gain: 1 });
      noise(out, random, { at: 0.03, gain: 0.4, hump: 0.10, from: 1400, to: 2600, q: 1.5 });
      modes(out, [[1650, 0.6, 0.016], [3300, 0.3, 0.008]], { at: 0.15, gain: 0.8 });
      modes(out, [[1420, 0.4, 0.014], [2980, 0.3, 0.008]], { at: 0.20, gain: 0.6 });
    },
  },
  SHUT: {
    says: 'And snaps shut.', rate: 10000, length: 0.24, level: -17,
    make(out, random) {
      modes(out, [[880, 0.5, 0.010], [2100, 0.5, 0.007]], { gain: 0.7 });
      modes(out, [[610, 0.9, 0.020], [1530, 0.8, 0.012], [3420, 0.5, 0.007]], { at: 0.055, gain: 1.2, attack: 0.0004 });
      thump(out, { at: 0.055, gain: 0.6, from: 260, to: 120, drop: 0.008, decay: 0.02, drive: 2 });
      noise(out, random, { at: 0.055, gain: 0.5, attack: 0.0004, decay: 0.008, from: 3600, to: 1800, q: 0.8 });
    },
  },
  DRY: {
    says: 'The hammer falls on nothing.', rate: 11000, length: 0.12, level: -21,
    make(out) { modes(out, [[1950, 0.8, 0.009], [4100, 0.4, 0.004], [760, 0.4, 0.010]], { attack: 0.0003 }); },
  },
  TINKLE: {
    says: 'A case lands on stone.', rate: 14000, length: 0.21, level: -24,
    make(out) {
      for (const [at, k] of [[0, 1], [0.055, 0.6], [0.092, 0.36], [0.115, 0.2]]) modes(out, [[4180, 0.7, 0.030], [5630, 0.5, 0.018], [2790, 0.2, 0.012]], { at, gain: k, attack: 0.0003, phase: at * 90 });
    },
  },
  FLESH: {
    says: 'A shot goes into the dead.', rate: 9000, length: 0.28, level: -15,
    make(out, random) {
      noise(out, random, { gain: 1.1, attack: 0.0006, decay: 0.012, from: 3000, to: 900, sweep: 0.03, q: 0.7 });
      thump(out, { gain: 0.9, from: 210, to: 60, drop: 0.016, decay: 0.045, drive: 2.5 });
      noise(out, random, { at: 0.014, gain: 0.8, hump: 0.2, from: 640, to: 1300, via: 380, sweep: 0.18, q: 2.8, flutter: 1.2 });
    },
  },
  SKULL: {
    says: 'A skull comes apart.', rate: 10000, length: 0.29, level: -13,
    make(out, random) {
      for (let i = 0; i < 5; i++) {
        const at = i * 0.011 + random() * 0.006;
        modes(out, [[560 + random() * 400, 0.6, 0.012], [1700 + random() * 900, 0.4, 0.006], [2900, 0.3, 0.004]], { at, gain: 1 - i * 0.14, attack: 0.0003 });
      }
      thump(out, { gain: 1, from: 240, to: 70, drop: 0.012, decay: 0.04, drive: 3 });
      noise(out, random, { at: 0.02, gain: 1, hump: 0.24, from: 900, to: 420, sweep: 0.2, q: 1.6, flutter: 1.4 });
    },
  },
  CHIP: {
    says: 'A shot glances off stone.', rate: 11000, length: 0.27, level: -19,
    make(out, random) {
      noise(out, random, { gain: 1, attack: 0.0003, decay: 0.010, from: 4200, to: 2000, sweep: 0.02, q: 0.8 });
      modes(out, [[1320, 0.5, 0.010], [2650, 0.4, 0.006]], { attack: 0.0003 });
      let phase = 0;
      for (let i = 0; i < 0.22 * RATE; i++) {
        const t = i / RATE;
        phase += (2 * Math.PI * (3300 * Math.exp(-t * 4.5))) / RATE;
        out[Math.round(0.012 * RATE) + i] += Math.sin(phase) * 0.16 * Math.exp(-t * 15) * Math.min(t / 0.01, 1);
      }
    },
  },
  EARTH: {
    says: 'The ground breaks open.', rate: 4600, length: 0.62, level: -15,
    make(out, random) {
      thump(out, { gain: 1, from: 120, to: 40, drop: 0.04, decay: 0.12, drive: 3 });
      noise(out, random, { gain: 1, attack: 0.01, decay: 0.10, from: 900, to: 220, sweep: 0.3, q: 0.5, type: 'low', flutter: 1 });
      for (let i = 0; i < 9; i++) noise(out, random, { at: 0.08 + random() * 0.4, gain: 0.5, attack: 0.001, decay: 0.012, from: 700 + random() * 1100, q: 1.2 });
    },
  },
  MOAN: {
    says: 'One of the dead, slowly.', rate: 3800, length: 0.78, level: -19,
    make: (out, random) => throat(out, random, { length: 0.76, hz: (t) => 74 + 16 * Math.sin(t * 4) - 18 * t, gain: 1, from: [420, 900], to: [300, 760], rattle: 0.6 }),
  },
  GROWL: {
    says: 'One that has seen you.', rate: 4800, length: 0.6, level: -18,
    make: (out, random) => throat(out, random, { length: 0.58, hz: (t) => 96 + 40 * Math.sin(t * 5), gain: 1, from: [380, 1100], to: [640, 1300], breath: 0.4, rattle: 0.9 }),
  },
  SHRIEK: {
    says: 'One that runs.', rate: 6400, length: 0.46, level: -17,
    make: (out, random) => throat(out, random, { length: 0.45, hz: (t) => 250 + 210 * Math.sin(t * 6.5), gain: 1, from: [700, 1800], to: [900, 2300], breath: 0.45, rattle: 0.5 }),
  },
  FALL: {
    says: 'A body meets the ground.', rate: 4400, length: 0.36, level: -20,
    make(out, random) {
      thump(out, { gain: 1, from: 130, to: 48, drop: 0.02, decay: 0.05, drive: 2.4 });
      noise(out, random, { gain: 0.6, attack: 0.003, decay: 0.04, from: 700, to: 260, q: 0.6, type: 'low' });
      thump(out, { at: 0.12, gain: 0.5, from: 110, to: 56, drop: 0.02, decay: 0.035, drive: 2 });
    },
  },
};

/** Keeps the samples a lower rate needs, after taking out what it can't hold. */
function thin(x, rate) {
  const by = RATE / rate;
  const half = Math.ceil(by * 12);
  return Float32Array.from({ length: Math.floor(x.length / by) }, (_, i) => {
    const middle = i * by;
    let sum = 0;
    for (let k = Math.max(0, Math.ceil(middle - half)); k <= Math.min(x.length - 1, middle + half); k++) {
      const d = k - middle;
      const sinc = Math.abs(d) > 1e-6 ? Math.sin((Math.PI * d * 0.92) / by) / (Math.PI * d) : 0.92 / by;
      sum += x[k] * sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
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

let text = '/// Written by sounds.mjs.\nnamespace bxr.arms\n';
for (const [name, { says, rate, length, level, make }] of Object.entries(SOUNDS)) {
  // 3010 samples are what fits.
  const out = seconds(Math.min(length, 3010 / rate));
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), rate), rate).toString('base64')}`;
  if (url.length > LIMIT) throw new Error(`${name} is ${url.length} bytes of text, over ${LIMIT}`);
  text += `\n/// ${says}\nconst ${name}: str = "${url}"\n`;
  console.log(name, url.length);
}
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
