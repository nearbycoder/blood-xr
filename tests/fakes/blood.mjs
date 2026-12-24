// Stands in for the compiler: anything compiles unless it says BROKEN, and the build changes with the code.
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { getPriority } from 'node:os';
import { dirname, join } from 'node:path';

const [, , , command, folder, ...rest] = process.argv;
appendFileSync(join(process.env.FAKE_FOLDER, 'builds.jsonl'), `${JSON.stringify({ command, folder, cwd: process.cwd(), nice: getPriority() })}\n`);
const files = readdirSync(folder).filter((f) => f.endsWith('.blood')).sort().map((f) => [f, readFileSync(join(folder, f), 'utf8')]);
const bad = files.find(([, text]) => text.includes('BROKEN'));
if (bad) { console.error(`${folder}/${bad[0]}:1:1\n  unknown name: BROKEN`); process.exit(1); }
const out = rest[rest.indexOf('-o') + 1], code = createHash('sha256').update(JSON.stringify(files)).digest();
mkdirSync(dirname(out), { recursive: true });
// A world of somebody's own is run for a moment before it counts as built, so that has to be one that runs.
if (folder.startsWith('worlds/')) copyFileSync(join(import.meta.dirname, '../../dist/hello.wasm'), out);
else writeFileSync(out, Buffer.concat([Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 1, code.length]), code]));
