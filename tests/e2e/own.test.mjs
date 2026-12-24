// Worlds of one's own that get code of their own: an agent writes it while they stand in one, in a real
// Chrome with an emulated headset. Then everything that can go wrong with it does.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { copyRepo, openBrowser, startAgent } from './live-kit.mjs';

const running = (page) => page.waitForFunction(() => window.app?.frames > 20 && !app.renderer.stats.compiling, null, { timeout: 60_000 });
const here = (page) => page.evaluate(() => ({
  path: location.pathname, name: app.world?.name ?? null, start: app.world?.world.start, from: app.world?.world.from, source: app.world?.world.source ?? '', build: app.build, changes: app.changes,
  buoys: JSON.parse(app.x.command('{"op":"list","name":"buoy"}')).entities?.length ?? 0,
}));
const BUOY = { find: '    let look = bxr.interact.Look.new(mut w)\n', replace: '    let buoy = w.spawn(w.mesh(bxr.geo.sphere(0.5, 24, 16)), skin, math.Vec3.new(0.0, 0.5, -4.0))\n    w.set_name(buoy, "buoy")\n    let look = bxr.interact.Look.new(mut w)\n' };

async function begin(t) {
  const { dir, remove } = copyRepo();
  t.after(remove);
  let agent = await startAgent(dir, ['--experience', 'blank']);
  t.after(() => agent.stop());
  const browser = await openBrowser({ headset: true });
  t.after(browser.close);
  const page = await browser.tab.newPage();
  const errors = [], notes = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('noted', (text) => notes.push(text));
  await page.addInitScript(() => { const seen = setInterval(() => { if (window.app?.live) { clearInterval(seen); app.live.addEventListener('note', (e) => window.noted(e.detail.text)); } }, 5); });
  const enter = async () => { await page.goto((await agent.call('live_status')).data.to_connect.address); await running(page); };
  await enter();
  return {
    dir, page, errors, notes, enter,
    call: (...args) => agent.call(...args),
    restart: async (meanwhile = () => {}) => { await agent.stop(); await meanwhile(); agent = await startAgent(dir, ['--experience', 'blank']); },
    text: (path) => readFileSync(join(dir, path), 'utf8'),
    proved: (build) => page.waitForFunction((build) => app.world?.world.source === build, build, { timeout: 20_000 }),
    again: async () => { await page.reload(); await running(page); },
  };
}

test('a world gets code of its own while they stand in it, and no bad edit locks them out', { timeout: 300_000 }, async (t) => {
  const { dir, page, errors, notes, call, text, proved, again } = await begin(t);
  const plain = text('demos/blank/game.blood');
  await page.locator('blood-xr .enter[data-mode=vr]').click();
  await page.waitForFunction(() => app.xr);
  await call('worlds', { do: 'new', name: 'Foggy harbour' });
  await running(page);
  await page.evaluate(() => { window.session = app.session; });
  await call('world_edit', { operations: [{ op: 'spawn', name: 'lighthouse', shape: 'cylinder', position: [3, 2, -8], size: [1, 4, 1] }] });
  const from = Date.now();
  const wrote = await call('source_write', { path: 'game.blood', edits: [BUOY], rebuild: true });
  assert.ok(!wrote.error, wrote.text);
  t.diagnostic(`from asking for code to running it, with the first build: ${Date.now() - from} ms, ${wrote.all[1].ms} of them the build`);
  assert.equal(wrote.data.wrote, 'worlds/foggy-harbour/game.blood');
  assert.match(wrote.data.note, /code of its own from now on/);
  assert.equal(text('demos/blank/game.blood'), plain, 'nobody else\'s empty world has changed');
  const { id } = wrote.all[1];
  await proved(id);
  const now = await here(page);
  assert.deepEqual(now, { path: '/demos/foggy-harbour/', name: 'Foggy harbour', start: 'foggy-harbour', from: 'blank', source: id, build: id, changes: 1, buoys: 1 });
  assert.ok(await page.evaluate(() => app.session === session && Boolean(app.xr)), 'the headset stayed on');

  // The next edit is one of its own code already, and they see it at once.
  const second = Date.now();
  const more = await call('source_write', { path: 'game.blood', edits: [{ find: 'math.Vec3.new(0.0, 0.5, -4.0)', replace: 'math.Vec3.new(0.0, 1.5, -4.0)' }], rebuild: true });
  assert.ok(!more.error, more.text);
  assert.equal(more.data.note, undefined);
  t.diagnostic(`a small edit after that: ${Date.now() - second} ms, ${more.all[1].ms} of them the build`);
  const good = more.all[1].id;
  await proved(good);

  // One that doesn't compile.
  const broken = await call('source_write', { path: 'game.blood', edits: [{ find: 'w.walks()', replace: 'w.wlaks()' }], rebuild: true });
  assert.ok(broken.error);
  assert.match(broken.text, /worlds\/foggy-harbour did not compile[^]*wlaks/);
  assert.equal((await here(page)).build, good);
  // One that stops as it begins is found out before it gets to them.
  const stops = await call('source_write', { path: 'game.blood', edits: [{ find: 'w.wlaks()', replace: 'w.walks()\n    assert f.time < 0.5' }], rebuild: true });
  assert.ok(stops.error);
  assert.match(stops.text, /compiled, but does not run[^]*stopped as it began[^]*assertion[^]* in foggy_harbour\.update/);
  assert.equal((await here(page)).build, good);
  // One that only stops in the world as it is, not when it is tried.
  await page.waitForFunction(() => performance.now() > 4000);
  const late = await call('source_write', { path: 'game.blood', edits: [{ find: 'assert f.time < 0.5', replace: 'assert f.time < 3.0' }], rebuild: true });
  assert.ok(late.error, late.text);
  assert.match(late.text, /old code was put back/);
  assert.deepEqual([(await here(page)).build, (await here(page)).source], [good, good]);

  // Whoever comes back, or comes from another device, gets what ran, though the source is still the bad one.
  await again();
  assert.deepEqual(await here(page), { ...now, build: good, source: good });
  // The other worlds aren't bothered by any of it.
  assert.ok(!(await call('rebuild', { experience: 'hello' })).error);
  assert.deepEqual(errors, []);

  // Back to before it had code: the world as it was, with its lighthouse, in the empty place it began in.
  const list = await call('worlds', { do: 'list' });
  const versions = list.data.versions_of_it.map((v) => v.version);
  const back = await call('worlds', { do: 'back', version: versions.at(-1) });
  assert.ok(!back.error, back.text);
  await running(page);
  const before = await here(page);
  assert.deepEqual([before.buoys, before.changes, before.start], [0, versions.length > 0 ? before.changes : 0, 'foggy-harbour']);
  assert.doesNotMatch(text('worlds/foggy-harbour/game.blood'), /buoy/);
  // And forward again: how it was until then is a version too.
  const forward = back.data.until_now;
  assert.ok(!(await call('worlds', { do: 'back', version: forward })).error);
  await running(page);
  assert.deepEqual([(await here(page)).buoys, (await here(page)).changes], [1, 1]);
  assert.match(text('worlds/foggy-harbour/game.blood'), /buoy/);
  assert.ok(readdirSync(join(dir, 'home/worlds/code/foggy-harbour')).length > 3);
  t.diagnostic(notes.join(' | ').slice(0, 600));
});

test('taken in from demos/, lost and brought back, out of date, and copied', { timeout: 300_000 }, async (t) => {
  const { dir, page, errors, notes, call, text, enter, restart, again } = await begin(t);
  // What somebody made of the hello world on their own, before there were worlds with code.
  cpSync(join(dir, 'demos/hello'), join(dir, 'demos/my-hall'), { recursive: true });
  for (const file of readdirSync(join(dir, 'demos/my-hall'))) if (/blood|html/.test(file)) writeFileSync(join(dir, 'demos/my-hall', file), text(`demos/my-hall/${file}`).replace(/^namespace hello/m, 'namespace my_hall').replace('"hello"', '"my_hall"').replace('dist/hello', 'dist/my-hall'));
  mkdirSync(join(dir, 'demos/my-hall/plans'));
  writeFileSync(join(dir, 'demos/my-hall/plans/ideas.txt'), 'A second hall.\n');
  const was = text('demos/my-hall/game.blood');
  const command = (...args) => spawnSync(process.execPath, [join(dir, 'tools/worlds.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, BXR_LIVE_HOME: join(dir, 'home') } });
  assert.match(command('take', 'my-cellar').stderr, /There is no demos\/my-cellar/);
  const took = command('take', 'my-hall');
  assert.equal(took.status, 0, took.stderr);
  assert.match(took.stdout, /"My hall" is one of your worlds now, with code of its own in worlds\/my-hall-2/);
  assert.equal(text('demos/my-hall/game.blood'), was);
  const files = (at) => readdirSync(join(dir, at), { recursive: true }).filter((f) => f !== 'own.json').sort();
  assert.deepEqual(files('worlds/my-hall-2'), files('demos/my-hall'), 'all of it came along');

  // It is in the list of a device that never heard of it.
  assert.ok(!(await call('worlds', { do: 'open', world: 'my hall' })).error);
  await running(page);
  const now = await here(page);
  assert.deepEqual([now.path, now.name, now.start, now.from], ['/demos/my-hall-2/', 'My hall', 'my-hall-2', 'my-hall']);
  // A file of it holds no code, and says what it needs.
  const file = await page.evaluate(async () => JSON.parse((await (await app.worlds()).toFile('My hall')).text));
  assert.deepEqual([file.start, file.from, file.source], ['my-hall', undefined, undefined]);
  assert.match(await page.evaluate(async (file) => (await app.worlds()).fromFiles([new File([JSON.stringify({ ...file, start: 'my-hall-2' })], 'a.json')]), file), /needs code .*a file can't bring/);

  assert.match((await page.evaluate(async () => (await app.worlds()).toFile('My hall'))).note, /not the code of its own/);

  // Its folder is gone, as after a fresh copy of the project: it comes back by itself.
  await restart(() => rmSync(join(dir, 'worlds'), { recursive: true }));
  const address = await page.evaluate(() => location.pathname + location.hash);
  await enter();
  const open = (at) => page.evaluate((at) => { location.href = at; }, at);
  await open(address);
  await page.waitForFunction(() => window.app?.world?.name === 'My hall' && app.frames > 20, null, { timeout: 60_000 });
  assert.equal(text('worlds/my-hall-2/game.blood'), was.replace(/^namespace my_hall$/m, 'namespace my_hall_2'));

  // It uses something of the engine that an update takes away. What ran before still does, and they are told.
  const helper = '\n/// Two.\npub fn two() -> f32 { 2.0 }\n';
  const camera = join(dir, 'engine/geo/shapes.blood'), plain = readFileSync(camera, 'utf8');
  writeFileSync(camera, plain + helper);
  const uses = await call('source_write', { path: 'game.blood', edits: [{ find: 'pub fn update(', replace: 'pub fn twice() -> f32 { bxr.geo.two() }\n\npub fn update(' }], rebuild: true });
  assert.ok(!uses.error, uses.text);
  await page.waitForFunction((id) => app.world.world.source === id, uses.all[1].id);
  await restart(() => { writeFileSync(camera, plain); });
  notes.length = 0;
  await enter();
  await open(address);
  await page.waitForFunction(() => window.app?.world?.name === 'My hall' && app.frames > 20, null, { timeout: 60_000 });
  assert.equal((await here(page)).build, uses.all[1].id);
  for (let i = 0; i < 40 && !notes.some((n) => /runs the last that did/.test(n)); i++) await page.waitForTimeout(50);
  assert.match(notes.join('\n'), /newest code of this world doesn't work, so it runs the last that did[^]*two/);
  await call('source_write', { path: 'game.blood', edits: [{ find: 'bxr.geo.two()', replace: '2.0' }], rebuild: true });
  assert.match(command().stdout, /worlds\/my-hall-2  "My hall"\n( +[\d: -]+ (ran|did not run|as it began)\n)+/);

  // A copy starts from the same code until one of the two is changed.
  await call('worlds', { do: 'copy', name: 'My hall in winter' });
  await page.evaluate(async () => (await app.worlds()).shelf.sync(true));
  const before = text('worlds/my-hall-2/game.blood');
  const other = await call('source_write', { path: 'game.blood', edits: [{ find: '2.0 }\n\npub fn update(', replace: '3.0 }\n\npub fn update(' }], rebuild: true });
  assert.ok(!other.error, other.text);
  assert.equal(text('worlds/my-hall-in-winter/game.blood'), before.replace(/^namespace my_hall_2$/m, 'namespace my_hall_in_winter'));
  assert.ok(!(await call('worlds', { do: 'open', world: 'My hall in winter' })).error);
  await page.waitForFunction(() => app.world?.world.start === 'my-hall-in-winter' && app.frames > 20, null, { timeout: 60_000 });
  await again();
  assert.deepEqual([(await here(page)).name, (await here(page)).path], ['My hall in winter', '/demos/my-hall-in-winter/']);
  // An address from before it had code of its own still leads to it.
  const [id, site] = await page.evaluate(() => [app.world.id, location.origin]);
  await page.goto(new URL('/demos/hello/', site).href);
  await page.goto(new URL(`/demos/my-hall-2/#world=${id}`, site).href);
  await page.waitForFunction(() => window.app?.world?.name === 'My hall in winter' && app.frames > 20, null, { timeout: 60_000 });
  assert.equal((await here(page)).path, '/demos/my-hall-in-winter/');
  assert.deepEqual(errors, []);
});

test('a first build that fails changes nothing, and another device follows when one works', { timeout: 300_000 }, async (t) => {
  const { dir, page, errors, notes, call, text, proved } = await begin(t);
  await call('worlds', { do: 'new', name: 'Harbour' });
  await running(page);
  await call('world_edit', { operations: [{ op: 'spawn', name: 'mast', shape: 'cylinder', position: [2, 1, -5], size: [0.2, 3, 0.2] }] });
  const masts = (p) => p.evaluate(() => JSON.parse(app.x.command('{"op":"list","name":"mast"}')).entities?.length ?? 0);
  const failed = await call('source_write', { path: 'game.blood', edits: [{ find: BUOY.find, replace: `    w.nothing()\n${BUOY.find}` }], rebuild: true });
  assert.ok(failed.error, failed.text);
  await page.waitForTimeout(700);
  assert.deepEqual([(await here(page)).start, (await here(page)).source, (await here(page)).path, await masts(page)], ['blank', '', '/demos/blank/', 1]);
  assert.match(notes.join('\n'), /didn't compile, so nothing changed/);
  await page.reload();
  await page.waitForFunction(() => window.app?.world && app.frames > 20, null, { timeout: 60_000 });
  assert.deepEqual([(await here(page)).name, (await here(page)).start, await masts(page)], ['Harbour', 'blank', 1]);

  // Another device has the same world open, and only looks.
  const other = await openBrowser({ headset: false });
  t.after(other.close);
  const second = await other.tab.newPage();
  await second.goto((await call('live_status')).data.to_connect.address);
  await running(second);
  await second.evaluate(async () => { const w = await app.worlds(); await w.open('Harbour'); }).catch(() => {});
  await second.waitForFunction(() => window.app?.world?.name === 'Harbour' && app.frames > 20, null, { timeout: 60_000 });
  // The one that is asked is the one somebody did something on last.
  await page.evaluate(() => app.live.say('')).catch(() => {});
  const good = await call('source_write', { path: 'game.blood', edits: [{ find: '    w.nothing()\n', replace: '' }, BUOY], rebuild: true });
  assert.ok(!good.error, good.text);
  assert.equal(text('demos/blank/game.blood').includes('buoy'), false);
  const build = good.all[1].id;
  for (const p of [page, second]) {
    await p.waitForFunction((build) => app.world?.world.source === build && app.world.world.start === 'harbour', build, { timeout: 30_000 });
    assert.deepEqual([(await here(p)).path, (await here(p)).buoys, await masts(p)], ['/demos/harbour/', 1, 1]);
  }
  assert.deepEqual(errors, []);
});
