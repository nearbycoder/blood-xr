// Builds every experience in demos/ (or the ones named on the command line) to dist/<name>.wasm.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

export function toolEnv() {
  const env = { ...process.env };
  const extra = [
    join(homedir(), '.blood/bin'),
    '/opt/homebrew/opt/lld/bin',
    '/opt/homebrew/opt/lld@22/bin',
  ].filter(existsSync);
  env.PATH = [env.PATH, ...extra].join(':');
  return env;
}

export function build(name) {
  mkdirSync(join(root, 'dist'), { recursive: true });
  const out = join(root, 'dist', `${name}.wasm`);
  execFileSync(
    'blood',
    ['build', `demos/${name}`, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '-o', out],
    { cwd: root, env: toolEnv(), stdio: ['ignore', 'inherit', 'inherit'] },
  );
  return { out, bytes: statSync(out).size };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const named = process.argv.slice(2);
  const all = readdirSync(join(root, 'demos')).filter((d) => existsSync(join(root, 'demos', d, 'package.blood')));
  for (const name of named.length ? named : all) {
    try {
      console.log(`${name}: ${(build(name).bytes / 1024).toFixed(1)} KB`);
    } catch {
      // `blood` has already printed why.
      console.error(`${name}: build failed`);
      process.exitCode = 1;
    }
  }
}
