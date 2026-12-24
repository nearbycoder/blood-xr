// The real Chrome, driven the way the bridge drives it, on pages served from here.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { Browser, HEIGHT, WIDTH } from '../../tools/live/browse/browser.mjs';
import { findChrome } from '../../tools/live/browse/chrome.mjs';
import { startSite } from '../fakes/site.mjs';

const skip = findChrome() ? false : 'Google Chrome is not installed';
let site, other, browser, home;
const until = async (what, seconds = 10) => {
  for (const end = Date.now() + seconds * 1000; ;) {
    const got = await what();
    if (got) return got;
    if (Date.now() > end) assert.fail(`Never happened: ${what}. The page is ${JSON.stringify(browser.page)}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};
const go = async (path) => { await browser.go(site.url + path); await until(() => !browser.page.loading && browser.page.address === site.url + path); };
const click = (x, y) => { browser.input({ do: 'press', x, y }); browser.input({ do: 'release', x, y }); };

before(async () => {
  if (skip) return;
  // Stands for the bridge, a router, or anything else at home: not one of the addresses that are let through.
  other = await startSite();
  site = await startSite({
    '/away': (_, res) => res.writeHead(302, { location: `${other.url}/secret` }).end(),
    '/inside': (_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>Inside</title><img src="${other.url}/secret.png" onerror="document.title='Refused'" onload="document.title='Reached'"><script>fetch('${other.url}/secret').catch(()=>{});new WebSocket('${other.url.replace('http', 'ws')}/live/socket')</script><a href="${other.url}/secret.png"><img src="/small.png" style="position:absolute;left:50px;top:50px;width:200px;height:200px"></a>`),
  });
  home = mkdtempSync(join(tmpdir(), 'bxr-browse-'));
  browser = new Browser({ home, also: [`127.0.0.1:${site.port}`] });
  await browser.start(`${site.url}/`);
  await until(() => browser.page.title === 'Pictures');
});
after(async () => {
  await browser?.close();
  site?.close();
  other?.close();
  if (home) rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

test('its picture comes when something changes, and waits to be shown', { skip }, async () => {
  const frames = [];
  const take = (jpeg, n) => frames.push({ jpeg, n });
  browser.on('frame', take);
  let scrolls = 0;
  browser.on('scrolled', () => { scrolls++; });
  await browser.watch(true);
  await until(() => frames.length > 0);
  assert.equal(scrolls, 0, 'its first picture is no scroll');
  const { jpeg } = frames[0];
  assert.equal(jpeg.readUInt16BE(0), 0xffd8);
  for (let shown = 0, quiet = 0; quiet < 12; quiet++) { for (; shown < frames.length; shown++, quiet = 0) browser.shown(frames[shown].n); await new Promise((r) => setTimeout(r, 25)); }
  const still = frames.length;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(frames.length, still, 'nothing changes, nothing is sent');
  await go('/long');
  await until(() => frames.length > still);
  browser.shown(frames.at(-1).n);
  browser.scroll(1);
  await until(() => /^At [1-9]/.test(browser.page.title));
  browser.off('frame', take);
  await browser.watch(false);
});

test('pressing, typing, going back and forward', { skip }, async () => {
  await go('/');
  click(650, 330);
  await until(() => browser.page.typing);
  browser.input({ do: 'text', text: 'red dragons' });
  await until(() => browser.page.title === 'Typed red dragons');
  browser.input({ do: 'key', key: 'Backspace' });
  await until(() => browser.page.title === 'Typed red dragon');
  browser.input({ do: 'key', key: 'Enter' });
  await until(() => browser.page.address.endsWith('/long') && browser.page.back);
  assert.equal(await browser.back(), true);
  await until(() => browser.page.address.endsWith('/') && browser.page.forward);
  assert.equal(await browser.forward(), true);
  await until(() => browser.page.address.endsWith('/long'));
});

test('a link to another tab opens here, a question is answered, and nothing is saved', { skip }, async () => {
  await go('/');
  click(400, 430);
  await until(() => browser.page.title === 'After');
  click(900, 330);
  await until(() => site.asked.includes('/file.bin'));
  click(400, 330);
  await until(() => browser.page.address.endsWith('/popup') && browser.page.title === 'Popup');
  const files = readdirSync(home, { recursive: true }).map(String);
  assert.ok(!files.some((f) => /file\.bin|crdownload/.test(f)));
});

test('it has no camera, no microphone and no place', { skip }, async () => {
  await go('/asks');
  await until(() => /camera=no/.test(browser.page.title) && /place=no/.test(browser.page.title));
});

test('nothing on this computer or its network is reached, by redirect, picture, script, socket or plucking', { skip }, async () => {
  await browser.go(`${site.url}/away`);
  await until(() => !browser.page.loading);
  await go('/inside');
  await until(() => browser.page.title === 'Refused');
  const it = await browser.take(100, 100);
  assert.equal(it.type, 'png');
  await browser.go(`${other.url}/secret`);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(other.asked, []);
  await assert.rejects(browser.go('file:///etc/passwd'));
});

test('what is under a point, and the largest copy of it', { skip }, async () => {
  await go('/');
  const wide = (b) => b.readUInt32BE(16);
  const kind = async (x, y) => (await browser.look(x, y)).kind;
  assert.deepEqual([await kind(100, 100), await kind(150, 330), await kind(650, 330), await kind(500, 600), await kind(100, 430)], ['picture', 'link', 'field', 'page', 'model']);
  const plain = await browser.look(100, 100);
  assert.equal(plain.label, 'A red pear');
  assert.deepEqual(plain.rect, { x: 50, y: 50, w: 200, h: 200 });
  assert.equal(wide((await browser.take(100, 100)).bytes), 900, 'the widest of a srcset');
  assert.equal(wide((await browser.take(400, 100)).bytes), 900, 'the original a search page names');
  const behind = await browser.take(650, 150);
  assert.equal(wide(behind.bytes), 900, 'a background with words over it');
  const drawn = await browser.take(900, 150);
  assert.equal(drawn.from, 'screen');
  assert.ok(wide(drawn.bytes) >= 900, `${wide(drawn.bytes)}`);
  const piece = await browser.take(500, 580);
  assert.equal(piece.kind, 'page');
  assert.equal(piece.type, 'png');
  assert.ok(WIDTH > 0 && HEIGHT > 0);
});

test('a picture in a frame, fitted into its box, or under a link is found too', { skip }, async () => {
  await go('/results');
  const opened = await until(async () => { const it = await browser.look(400, 200); return it.kind === 'picture' && it.shown[0] ? it : null; });
  assert.equal(opened.label, 'Fitted');
  // 300 high in a box 580 wide, inside a frame with an edge of 10.
  assert.deepEqual(opened.rect, { x: 250, y: 50, w: 300, h: 300 });
  const deaf = await browser.look(850, 150);
  assert.deepEqual([deaf.kind, deaf.label, deaf.rect.x], ['picture', 'Deaf', 750]);
});

test('it closes by itself when nobody uses it, and opens again', { skip }, async () => {
  const mine = new Browser({ home: mkdtempSync(join(home, 'idle-')), also: [`127.0.0.1:${site.port}`], idle: 1500 });
  const closed = new Promise((done) => mine.once('closed', done));
  await mine.start(`${site.url}/long`);
  assert.equal(await closed, 'idle');
  assert.equal(mine.open, false);
  await mine.start(`${site.url}/long`);
  assert.equal(mine.open, true);
  await mine.close();
});
