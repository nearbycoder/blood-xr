// The five voices with the real model, where this computer has it. Nothing is downloaded for this but
// what uv may lack.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { wav } from '../../host/live/voice.js';
import { Speaker } from '../../tools/live/speaker.mjs';
import { Voice } from '../../tools/live/voice.mjs';
import { VOICES } from '../../tools/live/voices.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const cache = process.env.HF_HUB_CACHE ?? join(process.env.HF_HOME ?? join(homedir(), '.cache/huggingface'), 'hub');
const revision = /^REVISION = "(\w+)"/m.exec(readFileSync(here('../../tools/live/speak.py'), 'utf8'))[1];
const model = join(cache, 'models--neuphonic--neutts-mini-1/snapshots', revision, 'neutts-backbone-q8_0.gguf');
const skip = !Speaker.possible ? 'uv is not on this computer' : !existsSync(model) && 'the voice model is not on this computer';

test('the real voices speak, soon and clearly', { skip, timeout: 120_000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'bxr-model-'));
  process.env.HF_HUB_OFFLINE = '1';
  const voice = new Voice(home);
  t.after(() => { voice.close(); rmSync(home, { recursive: true, force: true }); });
  voice.start();
  assert.equal(await voice.speaker.ready(90_000), true, voice.speaker.why);
  const python = globSync(join(home, 'speak-*/bin/python'))[0] ?? join(home, readdirSync(home).find((f) => f.startsWith('speak-')), 'Scripts/python.exe');
  assert.match(execFileSync(python, [here('./live-model.py'), here('../../tools/live')], { encoding: 'utf8' }), /sound/);

  const text = 'The lamp is on the left of the door now, and it is twice as bright.';
  for (const { id } of VOICES) {
    const began = performance.now();
    let first = 0;
    const parts = [];
    for await (const piece of voice.speak(text, { voice: id, only: true })) { first ||= performance.now() - began; parts.push(piece); }
    const all = performance.now() - began, sound = Buffer.concat(parts);
    const seconds = sound.length / 48_000;
    assert.ok(seconds > 2.5 && seconds < 9, `${id} took ${seconds} s to say it`);
    assert.ok(first < all, 'it is heard before it is whole');
    const samples = Float32Array.from({ length: sound.length / 2 }, (_, i) => sound.readInt16LE(i * 2) / 32768);
    const level = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
    assert.ok(level > 0.03 && level < 0.3, `${id} is at ${level}`);
    if (!voice.available) continue;
    // The recogniser takes 16,000 samples a second or whatever else the file says it has.
    const heard = (await voice.hear(Buffer.from(wav(samples, 24_000)), 'en-US')).toLowerCase();
    const words = text.toLowerCase().match(/[a-z]+/g);
    const found = words.filter((w) => heard.includes(w)).length / words.length;
    assert.ok(found > 0.8, `${id} was heard as "${heard}"`);
  }
});
