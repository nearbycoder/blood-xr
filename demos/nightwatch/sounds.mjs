// Makes the short sounds that travel inside the game, alongside the recorded cues in sounds/.
// node demos/nightwatch/sounds.mjs
import { modes, noise, RATE, thump } from '../../host/audio/dsp.js';
import { bakeText, voice } from '../../tools/sounds.mjs';

// A module hands the host at most 4 KB of text at a time, so each sound is 8-bit and keeps only the
// samples a second it needs. Sharp attacks come from the engine's own sounds, played with these.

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
  STRAIN: {
    says: 'A string under load: a low hum that swells and goes, so that one can follow another.', rate: 5200, length: 0.55, level: -24,
    make(out, random) {
      const swell = (t) => Math.sin(Math.PI * Math.min(t / 0.55, 1)) ** 1.6;
      for (const [hz, level] of [[74, 0.5], [74.9, 0.4], [148.4, 0.5], [223, 0.3], [297, 0.22], [446, 0.1], [595, 0.06]]) {
        for (let i = 0; i < 0.55 * RATE; i++) { const t = i / RATE; out[i] += level * swell(t) * Math.sin(2 * Math.PI * hz * t + 0.5 * Math.sin(2 * Math.PI * 5.3 * t)); }
      }
      noise(out, random, { gain: 0.10, hump: 0.55, from: 640, to: 900, sweep: 0.55, q: 2.5, flutter: 1 });
    },
  },
  TWANG: {
    says: 'The string slaps, the limbs ring after it, and air closes behind the arrow.', rate: 7000, length: 0.43, level: -17,
    make(out, random) {
      noise(out, random, { gain: 0.75, attack: 0.0004, decay: 0.006, from: 2600, to: 900, q: 0.7 });
      thump(out, { gain: 1, from: 300, to: 78, drop: 0.012, decay: 0.045, drive: 2.8 });
      modes(out, [
        [98, 0.34, 0.09], [196.6, 0.5, 0.10], [295.8, 0.36, 0.08], [396.2, 0.28, 0.065], [498, 0.19, 0.05],
        [601, 0.15, 0.04], [812, 0.12, 0.028], [1130, 0.09, 0.018],
      ], { attack: 0.0012 });
      noise(out, random, { at: 0.015, gain: 0.22, attack: 0.01, decay: 0.05, from: 1500, to: 420, sweep: 0.14, q: 1.1 });
    },
  },
  THUD: {
    says: 'An arrow goes into something and its shaft shivers.', rate: 8000, length: 0.37, level: -18,
    make(out, random) {
      noise(out, random, { gain: 0.8, attack: 0.0004, decay: 0.005, from: 2300, to: 700, q: 0.7 });
      thump(out, { gain: 1, from: 260, to: 88, drop: 0.012, decay: 0.032, drive: 2.4 });
      modes(out, [[214, 0.5, 0.03], [523, 0.3, 0.018], [1160, 0.14, 0.01]]);
      // The shaft, back and forth, slower and slower to be heard.
      for (let i = 0; i < 0.33 * RATE; i++) { const t = i / RATE; out[i + 480] += 0.42 * Math.exp(-t / 0.075) * Math.sin(2 * Math.PI * 61 * t) * Math.sin(2 * Math.PI * 330 * t); }
    },
  },
  CLANK: {
    says: 'An arrow rings off stone and does nothing.', rate: 11000, length: 0.27, level: -20,
    make(out, random) {
      noise(out, random, { gain: 0.5, attack: 0.0002, decay: 0.003, from: 4200, to: 2000, q: 0.8 });
      modes(out, [[911, 0.4, 0.03], [1730, 0.5, 0.05], [2410, 0.35, 0.04], [3620, 0.3, 0.03], [4870, 0.15, 0.015]], { attack: 0.0003 });
      noise(out, random, { at: 0.03, gain: 0.12, attack: 0.004, decay: 0.05, from: 1800, q: 0.8, flutter: 1 });
    },
  },
  WING: {
    says: 'One beat of a wing as big as a door.', rate: 5200, length: 0.5, level: -19,
    make(out, random) {
      thump(out, { at: 0.06, gain: 1, from: 96, to: 41, drop: 0.05, attack: 0.02, decay: 0.09, drive: 2.6 });
      noise(out, random, { gain: 0.6, hump: 0.42, from: 240, via: 900, to: 260, sweep: 0.42, q: 0.8 });
      noise(out, random, { at: 0.08, gain: 0.3, attack: 0.004, decay: 0.03, from: 520, q: 1 });
    },
  },
  CHATTER: {
    says: 'A thief: quick, dry clicks and a snigger through the nose.', rate: 9000, length: 0.33, level: -20,
    make(out, random) {
      [0, 0.041, 0.079, 0.114, 0.171, 0.205].forEach((at, i) => {
        modes(out, [[1540 + 130 * i, 0.5, 0.008], [2650 + 90 * i, 0.35, 0.005]], { at, gain: 0.8 });
        voice(out, { at, length: 0.036, hz: (t) => 720 + 60 * i - 3800 * t, gain: 0.55, overtones: [0.6, 0.5, 0.3, 0.15], rough: 0.5 });
        noise(out, random, { at, gain: 0.25, attack: 0.001, decay: 0.006, from: 3000, q: 1 });
      });
    },
  },
  GROAN: {
    says: 'Stone on stone, or a very old man: low, with a grain in it.', rate: 5000, length: 0.58, level: -19,
    make(out, random) {
      const hz = (t) => 78 - 26 * t + 5 * Math.sin(2 * Math.PI * 6 * t);
      for (const [k, level] of [[1, 0.5], [1.503, 0.35]]) voice(out, { length: 0.56, hz: (t) => hz(t) * k, gain: level, overtones: [0.8, 0.7, 0.5, 0.45, 0.3, 0.22, 0.15], rough: 0.7 });
      noise(out, random, { gain: 0.35, hump: 0.56, from: 520, to: 260, sweep: 0.5, q: 1.4, flutter: 1.2 });
    },
  },
  BELL: {
    says: 'The bell in the clock tower, near enough to feel.', rate: 5000, length: 0.6, level: -19,
    make(out, random) {
      const end = (t) => Math.min((0.6 - t) / 0.12, 1);
      modes(out, [[131, 0.5, 0.34], [262, 0.55, 0.30], [313, 0.42, 0.26], [393, 0.3, 0.2], [526, 0.4, 0.2], [662, 0.16, 0.12], [789, 0.18, 0.1], [1052, 0.16, 0.08], [1420, 0.1, 0.05]], { attack: 0.0015 });
      noise(out, random, { gain: 0.3, attack: 0.0006, decay: 0.008, from: 1500, q: 0.8 });
      for (let i = 0; i < out.length; i++) out[i] *= Math.max(end(i / RATE), 0);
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

// The two pieces of music play through World.song. Only short one-shots are loaded here.
const recordings = ['middle', 'cord', 'wick', 'gargoyle', 'stone', 'quick', 'every', 'castle'];

bakeText(import.meta.url, 'nightwatch', SOUNDS, {
  carry: true,
  after(names) {
    const clips = names.map((n) => [n.toLowerCase(), n]);
    for (const name of recordings) clips.push([name, `"sounds/nightwatch-${name}.mp3"`]);
    return `
/// The sounds this game brings with it. The engine's own are in \`bxr.abi\`.
@derive(Copy)
pub struct Sounds {
    pub effects: bool = true
${clips.map(([id]) => `    pub ${id}: u32`).join('\n')}
}

pub fn Sounds.new(mut w: bxr.World) -> Sounds {
    Sounds {
${clips.map(([id, source]) => `        ${id}: w.load_sound(${source})`).join('\n')}
    }
}
`;
  },
});
