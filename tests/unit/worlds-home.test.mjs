// Several devices with the same worlds, through the person's own server.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { MOST, REMEMBERED, begin, versionOf } from '../../host/worlds/format.js';
import { HomeWorlds, LARGEST, WorldsFault, answer } from '../../tools/live/worlds.mjs';
import { database, full } from './worlds-kit.mjs';

globalThis.document ??= { hidden: false, addEventListener() {}, removeEventListener() {} };
const { HomeShelf } = await import('../../host/live/home.js');

/** A server's folder and as many devices as are asked for. `net.down` cuts the line. */
function home(t) {
  const folder = join(mkdtempSync(join(tmpdir(), 'bxr-worlds-')), 'worlds');
  const worlds = new HomeWorlds(folder);
  const net = { down: false, asked: [] };
  t.mock.method(console, 'info', () => {});
  t.mock.method(globalThis, 'fetch', async (url, { method = 'GET', body } = {}) => {
    if (net.down) throw new TypeError('No line.');
    net.asked.push(`${method} ${url}`);
    const [status, text] = await answer(worlds, Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { method, url }), url.split('?')[0], true);
    return new Response(text, { status });
  });
  const shelves = [];
  t.after(() => { for (const s of shelves) s.dispose(); rmSync(join(folder, '..'), { recursive: true, force: true }); });
  const device = () => { const db = database(); const shelf = new HomeShelf(() => db); shelves.push(shelf); return Object.assign(shelf, { db }); };
  return { folder, worlds, net, device };
}
// Asking for the list right after it was asked for doesn't ask again.
const names = async (shelf) => (await shelf.sync(true), await shelf.list()).map((w) => w.name).sort();
const change = async (shelf, id, fog) => {
  const world = await shelf.get(id);
  assert.ok(await shelf.put({ ...world, changes: { ...world.changes, env: { fog } }, changed: Date.now() + Math.random() }, world.changed));
  await shelf.sync(true);
};
const fog = async (shelf, id) => { await shelf.sync(true); return (await shelf.get(id)).changes.env.fog; };

test('a world made on one device is whole on the other, and so are changes in both directions', async (t) => {
  const { device, folder, net } = home(t);
  const [quest, laptop] = [device(), device()];
  const world = full();
  await quest.put(world);
  assert.deepEqual(await names(quest), ['Harbour']);
  assert.deepEqual(await names(laptop), ['Harbour']);
  assert.deepEqual(await laptop.get(world.id), world);
  assert.equal((await laptop.list())[0].picture, world.picture);
  await change(laptop, world.id, 0.7);
  assert.equal(await fog(quest, world.id), 0.7);
  await change(quest, world.id, 0.9);
  assert.equal(await fog(laptop, world.id), 0.9);
  assert.equal((await laptop.list()).length, 1);
  assert.equal(statSync(join(folder, world.id, 'world.json')).mode & 0o77, 0, 'nobody else on this computer reads it');
  // Once both know, only the list is asked for.
  net.asked.length = 0;
  await laptop.sync(true);
  assert.deepEqual(net.asked, ['GET /live/worlds']);
});

test('changed on both while the server was away: neither loses anything', async (t) => {
  const { device, net } = home(t);
  const [quest, laptop] = [device(), device()];
  const world = full();
  await quest.put(world);
  await quest.sync(true);
  await laptop.sync(true);
  net.down = true;
  await change(quest, world.id, 0.1);
  await change(laptop, world.id, 0.2);
  assert.deepEqual(await names(laptop), ['Harbour']);
  net.down = false;
  await quest.sync(true);
  assert.deepEqual(await names(laptop), ['Harbour', 'Harbour 2']);
  assert.deepEqual(await names(quest), ['Harbour', 'Harbour 2']);
  for (const shelf of [quest, laptop]) {
    assert.equal(await fog(shelf, world.id), 0.1);
    assert.equal(await fog(shelf, (await shelf.list()).find((w) => w.name === 'Harbour 2').id), 0.2);
  }
});

test('what the open page made goes on as a copy by itself, and it is told of what is new', async (t) => {
  const { device } = home(t);
  const [quest, laptop] = [device(), device()];
  const world = full();
  const told = [];
  let safe = true;
  laptop.watch({ app: {}, part: async (id) => { told.push(['part', id]); return safe; }, renewed: (id) => told.push(['renewed', id]) });
  await quest.put(world);
  await quest.sync(true);
  await laptop.sync(true);
  told.length = 0;
  await change(quest, world.id, 0.1);
  await laptop.sync(true);
  assert.deepEqual(told, [['renewed', world.id]]);
  told.length = 0;
  const mine = await laptop.get(world.id);
  await laptop.put({ ...mine, changes: {}, changed: Date.now() + 1 }, mine.changed);
  await change(quest, world.id, 0.3);
  await laptop.sync(true);
  assert.deepEqual(told, [['part', world.id], ['renewed', world.id]]);
  assert.equal(await fog(laptop, world.id), 0.3);
  assert.equal((await laptop.list()).length, 1, 'the page has seen to its copy');
});

test('thrown away on one is thrown away on all, comes back on all, and what was still being built wins', async (t) => {
  const { device, folder, worlds, net } = home(t);
  const [quest, laptop] = [device(), device()];
  const world = full();
  await quest.put(world);
  await quest.sync(true);
  assert.deepEqual(await names(laptop), ['Harbour']);
  await laptop.remove(world.id);
  assert.deepEqual([await names(quest), (await quest.thrown()).length], [[], 1]);
  await quest.remove(world.id, false);
  assert.deepEqual([await names(laptop), (await laptop.thrown()).length], [['Harbour'], 0]);
  assert.deepEqual({ ...(await laptop.get(world.id)), changed: 0 }, { ...world, changed: 0 });
  net.down = true;
  await change(quest, world.id, 0.4);
  net.down = false;
  await laptop.remove(world.id);
  assert.deepEqual(await names(quest), ['Harbour']);
  assert.equal(await fog(laptop, world.id), 0.4);

  // After a month it is gone from the computer too, and doesn't come back from a device that slept.
  await quest.remove(world.id);
  await laptop.sync(true);
  const file = join(folder, world.id, 'world.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), gone: Date.now() - REMEMBERED - 1000 }));
  for (const { db } of [quest, laptop]) db.kept.cards.get(world.id).gone = Date.now() - REMEMBERED - 1000;
  assert.deepEqual(worlds.list(), []);
  for (const shelf of [quest, laptop]) { await shelf.sync(true); assert.deepEqual([await shelf.list(), await shelf.thrown()], [[], []]); }
  assert.deepEqual(readdirSync(folder), []);
});

test('a new picture reaches the others, but doesn\'t stand up to what they did', async (t) => {
  const { device } = home(t);
  const [quest, laptop] = [device(), device()];
  const world = full();
  await quest.put(world);
  await quest.sync(true);
  await laptop.sync(true);
  const picture = async (shelf, letters) => { const now = await shelf.get(world.id); await shelf.put({ ...now, picture: `data:image/webp;base64,${letters}`, changed: now.changed + 7 }, now.changed, true); };
  await picture(quest, 'AAAA');
  await quest.sync(true);
  await laptop.sync(true);
  assert.match((await laptop.list())[0].picture, /AAAA$/);
  await picture(quest, 'BBBB');
  await change(laptop, world.id, 0.6);
  assert.deepEqual([await names(quest), await fog(quest, world.id)], [['Harbour'], 0.6]);
  await picture(quest, 'CCCC');
  await laptop.remove(world.id);
  assert.deepEqual(await names(quest), []);
  await quest.remove(world.id, false);
  await laptop.sync(true);
  // With a change before it, or after it, it is no longer only a picture.
  const now = await quest.get(world.id);
  await quest.put({ ...now, changes: {}, changed: now.changed + 1 }, now.changed);
  await picture(quest, 'DDDD');
  await change(laptop, world.id, 0.8);
  assert.deepEqual(await names(quest), ['Harbour', 'Harbour 2']);
});

test('nothing is lost when a browser clears its storage, or the computer its folder', async (t) => {
  const { device, folder } = home(t);
  const quest = device();
  const world = full();
  await quest.put(world);
  await quest.changeVersions(world.id, () => [versionOf(world, 'before the storm')]);
  await quest.versions(world.id);
  const fresh = device();
  assert.deepEqual(await names(fresh), ['Harbour']);
  assert.deepEqual((await fresh.versions(world.id)).map((v) => [v.name, v.changes]), [['before the storm', world.changes]]);
  rmSync(folder, { recursive: true });
  await fresh.sync(true);
  assert.equal(readdirSync(join(folder, world.id, 'versions')).length, 1);
  assert.deepEqual(await names(device()), ['Harbour']);
});

test('versions are the same everywhere, and one that was removed stays removed', async (t) => {
  const { device, worlds } = home(t);
  const [quest, laptop] = [device(), device()];
  const world = full();
  await quest.put(world);
  await quest.sync(true);
  await laptop.sync(true);
  const kept = async (shelf) => (await shelf.versions(world.id)).map((v) => v.name || v.at);
  await quest.changeVersions(world.id, (l) => [versionOf(world, 'one', 1000), ...l]);
  await kept(quest);
  await laptop.changeVersions(world.id, (l) => [versionOf(world, 'two', 2000), ...l]);
  assert.deepEqual(await kept(laptop), ['two', 'one']);
  assert.deepEqual(await kept(quest), ['two', 'one']);
  await laptop.changeVersions(world.id, (l) => l.filter((v) => v.name !== 'one'));
  assert.deepEqual([await kept(laptop), await kept(quest), await kept(laptop)], [['two'], ['two'], ['two']]);
  // Those kept by themselves make room on the computer as on the device.
  for (let n = 0; n < 3; n++) await [quest, laptop][n % 2].changeVersions(world.id, (l) => [...Array.from({ length: 6 }, (_, i) => versionOf(world, '', 3000 + n * 10 + i)), ...l]).then(() => kept([quest, laptop][n % 2]));
  const all = await kept(quest);
  assert.equal(all.length, MOST.passing + 1);
  assert.deepEqual(await kept(laptop), all);
  assert.equal(worlds.versions(world.id).filter((v) => !v.gone).length, MOST.passing + 1);
});

test('a world that was never gone to leaves nothing behind', async (t) => {
  const { device, worlds } = home(t);
  const quest = device();
  const world = begin({ name: 'New world' });
  await quest.put(world);
  await quest.sync(true);
  assert.equal(worlds.list().length, 1);
  await quest.forget(world.id);
  assert.deepEqual([worlds.list(), await names(quest)], [[], []]);
});

test('one that can\'t be read doesn\'t keep the others from it', async (t) => {
  const { device, folder } = home(t);
  const [quest, laptop] = [device(), device()];
  const [bad, good] = [full(), { ...full(), name: 'Port' }];
  await quest.put(bad);
  await quest.put(good);
  await quest.sync(true);
  writeFileSync(join(folder, bad.id, 'world.json'), JSON.stringify({ ...bad, v: 99 }));
  assert.deepEqual(await names(laptop), ['Port']);
});

test('the server takes nothing that isn\'t a world, and nothing outside its folder', async (t) => {
  const { worlds, folder } = home(t);
  const world = full();
  const ask = async (method, url, body, mayWrite = true) => (await answer(worlds, Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]), { method, url }), url.split('?')[0], mayWrite))[0];
  const at = `/live/worlds/${world.id}`;
  assert.equal(await ask('PUT', at, world, false), 403, 'only from a page of ours');
  assert.equal(await ask('DELETE', at, undefined, false), 403);
  for (const path of ['/live/worlds/..', '/live/worlds/../../x', '/live/worlds/%2e%2e', `${at}/other`, `${at}/versions/../world`, `${at}/versions/${world.id}/x`, '/live/worlds/ABCDEFABCDEF', '/live/worlds/', `${at}/`]) assert.equal(await ask('PUT', path, world), 404, path);
  for (const body of ['', 'x', '[]', { ...world, start: '../x' }, { ...world, id: 'aaaaaaaaaaaa' }, { ...world, v: 9 }]) assert.equal(await ask('PUT', at, body), 422);
  assert.equal(await ask('PUT', `${at}/versions/${world.id}`, { id: world.id, at: 1 }), 404, 'no versions of nothing');
  assert.deepEqual(worlds.list(), []);
  assert.equal(await ask('PUT', at, { ...world, script: 'x', gone: 'x' }), 200);
  const kept = JSON.parse(readFileSync(join(folder, world.id, 'world.json'), 'utf8'));
  assert.deepEqual(kept, world);
  assert.equal(await ask('PUT', at, world), 409);
  assert.equal(await ask('PUT', `${at}?since=${world.changed}`, world), 200);
  assert.equal(await ask('DELETE', `${at}?since=1`), 409);
  assert.equal(await ask('POST', at, world), 405);
  assert.equal(await ask('PUT', '/live/worlds', world), 405);
  for (const v of [{ id: world.id, at: 'x' }, { id: 'bbbbbbbbbbbb', at: 5 }, { id: world.id, at: 5, changes: { added: 7 } }]) assert.equal(await ask('PUT', `${at}/versions/${world.id}`, v), 422);
  assert.throws(() => worlds.put(world.id, 'x', 0), WorldsFault);
  const big = Readable.from((function* () { for (let n = 0; n <= LARGEST; n += 1e6) yield Buffer.alloc(1e6); })());
  assert.equal((await answer(worlds, Object.assign(big, { method: 'PUT', url: at }), at, true))[0], 413);
});
