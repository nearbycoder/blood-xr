// What a browser remembers of the changes to a world: whatever is wrong with the storage or with what is
// in it, the answer is "nothing", never an error.
import assert from 'node:assert/strict';
import test from 'node:test';
import { codeName } from '../../host/edit/index.js';
import { LARGEST, Store, empty, keyFor, read } from '../../host/edit/store.js';

const WORLD = 'https://bloodxr.com/dist/atrium.wasm?v=3';
const changes = (n = 1) => ({ version: 1, things: Array.from({ length: n }, (_, i) => ({ thing: { name: `n${i}` }, set: { shown: false } })), added: [], painted: [], materials: [], looks: [] });

/** Storage with room for `room` letters. */
function memory(room = Infinity) {
  const kept = new Map();
  return {
    kept,
    getItem: (k) => kept.get(k) ?? null,
    removeItem: (k) => void kept.delete(k),
    setItem(k, v) {
      const others = [...kept].filter(([name]) => name !== k).reduce((n, [name, value]) => n + name.length + value.length, 0);
      if (others + k.length + v.length > room) throw new DOMException('full', 'QuotaExceededError');
      kept.set(k, v);
    },
  };
}

test('changes come back, for the world they were made in and no other', () => {
  const m = memory();
  assert.equal(new Store(WORLD, () => m).write(changes(), 'abc'), '');
  assert.deepEqual(new Store('https://bloodxr.com/dist/atrium.wasm', () => m).read(), { changes: changes(), code: 'abc' });
  assert.equal(new Store('https://bloodxr.com/dist/hello.wasm', () => m).read(), null);
  assert.ok(!keyFor(WORLD).startsWith('bxr:'), "a world's own saved values have that prefix, and it could write over these");
});

test('nothing changed is nothing kept', () => {
  const m = memory();
  const s = new Store(WORLD, () => m);
  s.write(changes());
  s.write(changes(0));
  assert.equal(m.kept.size, 0);
  assert.ok(empty(changes(0)) && empty({}) && empty(null) && !empty({ env: { exposure: { is: 2 } } }));
  s.write(changes());
  s.clear();
  assert.equal(m.kept.size, 0);
});

test('storage that is full keeps what was there, and says so', () => {
  const m = memory(400);
  const s = new Store(WORLD, () => m);
  assert.equal(s.write(changes(1)), '');
  assert.equal(s.write(changes(50)), 'storage');
  assert.deepEqual(s.read().changes, changes(1));
  assert.ok(s.attempt());
});

test('storage that is blocked, absent or broken is like none', () => {
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  for (const storage of [() => { throw new DOMException('denied', 'SecurityError'); }, () => undefined, () => null, () => broken]) {
    const s = new Store(WORLD, storage);
    assert.equal(s.read(), null);
    assert.equal(s.write(changes()), 'storage');
    assert.ok(s.attempt());
    s.proved();
    s.clear();
  }
});

test('damaged text, and text of another kind or version, is nothing', () => {
  const good = JSON.stringify({ v: 1, code: '', changes: changes() });
  assert.ok(read(good));
  for (let cut = 0; cut < good.length; cut++) assert.equal(read(good.slice(0, cut)), null);
  for (const text of [
    null, undefined, 7, '', 'null', '[]', '"x"', '1', '{}', '{"v":1}', '{"v":2,"code":"","changes":{}}', '{"v":"1","code":"","changes":{}}',
    '{"v":1,"code":3,"changes":{}}', '{"v":1,"code":"","changes":[]}', '{"v":1,"code":"","changes":null}', '{"v":1,"code":"","changes":{"things":{}}}',
    '{"v":1,"code":"","changes":{"added":"alert(1)"}}', 'alert(1)', '{"v":1,"code":"","changes":{},}',
  ]) assert.equal(read(text), null, String(text));
  // Names that mean something to JavaScript are only names.
  assert.equal(read('{"v":1,"code":"","changes":{"things":[]},"__proto__":{"polluted":true}}').polluted, undefined);
  assert.equal({}.polluted, undefined);
});

test('far too much is neither written nor read', () => {
  const m = memory();
  const s = new Store(WORLD, () => m);
  s.write(changes(2));
  assert.equal(s.write(changes(20_000)), 'large');
  assert.deepEqual(s.read().changes, changes(2));
  m.setItem(keyFor(WORLD), JSON.stringify({ v: 1, code: '', changes: changes(20_000) }));
  assert.ok(m.getItem(keyFor(WORLD)).length > LARGEST);
  assert.equal(s.read(), null);
});

test('changes that stop a world twice in a row are left out, until it has run with some', () => {
  const m = memory();
  const s = new Store(WORLD, () => m);
  s.write(changes());
  assert.ok(s.attempt());
  s.proved();
  assert.ok(s.attempt() && s.attempt());
  assert.equal(s.attempt(), false);
  // Keeping something else doesn't say that it works.
  s.write(changes(2));
  assert.equal(s.attempt(), false);
  assert.ok(s.read(), 'they are still there');
  s.clear();
  assert.ok(s.attempt());
  m.setItem(`${keyFor(WORLD)}#tries`, 'nonsense');
  assert.ok(s.attempt());
});

test('a build is known by its bytes', () => {
  const a = codeName(Uint8Array.of(1, 2, 3));
  assert.match(a, /^[0-9a-z-]{5,40}$/);
  assert.equal(a, codeName(Uint8Array.of(1, 2, 3)));
  assert.notEqual(a, codeName(Uint8Array.of(1, 2, 4)));
  assert.notEqual(a, codeName(Uint8Array.of(1, 3, 2)));
});
