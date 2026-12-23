// Worlds of somebody's own as data, and the shelf they are kept on, without a browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MOST, VERSION, WorldFault, begin, card, empty, isId, line, read } from '../../host/worlds/format.js';
import { Shelf } from '../../host/worlds/shelf.js';

const PICTURE = 'data:image/webp;base64,UklGRg==';
const full = () => ({
  ...begin({ name: 'Harbour', about: 'A foggy harbour at night' }), stand: { at: [1, 0, -2], turn: 90 }, code: 'c0de', saves: { score: '12' }, picture: PICTURE,
  changes: { version: 1, added: [{ is: 'lamp', position: [0, 1, 0] }], env: { fog: 0.5 } },
});

test('a world comes back as it was', () => {
  const world = full();
  assert.ok(isId(world.id));
  assert.deepEqual(read(JSON.parse(JSON.stringify(world))), world);
  assert.deepEqual(Object.keys(card(world)).sort(), ['about', 'changed', 'id', 'made', 'name', 'picture', 'start']);
});

test('what isn\'t a world is refused in words, and nothing half read', () => {
  const world = full();
  for (const bad of [null, undefined, 7, 'x', [], {}, { ...world, v: 0 }, { ...world, v: '1' }, { ...world, start: undefined }, { ...world, start: '../../evil' },
    { ...world, start: 'https://evil.example/x' }, { ...world, start: '' }, { ...world, changes: { added: 'all' } }, { ...world, changes: { things: {} } }]) {
    assert.throws(() => read(bad), WorldFault);
  }
  assert.throws(() => read({ ...world, v: VERSION + 1 }), /newer version/);
  assert.throws(() => read({ ...world, changes: { added: ['x'.repeat(MOST.changes)] } }), /bigger/);
});

test('from somebody who means harm only what belongs is taken over', () => {
  const world = read(JSON.parse(JSON.stringify({
    ...full(), id: '../../x', name: `<img src=x onerror=alert(1)>\n\u202Eevil\u0000${'a'.repeat(500)}`, about: { toString: null }.x, made: 'yesterday', changed: 9e99,
    stand: { at: [1e300, null, 'x'], turn: 0 }, saves: { ok: 'yes', no: 7, ['k'.repeat(300)]: 'x' }, script: 'alert(1)',
    picture: 'data:image/svg+xml;base64,PHN2Zz4=', code: 'x'.repeat(500),
  })));
  assert.ok(isId(world.id));
  assert.ok(world.name.length <= MOST.name && !/[\n\u202E\u0000]/.test(world.name));
  assert.equal(world.stand, null);
  assert.deepEqual(world.saves, { ok: 'yes' });
  assert.equal(world.picture, '');
  assert.equal(world.about, '');
  assert.equal(world.code.length, 64);
  assert.equal(world.script, undefined);
  assert.ok(world.changed <= Date.now());
  for (const picture of ['javascript:alert(1)', 'https://evil.example/track.png', `${PICTURE}") , url("https://evil.example`]) assert.equal(read({ ...full(), picture }).picture, '');
});

test('saved text named like a part of every object is only text', () => {
  const world = read(JSON.parse(`{"v":1,"start":"blank","saves":{"__proto__":"x","constructor":"y"}}`));
  assert.equal({}.x, undefined);
  assert.equal(Object.getPrototypeOf(world.saves), Object.prototype);
  assert.equal(world.saves.constructor, 'y');
});

test('small things', () => {
  assert.equal(line('  a\r\n\tb\u2028c ', 9), 'a b c');
  assert.ok(empty({}) && empty(undefined) && empty({ version: 1, added: [], env: {} }));
  assert.ok(!empty({ env: { fog: 1 } }) && !empty({ painted: [1] }));
});

/** An IndexedDB with as much in it as the shelf uses. `fault` may refuse a write. */
function database() {
  const kept = { cards: new Map(), worlds: new Map() };
  const state = { fault: null, kept };
  const answer = (result) => { const r = { result }; setTimeout(() => r.onsuccess?.()); return r; };
  const db = {
    createObjectStore() {},
    transaction(names, mode) {
      const copy = Object.fromEntries(names.map((n) => [n, new Map(kept[n])]));
      const all = {
        objectStore: (n) => ({
          getAll: () => answer([...copy[n].values()]), get: (id) => answer(structuredClone(copy[n].get(id))),
          put: (v) => { copy[n].set(v.id, structuredClone(v)); }, delete: (id) => { copy[n].delete(id); },
        }),
        abort() { this.over = true; },
      };
      setTimeout(() => {
        if (all.over) return;
        if (mode === 'readwrite' && state.fault) { all.error = state.fault; all.onabort?.(); return; }
        Object.assign(kept, copy);
        all.oncomplete?.();
      }, 15);
      return all;
    },
  };
  state.open = () => { const r = { result: db }; setTimeout(() => { r.onupgradeneeded?.(); r.onsuccess?.(); }); return r; };
  return state;
}

test('the shelf gives back what was put there, the last changed first', async () => {
  const shelf = new Shelf(database);
  const [old, fresh] = [{ ...full(), changed: 1000 }, { ...full(), name: 'Race', changed: 2000 }];
  const one = new Shelf(((d) => () => d)(database()));
  assert.ok(await one.put(fresh) && await one.put(old));
  assert.deepEqual((await one.list()).map((w) => w.name), ['Race', 'Harbour']);
  assert.deepEqual(await one.get(old.id), old);
  assert.equal(await one.get('abcdefabcdef'), null);
  await one.remove(old.id);
  assert.deepEqual((await one.list()).map((w) => w.name), ['Race']);
  assert.ok(one.lasting && shelf.lasting);
});

test('a change made elsewhere in the meantime is not written over', async () => {
  const db = database();
  const [here, there] = [new Shelf(() => db), new Shelf(() => db)];
  const world = { ...full(), changed: 1000 };
  await here.put(world);
  assert.equal(await there.put({ ...world, name: 'Theirs', changed: 2000 }, 1000), true);
  assert.equal(await here.put({ ...world, name: 'Mine', changed: 3000 }, 1000), false);
  assert.equal((await here.get(world.id)).name, 'Theirs');
});

test('no room is an error, and what was there stays', async () => {
  const db = database();
  const shelf = new Shelf(() => db);
  const world = { ...full(), changed: 1000 };
  await shelf.put(world);
  db.fault = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  await assert.rejects(shelf.put({ ...world, name: 'More', changed: 2000 }, 1000), /full/);
  assert.equal((await shelf.get(world.id)).name, 'Harbour');
});

test('a browser that keeps nothing still has them until the page closes, and says so', async () => {
  for (const factory of [() => undefined, () => { throw new Error('SecurityError'); }]) {
    const shelf = new Shelf(factory);
    const world = full();
    await shelf.put(world);
    assert.equal(shelf.lasting, false);
    assert.deepEqual(await shelf.get(world.id), world);
    assert.equal((await shelf.list()).length, 1);
  }
});
