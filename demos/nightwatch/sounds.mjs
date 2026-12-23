// Makes the sounds the engine doesn't have (a bow, wings, a cry, something wet) and writes them into
// sounds.blood as data URLs, so the module needs no files beside it: node demos/nightwatch/sounds.mjs
import { writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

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

const SOUNDS = {
  CREAK: {
    says: 'Wood and horn giving a little: a few quick slips, each ringing the limb.', rate: 12000, length: 0.12, level: -25,
    make(out, random) {
      [[0, 0.7], [0.013, 1], [0.022, 0.6], [0.034, 0.8]].forEach(([at, gain]) => {
        modes(out, [[430, 0.5, 0.009], [765, 0.6, 0.007], [1320, 0.35, 0.005], [2250, 0.2, 0.003]], { at, gain, attack: 0.0007 });
        noise(out, random, { at, gain: 0.25 * gain, attack: 0.0005, decay: 0.003, from: 2400, q: 1.2 });
      });
    },
  },
  TWANG: {
    says: 'The string and the limbs after it is let go.', rate: 6000, length: 0.5, level: -19,
    make(out, random) {
      thump(out, { gain: 0.8, from: 250, to: 92, drop: 0.014, decay: 0.05, drive: 2.4 });
      modes(out, [
        [98, 0.34, 0.10], [196.6, 0.5, 0.115], [295.8, 0.34, 0.085], [396.2, 0.28, 0.07], [498, 0.19, 0.05],
        [601, 0.15, 0.04], [812, 0.10, 0.028], [1130, 0.07, 0.018],
      ], { attack: 0.0012 });
      noise(out, random, { gain: 0.4, attack: 0.0006, decay: 0.008, from: 1900, to: 700, q: 0.8 });
    },
  },
  CRY: {
    says: 'High and falling, half bat and half voice.', rate: 8000, length: 0.37, level: -21,
    make(out, random) {
      const fall = (t) => 1720 * Math.exp(-t * 2.6) + 46 * Math.sin(2 * Math.PI * 21 * t) + 120 * Math.min(t / 0.04, 1);
      voice(out, { length: 0.35, hz: fall, gain: 0.5, overtones: [0.7, 0.4], rough: 0.6 });
      voice(out, { at: 0.006, length: 0.33, hz: (t) => fall(t) * 0.503, gain: 0.5, overtones: [0.3, 0.12, 0.35], rough: 0.4 });
      noise(out, random, { gain: 0.22, hump: 0.32, from: 2600, to: 1400, sweep: 0.3, q: 2.2, flutter: 0.6 });
    },
  },
  FLUTTER: {
    says: 'A crowd of leather wings close by.', rate: 6000, length: 0.5, level: -22,
    make(out, random) {
      for (let i = 0; i < 9; i++) {
        const at = i * 0.047 + random() * 0.018;
        const gain = 0.5 + 0.5 * Math.sin((Math.PI * (i + 1)) / 10);
        noise(out, random, { at, gain, hump: 0.05 + random() * 0.02, from: 420 + random() * 260, to: 900 + random() * 700, sweep: 0.05, q: 1.1 });
        thump(out, { at: at + 0.012, gain: 0.28 * gain, from: 150, to: 84, drop: 0.012, decay: 0.014, drive: 1.6 });
      }
    },
  },
  SPLASH: {
    says: 'Something full of liquid bursts, and drops follow.', rate: 8000, length: 0.37, level: -19,
    make(out, random) {
      thump(out, { gain: 0.6, from: 210, to: 66, drop: 0.022, decay: 0.045, drive: 2.2 });
      noise(out, random, { gain: 0.9, attack: 0.0015, decay: 0.03, from: 3000, to: 420, sweep: 0.07, q: 0.8, type: 'low' });
      noise(out, random, { at: 0.02, gain: 0.35, attack: 0.02, decay: 0.05, from: 1500, to: 600, sweep: 0.2, q: 1.4, flutter: 1 });
      // Drops: short notes that rise as each bubble closes.
      for (let i = 0; i < 9; i++) {
        const from = 420 + random() * 900;
        const at = 0.04 + random() * 0.24;
        const length = 0.018 + random() * 0.02;
        voice(out, { at, length, hz: (t) => from * (1 + (t / length) * 0.8), gain: 0.34 * (1 - at * 2), overtones: [1] });
      }
    },
  },
};

/** Keeps one sample in every `by`, after taking out what the lower rate can't hold. */
function thin(x, by) {
  const half = by * 12;
  const taps = Array.from({ length: half * 2 + 1 }, (_, i) => {
    const d = i - half;
    const sinc = d ? Math.sin((Math.PI * d * 0.92) / by) / (Math.PI * d) : 0.92 / by;
    return sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
  });
  return Float32Array.from({ length: Math.floor(x.length / by) }, (_, i) => {
    let sum = 0;
    for (let k = -half; k <= half; k++) sum += (x[i * by + k] ?? 0) * taps[k + half];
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

let text = '/// Written by sounds.mjs.\nnamespace nightwatch\n';
for (const [name, { says, rate, length, level, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), RATE / rate), rate).toString('base64')}`;
  if (url.length > LIMIT) throw new Error(`${name} is ${url.length} bytes of text, over ${LIMIT}`);
  text += `\n/// ${says}\nconst ${name}: str = "${url}"\n`;
  console.log(name, url.length);
}
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
