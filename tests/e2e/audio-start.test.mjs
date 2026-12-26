import assert from 'node:assert/strict';
import test from 'node:test';
import { open } from './browser.mjs';
import { buildPortal } from './portal.mjs';

buildPortal();

async function stage(t, html) {
  const { page, errors, close } = await open('/assets/icon.svg');
  t.after(close);
  await page.route('**/start-audio.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="icon" href="data:,">
      <style>body { margin: 0; } blood-xr { display: block; width: 100%; height: 35vh; }</style>
      ${html}<script type="module" src="/host/element.js"></script>`,
  }));
  await page.goto(new URL('/start-audio.html', page.url()).href);
  errors.length = 0;
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 10);
  return { page, errors };
}

test('audio: a first game key wakes a full page, other keys and typing do not', async (t) => {
  const { page, errors } = await stage(t,
    '<input style="position:absolute" id="field"><blood-xr style="height:100vh" src="/dist/portal.wasm"></blood-xr>');
  const active = () => page.evaluate(() => document.querySelector('blood-xr').app.audio.running);
  await page.focus('#field');
  await page.keyboard.press('w');
  assert.equal(await active(), false);
  await page.evaluate(() => document.querySelector('#field').blur());
  await page.keyboard.press('j');
  assert.equal(await active(), false);
  await page.keyboard.press('w');
  await page.waitForTimeout(600);
  assert.equal(await active(), true, 'the game accepted W but is silent');
  assert.deepEqual(errors, []);
});

test('audio: Start enables just the experience pressed, with no second gesture', async (t) => {
  const { page, errors } = await stage(t,
    '<blood-xr src="/dist/portal.wasm"></blood-xr><blood-xr activate="click" src="/dist/portal.wasm" aria-label="Other"></blood-xr>');
  await page.getByRole('button', { name: 'Start: Other' }).click();
  await page.waitForFunction(() => document.querySelectorAll('blood-xr')[1].app?.frames > 10);
  const active = await page.evaluate(() => Array.from(document.querySelectorAll('blood-xr'), (el) => el.app.audio.running));
  assert.deepEqual(active, [false, true]);
  assert.deepEqual(errors, []);
});
