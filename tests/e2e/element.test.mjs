// <blood-xr> on real pages: starting, stopping, headsets, and everything that can go wrong.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';
import * as abi from '../../host/abi.js';
import { buildPortal, buildPublished } from './portal.mjs';

mkdirSync('dist/shots', { recursive: true });
buildPortal();
buildPublished();

const HELLO = '../dist/hello.wasm';
const PORTAL = '../dist/portal.wasm';
// 1x1 grey, stretched to fill: enough to tell a poster from a canvas.
const POSTER = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="%23467"/></svg>';

/** Opens a page with this body. `el` in the page is its first element. */
async function show(t, body, { style = '', reducedMotion, before, ...options } = {}) {
  const it = await open('/assets/icon.svg', options);
  t.after(it.close);
  const { page } = it;
  if (reducedMotion) await page.emulateMedia({ reducedMotion });
  if (before) await page.addInitScript(before);
  await page.route('**/fixtures/page.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="en"><title>Test</title><link rel="icon" href="../assets/icon.svg">
      <style>body { margin: 40px; font: 16px system-ui; } blood-xr { display: block; aspect-ratio: 16 / 9; max-width: 720px; margin: 24px 0; } ${style}</style>
      ${body}
      <script>
        window.seen = [];
        for (const type of ['ready', 'enter', 'leave', 'error']) {
          for (const el of document.querySelectorAll('blood-xr')) {
            el.addEventListener(type, (e) => seen.push([type, e.detail?.mode ?? e.detail?.code].filter(Boolean).join(' ')));
          }
        }
        Object.defineProperty(window, 'el', { get: () => document.querySelector('blood-xr') });
      </script>
      <script type="module" src="../host/element.js"></script></html>`,
  }));
  await page.goto(new URL('/fixtures/page.html', page.url()).href);
  it.errors.length = 0;
  it.events = () => page.evaluate(() => window.seen);
  it.ready = () => page.waitForFunction(() => window.seen.includes('ready'));
  /** Resolves once this many more frames have run. */
  it.run = async (n = 10) => {
    const from = await page.evaluate(() => el.app.frames);
    await page.waitForFunction((goal) => el.app?.frames >= goal, from + n);
  };
  it.button = (name) => page.getByRole('button', { name, exact: true });
  it.enter = async (name = 'Enter VR') => {
    await it.button(name).click();
    await page.waitForFunction(() => el.app?.session);
    await it.run();
  };
  return it;
}

test('a poster waits for a press, nothing on the page moves, and focus follows', async (t) => {
  const { page, errors, ready, run, events } = await show(t, `
    <p>Before</p><blood-xr src="${HELLO}" poster='${POSTER}' activate="click" aria-label="Red cubes"></blood-xr><p>After</p>`);
  await page.evaluate(() => {
    window.shift = 0;
    new PerformanceObserver((list) => list.getEntries().forEach((e) => { window.shift += e.value; })).observe({ type: 'layout-shift', buffered: true });
  });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => el.app), null);
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some((r) => /\.wasm|run\.js/.test(r.name))), false,
    'nothing is fetched before the press');
  await page.screenshot({ path: 'dist/shots/element-poster.png' });

  const start = page.getByRole('button', { name: 'Start: Red cubes' });
  await page.keyboard.press('Tab');
  assert.ok(await start.evaluate((b) => b.matches(':focus-visible')));
  await page.keyboard.press('Enter');
  await ready();
  assert.equal(await page.evaluate(() => el.shadowRoot.activeElement?.localName), 'canvas');
  assert.equal(await page.getByRole('application', { name: 'Red cubes' }).count(), 1);

  // A frame shows where the focus is for somebody on the keys, and not after a click.
  const frame = () => page.evaluate(() => getComputedStyle(el.shadowRoot.querySelector('canvas')).outlineStyle);
  assert.equal(await frame(), 'solid');
  await page.locator('blood-xr').click();
  assert.equal(await frame(), 'none');

  // Keys reach the experience through the shadow root, and walk.
  const headZ = () => page.evaluate((at) => el.app.x.input[at], abi.IN_HEAD + 2);
  const from = await headZ();
  await page.keyboard.down('KeyW');
  await run(30);
  await page.keyboard.up('KeyW');
  assert.ok((await headZ()) < from - 0.2, `${await headZ()}`);

  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/element-running.png' });
  assert.equal(await page.evaluate(() => window.shift), 0);
  assert.deepEqual(await events(), ['ready']);
  assert.deepEqual(errors, []);
});

test('`ready` has the app, even where the live module comes after the first picture', async (t) => {
  const { page, errors, ready, events } = await show(t, `<meta name="bxr-live" content="x">
    <blood-xr src="${HELLO}" activate="click"></blood-xr>
    <script>document.querySelector('blood-xr').addEventListener('ready', (e) => { window.had = Boolean(e.target.app); });</script>`);
  await page.route('**/host/live/index.js', async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    await route.fulfill({ contentType: 'text/javascript', body: 'export const start = () => {};' });
  });
  await page.getByRole('button', { name: /^Start/ }).click();
  await ready();
  assert.equal(await page.evaluate(() => window.had), true);
  assert.deepEqual(await events(), ['ready']);
  assert.deepEqual(errors, []);
});

test('starting with a click leaves no focus frame', async (t) => {
  const { page, ready } = await show(t, `<blood-xr src="${HELLO}" poster='${POSTER}' activate="click"></blood-xr>`);
  await page.getByRole('button', { name: /Start/ }).click();
  await ready();
  assert.deepEqual(await page.evaluate(() => {
    const canvas = el.shadowRoot.activeElement;
    return [canvas?.localName, getComputedStyle(canvas).outlineStyle];
  }), ['canvas', 'none']);
});

test('a published build runs as well as one with live editing in it', async (t) => {
  const { page, errors, ready, run } = await show(t, '<blood-xr src="../dist/hello.publish.wasm"></blood-xr>', { headset: true });
  await ready();
  await run();
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('/host/live/'))), false);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => el.app.session);
  await run();
  assert.deepEqual(errors, []);
});

test('one in view starts by itself, one below waits, and still pages stay still', async (t) => {
  const body = `<blood-xr src="${HELLO}"></blood-xr><div style="height: 2000px"></div><blood-xr src="${HELLO}" id="low"></blood-xr>`;
  const { page, errors, ready } = await show(t, body);
  await ready();
  assert.equal(await page.evaluate(() => low.app), null);
  await page.evaluate(() => low.scrollIntoView());
  await page.waitForFunction(() => low.app?.frames > 5);
  await page.waitForTimeout(200);
  const [first, later] = await page.evaluate(async () => {
    const at = el.app.frames;
    await new Promise((done) => setTimeout(done, 300));
    return [at, el.app.frames];
  });
  assert.equal(first, later, 'off screen, it costs nothing');
  assert.deepEqual(errors, []);

  const calm = await show(t, body, { reducedMotion: 'reduce' });
  await calm.page.waitForTimeout(500);
  assert.equal(await calm.page.evaluate(() => el.app), null);
  await calm.page.getByRole('button', { name: /^Start/ }).first().click();
  await calm.ready();
});

test('stop gives the context back, so a page can hold more than a browser allows', async (t) => {
  const many = Array.from({ length: 24 }, () => `<blood-xr src="${HELLO}" activate="click" style="max-width: 200px"></blood-xr>`).join('');
  const { page, errors } = await show(t, many);
  const seen = await page.evaluate(async () => {
    const all = [...document.querySelectorAll('blood-xr')];
    const first = all.shift();
    await first.start();
    const { gl } = first.app.renderer;
    const old = [];
    for (const one of all) {
      const app = await one.start();
      old.push(app.renderer.gl);
      await one.stop();
    }
    return {
      firstLost: gl.isContextLost(), othersLost: old.every((g) => g.isContextLost()),
      apps: all.filter((one) => one.app).length, canvases: all.filter((one) => one.shadowRoot.querySelector('canvas')).length,
    };
  });
  assert.deepEqual(seen, { firstLost: false, othersLost: true, apps: 0, canvases: 0 });
  // Stopped ones offer to start again, and do.
  await page.getByRole('button', { name: /^Start/ }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('blood-xr')[1].app?.frames > 3);
  assert.deepEqual(errors, []);
});

test('it takes whatever shape the page gives it, and has one of its own', async (t) => {
  const { page } = await show(t, `<blood-xr src="${HELLO}"></blood-xr>`, { viewport: { width: 320, height: 420 } });
  const size = (style) => page.evaluate((text) => {
    el.style.cssText = `max-width: none; margin: 0; aspect-ratio: auto; ${text}`;
    const { width, height } = el.getBoundingClientRect();
    return [width, height];
  }, style);
  assert.deepEqual(await size(''), [240, 135]);
  assert.deepEqual(await size('height: 300px'), [240, 300]);
  assert.deepEqual(await size('aspect-ratio: 2'), [240, 120]);
  assert.deepEqual(await size('width: 200px; height: 90px'), [200, 90]);
});

test('its files can live in a folder of their own, and still do after a change of source', async (t) => {
  const { page, ready, errors } = await show(t, `<blood-xr src="${HELLO}" base="../demos/hello/"></blood-xr>`);
  await ready();
  const base = () => page.evaluate(async () => (await el.start()).base);
  const wanted = new URL('/demos/hello/', page.url()).href;
  assert.equal(await base(), wanted);
  await page.evaluate((src) => { el.src = src; }, PORTAL);
  await page.waitForFunction(() => el.app.url.pathname.endsWith('portal.wasm'));
  assert.equal(await base(), wanted);
  assert.deepEqual(errors, []);
});

test('leaving the page stops it, moving within the page does not', async (t) => {
  const { page, ready } = await show(t, `<blood-xr src="${HELLO}"></blood-xr><section></section>`);
  await ready();
  const kept = await page.evaluate(async () => {
    const { app } = el;
    document.querySelector('section').append(el);
    await new Promise((done) => setTimeout(done, 50));
    return el.app === app && !app.renderer.gl.isContextLost();
  });
  assert.ok(kept);
  const freed = await page.evaluate(async () => {
    const one = el;
    const { gl } = one.app.renderer;
    one.remove();
    await new Promise((done) => setTimeout(done, 50));
    return [one.app, gl.isContextLost()];
  });
  assert.deepEqual(freed, [null, true]);
});

test('the button offers what the device, the page and the experience all support', async (t) => {
  const names = (page) => page.evaluate(() => [...el.shadowRoot.querySelectorAll('.enter')].filter((b) => !b.hidden)
    .sort((a, b) => a.style.order - b.style.order).map((b) => b.textContent));
  const both = await show(t, `<blood-xr src="${HELLO}"></blood-xr>`, { headset: true });
  await both.ready();
  assert.deepEqual(await names(both.page), ['Enter VR', 'Enter AR']);
  await both.page.screenshot({ path: 'dist/shots/element-modes.png' });
  await both.page.evaluate(() => el.setAttribute('modes', 'ar vr'));
  assert.deepEqual(await names(both.page), ['Enter AR', 'Enter VR']);
  await both.page.evaluate(() => el.setAttribute('modes', 'vr'));
  assert.deepEqual(await names(both.page), ['Enter VR']);

  const onlyVR = await show(t, `<blood-xr src="${PORTAL}"></blood-xr>`, { headset: true });
  await onlyVR.ready();
  assert.deepEqual(await names(onlyVR.page), ['Enter VR']);

  const none = await show(t, `<blood-xr src="${HELLO}"></blood-xr>`);
  await none.ready();
  assert.deepEqual(await names(none.page), []);
});

test('entering from a poster, the system menu, leaving, and going in again', async (t) => {
  const it = await show(t, `<blood-xr src="${HELLO}" activate="click"></blood-xr>`, { headset: true });
  const { page, errors, enter, run, events, button } = it;
  await button('Enter VR').waitFor();
  await page.screenshot({ path: 'dist/shots/element-headset-poster.png' });
  // One press loads the experience and opens the session.
  await enter();
  assert.deepEqual((await events()).sort(), ['enter immersive-vr', 'ready']);

  // The menu covers it, then everything, then nothing.
  await page.evaluate(() => headset.updateVisibilityState('visible-blurred'));
  await page.waitForTimeout(100);
  await page.evaluate(() => headset.updateVisibilityState('hidden'));
  await page.waitForTimeout(300);
  await page.evaluate(() => headset.updateVisibilityState('visible'));
  await run();
  assert.ok(await page.evaluate(() => el.app.x.input[1]) <= 0.1, 'no giant step');

  // The person leaves through the menu.
  await page.evaluate(() => el.app.session.end());
  await run();
  assert.deepEqual(await page.evaluate(() => [el.app.session, el.app.error, seen.at(-1)]), [null, null, 'leave']);
  await enter('Enter AR');
  assert.equal(await page.evaluate(() => el.app.mode), 'immersive-ar');
  // What AR told the experience is gone once it is back on the page.
  const blend = () => page.evaluate((at) => el.app.x.input[at], abi.IN_BLEND);
  assert.equal(await blend(), 1);
  await page.evaluate(() => el.app.leave());
  await run();
  assert.equal(await blend(), 0);
  assert.deepEqual(errors, []);
});

test('a frame without a pose is skipped, and a third view is ignored', async (t) => {
  const { page, errors, ready, enter, run } = await show(t, `<blood-xr src="${HELLO}"></blood-xr>`, { headset: true });
  await ready();
  await enter();
  const still = await page.evaluate(async () => {
    const real = XRFrame.prototype.getViewerPose;
    XRFrame.prototype.getViewerPose = () => null;
    await new Promise((done) => setTimeout(done, 100));
    const at = el.app.frames;
    await new Promise((done) => setTimeout(done, 200));
    const after = el.app.frames;
    XRFrame.prototype.getViewerPose = function (space) {
      const pose = real.call(this, space);
      return pose && { transform: pose.transform, views: [...pose.views, pose.views[0]] };
    };
    return after - at;
  });
  assert.equal(still, 0);
  await run();
  assert.equal(await page.evaluate((at) => el.app.x.input[at], abi.IN_VIEW_COUNT), 2);
  assert.deepEqual(errors, []);
});

test('an experience that traps in the headset ends the session and can start again', async (t) => {
  const { page, errors, ready, enter, events, button, run } = await show(t, `<blood-xr src="${PORTAL}"></blood-xr>`, { headset: true });
  await ready();
  await enter();
  await page.evaluate(() => headset.controllers.right.updateButtonValue('b-button', 1));
  await button('Start again').waitFor();
  await page.evaluate(() => headset.controllers.right.updateButtonValue('b-button', 0));
  assert.deepEqual((await events()).slice(-2).sort(), ['error stopped', 'leave']);
  await page.screenshot({ path: 'dist/shots/element-stopped.png' });
  await button('Start again').click();
  await page.waitForFunction(() => el.state === 'running' && el.app.frames > 5);
  await enter();
  await page.evaluate(() => el.app.leave());
  await run();
  assert.deepEqual(errors, []);
});

test('a trap on a flat page says so and can start again', async (t) => {
  const { page, errors, ready, button } = await show(t, `<blood-xr src="${PORTAL}"></blood-xr>`);
  await ready();
  await page.click('blood-xr', { button: 'right', position: { x: 300, y: 200 } });
  await page.keyboard.press('KeyQ');
  await button('Start again').click();
  await page.waitForFunction(() => el.state === 'running' && el.app.frames > 5);
  assert.equal(await page.evaluate(() => el.shadowRoot.activeElement?.localName), 'canvas');
  assert.deepEqual(errors, []);
});

test('what cannot be loaded is explained, and tried again', async (t) => {
  const { page, events, button } = await show(t, '<blood-xr src="../dist/nothing.wasm"></blood-xr>');
  await page.getByText('not on the server (it answered 404)').waitFor();
  assert.deepEqual(await events(), ['error missing']);
  await page.screenshot({ path: 'dist/shots/element-missing.png' });
  await page.route('**/dist/nothing.wasm', (route) => route.fulfill({ contentType: 'application/wasm', body: 'not wasm' }));
  await button('Start again').click();
  await page.getByText('The experience is damaged').waitFor();
  await page.route('**/dist/nothing.wasm', (route) => route.abort());
  await button('Start again').click();
  await page.getByText('could not be downloaded').waitFor();
  // A server that doesn't know what wasm is.
  await page.route('**/dist/nothing.wasm', (route) => route.fulfill({ contentType: 'text/plain', path: 'dist/hello.wasm' }));
  await button('Start again').click();
  await page.waitForFunction(() => el.app?.frames > 5);
  // A new source takes the old one's place, on the same canvas.
  const same = await page.evaluate(async () => {
    const { app } = el;
    const { x } = app;
    el.src = '../dist/portal.wasm';
    while (app.x === x) await new Promise((done) => setTimeout(done, 10));
    return el.app === app;
  });
  assert.ok(same);
});

test('a browser without WebGL2 gets words, not a blank box', async (t) => {
  const { page } = await show(t, `<blood-xr src="${HELLO}"></blood-xr>`, {
    before: () => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind === 'webgl2' ? null : real.call(this, kind, ...rest); };
    },
  });
  await page.getByText('This browser cannot show 3D graphics').waitFor();
});

test('a refused session is explained, and the page keeps running', async (t) => {
  const { page, ready, button, run, events, enter } = await show(t, `<blood-xr src="${HELLO}"></blood-xr>`, { headset: true });
  await ready();
  await page.evaluate(() => {
    const real = navigator.xr.requestSession;
    navigator.xr.requestSession = async () => {
      navigator.xr.requestSession = real;
      throw new DOMException('no', 'NotAllowedError');
    };
  });
  await button('Enter VR').click();
  await page.getByText('did not allow VR').waitFor();
  await page.screenshot({ path: 'dist/shots/element-refused.png' });
  assert.equal((await events()).at(-1), 'error denied');
  await run();
  await button('Close').click();
  await enter();
});

test('a renderer the headset refuses is replaced by WebGL2 on a new canvas', async (t) => {
  const { page, errors, ready, enter } = await show(t, `<blood-xr src="${HELLO}" renderer="webgpu"></blood-xr>`, { headset: true });
  await ready();
  await page.evaluate(async () => {
    const { SessionError } = await import('/host/xr/session.js');
    window.before = el.shadowRoot.querySelector('canvas');
    el.app.enter = async () => { throw new SessionError('renderer', 'no'); };
  });
  await enter();
  assert.ok(await page.evaluate(() => before !== el.shadowRoot.querySelector('canvas') && el.app.renderer.kind === 'webgl2'));
  assert.deepEqual(errors, []);
});

test('a lost context comes back, on the page and in the headset, or is given up on', async (t) => {
  const { page, errors, ready, enter, run, button, events } = await show(t, `<blood-xr src="${HELLO}"></blood-xr>`, { headset: true });
  await ready();
  const blink = () => page.evaluate(async () => {
    const lose = el.app.renderer.gl.getExtension('WEBGL_lose_context');
    lose.loseContext();
    await new Promise((done) => setTimeout(done, 200));
    lose.restoreContext();
  });
  await blink();
  await run();
  await enter();
  await blink();
  await run();
  assert.ok(await page.evaluate(() => el.app.session && el.app.renderer.stats.draws > 0));
  // The emulator reads the context without asking whether it is lost.
  assert.deepEqual(errors.filter((e) => !e.includes("of null (reading '0')")), []);
  errors.length = 0;
  await page.evaluate(() => el.app.leave());
  await run();
  await page.evaluate(() => el.app.renderer.gl.getExtension('WEBGL_lose_context').loseContext());
  await button('Start again').waitFor({ timeout: 10000 });
  assert.equal((await events()).at(-1), 'error graphics');
  await button('Start again').click();
  await page.waitForFunction(() => el.state === 'running' && el.app.frames > 5);
  assert.deepEqual(errors, []);
});

test('hiding the tab silences it, and showing it goes on without a jump', async (t) => {
  const { page, errors, ready, run } = await show(t, `<blood-xr src="${HELLO}"></blood-xr>`);
  await ready();
  await page.mouse.click(300, 250);
  await page.waitForFunction(() => el.app.audio.running);
  const hide = (hidden) => page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  assert.ok(await page.evaluate(() => el.app.audio.play(1, 1, 0.1)));
  await hide(true);
  await page.waitForFunction(() => !el.app.audio.running);
  assert.equal(await page.evaluate(() => el.app.audio.voices), 0);
  await hide(false);
  await page.waitForFunction(() => el.app.audio.running);
  assert.equal(await page.evaluate(() => el.app.audio.voices), 0);
  assert.ok(await page.evaluate(() => el.app.audio.play(1)));
  // Losing focus lets go of whatever was held.
  await page.mouse.move(300, 250);
  await page.mouse.down();
  await run(3);
  const trigger = () => page.evaluate(async () => {
    const abi = await import('/host/abi.js');
    return el.app.x.input[abi.IN_HANDS + abi.HAND_STRIDE + abi.HAND_BUTTONS] & abi.BTN_TRIGGER;
  });
  assert.equal(await trigger(), 1);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await run(3);
  assert.equal(await trigger(), 0);
  assert.deepEqual(errors, []);
});

test('filling the screen and going back, with or without the browser\'s help', async (t) => {
  for (const allowed of [true, false]) {
    // A window's own full screen is as large as the computer's, which a test's page isn't.
    const { page, ready } = await show(t, `<div style="height: 200px"></div><blood-xr src="${HELLO}"></blood-xr><div style="height: 2000px"></div>`, {
      headless: true, before: allowed ? undefined : () => { Element.prototype.requestFullscreen = async () => { throw new TypeError('no'); }; },
    });
    await ready();
    const size = () => page.evaluate(() => { const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; });
    const before = await size();
    const button = page.getByRole('button', { name: 'Fill the screen' });
    await button.click();
    await page.waitForFunction(() => el.getBoundingClientRect().width === innerWidth && el.getBoundingClientRect().height === innerHeight);
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    await page.waitForTimeout(150);
    await page.screenshot({ path: `dist/shots/element-filled-${allowed}.png` });
    if (allowed) await button.click();
    else await page.keyboard.press('Escape');
    await page.waitForFunction((w) => el.getBoundingClientRect().width === w, before[2]);
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
  }
});
