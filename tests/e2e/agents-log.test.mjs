// The whole conversation on the page: scrolled back, opened up, after a reload and on another device.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { wait } from './browser.mjs';
import { visit } from './agents-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

/** The console's parts, and where its list is. */
const parts = (page) => {
  const c = page.locator('bxr-live-console');
  return {
    list: c.locator('ol'), latest: c.getByRole('button', { name: /Latest/ }), step: (words) => c.locator('button.step', { hasText: words }).last(),
    show: c.getByLabel('How much to show'), anew: c.getByRole('button', { name: 'New conversation' }), inside: c.locator('.inside'),
    at: () => c.locator('ol').evaluate((l) => ({ top: l.scrollTop, left: Math.round(l.scrollHeight - l.scrollTop - l.clientHeight), lines: l.querySelectorAll('li:not(.coming)').length })),
  };
};

test('what an agent did is on the page step by step, and opens', { timeout: wait(90_000) }, async (t) => {
  const { page, say, errors, asked } = await visit(t, ['--agent', 'codex']);
  await page.waitForFunction(() => app.live.state.agent.id === 'codex');
  const c = parts(page);
  await say('tour');
  const lines = () => c.list.evaluate((l) => [...l.querySelectorAll('li:not([hidden])')].map((e) => [e.className, e.querySelector('b')?.textContent ?? e.textContent, e.querySelector('.what')?.textContent ?? '']));
  assert.deepEqual(await lines(), [
    ['you', 'tour', ''], ['remark', 'I will have a look first.', ''], ['step done', 'Looked at a picture', ''],
    ['step done', 'Changed the code', 'wrote notes.md'], ['step done', 'Changed the code', '1 edit in notes.md'], ['step failed', 'Reading the code', 'nothing.md'], ['agent', 'That was the tour.', ''],
  ]);
  await page.screenshot({ path: 'dist/shots/log-steps.png' });

  await c.step('Looked at a picture').click();
  await page.waitForFunction(() => document.querySelector('bxr-live-console').shadowRoot.querySelector('.inside img')?.naturalWidth === 256);
  await page.screenshot({ path: 'dist/shots/log-picture.png' });
  await c.step('Looked at a picture').click();
  await c.step('1 edit in notes.md').click();
  await c.inside.locator('.add').waitFor();
  assert.deepEqual(await c.inside.locator('.diff span').allTextContents(), ['-Line 7 of what\n', '+Line seven of <b>what</b>\n'], 'what somebody wrote is never markup');
  await page.screenshot({ path: 'dist/shots/log-diff.png' });
  await c.step('1 edit in notes.md').click();

  await c.step('wrote notes.md').click();
  await c.inside.getByRole('button', { name: /Show more/ }).click();
  await page.waitForFunction(() => app.live.log.lines.some((l) => l.parts?.[0].text.length === 12_000));
  assert.match(await c.inside.locator('.diff').textContent(), /Line 200 of/);
  await c.step('wrote notes.md').click();

  // A clock while it goes on, and what came of it.
  const answer = say('shell');
  await asked();
  await c.step('Running a command').locator('time', { hasText: /^\d s$/ }).waitFor();
  await page.screenshot({ path: 'dist/shots/log-running.png' });
  await page.evaluate(() => app.live.decide(true));
  await answer;
  await c.step('Ran a command').click();
  await c.inside.getByText('hi <b>there</b>', { exact: true }).waitFor();

  await c.show.selectOption('all');
  await c.list.locator('.peek', { hasText: 'Line seven' }).waitFor();
  await page.screenshot({ path: 'dist/shots/log-everything.png' });
  await c.show.selectOption('answers');
  assert.deepEqual((await lines()).map((l) => l[0]), ['you', 'agent', 'you', 'agent']);
  assert.deepEqual(errors, []);
});

test('it stays where it was scrolled to, and all of it is there after a reload and on another page', { timeout: wait(90_000) }, async (t) => {
  const { page, say, address, errors } = await visit(t, ['--agent', 'codex']);
  await page.waitForFunction(() => app.live.state.agent.id === 'codex');
  const c = parts(page);
  for (let i = 0; i < 25; i++) await say('paint this blue');
  assert.ok((await c.at()).left <= 1, 'it follows what is new');
  assert.equal(await c.latest.isVisible(), false);

  await c.list.hover();
  await page.mouse.wheel(0, -400);
  await c.latest.waitFor();
  const seen = () => c.list.evaluate((l) => { const top = l.getBoundingClientRect().top; const e = [...l.children].find((x) => x.getBoundingClientRect().bottom > top); return [e.textContent, Math.round(e.getBoundingClientRect().top - top), [...l.children].indexOf(e)]; });
  const before = await seen();
  await say('hello');
  assert.deepEqual(await seen(), before, 'new lines come below, out of sight');
  await page.screenshot({ path: 'dist/shots/log-scrolled.png' });
  await c.latest.click();
  assert.ok((await c.at()).left <= 1);

  await page.reload();
  await page.waitForFunction(() => app?.live?.log.lines.length === 40);
  assert.ok((await c.at()).left <= 1);
  await c.list.hover();
  for (let i = 0; i < 40 && (await c.at()).lines < 77; i++) { await page.mouse.wheel(0, -1500); await page.waitForTimeout(50); }
  assert.equal((await c.at()).lines, 77, 'three for each of 25, and two');
  assert.deepEqual(await page.evaluate(() => app.live.log.lines.map((l) => l.n)), Array.from({ length: 77 }, (_, i) => i + 1));

  const other = await page.context().newPage();
  await other.goto(address);
  await other.waitForFunction(() => app?.live?.log.lines.length === 40);
  await say('hello again');
  await other.waitForFunction(() => app.live.log.lines.at(-1).text === 'Hello there.');

  await c.anew.click();
  for (const p of [page, other]) await p.waitForFunction(() => app.live.log.lines.length === 0);
  assert.deepEqual(errors, []);
});
