// The voices there are, and who chose which.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseArgs } from '../../tools/live/mcp.mjs';
import { Choices, DEFAULT, LIST, VOICES } from '../../tools/live/voices.mjs';

test('there are five voices, each with a name of its own', () => {
  assert.equal(VOICES.length, 5);
  assert.equal(new Set(VOICES.flatMap((v) => [v.speaker, v.id])).size, 10);
  for (const v of VOICES) assert.ok(v.name.toLowerCase() === v.id && v.hello.includes(v.name) && v.about, v.id);
  assert.deepEqual(Object.keys(LIST[0]), ['id', 'name', 'about'], 'pages learn nothing more');
});

test('a choice is remembered for its device, and only what is valid', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'bxr-voice-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const first = new Choices(home);
  assert.deepEqual(first.of('a'), { voice: DEFAULT, speed: 1, muted: false });
  first.set('a', { voice: 'marrow', speed: 1.25 });
  first.set('b', { muted: true });
  assert.deepEqual(first.set('a', { voice: '../x', speed: 99, muted: 'yes' }), { voice: 'marrow', speed: 1.25, muted: false });
  assert.equal(statSync(join(home, 'voice.json')).mode & 0o777, 0o600);
  assert.equal(new Choices(home).of('a').voice, 'marrow');
  // --voice is for everyone, until they choose again.
  const told = new Choices(home, 'graves');
  assert.deepEqual([told.of('a'), told.of('b').muted, told.of('new').voice], [{ voice: 'graves', speed: 1.25, muted: false }, true, 'graves']);
  told.set('a', { voice: 'droplet' });
  assert.equal(new Choices(home).of('a').voice, 'droplet');
  for (let i = 0; i < 80; i++) told.set(`device ${i}`, { speed: 1.5 });
  assert.equal(told.of('a').voice, 'graves', 'the longest unused are forgotten');
});

test('--voice takes a name, and lists them when it is wrong', () => {
  assert.equal(parseArgs(['--voice', 'Marrow']).voice, 'marrow');
  assert.equal(parseArgs(['--wifi', '--voice', 'droplet']).voice, 'droplet');
  assert.throws(() => parseArgs(['--voice', 'bob']), /scarlet, graves, countess, marrow, droplet/);
  assert.throws(() => parseArgs(['--voice']), /one of/);
});
