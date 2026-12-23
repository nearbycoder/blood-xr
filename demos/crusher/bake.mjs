// node demos/crusher/bake.mjs after changing the stock wheel or engine.
// Let the same modeller that runs in the headset choose the curved edges and place all the copies.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root, toolEnv } from '../../tools/build.mjs';

const models = {
  WHEEL: { detail: 0.29, parts: { shoe: { use: 'wheel', r: 0.375, w: 0.25 } } },
  MOTOR: { detail: 0.2, parts: { salvage: { use: 'engine', cover: 'red paint', block: 'black paint' } } },
};
const work = mkdtempSync(join(tmpdir(), 'bxr-parts-'));
try {
  for (const file of ['engine', 'workspace.blood', 'package.lock']) cpSync(join(root, file), join(work, file), { recursive: true });
  const dir = join(work, 'demos/crusher');
  mkdirSync(dir, { recursive: true });
  cpSync(join(root, 'demos/crusher/package.blood'), join(dir, 'package.blood'));
  writeFileSync(join(dir, 'bake.blood'), `namespace crusher
@export("bxr_parts")
pub fn bxr_parts(which: u32, mut out: [u8]) -> u32 {
    let sources = [${Object.values(models).map(m => 'r##"' + JSON.stringify(m) + '"##').join(', ')}]
    let data = std.json.Value.parse(sources[which.to_u64()]) catch { std.json.Bad { .. } => std.json.Value.Null }
    let job = bxr.model.Job.new(data, [])
    job.run()
    let text = job.recipe()
    let bytes: [u8] = text
    for i in 0..bytes.len() { out[i] = bytes[i] }
    bytes.len().to_u32()
}`);
  const out = join(work, 'parts.wasm');
  execFileSync('blood', ['build', 'demos/crusher', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '-o', out],
    { cwd: work, env: toolEnv(), stdio: 'inherit' });
  const { instance: { exports: e } } = await WebAssembly.instantiate(readFileSync(out), {});
  const capacity = 1024 * 1024;
  const at = e.blood_alloc(capacity, 16);
  let output = '// Made by node demos/crusher/bake.mjs from the stock parts.\nnamespace crusher\n';
  for (const [i, name] of Object.keys(models).entries()) {
    const size = e.bxr_parts(i, at, capacity);
    const text = new TextDecoder().decode(new Uint8Array(e.memory.buffer, at, size));
    // Ten micrometres are well below the finest bevel in these two models.
    const rows = JSON.parse(text, (_, v) => typeof v === 'number' ? +v.toFixed(5) : v);
    for (const [, , spec] of rows) {
      for (const k of ['look', 'at', 'turn', 'axis', 'mirror', 'copies', 'around', 'scale']) delete spec[k];
    }
    output += '\nconst ' + name + ': str = r##"[\n' + rows.map(row => JSON.stringify(row)).join(',\n') + '\n]"##\n';
  }
  writeFileSync(join(root, 'demos/crusher/parts.blood'), output);
} finally {
  rmSync(work, { recursive: true, force: true });
}
