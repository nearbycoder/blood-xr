// Builds fixtures/portal, an experience whose right trigger follows a link and whose menu button traps.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toolEnv } from '../../tools/build.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

export function buildPortal() {
  const out = `${root}dist/portal.wasm`;
  const folder = `${root}fixtures/portal/`;
  const newest = Math.max(...readdirSync(folder).map((file) => statSync(folder + file).mtimeMs));
  if (existsSync(out) && statSync(out).mtimeMs > newest) return;
  mkdirSync(`${root}dist`, { recursive: true });
  // Test files run at the same time, and one must not read what another is writing.
  const mine = `${out}.${process.pid}.tmp`;
  execFileSync('blood', ['build', 'fixtures/portal', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '-o', mine], {
    cwd: root, env: toolEnv(), stdio: ['ignore', 'ignore', 'inherit'],
  });
  renameSync(mine, out);
}
