// Author the round offline from the file that plays. Times here are absolute milliseconds.
import { fft, RATE } from './analyse.mjs';

const percentile = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(a.length * p)] || 1;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function spectrum(samples, size) {
  const window = Float64Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / size));
  const re = new Float64Array(size), im = new Float64Array(size);
  return (center) => {
    im.fill(0);
    for (let i = 0; i < size; i++) re[i] = (samples[center + i - size / 2] ?? 0) * window[i];
    fft(re, im);
    for (let k = 0; k < size / 2; k++) re[k] = re[k] ** 2 + im[k] ** 2;
    return re;
  };
}

// Look just beyond the transient. Harmonics vote for the same fundamental, so a
// brighter second syllable needn't cause a jump of a whole octave.
function melody(power) {
  let pitch = 0, best = 0, sum = 0;
  for (let k = 12; k < 145; k++) sum += power[k];
  for (let k = 12; k < 80; k++) {
    const salience = (power[k] + .55 * power[2 * k] + .3 * power[3 * k]) * Math.sqrt(k);
    if (salience > best) {
      best = salience;
      pitch = k;
    }
  }
  return {
    pitch: 12 * Math.log2((pitch || 12) * RATE / 2048 / 440) + 69,
    tone: best / Math.sqrt(pitch || 12) / (sum || 1),
  };
}

export function listen(samples) {
  const short = spectrum(samples, 512), long = spectrum(samples, 2048);
  const hop = RATE / 200;
  const n = Math.floor(samples.length / hop);
  // Overlapping, octave-wide filters. A kick often has its click and its
  // weight a few frames apart. Accumulate the attack before picking peaks.
  const filters = [85, 230, 600, 1600, 3800, 8500].map((center, b) =>
    Float64Array.from({ length: 256 }, (_, k) => {
      const hz = k * RATE / 512;
      return (b === 0 ? 1 : 1 / (1 + (center * .62 / (hz || 1)) ** 4)) / (1 + (hz / (center * 1.35)) ** 4);
    })
  );
  const bands = filters.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    const power = short(i * hop);
    for (let b = 0; b < bands.length; b++) {
      let sum = 0;
      for (let k = 0; k < 256; k++) sum += power[k] * filters[b][k];
      bands[b][i] = sum;
    }
  }
  const flux = bands.map((band) => {
    const scale = Math.max(2, Math.sqrt(percentile(band, .95))) ** .65;
    return band.map((v, i) => {
      const attack = Math.sqrt((v + (band[i + 1] || 0) + (band[i + 2] || 0)) / 3);
      const bed = Math.sqrt(((band[i - 2] || 0) + (band[i - 3] || 0) + (band[i - 5] || 0) + (band[i - 6] || 0)) / 4);
      return Math.max(0, attack - 1.1 * bed) / scale;
    });
  });
  const rise = flux[0].map((_, i) => flux.reduce((s, b, j) => s + b[i] * (j === 5 ? .12 : 1), 0));
  const scale = Math.max(.2, percentile(rise, .95));
  const peaks = [];
  for (let i = 0; i < n; i++) {
    if (rise[i] < .36 * scale || rise[i] < Math.max(...rise.subarray(Math.max(0, i - 10), i + 11))) continue;
    const [low, bass, mid, upper, high, air] = flux.map((b) => b[i] / scale);
    peaks.push({
      ms: Math.max(0, i * 5 - 1),
      strength: rise[i] / scale,
      kick: low + bass * .3,
      lead: mid + bass * .7,
      snare: upper + high,
      hat: air,
      ...melody(long(i * hop + 1200)),
    });
  }
  return peaks;
}

// Align each lyric line to the packed performance. Word times are from the take,
// which can wander either way during the packer's tempo correction.
function singing(lines, peaks) {
  return lines.filter((l) => l.words.length).map(({ words }) => {
    let best = -Infinity, shift = 0;
    const near = peaks.filter((p) => p.ms >= words[0].at * 1000 - 200 && p.ms <= words.at(-1).to * 1000 + 200);
    for (let d = -120; d <= 120; d += 10) {
      let score = -Math.abs(d) / 500;
      for (const w of words) {
        score += Math.max(
          0,
          ...near.map((p) => (p.lead + p.tone) * Math.max(0, 1 - Math.abs(p.ms - w.at * 1000 - d) / 75)),
        );
      }
      if (score > best) [best, shift] = [score, d];
    }
    return {
      key: words.map((w) => w.w.toLowerCase().replace(/[^a-z]/g, '')).join(' '),
      start: words[0].at * 1000 + shift - 90,
      end: words.at(-1).to * 1000 + shift,
      words: words.map((w) => w.at * 1000 + shift),
    };
  });
}

function thin(ranked, gap) {
  const kept = [];
  for (const p of ranked) {
    if (kept.every((q) => Math.abs(p.ms - q.ms) >= gap)) kept.push(p);
  }
  return kept;
}

export function arrange(t, peaks, lines) {
  const start = 1000 * t.offset, beat = 60000 / t.bpm;
  const end = start +
    beat * (t.file.endsWith('/out-of-tokens.ogg') ? +[...t.lyrics.matchAll(/(\d+):/g)].at(-1)[1] / 4 + .75 : t.beats);
  const vocals = singing(lines, peaks);
  const parts = new Map();
  const events = [];
  for (const p of peaks) {
    if (p.ms < start - 12 || p.ms >= end - 2) continue;
    const ms = Math.max(Math.ceil(start), p.ms);
    const bar = Math.floor((ms - start) / (4 * beat));
    const line = vocals.find((l) => ms >= l.start && ms < l.end);
    const part = line ?? Math.floor(bar / 2);
    if (!parts.has(part)) parts.set(part, []);
    const e = { ...p, ms, energy: Number(t.energy[bar]) / 9, bar, line };
    parts.get(part).push(e);
    events.push(e);
  }
  // Choose a foreground for a whole line or two-bar phrase. Strong percussion
  // still punctuates a vocal phrase, especially between lines.
  const [kick, lead, snare, hat] = t.mix ?? [1, 1, 1, .12];
  for (const [part, phrase] of parts) {
    const pitched = phrase.filter((p) => p.tone > .15 && p.lead > .15).length >= 3;
    for (const p of phrase) {
      const syllable = p.line && p.line.words.some((ms) => Math.abs(p.ms - ms) < 85);
      const melodic = p.tone > .12 && p.lead > .09;
      const voice = p.line ? syllable || melodic : pitched && melodic;
      // A pitched backing track continues under the drums. Give a dominant
      // drum its own gesture unless a sung word starts on that attack.
      const down = Math.abs((p.ms - start) / beat - 2 * Math.round((p.ms - start) / (2 * beat))) < .12;
      const bassDrum = (p.kick > .3 * p.strength && p.kick > .74 * p.lead) ||
        (down && p.pitch < 54 && p.tone > .18);
      const clap = p.snare > .65 * p.strength;
      const tick = p.hat > p.snare && p.kick < .12 * p.strength;
      const drum = bassDrum ? 'kick' : tick ? 'hat' : 'snare';
      p.kind = syllable || (voice && !bassDrum && !clap && !tick) ? 'tune' : drum;
      p.impact = p.kick * kick + p.lead * lead + p.snare * snare + p.hat * hat;
      p.score = p.impact + (syllable ? .32 : voice ? .11 : 0);
      p.part = part;
    }
  }
  const ranked = events.sort((a, b) => b.score - a.score);
  const floor = percentile(events.map((p) => p.impact), .82);
  const clear = ranked.filter((p) => p.impact >= floor * .31);
  const anchors = thin(clear.filter((p) => p.impact > floor).sort((a, b) => b.impact - a.impact), 380);
  const core = thin([...anchors, ...clear.filter((p) => p.score >= floor * (.72 - .24 * p.energy))], 325);
  // Leave some secondary attacks for Busy even in a very regular song.
  const busy = thin([...core, ...clear], 255);
  const usual = core.slice(0, Math.max(anchors.length, Math.floor(busy.length * .86)));
  const gentle = new Set(thin(usual, 720));
  const single = thin(usual, 400);
  const loud = percentile(usual.map((e) => e.impact), .8);
  let both = -Infinity;
  usual.sort((a, b) => a.ms - b.ms);
  for (const [i, p] of usual.entries()) {
    const before = p.ms - (usual[i - 1]?.ms ?? -Infinity);
    const after = (usual[i + 1]?.ms ?? Infinity) - p.ms;
    const drop = p.bar > 0 && p.energy > .7 && p.energy - t.energy[p.bar - 1] / 9 > .3;
    p.pair = Math.min(before, after) >= 385 && p.ms - both > 4000 &&
      (p.impact >= loud || after > 1800 || drop || before > 1800);
    if (p.pair) both = p.ms;
  }
  const kept = busy.filter((p) => usual.includes(p) || !usual.some((q) => q.pair && Math.abs(q.ms - p.ms) < 385));
  const fast = new Set(thin([...single, ...kept], 400));
  const normal = new Set(single.slice(0, Math.floor(fast.size * .86)));
  const easy = new Set(thin([...normal].filter((p) => gentle.has(p)), 850).slice(0, Math.floor(normal.size * .8)));
  for (const p of kept) {
    p.level = gentle.has(p) ? 0 : usual.includes(p) ? 1 : 2;
    p.one = easy.has(p) ? 0 : normal.has(p) ? 1 : fast.has(p) ? 2 : 3;
    p.pair ??= false;
    p.bold = p.pair || p.impact >= loud || p === usual.at(-1);
  }
  kept.sort((a, b) => a.ms - b.ms);
  choreograph(kept, beat);
  return kept;
}

// A returning line uses the same contour, even if its attacks fall a little
// earlier or later. Instrumental motifs are indexed by rhythm and pitch contour.
function motifs(events, beat) {
  const phrases = new Map(), patterns = new Map();
  const center = percentile(events.filter((e) => e.kind === 'tune').map((e) => e.pitch), .5);
  for (const p of events) {
    if (!phrases.has(p.part)) phrases.set(p.part, []);
    phrases.get(p.part).push(p);
  }
  for (const [part, phrase] of phrases) {
    const origin = part.start ?? phrase[0].ms;
    const slot = (p) => Math.round((p.ms - origin) * 4 / beat);
    const key = part.key ||
      phrase.filter((p) => p.level <= 1).map((p) =>
        slot(p) + p.kind[0] + (p.kind === 'tune' ? Math.round((p.pitch - center) / 5) : '')
      ).join(',');
    if (!patterns.has(key)) patterns.set(key, new Map());
    const pattern = patterns.get(key);
    for (const p of phrase) {
      const index = slot(p);
      const row = p.kind === 'kick'
        ? -3
        : p.kind === 'snare'
        ? 0
        : p.kind === 'hat'
        ? 2
        : clamp(Math.round((p.pitch - center) / 3), -3, 3);
      const width = p.kind === 'hat' ? 0 : Math.round(clamp(p.energy * 2 + p.strength * .45, 0, 3));
      const turn = p.kind === 'snare' ? 0 : p.kind === 'kick' ? 2 : row > 0 ? 1 : 3;
      if (!pattern.has(index)) pattern.set(index, { row, width, turn });
      Object.assign(p, pattern.get(index));
    }
  }
}

// A seam may be cut either way. Choose the end closest to the previous
// follow-through, favouring a reversal. Kicks stay vertical and claps horizontal.
function stroke(p, previous, one = false) {
  const lane = .42 + .18 * p.width;
  const x = one ? (lane - .63) * 1.7 : lane, y = p.row * .16;
  let best = Infinity, stroke;
  for (let turn = 0; turn < 8; turn++) {
    if (turn % 4 !== p.turn && p.kind !== 'tune') continue;
    const dx = Math.cos(turn * Math.PI / 4) * .55, dy = Math.sin(turn * Math.PI / 4) * .55;
    const travel = (x - dx - previous.x) ** 2 + (y - dy - previous.y) ** 2;
    const cost = travel + .38 * (dx * previous.dx + dy * previous.dy) + (turn % 4 === p.turn ? 0 : .36);
    if (cost < best) {
      best = cost;
      stroke = { x: x + dx, y: y + dy, dx, dy, turn };
    }
  }
  return stroke;
}

function choreograph(events, beat) {
  motifs(events, beat);
  for (const p of events) p.moves = [];
  for (const level of [0, 1, 2]) {
    const hands = [0, 1].map(() => ({ x: .6, y: 0, dx: 0, dy: 0 }));
    let solo = { x: 0, y: 0, dx: 0, dy: 0, turn: 0 };
    let hand = 0;
    for (const p of events) {
      if (p.level > level) {
        p.moves.push(0);
        continue;
      }
      const hit = stroke(p, hands[hand]);
      hands[hand] = hit;
      if (p.pair) hands[1 - hand] = hit;
      if (p.one <= level) solo = stroke(p, solo, true);
      p.moves.push(2 * hit.turn + hand + 16 * (solo.turn % 4));
      hand = 1 - hand;
    }
  }
}

// Three base-64 digits for milliseconds, two for flags and position and
// one per level for hand and swing. Printable ASCII, no runtime base64 buffer.
export function encode(events) {
  return events.map((p) => {
    if (p.ms >= 2 ** 18) throw new RangeError('Song exceeds four minutes and 22 seconds');
    const flags = p.level + 4 * p.one + 16 * Number(p.pair) + 32 * Number(p.bold);
    return String.fromCharCode(
      ...[p.ms & 63, (p.ms >> 6) & 63, p.ms >> 12, flags, p.row + 3 + 8 * p.width, ...p.moves].map((v) => 48 + v),
    );
  }).join('');
}

export function decode(score, level = 1, one = false) {
  const notes = [];
  for (let i = 0; i < score.length; i += 8) {
    const digit = (j) => score.charCodeAt(i + j) - 48;
    if (((digit(3) >> (one ? 2 : 0)) & 3) > level) continue;
    const ms = digit(0) + 64 * digit(1) + 4096 * digit(2);
    notes.push({ ms, pair: !one && !!(digit(3) & 16), hand: digit(5 + level) & 1 });
  }
  return notes;
}
