// Stands in for uv: makes an "environment" whose Python is the stand-in for tools/live/speak.py.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [, , , ...args] = process.argv;
const folder = process.env.FAKE_FOLDER;
appendFileSync(join(folder, 'log.jsonl'), `${JSON.stringify({ app: 'uv', args })}\n`);
const set = existsSync(join(folder, 'set.json')) ? JSON.parse(readFileSync(join(folder, 'set.json'), 'utf8')) : {};
if (set.uv === 'fails') { console.error('error: no internet'); process.exit(1); }
if (args[0] === 'venv') {
  const bin = join(args.at(-1), 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'python'), `#!/bin/sh\nexec '${process.execPath}' '${fileURLToPath(new URL('./speak.mjs', import.meta.url))}' "$@"\n`);
  chmodSync(join(bin, 'python'), 0o755);
}
