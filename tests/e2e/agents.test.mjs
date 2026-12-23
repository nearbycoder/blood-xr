// A person on a page, the live server, and a fake agent app that it starts: everything but the model.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { install } from '../fakes/kit.mjs';
import { copyRepo, openBrowser, pixels } from './live-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

async function serve(t, args) {
  const repo = copyRepo();
  t.after(repo.remove);
  const child = spawn(process.execPath, [join(repo.dir, 'tools/live/serve.mjs'), '--port', '0', ...args], { cwd: repo.dir, env: { ...process.env, BXR_LIVE_HOME: join(repo.dir, 'home') }, stdio: ['pipe', 'pipe', 'inherit'] });
  const ended = new Promise((done) => { child.on('exit', done); });
  t.after(async () => { child.kill('SIGTERM'); await ended; });
  const terminal = { text: '', type: (line) => child.stdin.write(`${line}\n`) };
  child.stdout.on('data', (d) => { terminal.text += d; });
  terminal.until = async (what) => { for (let i = 0; i < 200; i++) { const m = what.exec(terminal.text); if (m) return m; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error(`The terminal never said ${what}:\n${terminal.text}`); };
  const [, address] = await terminal.until(/Open +(\S+)/);
  return { terminal, address };
}

const state = (page, name) => page.waitForFunction(async (s) => (await import('/host/live/agent.js')).agent.state.state === s, name);
/** A press on a button of the panel, whose insides are closed to scripts: found by where it is. */
async function press(page, x, y) {
  const box = await page.locator('bxr-live-agent').boundingBox();
  await page.mouse.click(box.x + (x < 0 ? box.width + x : x), box.y + (y < 0 ? box.height + y : y));
}
async function type(page, words) {
  await page.mouse.click(120, 675);
  await page.keyboard.type(words);
  await page.keyboard.press('Enter');
}

test('choose an app on the page, ask it for a change, allow one request and stop it', { timeout: 60_000 }, async (t) => {
  const fakes = install(t);
  const { terminal, address } = await serve(t, ['--agent', 'ask']);
  const browser = await openBrowser();
  t.after(browser.close);
  const page = await browser.tab.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(address);
  await page.waitForFunction(() => document.querySelector('blood-xr')?.app?.live?.state.connected ?? window.app?.live?.state.connected, null, { timeout: 30_000 });
  await page.waitForFunction(async () => (await import('/host/live/agent.js')).agent.state.choices.length === 7);
  await page.evaluate(async () => {
    const { agent } = await import('/host/live/agent.js');
    window.heard = [];
    for (const kind of ['state', 'progress', 'request', 'resolved']) agent.addEventListener(kind, (e) => window.heard.push({ kind, ...e.detail }));
  });
  await page.locator('bxr-live-agent').waitFor();
  await page.screenshot({ path: 'dist/shots/agent-choose.png' });
  assert.equal(fakes.log.some((l) => l.got), false);

  await page.evaluate(async () => (await import('/host/live/agent.js')).agent.choose('codex'));
  await state(page, 'ready');
  await terminal.until(/Codex is ready/);
  const blue = async () => (await pixels(page, (await page.screenshot({ type: 'jpeg' })).toString('base64'))).blue;
  const before = await blue();
  await type(page, 'paint two of these blue');
  await page.waitForFunction(() => window.heard.some((m) => m.kind === 'progress' && m.done));
  await state(page, 'ready');
  const after = await blue();
  assert.ok(after > before + 500, `blue went from ${before} to ${after}`);
  await page.screenshot({ path: 'dist/shots/agent-answered.png' });

  const asked = (n) => page.waitForFunction((k) => window.heard.filter((m) => m.kind === 'request').length === k, n);
  const answered = (n) => page.waitForFunction((k) => { const all = window.heard.filter((m) => m.kind === 'resolved'); return all.length === k && all.at(-1); }, n).then((h) => h.jsonValue());
  await type(page, 'shell');
  await asked(1);
  await terminal.until(/Codex asks: Run a command\necho hi/);
  // Keys that were meant for the text box or the world must not allow it.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.screenshot({ path: 'dist/shots/agent-request.png' });
  assert.equal(await page.evaluate(() => window.heard.some((m) => m.kind === 'resolved')), false);
  await press(page, 130, -32);
  assert.equal((await answered(1)).allowed, true);
  await state(page, 'ready');

  await type(page, 'shell');
  await asked(2);
  await press(page, 40, -32);
  assert.equal((await answered(2)).allowed, false);
  await state(page, 'ready');

  await type(page, 'shell');
  await asked(3);
  terminal.type('yes');
  assert.equal((await answered(3)).allowed, true);
  await state(page, 'ready');

  await type(page, 'wait');
  await page.waitForFunction(() => window.heard.at(-1).text === 'Working on it');
  await page.screenshot({ path: 'dist/shots/agent-working.png' });
  await press(page, -40, 30);
  await page.waitForFunction(() => window.heard.some((m) => m.kind === 'progress' && m.stopped));
  await state(page, 'ready');
  await type(page, 'limit');
  await state(page, 'failed');
  await page.screenshot({ path: 'dist/shots/agent-limit.png' });
  assert.deepEqual(errors, []);
});

test('without --agent the page offers none of it', { timeout: 60_000 }, async (t) => {
  const fakes = install(t);
  const { address } = await serve(t, []);
  const browser = await openBrowser();
  t.after(browser.close);
  const page = await browser.tab.newPage();
  const loaded = [];
  page.on('request', (r) => loaded.push(new URL(r.url()).pathname));
  await page.goto(address);
  await page.locator('bxr-live-console').waitFor();
  assert.ok(!loaded.includes('/host/live/agent.js'));
  assert.equal(await page.locator('bxr-live-agent').count(), 0);
  assert.deepEqual(fakes.log, []);
});
