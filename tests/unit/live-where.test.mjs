import assert from 'node:assert/strict';
import test from 'node:test';
import { placed, whereabouts, whereFrom } from '../../host/live/where.js';

const me = { position: [1, 1.6, 2], facing: [0, -0.2, -1] };

test('a place is told as the person would see it', () => {
  assert.equal(whereFrom(me, [1, 0, -1]), '3 m in front of them');
  assert.equal(whereFrom(me, [1, 0, 6]), '4 m behind them');
  assert.equal(whereFrom(me, [4, 0, 2]), '3 m to their right');
  assert.equal(whereFrom(me, [-1, 0, 0]), '3 m in front of them, to the left');
  assert.equal(whereFrom(me, [1, 1.2, 1.2]), '80 cm in front of them');
  assert.equal(whereFrom(me, [1, 5, -9]), '11 m in front of them, above them');
  assert.equal(whereFrom(me, [1.1, 0, 2]), 'right where they stand');
  // Turned to +x, what was in front is to the left.
  assert.equal(whereFrom({ position: [0, 1.6, 0], facing: [1, 0, 0] }, [0, 0, -2]), '2 m to their left');
  // Straight down.
  assert.equal(whereFrom({ position: [0, 1.6, 0], facing: [0, -1, 0] }, [0, 0, -2]), '2 m in front of them');
});

test('only what an edit put somewhere counts, and it says so when nobody can see it', () => {
  const edit = [{ op: 'spawn', name: 'moon', position: [1, 1, 7] }, { op: 'spawn', name: 'hat', parent: 'moon', position: [0, 0, 0] },
    { op: 'set', entity: 'car/door', position: [0, 0, 0] }, { op: 'paint', entity: 'wall', point: [0, 0, 0] }, { op: 'env' }, null];
  assert.deepEqual(placed(edit), [{ name: 'moon', position: [1, 1, 7] }]);
  const said = whereabouts(me, placed(edit));
  assert.equal(said.for_the_person.moon, '5 m behind them');
  assert.match(said.note_where, /say where/);
  assert.equal(whereabouts(me, placed({ op: 'model', name: 'tom', position: [1, 0, -1] })).note_where, undefined);
  assert.deepEqual(whereabouts(me, []), {});
  assert.equal(Object.keys(whereabouts(me, Array.from({ length: 30 }, (_, i) => ({ name: `z${i}`, position: [i, 0, 0] }))).for_the_person).length, 6);
});
