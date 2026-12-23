// Packs the songs of a rhythm game: masters/<id>-<take>.* in, one small Ogg Opus file each and a
// chart of what happens on every sixteenth out.
//
//   node tools/songs/chart.mjs demos/slicer                 pack every song in songs/songs.json
//   node tools/songs/chart.mjs demos/slicer --only garnet   pack one again, keep the others' charts
//   node tools/songs/chart.mjs --scan [folder]              measure every take, to choose from
//   node tools/songs/chart.mjs demos/slicer --clicks <dir>  mixes with a click on each beat, to judge by ear
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { RATE, analyse } from './analyse.mjs';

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

/** Does `work` for each item, a few at a time. */
async function each(items, work) {
  const queue = [...items.entries()];
  const out = [];
  await Promise.all(Array.from({ length: Math.min(6, cpus().length) }, async () => {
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
    const found = analyse(samples, { bpm: wanted, spread: 0.3 });
    return { file, wanted, seconds: samples.length / RATE, ...found };
  });
  for (const r of rows) {
    console.log(`${r.file.padEnd(22)} asked ${r.wanted} got ${r.bpm.toFixed(2)}  ${r.seconds.toFixed(0)} s  ${r.beats} beats  drift ${(worst(r.drift) * 1000).toFixed(0)} ms (${r.drift.length})  bar ${r.sure.toFixed(2)}  ${r.energy.join('')}`);
  }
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
  await ffmpeg([...cut, '-i', source, '-map_metadata', '-1', '-map', '0:a', '-af', `volume=${gain.toFixed(2)}dB`, '-ar', '48000', '-ac', '2', '-c:a', 'libopus', '-b:a', '96k', out]);
  const found = analyse(await read(out), { bpm: song.bpm, spread: song.spread ?? 0.01, shift: song.shift ?? 0 });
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
  console.log(`${file.padEnd(20)} ${(statSync(out).size / 1e6).toFixed(2)} MB  ${found.bpm.toFixed(3)} bpm  first bar ${found.offset.toFixed(3)} s  ${bars * 4} beats  drift ${(worst(found.drift) * 1000).toFixed(0)} ms  bar ${found.sure.toFixed(2)}`);
  return {
    title: song.title, genre: song.genre, file: `songs/${file}`, bpm: found.bpm, offset: found.offset,
    beats: bars * 4, root: found.root, preview: song.preview ?? preview,
    hits: found.hits.slice(0, bars * 16).join(''),
    notes: found.notes.slice(0, bars * 16).map((n) => n || '.').join(''),
    energy: energy.join(''),
  };
}

function blood(tracks) {
  const f = (v) => { const s = v.toFixed(4); return s.includes('.') ? s : `${s}.0`; };
  return `/// The songs and what happens in them. Written by tools/songs/chart.mjs from songs/songs.json; change
/// that and run it again.
namespace slicer

@derive(Copy)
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
    /// A good beat to preview from.
    pub preview: u32
    /// For each sixteenth, how hard something hits: 0 nothing, 9 the most.
    pub hits: str
    /// For each sixteenth, how high the tune is: 1 to 5, or a dot.
    pub notes: str
    /// For each bar, how much is going on: 0 to 9.
    pub energy: str
}

pub fn count() -> u64 { ${tracks.length} }

pub fn track(i: u64) -> Track {
    match i {
${tracks.map((t, i) => `        ${i === tracks.length - 1 ? '_' : i} => Track {
            title: ${JSON.stringify(t.title)}, genre: ${JSON.stringify(t.genre)}, file: ${JSON.stringify(t.file)}
            bpm: ${f(t.bpm)}, offset: ${f(t.offset)}, beats: ${t.beats}, root: ${t.root}, preview: ${t.preview}
            hits: "${t.hits}"
            notes: "${t.notes}"
            energy: "${t.energy}"
        }`).join('\n')}
    }
}
`;
}

/** The song with a high click on the first beat of each bar and a low one on the others. */
async function clicks(demo, tracks, folder) {
  mkdirSync(folder, { recursive: true });
  await each(tracks, async (t) => {
    const rate = 48000;
    const beat = 60 / t.bpm;
    const out = new Float32Array(Math.ceil((t.offset + t.beats * beat + 1) * rate));
    for (let k = 0; k < t.beats; k++) {
      const from = Math.round((t.offset + k * beat) * rate);
      const hz = k % 4 ? 1100 : 2200;
      for (let i = 0; i < 1400; i++) if (from + i >= 0) out[from + i] += Math.sin((2 * Math.PI * hz * i) / rate) * Math.exp(-i / 300) * (k % 4 ? 0.5 : 0.8);
    }
    const raw = join(folder, `${t.file.split('/').pop()}.f32`);
    writeFileSync(raw, new Uint8Array(out.buffer));
    await ffmpeg(['-i', join(demo, t.file), '-f', 'f32le', '-ar', `${rate}`, '-ac', '1', '-i', raw, '-filter_complex', '[0:a]volume=0.5[a];[a][1:a]amix=inputs=2:normalize=0', '-b:a', '128k', raw.replace(/\.ogg\.f32$/, '.mp3')]);
    await run('rm', [raw]);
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
  const tracks = option('--clicks') !== null ? old : await each(songs, (s) => {
    const kept = only && s.id !== only && old.find((t) => t.file === `songs/${s.id}.ogg`);
    return kept || pack(demo, s);
  });
  if (option('--clicks') !== null) await clicks(demo, tracks, option('--clicks'));
  else {
    writeFileSync(store, `${JSON.stringify(tracks)}\n`);
    writeFileSync(join(demo, 'songs.blood'), blood(tracks));
  }
}
