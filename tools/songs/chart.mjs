// Packs the songs of a rhythm game: masters/<id>-<take>.* in, one small Ogg Opus file each and a
// chart of what happens on every sixteenth out.
//
//   node tools/songs/chart.mjs demos/slicer                 pack every song in songs/songs.json
//   node tools/songs/chart.mjs demos/slicer --only garnet,nave   pack these again, keep the others' charts
//   node tools/songs/chart.mjs --scan [folder]              measure every take, to choose from
//   node tools/songs/chart.mjs demos/slicer --clicks <dir>  mixes with a click on each Usual note, to judge by ear
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { arrange, encode, decode, listen } from './score.mjs';
import { RATE } from './analyse.mjs';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));
const masters = join(root, 'masters');
/** As loud as the music the engine makes itself, in LUFS. */
const LOUDNESS = -15;

const ffmpeg = (args) => run('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'buffer', maxBuffer: 1 << 30 });

async function read(file) {
  const { stdout } = await ffmpeg(['-i', file, '-ac', '1', '-ar', `${RATE}`, '-f', 'f32le', '-']);
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length & ~3)));
}

async function loudness(file) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { maxBuffer: 1 << 28 });
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  return { lufs: +summary.match(/I:\s+(-?[\d.]+)/)[1], peak: +summary.match(/Peak:\s+(-?[\d.]+)/)[1] };
}

function takes(folder) {
  return readdirSync(folder).filter((f) => /-\d\.(wav|flac|mp3|m4a|ogg)$/.test(f)).sort();
}

/** `analyse` on a core of its own. */
function analyse(samples, options) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL('./analyse.mjs', import.meta.url), { workerData: 'bxr-songs' });
    worker.once('error', fail);
    worker.once('message', (found) => { worker.terminate(); done(found); });
    worker.postMessage({ samples, options }, [samples.buffer]);
  });
}

/** Does `work` for each item, a few at a time. */
async function each(items, work) {
  const queue = [...items.entries()];
  const out = [];
  await Promise.all(Array.from({ length: Math.min(3, cpus().length) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) out[next[0]] = await work(next[1]);
  }));
  return out;
}

const worst = (list) => Math.max(0, ...list.map(Math.abs));

async function scan(folder) {
  const list = JSON.parse(readFileSync(join(folder, 'list.json')));
  const rows = await each(takes(folder), async (file) => {
    const wanted = list.find((s) => file.startsWith(`${s.id}-`))?.bpm ?? 120;
    const samples = await read(join(folder, file));
    // A song can come out at another tempo than asked for, so look widely first.
    const seconds = samples.length / RATE;
    return { file, wanted, seconds, ...await analyse(samples, { bpm: wanted, spread: +(option('--spread') ?? 0.3) }) };
  });
  for (const r of rows) {
    console.log(`${r.file.padEnd(22)} asked ${r.wanted} got ${r.bpm.toFixed(2)}  ${r.seconds.toFixed(0)} s  ${r.beats} beats  drift ${(worst(r.drift) * 1000).toFixed(0)} ms (${r.drift.length})  bar ${r.sure.toFixed(2)} ${r.starts}  ${r.energy.join('')}${args.includes('--drift') ? `\n    ${r.drift.map((d) => Math.round(d * 1000)).join(' ')}` : ''}`);
  }
}

/**
 * Plays stereo samples a hair faster and slower so that what strayed by `off` at `time` lands on a steady
 * beat. The most it takes is a few thousandths of the speed, which nobody can hear.
 */
function straighten(pcm, rate, wander) {
  const out = new Float32Array(pcm.length);
  const last = pcm.length / 2 - 3;
  let off = strayed(wander, 0) * rate;
  let step = 0;
  for (let i = 0; i < pcm.length / 2; i++) {
    // Looked up every 10 ms and followed in a straight line between.
    if (i % 480 === 0) step = (strayed(wander, (i + 480) / rate) * rate - off) / 480;
    off += step;
    const x = Math.min(last, Math.max(1, i + off));
    const k = Math.floor(x);
    const f = x - k;
    for (let c = 0; c < 2; c++) {
      const [p, q, r, s] = [pcm[2 * k - 2 + c], pcm[2 * k + c], pcm[2 * k + 2 + c], pcm[2 * k + 4 + c]];
      out[2 * i + c] = q + 0.5 * f * (r - p + f * (2 * p - 5 * q + 4 * r - s + f * (3 * (q - r) + s - p)));
    }
  }
  return out;
}

/** How far the music has strayed at `time`. */
function strayed(wander, time) {
  const g = Math.max(0, wander.findLastIndex((w) => w.time <= time));
  const [a, b] = [wander[g], wander[g + 1] ?? wander[g]];
  const t = Math.min(1, Math.max(0, (time - a.time) / (b.time - a.time || 1)));
  return a.off + (b.off - a.off) * t * t * (3 - 2 * t);
}

/** The words of a sung take, each on the sixteenth it is sung on: "49:We 51:fall", a line for each line. */
function lyrics(song, beatAt) {
  const file = join(masters, `${song.id}-${song.take}.words.json`);
  if (!existsSync(file)) return '';
  let last = -1;
  return JSON.parse(readFileSync(file)).lines.map((line) => line.words.map(({ w, at }) => {
    // Two words sung within a sixteenth still come one after the other.
    last = Math.max(last + 1, Math.round(beatAt(at) * 4));
    return `${last}:${w.replace(/[\s:"\\]/g, '')}`;
  }).join(' ')).filter(Boolean).join('\n');
}

/** Cuts and packs one song, then charts the packed file, because that is the one that plays. */
async function pack(demo, song) {
  const from = takes(masters).find((f) => f.startsWith(`${song.id}-${song.take}.`));
  if (!from) throw new Error(`There is no take ${song.take} of ${song.id} in masters/.`);
  const source = join(masters, from);
  const file = `${song.id}.ogg`;
  const out = join(demo, 'songs', file);
  const { lufs, peak } = await loudness(source);
  // One gain for the whole song. Turning up a quiet one stops where its peaks would clip.
  const gain = Math.min(LOUDNESS - lufs, -1 - peak);
  const cut = [...(song.start ? ['-ss', `${song.start}`] : []), ...(song.end ? ['-to', `${song.end}`] : [])];
  const level = ['-af', `volume=${gain.toFixed(2)}dB`, '-ar', '48000', '-ac', '2'];
  const { stdout } = await ffmpeg([...cut, '-i', source, ...level, '-f', 'f32le', '-']);
  let pcm = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length & ~7)));
  // Once is enough for most. Where the beat was hard to follow, a straighter song shows the rest.
  const passes = [];
  let loose;
  let first;
  for (let turn = 0; turn < 3; turn++) {
    const mono = Float32Array.from({ length: pcm.length >> 2 }, (_, i) => (pcm[4 * i] + pcm[4 * i + 1] + pcm[4 * i + 2] + pcm[4 * i + 3]) / 4);
    loose = await analyse(mono, { bpm: loose?.bpm ?? song.bpm, spread: loose ? 0.004 : song.spread ?? 0.02 });
    first ??= worst(loose.drift);
    if (worst(loose.drift) <= 0.003) break;
    passes.push(loose.wander);
    pcm = straighten(pcm, 48000, loose.wander);
  }
  const raw = `${out}.f32`;
  writeFileSync(raw, new Uint8Array(pcm.buffer));
  await ffmpeg(['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', raw, '-c:a', 'libopus', '-b:a', '96k', out]);
  rmSync(raw);
  const found = await analyse(await read(out), { bpm: loose.bpm, spread: 0.002, shift: song.shift ?? 0 });
  // The round ends with the last bar that has anything in it.
  let bars = found.energy.length;
  while (bars > 4 && found.hits.slice(bars * 16 - 16, bars * 16).every((h) => h < 3)) bars--;
  if (song.beats) bars = Math.min(bars, song.beats / 4);
  const energy = found.energy.slice(0, bars);
  let preview = 0;
  let best = -1;
  for (let b = 0; b + 8 <= bars; b += 4) {
    const sum = energy.slice(b, b + 8).reduce((s, v) => s + v, 0);
    if (sum > best) [best, preview] = [sum, b * 4];
  }
  console.log(`${file.padEnd(20)} ${(statSync(out).size / 1e6).toFixed(2)} MB  ${found.bpm.toFixed(3)} bpm  first bar ${found.offset.toFixed(3)} s  ${bars * 4} beats  drift ${(first * 1000).toFixed(0)} to ${(worst(found.drift) * 1000).toFixed(0)} ms  bar ${found.sure.toFixed(2)} ${found.starts}`);
  return {
    title: song.title, genre: song.genre, file: `songs/${file}`, bpm: found.bpm, offset: found.offset,
    beats: bars * 4, root: found.root, level: song.level ?? 3,
    // Asked for in seconds, by ear, and moved to the start of its bar.
    preview: song.preview === undefined ? preview : Math.max(0, 4 * Math.round(((song.preview - found.offset) * found.bpm) / 240)),
    hits: found.hits.slice(0, bars * 16).join(''),
    notes: found.notes.slice(0, bars * 16).map((n) => n || '.').join(''),
    energy: energy.join(''),
    lyrics: lyrics(song, (at) => {
      const time = passes.reduce((t, wander) => t - strayed(wander, t), at - (song.start ?? 0));
      return ((time - found.offset) * found.bpm) / 60;
    }),
  };
}

function blood(tracks) {
  const f = (v) => { const s = v.toFixed(4); return s.includes('.') ? s : `${s}.0`; };
  return `/// The songs and what happens in them. Written by tools/songs/chart.mjs from songs/songs.json; change
/// that and run it again.
namespace slicer

pub struct Track {
    pub title: str
    pub genre: str
    /// Relative to the page.
    pub file: str
    pub bpm: f32
    /// Seconds into the file where beat 0 falls, the first beat of a bar.
    pub offset: f32
    pub beats: u32
    /// Midi note of the key.
    pub root: u32
    /// How hard it is to follow, 1 to 5.
    pub level: u32
    /// A good beat to preview from.
    pub preview: u32
    /// For each sixteenth, how hard something hits: 0 nothing, 9 the most.
    pub hits: str
    /// Eight printable bytes per attack, in order of time. See tools/songs/score.mjs.
    pub score: str
    /// For each sixteenth, how high the tune is: 1 to 5, or a dot.
    pub notes: str
    /// For each bar, how much is going on: 0 to 9.
    pub energy: str
    /// Sung words, each after the sixteenth it is sung on, as in 49:We 51:fall. One line for each line. Empty
    /// when nobody sings.
    pub lyrics: str
}

pub fn count() -> u64 { ${tracks.length} }

pub fn track(i: u64) -> Track {
    match i {
${tracks.map((t, i) => `        ${i === tracks.length - 1 ? '_' : i} => Track {
            title: ${JSON.stringify(t.title)}, genre: ${JSON.stringify(t.genre)}, file: ${JSON.stringify(t.file)}
            bpm: ${f(t.bpm)}, offset: ${f(t.offset)}, beats: ${t.beats}, root: ${t.root}, level: ${t.level}, preview: ${t.preview}
            hits: "${t.hits}"
            score: ${JSON.stringify(t.score)}
            notes: "${t.notes}"
            energy: "${t.energy}"
            lyrics: ${JSON.stringify(t.lyrics)}
        }`).join('\n')}
    }
}
`;
}

/** The round as heard by the player. A pair makes a two-tone click. */
async function clicks(demo, tracks, folder) {
  mkdirSync(folder, { recursive: true });
  await each(tracks, async (t) => {
    const rate = 48000;
    const beat = 60 / t.bpm;
    const out = new Float32Array(Math.ceil((t.offset + t.beats * beat + 1) * rate));
    for (const { ms, pair, hand } of decode(t.score)) {
      const from = Math.round(ms * rate / 1000);
      for (const h of pair ? [0, 1] : [hand]) {
        const hz = h ? 1650 : 1100;
        for (let i = 0; i < 1400; i++) out[from + i] += Math.sin((2 * Math.PI * hz * i) / rate) * Math.exp(-i / 300) * 0.38;
      }
    }
    const raw = join(folder, `${t.file.split('/').pop()}.f32`);
    writeFileSync(raw, new Uint8Array(out.buffer));
    await ffmpeg(['-i', join(demo, t.file), '-f', 'f32le', '-ar', `${rate}`, '-ac', '1', '-i', raw, '-filter_complex', '[0:a]volume=0.5[a];[a][1:a]amix=inputs=2:normalize=0', '-b:a', '128k', raw.replace(/\.ogg\.f32$/, '.mp3')]);
    rmSync(raw);
  });
}

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] ?? '' : null);
if (args.includes('--scan')) await scan(option('--scan') || masters);
else if (!args[0]) {
  console.error('Say which demo: node tools/songs/chart.mjs demos/slicer');
  process.exitCode = 1;
} else {
  const demo = args[0];
  const songs = JSON.parse(readFileSync(join(demo, 'songs/songs.json')));
  const store = join(demo, 'songs/charts.json');
  const old = existsSync(store) ? JSON.parse(readFileSync(store)) : [];
  const only = option('--only');
  const selected = (s) => !only || only.split(',').includes(s.id);
  const tracks = option('--clicks') !== null ? old.filter((_,i) => selected(songs[i])) : await each(songs, async (s) => {
    const kept = old.find((t) => t.file === `songs/${s.id}.ogg`);
    if (!selected(s) && kept) return kept;
    const track = args.includes('--rescore') ? kept : await pack(demo, s);
    const words = join(masters, `${s.id}-${s.take}.words.json`);
    const lines = track.lyrics ? JSON.parse(readFileSync(words)).lines : [];
    const peaks = listen(await read(join(demo, track.file)));
    return { ...track, score: encode(arrange({ ...track, mix: s.mix }, peaks, lines)) };
  });
  if (option('--clicks') !== null) await clicks(demo, tracks, option('--clicks'));
  else {
    writeFileSync(store, `${JSON.stringify(tracks)}\n`);
    writeFileSync(join(demo, 'songs.blood'), blood(tracks));
  }
}
