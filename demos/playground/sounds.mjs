// Makes what the engine doesn't have (engines, tyres, rotors, wind) and writes it into sounds.blood as
// data URLs: node demos/playground/sounds.mjs
// Every one is a grain: it swells and fades, so that grains laid over each other sound without end
// while each has the pitch the revs had when it began.
import { writeFileSync } from 'node:fs';
import { finish, noise, RATE, seconds, seeded } from '../../host/audio/dsp.js';
import { thin } from '../../tools/thin.mjs';

/** Fades in over the first half and out over the second, so that two halves add up to one. */
const swell = (out) => out.forEach((v, i) => { out[i] = v * Math.sin((Math.PI * (i + 0.5)) / out.length) ** 2; });

/** Bangs of a motor: `hz` a second, each a little different, through the pipe's own notes. */
function motor(out, random, { hz, uneven, pipes, breath }) {
  const n = out.length;
  let at = 0;
  let k = 0;
  while (at < n) {
    const strong = 1 - uneven * [0, 0.55, 0.2, 0.8][k % 4] * (0.8 + 0.4 * random());
    for (const [note, gain, ring] of pipes) {
      const last = Math.min(n, Math.round(at + ring * 7 * RATE));
      for (let i = Math.round(at); i < last; i++) {
        const t = (i - at) / RATE;
        out[i] += strong * gain * Math.min(t / 0.0009, 1) * Math.exp(-t / ring) * Math.sin(2 * Math.PI * note * t);
      }
    }
    at += (RATE / hz) * (1 + (random() - 0.5) * 0.02);
    k++;
  }
  const hush = new Float32Array(n);
  noise(hush, random, { gain: 1, hump: n / RATE, from: 1400, q: 0.6 });
  for (let i = 0; i < n; i++) out[i] = Math.tanh((out[i] + hush[i] * breath) * 1.4);
}

const SOUNDS = {
  MOTOR: {
    says: 'A motor at 80 bangs a second.', rate: 12000, length: 0.6, level: -20,
    make(out, random) { motor(out, random, { hz: 80, uneven: 0.35, breath: 0.10, pipes: [[82, 0.8, 0.012], [164, 0.6, 0.010], [330, 0.34, 0.006], [610, 0.2, 0.004], [1250, 0.10, 0.002]] }); },
  },
  HEAVY: {
    says: 'A big slow motor at 34 bangs a second.', rate: 8000, length: 0.7, level: -20,
    make(out, random) { motor(out, random, { hz: 34, uneven: 0.5, breath: 0.16, pipes: [[55, 0.9, 0.022], [112, 0.6, 0.014], [236, 0.35, 0.008], [540, 0.14, 0.004]] }); },
  },
  SQUEAL: {
    says: 'A tyre that slides.', rate: 12000, length: 0.4, level: -24,
    make(out, random) {
      let a = 0; let b = 0; let drift = 0;
      for (let i = 0; i < out.length; i++) {
        drift += (random() - 0.5) * 0.02 - drift * 0.0004;
        a += (2 * Math.PI * (870 + 60 * drift)) / RATE; b += (2 * Math.PI * (1130 + 90 * drift)) / RATE;
        out[i] += 0.5 * Math.sin(a + 1.2 * Math.sin(a * 0.5)) + 0.35 * Math.sin(b);
      }
      noise(out, random, { gain: 0.5, hump: out.length / RATE, from: 1500, q: 1.2 });
    },
  },
  BOOM: {
    says: 'A barrel of powder going off, and the ground giving it back.', rate: 6000, length: 1.2, level: -13, once: true,
    make(out, random) {
      noise(out, random, { gain: 1.0, attack: 0.001, decay: 0.05, from: 2600, to: 300, sweep: 0.10, q: 0.6, type: 'low' });
      noise(out, random, { gain: 1.3, attack: 0.004, decay: 0.32, from: 420, to: 70, sweep: 0.5, q: 0.7, type: 'low' });
      let a = 0;
      for (let i = 0; i < out.length; i++) { const t = i / RATE; a += (2 * Math.PI * (34 + 70 * Math.exp(-t / 0.07))) / RATE; out[i] = Math.tanh((out[i] + 1.3 * Math.sin(a) * Math.exp(-t / 0.30)) * 1.5) * Math.min(1, (1.2 - t) / 0.2); }
    },
  },
  CHOP: {
    says: 'One blade of a rotor going by.', rate: 6000, length: 0.2, level: -19, once: true,
    make(out, random) {
      noise(out, random, { gain: 1.0, attack: 0.012, decay: 0.03, from: 420, to: 130, sweep: 0.08, q: 0.9, type: 'low' });
      noise(out, random, { at: 0.004, gain: 0.35, attack: 0.008, decay: 0.022, from: 900, to: 500, sweep: 0.05, q: 1.0 });
    },
  },
  WIND: {
    says: 'Air, or loose ground under wheels.', rate: 8000, length: 0.7, level: -24,
    make(out, random) {
      noise(out, random, { gain: 0.8, hump: out.length / RATE, from: 500, q: 0.5 });
      noise(out, random, { gain: 0.4, hump: out.length / RATE, from: 1500, q: 0.7 });
    },
  },
  JET: {
    says: 'A flame out of a pipe.', rate: 12000, length: 0.6, level: -21,
    make(out, random) {
      noise(out, random, { gain: 1, hump: out.length / RATE, from: 180, q: 0.6 });
      noise(out, random, { gain: 0.6, hump: out.length / RATE, from: 900, q: 0.5 });
      noise(out, random, { gain: 0.3, hump: out.length / RATE, from: 2600, q: 0.7 });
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

let text = '/// Written by sounds.mjs.\nnamespace playground\n';
for (const [name, { says, rate, length, level, once, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0)));
  if (!once) swell(out);
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), RATE / rate), rate).toString('base64')}`;
  text += `\n/// ${says}\nconst ${name}: str = "${url}"\n`;
  console.log(name, url.length);
}
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
