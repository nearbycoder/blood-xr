// Builds the experiences in fixtures/. `portal`'s right trigger follows a link and its menu button traps;
// `moves` is a hall to get about in.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toolEnv } from '../../tools/build.mjs';
import { publish } from '../../tools/live/publish.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

export const buildPortal = () => buildFixture('portal');

/** Builds fixtures/<name> to dist/<name>.wasm when its own files or the engine's are newer. */
export function buildFixture(name) {
  const out = `${root}dist/${name}.wasm`;
  const folder = `${root}fixtures/${name}/`;
  const sources = [folder, `${root}engine/`].flatMap((at) => readdirSync(at, { recursive: true }).map((file) => at + file));
  const newest = Math.max(...sources.map((file) => statSync(file).mtimeMs));
  if (existsSync(out) && statSync(out).mtimeMs > newest) return;
  mkdirSync(`${root}dist`, { recursive: true });
  // Test files run at the same time, and one must not read what another is writing.
  const mine = `${out}.${process.pid}.tmp`;
  for (;;) {
    try {
      execFileSync('blood', ['build', `fixtures/${name}`, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '-o', mine], {
        cwd: root, env: toolEnv(), stdio: ['ignore', 'ignore', 'pipe'],
      });
      break;
    } catch (error) {
      // Blood stops a build when another process starts the same one. That one may be done by now.
      if (!String(error.stderr).includes('superseded')) throw error;
      if (existsSync(out) && statSync(out).mtimeMs > newest) return;
    }
  }
  renameSync(mine, out);
}

/** Builds hello as it is published, without live editing, to dist/hello.publish.wasm. */
export function buildPublished() {
  const out = `${root}dist/hello.publish.wasm`;
  const newest = statSync(`${root}dist/hello.wasm`).mtimeMs;
  if (existsSync(out) && statSync(out).mtimeMs > newest) return;
  const mine = `${out}.${process.pid}.tmp`;
  publish('hello', mine);
  renameSync(mine, out);
}
