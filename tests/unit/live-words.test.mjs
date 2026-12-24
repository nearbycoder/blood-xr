// What the companion panel says, and the buttons it makes from an experience's tools.
import assert from 'node:assert/strict';
import test from 'node:test';
import { calls, colour, summary } from '../../host/live/changes.js';
import { trials } from '../../host/live/companion.js';
import { brief } from '../../host/live/panel-log.js';

test('things are called by their name, or by what can be seen of them', () => {
  assert.equal(calls({ id: '1:2', name: 'lamp', color: '#ff0000' }), 'lamp');
  assert.equal(calls({ id: '1:2', mesh: 'mesh:3', color: '#d4343f' }), 'the red thing');
  assert.equal(calls({ id: '1:2', mesh: 'shape sphere' }), 'the sphere');
  const words = { '#e6b325': 'yellow', '#ff8000': 'orange', '#7a4a1e': 'brown', '#2fae4d': 'green', '#2b59c3': 'blue', '#8a3fd1': 'purple', '#ff7ac8': 'pink', '#595d65': 'grey', '#ffffff': 'white', '#101010': 'black', '#ff0033': 'red', '#20c5c8': 'turquoise' };
  for (const [hex, word] of Object.entries(words)) assert.equal(colour(hex), word, hex);
  assert.equal(colour(undefined), '');
});

test('an edit is told in a few words', () => {
  const lamp = { id: '1:2', name: 'lamp' };
  assert.equal(summary({ op: 'set', entity: 'lamp', color: 'gold', grow: 2 }, { ok: true, entities: [lamp] }), 'lamp: colour, size');
  assert.equal(summary({ op: 'paint' }, { ok: true, surface: '9:9', entities: [{ id: '9:9', color: '#2263eb' }] }), 'painted a surface blue');
  assert.equal(summary([{ op: 'spawn' }, { op: 'despawn' }, { op: 'env', exposure: 2 }], { ok: true, results: [{ entities: [lamp] }, { removed: ['4:4'] }, {}] }), 'added lamp; took away something and 1 more');
  assert.equal(summary({ op: 'env' }, { ok: true }), '');
  assert.equal(summary({ op: 'does', rules: [{}] }, { ok: true, entities: [lamp] }), 'lamp: what happens with it');
  assert.equal(summary({ op: 'does', rules: [] }, { ok: true, entities: [lamp] }), 'lamp: no rules any more');
});

test('a tool gets a button only if its arguments can be guessed', () => {
  assert.deepEqual(trials(undefined), [[{}, '']]);
  assert.deepEqual(trials({ required: ['speed'], properties: { speed: { type: 'number' } } }).map(([a]) => a.speed), [0, 1, 2]);
  assert.deepEqual(trials({ required: ['on'], properties: { on: { type: 'boolean' } } }), [[{ on: true }, 'on'], [{ on: false }, 'off']]);
  assert.deepEqual(trials({ required: ['n', 'mode'], properties: { n: { type: 'integer', minimum: 1, maximum: 4 }, mode: { enum: ['a', 'b'] } } }).map(([a]) => a), [{ n: 1, mode: 'a' }, { n: 3, mode: 'a' }, { n: 4, mode: 'a' }]);
  assert.equal(trials({ required: ['text'], properties: { text: { type: 'string' } } }), null);
});

test('a compiler message is cut to where and what', () => {
  const text = "The code didn't compile, so nothing changed.\n[check] rejected dot_call: no method `.foo` on `str` (hello.update) at demos/hello/game.blood:56:9 (expr 3)\n   --> demos/hello/game.blood:56:9";
  assert.equal(brief(text), "The code didn't compile, so nothing changed. game.blood:56: no method `.foo` on `str`");
  assert.equal(brief('New code is running.'), 'New code is running.');
});
