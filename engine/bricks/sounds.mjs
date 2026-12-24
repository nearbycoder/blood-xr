// Makes the sounds of bricks and writes them into sounds.blood as data URLs, so that a world needs no
// files beside it: node engine/bricks/sounds.mjs
import { modes, noise, thump } from '../../host/audio/dsp.js';
import { bakeText } from '../../tools/sounds.mjs';

// A module hands the host at most 4 KB of text at a time, so each is 8-bit and short.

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

bakeText(import.meta.url, 'bxr.bricks', SOUNDS);
