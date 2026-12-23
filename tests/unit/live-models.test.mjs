// What an agent is told about models: that all of it is there, can be read, and stays small where it is
// paid for with every turn.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MODEL_EXAMPLE, MODEL_HELP, TOPICS, guide, readyParts, wholeThings } from '../../tools/live/models.mjs';

const json = (text) => JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));

test('every topic of the guide is there, and the examples are whole requests', () => {
  for (const topic of TOPICS) assert.ok(guide(topic).length > 500, topic);
  for (const topic of ['car', 'creature', 'building', 'furniture']) {
    const request = json(/```json\n([^]*?)\n```/.exec(guide(topic))[1]);
    assert.equal(request.op, 'model');
    assert.equal(request.position.length, 3);
    assert.ok(Object.keys(request.parts).length > 8, topic);
  }
});

test('the short text names every ready part, and its example uses only those', () => {
  const names = readyParts();
  assert.ok(names.length > 70 && names.includes('wheel'));
  assert.ok(names.every((n) => MODEL_HELP.includes(n)));
  assert.ok(wholeThings().includes('sports car') && wholeThings().every((n) => MODEL_HELP.includes(n) && guide('format').includes(n)));
  const [whole, rough] = MODEL_EXAMPLE.split('\n').map(json);
  assert.ok(wholeThings().includes(whole.like));
  for (const part of Object.values(rough.parts)) if (part.use) assert.ok(names.includes(part.use), part.use);
});

test('what is sent with every turn stays short', () => {
  assert.ok(MODEL_HELP.length + MODEL_EXAMPLE.length < 6000, `${MODEL_HELP.length} and ${MODEL_EXAMPLE.length}`);
});
