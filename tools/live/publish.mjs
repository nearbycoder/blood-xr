// Builds an experience for publishing: the same code without its live-editing exports, which
// would otherwise be most of the download. `node tools/live/publish.mjs hello [out.wasm]`
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { folderOf, MENU, toolEnv } from '../build.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** Drops every line between `//+live` and `//-live`. */
export function withoutLive(source) {
  let live = false;
  const kept = [];
  for (const line of source.split('\n')) {
    const mark = line.trim();
    if (mark === '//+live' || mark === '//-live') {
      if (live === (mark === '//+live')) throw new Error(`exports.blood has ${mark} out of place.`);
      live = !live;
    } else if (!live) kept.push(line);
  }
  if (live) throw new Error('exports.blood has //+live without //-live.');
  return kept.join('\n');
}

/** `symbols` keeps function names, for looking into what the bytes are. */
export function publish(name, out = join(root, 'dist', `${name}.publish.wasm`), { symbols = false } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'bxr-publish-'));
  try {
    const folder = folderOf(name);
    for (const file of ['engine', 'package.lock', ...(name === MENU ? [] : [folder])]) cpSync(join(root, file), join(work, file), { recursive: true });
    writeFileSync(join(work, 'workspace.blood'), readFileSync(join(root, 'workspace.blood')));
    const exports = join(work, folder, 'exports.blood');
    writeFileSync(exports, withoutLive(readFileSync(exports, 'utf8')));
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
  const symbols = process.argv.includes('--symbols');
  const [name, out] = process.argv.slice(2).filter((a) => a !== '--symbols');
  if (!name) {
    console.error('usage: node tools/live/publish.mjs <experience> [out.wasm] [--symbols]');
    process.exit(2);
  }
  console.log(`${name}: ${(publish(name, out, { symbols }).bytes / 1024).toFixed(1)} KB`);
}
