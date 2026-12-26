// Every demo opens and runs without a complaint. Playing them is for each demo's own tests, which a
// machine without a GPU has to leave out.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

for (const name of readdirSync('demos').filter((d) => existsSync(`demos/${d}/index.html`))) {
  test(`${name} opens and draws`, async (t) => {
    const { page, errors, close } = await open(`/demos/${name}/`, { viewport: { width: 640, height: 360 } });
    t.after(close);
    const app = () => window.app ?? document.querySelector('blood-xr')?.app;
    // Shaders compile beside the frames, and the first page of a run finds none of them kept. Nothing is drawn until then.
    await page.waitForFunction(`(({ frames, renderer } = {}) => frames > 5 && renderer.stats.draws > 0)((${app})() ?? undefined)`, null, { timeout: 120_000 });
    const { draws, triangles } = await page.evaluate(`(({ draws, triangles }) => ({ draws, triangles }))((${app})().renderer.stats)`);
    assert.ok(draws > 0 && triangles > 0, `${draws} draws, ${triangles} triangles`);
    assert.deepEqual(errors, []);
  });
}
