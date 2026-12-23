// Speaking to the browser with the computer's own recogniser: Chrome plays a spoken sentence into the page as
// its microphone, as it is in a Quest, whose browser records and has the computer listen.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ENGINES } from '../../tools/live/browse/browser.mjs';
import { findChrome } from '../../tools/live/browse/chrome.mjs';
import { Voice } from '../../tools/live/voice.mjs';
import { startSite } from '../fakes/site.mjs';
import { startWorld, until } from './browse-kit.mjs';

const skip = !findChrome() ? 'Google Chrome is not installed' : !new Voice('').available && 'this computer has no recogniser that tools/live/voice.mjs can use';

test('what is said shows while it is being said, and is then searched for', { skip, timeout: 90_000 }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'bxr-said-')), said = join(folder, 'said.wav');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // Quiet at the end, so that it isn't heard twice.
  execFileSync('say', ['-o', said, '--data-format=LEI16@48000', 'red dragons with golden wings [[slnc 9000]]']);
  const site = await startSite();
  t.after(() => site.close());
  const was = ENGINES.google.find;
  ENGINES.google.find = `${site.url}/found?q=`;
  t.after(() => { ENGINES.google.find = was; });
  const w = await startWorld({ site, open: { permissions: ['microphone'], args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${said}`] } });
  t.after(() => w.close());
  const { page, bridge } = w;
  await bridge.voice.prepare();
  await page.evaluate((to) => app.live.browse.show(to), `${site.url}/`);
  await until(() => page.evaluate(() => app.live.browse.page.title === 'Pictures' && app.live.voice.where.startsWith('Your voice goes to your own computer')), 'the page, and the computer to hear');
  await page.evaluate(() => {
    const { browse, voice } = app.live, start = voice.start;
    window.heard = [];
    voice.start = function (to) { return start.call(this, { ...to, heardSoFar: (text, final) => { window.heard.push([performance.now(), text]); to.heardSoFar(text, final); } }); };
    browse.talk(true, 'search');
  });
  await until(() => page.evaluate(() => window.heard.some(([, text]) => /red dragons/i.test(text))), 'words before the end');
  await until(() => page.evaluate(() => /wings/i.test(window.heard.at(-1)[1])), 'all of them');
  assert.equal(await page.evaluate(() => app.live.state.talking), false, 'the agent is not listening');
  const at = Date.now();
  await page.evaluate(() => app.live.browse.talk(false));
  await until(() => page.evaluate((to) => app.live.browse.page.address.toLowerCase() === to, `${site.url}/found?q=red+dragons+with+golden+wings`), 'the search');
  t.diagnostic(`${Date.now() - at} ms from letting go to the search; ${JSON.stringify(await page.evaluate(() => window.heard.map(([ms, text]) => [Math.round(ms - window.heard[0][0]), text])))}`);
});
