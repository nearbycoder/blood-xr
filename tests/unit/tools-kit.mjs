// A copy of the repository that a test may write in, with a new experience from each template.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toolEnv } from '../../tools/build.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const env = { ...toolEnv(), NO_COLOR: '1' };

/** Why these tests can't run here, or false. */
export const lacking = ['blood', 'wasm-ld'].find((c) => spawnSync(c, ['--version'], { env, stdio: 'ignore' }).error) ?? false;

export function copy(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bxr-tools-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const part of ['engine', 'demos/hello', 'host', 'tools', 'assets', 'templates', 'docs', 'site/worlds.json', 'package.json', 'package.lock', 'workspace.blood']) {
    cpSync(join(root, part), join(dir, part), { recursive: true });
  }
  // The lock names every member, and this copy has fewer.
  run(dir, 'blood', 'pkg', 'lock');
  return dir;
}

/** Runs a command in the copy: `{ code, text }`. */
export function run(dir, command, ...args) {
  const r = spawnSync(command === 'node' ? process.execPath : command, args, { cwd: dir, env, encoding: 'utf8' });
  return { code: r.status, text: `${r.stdout}${r.stderr}` };
}

/**
 * Does what docs/GUIDE.md says, in a copy, and calls `step` at the end of each section with code.
 *
 * A word after ```blood says what a snippet is: `file=` a whole file, `below=` lines to put under
 * that one, `old` and `new` a line and what replaces it, `item` a function that replaces the one
 * with its name. The rest is in game.blood, and each place has to be there exactly once.
 */
export function followGuide(dir, step = () => {}) {
  const guide = readFileSync(join(dir, 'docs/GUIDE.md'), 'utf8');
  const made = run(dir, 'node', 'tools/new.mjs', 'basket', '--template', 'empty');
  if (made.code) throw new Error(made.text);
  const game = join(dir, 'demos/basket/game.blood');
  const put = (old, next) => {
    const source = readFileSync(game, 'utf8');
    if (source.split(old).length !== 2) throw new Error(`game.blood should have this once:\n${old}`);
    writeFileSync(game, source.replace(old, () => next));
  };
  for (const section of guide.split(/^## /m).slice(1)) {
    let old;
    const snippets = [...section.matchAll(/^```blood(?: (\w+)(?:="?([^"\n]*)"?)?)?\n([^]*?)^```$/gm)];
    for (const [, kind, where, code] of snippets) {
      if (kind === 'file') writeFileSync(join(dir, 'demos/basket', where), code);
      else if (kind === 'below') put(`${where}\n`, `${where}\n${code}`);
      else if (kind === 'old') old = code;
      else if (kind === 'new') put(old, code);
      else if (kind === 'item') {
        const first = code.split('\n').find((l) => !l.startsWith('///'));
        const source = readFileSync(game, 'utf8');
        const from = source.indexOf(first);
        if (from < 0) throw new Error(`game.blood has no\n${first}`);
        // An item ends at the first brace in the first column.
        put(source.slice(from, source.indexOf('\n}\n', from) + 3), code.slice(code.indexOf(first)));
      } else throw new Error(`The guide has a snippet of an unknown kind: ${kind}`);
    }
    if (snippets.length) step(section.split('\n')[0]);
  }
}
