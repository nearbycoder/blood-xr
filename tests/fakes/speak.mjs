// Stands in for tools/live/speak.py: the same messages, and a hum of its own for each voice. What it does
// wrong comes from set.json: `speak` is "access", "falls" (always), or "falls once" (in the first answer).
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const folder = process.env.FAKE_FOLDER;
const set = existsSync(join(folder, 'set.json')) ? JSON.parse(readFileSync(join(folder, 'set.json'), 'utf8')) : {};
const log = (what) => appendFileSync(join(folder, 'log.jsonl'), `${JSON.stringify({ app: 'speak', ...what })}\n`);
const send = (message, sound) => { process.stdout.write(`${JSON.stringify(message)}\n`); if (sound) process.stdout.write(sound); };
log({ started: process.argv.slice(2), telemetry: process.env.NEUTTS_TELEMETRY, pid: process.pid });

const voices = JSON.parse(readFileSync(process.argv.at(-1), 'utf8')).map((v) => v.id);
if (set.speak === 'access') { send({ state: 'failed', kind: 'access', text: 'no' }); process.exit(); }
if (set.speak === 'falls') { console.error('it fell'); process.exit(3); }
send({ state: 'preparing', text: 'Downloading the stand-in.' });
send({ state: 'ready' });

/** A tenth of a second for each letter, in pieces of an odd size. */
function* hum({ voice, sentences }) {
  const step = (2 * Math.PI * (200 + 100 * voices.indexOf(voice))) / 24_000;
  let n = 0;
  for (const s of sentences) {
    for (let left = s.length * 480; left > 0; left -= 1111) {
      const piece = Buffer.alloc(2 * Math.min(left, 1111));
      for (let i = 0; i < piece.length; i += 2) piece.writeInt16LE(Math.round(8000 * Math.sin(step * n++)), i);
      yield piece;
    }
  }
}

const jobs = new Map();
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  log({ got: m });
  if (m.stop) { if (jobs.delete(m.stop)) send({ id: m.stop, done: true }); return; }
  jobs.set(m.id, hum(m));
}).on('close', () => process.exit());

// Slowly enough that a test can stop it half-way, and still ten times as fast as speech.
setInterval(() => {
  for (const [id, sound] of jobs) {
    const { value, done } = sound.next();
    if (value) send({ id, bytes: value.length }, value);
    if (set.speak === 'falls once' && !existsSync(join(folder, 'fell'))) { writeFileSync(join(folder, 'fell'), ''); process.exit(9); }
    if (done) { jobs.delete(id); send({ id, done: true }); }
  }
}, 4);
