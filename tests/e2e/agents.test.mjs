// A person on a page, the live server, and a fake agent app that it starts: everything but the model.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { wait } from './browser.mjs';
import { install } from '../fakes/kit.mjs';
import { serve, visit } from './agents-kit.mjs';
import { openBrowser, pixels } from './live-kit.mjs';
import { ASKED, item, SPOTS } from './live-panel-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

test('choose an app on the page, ask it for a change, allow one request and stop it', { timeout: wait(60_000) }, async (t) => {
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
  assert.deepEqual(await page.evaluate(() => window.lines), ['reply: It is blue now.']);
  assert.deepEqual(await page.evaluate(() => app.live.log.lines.map((l) => l.title ?? l.text)), ['paint two of these blue', 'Changed the world', 'It is blue now.']);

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

test('a model shows while Claude Code still writes it, and one that never comes goes away', { timeout: wait(60_000) }, async (t) => {
  const { terminal, page, errors, choose, say } = await visit(t, ['--agent', 'ask']);
  await choose('claude');
  await terminal.until(/Claude Code is ready/);
  const parts = () => page.evaluate(async () => (await app.live.command({ op: 'get', entities: ['tower'] })).reply.model?.parts ?? null);
  const seen = async (answer) => {
    const all = new Set();
    let over = false;
    answer.finally(() => { over = true; });
    while (!over) { const now = await parts().catch(() => null); if (now) all.add(Object.keys(now).join(' ')); }
    return [...all];
  };
  let answer = say('model never');
  assert.ok((await seen(answer)).includes('low'));
  assert.equal(await answer, 'I thought better of it.');
  assert.equal(await parts().catch(() => null), null);
  answer = say('model');
  const shown = await seen(answer);
  assert.ok(shown.includes('low') && shown.includes('low middle'), JSON.stringify(shown));
  assert.equal(await answer, 'It stands.');
  assert.deepEqual(Object.keys(await parts()), ['low', 'middle', 'high']);
  const undone = await page.evaluate(async () => (await app.live.command({ op: 'undo' })).reply);
  assert.ok(undone.ok);
  assert.equal(await parts().catch(() => null), null, 'one step takes all of it away');
  assert.deepEqual(errors, []);
});

test('in a headset: allow and refuse on the panel, and closing it or going away is a refusal', { timeout: wait(90_000) }, async (t) => {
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
  await press(ASKED.allow);
  assert.equal(await answer, 'It ran.');

  answer = say('shell');
  await asked();
  await settle();
  await press(ASKED.refuse);
  assert.equal(await answer, 'It was refused.');
  await shot('agent-panel-answered');

  answer = say('shell');
  await asked();
  await press(ASKED.close);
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

test('the model: shown and changed on the page, and in a headset on the panel', { timeout: wait(90_000) }, async (t) => {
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
  const pick = async (words) => {
    const { items, note } = await page.evaluate(() => window.shown);
    const at = items.findIndex((it) => (it.text ?? it) === words);
    assert.ok(at >= 0, `${words} is not in ${JSON.stringify(items)}`);
    const tall = items.flatMap((it, i) => (it.about ? [Math.floor(i / 2)] : []));
    await page.evaluate(async (s) => { await me.frames(10); await me.aim('right', me.at(me.seen(), s)); await me.press('right'); await me.frames(10); }, item(items.length, at, note ? 1 : 0, tall));
  };
  const shot = async (name) => writeFileSync(`dist/shots/${name}.jpg`, Buffer.from((await page.evaluate(() => app.live.screenshot(1024, { panel: true }))).image, 'base64'));
  await shot('agent-model-panel');
  await page.evaluate(async (s) => { await me.aim('right', me.at(me.seen(), s)); await me.press('right'); await me.frames(10); }, SPOTS.model);
  await shot('agent-model-list');
  assert.deepEqual(await page.evaluate(() => window.shown.items.map((it) => [it.text ?? it, !!it.chosen])), [['Opus 9', false], ['Haiku 9', true], ['Older models', false]]);
  await pick('Opus 9');
  await page.waitForFunction(() => app.live.state.agent.model === 'Opus 9');
  assert.deepEqual(errors, []);
});

test('in a headset: "approve everything" is asked about once after reading the web, and then holds', { timeout: wait(90_000) }, async (t) => {
  const { terminal, page, errors, say, asked } = await visit(t, ['--agent', 'agy', '--allow-all'], { headset: true });
  await page.waitForFunction(() => app.live.state.agent.id === 'agy');
  const box = page.getByLabel('Also after reading the web');
  assert.equal(await box.isChecked(), false);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.x.input[3] > 0);
  await page.evaluate(async () => {
    me.watch();
    await me.frames(5);
    me.put('left', [-0.4, 0.9, -0.1], [0, 0, 0, 1]);
    me.put('right', [0.25, 1.2, -0.3], [0, 0, 0, 1]);
    await me.frames(5);
    await me.press('left', 'y-button', 60);
    await me.frames(20);
  });
  assert.equal(await say('shell'), 'It ran.');
  await page.evaluate(() => { const real = app.live.screenshot.bind(app.live); app.live.screenshot = async (...a) => ({ ...(await real(...a)), web: true }); window.real = real; });
  await say('photo');
  const answer = say('shell');
  assert.equal((await asked()).yes, 'Approve everything');
  await page.evaluate(() => new Promise((r) => { setTimeout(r, 900); }));
  writeFileSync('dist/shots/agent-panel-standing.jpg', Buffer.from((await page.evaluate(() => window.real(1024, { panel: true }))).image, 'base64'));
  await page.evaluate(async (s) => { await me.aim('right', me.at(me.seen(), s)); await me.press('right'); }, ASKED.allow);
  assert.equal(await answer, 'It ran.');
  assert.equal(await say('shell'), 'It ran.');
  assert.equal(await box.isChecked(), true);
  assert.equal(terminal.text.match(/keep approving everything/g).length, 1);
  assert.deepEqual(errors, []);
});

test('a page that goes away while it is asked has refused', { timeout: wait(60_000) }, async (t) => {
  const { page, say, asked, told, terminal } = await visit(t, ['--agent', 'codex']);
  await page.waitForFunction(() => app.live.state.agent.id === 'codex');
  say('shell').catch(() => {});
  await asked();
  await page.goto('about:blank');
  await terminal.until(/Refused/);
  for (let i = 0; i < 40 && !told().length; i++) await new Promise((r) => { setTimeout(r, 50); });
  assert.deepEqual(told(), ['decline']);
});

test('without --agent the page offers none of it', { timeout: wait(60_000) }, async (t) => {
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
