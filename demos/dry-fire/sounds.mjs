// Makes the sounds of Dry Fire and writes them into sounds.blood as data URLs, so the module needs no files
// beside it: node demos/dry-fire/sounds.mjs
//
// A module hands the host at most 4 KB of text at a time, which is about 3000 samples. So a shot isn't one
// sound: it is a crack, a body and a tail, each with the samples a second it needs, and the game mixes them by
// the gun, the distance and whether there is a roof overhead.
import { writeFileSync } from 'node:fs';
import { finish, modes, noise, RATE, seconds, seeded, thump } from '../../host/audio/dsp.js';

const LIMIT = 4096;

/** A metal part that stops: a click with nothing in front of it, ringing at `hz`. */
function tick(out, random, { at = 0, gain = 1, hz = 3000, ring = 0.006, dull = 0.002 }) {
  noise(out, random, { at, gain: 0.8 * gain, attack: 0.0002, decay: dull, from: hz * 1.2, q: 0.7 });
  modes(out, [[hz * 0.41, 0.5, ring * 1.3], [hz * 0.73, 0.7, ring], [hz, 0.8, ring * 0.8], [hz * 1.62, 0.5, ring * 0.5], [hz * 2.31, 0.3, ring * 0.35]], { at, gain, attack: 0.0002 });
}

const SOUNDS = {
  CRACK: {
    says: 'The front of a shot: a wave so steep that it is mostly noise.', rate: 22000, length: 0.132, level: -13,
    make(out, random) {
      thump(out, { gain: 1, from: 900, to: 190, drop: 0.004, attack: 0.0002, decay: 0.011, drive: 5 });
      noise(out, random, { gain: 1.3, attack: 0.0002, decay: 0.006, from: 6500, to: 1500, sweep: 0.012, q: 0.4, type: 'low' });
      noise(out, random, { at: 0.003, gain: 0.7, attack: 0.002, decay: 0.022, from: 3200, to: 700, sweep: 0.05, q: 0.6 });
    },
  },
  BODY: {
    says: 'The push behind a shot.', rate: 8000, length: 0.37, level: -14,
    make(out, random) {
      thump(out, { gain: 1.2, from: 300, to: 62, drop: 0.018, attack: 0.0008, decay: 0.045, drive: 3.4 });
      noise(out, random, { gain: 0.9, attack: 0.001, decay: 0.04, from: 1500, to: 240, sweep: 0.09, q: 0.6, type: 'low' });
      noise(out, random, { at: 0.02, gain: 0.3, attack: 0.02, decay: 0.07, from: 700, to: 260, sweep: 0.2, q: 0.7 });
    },
  },
  DEEP: {
    says: 'The same of something with a wide bore.', rate: 5600, length: 0.52, level: -13,
    make(out, random) {
      thump(out, { gain: 1.5, from: 190, to: 41, drop: 0.028, attack: 0.001, decay: 0.085, drive: 4 });
      noise(out, random, { gain: 1, attack: 0.001, decay: 0.06, from: 950, to: 130, sweep: 0.14, q: 0.6, type: 'low' });
      noise(out, random, { at: 0.03, gain: 0.35, attack: 0.03, decay: 0.09, from: 420, to: 160, sweep: 0.3, q: 0.7 });
    },
  },
  ROOM: {
    says: 'What concrete walls and a tin roof give back.', rate: 7000, length: 0.42, level: -18,
    make(out, random) {
      [[0.004, 0.9], [0.013, 0.8], [0.021, 0.7], [0.034, 0.75], [0.049, 0.5], [0.071, 0.45], [0.10, 0.3]].forEach(([at, gain]) => {
        noise(out, random, { at, gain, attack: 0.001, decay: 0.018, from: 1700 - at * 9000, q: 0.7 });
      });
      noise(out, random, { gain: 0.8, attack: 0.01, decay: 0.085, from: 1300, to: 380, sweep: 0.3, q: 0.6, type: 'low' });
      modes(out, [[148, 0.18, 0.12], [231, 0.14, 0.1], [317, 0.09, 0.08]], { at: 0.004, attack: 0.004 });
    },
  },
  FIELD: {
    says: 'A shot rolling away over open ground and coming back from the hills.', rate: 3400, length: 0.86, level: -18,
    make(out, random) {
      noise(out, random, { gain: 0.8, attack: 0.012, decay: 0.11, from: 800, to: 260, sweep: 0.4, q: 0.6, type: 'low' });
      [[0.17, 0.5, 0.05], [0.26, 0.32, 0.06], [0.39, 0.4, 0.08], [0.56, 0.24, 0.08]].forEach(([at, gain, decay]) => {
        noise(out, random, { at, gain, attack: 0.03, decay, from: 620 - at * 480, to: 200, sweep: 0.2, q: 0.7, type: 'low', flutter: 0.3 });
      });
    },
  },
  TICK: {
    says: 'A small spring part: a hammer cocked, a safety, a sear.', rate: 32000, length: 0.055, level: -20,
    make(out, random) { tick(out, random, { hz: 4100, ring: 0.0034, dull: 0.0009 }); tick(out, random, { at: 0.009, gain: 0.35, hz: 5200, ring: 0.002 }); },
  },
  FALL: {
    says: 'A hammer on an empty chamber.', rate: 28000, length: 0.08, level: -18,
    make(out, random) {
      thump(out, { gain: 0.5, from: 420, to: 180, drop: 0.004, attack: 0.0003, decay: 0.006, drive: 2 });
      tick(out, random, { hz: 2700, ring: 0.006, dull: 0.0014 });
      tick(out, random, { at: 0.004, gain: 0.3, hz: 4400, ring: 0.003 });
    },
  },
  BACK: {
    says: 'A slide drawn to its stop: it scrapes over oil, then knocks.', rate: 20000, length: 0.135, level: -20,
    make(out, random) {
      noise(out, random, { gain: 0.34, hump: 0.06, from: 2300, to: 3600, sweep: 0.05, q: 1.1, flutter: 0.6 });
      tick(out, random, { at: 0.056, gain: 1, hz: 2300, ring: 0.008, dull: 0.002 });
      thump(out, { at: 0.056, gain: 0.4, from: 260, to: 130, drop: 0.006, attack: 0.0004, decay: 0.009, drive: 2 });
    },
  },
  SHUT: {
    says: 'A slide slamming shut on its spring.', rate: 20000, length: 0.14, level: -17,
    make(out, random) {
      noise(out, random, { gain: 0.22, hump: 0.024, from: 3000, to: 1800, sweep: 0.02, q: 1 });
      tick(out, random, { at: 0.020, gain: 1.1, hz: 1850, ring: 0.011, dull: 0.0024 });
      tick(out, random, { at: 0.027, gain: 0.4, hz: 3100, ring: 0.006 });
      thump(out, { at: 0.020, gain: 0.8, from: 310, to: 118, drop: 0.007, attack: 0.0004, decay: 0.014, drive: 2.4 });
      modes(out, [[5100, 0.13, 0.03], [3710, 0.1, 0.024]], { at: 0.021 });
    },
  },
  PUMP: {
    says: 'Half of the most famous sound a gun makes.', rate: 18000, length: 0.155, level: -17,
    make(out, random) {
      noise(out, random, { gain: 0.5, hump: 0.07, from: 1500, to: 2700, sweep: 0.06, q: 0.9, flutter: 0.8 });
      tick(out, random, { at: 0.064, gain: 1, hz: 1500, ring: 0.012, dull: 0.003 });
      tick(out, random, { at: 0.074, gain: 0.55, hz: 2300, ring: 0.008 });
      thump(out, { at: 0.064, gain: 0.8, from: 240, to: 95, drop: 0.009, attack: 0.0005, decay: 0.016, drive: 2.4 });
    },
  },
  SEAT: {
    says: 'A magazine driven home: a palm, a tube, and the catch.', rate: 18000, length: 0.15, level: -18,
    make(out, random) {
      noise(out, random, { gain: 0.3, hump: 0.03, from: 1500, to: 900, sweep: 0.03, q: 1 });
      thump(out, { at: 0.026, gain: 0.9, from: 260, to: 105, drop: 0.009, attack: 0.0006, decay: 0.015, drive: 2 });
      tick(out, random, { at: 0.028, gain: 0.7, hz: 1900, ring: 0.008, dull: 0.002 });
      tick(out, random, { at: 0.036, gain: 0.6, hz: 3600, ring: 0.004 });
    },
  },
  SLIP: {
    says: 'A magazine sliding out of its well.', rate: 16000, length: 0.17, level: -23,
    make(out, random) {
      tick(out, random, { gain: 0.7, hz: 3300, ring: 0.004 });
      noise(out, random, { at: 0.006, gain: 0.5, hump: 0.13, from: 1300, to: 2500, sweep: 0.12, q: 1.4, flutter: 0.7 });
    },
  },
  ROUND: {
    says: 'A round pushed under the lips of a magazine.', rate: 26000, length: 0.085, level: -21,
    make(out, random) {
      noise(out, random, { gain: 0.25, hump: 0.03, from: 2600, to: 3900, sweep: 0.03, q: 1.6 });
      tick(out, random, { at: 0.026, gain: 0.9, hz: 3900, ring: 0.0045, dull: 0.001 });
      modes(out, [[6100, 0.12, 0.012], [7900, 0.08, 0.009]], { at: 0.027 });
    },
  },
  BRASS: {
    says: 'An empty case on concrete.', rate: 24000, length: 0.12, level: -20,
    make(out, random) {
      noise(out, random, { gain: 0.3, attack: 0.0002, decay: 0.0012, from: 6000, q: 0.8 });
      modes(out, [[3870, 0.5, 0.022], [5930, 0.8, 0.026], [8210, 0.55, 0.018], [9870, 0.3, 0.012]], { attack: 0.0002 });
    },
  },
  HULL: {
    says: 'An empty shell on concrete: plastic, and a brass foot.', rate: 16000, length: 0.12, level: -22,
    make(out, random) {
      thump(out, { gain: 0.5, from: 900, to: 520, drop: 0.004, attack: 0.0004, decay: 0.007 });
      modes(out, [[1150, 0.5, 0.009], [1980, 0.4, 0.007], [4300, 0.3, 0.012], [6100, 0.16, 0.009]], { attack: 0.0003 });
      noise(out, random, { gain: 0.4, attack: 0.0003, decay: 0.003, from: 2400, q: 0.8 });
    },
  },
  GONG: {
    says: 'A bullet on hanging steel.', rate: 7000, length: 0.42, level: -17,
    make(out, random) {
      noise(out, random, { gain: 0.8, attack: 0.0004, decay: 0.004, from: 2900, q: 0.6 });
      modes(out, [[612, 0.7, 0.11], [927, 0.55, 0.13], [1384, 0.6, 0.10], [1711, 0.34, 0.08], [2243, 0.36, 0.06], [2905, 0.2, 0.04]], { attack: 0.0004 });
    },
  },
  PLATE: {
    says: 'A steel plate hit and knocked over.', rate: 11000, length: 0.27, level: -17,
    make(out, random) {
      noise(out, random, { gain: 0.8, attack: 0.0003, decay: 0.003, from: 3600, q: 0.6 });
      modes(out, [[1480, 0.6, 0.035], [2370, 0.6, 0.045], [3310, 0.45, 0.03], [4480, 0.3, 0.02]], { attack: 0.0003 });
      tick(out, random, { at: 0.13, gain: 0.45, hz: 1500, ring: 0.02 });
    },
  },
  GLASS: {
    says: 'A bottle in a hundred pieces.', rate: 15000, length: 0.2, level: -18,
    make(out, random) {
      noise(out, random, { gain: 1, attack: 0.0004, decay: 0.012, from: 5200, q: 0.5 });
      for (let i = 0; i < 26; i++) {
        const at = 0.004 + random() ** 1.6 * 0.15;
        modes(out, [[2600 + random() * 4400, 0.4, 0.004 + random() * 0.012]], { at, gain: 0.8 * (1 - at * 3.5), attack: 0.0002 });
      }
    },
  },
  FRUIT: {
    says: 'A melon, all of it at once.', rate: 9000, length: 0.33, level: -17,
    make(out, random) {
      thump(out, { gain: 1, from: 230, to: 70, drop: 0.018, attack: 0.001, decay: 0.03, drive: 2.6 });
      noise(out, random, { gain: 0.9, attack: 0.001, decay: 0.03, from: 2600, to: 500, sweep: 0.07, q: 0.7, type: 'low' });
      noise(out, random, { at: 0.05, gain: 0.35, attack: 0.02, decay: 0.05, from: 1300, to: 700, sweep: 0.2, q: 1.4, flutter: 1 });
    },
  },
  PAPER: {
    says: 'A hole punched in card.', rate: 20000, length: 0.06, level: -22,
    make(out, random) {
      noise(out, random, { gain: 1, attack: 0.0003, decay: 0.004, from: 2600, q: 0.6 });
      thump(out, { gain: 0.4, from: 420, to: 230, drop: 0.004, attack: 0.0004, decay: 0.006 });
    },
  },
  EARTH: {
    says: 'A bullet into the bank, and what falls down after.', rate: 8000, length: 0.3, level: -20,
    make(out, random) {
      thump(out, { gain: 0.9, from: 190, to: 74, drop: 0.012, attack: 0.001, decay: 0.022, drive: 2 });
      noise(out, random, { gain: 0.7, attack: 0.001, decay: 0.02, from: 1700, to: 500, sweep: 0.05, q: 0.7, type: 'low' });
      noise(out, random, { at: 0.04, gain: 0.2, attack: 0.03, decay: 0.05, from: 2300, q: 1, flutter: 1 });
    },
  },
  WOOD: {
    says: 'Wood, struck or split.', rate: 13000, length: 0.13, level: -19,
    make(out, random) {
      modes(out, [[265, 0.7, 0.018], [498, 0.7, 0.014], [890, 0.4, 0.008], [1630, 0.25, 0.005]], { attack: 0.0006 });
      noise(out, random, { gain: 0.5, attack: 0.0004, decay: 0.004, from: 2100, q: 0.7 });
    },
  },
  WHINE: {
    says: 'A bullet that glanced off and tumbles away.', rate: 9000, length: 0.33, level: -22,
    make(out, random) {
      let phase = 0;
      for (let i = 0; i < 0.32 * RATE; i++) {
        const t = i / RATE;
        phase += (2 * Math.PI * (2700 * Math.exp(-t * 2.6) + 90 * Math.sin(2 * Math.PI * 46 * t))) / RATE;
        out[i] += Math.sin(phase) * Math.min(t / 0.006, 1) * Math.exp(-t / 0.1) * (0.7 + 0.3 * Math.sin(2 * Math.PI * 92 * t));
      }
      noise(out, random, { gain: 0.6, attack: 0.0004, decay: 0.004, from: 3000, q: 0.6 });
    },
  },
  CLATTER: {
    says: 'A gun put down on a bench, not gently.', rate: 14000, length: 0.17, level: -18,
    make(out, random) {
      modes(out, [[214, 0.8, 0.02], [395, 0.6, 0.015], [720, 0.35, 0.01]], { attack: 0.0006 });
      tick(out, random, { gain: 0.5, hz: 1900, ring: 0.008 });
      tick(out, random, { at: 0.034, gain: 0.3, hz: 2500, ring: 0.006 });
      noise(out, random, { gain: 0.5, attack: 0.0005, decay: 0.006, from: 1300, q: 0.7 });
    },
  },
  HISS: {
    says: 'Powder in a pan.', rate: 10000, length: 0.24, level: -20,
    make(out, random) {
      noise(out, random, { gain: 0.9, attack: 0.004, decay: 0.05, from: 3600, to: 1500, sweep: 0.12, q: 0.6, flutter: 0.7 });
      thump(out, { gain: 0.3, from: 260, to: 120, drop: 0.02, attack: 0.004, decay: 0.03 });
    },
  },
  POUR: {
    says: 'Powder, or rounds among rounds in a box.', rate: 14000, length: 0.2, level: -24,
    make(out, random) {
      for (let i = 0; i < 14; i++) tick(out, random, { at: random() * 0.15, gain: 0.25 + random() * 0.5, hz: 3200 + random() * 2600, ring: 0.004 });
    },
  },
  MOTOR: {
    says: 'The trolley on its rail.', rate: 5000, length: 0.5, level: -26,
    make(out, random) {
      modes(out, [[96, 0.5, 9], [192, 0.4, 9], [288, 0.24, 9], [672, 0.12, 9]], { attack: 0.03 });
      noise(out, random, { gain: 0.25, hump: 0.5, from: 700, q: 0.8, flutter: 0.8 });
    },
  },
  BUZZ: {
    says: 'The timer.', rate: 11000, length: 0.27, level: -17,
    make(out) { modes(out, [[1960, 0.8, 9], [3920, 0.25, 9], [5880, 0.12, 9]], { attack: 0.003 }); },
  },
  BELL: {
    says: 'The brass bell on the bench.', rate: 11000, length: 0.27, level: -20,
    make(out, random) {
      noise(out, random, { gain: 0.3, attack: 0.0002, decay: 0.0015, from: 4000, q: 0.8 });
      modes(out, [[1568, 0.7, 0.13], [3140, 0.4, 0.09], [4230, 0.35, 0.07], [4980, 0.2, 0.04]], { attack: 0.0004 });
    },
  },
};

/** Keeps `rate` samples a second, after taking out what that can't hold. */
function thin(x, rate) {
  const by = RATE / rate;
  const half = Math.ceil(by * 12);
  return Float32Array.from({ length: Math.floor(x.length / by) }, (_, i) => {
    const at = i * by;
    const mid = Math.round(at);
    let sum = 0;
    for (let k = -half; k <= half; k++) {
      const d = mid + k - at;
      const sinc = Math.abs(d) > 1e-6 ? Math.sin((Math.PI * d * 0.92) / by) / (Math.PI * d) : 0.92 / by;
      sum += (x[mid + k] ?? 0) * sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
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
  // Eight bits are few. Carrying each error into the next sample moves the hiss up, where it is masked.
  let error = 0;
  x.forEach((v, i) => {
    const want = 128 + v * 127 - error;
    const byte = Math.max(0, Math.min(255, Math.round(want)));
    error = (byte - want) * 0.7;
    b.writeUInt8(byte, 44 + i);
  });
  return b;
}

const names = Object.keys(SOUNDS);
let text = '/// Written by sounds.mjs.\nnamespace dry_fire\n';
for (const [name, { says, rate, length, level, make }] of Object.entries(SOUNDS)) {
  const out = seconds(length);
  make(out, seeded(name.length * 7919 + name.charCodeAt(0) * 31 + name.charCodeAt(1)));
  const url = `data:audio/wav;base64,${wav(thin(finish(out, level), rate), rate).toString('base64')}`;
  if (url.length > LIMIT) throw new Error(`${name} is ${url.length} bytes of text, over ${LIMIT}`);
  text += `\n/// ${says}\nconst WAV_${name}: str = "${url}"\n`;
}
text += `\n/// Every sound, by its number with the host.\n@derive(Copy)\npub struct Ear {\n${names.map((n) => `    pub ${n.toLowerCase()}: u32`).join('\n')}\n}\n`;
text += `\npub fn Ear.new(mut w: bxr.World) -> Ear {\n    Ear {\n${names.map((n) => `        ${n.toLowerCase()}: w.load_sound(WAV_${n})`).join('\n')}\n    }\n}\n`;
writeFileSync(new URL('./sounds.blood', import.meta.url), text);
console.log(names.length, 'sounds', text.length, 'bytes');
