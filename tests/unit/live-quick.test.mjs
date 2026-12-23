// Which sentences are done at once in the page, and which are left to the agent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { colourOf, done, edits, parse } from '../../host/live/quick.js';

const LIST = { red: '#ff0000', blue: '#0000ff', navy: '#000080', white: '#ffffff', gold: '#ffd700', green: '#008000', skyblue: '#87ceeb', darkseagreen: '#8fbc8f', darkred: '#8b0000', turquoise: '#40e0d0' };
const named = (word) => LIST[word] ?? null;
const wish = (text) => parse(text, named);

test('colours, in the words people use', () => {
  for (const [words, hex] of [['blue', '#0000ff'], ['sky blue', '#87ceeb'], ['navy blue', '#000080'], ['dark sea green', '#8fbc8f'], ['blood red', '#8a0710'], ['dark blue', '#000073'], ['a light blue', '#8080ff'], ['Bone', '#e3dac9'], ['the color gold', '#ffd700']]) assert.equal(colourOf(words, named), hex, words);
  for (const words of ['wall', 'dark', 'happy', 'like the sky at night', '', 'url(x)']) assert.equal(colourOf(words, named), null, words);
});

test('plain wishes are understood', () => {
  for (const text of ['Make this wall blue.', 'make this blue', 'Change this wall to blue', 'change the color of this to blue', "change this wall's color to blue", 'Can you paint that wall blue, please?', 'okay, turn it blue', 'Could you make this one blue for me', 'set this to blue', 'make it a blue']) {
    assert.equal(wish(text)?.color, '#0000ff', text);
  }
  assert.equal(wish('make this wall dark blue').color, '#000073');
  assert.equal(wish('Make this bigger').grow, 1.25);
  assert.equal(wish('a bit smaller').grow, 0.9);
  assert.equal(wish('make it twice as big').grow, 2);
  assert.ok(wish('make that much smaller').grow > 0.5);
  assert.deepEqual(wish('Delete that.'), { remove: true });
  assert.deepEqual(wish('get rid of this cube'), { remove: true });
  assert.deepEqual(wish('Undo that'), { undo: true });
  assert.deepEqual(wish('redo'), { redo: true });
  assert.ok(wish('move this up a bit').move > 0);
  assert.ok(wish('lower that').move < 0);
});

test('everything else is for the agent', () => {
  for (const text of [
    'make this less red', 'make this glow red', 'make this red and that blue', 'make all the walls blue', 'make the walls blue', 'make this blue when I touch it', 'make this look like the sky', 'make this a dragon',
    'why is this blue', 'delete everything', 'undo the last three changes', 'move this over there', 'make it night', 'make this wall', 'is this bigger', 'remove this and add a tree', 'make bigger waves', 'stop', 'hello', '',
  ]) assert.equal(wish(text), null, text);
});

test('one surface of a large thing is painted, and a large thing is not resized or removed', () => {
  const cube = { id: '1:2', name: 'cube', point: [0, 1, 0] };
  assert.deepEqual(edits({ color: '#0000ff' }, cube, [0.5, 0.5, 0.5]), [{ op: 'set', entity: '1:2', color: '#0000ff' }]);
  assert.deepEqual(edits({ color: '#0000ff' }, cube, [9, 3, 9]), [{ op: 'paint', entity: '1:2', point: [0, 1, 0], color: '#0000ff' }]);
  assert.equal(edits({ remove: true }, cube, [9, 3, 9]), null);
  assert.equal(edits({ grow: 2 }, cube, [9, 3, 9]), null);
  assert.equal(edits({ grow: 2 }, null), 'Point at something first.');
  assert.equal(done({ color: '#0000ff', words: 'blue' }, cube), 'Now blue.');
  assert.equal(done({ remove: true }, cube), 'Took away cube.');
});
