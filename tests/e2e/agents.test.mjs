// A person on a page, the live server, and a fake agent app that it starts: everything but the model.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { install } from '../fakes/kit.mjs';
import { copyRepo, openBrowser, pixels } from './live-kit.mjs';
import { person, SPOTS } from './live-panel-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

async function serve(t, fakes, args) {
  const repo = copyRepo();
  t.after(repo.remove);
  const child = spawn(process.execPath, [join(repo.dir, 'tools/live/serve.mjs'), '--port', '0', ...args], { cwd: repo.dir, env: { ...process.env, BXR_LIVE_HOME: join(repo.dir, 'home') }, stdio: ['pipe', 'pipe', 'inherit'] });
  const ended = new Promise((done) => { child.on('exit', done); });
  fakes.ends.push(async () => { child.kill('SIGTERM'); await ended; });
  const terminal = { text: '', type: (line) => child.stdin.write(`${line}\n`) };
  child.stdout.on('data', (d) => { terminal.text += d; });
  terminal.until = async (what) => { for (let i = 0; i < 200; i++) { const m = what.exec(terminal.text); if (m) return m; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error(`The terminal never said ${what}:\n${terminal.text}`); };
  const [, address] = await terminal.until(/Open +(\S+)/);
  return { terminal, address };
}

/** Opens a page of the server, with everything the page hears kept in `heard`. */
async function visit(t, args, { headset = false } = {}) {
  const fakes = install(t);
  const { terminal, address } = await serve(t, fakes, args);
  const browser = await openBrowser({ headset });
  t.after(browser.close);
  if (headset) await browser.tab.addInitScript(person);
  const page = await browser.tab.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(address);
  await page.waitForFunction(() => window.app?.live?.state.connected && window.app.live.state.agents.length >= 7, null, { timeout: 30_000 });
  await page.evaluate(async () => {
    const { agent } = await import('/host/live/agent.js');
    window.heard = [];
    window.lines = [];
    for (const kind of ['state', 'progress', 'request', 'resolved']) agent.addEventListener(kind, (e) => window.heard.push({ kind, ...e.detail }));
    for (const kind of ['reply', 'note']) app.live.addEventListener(kind, (e) => window.lines.push(`${kind}: ${e.detail.text}`));
  });
  const choose = async (id) => {
    await page.evaluate((a) => app.live.choose(a), id);
    await page.waitForFunction((a) => app.live.state.agent.id === a && !app.live.state.agent.working, id);
  };
  /** Says something and resolves with the answer. */
  const say = (words) => page.evaluate((w) => new Promise((done) => { app.live.addEventListener('reply', (e) => done(e.detail.text), { once: true }); app.live.say(w); }), words);
  const asked = () => page.waitForFunction(() => app.live.state.ask).then((h) => h.jsonValue());
  /** What the app was told, each time it asked. */
  const told = () => fakes.log.filter((l) => l.got?.result?.decision).map((l) => l.got.result.decision);
  return { fakes, terminal, page, errors, choose, say, asked, told, tab: browser.tab };
}

test('choose an app on the page, ask it for a change, allow one request and stop it', { timeout: 60_000 }, async (t) => {
  const { fakes, terminal, page, errors, choose, say, asked, told } = await visit(t, ['--agent', 'ask']);
  await page.screenshot({ path: 'dist/shots/agent-choose.png' });
  assert.equal(fakes.log.some((l) => l.got), false, 'nothing runs until one is chosen');
  await choose('codex');
  await terminal.until(/Codex is ready/);
  const blue = async () => (await pixels(page, (await page.screenshot({ type: 'jpeg' })).toString('base64'))).blue;
  const before = await blue();
  assert.equal(await say('paint two of these blue'), 'It is blue now.');
  const after = await blue();
  assert.ok(after > before + 500, `blue went from ${before} to ${after}`);
  assert.deepEqual(await page.evaluate(() => window.lines), ['note: Changing the world', 'reply: It is blue now.']);

  let answer = say('shell');
  assert.equal((await asked()).title, 'Codex asks: Run a command');
  assert.equal((await asked()).text, 'echo hi');
  await terminal.until(/Codex asks: Run a command\necho hi/);
  await page.screenshot({ path: 'dist/shots/agent-request.png' });
  await page.evaluate(() => app.live.decide(true));
  assert.equal(await answer, 'It ran.');

  answer = say('shell');
  await asked();
  await page.evaluate(() => app.live.decide(false));
  assert.equal(await answer, 'It was refused.');

  answer = say('shell');
  await asked();
  terminal.type('yes');
  assert.equal(await answer, 'It ran.');
  assert.equal(await page.evaluate(() => app.live.state.ask), null, 'answered elsewhere, so the question goes');
  assert.deepEqual(told(), ['accept', 'decline', 'accept']);

  answer = say('wait');
  await page.waitForFunction(() => window.heard.at(-1).text === 'Working on it');
  assert.equal(await page.evaluate(() => app.live.state.phase), 'thinking');
  await page.screenshot({ path: 'dist/shots/agent-working.png' });
  await page.evaluate(() => app.live.stop());
  assert.equal(await answer, 'Stopped.');
  assert.match(await say('limit'), /reached a limit/);
  await page.waitForFunction(() => !app.live.state.agent.working);
  await page.screenshot({ path: 'dist/shots/agent-limit.png' });
  assert.deepEqual(errors, []);
});

test('in a headset: allow and refuse on the panel, and closing it or going away is a refusal', { timeout: 90_000 }, async (t) => {
  const { terminal, page, errors, say, asked, told } = await visit(t, ['--agent', 'codex'], { headset: true });
  await page.waitForFunction(() => app.live.state.agent.id === 'codex');
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.x.input[3] > 0);
  await page.evaluate(async () => {
    me.watch();
    await me.frames(5);
    me.put('left', [-0.4, 0.9, -0.1], [0, 0, 0, 1]);
    me.put('right', [0.25, 1.2, -0.3], [0, 0, 0, 1]);
    await me.frames(5);
  });
  const press = (spot) => page.evaluate(async (s) => { await me.aim('right', me.at(me.seen(), s)); await me.press('right'); }, spot);
  const tapY = () => page.evaluate(async () => { await me.press('left', 'y-button', 60); await me.frames(20); });
  // The panel takes no answer in the first moments, so that a press already on its way allows nothing.
  const settle = () => page.evaluate(() => new Promise((r) => { setTimeout(r, 900); }));
  const shot = async (name) => writeFileSync(`dist/shots/${name}.jpg`, Buffer.from((await page.evaluate(() => app.live.screenshot(1024, { panel: true }))).image, 'base64'));
  await tapY();

  let answer = say('shell');
  await asked();
  await settle();
  await shot('agent-panel-request');
  await press([0.045, -0.1425]);
  assert.equal(await answer, 'It ran.');

  answer = say('shell');
  await asked();
  await settle();
  await press([-0.095, -0.1425]);
  assert.equal(await answer, 'It was refused.');
  await shot('agent-panel-answered');

  answer = say('shell');
  await asked();
  await tapY();
  assert.equal(await answer, 'It was refused.', 'closing the panel is no');

  // Two at once are put one after the other, and each gets its own answer.
  const both = await page.evaluate(async () => {
    const { agent } = await import('/host/live/agent.js');
    const sent = [];
    agent.answer = (id, allow) => sent.push([id, allow]);
    const m = (id) => new CustomEvent('message', { detail: { type: 'agent_request', id, name: 'Codex', what: 'command', title: 'Run a command', text: id, details: '', seconds: 9 } });
    app.live.dispatchEvent(m('a'));
    app.live.dispatchEvent(m('b'));
    const first = app.live.state.ask.text;
    app.live.decide(false);
    await new Promise((r) => { setTimeout(r, 10); });
    const second = app.live.state.ask.text;
    app.live.decide(true);
    delete agent.answer;
    return { first, second, sent };
  });
  assert.deepEqual(both, { first: 'a', second: 'b', sent: [['a', false], ['b', true]] });
  assert.deepEqual(errors, []);
  assert.deepEqual(told(), ['accept', 'decline', 'decline']);
  await terminal.until(/Refused/);
});

test('the model: shown and changed on the page, and in a headset on the panel', { timeout: 90_000 }, async (t) => {
  const { page, errors, say, fakes, terminal } = await visit(t, ['--agent', 'claude'], { headset: true });
  await page.waitForFunction(() => app.live.state.agent.model === 'Opus 9' && app.live.state.models.list.length === 3);
  await terminal.until(/Claude Code uses Opus 9/);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.screenshot({ path: 'dist/shots/agent-model.png' });
  await page.evaluate(() => app.live.useModel('haiku'));
  await page.waitForFunction(() => app.live.state.agent.model === 'Haiku 9' && app.live.state.models.model === 'haiku');
  assert.equal(await say('hello'), 'Hello there.');
  assert.equal(fakes.log.filter((l) => l.args?.includes('--model')).at(-1).args.join(' ').match(/--model (\S+)/)[1], 'haiku');

  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.x.input[3] > 0);
  // Every list the panel is given is kept, and pressed by its words.
  await page.evaluate(async () => {
    me.watch();
    await me.frames(5);
    const { Panel } = await import('/host/live/panel.js'), { tell } = Panel.prototype;
    Panel.prototype.tell = function (m) { if ('list' in m) window.shown = m.list; return tell.call(this, m); };
    await me.press('left', 'y-button', 60);
    await me.frames(20);
  });
  const item = (n, i) => {
    const rows = Math.ceil(n / 2), high = 0.032 + 0.034 + 0.0133 + rows * 0.040 + 0.009 * (rows + 1), wide = i === n - 1 && n % 2 ? 0 : 0.0845;
    return [i % 2 ? wide : -wide, -high / 2 + 0.036 + (rows - 1 - Math.floor(i / 2)) * 0.049];
  };
  const pick = async (words) => {
    const { items } = await page.evaluate(() => window.shown);
    const at = items.indexOf(words);
    assert.ok(at >= 0, `${words} is not in ${items.join(', ')}`);
    await page.evaluate(async (s) => { await me.frames(10); await me.aim('right', me.at(me.seen(), s)); await me.press('right'); await me.frames(10); }, item(items.length, at));
  };
  const shot = async (name) => writeFileSync(`dist/shots/${name}.jpg`, Buffer.from((await page.evaluate(() => app.live.screenshot(1024, { panel: true }))).image, 'base64'));
  await shot('agent-model-panel');
  await page.evaluate(async (s) => { await me.aim('right', me.at(me.seen(), s)); await me.press('right'); await me.frames(10); }, SPOTS.commands);
  await pick('Model...');
  await shot('agent-model-list');
  assert.deepEqual(await page.evaluate(() => window.shown.items), ['Opus 9', '✓ Haiku 9', 'Older models']);
  await pick('Opus 9');
  await page.waitForFunction(() => app.live.state.agent.model === 'Opus 9');
  assert.deepEqual(errors, []);
});

test('a page that goes away while it is asked has refused', { timeout: 60_000 }, async (t) => {
  const { page, say, asked, told, terminal } = await visit(t, ['--agent', 'codex']);
  await page.waitForFunction(() => app.live.state.agent.id === 'codex');
  say('shell').catch(() => {});
  await asked();
  await page.goto('about:blank');
  await terminal.until(/Refused/);
  for (let i = 0; i < 40 && !told().length; i++) await new Promise((r) => { setTimeout(r, 50); });
  assert.deepEqual(told(), ['decline']);
});

test('without --agent the page offers none of it', { timeout: 60_000 }, async (t) => {
  const fakes = install(t);
  const { address } = await serve(t, fakes, []);
  const browser = await openBrowser();
  t.after(browser.close);
  const page = await browser.tab.newPage();
  const loaded = [];
  page.on('request', (r) => loaded.push(new URL(r.url()).pathname));
  await page.goto(address);
  await page.locator('bxr-live-console').waitFor();
  assert.ok(!loaded.includes('/host/live/agent.js'));
  assert.deepEqual(await page.evaluate(() => app.live.state.agents), []);
  assert.deepEqual(fakes.log, []);
});
