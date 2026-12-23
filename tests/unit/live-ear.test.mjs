// What is read aloud of an answer that was written to be read.
import assert from 'node:assert/strict';
import test from 'node:test';
import { forEar, pieces, plain, sentences } from '../../host/live/ear.js';

const says = (cases) => { for (const [written, spoken] of cases) assert.equal(forEar(written), spoken, written); };

test('files are called by what they are to the person', () => says([
  ['I edited `demos/pony/game.blood` and the pony is **twice** as big.', "I edited the pony's code and the pony is twice as big."],
  ['I changed the file demos/pony/game.blood:42.', "I changed the pony's code."],
  ['See the `demos/night_watch/index.html` file.', "See the night watch's page."],
  ['The engine/live/panel.blood file changed.', "The engine's code changed."],
  ['I read host/live/voice.js and /Users/me/x/y/z.', 'I read the voice code and the z files.'],
  ['This and/or that, 24/7, at 3 m/s.', 'This and/or that, 24/7, at 3 meters a second.'],
]));

test('code, addresses and names in code become words', () => says([
  ['`MATF_TUBE` is on and `spawnRate` is 2.', 'MATF tube is on and spawn rate is 2.'],
  ['MAX_ENEMIES and OUT_DRAWS went up.', 'max enemies and out draws went up.'],
  ['Read https://github.com/x/y/blob/main/a.js?b=1#c, or [the guide](https://a.b/c).', 'Read a link, or the guide.'],
  ['I used `w.set_name(e, "lamp")` there.', 'I used set name there.'],
  ['The lamp is #ff0000 now.', 'The lamp is red now.'],
  ['Fixed in 3fa9c1b2e, for the cube (12v3).', 'Fixed in, for the cube.'],
  ['Run `node tools/live/serve.mjs --wifi`.', 'Run a command. The rest is on the page.'],
  ['It is `if (a) { b = [c] }`.', 'It is some code. The rest is on the page.'],
]));

test('Markdown is not read out', () => says([
  ['## Done\n\n- The lamp is *red*\n- The door is __open__\n1. Go in', 'Done. The lamp is red. The door is open. Go in.'],
  ['Here it is:\n\n```blood\npub fn x() {}\n```\nTry it.', 'Here it is: Try it. The rest is on the page.'],
  ['Here it is:\n```\nnever closed', 'Here it is. The rest is on the page.'],
  ['```\nonly code\n```', 'The answer is on the page.'],
  ['| a | b |\n|---|---|\n| 1 | 2 |\n\nTwo columns.', 'Two columns. The rest is on the page.'],
  ['Great ✅ — it <b>works</b>.', 'Great, it works.'],
  ['', 'The answer is on the page.'],
]));

test('numbers and units are said the way people say them', () => says([
  ['72 fps, ~13.888889 ms a frame.', '72 frames a second, about 13.89 milliseconds a frame.'],
  ['It moved -2 m, from 0.5 → 1.', 'It moved minus 2 meters, from 0.5 to 1.'],
  ['1 m wide, 10-20 ms, x = 5, 2 * 3.', '1 meter wide, 10 to 20 milliseconds, x is 5, 2 times 3.'],
  ['Version 0.0.19 costs $5.', 'Version 0.0.19 costs $5.'],
]));

test('a long answer is cut after a few sentences, and says so', () => {
  const long = Array.from({ length: 9 }, (_, i) => `This is sentence number ${i}.`).join(' ');
  assert.equal(forEar(long, 'panel'), 'This is sentence number 0. This is sentence number 1. This is sentence number 2. This is sentence number 3. The rest is on the panel.');
  const endless = forEar('word '.repeat(900));
  assert.ok(endless.length < 360, String(endless.length));
  assert.match(endless, /word\. The rest is on the page\.$/);
  assert.equal(plain('Short.').whole, true);
});

test('pieces keep every word, and none is too long', () => {
  assert.deepEqual(sentences('One, e.g. this. Two! "Three?" 4 is next. 一。二。'), ['One, e.g. this.', 'Two!', '"Three?"', '4 is next.', '一。', '二。']);
  const text = `${'a long clause, '.repeat(40)}and ${'x'.repeat(500)} the end. Then more.`;
  const all = pieces(text, 100);
  assert.ok(all.every((p) => p.length <= 100));
  assert.equal(all.join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
});
