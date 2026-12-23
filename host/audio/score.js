// Writes and renders a looping piece of music from a tempo and a seed: eight bars in a minor key,
// in four stems. Plain arithmetic, so it runs in a worker and always comes out the same.
import { RATE, highpass, loudness, noise, peak, seeded, thump } from './dsp.js';

export const STEMS = ['drums', 'bass', 'chords', 'lead'];
export const BEATS = 32;

const MINOR = [0, 2, 3, 5, 7, 8, 10];
// Scale degrees of four one-bar chords. All of them lead back to their own beginning.
const PROGRESSIONS = [[0, 5, 2, 6], [0, 3, 5, 6], [0, 5, 3, 4], [0, 2, 5, 6], [5, 6, 0, 0], [0, 6, 5, 6]];
// Sixteenths of a bar: 1 the root, 8 the octave, 5 the fifth, . a rest.
const BASS_LINES = ['..1...1...1...8.', '1..1..1...1.8...', '1.....1.1...5.8.', '..11..1...18..1.', '1..1..8.1..1..5.'];
const LEAD_RHYTHMS = ['x..x..x.x..x..x.', 'x.x..x..x.x.x...', '..x..x.x..x..x.x', 'x...x.x...x.x...'];
// How loud each stem is, in LUFS.
const LEVELS = { drums: -19, bass: -22, chords: -26, lead: -25 };

const hertz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/**
 * The notes, in beats from the start of the loop: `{ beat, length, midi, gain }`, and for drums
 * `{ beat, kind, gain }`. Gameplay can read these to land on the music.
 */
export function compose({ bpm = 120, seed = 1 } = {}) {
  const random = seeded(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const root = 43 + Math.floor(random() * 8);
  const degree = (d) => MINOR[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const progression = pick(PROGRESSIONS);
  const line = pick(BASS_LINES);
  const rhythm = pick(LEAD_RHYTHMS);
  const contour = Array.from({ length: 8 }, () => Math.floor(random() * 5));
  const ghosts = Array.from({ length: 16 }, (_, i) => i % 4 !== 2 && random() < 0.4);
  const drums = [];
  const bass = [];
  const chords = [];
  const lead = [];

  for (let bar = 0; bar < BEATS / 4; bar++) {
    const at = bar * 4;
    const last = bar === BEATS / 4 - 1;
    const chord = progression[bar % 4];

    for (let b = 0; b < 4; b++) {
      drums.push({ beat: at + b, kind: 'kick', gain: 1 });
      if (b % 2) drums.push({ beat: at + b, kind: 'clap', gain: 1 });
      drums.push({ beat: at + b + 0.5, kind: b === 3 && bar % 2 ? 'open' : 'hat', gain: 0.9 });
    }
    ghosts.forEach((on, i) => on && drums.push({ beat: at + i / 4, kind: 'hat', gain: 0.35 + 0.15 * (i % 2) }));
    if (last) for (const [beat, gain] of [[3.25, 0.45], [3.5, 0.6], [3.75, 0.8]]) drums.push({ beat: at + beat, kind: 'clap', gain });

    [...line].forEach((c, i) => {
      if (c === '.') return;
      let length = 1;
      while (i + length < 16 && line[i + length] === '.' && length < 3) length++;
      let midi = root - 12 + degree(chord);
      if (midi < 33) midi += 12;
      midi += c === '8' ? 12 : c === '5' ? 7 : 0;
      bass.push({ beat: at + i / 4, length: length / 4 - 0.04, midi, gain: i % 4 ? 0.85 : 1 });
    });

    // Close voicing around the same register, so chords move by small steps instead of leaping.
    for (const d of [chord, chord + 2, chord + 4, chord + 6]) {
      let midi = root + 12 + degree(d);
      while (midi > root + 23) midi -= 12;
      chords.push({ beat: at, length: 3.9, midi, gain: d === chord + 6 ? 0.6 : 1 });
    }

    let step = 0;
    [...rhythm].forEach((c, i) => {
      if (c === '.') return;
      const tone = [0, 2, 4, 7, 9][contour[step++ % 8]];
      // The second half answers the first, a little differently and with room to breathe.
      if (bar >= 4 && random() < 0.18) return;
      const lift = bar >= 6 && i >= 8 ? 2 : 0;
      lead.push({ beat: at + i / 4, length: 0.25, midi: root + 24 + degree(chord + tone + lift), gain: i % 4 ? 0.75 : 1 });
    });
  }
  return { bpm, seed, root, beats: BEATS, stems: { drums, bass, chords, lead } };
}

// A sawtooth with its corner rounded over one sample, which removes most of the aliasing.
function saw(phase, step) {
  let v = 2 * phase - 1;
  if (phase < step) {
    const t = phase / step;
    v -= t + t - t * t - 1;
  } else if (phase > 1 - step) {
    const t = (phase - 1) / step;
    v -= t * t + t + t + 1;
  }
  return v;
}

// Sawtooths through a low-pass that opens with the note and closes: `open` Hz falling to `shut`.
function string(out, { at, length, gain, voices, attack, release, open, shut, close, q }) {
  const start = Math.round(at * RATE);
  const n = Math.min(out.length - start, Math.ceil((length + release * 7) * RATE));
  const phases = voices.map(([, , phase]) => phase);
  const k = 1 / q;
  let low = 0;
  let band = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let x = 0;
    for (let v = 0; v < voices.length; v++) {
      const step = voices[v][0] / RATE;
      x += saw(phases[v], step) * voices[v][1];
      phases[v] += step;
      if (phases[v] >= 1) phases[v] -= 1;
    }
    const g = Math.tan((Math.PI * (shut + (open - shut) * Math.exp(-t / close))) / RATE);
    const a = 1 / (1 + g * (g + k));
    const high = (x - low - (g + k) * band) * a;
    const v = g * high + band;
    band = g * high + v;
    const w = g * v + low;
    low = g * v + w;
    const rise = t < attack ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attack) : 1;
    const fall = t > length ? Math.exp((length - t) / release) : 1;
    out[start + i] += w * rise * fall * gain;
  }
}

function drum(out, random, { kind, gain }, at) {
  if (kind === 'kick') {
    thump(out, { at, gain, from: 190, to: 50, drop: 0.026, decay: 0.09, attack: 0.001, drive: 2.4 });
    noise(out, random, { at, gain: gain * 0.35, attack: 0.0004, decay: 0.004, from: 2600, q: 0.7 });
  } else if (kind === 'clap') {
    for (const [late, level] of [[0, 0.5], [0.011, 0.55], [0.023, 0.9]]) {
      noise(out, random, { at: at + late, gain: gain * level * 0.38, attack: 0.0006, decay: late > 0.02 ? 0.055 : 0.006, from: 1650, to: 1250, q: 1.1 });
    }
  } else {
    const open = kind === 'open';
    noise(out, random, { at, gain: gain * 0.13, attack: 0.0006, decay: open ? 0.085 : 0.018, from: 8800, q: 1.4 });
  }
}

/** Renders `compose(options)`. Stems are lists of channels, all exactly one loop long at 48 kHz. */
export function renderTrack(options) {
  const score = compose(options);
  const length = Math.round((BEATS * 60 * RATE) / score.bpm);
  // The loop is a whole number of samples, so the true tempo is off by parts in a million.
  const bpm = (BEATS * 60 * RATE) / length;
  const beat = 60 / bpm;
  // Everything is drawn onto a longer strip; what rings past the end is laid over the beginning.
  const strip = () => new Float32Array(length + 3 * RATE);
  const random = seeded(score.seed + 99);
  const { drums, bass, chords, lead } = score.stems;

  const drumStrip = strip();
  for (const note of drums) drum(drumStrip, random, note, note.beat * beat);

  const bassStrip = strip();
  for (const { beat: at, length: long, midi, gain } of bass) {
    const hz = hertz(midi);
    string(bassStrip, {
      at: at * beat, length: long * beat, gain: gain * 0.5, voices: [[hz, 0.8, 0.25], [hz * 1.004, 0.5, 0.6]],
      attack: 0.004, release: 0.02, open: 1500, shut: 260, close: 0.09, q: 1.1,
    });
    const n = Math.ceil((long * beat + 0.14) * RATE);
    const start = Math.round(at * beat * RATE);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const env = Math.min(t / 0.004, 1) * (t > long * beat ? Math.exp((long * beat - t) / 0.02) : 1);
      bassStrip[start + i] += Math.sin(2 * Math.PI * hz * t) * env * gain * 0.55;
    }
  }

  const chordStrips = [strip(), strip()];
  for (const { beat: at, length: long, midi, gain } of chords) {
    const hz = hertz(midi);
    chordStrips.forEach((out, side) => {
      const bend = side ? 1 : -1;
      string(out, {
        at: at * beat, length: long * beat, gain: gain * 0.12,
        voices: [[hz * (1 + 0.0031 * bend), 1, random()], [hz * (1 - 0.0017 * bend), 1, random()], [hz * 2 * (1 + 0.0023 * bend), 0.35, random()]],
        attack: 0.045, release: 0.12, open: 2100, shut: 780, close: 0.5, q: 0.75,
      });
    });
  }

  const leadStrips = [strip(), strip()];
  for (const { beat: at, length: long, midi, gain } of lead) {
    const hz = hertz(midi);
    // Echoes a dotted eighth apart, crossing from side to side and getting darker.
    for (const [late, left, right, dark] of [[0, 0.8, 0.8, 1], [0.75, 0.4, 0.1, 0.7], [1.5, 0.06, 0.24, 0.55], [2.25, 0.13, 0.03, 0.45]]) {
      const pluck = new Float32Array(Math.ceil((long * beat + 0.75) * RATE));
      string(pluck, {
        at: 0, length: long * beat * 0.6, gain: gain * 0.3, voices: [[hz, 1, 0.1], [hz * 1.0035, 0.7, 0.45], [hz / 2, 0.35, 0.2]],
        attack: 0.003, release: 0.1, open: 4200 * dark, shut: 620, close: 0.07, q: 1,
      });
      const start = Math.round((at + late) * beat * RATE);
      for (let i = 0; i < pluck.length; i++) {
        leadStrips[0][(start + i) % leadStrips[0].length] += pluck[i] * left;
        leadStrips[1][(start + i) % leadStrips[1].length] += pluck[i] * right;
      }
    }
  }

  const kicks = drums.filter((d) => d.kind === 'kick').map((d) => Math.round(d.beat * beat * RATE));
  const stems = { drums: [drumStrip], bass: [bassStrip], chords: chordStrips, lead: leadStrips };
  for (const name of STEMS) {
    const channels = stems[name].map((x) => fold(x, length));
    // Bass and chords make way for the kick. Without this the low end is mud.
    if (name === 'bass' || name === 'chords') for (const x of channels) duck(x, kicks, name === 'bass' ? 0.7 : 0.45);
    let level = -Infinity;
    for (const x of channels) level = Math.max(level, loudness(x));
    let gain = 10 ** ((LEVELS[name] - level) / 20);
    for (const x of channels) gain = Math.min(gain, 0.9 / peak(x));
    for (const x of channels) for (let i = 0; i < length; i++) x[i] *= gain;
    stems[name] = channels;
  }
  return { bpm, beats: BEATS, score, stems };
}

function fold(x, length) {
  // Filtered while the tail is still a tail, so the filter's own ringing wraps round too.
  highpass(x, 30);
  const out = x.slice(0, length);
  for (let i = length; i < x.length; i++) out[(i - length) % length] += x[i];
  return out;
}

function duck(x, kicks, depth) {
  kicks.forEach((from, i) => {
    const to = kicks[i + 1] ?? x.length;
    const early = Math.round(0.004 * RATE);
    for (let j = from; j < to; j++) {
      const t = (j - from) / RATE;
      // Eased in just before the next kick, so the gain itself never steps.
      const rest = 1 - depth * Math.exp(-t / 0.075);
      const next = 1 - depth;
      x[j] *= to - j < early ? next + (rest - next) * ((to - j) / early) : rest;
    }
  });
}
