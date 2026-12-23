// Makes the two heart sounds and writes them into sounds.blood as data URLs: node demos/heart/sounds.mjs
import { writeFileSync } from 'node:fs';

const RATE = 8000;

/** A soft knock: a few low tones that die away, each starting a little late, under a moment of murmur. */
function knock(seconds, tones, murmur) {
  const n = Math.round(seconds * RATE);
  const wave = new Float64Array(n);
  let seed = 7, low = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    for (const [hz, gain, decay, late = 0] of tones) {
      const at = t - late;
      if (at > 0) wave[i] += gain * Math.sin(2 * Math.PI * hz * at * (1 + 0.12 * Math.exp(-at / 0.02))) * Math.exp(-at / decay) * (1 - Math.exp(-at / 0.006));
    }
    seed = (Math.imul(seed, 1103515245) + 12345) | 0;
    low += ((seed >>> 16) / 32768 - 1 - low) * 0.12;
    wave[i] += low * murmur * Math.exp(-t / 0.03) * (1 - Math.exp(-t / 0.008));
  }
  const top = wave.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const bytes = Buffer.alloc(44 + n);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + n, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(RATE, 24); bytes.writeUInt32LE(RATE, 28); bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) {
    const fade = Math.min(1, (n - i) / (0.03 * RATE));
    bytes[44 + i] = Math.round(128 + 126 * fade * wave[i] / top);
  }
  return `data:audio/wav;base64,${bytes.toString('base64')}`;
}

// The first is lower and longer than the second. The upper tones are for speakers without any bass.
const lub = knock(0.24, [[52, 1, 0.06], [78, 0.8, 0.05, 0.012], [128, 0.45, 0.035], [186, 0.2, 0.022]], 0.5);
const dub = knock(0.17, [[74, 1, 0.04], [112, 0.8, 0.032, 0.006], [176, 0.45, 0.024], [250, 0.2, 0.016]], 0.4);
for (const url of [lub, dub]) if (url.length > 4096) throw new Error('A sound is over 4 KB.');
writeFileSync(new URL('./sounds.blood', import.meta.url), `/// Written by sounds.mjs.
namespace heart

const LUB: str = "${lub}"
const DUB: str = "${dub}"
`);
console.log(lub.length, dub.length);
