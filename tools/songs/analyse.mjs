// Finds the beat of a song and what happens on each sixteenth of it. Plain arithmetic on samples, so
// it can be tested on music whose beat is known.

import { parentPort, workerData } from 'node:worker_threads';

/** What `analyse` expects: mono, at this rate. */
export const RATE = 24000;
const HOP = 120;
const SIZE = 1024;
const STEP = HOP / RATE;
const COLOURS = 24;
// Edges of the bands onsets are looked for in: kick and bass, voice and leads, snare, hats.
const BANDS = [[30, 160], [160, 1500], [1500, 5000], [5000, 11500]];
// How long after a hit its rise in the spectrum peaks, less half a window. Measured on music drawn at known times.
const LATE = 0.004;

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(step * k);
      const s = Math.sin(step * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const x = re[j] * c - im[j] * s;
        const y = re[j] * s + im[j] * c;
        re[j] = re[i] - x;
        im[j] = im[i] - y;
        re[i] += x;
        im[i] += y;
      }
    }
  }
}

/** Per frame of 5 ms: how much each band grew, and how loud and how high the tune is. */
function listen(samples) {
  const frames = Math.floor(samples.length / HOP);
  const window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const rise = BANDS.map(() => new Float64Array(frames));
  const power = new Float64Array(frames);
  const chroma = Array.from({ length: frames }, () => null);
  const height = new Float64Array(frames);
  // The colour of the sound, in 24 steps from 40 Hz up: what changes when a new section begins.
  const colour = new Float64Array(frames * COLOURS);
  const step = new Int8Array(SIZE / 2);
  const width = new Float64Array(COLOURS);
  for (let k = 0; k < SIZE / 2; k++) {
    step[k] = Math.floor((COLOURS * Math.log((k * RATE) / SIZE / 40)) / Math.log(11000 / 40));
    if (step[k] >= 0 && step[k] < COLOURS) width[step[k]]++;
    else step[k] = -1;
  }
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  // Compared with 15 ms earlier, so a rise that takes a few frames counts whole.
  const past = [0, 1, 2].map(() => new Float64Array(SIZE / 2));
  const bin = RATE / SIZE;
  for (let f = 0; f < frames; f++) {
    const from = f * HOP - SIZE / 2;
    for (let i = 0; i < SIZE; i++) {
      re[i] = (samples[from + i] ?? 0) * window[i];
      im[i] = 0;
    }
    fft(re, im);
    const before = past[f % 3];
    let total = 0;
    let top = 0;
    const notes = f % 8 === 0 ? new Float64Array(12) : null;
    BANDS.forEach(([lo, hi], b) => {
      let sum = 0;
      const last = Math.floor(hi / bin);
      for (let k = Math.ceil(lo / bin); k <= last; k++) {
        const p = re[k] * re[k] + im[k] * im[k];
        const level = Math.log1p(30 * Math.sqrt(p));
        sum += Math.max(0, level - before[k]);
        before[k] = level;
        total += p;
        if (step[k] >= 0) colour[f * COLOURS + step[k]] += level / width[step[k]];
        const hz = k * bin;
        if (notes && hz > 90 && hz < 1500) notes[(((Math.round(12 * Math.log2(hz / 440)) + 69) % 12) + 12) % 12] += Math.sqrt(p);
        // The strongest partial where tunes are, leaning upwards because basses are louder.
        if (hz > 280 && hz < 2600 && p * hz > top) {
          top = p * hz;
          height[f] = 12 * Math.log2(hz / 440) + 69;
        }
      }
      rise[b][f] = sum / (last - Math.ceil(lo / bin) + 1);
    });
    power[f] = total;
    chroma[f] = notes;
  }
  return { frames, rise, power, chroma, height, colour };
}

/** Takes away the local average, so a loud passage doesn't outvote a quiet one. */
function flatten(x, radius) {
  const out = new Float64Array(x.length);
  let sum = 0;
  for (let i = -radius; i < x.length; i++) {
    sum += (x[i + radius] ?? 0) - (x[i - radius - 1] ?? 0);
    if (i >= 0) out[i] = Math.max(0, x[i] - (1.1 * sum) / (2 * radius + 1));
  }
  const rms = Math.sqrt(out.reduce((s, v) => s + v * v, 0) / out.length) || 1;
  return out.map((v) => v / rms);
}

/** How strongly `x` pulses at `hz`, and where in the cycle. */
function pulse(x, hz, from = 0, to = x.length) {
  let re = 0;
  let im = 0;
  // Turning a pointer by a fixed step costs a tenth of asking for a sine each time.
  const turn = 2 * Math.PI * hz * STEP;
  const c = Math.cos(turn);
  const d = Math.sin(turn);
  let x0 = Math.cos(turn * from);
  let y0 = Math.sin(turn * from);
  for (let i = from; i < to; i++) {
    re += x[i] * x0;
    im += x[i] * y0;
    const next = x0 * c - y0 * d;
    y0 = x0 * d + y0 * c;
    x0 = next;
  }
  return { size: Math.hypot(re, im) / (to - from), turn: Math.atan2(im, re) / (2 * Math.PI) };
}

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
const at = (x, time) => {
  const i = time / STEP;
  const k = Math.floor(i);
  return (x[k] ?? 0) * (1 - i + k) + (x[k + 1] ?? 0) * (i - k);
};
const most = (x, time, reach) => {
  let best = 0;
  for (let i = Math.max(0, Math.round((time - reach) / STEP)); i <= (time + reach) / STEP && i < x.length; i++) best = Math.max(best, x[i]);
  return best;
};

/**
 * Finds the tempo near `bpm`, beat and bars of a song, and what lands on each sixteenth.
 * `offset` is where beat 0, the first beat of a bar, falls in seconds. `drift` is how far, in
 * seconds, the music strays from a steady beat, for each group of 8 beats; `wander` says when. `shift`, 0 to 3,
 * moves the bar line by that many beats when the guess was wrong.
 */
export function analyse(samples, { bpm: wanted, spread = 0.06, shift = 0 }) {
  const { frames, rise, power, chroma, height, colour } = listen(samples);
  const bands = rise.map((x) => flatten(x, 60));
  const all = new Float64Array(frames);
  for (let i = 0; i < frames; i++) all[i] = bands[0][i] * 1.2 + bands[1][i] * 0.7 + bands[2][i] + bands[3][i] * 0.6;

  // The tempo is where beats, half beats and quarter beats all pulse. Over a whole song that is
  // sharp to a few thousandths of a beat a minute.
  const strength = (b) => pulse(all, b / 60).size + 0.8 * pulse(all, b / 30).size + 0.6 * pulse(all, b / 15).size;
  let best = { bpm: wanted, size: 0 };
  const fine = (15 / (frames * STEP)) * 0.5;
  for (let b = wanted * (1 - spread); b <= wanted * (1 + spread); b += fine) {
    const size = strength(b);
    if (size > best.size) best = { bpm: b, size };
  }
  for (let step = fine / 2; step > 1e-4; step /= 2) {
    for (const b of [best.bpm - step, best.bpm + step]) {
      const size = strength(b);
      if (size > best.size) best = { bpm: b, size };
    }
  }
  let beat = 60 / best.bpm;

  // Which part of the beat is the beat: kicks and snares sit on it, hats as often between.
  const weigh = (phase) => {
    let sum = 0;
    for (let t = phase; t < frames * STEP; t += beat) sum += 1.6 * at(bands[0], t) + at(bands[1], t) * 0.5 + at(bands[2], t) + 0.2 * at(bands[3], t);
    return sum;
  };
  let zero = 0;
  let top = -1;
  for (let phase = 0; phase < beat; phase += STEP / 2) {
    const size = weigh(phase);
    if (size > top) [top, zero] = [size, phase];
  }

  // Music that was made rather than programmed wanders. Every 8 beats has a curve of how well the hits
  // fit for each shift; the path through all of them that never jumps is where the beat really went.
  const REACH = 90;
  const path = () => {
    const groups = [];
    for (let k = 0; zero + (k + 8) * beat < frames * STEP; k += 8) {
      const fits = new Float64Array(2 * REACH + 1);
      let mean = 0;
      for (let d = -REACH; d <= REACH; d++) {
        for (let i = 0; i < 32; i++) {
          const time = zero + (k + i / 4) * beat + d * 0.002;
          fits[d + REACH] += (i % 4 ? 0.35 : 1) * at(all, time) + (i % 4 ? 0 : 0.8 * at(bands[0], time) + 0.5 * at(bands[2], time));
        }
        mean += fits[d + REACH] / fits.length;
      }
      groups.push(fits.map((v) => v - mean));
    }
    // Moving by 2 ms from one group to the next costs a little, so silence keeps the course it had.
    const cost = groups.map((g) => g.reduce((m, v) => Math.max(m, v), 0)).sort((a, b) => a - b)[groups.length >> 1] * 0.06;
    const from = [];
    let sums = groups[0].slice();
    for (const fits of groups.slice(1)) {
      const next = new Float64Array(fits.length);
      const back = new Int16Array(fits.length);
      for (let d = 0; d < fits.length; d++) {
        let top = -Infinity;
        for (let e = Math.max(0, d - 8); e <= Math.min(fits.length - 1, d + 8); e++) {
          const v = sums[e] - cost * Math.abs(d - e);
          if (v > top) [top, back[d]] = [v, e];
        }
        next[d] = top + fits[d];
      }
      from.push(back);
      sums = next;
    }
    let d = sums.indexOf(Math.max(...sums));
    const list = [d];
    for (let g = from.length - 1; g >= 0; g--) list.unshift((d = from[g][d]));
    return list.map((v, g) => ({ beat: g * 8 + 4, off: (v - REACH) * 0.002 }));
  };
  // The steady beat that fits the whole path best.
  for (let turn = 0; turn < 4; turn++) {
    const list = path();
    const slopes = [];
    for (const a of list) for (const b of list) if (b.beat - a.beat >= 32) slopes.push((b.off - a.off) / (b.beat - a.beat));
    const slope = median(slopes);
    zero += median(list.map((s) => s.off - slope * s.beat));
    beat += slope;
  }
  const wander = path().map((s) => ({ time: zero + s.beat * beat + s.off, off: s.off }));
  zero += LATE;

  // Which beat starts the bar: where chords change, the bass lands and sections begin.
  while (zero - beat > -0.02) zero -= beat;
  if (zero < -0.02) zero += beat;
  const beats = Math.floor((frames * STEP - zero) / beat);
  const tones = [];
  for (let k = 0; k < beats; k++) {
    const sum = new Float64Array(12);
    for (let f = Math.ceil((zero + k * beat) / STEP); f < (zero + (k + 1) * beat) / STEP; f++) chroma[f]?.forEach((v, i) => { sum[i] += v; });
    const size = Math.hypot(...sum) || 1;
    tones.push(sum.map((v) => v / size));
  }
  const loud = Array.from({ length: beats }, (_, k) => {
    let sum = 0;
    const from = Math.max(0, Math.round((zero + k * beat) / STEP));
    const to = Math.min(frames, Math.round((zero + (k + 1) * beat) / STEP));
    for (let f = from; f < to; f++) sum += power[f];
    return 10 * Math.log10(sum / Math.max(1, to - from) + 1e-6);
  });
  // Sections begin on the first beat of a bar. A beat begins one if the two bars after it sound more
  // unlike the two before it than at any beat nearby.
  const hues = Array.from({ length: beats }, (_, k) => {
    const sum = new Float64Array(COLOURS);
    const from = Math.max(0, Math.round((zero + k * beat) / STEP));
    const to = Math.min(frames, Math.round((zero + (k + 1) * beat) / STEP));
    for (let f = from; f < to; f++) for (let c = 0; c < COLOURS; c++) sum[c] += colour[f * COLOURS + c] / (to - from);
    return sum;
  });
  const fresh = hues.map((_, k) => {
    if (k < 8 || k > beats - 8) return 0;
    let size = 0;
    for (let c = 0; c < COLOURS; c++) {
      let turn = 0;
      for (let i = 0; i < 8; i++) turn += hues[k + i][c] - hues[k - 1 - i][c];
      size += turn * turn;
    }
    return Math.sqrt(size);
  });
  const usual = fresh.reduce((s, v) => s + v, 0) / beats;
  const swing = Math.sqrt(fresh.reduce((s, v) => s + (v - usual) ** 2, 0) / beats);
  const starts = [0, 0, 0, 0];
  fresh.forEach((v, k) => {
    if (v > usual + 0.5 * swing && v >= Math.max(...fresh.slice(Math.max(0, k - 6), k + 7))) starts[k % 4]++;
  });
  const bars = [0, 1, 2, 3].map((first) => {
    let change = 0;
    let low = 0;
    let snare = 0;
    let n = 0;
    for (let k = first; k < beats; k += 4) {
      const time = zero + k * beat;
      if (k > 0) change += 1 - tones[k].reduce((s, v, i) => s + v * tones[k - 1][i], 0);
      low += most(bands[0], time, 0.02);
      snare += most(bands[2], time + beat, 0.02) + most(bands[2], time + 3 * beat, 0.02) - most(bands[2], time, 0.02) - most(bands[2], time + 2 * beat, 0.02);
      n++;
    }
    return { first, change: change / n, low: low / n, snare: snare / n, starts: starts[first] };
  });
  const share = (key) => {
    const list = bars.map((b) => b[key]);
    const lo = Math.min(...list);
    const size = Math.max(...list) - lo || 1;
    return (b) => (b[key] - lo) / size;
  };
  const [change, low, snare] = ['change', 'low', 'snare'].map(share);
  // A song that opens right on a beat most likely opens with a bar. One that fades in says nothing.
  const peak = power.reduce((m, v) => Math.max(m, v), 0);
  const opens = (power.findIndex((v) => v > peak * 0.003) * STEP - zero) / beat;
  const opening = Math.abs(opens - Math.round(opens)) < 0.12 ? ((Math.round(opens) % 4) + 4) % 4 : -1;
  const sections = Math.max(1, starts.reduce((s, v) => s + v, 0));
  const votes = bars.map((b) => change(b) + low(b) * 0.5 + snare(b) * 0.6 + (3 * b.starts) / sections + (b.first === opening ? 0.8 : 0));
  const first = (votes.indexOf(Math.max(...votes)) + shift) % 4;
  const ordered = [...votes].sort((a, b) => b - a);

  const offset = zero + first * beat;
  const whole = Math.floor((beats - first) / 4) * 4;
  const steps = whole * 4;
  // Each sixteenth takes the strongest hit near it. Low and snare hits are what a listener moves to.
  const reach = Math.min(0.03, beat / 10);
  const raw = Array.from({ length: steps }, (_, i) => {
    const time = offset + (i * beat) / 4;
    return 1.2 * most(bands[0], time, reach) + 0.8 * most(bands[1], time, reach) + most(bands[2], time, reach) + 0.4 * most(bands[3], time, reach);
  });
  const hits = raw.map((v, i) => {
    // Compared with four bars around it, so a quiet passage has strong beats of its own.
    const near = raw.slice(Math.max(0, i - 32), i + 32).sort((a, b) => a - b);
    const high = Math.max(near[Math.floor(near.length * 0.95)], 2.5);
    return Math.min(9, Math.max(0, Math.round((v / high) * 9)));
  });
  const heights = Array.from({ length: steps }, (_, i) => {
    const time = offset + (i * beat) / 4;
    if (most(bands[1], time, reach) < 0.8) return 0;
    return median(Array.from({ length: 9 }, (_, j) => height[Math.round((time + 0.015) / STEP) + j] ?? 0));
  });
  const notes = heights.map((v, i) => {
    if (!v) return 0;
    const near = heights.slice(Math.max(0, i - 64), i + 64).filter(Boolean).sort((a, b) => a - b);
    return 1 + Math.min(4, Math.floor((near.findIndex((n) => n >= v) / near.length) * 5));
  });
  const levels = Array.from({ length: whole / 4 }, (_, b) => median(loud.slice(first + b * 4, first + b * 4 + 4)));
  const busy = levels.map((_, b) => raw.slice(b * 16, b * 16 + 16).reduce((s, v) => s + Math.min(v, 8), 0) / 16);
  const range = (list) => {
    const sorted = [...list].sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.05)];
    const hi = sorted[Math.floor(sorted.length * 0.95)];
    return (v) => Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1)));
  };
  const loudness = range(levels.map((v) => Math.max(v, Math.max(...levels) - 24)));
  const rate = range(busy);
  const energy = levels.map((v, b) => Math.round(9 * (0.6 * loudness(v) + 0.4 * rate(busy[b]))));

  return {
    bpm: 60 / beat, offset, beats: whole, hits, notes, energy, root: key(tones),
    drift: wander.map((s) => s.off), wander,
    /** How clearly the bar line won, 0 for a tie. Under about 0.4 somebody should listen. */
    sure: ordered[0] - ordered[1],
    /** How many sections begin on each beat of the bar. Nearly all should be on the first. */
    starts: starts.map((_, i) => starts[(i + first) % 4]),
  };
}

// How much each note of a scale belongs to a major and a minor key (Krumhansl and Kessler, 1982).
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** The key note, as a midi note from 43 to 54. */
function key(tones) {
  const sum = Array.from({ length: 12 }, (_, i) => tones.reduce((s, t) => s + t[i], 0));
  const mean = (x) => x.reduce((s, v) => s + v, 0) / 12;
  let best = [-Infinity, 0];
  for (const scale of [MAJOR, MINOR]) {
    for (let root = 0; root < 12; root++) {
      let fit = 0;
      let size = 0;
      for (let i = 0; i < 12; i++) {
        fit += (sum[(i + root) % 12] - mean(sum)) * (scale[i] - mean(scale));
        size += (scale[i] - mean(scale)) ** 2;
      }
      fit /= Math.sqrt(size);
      if (fit > best[0]) best = [fit, root];
    }
  }
  return 43 + ((best[1] - 43 + 120) % 12);
}

// This file is also the worker that `chart.mjs` measures several songs at once with.
if (parentPort && workerData === 'bxr-songs') {
  parentPort.on('message', ({ samples, options }) => parentPort.postMessage(analyse(samples, options)));
}
