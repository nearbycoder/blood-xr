// An agent and somebody in a headset going between worlds of their own, on one line: a real MCP server
// and real Chrome, on a copy of the repository.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { wait as patient } from './browser.mjs';
import { connected, copyRepo, openBrowser, startAgent } from './live-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

test('"make a new world", "save this", "what worlds do I have", "open": the headset and the talk go on', { timeout: patient(150_000) }, async (t) => {
  const repo = copyRepo();
  t.after(repo.remove);
  const agent = await startAgent(repo.dir);
  t.after(() => agent.stop());
  const browser = await openBrowser({ headset: true });
  t.after(browser.close);
  const page = await browser.tab.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { data } = await agent.call('live_status');
  await page.goto(data.to_connect.address);
  await connected(page);
  await page.waitForFunction(() => window.app.frames > 10);
  await page.locator('blood-xr .enter[data-mode=vr]').click();
  await page.waitForFunction(() => app.xr);
  await page.evaluate(() => { window.session = app.session; window.line = 0; app.live.addEventListener('lost', () => { window.line++; }); });

  const wait = agent.call('wait_for_user', { timeout_seconds: Math.min(patient(120), 600) });
  await page.waitForFunction(() => app.live.state.agentListening);
  const none = (await agent.call('worlds', { do: 'list' })).data;
  assert.deepEqual([none.open, none.worlds, none.note], [null, [], undefined]);
  const made = await agent.call('worlds', { do: 'new', name: 'Harbour', about: 'A foggy harbour at night with a lighthouse', say: 'Here is an empty shore.' });
  assert.ok(!made.error, made.text);
  assert.match(made.text, /^<from-world/, 'names are fenced');
  assert.equal(made.data.opened.starts_from, 'blank');
  assert.equal((await agent.call('world_describe')).data.named?.some((n) => n.name === 'ground'), true, made.text);
  const built = await agent.call('world_edit', { operations: [
    { op: 'env', fog_end: 40, sky_top: '#0b1220', sky_horizon: '#26303c', sky_ground: '#101418' }, { op: 'spawn', shape: 'cylinder', position: [0, 3, -8], size: [2, 6, 2], color: '#f1e6d0', name: 'lighthouse' },
    { op: 'spawn', shape: 'sphere', position: [0, 6.4, -8], size: 0.8, color: '#ffd27a', name: 'lamp' },
    { op: 'model', name: 'boat', position: [3, 0.3, -5], parts: { hull: { box: [0.8, 0.4, 2], look: 'dark blue paint' } } },
  ] });
  assert.ok(!built.error, built.text);
  await page.screenshot({ path: 'dist/shots/worlds-agent.png' });
  assert.equal((await agent.call('worlds', { do: 'save' })).data.saved.name, 'Harbour');

  // Another copy goes its own way.
  assert.equal((await agent.call('worlds', { do: 'save', name: 'Harbour in winter' })).data.saved.name, 'Harbour in winter');
  await agent.call('world_edit', { operations: [{ op: 'set', entity: 'ground', color: '#ffffff' }, { op: 'despawn', entity: 'lamp' }] });
  assert.ok(!(await agent.call('worlds', { do: 'new', start: 'hello' })).error);
  assert.match((await agent.call('worlds', { do: 'new', start: 'nowhere' })).text, /There are: .*hello/);
  const back = await agent.call('worlds', { do: 'open', world: 'harbour' });
  assert.equal(back.data.opened.name, 'Harbour');
  const names = (await agent.call('world_describe')).data.named.map((n) => n.name);
  assert.ok(['lamp', 'lighthouse', 'boat'].every((name) => names.includes(name)), names.join());
  const all = (await agent.call('worlds', { do: 'list' })).data;
  assert.equal(all.open, 'Harbour');
  assert.deepEqual(all.worlds.map((w) => w.name).sort(), ['Harbour', 'Harbour in winter', 'New world']);
  assert.match((await agent.call('worlds', { do: 'open', world: 'Atlantis' })).text, /no world called .*Atlantis/);

  // What the Playground builds is its own to keep, and it does that in this world too.
  await agent.call('worlds', { do: 'new', name: 'Racetrack', start: 'playground' });
  const things = async () => (await agent.call('experience_call', { name: 'things', args: {} })).text;
  assert.match(await things(), /Nothing yet/);
  await agent.call('experience_call', { name: 'track', args: { shape: 'oval', car: 'comet hopper' } });
  const track = await things();
  await agent.call('worlds', { do: 'open', world: 'Harbour' });
  await agent.call('worlds', { do: 'open', world: 'racetrack' });
  await page.waitForTimeout(500);
  assert.match(track, /comet hopper/);
  assert.match(await things(), /comet hopper/);
  await page.screenshot({ path: 'dist/shots/worlds-racetrack.png' });
  // Asked to keep it, it does so at once, though by itself it takes a second and a half.
  await page.evaluate(() => {
    app.x.command(JSON.stringify({ op: 'tool', name: 'track', args: { shape: 'oval' } }));
    app.keepNow();
  });
  assert.match(await page.evaluate(() => Object.values(app.saves()).join()), /oval|path/);
  await agent.call('worlds', { do: 'open', world: 'Harbour' });

  // "Go back to how it was before the storm."
  const world = async (args) => { const r = await agent.call('worlds', args); assert.ok(!r.error, r.text); return r.data; };
  const here = async () => (await agent.call('world_describe')).data.named.map((n) => n.name);
  assert.equal((await world({ do: 'save', version: 'before the storm' })).version, 'before the storm');
  await agent.call('world_edit', { operations: [{ op: 'despawn', entity: 'lighthouse' }] });
  assert.ok(!(await here()).includes('lighthouse'));
  assert.equal((await world({ do: 'back', version: 'storm' })).back_to, 'before the storm');
  assert.ok((await here()).includes('lighthouse'));
  assert.ok((await world({ do: 'list' })).versions_of_it.length >= 2);
  assert.equal((await world({ do: 'copy', name: 'Harbour in spring' })).copied_to.name, 'Harbour in spring');
  assert.equal((await world({ do: 'rename', world: 'spring', name: 'Spring' })).renamed.name, 'Spring');
  assert.match((await agent.call('worlds', { do: 'rename', world: 'Spring' })).text, /new "name"/);
  // Nothing goes without the person's own yes, and that is asked in the menu.
  const going = world({ do: 'delete', world: 'Spring' });
  await page.waitForFunction(() => app.menu.open);
  await page.evaluate(() => app.menu.show(false));
  assert.equal((await going).kept, true);
  const gone = world({ do: 'delete', world: 'Spring' });
  await page.waitForFunction(() => app.menu.open);
  await page.evaluate(() => app.worlds().then((w) => w.asked('#worlds/yes')));
  assert.equal((await gone).thrown_away, 'Spring');
  await page.evaluate(() => app.menu.show(false));
  assert.deepEqual((await world({ do: 'list' })).thrown_away, ['Spring']);
  assert.equal((await world({ do: 'restore', world: 'Spring' })).restored.name, 'Spring');

  // Whoever was listening before the first of these still is.
  await page.evaluate(() => app.live.say('is anybody there', 'typed'));
  assert.equal((await wait).data.text, 'is anybody there');
  assert.deepEqual(await page.evaluate(() => [app.session === session, line]), [true, 0]);
  assert.deepEqual(errors, []);
});
