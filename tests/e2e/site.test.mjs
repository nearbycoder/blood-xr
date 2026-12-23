import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test, { before } from 'node:test';
import { assemble, serveSite } from '../../tools/site.mjs';
import { open } from './browser.mjs';

const SITE = 'dist/site';
const PAGES = ['', 'demos/', 'start/', 'agents/'];
const page = (path) => readFileSync(join(SITE, path, 'index.html'), 'utf8');

before(() => {
  mkdirSync('dist/shots', { recursive: true });
  assemble();
});

test('every link, picture and script on the site leads somewhere', () => {
  const missing = [];
  for (const path of PAGES) {
    for (const [, url] of page(path).matchAll(/\b(?:href|src|data-go|data-base)="([^"#]*)/g)) {
      if (!url || /^https:/.test(url)) continue;
      assert.ok(!url.startsWith('/'), `${path || 'home'} uses ${url}, which breaks under /blood-xr/`);
      const file = join(SITE, path, url);
      if (!existsSync(url.endsWith('/') ? join(file, 'index.html') : file)) missing.push(`${path || 'home'}: ${url}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('no page loads anything from elsewhere', () => {
  for (const path of PAGES) {
    const loads = [...page(path).matchAll(/<(?:script|img|iframe|source)[^>]*src="(https?:[^"]*)|<link rel="(?:stylesheet|preload|icon)"[^>]*href="(https?:[^"]*)/g)];
    assert.deepEqual(loads.map((m) => m[0]), []);
  }
  assert.doesNotMatch(readFileSync(join(SITE, 'site/site.css'), 'utf8'), /https?:/);
});

test('nothing on the site can be edited live', () => {
  assert.ok(!existsSync(join(SITE, 'host/live')));
  for (const file of readdirSync(SITE, { recursive: true })) {
    if (file.endsWith('.html')) assert.doesNotMatch(readFileSync(join(SITE, file), 'utf8'), /bxr-live/, file);
    if (!file.endsWith('.wasm') || !file.startsWith('dist')) continue;
    const exported = WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(join(SITE, file)))).map((e) => e.name);
    assert.deepEqual(exported.filter((name) => /command|snapshot|resume|reply/.test(name)), [], file);
  }
});

test('Blood shown on the site is copied from code that compiles', () => {
  const plain = (s) => s.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  let shown = 0;
  for (const path of PAGES) {
    for (const [, source, code] of page(path).matchAll(/data-source="([^"]+)"><code>([^]*?)<\/code>/g)) {
      assert.ok(readFileSync(source, 'utf8').includes(plain(code)), `${source} no longer contains:\n${plain(code)}`);
      shown++;
    }
  }
  assert.ok(shown >= 2);
});

test('only worlds that were built are on the site', () => {
  const ids = [...page('demos').matchAll(/data-world>/g)].length;
  assert.equal(ids, readdirSync(join(SITE, 'dist')).length);
});

test('the front page opens its eye on a running world', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/');
  t.after(close);
  await p.waitForSelector('.eye[data-shown]');
  const before = await p.evaluate(() => document.querySelector('blood-xr').app.frames);
  await p.waitForFunction((n) => document.querySelector('blood-xr').app.frames > n + 20, before);
  const hole = () => p.evaluate(() => document.querySelector('.rim').getBBox().height);
  await p.waitForTimeout(900);
  const resting = await hole();
  await p.mouse.click(640, 280);
  await p.waitForTimeout(700);
  assert.ok(await hole() > resting, 'pressing the world opens the eye wider');
  await p.screenshot({ path: 'dist/shots/site.png' });

  // Out of sight, it stops.
  await p.evaluate(() => scrollTo(0, 3000));
  await p.waitForTimeout(300);
  const left = await p.evaluate(() => document.querySelector('blood-xr').app.frames);
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.querySelector('blood-xr').app.frames) <= left + 1);
  assert.deepEqual(errors, []);
});

test('one press goes from the page into the headset', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/', { headset: true });
  t.after(close);
  const button = p.locator('[data-enter="immersive-vr"]');
  await button.waitFor();
  const box = await button.boundingBox();
  assert.ok(box.height >= 60 && box.y + box.height <= 720, 'the button is large and in the first view');
  await button.click();
  await p.waitForFunction(() => document.querySelector('blood-xr').app?.session);
  assert.deepEqual(errors, []);
});

test('the worlds page runs one world at a time, in place', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/demos/');
  t.after(close);
  assert.equal(await p.locator('canvas').count(), 0);
  await p.locator('[data-start]').first().click();
  await p.waitForSelector('.eye[data-shown]');
  const starts = p.locator('[data-start]:visible');
  if (await starts.count()) {
    await starts.last().click();
    await p.waitForFunction(() => document.querySelectorAll('.eye[data-live]').length === 1
      && document.querySelectorAll('.eye')[0].dataset.live === undefined);
  }
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('blood-xr')].filter((v) => v.app).length), 1);
  assert.deepEqual(errors, []);
});

test('nothing sticks out sideways, at any width', async (t) => {
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  for (const path of PAGES) {
    await p.goto(new URL(`/dist/site/${path}`, p.url()).href);
    for (const width of [360, 390, 768, 1024, 1280, 1920]) {
      await p.setViewportSize({ width, height: 800 });
      const wide = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(wide <= width, `${path || 'home'} is ${wide} wide in a ${width} window`);
      await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      // The words on the front page never sit on the world.
      const gap = await p.evaluate(() => {
        const words = document.querySelector('.front .words')?.getBoundingClientRect();
        const rim = document.querySelector('.front .rim')?.getBoundingClientRect();
        return words ? words.top - rim.bottom : 0;
      });
      assert.ok(gap > -8, `the front page's words overlap its world by ${-gap} at ${width}`);
    }
  }
});

test('with motion reduced, nothing starts until it is asked to', async (t) => {
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.reload();
  await p.waitForTimeout(600);
  assert.equal(await p.locator('.eye[data-live]').count(), 0);
  await p.locator('.front [data-start]').click();
  await p.waitForSelector('.eye[data-shown]');
});

test('a missing address gets the 404 page, with its links intact', async (t) => {
  const { server, port } = await serveSite();
  t.after(() => server.close());
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  const answer = await p.goto(`http://localhost:${port}/blood-xr/some/where/`);
  assert.equal(answer.status(), 404);
  assert.match(await p.locator('h1').textContent(), /Nothing to see/);
  await p.locator('a').first().click();
  await p.waitForSelector('.front');
  assert.equal(new URL(p.url()).pathname, '/blood-xr/');
});

test('keyboard and screen reader basics hold on every page', async (t) => {
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  for (const path of PAGES) {
    await p.goto(new URL(`/dist/site/${path}`, p.url()).href);
    const found = await p.evaluate(() => ({
      h1: document.querySelectorAll('h1').length,
      main: document.querySelectorAll('main').length,
      jumps: [...document.querySelectorAll('h1,h2,h3')].map((h) => +h.tagName[1]).some((n, i, all) => i && n > all[i - 1] + 1),
      noAlt: document.querySelectorAll('img:not([alt])').length,
      nameless: [...document.querySelectorAll('a,button')].filter((e) => !(e.ariaLabel ?? e.textContent).trim()).length,
    }));
    assert.deepEqual(found, { h1: 1, main: 1, jumps: false, noAlt: 0, nameless: 0 }, path);
    await p.keyboard.press('Tab');
    assert.match(await p.evaluate(() => document.activeElement.className), /skip/);
  }
});

test('the pages say where they live', () => {
  for (const path of PAGES) {
    assert.match(page(path), new RegExp(`rel="canonical" href="https://nearbycoder.github.io/blood-xr/${path}"`));
    assert.match(readFileSync(join(SITE, 'sitemap.xml'), 'utf8'), new RegExp(`/blood-xr/${path}<`));
  }
  assert.ok(existsSync(join(SITE, dirname('assets/brand/card.png'), 'card.png')));
});
