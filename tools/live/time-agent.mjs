// How long a person waits for their agent: node tools/live/time-agent.mjs [--agent claude] [--model sonnet] [--effort low] [--only hat]
//
// Or in another world, with your own words: --experience atrium --say "Make this wall blue." [--at 640,300]
// Beside something that takes long: --beside "Remodel the car." says that first, and the rest --after
// seconds later (20). Then it waits until that is finished, --wait minutes at most (28), and says what came of it. May be given twice.
// With --shots folder there is a picture after each change, and with --keep folder what was asked of the world.
//
// Opens demos/hello in Chrome, says a few ordinary things to the real agent app, and prints when the
// world changed, when the answer began, and when the turn was over. It uses the person's own plan,
// a turn for each sentence. It works on a copy, so nothing here is changed.
import { constants, cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { copyRepo, openBrowser } from '../../tests/e2e/live-kit.mjs';

const CUBE = [640, 435], FLOOR = [640, 700];
const SAID = [
  ['blue', CUBE, 'Make this cube blue.'],
  ['floor', FLOOR, 'Make this floor dark green.'],
  ['big', CUBE, 'Make it twice as big.'],
  ['hat', CUBE, 'Put a little top hat on this one.'],
  ['faster', CUBE, 'Make the ring turn faster.'],
  ['night', CUBE, 'Make it night.'],
  ['code', CUBE, 'Make all the cubes bob up and down.'],
];

const { values: o } = parseArgs({ options: { agent: { type: 'string', default: 'claude' }, model: { type: 'string' }, effort: { type: 'string' }, only: { type: 'string' }, shots: { type: 'string' }, keep: { type: 'string' }, experience: { type: 'string', default: 'hello' }, say: { type: 'string', multiple: true }, beside: { type: 'string', multiple: true, default: [] }, after: { type: 'string', default: '20' }, wait: { type: 'string', default: '28' }, at: { type: 'string', default: '640,360' } } });
const said = o.say ? o.say.map((words, i) => [`said-${i + 1}`, o.at.split(',').map(Number), words]) : SAID;
const repo = copyRepo(), home = mkdtempSync(join(tmpdir(), 'bxr-time-'));
const { Bridge } = await import(join(repo.dir, 'tools/live/bridge.mjs'));
const { Host } = await import(join(repo.dir, 'tools/live/agents/host.mjs'));
// What somebody at work here would have too, to look at what they make.
if (o.beside.length) for (const part of ['docs', 'tests', 'node_modules', 'templates', 'fixtures', 'CLAUDE.md', 'AGENTS.md', 'README.md', 'LICENSE', 'site', 'index.html', 'package-lock.json']) if (existsSync(part) && part) cpSync(part, join(repo.dir, part), { recursive: true, force: false, mode: constants.COPYFILE_FICLONE });
process.env.BXR_LIVE_HOME = join(repo.dir, 'home');
process.env.BXR_LIVE_VOICE = 'off';
const bridge = await Bridge.start({ experience: o.experience, port: 0 });
const host = new Host(bridge, { home, model: o.model, effort: o.effort, allowAll: true });
const browser = await openBrowser();
const page = await browser.tab.newPage();
try {
  await page.goto(`${bridge.addresses[0]}/demos/${o.experience}/#pair=${bridge.pairing.link()}`);
  await page.waitForFunction(() => window.app?.live?.state.connected, null, { timeout: 60_000 });
  await host.choose(o.agent);
  await new Promise((done) => { setTimeout(done, 3000); });

  let from = 0, row = null;
  const since = () => (performance.now() - from) / 1000;
  const { ask } = bridge;
  // What comes from the background: each new code in the world, and each sentence about it.
  const arrivals = [], began = Date.now();
  bridge.ask = async (peer, method, params, timeout) => {
    if (o.beside.length && (method === 'reload' || (method === 'say' && !row))) {
      const reply = await ask.call(bridge, peer, method, params, timeout), at = ((Date.now() - began) / 1000).toFixed(0);
      arrivals.push(`${at} s: ${method === 'say' ? `"${params.text}"` : `new code${reply?.ok === false ? ', which failed' : ''}`}`);
      if (o.shots && method === 'reload') await page.screenshot({ path: join(o.shots, `arrived-${at}.png`) });
      if (row && method === 'reload') { row.changed ??= since(); row.last = since(); row.steps.push(row.last.toFixed(1)); }
      return reply;
    }
    // Measure the first substantial geometry change as well as the end of a sliced build.
    const current = row;
    if (current && current.visible === undefined && [].concat(params?.request ?? []).some((r) => ['model', 'workshop'].includes(r?.op))) {
      const triangles = await page.evaluate(() => app.renderer.stats.triangles);
      void page.waitForFunction((n) => Math.abs(app.renderer.stats.triangles - n) > 400, triangles, { timeout: 5000 })
        .then(() => { if (current === row) current.visible ??= since(); }, () => {});
    }
    const reply = await ask.call(bridge, peer, method, params, timeout);
    if (!row) return reply;
    if (method === 'say') row.answer ??= since();
    const drawn = params?.request?.op === 'tool' ? params.request.args : params?.request;
    if ((drawn?.op === 'draft' || drawn?.draft) && !drawn.drop && reply?.reply?.ok) { row.drafts.push(since().toFixed(1)); if (o.shots && row.drafts.length % 3 === 1) await page.screenshot({ path: join(o.shots, `draft-${row.key}-${row.drafts.length}.png`) }); }
    const ops = [].concat(params?.request ?? []).filter((r) => !r.args?.draft).map((r) => r.op);
    if (method === 'reload' || ops.some((op) => ['set', 'spawn', 'despawn', 'model', 'workshop', 'material', 'env', 'paint', 'tool'].includes(op))) { if (reply?.reply?.ok !== false) { row.changed ??= since(); row.last = since(); row.steps.push(row.last.toFixed(1)); if (o.keep) writeFileSync(join(o.keep, `${row.key}-${row.steps.length}.json`), JSON.stringify({ at: row.last, request: params.request, reply: reply?.reply }, null, 1)); if (o.shots) await page.screenshot({ path: join(o.shots, `time-${row.key}-${row.steps.length}.png`) }); } else row.failed.push(`${JSON.stringify(params.request).slice(0, 200)} -> ${reply?.reply?.error}`); }
    return reply;
  };
  const { tell } = bridge;
  bridge.tell = (m) => { if (m.type === 'agent_progress' && m.doing) row?.did.push(m.doing); return tell.call(bridge, m); };

  const s = (v) => (v === undefined ? '-' : v.toFixed(1)).padStart(7);
  console.log(`${host.state.name}, ${host.state.model}${host.state.effort ? `, ${host.state.effort} effort` : ''}. Seconds from the end of the sentence, with a load of ${loadavg()[0].toFixed(0)} on this computer:`);
  console.log('changed  answer    over');
  const total = [0, 0, 0];
  const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
  const jobs = () => host.jobs.list.map((j) => `${j.id} ${j.state}, ${((j.ended ?? Date.now()) - j.began) / 1000 | 0} s, "${j.title}": ${j.live ? j.row().doing : `${j.result} [${j.files.join(', ')}]`}`).join('\n  ');
  for (const words of o.beside) {
    from = performance.now();
    const before = host.jobs.list.length;
    row = { key: 'beside', did: [], failed: [], steps: [], drafts: [] };
    await page.evaluate((w) => { app.live.say(w); }, words);
    await wait(Number(o.after) * 1000);
    // Another one begins once this has been handed over.
    for (let i = 0; i < 60 && host.jobs.list.length === before; i++) await wait(500);
    console.log(`${[row.changed, row.answer].map(s).join(' ')}         ${words}  [${row.did.join(', ')}]\n  ${jobs() || 'It was not handed over, and goes on.'}`);
    row = null;
  }
  const chosen = said.filter(([key]) => !o.only || o.only.split(',').includes(key));
  for (const [key, [x, y], words] of chosen) {
    await page.mouse.move(x, y);
    await page.waitForTimeout(300);
    row = { key, did: [], failed: [], steps: [], drafts: [] };
    const over = new Promise((done) => { const f = (state) => { if (['ready', 'failed'].includes(state.state)) { host.off('state', f); done(); } }; host.on('state', f); });
    const reply = page.evaluate((w) => new Promise((done) => { app.live.addEventListener('reply', (e) => done(e.detail.text), { once: true }); app.live.say(w); }), words);
    from = performance.now();
    const timed = o.shots ? [5, 30].map(seconds => setTimeout(async () => {
      try {
        const { image } = await page.evaluate(() => app.live.screenshot(1600));
        writeFileSync(join(o.shots, `world-${key}-${seconds}s.jpg`), Buffer.from(image, 'base64'));
      } catch { /* The page may have closed. */ }
    }, seconds * 1000)) : [];
    const text = await reply;
    await over;
    timed.forEach(clearTimeout);
    const took = [row.changed, row.answer, since()];
    took.forEach((v, i) => { total[i] += v ?? 0; });
    console.log(`${took.map(s).join(' ')}   ${words}  [${row.did.join(', ')}]${row.steps.length > 1 ? ` changed at ${row.steps.join(', ')}` : ''}${row.drafts.length ? ` and as it was written at ${row.drafts.join(', ')}` : ''}${row.failed.map((f) => `\n${' '.repeat(26)}failed: ${f}`).join('')}\n${' '.repeat(26)}${text}`);
    if (row.visible) console.log(`  First geometry at ${row.visible.toFixed(2)} s`);
    if (o.shots) {
      await page.screenshot({ path: join(o.shots, `time-${key}.png`) });
      const { image } = await page.evaluate(() => app.live.screenshot(1600));
      writeFileSync(join(o.shots, `world-${key}.jpg`), Buffer.from(image, 'base64'));
    }
    row = null;
    await page.waitForTimeout(1500);
  }
  console.log(`${total.map((v) => s(v / chosen.length)).join(' ')}   on average`);
  if (o.beside.length) {
    console.log(`Meanwhile, with a load of ${loadavg()[0].toFixed(0)}:\n  ${jobs()}`);
    const end = Date.now() + Number(o.wait) * 60_000;
    while (host.jobs.list.some((j) => j.live) && Date.now() < end) await wait(1000);
    await wait(8000);
    console.log(`At the end:\n  ${jobs()}\nWhat came from there, in seconds from the start:\n  ${arrivals.join('\n  ')}`);
    if (o.shots) {
      const { image } = await page.evaluate(() => app.live.screenshot(1600));
      writeFileSync(join(o.shots, 'beside-after.jpg'), Buffer.from(image, 'base64'));
    }
  }
} finally {
  await browser.close();
  await host.close();
  await bridge.close();
  repo.remove();
  rmSync(home, { recursive: true, force: true });
}
process.exit();
