// What people say to change the voice, and what only sounds like it.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from '../../host/live/quick.js';
import { modelWish } from '../../tools/live/agents/models.mjs';
import { parseArgs } from '../../tools/live/mcp.mjs';
import { Choices, DEFAULT, LIST, VOICES, wish } from '../../tools/live/voices.mjs';

test('there are five voices, each with a name of its own', () => {
  assert.equal(VOICES.length, 5);
  const words = VOICES.flatMap((v) => v.words);
  assert.equal(new Set(words).size, words.length, 'no word means two of them');
  for (const v of VOICES) assert.ok(v.words.includes(v.id) && v.hello.includes(v.name) && v.about, v.id);
  assert.deepEqual(Object.keys(LIST[0]), ['id', 'name', 'about'], 'pages learn nothing more');
});

test('a wish about the voice is understood', () => {
  const cases = {
    scarlet: ['Change your voice to Scarlet.', 'change the voice to Scarlett', 'Please use the normal voice.', 'speak like Scarlet'],
    graves: ['Change your voice to graves.', "Use the grave's voice.", 'Could you switch to the calm voice, please?', 'Talk like Graves.', 'Graves voice'],
    countess: ['Use the Countess voice.', 'Can you speak in the vampire voice?', 'I want the countess voice now'],
    marrow: ['Use the deep voice.', 'Change your voice to morrow.', 'Make your voice deeper.', 'Try the monster voice', 'the deep voice'],
    droplet: ['Hey, use the tiny voice please.', 'Change to the droplet voice.', 'Set your voice to Droplet'],
  };
  for (const [voice, all] of Object.entries(cases)) for (const text of all) assert.deepEqual(wish(text), { voice }, text);
  for (const text of ['Next voice.', 'Use another voice.', 'Change your voice.', 'Try a different voice, please.']) assert.deepEqual(wish(text), { step: 1 }, text);
  for (const text of ['Previous voice.', 'Go back to the old voice.']) assert.deepEqual(wish(text), { step: -1 }, text);
  for (const text of ['Speak faster.', 'Can you talk a bit faster?', "You're speaking too slowly."]) assert.deepEqual(wish(text), { speed: 1 }, text);
  for (const text of ['Speak more slowly, please.', 'You are talking too fast.']) assert.deepEqual(wish(text), { speed: -1 }, text);
  assert.deepEqual(wish('Speak normally.'), { speed: 0 });
  for (const text of ["Don't speak.", 'Stop talking, please.', "Don't read your answers aloud.", 'Be quiet.']) assert.deepEqual(wish(text), { muted: true }, text);
  for (const text of ['Speak again.', 'You can talk now.', 'Read your answers aloud.', 'Unmute yourself.']) assert.deepEqual(wish(text), { muted: false }, text);
  for (const text of ['What voices do you have?', 'Which voices are there?', 'List your voices.']) assert.deepEqual(wish(text), { list: true }, text);
  assert.deepEqual(wish('Change your voice to Dracula.'), { unknown: 'dracula' });
});

test('what is about the world goes to the agent', () => {
  for (const text of [
    'Change the voice of the pony.', 'Use the deep voice for the troll.', 'Give the pony a deep voice.', 'Make the monster louder.', 'Change this to scarlet.', 'Change to scarlet.', 'Make it scarlet.',
    'Add a voice to the door.', 'Make the river slow down.', 'Slow down.', 'Go faster.', 'Make it faster.', 'Stop.', 'Stop the music.', 'Make the graves deeper.', 'Dig a grave.', 'Mute the music.',
    'Add a droplet of blood.', 'The voice is too quiet.', 'Turn off the light.', 'Turn the voice acting off in the game.', 'Next song.', 'Next.', 'Change it back.', 'Use the deep water.', 'When I speak, open the door.',
    'Make your voice louder.', 'Change your voice to something much scarier than that.', 'Which voice should the ghost have?', 'Make the ghost speak faster.', 'Let the crowd stop talking when I come in.', 'Can you speak French?', 'Undo.', 'Yes.', '',
  ]) assert.equal(wish(text), null, text);
});

test('one wish is not also another', () => {
  const using = { models: [{ id: 'opus', name: 'Opus 5', efforts: ['low', 'high'] }], model: 'opus', effort: '' };
  for (const text of ['Use the deep voice.', 'Next voice.', 'Change your voice to Scarlet.', 'Speak faster.', 'Be quiet.']) {
    assert.equal(parse(text, () => null), null, text);
    assert.ok(!modelWish(text, using), text);
  }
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
  assert.equal(parseArgs(['--wifi', '--voice', 'deep']).voice, 'marrow');
  assert.throws(() => parseArgs(['--voice', 'bob']), /scarlet, graves, countess, marrow, droplet/);
  assert.throws(() => parseArgs(['--voice']), /one of/);
});
