import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

test('hello runs on a flat page', async (t) => {
  const { page, errors, close } = await open('/demos/hello/');
  t.after(close);
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 30);
  await page.screenshot({ path: 'dist/shots/hello-flat.png' });
  assert.deepEqual(errors, []);
});

test('hello renders both eyes in a headset', async (t) => {
  const { page, errors, close } = await open('/demos/hello/', { headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => {
    const { app } = document.querySelector('blood-xr');
    return app?.session && app.frames > 60;
  });
  assert.equal(await page.evaluate(() => document.querySelector('blood-xr').app.x.input[2]), 2);
  await page.screenshot({ path: 'dist/shots/hello-xr.png' });
  assert.deepEqual(errors, []);
});
