// In place of tools/live/browse/shape.py and its model: everything is an egg, taller than it is wide. The
// first argument is a folder, whose file `mood` can say "dies" or "odd".
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pear } from './site.mjs';

const mood = () => { const f = join(process.argv[2], 'mood'); return existsSync(f) ? readFileSync(f, 'utf8') : ''; };
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (mood() === 'dies') { process.stderr.write('out of memory\n'); process.exit(1); }
  if (m.do === 'solid') {
    readFileSync(m.picture);
    const { n } = m, block = new Float32Array(n ** 3), mid = (n - 1) / 2;
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++) for (let z = 0; z < n; z++) block[i++] = n * 0.3 - Math.hypot((x - mid) * 1.5, y - mid, (z - mid) * 1.5);
    writeFileSync(m.to, block);
    return say({ id: m.id, ok: true });
  }
  if (readFileSync(m.places).length !== m.size ** 2 * 12) return say({ id: m.id, ok: false, error: 'the places are cut short' });
  writeFileSync(m.to, pear(300));
  say({ id: m.id, ok: true, alike: mood() === 'odd' ? 0.2 : 0.9 });
});
say({ ready: true });
