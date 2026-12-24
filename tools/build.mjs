// Builds experiences to dist/<name>.wasm.
//
//   node tools/build.mjs [name ...]     every experience in demos/, or the ones named, and the menu
//     --publish         build for a website: smaller, and without live editing. Beside it goes
//                       <name>.edit.wasm, which a page fetches only when somebody changes things by hand
//     --jobs <n>        how many to build at once
//     --no-wasm-opt     publish without Binaryen's wasm-opt, which is used when it is installed
//     --sizes           also show which packages the bytes come from
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { gzipSync } from 'node:zlib';

export const root = fileURLToPath(new URL('..', import.meta.url));

// Homebrew keeps versioned formulae off PATH.
const EXTRA = ['/opt/homebrew/opt/lld/bin', '/opt/homebrew/opt/lld@22/bin', '/usr/local/opt/lld/bin'];

export function toolEnv() {
  const extra = [join(homedir(), '.blood/bin'), ...EXTRA].filter(existsSync);
  return { ...process.env, PATH: [process.env.PATH, ...extra].join(delimiter) };
}

/** The folders of demos/ that hold a package. */
export function experiences() {
  return readdirSync(join(root, 'demos')).filter((d) => existsSync(join(root, 'demos', d, 'package.blood'))).sort();
}

/** The headset's menu, which every page needs beside its own experience. */
export const MENU = 'menu';

/** The web browser that stands in a world. Only tools/live serves it, so no website has it. */
export const BROWSER = 'browse';

/** Makes a thing of a guess at its shape. It runs beside the live server and not in a page. */
export const SCULPT = 'sculpt';
export const APART = [MENU, BROWSER, SCULPT];

/**
 * Where people's own worlds are that have code of their own, each in a folder like those of demos/. Git leaves
 * them out, no website gets them, and they are built apart: see apart.mjs and docs/WORLDS.md.
 */
export const OWN = 'worlds';

/** The names of those. */
export function ownWorlds(at = root) {
  try { return readdirSync(join(at, OWN)).filter((d) => existsSync(join(at, OWN, d, 'package.blood'))).sort(); } catch { return []; }
}

/** The folder that a name is built from, in the project or the copy of it at `at`. */
export const folderOf = (name, at = root) => (APART.includes(name) ? `engine/${name}` : existsSync(join(at, OWN, name, 'package.blood')) ? `${OWN}/${name}` : `demos/${name}`);

async function run(command, args, cwd = root) {
  let result;
  // Of several compilers that start together, one is sometimes told that another has taken over.
  for (let tries = 0; tries < 4; tries++) {
    result = await once(command, args, cwd);
    // The packages that all projects on a computer share are away for a moment while another one fetches them.
    if (/cannot read safe package tree/.test(result.text)) await once('blood', ['pkg', 'fetch']);
    else if (!/superseded by a newer owner/.test(result.text)) break;
  }
  return result;
}

function once(command, args, cwd = root) {
  return new Promise((done) => {
    let text = '';
    const child = spawn(command, args, { cwd, env: { ...toolEnv(), NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', (d) => (text += d));
    child.on('error', (e) => done({ ok: false, missing: e.code === 'ENOENT', text: e.message }));
    child.on('close', (code) => done({ ok: code === 0, missing: false, text: stripVTControlCharacters(text).trim() }));
  });
}

/** Runs the `blood` command. Resolves to `{ ok, missing, text }`. */
export async function blood(args, cwd = root) {
  const result = await run('blood', args, cwd);
  if (result.missing) result.text = 'The `blood` compiler was not found. README.md says how to install it.';
  return result;
}

/** Compiler output with the place first, one thing said once, and a mark under the column. */
export function readable(text) {
  const out = [];
  let mark = 0;
  for (const line of text.split('\n')) {
    const said = /^\[\w+\] rejected (\w+)(?:: (.*?))?(?: \([^()]*\))? (?:at |\(in )(\S+?:\d+:(\d+))\)?(?: \(expr \d+\))?$/.exec(line);
    const also = /^ at (\S+:\d+:(\d+)) \(expr \d+\): (.*)$/.exec(line);
    const code = /^( *\d+ \| )/.exec(line);
    if (said) {
      if (out.length) out.push('');
      const kind = said[1].replaceAll('_', ' ');
      const why = said[2]?.replace(/ \(moved at expr \d+\)/, '');
      // Sometimes the reason is a bare name, which says nothing without the kind of mistake.
      out.push(said[3], `  ${!why ? kind : why.includes(' ') ? why : `${kind}: ${why}`}`);
      mark = Number(said[4]);
    } else if (also) {
      out.push(also[1], `  ${also[3]}`);
      mark = Number(also[2]);
    } else if (code && mark) {
      out.push(`  ${line}`);
      const before = line.slice(code[0].length, code[0].length + mark - 1).replace(/[^\t]/g, ' ');
      out.push(`  ${' '.repeat(code[0].length - 2)}| ${before}^`);
      mark = 0;
    } else if (!/^ *(-->|\|$)|^error: \d+ definition/.test(line)) out.push(line);
  }
  return out.join('\n').trim();
}

// The features Blood compiles for. Naming them stops wasm-opt from using any others.
const FEATURES = ['simd', 'bulk-memory', 'mutable-globals', 'sign-ext', 'nontrapping-float-to-int'].map((f) => `--enable-${f}`);

let builds = 0;

/** Replaces a wasm file by a smaller one that exports the same things, or leaves it alone. */
async function shrink(file) {
  const small = `${file}.small`;
  // -O2: the smaller levels make some frames slower, for no more than 1% less to download.
  const { ok } = await run('wasm-opt', ['-O2', ...FEATURES, file, '-o', small]);
  if (!ok) return false;
  try {
    const [before, after] = [file, small].map((f) => new WebAssembly.Module(readFileSync(f)));
    const names = (m) => WebAssembly.Module.exports(m).map((e) => `${e.kind} ${e.name}`).sort().join();
    if (names(before) !== names(after)) return false;
    renameSync(small, file);
    return true;
  } catch {
    return false;
  } finally {
    rmSync(small, { force: true });
  }
}

/**
 * Builds one experience. Resolves to `{ ok, name, ms, diagnostics }`, and when it worked also
 * `{ out, bytes, gzip, shrunk }`. A failed build leaves the last good file in place.
 *
 * Options: `out`, `publish` (leave out live editing), `edit` (with `publish`: leave out only what an agent
 * uses), `symbols` (keep function names, so a trap says where it happened) and `optimize` (use wasm-opt if
 * it is there).
 */
export async function build(name, { out = join(root, 'dist', `${name}.wasm`), publish = false, edit = false, symbols = false, optimize = publish && !symbols } = {}) {
  const started = performance.now();
  mkdirSync(join(out, '..'), { recursive: true });
  // Tests build the same world at the same moment, each from a process of its own.
  const fresh = `${out}.${process.pid}-${++builds}.fresh`;
  const names = symbols ? ['--symbols'] : [];
  // publish.mjs compiles a copy of the source and waits for it, so it gets a process of its own.
  const apart = !publish && folderOf(name).startsWith(`${OWN}/`) ? await (await import('./apart.mjs')).stage(root, name) : null;
  const { ok, text } = publish
    ? await run(process.execPath, [join(root, 'tools/live/publish.mjs'), name, fresh, ...(edit ? ['--edit'] : []), ...names])
    : await blood(['build', folderOf(name), '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', ...names, '-o', fresh], apart?.cwd).finally(() => apart?.done());
  const ms = () => Math.round(performance.now() - started);
  if (!ok) rmSync(fresh, { force: true });
  // Under a compiler error, publish.mjs adds where in itself it stopped.
  if (!ok) return { ok, name, ms: ms(), diagnostics: readable(text.split(/\n(?:file|node):/)[0]) };
  const shrunk = optimize && (await shrink(fresh));
  const data = readFileSync(fresh);
  renameSync(fresh, out);
  // One from an earlier `--publish` would be of another version, and a page would take it for this one's.
  if (!publish) rmSync(out.replace(/\.wasm$/, '.edit.wasm'), { force: true });
  return { ok, name, ms: ms(), diagnostics: '', out, bytes: data.length, gzip: gzipSync(data, { level: 9 }).length, shrunk };
}

/** Builds several at once and calls `done` with each result as it arrives. */
export async function buildAll(names, { jobs = Math.min(8, Math.ceil(availableParallelism() / 2)), done = () => {}, ...options } = {}) {
  // A published world has a second build, for changing things by hand. The menu can't be changed.
  const queue = names.flatMap((name) => (options.publish && name !== MENU ? [[name, false], [name, true]] : [[name, false]]));
  const results = [];
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) {
      const [name, edit] = queue.shift();
      const result = await build(name, edit ? { ...options, edit, out: join(root, 'dist', `${name}.edit.wasm`) } : options);
      if (edit) result.name = `${name}, to change by hand`;
      results.push(result);
      done(result);
    }
  }));
  return results;
}

/** Bytes of code by Blood package, from a build that kept its symbols. */
export function sizes(wasm) {
  let at = 8;
  const number = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = wasm[at++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
  };
  const text = () => {
    const length = number();
    return wasm.toString('utf8', at, (at += length));
  };
  const code = [];
  const names = new Map();
  let imported = 0;
  while (at < wasm.length) {
    const id = wasm[at++];
    const size = number();
    const end = at + size;
    if (id === 2) imported = WebAssembly.Module.imports(new WebAssembly.Module(wasm)).filter((i) => i.kind === 'function').length;
    if (id === 10) for (let n = number(); n > 0; n--) { const size = number(); code.push(size); at += size; }
    if (id === 0 && text() === 'name') {
      while (at < end) {
        const kind = wasm[at++];
        const stop = number() + at;
        if (kind === 1) for (let n = number(); n > 0; n--) names.set(number(), text());
        at = stop;
      }
    }
    at = end;
  }
  const total = new Map();
  code.forEach((size, i) => {
    const name = names.get(i + imported) ?? '';
    // `blood$bxr.geo_bxr.geo.face$<hash>` and `blood$std.hash.blake3_tag$<hash>`.
    const from = /^blood\$(?:(std)\.|(.+?)_\2\.)/.exec(name);
    const group = from?.[1] ?? from?.[2] ?? (name.startsWith('bxr_') ? 'exports' : 'runtime');
    total.set(group, (total.get(group) ?? 0) + size);
  });
  return [...total].sort((a, b) => b[1] - a[1]);
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

async function main(args) {
  const names = [];
  const options = {};
  let detail = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--jobs') options.jobs = Number(args[++i]);
    else if (args[i] === '--no-wasm-opt') options.optimize = false;
    else if (args[i] === '--publish') options.publish = true;
    else if (args[i] === '--sizes') detail = true;
    else if (args[i].startsWith('-')) return `Unknown option ${args[i]}. Options: --publish, --jobs <n>, --no-wasm-opt, --sizes.`;
    else names.push(args[i]);
  }
  if (options.jobs !== undefined && !(Number.isInteger(options.jobs) && options.jobs > 0)) return '--jobs takes a whole number above 0.';
  const all = experiences();
  const unknown = names.filter((n) => !APART.includes(n) && !all.includes(n) && !ownWorlds().includes(n));
  if (unknown.length) return `There is no demos/${unknown[0]}. Experiences: ${all.join(', ')}.`;
  const wanted = [...new Set([...(names.length ? names : all), MENU])];
  const wide = Math.max(...wanted.map((n) => n.length)) + (options.publish ? ', to change by hand'.length : 0);
  const results = await buildAll(wanted, {
    ...options,
    done(r) {
      if (!r.ok) return console.error(`${r.name} did not compile.\n\n${r.diagnostics}\n`);
      console.log(`${r.name.padEnd(wide)}  ${kb(r.bytes).padStart(9)}  ${kb(r.gzip).padStart(9)} gzipped${r.shrunk ? '  with wasm-opt' : ''}  ${r.ms} ms`);
    },
  });
  if (detail) {
    for (const name of wanted.filter((n) => results.some((r) => r.ok && r.name === n))) {
      const out = join(root, 'dist', `${name}.symbols.wasm`);
      if (!(await build(name, { ...options, out, symbols: true, optimize: false })).ok) continue;
      console.log(`\n${name}, code by package${options.publish ? ', before wasm-opt' : ''}`);
      for (const [from, size] of sizes(readFileSync(out))) console.log(`  ${from.padEnd(14)}${kb(size).padStart(9)}`);
      rmSync(out);
    }
  }
  return results.every((r) => r.ok) ? null : '';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Not awaited: apart.mjs, which a world of one's own needs, waits for this module to be done.
  main(process.argv.slice(2)).then((problem) => {
    if (problem) console.error(problem);
    if (problem !== null) process.exitCode = 1;
  });
}
