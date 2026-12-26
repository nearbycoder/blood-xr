// A bridge of this repository, in this process, with its browser let through to a site of the test's own.
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { board, Plucker } from '../../tools/live/browse/pluck.mjs';
import { Shaper } from '../../tools/live/browse/shaper.mjs';
import { SCULPT } from '../../tools/build.mjs';
import { Bridge } from '../../tools/live/bridge.mjs';
import { openBrowser } from './live-kit.mjs';
import { person } from './live-panel-kit.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(what, why = String(what), seconds = 20) {
  for (const end = Date.now() + seconds * 1000; ;) {
    const got = await what();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Never happened: ${why}`);
    await wait(30);
  }
}

/** A place on the page, 1024 by 640, as it stands in the room in front of a level head at 1.6 m. */
export const spot = (x, y, out = 0) => [(x / 1024 - 0.5) * 1.6, 1.54 + (0.5 - y / 640), -1.5 + out];

/** In place of the computer's recogniser and models: everything is a board, and no two are alike. */
export function standIn(home, more) {
  const cutter = {
    available: true, start: async () => {}, cuts: [],
    async cut(file, folder, at) {
      this.cuts.push({ file, at });
      copyFileSync(file, join(folder, 'look-1.png'));
      copyFileSync(file, join(folder, 'cut.png'));
      writeFileSync(join(folder, '1.figure'), board('look-1.png', 1, 1));
      return { subject: [0.25, 0.25, 0.5, 0.5], picture: [900, 900], labels: ['plant', 'pear'] };
    },
  };
  return Object.assign(new Plucker(join(home, 'plucked'), home, { cutter, ...more }), { cutter });
}

export async function startWorld({ site, headset = true, experience = 'hello', browse = {}, home: given, open = {}, shapes = null } = {}) {
  const home = given ?? mkdtempSync(join(tmpdir(), 'bxr-browse-'));
  // `shapes`: the stand-in for the model that makes whole things, and whether they have agreed to it.
  const shaper = shapes && new Shaper(home, join(home, 'plucked'), {
    ...shapes, possible: true, run: { exe: [process.execPath, join(root, 'tests/fakes/shape.mjs'), home] }, code: async () => (await bridge.builder.current(SCULPT)).bytes,
  });
  const bridge = await Bridge.start({ root, port: 0, home, watch: false, experience, browse: { plucker: standIn(home, { solid: shaper }), shaper, ...(site ? { also: [`127.0.0.1:${site.port}`] } : {}), ...browse } });
  const { tab, close } = await openBrowser({ headset, ...open });
  await tab.addInitScript(person);
  const end = async () => {
    await close();
    await bridge.close();
    if (!given) rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  };
  const page = await tab.newPage();
  const errors = [];
  try {
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${bridge.addresses[0]}/demos/${experience}/#pair=${bridge.pairing.link()}`);
    await page.waitForFunction(() => window.app?.live?.state.connected, null, { timeout: 60_000 });
    if (headset) {
      await page.waitForFunction(() => document.querySelector('blood-xr')?.app?.canEnter !== false);
      await page.locator('button', { hasText: 'Enter VR' }).first().click();
      await page.waitForFunction(() => app.x.input[3] === 1);
      // The left hand rests out of the way.
      await page.evaluate(async () => { me.watch(); me.put('left', [-0.4, 0.8, 0.2]); await me.aim('left', [-1, 0, 0.5]); me.put('right', [0.2, 1.3, -0.2]); });
    }
  } catch (e) {
    // A Chrome that is left running would keep the tests from ever ending.
    await end();
    throw e;
  }
  return {
    bridge, page, errors, home,
    /** What the left eye sees, with the panels in it. */
    async shot(file, size = 1600) {
      const image = await page.evaluate((n) => app.live.screenshot(n, { panel: true }).then((r) => r.image), size);
      writeFileSync(file, Buffer.from(image, 'base64'));
    },
    close: end,
  };
}
