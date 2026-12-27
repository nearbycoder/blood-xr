// Builds an experience for publishing: the same code without its live-editing exports, which
// would otherwise be most of the download. `node tools/live/publish.mjs hello [out.wasm]`
// With --edit it is the build that takes over when somebody changes things by hand: everything but
// what only an agent uses.
//
//   --symbols             keep the functions' names, and print the largest and what each package takes
//   --against old.wasm    print what grew and shrank since another build with names, and nothing else changes
//
// Names take 3 to 4% more. The size that is printed with them is without, so it can be held against a limit.
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { HERE, workspaceWith } from '../apart.mjs';
import { folderOf, MENU, OWN, toolEnv } from '../build.mjs';
import { byFunction, byPackage, changed, contents, strays } from '../wasm.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** Drops the parts of a Blood file between `//+name` and `//-name`, for each of `names`. Marks of parts that stay go too. */
function without(source, names) {
  const open = [];
  const kept = [];
  for (const line of source.split('\n')) {
    const [, way, name] = /^\s*\/\/([+-])(live|agent)\s*$/.exec(line) ?? [];
    if (!way) {
      if (!open.some((n) => names.includes(n))) kept.push(line);
    } else if (way === '+' ? open.includes(name) : open.pop() !== name) {
      throw new Error(`A file has ${line.trim()} out of place.`);
    } else if (way === '+') open.push(name);
  }
  if (open.length) throw new Error(`A file has //+${open[0]} without //-${open[0]}.`);
  return kept.join('\n');
}

/** What visitors download first: it can be played, and nothing in it can be changed. */
export const withoutLive = (source) => without(source, ['live', 'agent']);

/** What takes its place when somebody changes things by hand. */
export const withoutAgent = (source) => without(source, ['agent']);

// Only tests play with the stage, so it stays out: the package, whatever depends on it and the files that mention it.
// Its folder alone, used by nobody, had the compiler inline otherwise, and cost Graveshift 3 KB.
const STAGE = 'bxr.stage';
/** What a package needs, without the stage. */
export const withoutStage = (packages) => packages.split('\n').filter((line) => !line.includes(`name: "${STAGE}"`)).join('\n');

/** `symbols` keeps function names, for looking into what the bytes are. */
export function publish(name, out = join(root, 'dist', `${name}.publish.wasm`), { symbols = false, edit = false } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'bxr-publish-'));
  try {
    const folder = folderOf(name);
    for (const file of ['engine', 'package.lock', ...(name === MENU ? [] : [folder])]) cpSync(join(root, file), join(work, file), { recursive: true, filter: (from) => from !== join(root, 'engine/stage') });
    writeFileSync(join(work, 'workspace.blood'), folder.startsWith(`${OWN}/`) ? workspaceWith(root, folder) : readFileSync(join(root, 'workspace.blood')));
    for (const [files, cut] of [[`${folder}/*.blood`, edit ? withoutAgent : withoutLive], ['engine/live/*.blood', withoutAgent]]) {
      for (const file of globSync(files, { cwd: work })) {
        const path = join(work, file);
        const source = readFileSync(path, 'utf8');
        if (file.endsWith('/package.blood')) { writeFileSync(path, withoutStage(source)); continue; }
        if (source.includes(`${STAGE}.`)) { rmSync(path); continue; }
        if (/\/\/\+(live|agent)/.test(source)) writeFileSync(path, cut(source));
      }
    }
    mkdirSync(join(root, 'dist'), { recursive: true });
    execFileSync('blood', ['build', folder, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', ...(symbols ? ['--symbols'] : []), ...HERE, '-o', resolve(out)], {
      cwd: work, env: toolEnv(), stdio: ['ignore', 'inherit', 'inherit'],
    });
    return { out, bytes: statSync(out).size };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
/** Rows of numbers and a name, the numbers right-aligned. */
const table = (rows) => rows.map(([name, ...numbers]) => `${numbers.map((n) => n.padStart(11)).join('')}  ${name.slice(0, 100)}`).join('\n');

/** What the bytes of a build with names are, as text. */
export function describe(wasm) {
  const { data } = contents(wasm);
  return `The twenty largest functions:\n${table(byFunction(wasm).slice(0, 20).map(([name, n]) => [name, kb(n)]))}

By package:\n${table([...byPackage(wasm), ['(data: text, tables and sounds)', data]].sort((a, b) => b[1] - a[1]).map(([name, n]) => [name, kb(n)]))}`;
}

/** What grew and what shrank from one build with names to another, as text. */
export function compare(before, after, most = 30) {
  const signed = (n) => `${n > 0 ? '+' : '-'}${kb(Math.abs(n))}`;
  const [a, b] = [before, after].map(contents);
  if (![a, b].every((c) => c.names)) return 'Both have to be builds with names in them: --symbols.';
  const rows = (of) => changed(of(before), of(after)).map(([name, x, y]) => [name, signed(y - x), kb(x), kb(y)]);
  const some = rows(byFunction);
  const total = after.length - b.names - before.length + a.names;
  if (!some.length && a.data === b.data) return 'Nothing changed.';
  return `Since then, ${total ? signed(total) : 'no change'} in all, of which ${a.data === b.data ? 'none' : signed(b.data - a.data)} is data.\n
By function:\n${table(some.slice(0, most))}${some.length > most ? `\n${''.padStart(35)}and ${some.length - most} more` : ''}\n\nBy package:\n${table(rows(byPackage))}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: { symbols, edit, against }, positionals: [name, out] } = parseArgs({
    allowPositionals: true, options: { symbols: { type: 'boolean' }, edit: { type: 'boolean' }, against: { type: 'string' } },
  });
  if (!name) {
    console.error('usage: node tools/live/publish.mjs <experience> [out.wasm] [--edit] [--symbols] [--against old.wasm]');
    process.exit(2);
  }
  // Read first: it may be the file that is about to be written.
  const old = against && readFileSync(against);
  const { out: file, bytes } = publish(name, out, { symbols: symbols || Boolean(against), edit });
  if (!symbols && !against) console.log(`${name}: ${kb(bytes)}`);
  else {
    const wasm = readFileSync(file);
    const { names } = contents(wasm);
    console.log(`${name}: ${kb(bytes - names)}, and ${kb(names)} of names\n\n${symbols || !old ? describe(wasm) : ''}${old ? `${symbols ? '\n\n' : ''}${compare(old, wasm)}` : ''}`);
    if (!edit) for (const said of strays(wasm)) console.warn(`\n! ${said}`);
  }
}
