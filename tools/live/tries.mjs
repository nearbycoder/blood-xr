// Runs a world that has just been compiled for a moment, before anybody stands in it: whether it starts, and
// whether it gets through its first second on a page and in a headset. In a process of its own, because code that
// never comes back from a frame can only be stopped from outside.
//
//   node tools/live/tries.mjs world.wasm    says what went wrong, or nothing
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';
import { explain } from '../../host/edit/reload.js';
import { lower } from './agents/process.mjs';

/** A big world takes most of a second to start, and a busy computer several times that. */
const LONGEST = 30_000;
const FRAMES = 45;

/** Resolves to what is wrong with it, or ''. */
export function tries(file, { calm = false } = {}) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), file], { stdio: ['ignore', 'pipe', 'pipe'] });
    if (calm) lower(child.pid);
    let text = '', late = false;
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, LONGEST);
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { if (text.length < 4000) text += d; });
    child.on('error', (e) => { clearTimeout(timer); done(e.message); });
    child.on('close', (code) => { clearTimeout(timer); done(late ? 'It never got through its first frames.' : code === 0 ? '' : text.trim() || 'It stopped.'); });
  });
}

async function run(file) {
  let x;
  try {
    x = await Experience.load(readFileSync(file));
    for (let i = 0; i < FRAMES * 2; i++) {
      // Asked for each time: it is another one once the world has grown.
      const { input } = x;
      input[abi.IN_TIME] = (i + 1) / 72;
      input[abi.IN_DT] = 1 / 72;
      input[abi.IN_BEAT] = abi.NO_BEAT;
      input[abi.IN_MODE] = i < FRAMES ? abi.MODE_FLAT : abi.MODE_VR;
      input[abi.IN_HEAD + 1] = 1.6;
      input[abi.IN_HEAD + 6] = 1;
      x.frame();
    }
    return '';
  } catch (error) { return explain(x ?? { e: {} }, error); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const why = await run(process.argv[2]);
  if (why) { console.log(why); process.exitCode = 1; }
}
