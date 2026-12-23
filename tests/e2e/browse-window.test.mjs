// The browser with a window on this computer's screen. It opens one behind whatever is there, so it runs
// only when asked for: BXR_TEST_WINDOW=1 node tools/test.mjs browse-window
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { Browser, ENGINES } from '../../tools/live/browse/browser.mjs';
import { BrowseService } from '../../tools/live/browse/service.mjs';
import { findChrome } from '../../tools/live/browse/chrome.mjs';
import { startSite } from '../fakes/site.mjs';
import { until, wait } from './browse-kit.mjs';

const skip = !process.env.BXR_TEST_WINDOW ? 'it opens a window: set BXR_TEST_WINDOW=1' : findChrome() ? false : 'Google Chrome is not installed';
let site, home, browser;
/** The app that has the keyboard, as macOS says. */
const front = () => { try { return execFileSync('/usr/bin/lsappinfo', ['info', '-only', 'pid', execFileSync('/usr/bin/lsappinfo', ['front']).toString().trim()]).toString().trim(); } catch { return ''; } };

before(async () => {
  if (skip) return;
  site = await startSite();
  home = mkdtempSync(join(tmpdir(), 'bxr-window-'));
  browser = new Browser({ home, also: [`127.0.0.1:${site.port}`], window: () => true });
});
after(async () => {
  await browser?.close();
  site?.close();
  if (home) rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

test('it opens, paints at the same size as without a window, and leaves the keyboard where it was', { skip }, async () => {
  const was = front(), sizes = [];
  browser.on('frame', (jpeg, n) => { sizes.push(size(jpeg)); browser.shown(n); });
  await browser.start(`${site.url}/`);
  await browser.watch(true);
  await until(() => sizes.length > 0 && browser.page.title === 'Pictures', 'a picture');
  assert.deepEqual(sizes.at(-1), [1536, 960]);
  await wait(3000);
  // Longer than Chrome takes to notice that nobody can see it.
  const before = sizes.length;
  await browser.go(`${site.url}/long`);
  await until(() => sizes.length > before && browser.page.title === 'Long', 'it still paints');
  browser.scroll(2);
  await until(() => /^At [1-9]/.test(browser.page.title), 'and moves');
  assert.equal(front(), was);
  assert.equal(statSync(join(home, 'browser')).mode & 0o777, 0o700);
});

test('nothing is saved, nothing is let in, and a tab that a page opens becomes this one', { skip }, async () => {
  await browser.go(`${site.url}/asks`);
  await until(() => /camera=no/.test(browser.page.title) && /place=no/.test(browser.page.title), 'both refused');
  await browser.go(`${site.url}/`);
  await until(() => browser.page.title === 'Pictures', 'the pictures');
  for (const what of ['press', 'release']) browser.input({ do: what, x: 850, y: 330 });
  await wait(500);
  assert.ok(!readdirSync(home, { recursive: true }).some((f) => /file\.bin|crdownload/.test(f)));
  for (const what of ['press', 'release']) browser.input({ do: what, x: 350, y: 330 });
  await until(() => browser.page.title === 'Popup', 'the other tab came here');
  await browser.close();
});

test('it keeps what it was told between two runs, waits at a question, and forgets when asked', { skip }, async () => {
  const cookies = [], { google } = ENGINES, was = { ...google };
  const extra = await startSite({ '/keeps': (req, res) => { cookies.push(req.headers.cookie ?? ''); res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'answered=yes; Max-Age=9999' }).end('<title>Keeps</title>'); } });
  const sent = [], peer = { page: 'one', name: 'test', ws: { send: (m) => sent.push(JSON.parse(m)), sendBytes() {} } };
  const bridge = { on() {}, once() {}, emit() {}, tell: (m) => sent.push(m) };
  const s = new BrowseService(bridge, home, { also: [`127.0.0.1:${extra.port}`], window: true, plucker: { folder: home } });
  const at = () => sent.findLast((m) => m.page)?.page;
  Object.assign(google, { home: `${extra.url}/`, find: `${extra.url}/sorry/index?q=`, refuses: /\/sorry\// });
  try {
    await s.show(peer, `${extra.url}/keeps`);
    await until(() => at()?.title === 'Keeps', 'the first visit');
    // Chrome writes its cookies down every half minute, and when it ends.
    await s.choose(false);
    await until(() => cookies.length === 2, 'the second, without a window');
    assert.deepEqual(cookies, ['', 'answered=yes']);
    await s.choose(true);
    await s.show(peer, 'red dragons');
    await until(() => sent.some((m) => m.asks?.who === 'Google' && m.asks.window && m.engine === 'Use Bing'), 'it says so');
    await wait(500);
    assert.match(at().address, /sorry/);
    google.find = `${extra.url}/found?q=`;
    s.heard({ do: 'input', input: { do: 'press', x: 100, y: 90 } }, peer);
    s.heard({ do: 'input', input: { do: 'release', x: 100, y: 90 } }, peer);
    await until(() => at().address === `${extra.url}/found?q=red+dragons`, 'the search goes on');
    await s.forget(peer);
    await s.show(peer, `${extra.url}/keeps`);
    await until(() => cookies.length >= 3 && at()?.title === 'Keeps', 'the first visit again');
    assert.equal(cookies.at(-1), '');
  } finally {
    Object.assign(google, was);
    await s.close();
    extra.close();
  }
});

/** How large a JPEG is. */
function size(b) {
  for (let at = 2; at < b.length; at += 2 + b.readUInt16BE(at + 2)) if (b[at + 1] >= 0xc0 && b[at + 1] <= 0xc2) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
  return null;
}
