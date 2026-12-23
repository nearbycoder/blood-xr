// The live server with a fake agent app that it starts, and a page of it.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { install } from '../fakes/kit.mjs';
import { copyRepo, openBrowser } from './live-kit.mjs';
import { person } from './live-panel-kit.mjs';

/** `again` is what an earlier one returned: the same project, address and memory, after it was ended. */
export async function serve(t, fakes, args, again) {
  const repo = again?.repo ?? copyRepo();
  if (!again) t.after(repo.remove);
  const child = spawn(process.execPath, [join(repo.dir, 'tools/live/serve.mjs'), '--port', again ? new URL(again.address).port : '0', ...args], { cwd: repo.dir, env: { ...process.env, BXR_LIVE_HOME: join(repo.dir, 'home') }, stdio: ['pipe', 'pipe', 'inherit'] });
  const ended = new Promise((done) => { child.on('exit', done); });
  const end = async () => { child.kill('SIGTERM'); await ended; };
  fakes.ends.push(end);
  const terminal = { text: '', type: (line) => child.stdin.write(`${line}\n`) };
  child.stdout.on('data', (d) => { terminal.text += d; });
  terminal.until = async (what) => { for (let i = 0; i < 200; i++) { const m = what.exec(terminal.text); if (m) return m; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error(`The terminal never said ${what}:\n${terminal.text}`); };
  const [, address] = await terminal.until(/Open +(\S+)/);
  return { terminal, address, dir: repo.dir, repo, end };
}

/** Opens a page of the server, with everything the page hears kept in `heard`. */
export async function visit(t, args, { headset = false } = {}) {
  const fakes = install(t);
  const server = await serve(t, fakes, args), { terminal, address, dir } = server;
  const browser = await openBrowser({ headset });
  t.after(browser.close);
  if (headset) await browser.tab.addInitScript(person);
  // Nothing outside the console can reach into it, and that goes for a test too.
  await browser.tab.addInitScript(() => { const real = Element.prototype.attachShadow; Element.prototype.attachShadow = function (how) { return real.call(this, { ...how, mode: 'open' }); }; });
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
  /** The computer's server ends and is started again. The page stays. */
  const restart = async () => {
    await server.end();
    await page.waitForFunction(() => !app.live.state.connected);
    const next = await serve(t, fakes, args, server);
    await page.waitForFunction(() => app.live.state.connected, null, { timeout: 30_000 });
    return next;
  };
  return { restart, address, dir, fakes, terminal, page, errors, choose, say, asked, told, tab: browser.tab };
}
