// Did a change make an experience slower? Compares two published builds of it, on this computer.
//
//   node tools/perf.mjs hello                  this working tree against `main`
//   node tools/perf.mjs hello --base HEAD~3    against any commit
//   node tools/perf.mjs before.wasm after.wasm two files
//   --desk X,Y    fixed cursor words, which demos/bench-world reads as an entity count and a mode
//   --seconds N   how long to time for (default 20)
//
// It times Blood's part of a frame, the call to `bxr_frame`, and nothing of the browser or the GPU.
// The number only compares two builds; it says nothing about a headset. Exits with 1 when the second
// build is worse.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import * as abi from '../host/abi.js';
import { Experience } from '../host/core.js';
import { HERE } from './apart.mjs';
import { toolEnv } from './build.mjs';
import { withoutLive } from './live/publish.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

// What counts as a change. Below these, two builds of the same source can differ by as much.
const LIMITS = {
  time: 0.03, // of the time per frame
  size: 0.02, // of the gzipped wasm, and more than SIZE_BYTES
  drawn: 0.02, // of draws or triangles
};
const SIZE_BYTES = 1024;
const WARM = 600; // frames before anything is measured, so that V8 has compiled the hot code
const SESSIONS = 8; // fresh copies, because where a copy lands in memory changes its speed a little

// ── A headset session, the same every time ──────────────────────────────────────────────────────

function lens(input, at, x, yaw) {
  const s = Math.sin(yaw); const c = Math.cos(yaw);
  // The inverse of a head at (x, 1.6, 0) turned by yaw.
  input.set([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, -c * x, -1.6, -s * x, 1], at);
  // 95 degrees each way, about what a Quest 3 shows.
  const f = 1 / Math.tan(0.83);
  input.set([f, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.001, -1, 0, 0, -0.1, 0], at + 16);
}

/** The input for frame `n`: looking around, with both controllers waving and pressing. */
export function moment(n, desk) {
  const input = new Float32Array(abi.IN_WORDS);
  const t = n / 90;
  input[abi.IN_TIME] = t;
  input[abi.IN_DT] = 1 / 90;
  input[abi.IN_VIEW_COUNT] = 2;
  input[abi.IN_MODE] = abi.MODE_VR;
  input[abi.IN_DEVICE] = abi.DEVICE_QUEST;
  input[abi.IN_REFRESH_HZ] = 90;
  input[abi.IN_BEAT] = abi.NO_BEAT;
  const yaw = 0.6 * Math.sin(t * 0.7);
  input.set([0, 1.6, 0, 0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], abi.IN_HEAD);
  lens(input, abi.IN_VIEWS, -0.032, yaw);
  lens(input, abi.IN_VIEWS + abi.VIEW_STRIDE, 0.032, yaw);
  for (let hand = 0; hand < 2; hand++) {
    const at = abi.IN_HANDS + hand * abi.HAND_STRIDE;
    const swing = t * 2 + hand;
    input[at + abi.HAND_KIND] = abi.HAND_CONTROLLER;
    input[at + abi.HAND_TRACKED] = abi.TRACKED_GRIP | abi.TRACKED_AIM;
    const pose = [(hand ? 0.25 : -0.25) + 0.15 * Math.sin(swing), 1.2 + 0.2 * Math.cos(swing), -0.45, 0, 0, 0, 1];
    input.set(pose, at + abi.HAND_GRIP);
    input.set(pose, at + abi.HAND_AIM);
    input[at + abi.HAND_LINEAR_VEL] = 0.3 * Math.cos(swing);
    input[at + abi.HAND_LINEAR_VEL + 1] = -0.4 * Math.sin(swing);
    const pressed = (n + hand * 45) % 90 < 20;
    const gripped = (n + hand * 60) % 180 < 60;
    input[at + abi.HAND_TRIGGER] = pressed ? 1 : 0;
    input[at + abi.HAND_SQUEEZE] = gripped ? 1 : 0;
    input[at + abi.HAND_BUTTONS] = (pressed ? abi.BTN_TRIGGER : 0) | (gripped ? abi.BTN_SQUEEZE : 0);
  }
  if (desk) input.set(desk, abi.IN_DESKTOP);
  return input;
}

const LOOP = 1800; // twenty seconds of it, made in advance so that making it isn't timed

class Session {
  static async open(bytes, desk) {
    const s = new Session();
    s.x = await Experience.load(bytes);
    s.script = Array.from({ length: LOOP }, (_, n) => moment(n, desk));
    s.n = 0;
    return s;
  }

  step() {
    const { x } = this;
    x.input.set(this.script[this.n % LOOP]);
    x.input[abi.IN_TIME] = this.n++ / 90;
    x.frame();
    // Files never arrive here, so say that they did: their size stands in for the real one.
    for (let i = 0, at = 0; i < x.out[abi.OUT_EVENTS]; i++, at += abi.EVENT_STRIDE) {
      if (x.events[at] === abi.EVENT_LOAD) x.loaded(x.events[at + 2], x.events[at + 3], 0.5, 2000);
    }
  }

  /** Microseconds a frame, over `frames` of them. */
  time(frames) {
    const start = performance.now();
    for (let i = 0; i < frames; i++) this.step();
    return ((performance.now() - start) / frames) * 1000;
  }
}

// ── Getting two builds ──────────────────────────────────────────────────────────────────────────

const PROBE = (name) => `/// Added by tools/perf.mjs to a copy of this package.
namespace ${name.replaceAll('-', '_')}

@export("bxr_allocs")
pub fn bxr_allocs() -> u64 { std.perf.heap_allocs() }
`;

/** Builds `name` in the checkout at `at`, once as it is and once able to count its allocations. */
function buildAt(at, name) {
  const wasm = (folder, out) => {
    execFileSync('blood', ['build', folder, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', ...HERE, '-o', out],
      { cwd: at, env: toolEnv(), stdio: ['ignore', 'ignore', 'inherit'] });
    return readFileSync(join(at, out));
  };
  // What people download has no live editing in it.
  const exports = join(at, 'demos', name, 'exports.blood');
  writeFileSync(exports, withoutLive(readFileSync(exports, 'utf8')));
  const probe = join(at, 'demos', name, 'perf_probe.blood');
  rmSync(probe, { force: true });
  const plain = wasm(`demos/${name}`, 'plain.wasm');
  writeFileSync(probe, PROBE(name));
  try {
    return { plain, counted: wasm(`demos/${name}`, 'counted.wasm') };
  } finally {
    rmSync(probe, { force: true });
  }
}

/** A copy of the Blood sources, from a commit or from the files here. */
function checkout(ref) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  if (!ref) {
    const at = join(root, 'dist/perf/here');
    // Everything but the compiler's own cache, which makes the next run quick.
    for (const part of ['engine', 'demos', 'fixtures', 'workspace.blood', 'package.lock']) {
      rmSync(join(at, part), { recursive: true, force: true });
      if (existsSync(join(root, part))) cpSync(join(root, part), join(at, part), {
        // Only what the compiler reads: songs and pictures would be copied for nothing.
        recursive: true, preserveTimestamps: true, filter: (from) => statSync(from).isDirectory() || /\.(blood|lock)$/.test(from),
      });
    }
    return { at, label: 'here' };
  }
  const commit = git('rev-parse', '--short', '--verify', `${ref}^{commit}`);
  const at = join(root, 'dist/perf', commit);
  if (!existsSync(join(at, 'workspace.blood'))) {
    mkdirSync(at, { recursive: true });
    const tar = execFileSync('git', ['archive', commit], { cwd: root, maxBuffer: 1 << 30 });
    execFileSync('tar', ['-xf', '-', '-C', at], { input: tar });
  }
  return { at, label: /^[0-9a-f]+$/.test(ref) ? commit : `${ref} (${commit})` };
}

// ── Measuring ───────────────────────────────────────────────────────────────────────────────────

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Times both builds in short turns, one straight after the other and swapping who goes first, so that
 * whatever else the computer does lands on both. Returns the ratio of each pair, grouped by session.
 */
async function race(a, b, desk, seconds) {
  const groups = [];
  const each = [[], []];
  const until = performance.now() + seconds * 1000;
  for (let s = 0; s < SESSIONS; s++) {
    // Which one is made first decides which gets the better place in memory.
    const pair = [];
    for (const i of s % 2 ? [1, 0] : [0, 1]) pair[i] = await Session.open([a, b][i], desk);
    const slow = pair.map((session) => { session.time(WARM); return session.time(100); });
    // About two milliseconds a turn: short beside a change of clock speed, long beside the timer.
    const frames = Math.max(1, Math.min(400, Math.round(2000 / Math.max(...slow))));
    const stop = performance.now() + (until - performance.now()) / (SESSIONS - s);
    const ratios = [];
    for (let r = 0; performance.now() < stop || ratios.length < 10; r++) {
      const t = [];
      for (const i of r % 2 ? [1, 0] : [0, 1]) t[i] = pair[i].time(frames);
      ratios.push(t[1] / t[0]);
      each[0].push(t[0]);
      each[1].push(t[1]);
    }
    groups.push(ratios);
    pair.forEach((session) => session.x.free());
  }
  return { groups, us: each.map(median) };
}

/** The middle ratio, and the range it stays in when sessions and pairs are drawn again at random. */
function settle(groups) {
  let seed = 1;
  const pick = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const middles = groups.map(median);
  const draws = [];
  for (let i = 0; i < 1000; i++) {
    draws.push(median(groups.map(() => {
      const g = groups[pick(groups.length)];
      const some = [];
      for (let k = 0; k < Math.min(g.length, 101); k++) some.push(g[pick(g.length)]);
      return median(some);
    })));
  }
  draws.sort((x, y) => x - y);
  return { middle: median(middles), low: draws[25], high: draws[974] };
}

/** What one build does in ten seconds of play: draws, triangles, and allocations once warm. */
async function describe({ plain, counted }, desk) {
  const s = await Session.open(counted ?? plain, desk);
  for (let i = 0; i < WARM; i++) s.step();
  const read = s.x.e.bxr_allocs ?? null;
  const memory = s.x.e.memory.buffer.byteLength;
  const seen = { draws: 0, triangles: 0, allocs: null, grew: 0 };
  let allocs = 0;
  for (let i = 0; i < 900; i++) {
    const before = read?.();
    s.step();
    if (read) allocs += Number(read() - before);
    seen.draws = Math.max(seen.draws, s.x.out[abi.OUT_DRAWS]);
    seen.triangles = Math.max(seen.triangles, s.x.out[abi.OUT_TRIANGLES]);
  }
  if (read) seen.allocs = allocs / 900;
  seen.grew = s.x.e.memory.buffer.byteLength - memory;
  s.x.free();
  return { ...seen, bytes: plain.length, gzip: gzipSync(plain, { level: 9 }).length };
}

/** Compares two builds, each `{ plain, counted }`, and says what got better or worse. */
export async function compare(a, b, { desk = null, seconds = 20 } = {}) {
  const [was, is] = [await describe(a, desk), await describe(b, desk)];
  const { groups, us } = await race(a.plain, b.plain, desk, seconds);
  const time = settle(groups);
  const rows = [];
  const judge = (name, x, y, worse, better, note = '') => {
    rows.push({ name, x, y, verdict: worse ? 'worse' : better ? 'better' : 'same', note });
  };
  const micros = (n) => `${n.toFixed(n < 10 ? 2 : 1)} us`;
  const change = (x, y) => (x ? y / x - 1 : y ? Infinity : 0);
  const percent = (r) => `${r >= 0 ? '+' : ''}${(r * 100).toFixed(1)}%`;

  const range = `${percent(time.middle - 1)}, between ${percent(time.low - 1)} and ${percent(time.high - 1)}`;
  const { time: least } = LIMITS;
  judge('time per frame', micros(us[0]), micros(us[1]),
    time.low > 1 && time.middle > 1 + least, time.high < 1 && time.middle < 1 - least, range);
  // A range that reaches past the limit on both sides can't rule a change out.
  const vague = time.high - time.low > 2 * least;
  if (vague && rows[0].verdict === 'same') rows[0].verdict = 'unclear';

  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  const grown = is.gzip - was.gzip;
  const big = Math.abs(grown) > SIZE_BYTES && Math.abs(change(was.gzip, is.gzip)) > LIMITS.size;
  judge('wasm, gzipped', kb(was.gzip), kb(is.gzip), big && grown > 0, big && grown < 0,
    `${percent(change(was.gzip, is.gzip))}; ${kb(was.bytes)} and ${kb(is.bytes)} unpacked`);
  if (was.allocs === null || is.allocs === null) {
    judge('warm memory growth', kb(was.grew), kb(is.grew), is.grew > was.grew, is.grew < was.grew,
      'allocations are only counted when built from source');
  } else {
    judge('allocations', was.allocs.toFixed(2), is.allocs.toFixed(2), is.allocs > was.allocs, is.allocs < was.allocs, 'per warm frame');
  }
  for (const key of ['draws', 'triangles']) {
    const c = change(was[key], is[key]);
    judge(key, String(was[key]), String(is[key]), c > LIMITS.drawn, c < -LIMITS.drawn, `most in a frame, ${percent(c)}`);
  }
  return { rows, worse: rows.filter((r) => r.verdict === 'worse').map((r) => r.name), time, pairs: groups.flat().length };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { base: { type: 'string', default: 'main' }, desk: { type: 'string' }, seconds: { type: 'string', default: '20' } },
  });
  const desk = values.desk?.split(',').map(Number);
  let builds;
  let labels;
  if (positionals.length === 2 && positionals.every((p) => p.endsWith('.wasm'))) {
    builds = positionals.map((file) => ({ plain: readFileSync(file) }));
    labels = positionals.map((file) => basename(file));
  } else if (positionals.length === 1 && existsSync(join(root, 'demos', positionals[0], 'package.blood'))) {
    const [name] = positionals;
    const sides = [checkout(values.base), checkout(null)];
    if (!existsSync(join(sides[0].at, 'demos', name))) {
      console.error(`There is no demos/${name} in ${values.base}.`);
      process.exit(2);
    }
    builds = sides.map((side) => buildAt(side.at, name));
    labels = sides.map((side) => side.label);
  } else {
    console.error('usage: node tools/perf.mjs NAME [--base COMMIT] | BEFORE.wasm AFTER.wasm');
    process.exit(2);
  }

  const { rows, worse, pairs } = await compare(...builds, { desk, seconds: Number(values.seconds) });
  const wide = [0, 1].map((i) => Math.max(labels[i].length, ...rows.map((r) => [r.x, r.y][i].length)) + 2);
  console.log(`${''.padEnd(20)}${labels[0].padStart(wide[0])}${labels[1].padStart(wide[1])}`);
  for (const r of rows) console.log(`${r.name.padEnd(20)}${r.x.padStart(wide[0])}${r.y.padStart(wide[1])}  ${r.verdict.padEnd(8)}${r.note}`);
  console.log(`\n${worse.length ? `Worse: ${worse.join(', ')}.` : 'Not worse.'} ${pairs} pairs timed in Node on ${cpus()[0].model}, not a headset.`);
  if (worse.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
