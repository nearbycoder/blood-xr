import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import test, { before } from 'node:test';
import { checkSite } from '../../.github/check-site.mjs';
import { allGames, allWorlds, assemble, serveSite } from '../../tools/site.mjs';
import { drawn, open, wait } from './browser.mjs';
import { inside, travel } from './menu-kit.mjs';

const SITE = 'dist/site';
const PAGES = ['', 'demos/', 'start/', 'agents/'];
const page = (path) => readFileSync(join(SITE, path, 'index.html'), 'utf8');

/** `tools/test.mjs` runs parts of this file side by side. The first puts the site together, and the others wait for it. */
async function once(make) {
  const run = process.env.BXR_RUN;
  if (!run) return make();
  const lock = `dist/site-${run}`;
  try { mkdirSync(lock); } catch {
    while (!existsSync(`${lock}/done`)) {
      // The other says why it failed. This one may have more luck, or say the same.
      if (existsSync(`${lock}/failed`)) return make();
      await new Promise((again) => setTimeout(again, 200));
    }
    return;
  }
  try { await make(); writeFileSync(`${lock}/done`, ''); } catch (error) { writeFileSync(`${lock}/failed`, ''); throw error; }
}

before(async () => {
  mkdirSync('dist/shots', { recursive: true });
  await once(assemble);
  // Forty builds take longer than a test may, and seven minutes on a computer with three cores.
}, { timeout: 720_000 });

test('every link, picture and script on the site leads somewhere', () => {
  const missing = [];
  for (const path of PAGES) {
    // Code that is only shown leads nowhere, and isn't meant to.
    for (const [, url] of page(path).replace(/<pre[^]*?<\/pre>/g, '').matchAll(/\b(?:href|src|base|data-path)="([^"#]*)/g)) {
      if (!url || /^https:/.test(url)) continue;
      assert.ok(!url.startsWith('/'), `${path || 'home'} uses ${url}, which breaks in a folder`);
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

test('on the site a world is changed only by hand, in a build fetched for it', () => {
  assert.deepEqual(checkSite(SITE).problems, []);
  assert.ok(!existsSync(join(SITE, 'host/live')));
  assert.ok(existsSync(join(SITE, 'host/edit/index.js')));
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
  const cards = [...page('demos').matchAll(/<article class="world[^"]*" id="([^"]+)"/g)].map((m) => m[1]);
  const built = readdirSync(join(SITE, 'dist')).filter((file) => file !== 'menu.wasm' && !file.endsWith('.edit.wasm')).map((file) => basename(file, '.wasm'));
  // A new world of one's own begins in `blank`, which is nothing to look at.
  assert.deepEqual([...cards, 'blank'].sort(), built.sort());
  assert.ok(!page('').includes('demos/blank/') && !readFileSync(join(SITE, 'sitemap.xml'), 'utf8').includes('demos/blank/'));
});

test('all worlds are laid out by what one comes for, and each can be found from the front page', () => {
  const html = page('demos');
  const ids = (s) => [...s.matchAll(/<article class="world[^"]*" id="([^"]+)"/g)].map((m) => m[1]);
  const listed = JSON.parse(readFileSync(join(SITE, 'site/worlds.json'), 'utf8'));
  // What the headset's menu and the hall are told is what is here, in the same order.
  assert.deepEqual(listed.map((w) => w.id).sort(), ids(html).sort());
  const parts = html.split(/<section class="bone kind" id="/).slice(1);
  assert.deepEqual(parts.map((s) => s.split('"')[0]), ['play', 'wander', 'make']);
  for (const part of parts) assert.deepEqual(ids(part), listed.filter((w) => w.group === part.split('"')[0]).map((w) => w.id));
  for (const [path, up] of [['', ''], ['demos', '../']]) {
    const drops = [...page(path).matchAll(/<a class="drop" href="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(drops.sort(), listed.map((w) => `${up}demos/#${w.id}`).sort(), path);
  }
  // The front page shows a few of them large, and none twice.
  const few = ids(page(''));
  assert.ok(few.length === 5 && new Set(few).size === 5, few.join());
});

test('every game with a site of its own is on both pages, with its picture, its site and its code', () => {
  const games = allGames();
  assert.ok(games.length);
  for (const [path, up] of [['', ''], ['demos', '../']]) {
    const [, list] = page(path).match(/<ul class="games">([^]*?)<\/ul>/);
    assert.deepEqual([...list.matchAll(/<a class="game" href="([^"]+)"><img src="([^"]+)"/g)].map((m) => [m[1], m[2]]),
      games.map(({ id }) => [`https://nearbycoder.github.io/${id}/`, `${up}site/posters/games/${id}.webp`]), path);
    for (const { id, name, line } of games) assert.ok(list.includes(`https://github.com/nearbycoder/${id}"`) && list.includes(`<b>${name}</b>`) && list.includes(line), id);
  }
});

test('saved gameplay posters have an action description and two decodable sizes', async (t) => {
  const { page: p, close } = await open('/dist/site/demos/');
  t.after(close);
  const shots = allWorlds().filter((w) => w.pictureOf?.capture);
  assert.ok(shots.length);
  for (const { id, pictureOf } of shots) {
    assert.ok(pictureOf.alt?.trim(), id);
    const poster = p.locator(`article#${id} .chamber > img[srcset]`);
    assert.equal(await poster.getAttribute('alt'), pictureOf.alt);
    const sources = await poster.evaluate(async (img) => {
      const sizes = [];
      for (const part of img.srcset.split(',')) {
        const [src, descriptor] = part.trim().split(/\s+/);
        const image = await createImageBitmap(await (await fetch(src)).blob());
        sizes.push([src, descriptor, image.width, image.height]);
        image.close();
      }
      return sizes;
    });
    assert.deepEqual(sources, [
      [`../site/posters/small/${id}.webp`, '640w', 640, 400],
      [`../site/posters/${id}.webp`, '1600w', 1600, 1000],
    ]);
  }
});

test('the page of all worlds fetches no large picture before somebody gets to it', async (t) => {
  const { page: p, close } = await open('/dist/site/demos/');
  t.after(close);
  await p.waitForTimeout(1500);
  const pictures = await p.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/posters\//.test(r.name)).map((r) => [r.name.split('/posters/')[1], r.encodedBodySize]));
  const bytes = pictures.reduce((sum, [, size]) => sum + size, 0);
  assert.ok(pictures.length >= 8, 'the drops have pictures');
  assert.ok(bytes < 700_000, `${Math.round(bytes / 1024)} KB of pictures: ${pictures.map(([name]) => name).join(', ')}`);
});

test('sound files are on the site once, and no page fetches one by itself', async (t) => {
  const recording = (file) => /\.(ogg|opus|mp3|m4a|wav)$/.test(file);
  const songs = readdirSync(SITE, { recursive: true }).filter(recording).map((file) => basename(file));
  for (const { id } of allWorlds()) {
    const folder = join('demos', id);
    for (const file of readdirSync(folder, { recursive: true }).filter(recording)) {
      const path = join(folder, file);
      assert.ok(readFileSync(path).equals(readFileSync(join(SITE, path))), path);
    }
  }
  assert.equal(new Set(songs).size, songs.length);
  for (const path of PAGES) assert.doesNotMatch(page(path), /<(?:audio|link)[^>]*\.(?:ogg|opus|mp3|m4a|wav)/);
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  await p.waitForTimeout(2500);
  const fetched = await p.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((name) => /\.(ogg|opus|mp3|m4a|wav)$/.test(name)));
  assert.deepEqual(fetched, []);
});

const settled = (p) => p.waitForFunction(() => document.documentElement.classList.contains('wet') && document.documentElement.style.getPropertyValue('--beat') !== '');

test('the front page runs, wet, and without an error', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/');
  t.after(close);
  await settled(p);
  await p.waitForTimeout(3000);
  await p.screenshot({ path: 'dist/shots/site.png' });
  // All the way down and back, as someone would.
  const tall = await p.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < tall; y += 500) {
    await p.evaluate((to) => scrollTo(0, to), y);
    await p.waitForTimeout(60);
  }
  assert.deepEqual(errors, []);
});

/** What can't be read of what is in the window now: words on something too close to their own colour. */
async function unreadable(p, where) {
  const texts = await p.evaluate(() => [...document.querySelectorAll('main :is(p, h2, h3, dt, dd, .list li, pre, .go, .drop b, .drop em):not([data-wet]), footer > :is(p, a)')].flatMap((e) => {
    // Where its letters are: a button's corners are not behind any.
    const range = document.createRange();
    range.selectNodeContents(e);
    const inner = range.getBoundingClientRect(), box = e.getBoundingClientRect(), style = getComputedStyle(e);
    const x = Math.max(inner.x, box.x), y = Math.max(inner.y, box.y);
    const r = new DOMRect(x, y, Math.min(inner.right, box.right) - x, Math.min(inner.bottom, box.bottom) - y);
    // The header covers the top.
    if (r.top < 90 || r.bottom > innerHeight || r.width < 4 || style.visibility === 'hidden' || !e.checkVisibility({ opacityProperty: true })) return [];
    return [{ x: r.x, y: r.y, w: r.width, h: r.height, color: style.color.match(/[\d.]+/g).map(Number), needs: parseFloat(style.fontSize) > 24 ? 3 : 4.5, text: e.textContent.trim().slice(0, 40) }];
  }));
  await p.addStyleTag({ content: 'main *, footer *, .go { color: transparent !important; text-decoration-color: transparent !important }' }).then((tag) => tag.evaluate((e) => { e.id = 'blank'; }));
  const png = (await p.screenshot()).toString('base64');
  await p.evaluate(() => document.getElementById('blank').remove());
  return p.evaluate(async ([src, list, where]) => {
    const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob());
    const c = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
    c.drawImage(picture, 0, 0);
    const light = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    return list.flatMap(({ x, y: top, w, h, color, needs, text }) => {
      const { data } = c.getImageData(x, top, Math.max(1, w), Math.max(1, h));
      const own = light(color), all = [];
      for (let i = 0; i < data.length; i += 4 * 7) {
        const other = light(data.slice(i, i + 3));
        all.push((Math.max(own, other) + 0.05) / (Math.min(own, other) + 0.05));
      }
      // A glint may pass behind a word. It may not sit behind more than a sliver of one.
      const worst = all.sort((a, b) => a - b)[Math.floor(all.length * 0.03)];
      return worst < needs ? [`${where}: "${text}" ${worst.toFixed(1)}`] : [];
    });
  }, [png, texts, where]);
}

// It reads every page from top to bottom, which takes most of a minute on a machine with nothing else to do.
test('what is written can be read, whatever is running behind it', { timeout: 240_000 }, async (t) => {
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  await settled(p);
  const poor = [];
  for (const path of PAGES) {
    await p.goto(new URL(`/dist/site/${path}`, p.url()).href);
    await settled(p);
    await p.waitForTimeout(2500);
    const tall = await p.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < tall - 200; y += 560) {
      await p.evaluate((to) => scrollTo(0, to), y);
      await p.waitForTimeout(500);
      poor.push(...await unreadable(p, `${path || 'home'} at ${y}`));
    }
  }
  assert.deepEqual(poor, []);
});

test('somebody\'s own worlds: begun on the page, and there with a picture when they come back', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/demos/');
  t.after(close);
  await settled(p);
  const first = () => p.evaluate(() => document.querySelector('#worlds, #yours').id);
  assert.equal(await first(), 'worlds');
  await p.locator('.top a[href="#yours"]').click();
  await p.locator('#yours').getByRole('button', { name: 'New world' }).click();
  await p.waitForURL('**/dist/site/demos/blank/#world=*');
  const made = p.url();
  const running = () => p.waitForFunction(() => { const { app } = document.querySelector('blood-xr'); return app?.world && app.frames > 30; });
  await running();
  // A name and a sentence that somebody else may have written.
  await p.evaluate(() => document.querySelector('blood-xr').app.worlds().then((w) => w.save({ name: '<img src=x onerror=alert(1)>', about: 'A harbour <b>at night</b>' })));
  await p.goto(new URL('../', made).href);
  await settled(p);
  const card = p.locator('#yours .kept a');
  await card.waitFor();
  assert.equal(await first(), 'yours');
  assert.equal(await card.getAttribute('href'), made);
  assert.equal(await card.locator('h3').textContent(), '<img src=x onerror=alert(1)>');
  assert.equal(await card.locator('.words *').count(), 3);
  assert.ok(await card.locator('.chamber img').evaluate((e) => e.decode().then(() => e.naturalWidth > 300)));
  await card.locator('.words').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(1500);
  await p.screenshot({ path: 'dist/shots/site-yours.png' });
  assert.deepEqual(await unreadable(p, 'yours'), []);
  await card.click();
  await running();
  assert.equal(p.url(), made);
  // Somebody else's, from a file, beside it.
  const file = await p.evaluate(async () => (await document.querySelector('blood-xr').app.worlds()).toFile('<img src=x onerror=alert(1)>'));
  await p.goto(new URL('../', made).href);
  await settled(p);
  await card.waitFor();
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('#yours').getByRole('button', { name: 'Bring one from a file' }).click()]);
  await chooser.setFiles({ name: file.name, mimeType: 'application/json', buffer: Buffer.from(file.text) });
  await p.locator('#yours [data-said]', { hasText: 'is here now.' }).waitFor();
  await card.nth(1).waitFor();
  assert.equal(await card.count(), 2);
  await p.locator('#yours .act').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(800);
  await p.screenshot({ path: 'dist/shots/site-yours-file.png' });
  assert.deepEqual(errors, []);
});

test('a browser that keeps nothing is told so before a world is begun', async (t) => {
  const { page: p, close } = await open('/assets/icon.svg');
  t.after(close);
  await p.addInitScript(() => Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('no', 'SecurityError'); } }));
  await p.goto(new URL('/dist/site/demos/#yours', p.url()).href);
  await settled(p);
  await p.locator('#yours').getByRole('button', { name: 'New world' }).click();
  await p.locator('#yours [data-said]', { hasText: 'letting the page keep anything' }).waitFor();
});

test('one press goes from the page into the headset, and the page keeps out of its way', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/', { headset: true });
  t.after(close);
  await settled(p);
  const button = p.locator('.lead [data-enter="vr"]');
  await button.waitFor();
  const box = await button.boundingBox();
  assert.ok(box.height >= 60 && box.y + box.height <= 720, 'the button is large and in the first view');
  await p.waitForTimeout(1500);
  await button.click();
  await p.waitForFunction(() => [...document.querySelectorAll('blood-xr')].some((v) => v.app?.session));
  await p.waitForTimeout(200);
  const beat = () => p.evaluate(() => document.documentElement.style.getPropertyValue('--beat'));
  const first = await beat();
  await p.waitForTimeout(500);
  assert.equal(await beat(), first, 'no blood is drawn while someone is in a headset');
  assert.deepEqual(errors, []);
});

test('worlds wake as they are reached, never more than two at once', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/demos/');
  t.after(close);
  await settled(p);
  const running = () => p.evaluate(() => [...document.querySelectorAll('blood-xr')].filter((v) => v.state !== 'idle').length);
  const many = await p.locator('.world').count();
  for (let i = 0; i < many; i++) {
    const world = p.locator('.world').nth(i), chamber = world.locator('.chamber');
    await chamber.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    // One alone wakes by itself. Of those side by side, the one that is pointed at or that keys have come to.
    if (await world.evaluate((e) => e.classList.contains('first'))) await p.mouse.move(2, 360);
    else if (i % 2) await chamber.hover();
    else {
      await p.mouse.move(2, 360);
      await world.locator('.about [data-open]').focus();
    }
    // A page that found this machine too slow for its blood wakes nothing by itself: a world keeps its picture until it is pointed at.
    const rests = await p.waitForFunction((n) => {
      const w = document.querySelectorAll('.world')[n];
      if (w.dataset.live !== undefined) return 'awake';
      return document.documentElement.classList.contains('tired') && w.classList.contains('first') && w.querySelector('blood-xr').state === 'idle' && 'rests';
    }, i).then((found) => found.jsonValue(), () => 'neither') === 'rests';
    if (rests) {
      t.diagnostic(`world ${i} waits to be pointed at, as the page is tired`);
      await p.waitForTimeout(600);
      assert.equal(await world.locator('blood-xr').evaluate((v) => v.state), 'idle');
      await chamber.hover();
    }
    await p.waitForFunction((n) => document.querySelectorAll('.world')[n].dataset.live !== undefined, i, { timeout: wait(rests ? 30_000 : 1000) }).catch(async (e) => {
      const all = await p.evaluate(() => [...document.querySelectorAll('.world')].map((w) => [w.id, w.querySelector('blood-xr').state, w.dataset.live, Math.round(w.querySelector('.chamber').getBoundingClientRect().top), w.matches(':hover'), w.matches(':focus-within')].join(' ')));
      throw new Error(`World ${i} never woke: ${JSON.stringify({ all, seen: await p.evaluate(() => [document.visibilityState, document.hasFocus(), document.documentElement.className]), errors })}`, { cause: e });
    });
    assert.ok(await running() <= 2);
  }
  // Out of sight, they sleep.
  await p.evaluate(() => { document.querySelector('.worlds').style.marginTop = '3000px'; scrollTo(0, 0); });
  await p.waitForFunction(() => [...document.querySelectorAll('blood-xr')].every((v) => v.state === 'idle'));
  assert.deepEqual(errors, []);
});

test('a world opens to fill the window, takes the keyboard, and gives everything back', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/demos/');
  t.after(close);
  await settled(p);
  const button = p.locator('.world [data-open]').last();
  const id = await p.locator('.world').last().getAttribute('id');
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await p.waitForFunction(() => document.documentElement.classList.contains('inside') && !document.querySelector('canvas.over.on'));
  const box = await p.locator(`#${id} blood-xr`).boundingBox();
  assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 1280, 720]);
  assert.equal(new URL(p.url()).hash, `#${id}`);
  assert.equal(await p.evaluate(() => document.activeElement.tagName), 'BLOOD-XR');
  assert.ok(await p.evaluate(() => document.querySelector('header').inert && document.querySelector('footer').inert));
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.documentElement.classList.contains('inside'));
  assert.equal(await p.evaluate(() => document.querySelector('header').inert), false);
  assert.equal(await p.evaluate(() => document.activeElement.closest('.world')?.id), id);

  // The browser's own Back does the same.
  await p.waitForFunction(() => !document.querySelector('canvas.over.on'));
  await button.click();
  await p.waitForFunction(() => document.documentElement.classList.contains('inside') && !document.querySelector('canvas.over.on'));
  await p.goBack();
  await p.waitForFunction(() => !document.documentElement.classList.contains('inside'));
  assert.deepEqual(errors, []);
});

test('the pencil is there once a world is opened, and Escape leaves it before it leaves the world', async (t) => {
  const { page: p, errors, close } = await open('/dist/site/demos/');
  t.after(close);
  await settled(p);
  const world = p.locator('.world').last();
  const pencil = world.locator('blood-xr .change');
  await world.locator('.chamber').hover();
  await p.waitForFunction(() => [...document.querySelectorAll('.world')].at(-1).querySelector('blood-xr').state === 'running');
  assert.equal(await pencil.isVisible(), false, 'not on a picture of a world');
  await world.locator('[data-open]').click();
  await p.waitForFunction(() => document.documentElement.classList.contains('inside') && !document.querySelector('canvas.over.on'));
  await pencil.click();
  await p.waitForFunction(() => [...document.querySelectorAll('.world')].at(-1).querySelector('blood-xr').app.editing);
  assert.equal(await world.locator('.about').isVisible(), false);
  await p.waitForTimeout(700);
  await p.screenshot({ path: 'dist/shots/edit-site.png' });
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => ![...document.querySelectorAll('.world')].at(-1).querySelector('blood-xr').app.editing);
  assert.ok(await p.evaluate(() => document.documentElement.classList.contains('inside')), 'still in the world');
  assert.ok(await world.locator('.about').isVisible());
  await p.screenshot({ path: 'dist/shots/edit-site-off.png' });
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.documentElement.classList.contains('inside'));
  assert.deepEqual(errors, []);
});

test('without WebGL2 it is an ordinary page, and still a readable one', async (t) => {
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  await p.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await p.reload();
  await p.waitForTimeout(600);
  assert.equal(await p.evaluate(() => document.documentElement.classList.contains('wet')), false);
  assert.notEqual(await p.evaluate(() => getComputedStyle(document.querySelector('h1')).color), 'rgba(0, 0, 0, 0)');
  await p.screenshot({ path: 'dist/shots/site-dry.png' });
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
      // Any world can come at any place in the list, so the longest names are tried in all of them.
      const long = await p.evaluate(() => [...document.querySelectorAll('.about h3')].flatMap((h) => ['Murmuration', 'Workbench', 'Nightwatch', 'Kerf'].map((name) => {
        h.textContent = name;
        h.style.setProperty('--letters', name.length);
        const words = document.createRange();
        words.selectNodeContents(h);
        return words.getBoundingClientRect().width <= h.parentElement.getBoundingClientRect().width + 1 ? null : name;
      })).filter(Boolean));
      assert.deepEqual(long, [], `wider than their column in a ${width} window`);
    }
  }
});

test('with motion reduced, the page is a still picture until a world is opened', async (t) => {
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.reload();
  await settled(p);
  await p.waitForTimeout(1500);
  const first = await p.screenshot();
  await p.waitForTimeout(700);
  assert.ok(first.equals(await p.screenshot()), 'nothing moves');
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('blood-xr')].every((v) => v.state === 'idle')));
  await p.locator('.world [data-open]').last().click();
  await p.waitForFunction(() => document.documentElement.classList.contains('inside') && document.querySelector('[data-open] blood-xr').state === 'running');
});

test('a missing address gets the 404 page, at the root and in a folder', async (t) => {
  const { server, port } = await serveSite();
  t.after(() => server.close());
  const { page: p, close } = await open('/dist/site/');
  t.after(close);
  for (const root of ['/', '/blood-xr/']) {
    const answer = await p.goto(`http://localhost:${port}${root}some/where/`);
    assert.equal(answer.status(), 404);
    assert.match(await p.locator('.top p').textContent(), /clotted/);
    await settled(p);
    await p.locator('.top a').first().click();
    await p.waitForSelector('.dive');
    assert.equal(new URL(p.url()).pathname, root);
  }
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
    await drawn(p);
    await p.keyboard.press('Tab');
    assert.match(await p.evaluate(() => document.activeElement.className), /skip/);
  }
});

test('the pages say where they live', () => {
  for (const path of PAGES) {
    assert.match(page(path), new RegExp(`rel="canonical" href="https://bloodxr.com/${path}"`));
    assert.match(readFileSync(join(SITE, 'sitemap.xml'), 'utf8'), new RegExp(`https://bloodxr.com/${path}<`));
  }
  assert.ok(existsSync(join(SITE, 'assets/brand/card.jpg')));
});

test('a world opened on its own leads back to the site, whatever folder the site is in', async (t) => {
  const { page: p, close, errors } = await open('/dist/site/demos/atrium/', { headset: true });
  t.after(close);
  await p.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  assert.equal(await p.getByRole('link', { name: 'Blood XR' }).evaluate((a) => new URL(a.href).pathname), '/dist/site/');
  await p.getByRole('button', { name: 'Enter VR' }).click();
  await p.waitForFunction(() => document.querySelector('blood-xr').app.menu);
  await p.evaluate(() => document.querySelector('blood-xr').app.menu.show());
  await p.waitForFunction(() => document.querySelector('blood-xr').app.menu.open);
  assert.deepEqual(errors, []);
});

test('the published site: from any world to the hall and on into others, by ☰ alone', { timeout: 120_000 }, async (t) => {
  const { page: p, close, errors } = await inside('/dist/site/demos/viscera/');
  t.after(close);
  await travel(p, '/dist/site');
  assert.deepEqual(errors, []);
});
