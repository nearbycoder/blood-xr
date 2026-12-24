// Makes the sounds of bricks and writes them into sounds.blood as data URLs, so that a world needs no
// files beside it: node engine/bricks/sounds.mjs
import { writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

// A module hands the host at most 4 KB of text at a time, so each is 8-bit and short.
const LIMIT = 4096;

const SOUNDS = {
  SNAP: {
    says: 'Studs going home: a squeeze of plastic, then a crisp click with a little body under it.', rate: 22050, length: 0.12, level: -20,
    make(out, random) {
      noise(out, random, { gain: 0.16, attack: 0.006, decay: 0.004, from: 1700, to: 3300, sweep: 0.012, q: 2.0 });
      modes(out, [[1180, 0.7, 0.011], [1890, 0.8, 0.008], [2950, 0.55, 0.005], [4300, 0.35, 0.003]], { at: 0.014, gain: 1, attack: 0.0003 });
      thump(out, { at: 0.014, gain: 0.55, from: 330, to: 170, drop: 0.012, attack: 0.0008, decay: 0.022 });
      noise(out, random, { at: 0.014, gain: 0.5, attack: 0.0003, decay: 0.003, from: 5200, q: 0.8 });
    },
  },
  PULL: {
    says: 'Studs letting go: a click, then a hollow pop that rises.', rate: 16000, length: 0.13, level: -21,
    make(out, random) {
      noise(out, random, { gain: 0.4, attack: 0.0004, decay: 0.004, from: 3600, q: 1 });
      modes(out, [[720, 0.9, 0.016], [1240, 0.6, 0.012], [2150, 0.3, 0.006]], { at: 0.004, gain: 0.9, attack: 0.0006 });
      thump(out, { at: 0.004, gain: 0.5, from: 210, to: 420, drop: 0.02, attack: 0.001, decay: 0.018 });
    },
  },
  CLACK: {
    says: 'A brick against a brick: hard, hollow and short.', rate: 16000, length: 0.14, level: -21,
    make(out, random) {
      noise(out, random, { gain: 0.35, attack: 0.0003, decay: 0.003, from: 4200, q: 0.8 });
      modes(out, [[960, 0.8, 0.014], [1430, 0.7, 0.012], [2260, 0.5, 0.008], [3420, 0.3, 0.005]], { gain: 1, attack: 0.0004 });
      modes(out, [[1020, 0.4, 0.010], [1710, 0.4, 0.008], [2700, 0.2, 0.005]], { at: 0.026, gain: 0.45, attack: 0.0004 });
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

let text = '/// Written by sounds.mjs.\nnamespace bxr.bricks\n';
for (const [name, { says, rate, length, level, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), RATE / rate), rate).toString('base64')}`;
  if (url.length > LIMIT) throw new Error(`${name} is ${url.length} bytes of text, over ${LIMIT}`);
  text += `\n/// ${says}\nconst ${name}: str = "${url}"\n`;
  console.log(name, url.length);
}
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
