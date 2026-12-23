// A copy of the repository that a test may write in, with a new experience from each template.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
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
  for (const part of ['engine', 'demos/hello', 'host', 'tools', 'assets', 'templates', 'docs', 'package.json', 'package.lock', 'workspace.blood']) {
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
