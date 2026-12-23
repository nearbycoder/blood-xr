// A model that shows while its description is still being written.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Growing, modelsSoFar, toolSoFar } from '../../tools/live/agents/growing.mjs';

const CALL = JSON.stringify({ operations: [
  { op: 'set', entity: 'lamp', color: 'red' },
  { op: 'model', name: 'cart "2"', position: [0, 0, -3], looks: { wood: { stuff: 'oak' } }, parts: { bed: { box: [1, 0.3, 2] }, wheels: { parts: { a: { ring: [1, 0.1] }, b: { ball: 1 } } } } },
], say: 'Here it is.' });

test('only what is complete is read, whatever the text ends in', () => {
  const whole = JSON.parse(CALL).operations[1];
  let parts = 0;
  for (let n = 0; n <= CALL.length; n++) {
    const [m] = modelsSoFar(CALL.slice(0, n)) ?? [];
    if (!m) continue;
    for (const [key, value] of Object.entries(m)) {
      if (key === 'parts' || key === 'looks') for (const [k, v] of Object.entries(value)) assert.deepEqual(v, whole[key][k]);
      else assert.deepEqual(value, whole[key]);
    }
    const now = Object.keys(m.parts ?? {}).length;
    assert.ok(now >= parts);
    parts = now;
  }
  assert.equal(parts, 2);
  assert.deepEqual(modelsSoFar(CALL), [whole]);
  for (const odd of ['', '[', '{"operations":"x"}', '{"operations":[{"op":"model"', 'null', '{"operations":[3,{"__proto__":{"op":"model","name":"x","parts":{"a":1}}}]}']) assert.ok(!modelsSoFar(odd)?.length, odd);
});

const soon = (ms) => new Promise((done) => { setTimeout(done, ms); });
const write = async (g, text) => { for (let i = 0; i < text.length; i += 9) { g.more(text.slice(i, i + 9)); await soon(1); } };

test('drafts go one at a time, the call waits for the last, and the end takes away what is left', async () => {
  const sent = [];
  let now = 0;
  const g = new Growing(async (r) => { assert.equal(++now, 1); sent.push(r); await soon(5); now--; });
  g.begin('world_edit', 'a');
  await write(g, CALL);
  await g.settle();
  assert.equal(now, 0);
  assert.ok(sent.length > 1 && sent.every((r) => r.op === 'draft' && r.name === 'cart "2"'));
  g.ended('a');
  const n = sent.length;
  g.begin('model_help', 'b');
  g.more('{"op":"model"}');
  await g.end();
  assert.deepEqual(sent.slice(n), [{ op: 'draft', name: 'cart "2"', drop: true }]);
});

test('a call written while the one before it runs is drafted after that', async () => {
  const sent = [];
  const g = new Growing(async (r) => { sent.push(r); await soon(1); });
  g.begin('world_edit', 'a');
  await write(g, CALL);
  g.begin('world_edit', 'b');
  const after = await g.settle();
  const n = sent.length;
  await write(g, CALL.replace('bed', 'roof'));
  assert.equal(sent.length, n);
  after();
  await soon(10);
  assert.ok(sent.length > n && sent.at(-1).parts.roof);
});

test("a world's own tool grows too, when it says which list of it does", async () => {
  const args = { name: 'cart', drive: 'car', parts: [{ box: [1, 1, 2], at: [0, 1, 0] }, { wheel: [0.3, 0.2] }], ride: true };
  const text = JSON.stringify({ name: 'build', args, say: 'Hop in.' });
  assert.equal(toolSoFar(text, {}), null);
  assert.equal(toolSoFar(text.slice(0, text.indexOf('"at"')), { build: 'parts' }), null);
  assert.deepEqual(toolSoFar(text.slice(0, text.indexOf(',{"wheel"')), { build: 'parts' }), { op: 'tool', name: 'build', args: { name: 'cart', drive: 'car', parts: [args.parts[0]] } });
  const sent = [];
  const g = new Growing(async (r) => { sent.push(r); await soon(1); });
  g.knows([{ name: 'build', grows: 'parts' }, { name: 'world' }]);
  g.begin('experience_call', 'a');
  await write(g, JSON.stringify({ name: 'world', args: { parts: [{}] } }));
  (await g.settle())();
  assert.equal(sent.length, 0);
  g.begin('experience_call', 'b');
  await write(g, text);
  await g.end();
  assert.deepEqual(sent.pop(), { op: 'tool', name: 'build', args: { draft: true, drop: true } });
  assert.ok(sent.length >= 2 && sent.every((r) => r.op === 'tool' && r.args.draft === true));
  assert.equal(sent.at(-1).args.parts.length, 2);
});
