// Chrome with an emulated headset. `flat` runs on the real GPU; `multiview` uses a software GPU that
// supports OVR_multiview2, so that path can be tested off-headset. With BXR_GPU=software in the
// environment everything runs on that software GPU, which is how a machine without a GPU does it.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { serve } from '../../tools/serve.mjs';

const iwer = readFileSync(new URL('../../node_modules/iwer/build/iwer.min.js', import.meta.url), 'utf8');

const everywhere = process.env.BXR_GPU === 'software';
const SOFTWARE = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

/** Chrome's arguments for this machine. */
export const chromeArgs = ({ multiview = false } = {}) => [
  '--enable-unsafe-webgpu',
  ...(multiview || everywhere ? SOFTWARE : []),
];

// A quarter of the pixels each way, so that a processor can keep up. Pages still measure in CSS pixels,
// so what is clicked and where doesn't change.
const COARSE = everywhere ? { deviceScaleFactor: 0.25 } : {};

/** Waits until a new page has been drawn. Chrome drops keys that arrive before that. */
export const drawn = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/**
 * Opens a page of the repository, or of another checkout at `root`. `before(page)` can add scripts that run before
 * the page's own.
 */
export async function open(path, { headset = false, device = 'metaQuest3', multiview = false, hint = false, viewport = { width: 1280, height: 720 }, root = null, before = null } = {}) {
  const { server, port } = await (root ? (await import(pathToFileURL(`${root}/tools/serve.mjs`).href)).serve : serve)();
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: chromeArgs({ multiview }) });
  const page = await browser.newPage({ viewport, ...COARSE });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Chrome asks for an icon by itself where a page names none, and as late as it likes.
  page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && errors.push(m.text()));
  if (headset) {
    await page.addInitScript({
      content: `${iwer};
        // The emulator doesn't know ☰. A real Quest 3 lists it thirteenth, after five that have no name.
        const { buttons } = IWER.${device}.controllerConfig.layout.left.gamepad;
        if (buttons.length === 7) for (const id of ['7', '8', '9', '10', '11', 'menu']) buttons.push({ id, type: 'binary' });
        window.headset = new IWER.XRDevice(IWER.${device});
        window.headset.installRuntime({ forceInstall: true });
        window.headset.position.set(0, 1.6, 0);`,
    });
    // The menu's hint for a first visit would be in every picture.
    if (!hint) await page.addInitScript(() => { try { localStorage.setItem('bxr.menu', 'seen'); } catch { /* about:blank */ } });
  }
  await before?.(page);
  await page.goto(`http://localhost:${port}${path}`);
  return { page, errors, close: async () => { await browser.close(); server.close(); } };
}
