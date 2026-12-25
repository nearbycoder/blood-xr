import assert from 'node:assert/strict';
import test from 'node:test';
import { partOf } from '../../tools/parts.mjs';

const suites = Array.from({ length: 23 }, (_, i) => ({ name: `s${i}`, why: i % 7 === 3 ? 'no reason' : undefined }));
const times = Object.fromEntries(suites.slice(0, 15).map((s, i) => [s.name, (i * 37) % 200]));

test('every suite is in one part and in no other', () => {
  for (const of of [1, 2, 6, 40]) {
    const all = Array.from({ length: of }, (_, i) => partOf(suites, `${i + 1}/${of}`, times)).flat();
    assert.equal(all.length, suites.length);
    assert.equal(new Set(all).size, suites.length);
  }
});

test('the parts take about as long as each other', () => {
  const long = [1, 2, 3, 4].map((i) => partOf(suites, `${i}/4`, times).reduce((n, s) => n + (s.why ? 0 : times[s.name] ?? 60), 0));
  assert.ok(Math.max(...long) - Math.min(...long) < 60, `${long}`);
});

test('a part that isn\'t there is refused', () => {
  for (const text of ['0/4', '5/4', '2', '', 'a/b', '1/0']) assert.throws(() => partOf(suites, text), /is no part/);
});
