// Makes the basin's sounds: node demos/basin/sounds.mjs (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 32000;
const TAU = 2 * Math.PI;

let seed = 7;
const random = () => {
  seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9 | 0;
  return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296;
};

const make = (seconds, f) => {
  const out = new Float32Array(Math.round(seconds * RATE));
  f(out);
  return out;
};

/** A bubble: a sine that rises as the hole closes. */
function bubble(out, at, hz, rise, life, gain) {
  let phase = 0;
  const from = Math.round(at * RATE);
  for (let i = 0; i < life * 5 * RATE && from + i < out.length; i++) {
    const t = i / RATE;
    phase += (TAU * hz * (1 + rise * (t / life))) / RATE;
    out[from + i] += Math.sin(phase) * Math.exp(-t / life) * Math.min(t / 0.002, 1) * gain;
  }
}

/** Noise through a band that moves from one pitch to another. */
function wash(out, at, seconds, fromHz, toHz, q, gain, shape) {
  let low = 0;
  let band = 0;
  const from = Math.round(at * RATE);
  const n = Math.round(seconds * RATE);
  for (let i = 0; i < n && from + i < out.length; i++) {
    const t = i / n;
    const f = 2 * Math.sin((Math.PI * fromHz * (toHz / fromHz) ** t) / RATE);
    const high = random() * 2 - 1 - low - q * band;
    band += f * high;
    low += f * band;
    out[from + i] += band * gain * shape(t);
  }
}

const sounds = {
  // Two seconds of thick running liquid. Its ends are faded so that grains can overlap into a stream.
  run: make(2, (out) => {
    for (let i = 0; i < 120; i++) bubble(out, random() * 1.9, 170 + random() ** 2 * 620, 0.25 + random() * 0.7, 0.012 + random() * 0.03, 0.05 + random() * 0.09);
    wash(out, 0, 2, 420, 420, 0.7, 0.035, () => 1);
    out.forEach((v, i) => { out[i] = v * Math.sin(Math.PI * Math.min(i, out.length - i, RATE / 2) / RATE); });
  }),
  plunge: make(0.7, (out) => {
    wash(out, 0, 0.35, 900, 190, 0.6, 0.30, (t) => Math.min(t / 0.04, 1) * (1 - t) ** 2);
    bubble(out, 0.03, 88, 0.5, 0.075, 0.75);
    for (let i = 0; i < 9; i++) bubble(out, 0.08 + random() * 0.35, 150 + random() * 330, 0.6, 0.03, 0.16 * random() + 0.05);
  }),
  drip: make(0.28, (out) => {
    bubble(out, 0, 300, 0.75, 0.035, 0.6);
    bubble(out, 0.05, 520, 0.6, 0.016, 0.16);
  }),
  // Lub, then dub.
  beat: make(0.8, (out) => {
    for (const [at, hz, life, gain] of [[0, 54, 0.085, 0.9], [0.27, 68, 0.055, 0.55]]) {
      bubble(out, at, hz, -0.22, life, gain);
      bubble(out, at, hz * 2.02, -0.25, life * 0.5, gain * 0.22);
    }
  }),
  // A bronze bowl: each part beats slowly against a twin, because no bowl is quite round.
  bell: make(3.6, (out) => {
    const parts = [[1, 1.5, 0.5], [2.74, 0.95, 0.30], [5.18, 0.5, 0.13], [8.2, 0.24, 0.06], [11.7, 0.12, 0.035]];
    for (const [ratio, life, gain] of parts) {
      for (const [turn, k] of [[-0.55, 0.6], [0.55, 0.4]]) {
        const hz = 392 * ratio + turn;
        for (let i = 0; i < out.length; i++) {
          const t = i / RATE;
          out[i] += Math.sin(TAU * hz * t) * Math.exp(-t / life) * Math.min(t / 0.003, 1) * gain * k;
        }
      }
    }
    out.forEach((v, i) => { out[i] = v * Math.min(1, (out.length - i) / (0.3 * RATE)); });
  }),
};

const room = mkdtempSync(join(tmpdir(), 'basin-'));
for (const [name, samples] of Object.entries(sounds)) {
  const wav = join(room, `${name}.wav`);
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write('RIFF', 0); data.writeUInt32LE(36 + samples.length * 2, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36);
  data.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32000), 44 + i * 2));
  writeFileSync(wav, data);
  const mp3 = fileURLToPath(new URL(`./${name}.mp3`, import.meta.url));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-map_metadata', '-1', '-b:a', '56k', mp3]);
  console.log(`${name}.mp3: ${(statSync(mp3).size / 1024).toFixed(1)} KB, peak ${Math.max(...samples.map(Math.abs)).toFixed(2)}`);
}
rmSync(room, { recursive: true });
