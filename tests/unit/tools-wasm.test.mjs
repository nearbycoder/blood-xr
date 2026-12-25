// What the bytes of a build are: read from small wasm files put together here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compare, describe } from '../../tools/live/publish.mjs';
import { byFunction, byPackage, changed, contents, packageOf, plain, strays } from '../../tools/wasm.mjs';

const hash = 'a1b2c3d4e5f60718';
const size = (n) => (n < 128 ? [n] : [(n & 127) | 128, ...size(n >> 7)]);
const text = (s) => [...size(Buffer.byteLength(s)), ...Buffer.from(s)];
const section = (id, body) => [id, ...size(body.length), ...body];

/** A module of functions that do nothing, `{ name: bytes }`, with `data` bytes of data and one imported function. */
function wasm(functions, { data = 0, named = true } = {}) {
  const list = Object.entries(functions);
  // No locals, `nop` as often as it takes, `end`.
  const bodies = list.flatMap(([, bytes]) => [...size(bytes), 0, ...Array(bytes - 2).fill(1), 11]);
  const names = [...size(list.length + 1), 0, ...text('outside'), ...list.flatMap(([name], i) => [i + 1, ...text(name)])];
  return Uint8Array.from([
    0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 0, 0]),
    ...section(2, [1, ...text('host'), ...text('outside'), 0, 0]),
    ...section(3, [...size(list.length), ...list.map(() => 0)]),
    ...section(5, [1, 0, 1]),
    ...section(10, [...size(list.length), ...bodies]),
    ...(data ? section(11, [1, 0, 0x41, 0, 11, ...size(data), ...Array(data).fill(7)]) : []),
    ...(named ? section(0, [...text('name'), 1, ...size(names.length), ...names]) : []),
  ]);
}

const game = (extra = {}) => wasm({
  [`blood$game_game.Game.step$${hash}`]: 300, [`blood$std.hash.tag$${hash}`]: 40, [`blood$std.hash.tag$${hash.replace('a', 'b')}`]: 60, bxr_frame: 20, memcpy: 9, ...extra,
}, { data: 200 });

test('every function is listed with its size, and imported ones do not shift the names', () => {
  const { functions, data, names } = contents(game());
  assert.deepEqual(functions.map((f) => f.bytes), [300, 40, 60, 20, 9]);
  assert.match(functions[0].name, /Game\.step/);
  assert.ok(data >= 200 && data < 215, `${data} bytes of data`);
  assert.ok(names > 100);
});

test('a build without names has sizes and nothing to call them', () => {
  const { functions, names } = contents(wasm({ a: 30 }, { named: false }));
  assert.deepEqual([functions, names], [[{ name: '', bytes: 30 }], 0]);
  assert.deepEqual(byFunction(wasm({ a: 30 }, { named: false })), [['(no name)', 30]]);
  assert.deepEqual(contents(wasm({})).functions, []);
});

test('sizes add up by package and by function, copies of one together', () => {
  assert.deepEqual(byPackage(game()), [['game', 300], ['std', 100], ['exports', 20], ['runtime', 9]]);
  assert.deepEqual(byFunction(game()).slice(0, 2), [['game.Game.step', 300], ['std.hash.tag', 100]]);
  assert.equal(packageOf(`blood$bxr.geo_bxr.geo.face$${hash}`), 'bxr.geo');
});

test('a name is the same in two builds', () => {
  assert.equal(plain(`blood$bxr.geo_bxr.geo.face$${hash}`), 'bxr.geo.face');
  assert.equal(plain(`blood$bxr.geo_bxr.geo.face$${hash}.llvm.12345`), 'bxr.geo.face');
  assert.equal(plain('memcpy'), 'memcpy');
  // Not every long word is a hash.
  assert.equal(plain('blood$std.f64_from_decimal'), 'std.f64_from_decimal');
});

test('what changed comes with the largest change first, new and gone things included', () => {
  assert.deepEqual(changed([['a', 5], ['b', 90], ['same', 3]], [['a', 9], ['new', 50], ['same', 3]]), [['b', 90, 0], ['new', 0, 50], ['a', 5, 9]]);
  assert.match(compare(game(), game({ [`blood$game_game.shout$${hash}`]: 2048 })), /Since then, \+2\.\d KB.*none is data[\s\S]*\+2\.0 KB +0\.0 KB +2\.0 KB +game\.shout/);
  assert.equal(compare(game(), game()), 'Nothing changed.');
  assert.match(compare(wasm({ a: 9 }, { named: false }), game()), /--symbols/);
  assert.match(describe(game()), /largest functions[\s\S]*game\.Game\.step[\s\S]*By package[\s\S]*\(data/);
});

test('it says when agent tools or the JSON reader are in a build for visitors', () => {
  assert.deepEqual(strays(game()), []);
  // Writing JSON is not reading it: saved games do that with little.
  assert.deepEqual(strays(game({ [`blood$std.json.encode$${hash}`]: 90 })), []);
  const [tools, reader, ...rest] = strays(game({
    [`blood$bxr.live_bxr.live.text_arg$${hash}`]: 90, [`blood$std.json.decode$${hash}`]: 1024, [`blood$std.num.parse_f64_bytes$${hash}`]: 1024,
  }));
  assert.match(tools, /agent tools/);
  assert.match(reader, /JSON reader is in it, 2\.0 KB/);
  assert.deepEqual(rest, []);
});
