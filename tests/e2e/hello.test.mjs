import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

test('hello runs on a flat page', async () => {
  const { page, errors, close } = await open('/demos/hello/');
  await page.waitForFunction(() => window.app?.frames > 30);
  await page.screenshot({ path: 'dist/shots/hello-flat.png' });
  assert.deepEqual(errors, []);
  await close();
});

test('hello renders both eyes in a headset', async () => {
  const { page, errors, close } = await open('/demos/hello/', { headset: true });
  await page.waitForFunction(() => window.app && !document.querySelector('button').hidden);
  await page.click('button');
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  assert.equal(await page.evaluate(() => window.app.x.input[2]), 2);
  await page.screenshot({ path: 'dist/shots/hello-xr.png' });
  assert.deepEqual(errors, []);
  await close();
});
