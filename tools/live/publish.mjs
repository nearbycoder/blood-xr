// Builds an experience for publishing: the same code without its live-editing exports, which
// would otherwise be most of the download. `node tools/live/publish.mjs hello [out.wasm]`
// With --edit it is the build that takes over when somebody changes things by hand: everything but
// what only an agent uses.
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspaceWith } from '../apart.mjs';
import { folderOf, MENU, OWN, toolEnv } from '../build.mjs';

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

/** `symbols` keeps function names, for looking into what the bytes are. */
export function publish(name, out = join(root, 'dist', `${name}.publish.wasm`), { symbols = false, edit = false } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'bxr-publish-'));
  try {
    const folder = folderOf(name);
    for (const file of ['engine', 'package.lock', ...(name === MENU ? [] : [folder])]) cpSync(join(root, file), join(work, file), { recursive: true });
    writeFileSync(join(work, 'workspace.blood'), folder.startsWith(`${OWN}/`) ? workspaceWith(root, folder) : readFileSync(join(root, 'workspace.blood')));
    const exports = join(work, folder, 'exports.blood');
    writeFileSync(exports, (edit ? withoutAgent : withoutLive)(readFileSync(exports, 'utf8')));
    for (const file of globSync(['engine/live/*.blood', `${folder}/*.blood`], { cwd: work })) {
      const path = join(work, file);
      const source = readFileSync(path, 'utf8');
      if (source.includes('//+agent')) writeFileSync(path, withoutAgent(source));
    }
    mkdirSync(join(root, 'dist'), { recursive: true });
    execFileSync('blood', ['build', folder, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', ...(symbols ? ['--symbols'] : []), '-o', resolve(out)], {
      cwd: work, env: toolEnv(), stdio: ['ignore', 'inherit', 'inherit'],
    });
    return { out, bytes: statSync(out).size };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [symbols, edit] = ['--symbols', '--edit'].map((flag) => process.argv.includes(flag));
  const [name, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!name) {
    console.error('usage: node tools/live/publish.mjs <experience> [out.wasm] [--edit] [--symbols]');
    process.exit(2);
  }
  console.log(`${name}: ${(publish(name, out, { symbols, edit }).bytes / 1024).toFixed(1)} KB`);
}
