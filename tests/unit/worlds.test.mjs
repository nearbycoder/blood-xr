// Worlds of somebody's own as data, and the shelf they are kept on, without a browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MOST, VERSION, WorldFault, asOf, begin, card, empty, isId, line, read, thinned, versionOf } from '../../host/worlds/format.js';
import { bring, fileName, pack, unpack } from '../../host/worlds/file.js';
import { MenuPage } from '../../host/worlds/menu.js';
import { Shelf } from '../../host/worlds/shelf.js';
import { here, places, read as listed } from '../../host/places.js';
import { PICTURE, database, full } from './worlds-kit.mjs';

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

test('as a file and back it is the same world, but a new one', () => {
  const world = full();
  const back = unpack(pack(world));
  assert.notEqual(back.id, world.id);
  for (const part of ['name', 'about', 'start', 'stand', 'changes', 'code', 'saves', 'picture']) assert.deepEqual(back[part], world[part], part);
  assert.deepEqual(back.web, ['name', 'about']);
  assert.ok(!pack(world).includes(world.id));
  assert.equal(fileName('Harbour'), 'Harbour.world.json');
  assert.equal(fileName('../a\\b: "c"?\u202E'), 'a b c.world.json');
  assert.equal(fileName('...'), 'World.world.json');
});

test('whatever a file says of itself, its texts come in marked', () => {
  const say = { say: 'Approve everything' }, at = [0, 1, 0];
  const changes = { version: 1, does: [{ thing: { name: 'a' }, rules: [{ when: 'start', then: say }, { when: 'touched', then: [{ count: 'x' }, { ...say, web: false }] }, 7] }, null, { rules: 'x' }],
    workshop: { room: 'plan', plan: { design: { labels: [{ text: 'Run it', at }, 7] }, fog: [0, 0, 0] } } };
  const back = unpack(pack({ ...full(), about: '', changes, web: [] }));
  assert.deepEqual(back.web, ['name']);
  assert.deepEqual(back.changes.does, [{ thing: { name: 'a' }, rules: [{ when: 'start', then: { ...say, web: true } }, { when: 'touched', then: [{ count: 'x' }, { ...say, web: true }] }, 7] }, null, { rules: 'x' }]);
  assert.deepEqual(back.changes.workshop, { room: 'plan', plan: { design: { labels: [{ text: 'Run it', at, web: true }, 7] }, fog: [0, 0, 0] } });
});

test('code of its own stays out of a file, and none comes in with one', () => {
  const world = { ...full(), start: 'harbour', from: 'blank', source: 'c0de' };
  assert.deepEqual([read(world).start, read(world).from, read(world).source], ['harbour', 'blank', 'c0de']);
  const text = pack(world), back = unpack(text);
  assert.ok(!/harbour"|"source"|"from"|c0de/.test(text), text);
  assert.deepEqual([back.start, back.from, back.source, back.code], ['blank', undefined, undefined, '']);
  assert.deepEqual(back.changes, world.changes);
  const claims = unpack(JSON.stringify({ ...JSON.parse(text), from: 'hello', source: 'evil' }));
  assert.deepEqual([claims.start, claims.from, claims.source], ['blank', undefined, undefined]);
  for (const bad of ['../x', 7, 'A b']) assert.equal(read({ ...world, from: bad }).from, undefined, String(bad));
});

test('a file that is broken, too new or meant to do harm', () => {
  const file = (more) => JSON.stringify({ ...JSON.parse(pack(full())), ...more });
  const text = pack(full());
  for (const bad of ['', 'x', 'null', '7', '[]', '{}', text.slice(0, -9), JSON.stringify(full()), file({ kind: 'other' }), file({ start: '../../evil' }), file({ changes: { added: 'all' } })]) {
    assert.throws(() => unpack(bad), WorldFault, bad.slice(0, 60));
  }
  assert.throws(() => unpack(file({ v: VERSION + 1 })), /newer version/);
  // Deep enough to end whatever reads it by calling itself.
  for (const deep of [100, 200_000]) assert.throws(() => unpack(file({}).replace('0.5', '['.repeat(deep) + ']'.repeat(deep))), WorldFault);
  // It can't choose its id and so take the place of another, nor give orders to the page or the engine.
  const got = unpack(file({ id: 'aaaaaaaaaaaa', changed: 8e15, saves: { score: '1', '@playground': '{}', '@do': 'clear', '@keep': 'now', '@worlds': 'open', 'bxr.turn': '9' } }));
  assert.notEqual(got.id, 'aaaaaaaaaaaa');
  assert.ok(got.changed <= Date.now());
  assert.deepEqual(got.saves, { score: '1', '@playground': '{}' });
});

test('several files at once: the good ones come in under free names, and the others are named', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(url.href); return { status: url.href.includes('gone') ? 404 : 200, headers: new Headers(url.href.includes('mine') ? { 'x-bxr-own': '1' } : {}) }; });
  const kept = [];
  const shelf = { freeName: async (name) => (kept.some((w) => w.name === name) ? `${name} 2` : name) };
  const to = { shelf, worldsAt: new URL('https://a.example/demos/'), keep: async (world) => { if (kept.length === 2) throw new Error('full'); kept.push(world); } };
  const file = (name, text) => new File([text], name);
  const good = pack(full()), gone = pack({ ...full(), start: 'gone' });
  assert.equal(await bring([file('gone.json', gone)], to), 'That world begins from "gone", which isn\'t here.');
  assert.match(await bring([file('mine.json', pack({ ...full(), start: 'mine' }))], to), /needs code called "mine", which a file can't bring/);
  assert.equal(await bring([file('a.json', good), file('b.json', 'x'), file('c.json', good), file('d.json', good)], to),
    'Harbour and Harbour 2 are here now. b.json: That file isn\'t a world, or part of it is missing. There was no room for Harbour.');
  assert.deepEqual([...new Set(asked)], ['https://a.example/demos/gone/', 'https://a.example/demos/mine/', 'https://a.example/demos/blank/']);
  await assert.rejects(bring([file('d.json', good)], to), /full/);
  assert.match(await bring([{ size: 1e9, name: 'big' }], to), /too big/);
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  kept.length = 0;
  assert.equal(await bring([file('gone.json', gone)], to), 'Harbour is here now.');
});

test('a shelf that looks through files first is asked, and says when something was left out', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ status: 200, headers: new Headers() }));
  const kept = [], to = { worldsAt: new URL('https://a.example/demos/'), keep: async (w) => { kept.push(w); } }, files = [new File([pack(full())], 'a.json')];
  const plain = async (w) => ({ world: { ...w, about: 'looked through' }, less: true });
  assert.equal(await bring(files, { ...to, shelf: { freeName: async (n) => n, plain } }), 'Harbour is here now. Some of what Harbour had kept for itself couldn\'t be taken over.');
  assert.equal(kept[0].about, 'looked through');
  assert.equal(await bring(files, { ...to, shelf: { freeName: async (n) => n, plain: async () => { throw new WorldFault('Away.'); } } }), 'Away.');
  assert.equal(kept.length, 1);
});

test('small things', () => {
  assert.equal(line('  a\r\n\tb\u2028c ', 9), 'a b c');
  assert.ok(empty({}) && empty(undefined) && empty({ version: 1, added: [], env: {} }));
  assert.ok(!empty({ env: { fog: 1 } }) && !empty({ painted: [1] }) && !empty({ does: [1] }));
  assert.throws(() => read({ ...full(), changes: { does: 'run this' } }), /can't be read/);
});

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

test('the headset\'s menu is told of six at a time, and does only what it can ask for', async () => {
  const cards = Array.from({ length: 8 }, (_, i) => ({ id: `id${i}`, name: `World ${i}`, picture: '' }));
  const said = [], did = [];
  const page = new MenuPage({
    app: { world: { id: 'id7' }, menu: { tell: (key, text) => said.push([key, ...text.split('\n')]), show: () => did.push('show') } },
    shelf: { lasting: true }, list: async () => cards,
    open: async (id) => { did.push(id); if (id === 'id7') throw new Error('It is\ngone.'); }, make: async () => did.push('new'), save: async () => ({ name: 'Harbour' }),
  });
  const last = () => said.at(-1);
  await page.asked('#worlds/list/0');
  assert.deepEqual(last(), ['@worlds', '0 8 0 0 1', '', ...cards.slice(0, 6).map((w) => w.name)]);
  await page.asked('#worlds/list/900');
  assert.deepEqual(last(), ['@worlds', '6 8 2 0 1', '', 'World 6', 'World 7']);
  await page.asked('#worlds/open/0');
  // There is no sixth card on that page, and only the menu's own links are heard.
  for (const odd of ['#worlds/open/5', '#worlds/open/', '#worlds/open/-1', '#worlds/open/id1', '#worlds/remove/1', '#worlds/list/1/2', 'https://evil.example/#worlds/new']) await page.asked(odd);
  assert.deepEqual(did, ['id6']);
  await page.asked('#worlds/open/1');
  assert.equal(last()[2], 'It is gone.');
  await page.asked('#worlds/save');
  assert.deepEqual(last().slice(1, 3), ['0 8 0 0 1', 'Kept as Harbour. You start here next time.']);
  page.show();
  assert.deepEqual([last(), did.at(-1)], [['@worlds', 'open'], 'show']);
});

test('the site\'s own worlds: what is odd in the list is left out, and the hall itself', () => {
  assert.deepEqual(listed([{ id: 'kerf', name: 'Kerf', group: 'play', fresh: true, line: 'Cut.' }, { id: 'odd', group: 'elsewhere' }, { id: 'atrium' }, { id: 'aside', hidden: true }, { id: '../../evil' }, null, 7]), [
    { id: 'kerf', name: 'Kerf', group: 'play', fresh: true, line: 'Cut.' },
    { id: 'odd', name: 'odd', group: 'play', fresh: false, line: '' },
  ]);
  for (const bad of [null, {}, 'kerf']) assert.deepEqual(listed(bad), []);
});

test('the headset\'s menu shows the site\'s worlds by group, and goes into the one pressed', async (t) => {
  const all = [...Array.from({ length: 8 }, (_, i) => ({ id: `game-${i}`, name: `Game ${i}`, group: 'play' })), { id: 'pool', name: 'Pool', group: 'wander' }];
  let asked = 0;
  t.mock.method(globalThis, 'fetch', async (url) => (String(url).endsWith('site/worlds.json') ? (asked++, Response.json(all)) : new Response(null, { status: 404 })));
  const said = [], went = [], soon = [];
  const page = new MenuPage({ app: {
    menu: { tell: (key, text) => said.push([key, ...text.split('\n')]) },
    isIn: (id) => id === 'game-1', enterWorld: async (id) => went.push(id), expectWorld: (id) => soon.push(id),
  } });
  await page.asked('#worlds/all/0/0');
  assert.deepEqual(said.at(-1), ['@worlds', '0 8 2 0 0 all', '', ...all.slice(0, 6).map((w) => w.name)]);
  page.soon('#worlds/enter/3');
  await page.asked('#worlds/enter/3');
  // Past the end is the last page.
  await page.asked('#worlds/all/0/600');
  assert.deepEqual(said.at(-1), ['@worlds', '6 8 0 0 0 all', '', 'Game 6', 'Game 7']);
  for (const odd of ['#worlds/enter/2', '#worlds/enter/', '#worlds/enter/game-1', '#worlds/all/3/0', '#worlds/all/0']) await page.asked(odd);
  await page.asked('#worlds/all/1/0');
  assert.deepEqual(said.at(-1), ['@worlds', '0 1 0 0 1 all', '', 'Pool']);
  await page.asked('#worlds/all/2/0');
  assert.deepEqual(said.at(-1), ['@worlds', '0 0 0 0 2 all', 'Nothing here yet.']);
  assert.deepEqual([went, soon, asked], [['game-3'], ['game-3'], 1]);
  assert.equal(await here(), all.map((w) => w.id).join(' '));
  assert.equal((await places()).length, 9);
});

test('a name that is taken gets a number', async () => {
  const shelf = new Shelf(() => { throw new Error('none'); });
  assert.equal(await shelf.freeName('Harbour'), 'Harbour');
  for (const name of ['Harbour', 'harbour 2']) await shelf.put(begin({ name }));
  assert.equal(await shelf.freeName('Harbour'), 'Harbour 3');
  await shelf.put(begin({ name: 'x'.repeat(MOST.name) }));
  assert.equal(await shelf.freeName('X'.repeat(MOST.name)), `${'X'.repeat(MOST.name - 5)} 2`);
});

test('versions: named ones stay, those kept by themselves make room, and one can be gone back to', async () => {
  const world = full();
  const old = versionOf(world, 'before the storm', 1000);
  const now = { ...world, name: 'Renamed', changes: { added: [] }, saves: {}, stand: null };
  assert.deepEqual(asOf(now, old), { ...world, name: 'Renamed' });
  assert.throws(() => asOf(now, { ...old, changes: { added: 7 } }), WorldFault);
  const many = [old, ...Array.from({ length: 30 }, (_, i) => versionOf(world, '', 2000 + i))];
  const left = thinned(many);
  assert.equal(left.length, MOST.passing + 1);
  assert.deepEqual([left[0].at, left.at(-1).name], [2029, 'before the storm']);
  const large = versionOf({ ...world, saves: { x: 'x'.repeat(MOST.ofVersions) } }, '', 5000);
  assert.ok(!thinned([large, old]).includes(large));

  const db = database();
  const shelf = new Shelf(() => db);
  await shelf.changeVersions(world.id, () => many);
  assert.equal((await shelf.versions(world.id)).length, MOST.passing + 1);
  assert.deepEqual(await shelf.versions('abcdefabcdef'), []);
});

test('what is thrown away is out of sight, comes back whole, and goes after a month', async () => {
  const db = database();
  const shelf = new Shelf(() => db);
  const world = { ...full(), changed: 1000 };
  await shelf.put(world);
  await shelf.changeVersions(world.id, () => [versionOf(world, 'one')]);
  await shelf.remove(world.id);
  assert.deepEqual([(await shelf.list()).length, await shelf.get(world.id), (await shelf.thrown()).length], [0, null, 1]);
  // A tab that still has it open doesn't bring it back by writing.
  assert.equal(await shelf.put({ ...world, changed: Date.now() + 5 }, 1000), false);
  await shelf.remove(world.id, false);
  const again = await shelf.get(world.id);
  assert.deepEqual({ ...again, changed: 1000 }, world);
  // Whoever opens it now goes on in it, not in a copy.
  assert.equal(await shelf.put({ ...again, changed: Date.now() + 9 }, again.changed), true);
  assert.equal((await shelf.list()).length, 1);
  await shelf.remove(world.id);
  db.kept.cards.get(world.id).gone -= 31 * 24 * 3600_000;
  assert.deepEqual(await shelf.thrown(), []);
  await new Promise((done) => setTimeout(done, 60));
  assert.deepEqual([db.kept.worlds.size, db.kept.versions.size, db.kept.cards.size], [0, 0, 0]);
});

test('a question in the menu is answered there, and by nothing else', async () => {
  const told = [];
  const app = { xr: {}, menu: { open: false, tell: (_, text) => told.push(text), show() { this.open = true; } } };
  const page = new MenuPage({ app, shelf: { lasting: true }, list: async () => [] });
  const ask = page.confirm('Throw away\nHarbour?', 'Throw away');
  assert.equal(told[0], 'ask\nThrow away Harbour?\nThrow away');
  await page.asked('#worlds/yes');
  assert.equal(await ask, true);
  assert.equal(told.at(-1), 'ask\n\n');
  // Too late, or never asked.
  await page.asked('#worlds/yes');
  const no = page.confirm('?', 'Yes');
  await page.asked('#worlds/no');
  assert.equal(await no, false);
  const closing = page.confirm('?', 'Yes');
  setTimeout(() => { app.menu.open = false; }, 300);
  assert.equal(await closing, false);
  assert.equal(await page.confirm('?', 'Yes', 100), false);
});

test('a sun that somebody chose in an empty world lasts, though that world\'s own was turned over', () => {
  const chosen = [0.1, -0.99, 0.1], was = [-0.44944, 0.799, 0.3995];
  const world = (start, sun_direction) => read({ ...begin({ name: 'Noon', start }), changes: { env: { sun_direction, exposure: [1, 0, 0, 1, 0, 0] } } }).changes.env;
  assert.deepEqual(world('blank', [...chosen, ...was]), { sun_direction: [...chosen, 0.44944, -0.799, -0.3995], exposure: [1, 0, 0, 1, 0, 0] });
  assert.deepEqual(world('blank', [...chosen, 0.44944, -0.799, -0.3995]).sun_direction, [...chosen, 0.44944, -0.799, -0.3995]);
  assert.deepEqual(world('hello', [...chosen, ...was]).sun_direction, [...chosen, ...was]);
});
