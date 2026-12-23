// Independent check on decoded audio. No FFT, beat tracker or inputs from the chart maker.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function pcm(file) {
  const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '12000', '-f', 'f32le', '-'], {
    maxBuffer: 32 << 20,
  });
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}

const quantile = (values, p) => [...values].sort((a, b) => a - b)[Math.floor(values.length * p)] ?? 0;

// Split by cascaded low passes. Measure the rise in RMS over the preceding 30 ms in
// each band. Compress for quiet passages but retain absolute level for the accents.
export function attacks(samples) {
  const a = [120, 350, 950, 2400].map((hz) => 1 - Math.exp(-2 * Math.PI * hz / 12000));
  const low = a.map(() => 0), smooth = low.slice();
  const frames = Math.floor(samples.length / 60);
  const bands = Array.from({ length: 5 }, () => new Float64Array(frames));
  for (let i = 0; i < frames * 60; i++) {
    const x = samples[i], f = Math.floor(i / 60);
    let last = 0;
    for (let k = 0; k < a.length; k++) {
      low[k] += a[k] * (x - low[k]);
      smooth[k] += a[k] * (low[k] - smooth[k]);
      bands[k][f] += (smooth[k] - last) ** 2;
      last = smooth[k];
    }
    bands[4][f] += (x - last) ** 2;
  }
  const rise = new Float64Array(frames);
  for (const band of bands) {
    const scale = Math.max(0.04, Math.sqrt(quantile(band, 0.95)));
    for (let i = 0; i < frames - 3; i++) {
      const after = Math.sqrt((band[i] + band[i + 1] + band[i + 2]) / 3);
      let before = 0;
      for (let j = 1; j <= 6; j++) before += band[i - j] ?? 0;
      rise[i] += Math.max(0, after - 1.14 * Math.sqrt(before / 6)) / (scale ** 0.65);
    }
  }
  const gate = Math.max(0.035, quantile(rise, 0.95) * 0.52);
  const peaks = [];
  for (let i = 0; i < frames; i++) {
    if (rise[i] < gate) continue;
    if (rise[i] === Math.max(...rise.subarray(Math.max(0, i - 10), i + 11))) {
      peaks.push({ ms: i * 5, strength: rise[i] });
    }
  }
  return peaks;
}

// Strongest distinct accents, a budget of one per two seconds across the entire round.
// A flurry within a single comfortable swing counts once.
export function accents(peaks, duration) {
  const best = [];
  for (const p of [...peaks].sort((a, b) => b.strength - a.strength)) {
    if (best.every((t) => Math.abs(t - p.ms) >= 380)) best.push(p.ms);
    if (best.length >= Math.round(duration / 2000)) break;
  }
  return best;
}

function nearest(t, times) {
  let d = Infinity;
  for (const other of times) if (Math.abs(t - other) < Math.abs(d)) d = t - other;
  return d;
}

export function measure(notes, peaks, start, duration) {
  const times = peaks.map((p) => p.ms);
  const strong = accents(peaks.filter((p) => p.ms >= start && p.ms < start + duration), duration);
  const errors = notes.map((t) => nearest(t, times));
  const matched = errors.filter((d) => Math.abs(d) <= 45).length;
  const covered = strong.filter((t) => Math.abs(nearest(t, notes)) <= 45).length;
  const thirds = [0, 1, 2].map((i) => errors.filter((_, k) => Math.floor((notes[k] - start) * 3 / duration) === i));
  return {
    n: notes.length,
    matched,
    covered,
    strong: strong.length,
    precision: 100 * matched / notes.length,
    coverage: 100 * covered / strong.length,
    median: quantile(errors, .5),
    p90: quantile(errors.map(Math.abs), .90),
    thirds: thirds.map((e) => quantile(e, .5)),
    local: thirds.map((e) => Math.round(100 * e.filter((d) => Math.abs(d) <= 45).length / e.length)),
  };
}

// Coherence of the pulse at half, nominal and double tempo. A backbeat
// or subdivision can win this comparison without the song changing tempo.
export function coherence(pulse, bpm) {
  return [.5, 1, 2].map((rate) => {
    let x = 0, y = 0, sum = 0;
    for (const { ms, strength } of pulse) {
      const turn = ms * bpm * rate * 2 * Math.PI / 60000;
      x += Math.cos(turn) * strength;
      y += Math.sin(turn) * strength;
      sum += strength;
    }
    return Math.round(100 * Math.hypot(x, y) / sum);
  });
}

// Optional master comparison. Search ±150 ms in 0.4 s windows using
// normalized cross correlation. Low scores mean the lag is uncertain.
function compare(path, take, decoded) {
  const header = readFileSync(path);
  const preSkip = header.readUInt16LE(header.indexOf('OpusHead') + 10);
  const master = pcm('masters/' + take.id + '-' + take.take + '.flac');
  const lag = [.1, .5, .9].map((fraction) => {
    const start = Math.floor(decoded.length * fraction);
    let best = -1, at = 0;
    for (let d = -1800; d <= 1800; d++) {
      let xy = 0, xx = 0, yy = 0;
      for (let k = start; k < start + 4800; k += 4) {
        const x = decoded[k + d], y = master[k];
        xy += x * y;
        xx += x * x;
        yy += y * y;
      }
      const r = xy / Math.sqrt(xx * yy);
      if (r > best) {
        best = r;
        at = d;
      }
    }
    return { ms: +(at / 12).toFixed(1), correlation: +best.toFixed(2) };
  });
  return { preSkip, lag };
}

function audit() {
  const demo = 'demos/slicer';
  const tracks = JSON.parse(readFileSync(demo + '/songs/charts.json'));
  const songs = JSON.parse(readFileSync(demo + '/songs/songs.json'));
  const log = readFileSync(process.argv[2], 'utf8');
  const notes = tracks.map(() => []);
  const solo = tracks.map(() => []);
  for (const [, i, t] of log.matchAll(/solo (\d+) (\d+)/g)) solo[i].push(+t);
  for (const [, i, t] of log.matchAll(/placed (\d+) (\d+)/g)) notes[i].push(+t);
  tracks.forEach((t, i) => {
    if (!notes[i].length) {
      throw new Error(`No placed notes for ${t.file}. Use blood test --show-output with BLOOD_NO_VERDICT_CACHE=1.`);
    }
    const path = demo + '/' + t.file;
    const decoded = pcm(path);
    const peaks = attacks(decoded);
    const comparison = process.argv.includes('--masters') ? compare(path, songs[i], decoded) : {};
    const start = 1000 * t.offset;
    const beats = t.file.endsWith('/out-of-tokens.ogg')
      ? +[...t.lyrics.matchAll(/(\d+):/g)].at(-1)[1] / 4 + .75
      : t.beats;
    const duration = 60000 * beats / t.bpm;
    const result = measure(notes[i], peaks, start, duration);
    const pulse = peaks.filter((p) => p.ms >= start && p.ms < start + duration);
    const residual = (p) => p.ms - start - Math.round((p.ms - start) * t.bpm / 60000) * 60000 / t.bpm;
    const grid = [0, 1, 2].map((j) =>
      quantile(
        pulse.filter((p) => Math.floor(3 * (p.ms - start) / duration) === j && Math.abs(residual(p)) < 60).map(
          residual,
        ),
        .5,
      )
    ).map(Math.round);
    const weight = [0, 1, 2, 3].map((j) =>
      Math.round(
        pulse.filter((p) => Math.abs(residual(p)) < 45 && Math.round((p.ms - start) * t.bpm / 60000) % 4 === j).reduce(
          (s, p) => s + p.strength,
          0,
        ),
      )
    );
    console.log(
      JSON.stringify({
        song: t.file.slice(6, -4),
        ...result,
        solo: solo[i].length ? measure(solo[i], peaks, start, duration) : undefined,
        ...comparison,
        grid,
        weight,
        coherence: coherence(pulse, t.bpm),
        peaks: peaks.length,
      }),
    );
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) audit();
