// Runs every check at once and prints a line for each: node tools/test.mjs [name ...]
//   --jobs N        how many run at a time
//   --software-gpu  for machines without a GPU: Chrome draws on the processor, and the tests that
//                   can't run that way are listed as skipped
//   --build         only build what the browser tests need
//   --built         don't: it is in dist/ already, from another machine perhaps
//   --part 2/6      only the second of six parts, which together are all there is
// A name can also be `blood`, for every test written in Blood, or `browser`, for every one that needs Chrome.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, loadavg } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { toolEnv } from './build.mjs';
import { partOf } from './parts.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// A few Blood tests play minutes of a world, and Blood gives each case 30 s. A small machine needs more,
// and the crowd in engine/anim takes a minute and a half on a fast one that is busy.
// The browser tests wait longer on it too, for what has to come: building a world anew takes 20 s there, and 3 on a fast one.
const small = availableParallelism() <= 4;
const env = { BLOOD_TEST_TIMEOUT_MS: '300000', ...toolEnv(), BXR_RUN: String(process.pid), ...(small && { BXR_PATIENCE: '4' }) };
const logs = join(root, 'dist/test-logs');
const LONGEST = small ? 1_800_000 : 900_000; // milliseconds for one suite

/** What a processor drawing the picture can't do, by browser test file. */
const NEEDS_GPU = {
  gpu: { why: "Chrome's software WebGPU can't copy a picture into a texture" },
  'gpu-parity': { why: 'it compares WebGL2 with WebGPU, see gpu' },
  // With `tests`, only those are left out.
  flat: { tests: 'upward flick', why: 'it measures the speed of a flick, which needs even frames' },
  navigate: { tests: 'in webgpu', why: 'WebGPU, see gpu' },
  site: { tests: 'what is written can be read|worlds wake|opens to fill the window', why: 'they run full worlds in the page and wait on them' },
  menu: { why: 'its hands act within moments of a real frame rate, and it visits every world' },
  'live-panel': { why: 'its hands and its agent act within moments of a real frame rate' },
  'live-panel-move': { why: 'its hands act within moments of a real frame rate' },
};

// Suites named after a demo play it in real time, and a processor draws too slowly to keep up. The
// rules of each are tested by `blood`, and that each opens and draws by `demos`.
const PLAYED = { why: 'it plays a demo in real time, which a processor draws too slowly' };
const played = (name) => !['hello', 'bench-world'].includes(name) && existsSync(join(root, 'demos', name));

/**
 * The menu and every package under demos/ and fixtures/, as [folder, wasm file]. Fixtures have a folder of their
 * own because `blood build` leaves out whatever is under one called `tests`.
 */
function packages() {
  const list = [['engine/menu', 'dist/menu.wasm']];
  for (const [from, to] of [['demos', 'dist'], ['fixtures', 'dist/fixtures']]) {
    if (!existsSync(join(root, from))) continue;
    for (const name of readdirSync(join(root, from))) {
      if (existsSync(join(root, from, name, 'package.blood'))) list.push([`${from}/${name}`, `${to}/${name}.wasm`]);
    }
  }
  return list;
}

/** Builds them all. Costs a tenth of a second when nothing changed. */
function buildAll() {
  mkdirSync(join(root, 'dist/fixtures'), { recursive: true });
  const failed = [];
  for (const [folder, out] of packages()) {
    try {
      execFileSync('blood', ['build', folder, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '-o', out], {
        cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      failed.push(`${folder}\n${error.stdout ?? ''}${error.stderr ?? error.message}`);
    }
  }
  return failed;
}

/**
 * Slow browser test files, cut into parts that run side by side. Each entry picks tests by name, and
 * whatever none of them picks is a part too, so a new test can't be left out.
 */
const PARTS = {
  worlds: ['by hand on a page|two tabs', 'any world can be kept|a moment before'],
  edit: ['things in it can be changed', 'with controllers|bare hands|a world that stops'],
  live: ['saving a file|holding the talk button|in a headset', 'files the world loaded|over Wi-Fi'],
  menu: ['level of picture|carry a level|without the menu', 'opens and closes|goes to all', 'carried by its bar', 'unharmed: [a-h]', 'unharmed: [i-z]',
    'song in Kerf|music waits|Organ Ninja', 'how to turn|things are changed|choices last|counts as reading'],
  navigate: ['on the live server', 'swaps leave'],
  published: ['has a build that can be changed'],
  'live-panel': ['asked by voice|outlives a rebuild'],
  'live-panel-move': ['by a ray|by hand|a list'],
  'agents-jobs': ['someone who speaks|two jobs and a hand|hears of its end'],
  'agents-log': ['step by step'],
  'agents-panel': ['with controllers'],
  site: ['what is written can be read'],
  xr: ['refresh rate measured|allocates nothing'],
  slicer: ['whole song', 'in a headset|bare hands'],
  viscera: ['classic round', 'in a headset'],
};

const nodeTest = (...args) => [process.execPath, '--test', '--test-reporter=spec', ...args];

/**
 * The tests written in Blood, a suite for each package that has any. Two processes can't share what Blood
 * keeps of its work, so each has a folder of its own.
 */
function bloodTests() {
  const written = (folder) => globSync(`${folder}/*.blood`, { cwd: root }).some((f) => /^test "/m.test(readFileSync(join(root, f), 'utf8')));
  return globSync('{engine,demos,fixtures}/**/package.blood', { cwd: root }).map(dirname).filter(written).sort().map((folder) => (
    { name: folder, file: 'blood', runs: [['blood', 'test', folder, '--db', join('dist/test-db', folder.replaceAll('/', '-'))]] }));
}

/** Every suite. Each is one process, or a few that must follow one another. */
function suites(software) {
  const list = [
    { name: 'check', runs: [['blood', 'check']], silent: true },
    ...bloodTests(),
    { name: 'unit', runs: [nodeTest(...globSync(['host/**/*.test.mjs', 'tests/unit/*.test.mjs'], { cwd: root }))] },
  ];
  for (const file of globSync('tests/e2e/*.test.mjs', { cwd: root }).sort()) {
    const name = basename(file, '.test.mjs');
    const rule = software ? NEEDS_GPU[name] ?? (played(name) ? PLAYED : null) : null;
    const parts = rule ? [] : PARTS[name] ?? [];
    if (rule?.tests) {
      list.push({ name, file: name, browser: true, runs: [nodeTest('--test-timeout=180000', `--test-skip-pattern=${rule.tests}`, file)] });
    }
    const filters = [...parts.map((p) => `--test-name-pattern=${p}`), parts.length ? `--test-skip-pattern=${parts.join('|')}` : null];
    filters.forEach((filter, i) => list.push({
      name: rule?.tests ? `${name}, in part` : i ? `${name}-${i + 1}` : name, file: name, browser: true, why: rule?.why,
      runs: [nodeTest(`--test-timeout=${software || small ? 240_000 : 60_000}`, ...(filter ? [filter] : []), file)],
    }));
  }
  return list;
}

/** Seconds each suite took last time, so that the slow ones can start first. */
function lastTimes() {
  try {
    return JSON.parse(readFileSync(join(logs, 'times.json'), 'utf8'));
  } catch {
    return usualTimes();
  }
}

/** Seconds each takes on a machine of GitHub's. Only how evenly the parts are dealt hangs on it. */
const usualTimes = () => JSON.parse(readFileSync(join(root, 'tests/times.json'), 'utf8'));

let stopping = false;
const running = new Set();

function run([command, ...args], extra) {
  return new Promise((done) => {
    // A group of its own, so that stopping it also stops what it started.
    const child = spawn(command, args, { cwd: root, env: { ...env, ...extra }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let text = '';
    const keep = (chunk) => { text += chunk; };
    child.stdout.setEncoding('utf8').on('data', keep);
    child.stderr.setEncoding('utf8').on('data', keep);
    const timer = setTimeout(() => {
      text += `\nstopped after ${LONGEST / 1000} s\n`;
      stop(child);
    }, LONGEST);
    child.on('error', (error) => { text += `${error.message}\n`; });
    child.on('close', (code) => {
      clearTimeout(timer);
      running.delete(child);
      done({ ok: code === 0, text });
    });
  });
}

function stop(child) {
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch { /* it has just ended by itself */ }
}

/** Passed, failed and skipped, from what node or blood printed last. */
function count(text) {
  const node = (word) => Number(text.match(new RegExp(`^ℹ ${word} (\\d+)`, 'm'))?.[1] ?? 0);
  const blood = text.match(/^ok listed=.* passed=(\d+) failed=(\d+) skipped=(\d+)/m)
    ?? text.match(/passed=(\d+) failed=(\d+) skipped=(\d+)/);
  if (blood) return { pass: +blood[1], fail: +blood[2], skipped: +blood[3] };
  return { pass: node('pass'), fail: node('fail') + node('cancelled'), skipped: node('skipped') };
}

/** The part of a failed suite's output that says why. */
function reason(text) {
  const at = text.lastIndexOf('✖ failing tests:');
  const part = at >= 0 ? text.slice(at) : text;
  const lines = part.trimEnd().split('\n');
  return (at >= 0 ? lines.slice(0, 80) : lines.slice(-60)).map((line) => `    ${line}`).join('\n');
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { jobs: { type: 'string' }, 'software-gpu': { type: 'boolean' }, build: { type: 'boolean' }, built: { type: 'boolean' }, part: { type: 'string' } },
  });
  const software = values['software-gpu'] ?? process.env.BXR_GPU === 'software';
  // Each browser keeps two or three cores busy, and some tests watch the clock.
  const jobs = Number(values.jobs ?? Math.max(2, Math.floor(availableParallelism() / 2)));
  const began = performance.now();

  const all = suites(software);
  const called = (s, name) => s.name === name || s.file === name || (name === 'browser' && s.browser);
  const unknown = positionals.filter((name) => !all.some((s) => called(s, name)));
  if (unknown.length) {
    console.error(`No suite named ${unknown.join(', ')}. There are: ${all.map((s) => s.name).join(', ')}.`);
    process.exit(2);
  }
  const named = positionals.length ? all.filter((s) => positionals.some((name) => called(s, name))) : all;
  const chosen = values.part ? partOf(named, values.part, usualTimes()) : named;

  if (values.built) {
    const missing = packages().filter(([, out]) => !existsSync(join(root, out)));
    if (missing.length) {
      console.error(`Not built: ${missing.map(([, out]) => out).join(', ')}.`);
      process.exit(1);
    }
  } else if (values.build || chosen.some((s) => s.browser)) {
    const failed = buildAll();
    const seconds = ((performance.now() - began) / 1000).toFixed(1);
    console.log(`${failed.length ? '✖' : '✔'} build              ${String(packages().length).padStart(4)} built${' '.repeat(15)}${seconds.padStart(6)} s`);
    if (failed.length) {
      console.error(failed.join('\n'));
      process.exit(1);
    }
    if (values.build) return;
  }

  mkdirSync(logs, { recursive: true });
  // What earlier runs told their parts, see tests/e2e/site.test.mjs.
  for (const f of readdirSync(join(root, 'dist'))) if (/^site-\d+$/.test(f)) rmSync(join(root, 'dist', f), { recursive: true });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      stopping = true;
      running.forEach(stop);
      process.exitCode = 1;
    });
  }

  const total = { pass: 0, fail: 0, skipped: 0 };
  const broken = [];
  const times = lastTimes();
  const queue = [...chosen].sort((a, b) => (times[b.name] ?? 99) - (times[a.name] ?? 99));
  // Without a GPU, or with more to do than the machine has cores, a browser may stall for a second in a test
  // that watches the clock. So a browser suite that failed then runs once more without the others, and the
  // output says that it did.
  const again = [];
  const lane = async () => {
    for (let suite; !stopping && (suite = queue.shift());) {
      if (suite.why) {
        console.log(`– ${suite.name.padEnd(18)} skipped: ${suite.why}`);
        continue;
      }
      const start = performance.now();
      let text = '';
      let ok = true;
      for (const command of suite.runs) {
        const result = await run(command, software ? { BXR_GPU: 'software' } : {});
        text += result.text;
        ok &&= result.ok;
        if (!ok) break;
      }
      const second = again.includes(suite);
      writeFileSync(join(logs, `${suite.name.replaceAll('/', '-')}${second ? '.again' : ''}.log`), text);
      if (stopping) return;
      const n = count(text);
      // Some need what only one kind of computer has, and say so themselves.
      if (ok && !n.pass && n.skipped) {
        total.skipped += n.skipped;
        console.log(`– ${suite.name.padEnd(18)} skipped: ${text.match(/# (?!SKIP)(.+)$/m)?.[1] ?? 'see its log'}`);
        continue;
      }
      // A suite that ran nothing would otherwise look like one that passed.
      if (ok && !n.pass && !suite.silent) {
        ok = false;
        text += '\nno test ran\n';
      }
      const retry = !ok && (software || small || loadavg()[0] > availableParallelism()) && suite.browser && !second;
      if (!retry) for (const key of Object.keys(total)) total[key] += n[key];
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      times[suite.name] = Number(seconds);
      const counts = suite.silent ? (ok ? '     sound' : '') : `${String(n.pass).padStart(4)} passed${n.fail ? `, ${n.fail} failed` : ''}${n.skipped ? `, ${n.skipped} skipped` : ''}`;
      console.log(`${ok ? '✔' : retry ? '↻' : '✖'} ${suite.name.padEnd(18)}${counts.padEnd(24)}${seconds.padStart(6)} s${second ? ', on its second try' : retry ? ', runs again at the end' : ''}`);
      if (!ok) {
        (retry ? again : broken).push(retry ? suite : suite.name);
        console.log(reason(text));
      }
    }
  };
  await Promise.all(Array.from({ length: jobs }, lane));
  queue.push(...again);
  await lane();
  if (stopping) return;
  writeFileSync(join(logs, 'times.json'), JSON.stringify(times));

  const seconds = ((performance.now() - began) / 1000).toFixed(1);
  console.log(`\n${total.pass} passed, ${total.fail} failed, ${total.skipped} skipped in ${seconds} s. Logs: dist/test-logs`);
  const saved = again.filter((s) => !broken.includes(s.name)).map((s) => s.name);
  if (saved.length) console.log(`Passed only on a second try, without the others: ${saved.join(', ')}`);
  if (broken.length) {
    console.log(`Failed: ${broken.join(', ')}`);
    process.exitCode = 1;
  }
}

await main();
