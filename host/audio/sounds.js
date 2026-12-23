// The built-in sounds. Each is a few layers, struck slightly differently for every variation, so a
// run of the same event sounds like things happening rather than a sample repeating.
import * as abi from '../abi.js';
import { finish, modes, noise, seconds, seeded, thump } from './dsp.js';

export const VARIATIONS = 5;

/** What a sound of level 0 measures. */
export const LOUDNESS = -20;

// `level` is in LU: sounds that happen constantly sit under those that happen once.
const RECIPES = {
  // A fingertip on a small wooden key.
  [abi.SND_CLICK]: {
    level: -4, length: 0.09,
    make(out, random, near) {
      const f = near(1, 0.05);
      noise(out, random, { gain: 0.5, attack: 0.0004, decay: 0.0022, from: 4200, q: 0.7 });
      modes(out, [[1480 * f, 0.5, 0.008], [2630 * f, 0.22, 0.0045], [3920 * f, 0.1, 0.003]]);
      modes(out, [[415 * f, 0.3, 0.011], [262 * f, 0.16, 0.014]], { attack: 0.0015 });
    },
  },
  // A brush of glass, with more air than pitch.
  [abi.SND_HOVER]: {
    level: -7, length: 0.11,
    make(out, random, near) {
      const f = near(1, 0.03);
      modes(out, [[1180 * f, 0.3, 0.016], [1187 * f, 0.2, 0.019], [2830 * f, 0.08, 0.01], [610 * f, 0.16, 0.014]], { attack: 0.004 });
      noise(out, random, { gain: 0.5, attack: 0.005, decay: 0.012, from: 2400 * f, to: 3600 * f, q: 1.1 });
    },
  },
  // Fingers closing: a rising scuff, then the object settling into the palm.
  [abi.SND_GRAB]: {
    level: -2, length: 0.2,
    make(out, random, near) {
      const f = near(1, 0.08);
      const settle = near(0.034, 0.12);
      noise(out, random, { gain: 0.7, attack: 0.012, decay: 0.018, from: 600 * f, to: 1900 * f, sweep: 0.045, q: 1.2 });
      thump(out, { at: settle, gain: 0.6, from: 170 * f, to: 235 * f, drop: 0.02, decay: 0.026, drive: 1.8 });
      noise(out, random, { at: settle, gain: 1, attack: 0.0008, decay: 0.006, from: 1700 * f, q: 0.9 });
      modes(out, [[720 * f, 0.34, 0.013], [1330 * f, 0.18, 0.009]], { at: settle });
    },
  },
  // The same hand opening: falling scuff, and a lower knock as it lets go.
  [abi.SND_DROP]: {
    level: -2, length: 0.26,
    make(out, random, near) {
      const f = near(1, 0.08);
      noise(out, random, { gain: 0.6, attack: 0.003, decay: 0.03, from: 1500 * f, to: 420 * f, sweep: 0.08, q: 1 });
      thump(out, { at: 0.006, gain: 0.6, from: 240 * f, to: 122 * f, drop: 0.022, decay: 0.036, drive: 2 });
      modes(out, [[318 * f, 0.4, 0.024], [545 * f, 0.24, 0.016], [905 * f, 0.14, 0.01]], { at: 0.006, attack: 0.001 });
    },
  },
  // Something solid meeting something heavier. The partials are those of a thick free bar.
  [abi.SND_IMPACT]: {
    level: 0, length: 0.42,
    make(out, random, near) {
      const f = near(1, 0.12);
      thump(out, { gain: 0.42, from: 230 * f, to: 104 * f, drop: 0.018, decay: 0.055, attack: 0.0012, drive: 2 });
      modes(out, [
        [186 * f, 0.36, 0.065], [near(388, 0.03) * f, 0.36, 0.05], [near(640, 0.04) * f, 0.28, 0.036],
        [near(1040, 0.04) * f, 0.2, 0.024], [near(1710, 0.05) * f, 0.12, 0.014],
      ], { attack: 0.0006 });
      noise(out, random, { gain: 0.9, attack: 0.0005, decay: 0.012, from: 5200, to: 700, sweep: 0.03, q: 0.7, type: 'low' });
      noise(out, random, { at: 0.012, gain: 0.25, attack: 0.004, decay: 0.05, from: 900, to: 300, q: 0.8 });
    },
  },
  // Air parting, a wet parting under it and a trace of steel.
  [abi.SND_SLICE]: {
    level: -1, length: 0.42,
    make(out, random, near) {
      const f = near(1, 0.09);
      noise(out, random, { gain: 0.9, hump: 0.15, from: 1700 * f, via: 4300 * f, to: 2000 * f, sweep: 0.15, q: 1.5, flutter: 0.4 });
      noise(out, random, { at: 0.045, gain: 0.9, attack: 0.002, decay: 0.026, from: 1500 * f, to: 420 * f, sweep: 0.07, q: 1.6 });
      thump(out, { at: 0.048, gain: 0.45, from: 240 * f, to: 110 * f, decay: 0.03, drive: 1.5 });
      modes(out, [
        [near(2890, 0.02) * f, 0.045, 0.07], [near(4130, 0.02) * f, 0.05, 0.085],
        [near(4170, 0.02) * f, 0.04, 0.08], [near(5710, 0.02) * f, 0.03, 0.05],
      ], { at: 0.03, attack: 0.012 });
    },
  },
  // A soft-edged energy shot: crack, falling body, air.
  [abi.SND_SHOOT]: {
    level: 0, length: 0.4,
    make(out, random, near) {
      const f = near(1, 0.06);
      noise(out, random, { gain: 0.9, attack: 0.0006, decay: 0.009, from: 3800 * f, to: 1300, sweep: 0.03, q: 0.7 });
      thump(out, { gain: 0.6, from: 1150 * f, to: 150 * f, drop: 0.026, decay: 0.05, drive: 2.6 });
      thump(out, { gain: 0.5, from: 210 * f, to: 74, drop: 0.03, decay: 0.06, drive: 2.4 });
      noise(out, random, { at: 0.012, gain: 0.35, attack: 0.008, decay: 0.055, from: 2100 * f, to: 480, sweep: 0.2, q: 0.9 });
    },
  },
  // A shell giving way, a push of air, then fragments.
  [abi.SND_BURST]: {
    level: 1, length: 0.8,
    make(out, random, near) {
      const f = near(1, 0.08);
      noise(out, random, { gain: 1.1, attack: 0.0006, decay: 0.03, from: 7000, to: 900, sweep: 0.08, q: 0.7, type: 'low' });
      thump(out, { gain: 0.45, from: 200 * f, to: 66 * f, drop: 0.045, decay: 0.08, drive: 3 });
      noise(out, random, { at: 0.01, gain: 0.75, attack: 0.012, decay: 0.11, from: 2600 * f, to: 420, sweep: 0.4, q: 0.7, type: 'low' });
      for (let i = 0; i < 16; i++) {
        const at = 0.035 + 0.4 * random() ** 1.6;
        const hz = 900 + 2900 * random();
        const level = 0.3 * Math.exp(-at * 4.5) * (0.4 + 0.6 * random());
        modes(out, [[hz, level, 0.006 + 0.012 * random()], [hz * 1.63, level * 0.5, 0.006]], { at });
        noise(out, random, { at, gain: level, decay: 0.004, from: hz * 1.2, q: 1.2 });
      }
    },
  },
  // Two bars of a metallophone, a fifth apart. Always in tune: the pitch argument can play melodies.
  [abi.SND_CHIME]: {
    level: -2, length: 1.25,
    make(out, random, near) {
      const bar = (hz, at, gain) => {
        modes(out, [
          [hz, 0.5, 0.26], [hz * 1.0008, 0.26, 0.3], [hz * 2.004, 0.1, 0.16],
          [hz * near(2.756, 0.004), near(0.15, 0.25), 0.1], [hz * near(5.404, 0.004), near(0.05, 0.3), 0.045],
        ], { at, gain, attack: 0.002 });
        noise(out, random, { at, gain: gain * 0.16, attack: 0.0008, decay: 0.006, from: hz * 2.6, q: 1.2 });
      };
      bar(659.26, 0, near(0.8, 0.08));
      bar(987.77, near(0.075, 0.06), near(1, 0.05));
    },
  },
  // Two muffled wooden notes stepping down. Disappointing, not alarming.
  [abi.SND_FAIL]: {
    level: -2, length: 0.62,
    make(out, random, near) {
      const f = near(1, 0.015);
      const note = (hz, at, decay) => {
        modes(out, [
          [hz, 0.6, decay], [hz * 1.006, 0.35, decay * 1.1], [hz * 2.01, 0.24, decay * 0.55],
          [hz * 3.93, near(0.14, 0.2), decay * 0.25], [hz * 6.1, 0.05, decay * 0.1],
        ], { at, attack: 0.004 });
        noise(out, random, { at, gain: 0.3, attack: 0.001, decay: 0.008, from: 700, q: 0.8 });
      };
      note(233.08 * f, 0, 0.055);
      note(174.61 * f, near(0.135, 0.04), 0.1);
    },
  },
  // Something large going past.
  [abi.SND_WHOOSH]: {
    level: -4, length: 0.6,
    make(out, random, near) {
      const f = near(1, 0.12);
      const time = near(0.46, 0.12);
      noise(out, random, { gain: 0.9, hump: time, from: 280 * f, via: 1250 * f, to: 340 * f, sweep: time, q: 1.3, flutter: 0.8 });
      noise(out, random, { at: time * 0.12, gain: 0.35, hump: time * 0.8, from: 900 * f, via: 3300 * f, to: 1100 * f, sweep: time * 0.8, q: 0.9, flutter: 0.6 });
      noise(out, random, { gain: 0.5, hump: time, from: 160 * f, type: 'low', q: 0.8 });
    },
  },
  // A round kick, with enough above 100 Hz to be heard on a laptop.
  [abi.SND_BEAT]: {
    level: 0, length: 0.38,
    make(out, random, near) {
      thump(out, { gain: 1, from: near(200, 0.02), to: 56, drop: 0.032, decay: 0.09, attack: 0.0012, drive: 3 });
      noise(out, random, { gain: near(0.8, 0.12), attack: 0.0004, decay: 0.006, from: near(2300, 0.06), q: 0.7 });
      modes(out, [[near(212, 0.02), 0.4, 0.035], [near(424, 0.02), 0.16, 0.016]]);
    },
  },
};

/** The ids of every built-in sound. */
export const SOUNDS = Object.keys(RECIPES).map(Number);

/** What a built-in sound is levelled to, in LUFS. */
export const targetOf = (id) => LOUDNESS + RECIPES[id].level;

/** One variation of a built-in sound: mono samples at 48 kHz. */
export function synthesize(id, variation) {
  const recipe = RECIPES[id];
  const random = seeded(id * 7919 + variation * 104729 + 1);
  // `near(x, 0.1)` is x, give or take a tenth.
  const near = (x, spread) => x * (1 + (random() * 2 - 1) * spread);
  const out = seconds(recipe.length);
  recipe.make(out, random, near);
  return finish(out, targetOf(id));
}
