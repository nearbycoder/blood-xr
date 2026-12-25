// One visit, then no network; and an update that never mixes with what came before.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { makeInstallable } from '../../host/pwa/build.mjs';
import { chromeArgs, headless } from './browser.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

/** A copy of the site as it would be published, under a subfolder, on a server that can be cut off. */
async function publish(t) {
  const site = mkdtempSync(join(tmpdir(), 'blood-xr-'));
  for (const part of ['host', 'assets', 'demos/hello', 'dist/hello.wasm', 'dist/menu.wasm', 'site/worlds.json']) cpSync(join(root, part), join(site, part), { recursive: true });
  const folder = join(site, 'demos/hello');
  const build = () => makeInstallable({ folder, root: site });
  const asked = [];
  const server = createServer((req, res) => {
    let path = new URL(req.url, 'http://x').pathname.replace(/^\/blood-xr\//, '/');
    if (path.endsWith('/')) path += 'index.html';
    asked.push(path);
    try {
      const body = readFileSync(join(site, path));
      // Long-lived, as a careless host would have it. The worker must see through that.
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'max-age=3600' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  const listen = (port) => new Promise((done) => server.listen(port, '127.0.0.1', done));
  await listen(0);
  const { port } = server.address();
  // A made-up name, because on localhost nothing is kept.
  const origin = `http://blood-xr.test:${port}`;
  const browser = await chromium.launch({
    channel: 'chrome', headless,
    args: [...chromeArgs(), '--host-resolver-rules=MAP blood-xr.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${origin}`],
  });
  const context = await browser.newContext();
  t.after(async () => {
    await browser.close();
    server.close();
    rmSync(site, { recursive: true });
  });
  const edit = (path, from, to) => {
    const text = readFileSync(join(site, path), 'utf8');
    assert.ok(text.includes(from));
    writeFileSync(join(site, path), text.replace(from, to));
  };
  return {
    context, folder, asked, build, edit, port,
    address: `${origin}/blood-xr/demos/hello/`,
    cut: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
    mend: () => listen(port),
  };
}

const running = (page) => page.waitForFunction(() => document.querySelector('blood-xr')?.app?.frames > 5);
const installed = (page) => page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  return (await caches.keys()).filter((name) => name.startsWith('blood-xr:'));
});

test('opens without a network after one visit, and can be installed', async (t) => {
  const { context, address, build, asked, cut } = await publish(t);
  const { files } = build();
  const page = await context.newPage();
  await page.goto(address);
  await running(page);
  const caches = await installed(page);
  assert.equal(caches.length, 1);
  assert.ok(caches[0].startsWith('blood-xr:/blood-xr/demos/hello/:'), caches[0]);
  // Everything the page asked for is something the builder found.
  const own = new Set(files.map((file) => new URL(file, address).pathname.replace(/^\/blood-xr/, '').replace(/\/$/, '/index.html')));
  for (const path of asked) assert.ok(own.has(path) || path.endsWith('/sw.js') || path === '/favicon.ico', path);

  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  // A private window can't install anything. Nothing else may stand in the way.
  assert.deepEqual(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito'), []);

  await cut();
  await page.reload();
  await running(page);
  const again = await context.newPage();
  await again.goto(`${address}?from=home#top`);
  await running(again);
  assert.equal(await again.title(), 'Hello, Blood XR');
});

test('an update waits for the old pages to go, and is taken whole or not at all', async (t) => {
  const { context, address, build, edit } = await publish(t);
  edit('host/abi.js', 'export const', 'globalThis.hostVersion = 1;\nexport const');
  edit('demos/hello/index.html', 'Hello, Blood XR', 'One');
  build();
  const page = await context.newPage();
  await page.goto(address);
  await running(page);
  await installed(page);
  const state = (p) => p.evaluate(() => [document.title, window.hostVersion]);

  // Half an upload: the page and a module are new, but the worker's list is not written yet.
  edit('host/abi.js', 'hostVersion = 1', 'hostVersion = 2');
  edit('demos/hello/index.html', 'One', 'Two');
  await page.reload();
  await running(page);
  assert.deepEqual(await state(page), ['One', 1]);

  // The list arrives, and then a module turns out not to match it. The old version stays.
  build();
  edit('host/abi.js', 'hostVersion = 2', 'hostVersion = 3');
  const update = () => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update().catch(() => {});
    const worker = registration.installing;
    if (worker) await new Promise((done) => worker.addEventListener('statechange', done, { once: true }));
    return [Boolean(registration.waiting), (await caches.keys()).length];
  });
  assert.deepEqual(await update(), [false, 1]);
  await page.reload();
  await running(page);
  assert.deepEqual(await state(page), ['One', 1]);

  // Now it all fits. With two pages open, neither is changed under the person's feet.
  build();
  assert.deepEqual(await update(), [true, 2]);
  const other = await context.newPage();
  await other.goto(address);
  await running(other);
  assert.deepEqual(await state(other), ['One', 1]);
  await other.reload();
  await running(other);
  assert.deepEqual(await state(other), ['One', 1]);
  await other.close();
  // A tab left behind another may not draw until it is brought forward.
  await page.bringToFront();

  // One page, reloaded: there is nothing left to mix.
  await page.waitForTimeout(200);
  await page.reload();
  await page.waitForFunction(() => document.title === 'Two');
  await running(page);
  assert.deepEqual(await state(page), ['Two', 3]);
  assert.equal((await installed(page)).length, 1);
});

test('nothing is kept on localhost, and what was left there is cleared', async (t) => {
  const { context, build, port } = await publish(t);
  build();
  const page = await context.newPage();
  await page.goto(`http://localhost:${port}/blood-xr/demos/hello/`);
  await running(page);
  await page.waitForTimeout(500);
  const kept = () => page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, (await caches.keys()).length]);
  assert.deepEqual(await kept(), [0, 0]);
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
  });
  assert.deepEqual(await kept(), [1, 1]);
  await page.reload();
  await running(page);
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistrations()).length === 0 && (await caches.keys()).length === 0);
});
