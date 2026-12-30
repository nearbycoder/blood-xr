// Puts the website together in dist/site. Its paths are relative, so it works at the root of
// bloodxr.com and under /blood-xr/ alike.
//
//   node tools/site.mjs             build every world for publishing, then the site
//   node tools/site.mjs --serve     and serve it, at / and at /blood-xr/
//   node tools/site.mjs --keep      use the worlds it built last time
//   node tools/site.mjs --pictures  retake the posters and the social card first (needs Chrome)
//   node tools/site.mjs --pictures atrium heart   retake only these posters, and build nothing else
//   node tools/site.mjs --captures DIR [id ...]  encode selected saved gameplay stills at both sizes
//   node tools/site.mjs --small     only make the small poster of each that has none yet (needs Chrome)
//
// Pages are plain HTML that also works straight from the repository, where they show only `hello`.
// Here, each marked part is written out again for every world in site/worlds.json that was built.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { availableParallelism } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, buildAll, MENU } from './build.mjs';
import { serve } from './serve.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist/site');
const HOME = 'https://bloodxr.com/';
/** Those with a card on the site. The others are only gone to from inside, so they are published all the same. */
const shown = (worlds) => worlds.filter((w) => !w.hidden);
/** Folders under site/ that become folders of the site itself. */
const PAGES = ['demos', 'start', 'agents'];

const text = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const quoted = (s) => text(s).replace(/"/g, '&quot;');
const there = (path) => (existsSync(join(root, path)) ? path : '');
const poster = (w) => there(`site/posters/${w.id}.webp`);
/** The same, small enough to have eighteen of them on a page. `--small` makes them. */
const small = (w) => there(`site/posters/small/${w.id}.webp`);
const SMALL = [640, 400];

const picture = (w, up, sizes, alt = '') => {
  if (!poster(w)) return '';
  const both = small(w) ? ` srcset="${up}${small(w)} ${SMALL[0]}w, ${up}${poster(w)} 1600w" sizes="${sizes}"` : '';
  return `<img src="${up}${poster(w)}"${both} alt="${quoted(alt)}" loading="lazy" decoding="async">`;
};

const view = (w, up, label, sizes) => `<blood-xr src="${up}dist/${w.id}.wasm" base="${up}demos/${w.id}/" modes="${w.modes}" activate="click"${w.fingers ? ` fingers="${w.fingers}"` : ''}${w.drag ? ` drag="${w.drag}"` : ''} aria-label="${quoted(label)}"></blood-xr>${picture(w, up, sizes, w.pictureOf?.alt)}`;

/** What one comes for, in the order the page has them, and what it says about each. */
const GROUPS = {
  play: ['Play', 'Blades, bows, rollers and teeth. Start here if you came for a game.'],
  wander: ['Wander', 'Nothing to win. Look around, reach in, and stay as long as you like.'],
  make: ['Make', 'You get a few things to begin with. What comes of them is yours.'],
};

/** The worlds in the hall, oldest first. It is laid out by the same groups, so its list says them for both. */
export const inHall = () => [...readFileSync(join(root, 'demos/atrium/worlds.blood'), 'utf8')
  .matchAll(/Place \{ name: "([^"]*)", folder: "([^"]*)", mini: \d+, group: (\w+)(, fresh: true)?/g)]
  .map(([, name, id, group, fresh]) => ({ name, id, group: group.toLowerCase(), fresh: Boolean(fresh) }));

/** The worlds with their groups, the newest first, and the hall itself last. */
export function sorted(worlds) {
  const hall = inHall();
  const age = (w) => (w.id === 'atrium' ? -1 : hall.findIndex((h) => h.id === w.id) + 1 || hall.length + 1);
  return worlds.map((w) => {
    const known = hall.find((h) => h.id === w.id);
    return { ...w, group: GROUPS[w.group] ? w.group : known?.group ?? 'play', fresh: w.fresh ?? known?.fresh ?? false };
  }).sort((a, b) => age(b) - age(a));
}

const card = (w, up, first) => `<article class="world${first ? ' first' : ''}" id="${w.id}">
          <div class="chamber">
            ${view(w, up, `${w.name}. ${w.play}`, first ? '100vw' : '(max-width: 860px) 100vw, 34vw')}
            <button aria-label="Open ${quoted(w.name)}" tabindex="-1"></button>
          </div>
          <div class="about">
            <h3 style="--letters: ${w.name.length}">${text(w.name)}</h3>
            <p>${text(w.line)}</p>
            <p class="play">${text(w.play)}</p>
            <div class="act">
              <button class="go vr" data-enter="vr">Enter VR</button>${w.modes.includes('ar') ? `
              <button class="go thin ar" data-enter="ar">Use my room</button>` : ''}
              <button class="go thin" data-open>Open<span class="unseen"> ${text(w.name)}</span></button>
              <button class="go thin" data-shut>Leave</button>
              <a href="https://github.com/nearbycoder/blood-xr/tree/main/demos/${w.id}">Its code<span class="unseen">, ${text(w.name)}</span></a>
            </div>
            <p data-note role="status"></p>
          </div>
        </article>`;

/** Games made with the engine that live in repositories of their own, each at the address its name gives it. */
export const allGames = () => JSON.parse(readFileSync(join(root, 'site/games.json'), 'utf8'));
const THEIRS = 'nearbycoder';

const game = (g, up) => `<li>
            <a class="game" href="https://${THEIRS}.github.io/${g.id}/"><img src="${up}site/posters/games/${g.id}.webp" width="800" height="500" alt="" loading="lazy" decoding="async"><b>${text(g.name)}</b></a>
            <p>${text(g.line)}</p>
            <a href="https://github.com/${THEIRS}/${g.id}">Its code<span class="unseen">, ${text(g.name)}</span></a>
          </li>`;

/** What goes between `<!-- name -->` and `<!-- /name -->`. `up` leads from the page to the root. */
export const parts = {
  /** The world behind the front page: the first that is fit to be seen that way. */
  stage(worlds, up) {
    const w = worlds.find((w) => w.path) ?? worlds.find((w) => w.behind);
    if (!w) return '<div class="stage"></div>';
    return `<div class="stage" data-stage${w.path ? ` data-path="${up}demos/${w.id}/${w.path}"` : ''}>${view(w, up, `${w.name}, behind the page. ${w.line}`, '100vw')}</div>`;
  },
  /** How big the smallest world is, from the file itself, so that the page can't be wrong about it. */
  size(worlds) {
    const [file] = worlds.map((w) => readFileSync(join(out, `dist/${w.id}.wasm`))).sort((a, b) => a.length - b.length);
    return `${Math.round(file.length / 1024)} KB, or ${Math.round(gzipSync(file, { level: 9 }).length / 1024)} KB compressed`;
  },
  many: (worlds) => String(worlds.length),
  /** A few for the front page: the newest of each group, and two more games. */
  chosen(worlds, up) {
    const of = (group) => worlds.filter((w) => w.group === group && w.id !== 'atrium');
    const [first, second, third] = of('play');
    return [first, of('make')[0], second, of('wander')[0], third].filter(Boolean).map((w, i) => card(w, up, i === 0)).join('\n        ');
  },
  /** Every world as a drop with a picture in it, by group. Each leads to its card on the page of all worlds. */
  drops(worlds, up) {
    return Object.entries(GROUPS).map(([group, [name]]) => {
      const some = worlds.filter((w) => w.group === group);
      return some.length ? `<div class="vein">
          <h3>${name}</h3>
          <ul>
            ${some.map((w) => `<li><a class="drop" href="${up}site/demos/#${w.id}"><span>${picture(w, up, '160px')}</span><b>${text(w.name)}</b>${w.fresh ? ' <em>new</em>' : ''}</a></li>`).join('\n            ')}
          </ul>
        </div>` : '';
    }).join('\n        ');
  },
  games: (worlds, up) => allGames().map((g) => game(g, up)).join('\n          '),
  /** All of them, a part of the page for each group. */
  worlds(worlds, up) {
    return Object.entries(GROUPS).map(([group, [name, says]]) => {
      const some = worlds.filter((w) => w.group === group);
      return some.length ? `<section class="bone kind" id="${group}">
      <div class="ground"></div>
      <h2 data-wet="8">${name}</h2>
      <p>${says}</p>
    </section>
    <section class="dark chambers" data-cells>
      <div class="ground"></div>
      <div class="worlds">
        ${some.map((w, i) => card(w, up, i === 0)).join('\n        ')}
      </div>
    </section>` : '';
    }).join('\n    ');
  },
};

export function fill(html, worlds, up) {
  return html.replace(/<!-- (\w+) -->[^]*?<!-- \/\1 -->/g, (_, name) => parts[name](worlds, up));
}

export const allWorlds = () => JSON.parse(readFileSync(join(root, 'site/worlds.json'), 'utf8'));

/** What the menu is built and named by, like a world. */
const THE_MENU = { id: MENU };

/** The files of a world: what every visitor gets, and what a page fetches when somebody changes things by hand. */
const files = (w) => (w === THE_MENU ? ['menu.wasm'] : [`${w.id}.wasm`, `${w.id}.edit.wasm`]);

/** Builds what isn't there yet, a few at a time, and returns the worlds that have all their files. */
async function published(worlds, keep) {
  const queue = worlds.flatMap((w) => files(w).map((file, i) => ({ w, edit: i === 1, built: join(root, 'dist/published', file) })))
    .filter(({ built }) => !keep || !existsSync(built));
  const failed = new Set();
  await Promise.all(Array.from({ length: Math.min(4, Math.ceil(availableParallelism() / 2)) }, async () => {
    while (queue.length) {
      const { w, edit, built } = queue.shift();
      const { ok, diagnostics } = await build(w.id, { publish: true, edit, out: built, optimize: false });
      if (ok || failed.has(w)) continue;
      failed.add(w);
      if (w === THE_MENU) throw new Error(`${diagnostics}\nThe menu could not be built, and every world needs it.`);
      // One world that doesn't compile shouldn't take the site down with it.
      console.error(`${diagnostics}\n${w.id}: build failed, so the site leaves it out`);
    }
  }));
  return worlds.filter((w) => !failed.has(w));
}

/** Writes dist/site and returns the worlds that are in it. `keep` uses worlds that are already built. */
export async function assemble({ keep = false } = {}) {
  const there = allWorlds().filter(({ id }) => existsSync(join(root, `demos/${id}/index.html`)));
  const worlds = (await published([THE_MENU, ...there], keep)).filter((w) => w !== THE_MENU);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'dist'), { recursive: true });
  for (const w of [...worlds, THE_MENU]) for (const file of files(w)) cpSync(join(root, 'dist/published', file), join(out, 'dist', file));
  if (!worlds.length) throw new Error('No world could be built, so there is no site.');
  const copy = (path, keep = () => true) => cpSync(join(root, path), join(out, path), { recursive: true, filter: (from) => keep(relative(root, from)) });
  const page = (from, to, change = (html) => html) => {
    mkdirSync(join(out, to, '..'), { recursive: true });
    writeFileSync(join(out, to), change(readFileSync(join(root, from), 'utf8')));
  };

  copy('host', (path) => !path.endsWith('.test.mjs') && !path.endsWith('.md') && path !== 'host/live');
  copy('assets/icon.svg');
  copy('assets/brand');
  copy('assets/font', (path) => !/\.(ttf|md)$/.test(path));
  copy('LICENSE');
  copy('gencade.txt');
  copy('site', (path) => !/\.html$|(worlds|games)\.json$/.test(path) && !PAGES.includes(path.slice('site/'.length)));
  for (const w of worlds) {
    copy(`demos/${w.id}`, (path) => !/\.(blood|mjs|lock|md|py)$|\/bake$|\/look\.html$/.test(path));
  }

  // The site's own folders move up one level.
  // For the hall and the headset's menu, which offer only what is here. See host/places.js.
  const listed = sorted(shown(worlds));
  writeFileSync(join(out, 'site/worlds.json'), JSON.stringify(listed.map(({ id, name, group, fresh, line }) => ({ id, name, group, fresh, line }))));
  const lift = (html) => html.replace(/(["'])((?:\.\.\/)*)site\/(demos|start|agents)\//g, '$1$2$3/');
  page('index.html', 'index.html', (html) => lift(fill(html, listed, '')));
  for (const name of PAGES) {
    page(`site/${name}/index.html`, `${name}/index.html`, (html) => lift(fill(html, listed, '../../')).replaceAll('../../', '../'));
  }
  page('site/404.html', '404.html');

  const urls = ['', ...PAGES.map((p) => `${p}/`), ...shown(worlds).map((w) => `demos/${w.id}/`)];
  writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${HOME}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  writeFileSync(join(out, '.nojekyll'), '');
  return worlds;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json',
};

/** Serves dist/site at / and under /blood-xr/, compressed and with its 404 page. */
export function serveSite(port = 0) {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const send = (status, path) => {
      const packed = /\.(html|js|css|wasm|json|svg|xml|txt)$/.test(path);
      const body = readFileSync(join(out, path));
      res.writeHead(status, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'max-age=600', ...(packed && { 'content-encoding': 'gzip' }) });
      res.end(packed ? gzipSync(body) : body);
    };
    if (pathname === '/blood-xr') return res.writeHead(302, { location: '/blood-xr/' }).end();
    const path = join('/', decodeURIComponent(pathname)).replace(/^\/(blood-xr\/)?/, '').replace(/(^|\/)$/, '$1index.html');
    try { send(200, path); } catch { send(404, '404.html'); }
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done({ server, port: server.address().port })));
}

/** Makes the small posters from the large ones: those of `these`, or of every world that has none yet. */
async function shrink(page, these) {
  const ids = readdirSync(join(root, 'site/posters')).filter((f) => f.endsWith('.webp')).map((f) => f.slice(0, -5));
  mkdirSync(join(root, 'site/posters/small'), { recursive: true });
  for (const id of these ? ids.filter((id) => these.includes(id)) : ids.filter((id) => !small({ id }))) {
    const url = await page.evaluate(async ([src, [w, h]]) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/webp;base64,${src}`)).blob());
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const c = canvas.getContext('2d');
      c.imageSmoothingQuality = 'high';
      c.drawImage(bitmap, 0, 0, w, h);
      return canvas.toDataURL('image/webp', 0.72);
    }, [readFileSync(join(root, `site/posters/${id}.webp`)).toString('base64'), SMALL]);
    writeFileSync(join(root, `site/posters/small/${id}.webp`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    console.log(`site/posters/small/${id}.webp`);
  }
}

/**
 * Asks a running world for one thing, as `pictureOf` in site/worlds.json has it: one of its tools with its arguments, or a
 * word of the world's own, which it finds under `@do`. Worlds are pictured as a developer's build, which answers to
 * tools. So no world has to carry them to its visitors for the sake of a picture.
 */
const request = (page, order) => page.evaluate((order) => {
  const { x } = document.querySelector('blood-xr').app;
  const [, name, args] = /^(\S+)(?: (\{.*\}))?$/.exec(order) ?? [];
  if (args && JSON.parse(x.command(JSON.stringify({ op: 'tool', name, args: JSON.parse(args) }))).ok) return;
  x.restore('@do', order);
}, order);

/** A live frame or a saved gameplay capture. Keep the whole height when cropping a wide still. */
async function save(page, path, type, quality, capture) {
  const png = capture ? readFileSync(capture.path) : await page.screenshot({ type: 'png' });
  const url = await page.evaluate(async ([src, as, q, align]) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob());
    const { width, height } = bitmap;
    const canvas = document.createElement('canvas');
    const c = canvas.getContext('2d');
    if (align == null) {
      canvas.width = width;
      canvas.height = height;
      c.drawImage(bitmap, 0, 0);
    } else {
      canvas.width = 1600;
      canvas.height = 1000;
      const crop = height * canvas.width / canvas.height;
      if (height < canvas.height || width < crop || !(align >= 0 && align <= 1)) throw new Error('Expected a full-size landscape capture and alignment from 0 to 1.');
      c.imageSmoothingQuality = 'high';
      c.drawImage(bitmap, (width - crop) * align, 0, crop, height, 0, 0, canvas.width, canvas.height);
    }
    bitmap.close();
    return canvas.toDataURL(as, q);
  }, [png.toString('base64'), type, quality, capture?.align]);
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  console.log(path);
}

/** The source stills live outside the repository. Match them by the game's folder and the shot name. */
async function captures(folder, ids) {
  const worlds = allWorlds().filter((w) => w.pictureOf?.capture && (!ids.length || ids.includes(w.id)));
  if (!folder || ids.some((id) => !worlds.some((w) => w.id === id))) throw new Error('Use --captures DIR with optional world IDs that have a capture in site/worlds.json.');
  const browser = await (await import('playwright-core')).chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    for (const { id, pictureOf: { capture, align = 0.5 } } of worlds) {
      await save(page, `site/posters/${id}.webp`, 'image/webp', 0.8, { path: join(folder, id, capture), align });
    }
    await shrink(page, worlds.map((w) => w.id));
  } finally {
    await browser.close();
  }
}

/** Retakes the posters of `worlds`, large and small, from the worlds themselves. Only these are built. */
async function posters(worlds) {
  const failed = (await buildAll([...worlds.map((w) => w.id), MENU])).filter((r) => !r.ok);
  if (failed.length) throw new Error(failed.map((r) => `${r.diagnostics}\n${r.name} did not compile.`).join('\n'));
  const { chromium } = await import('playwright-core');
  const { server, port } = await serve();
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    for (const w of worlds) {
      await page.goto(`http://localhost:${port}/demos/${w.id}/`);
      await page.addStyleTag({ content: 'body > :not(canvas, blood-xr), blood-xr::part(fill), blood-xr::part(change), blood-xr::part(worlds), blood-xr::part(settings), blood-xr::part(site), blood-xr::part(bar) { display: none !important }' });
      if (w.pictureOf) {
        // A world that starts empty: what to put in it, and the key that sets it going.
        await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 20);
        for (const order of w.pictureOf.ask) {
          await request(page, order);
          await page.waitForTimeout(1000);
        }
        if (w.pictureOf.hold) await page.keyboard.down(w.pictureOf.hold);
      }
      await page.waitForTimeout(w.pictureAfter ?? 4000);
      await save(page, `site/posters/${w.id}.webp`, 'image/webp', 0.8);
      if (w.pictureOf?.hold) await page.keyboard.up(w.pictureOf.hold);
    }
    await shrink(page, worlds.map((w) => w.id));
  } finally {
    await browser.close();
    server.close();
  }
}

/** Retakes the social card, which is the front page of the site in dist/site once the blood has had time to run. */
async function socialCard() {
  const { chromium } = await import('playwright-core');
  const { server, port } = await serveSite();
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    await page.goto(`http://localhost:${port}/`);
    await page.addStyleTag({ content: '.bar *, .lead .act, .lead .no-headset { display: none !important } .pin h1 { font-size: 21vw; top: 84px } .lead { width: 54vw; bottom: 44px } .lead > p:first-child { font-size: 31px }' });
    await page.waitForTimeout(6500);
    await save(page, 'assets/brand/card.jpg', 'image/jpeg', 0.88);
  } finally {
    await browser.close();
    server.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wants = (flag) => process.argv.includes(flag);
  if (wants('--captures')) {
    const [folder, ...ids] = process.argv.slice(process.argv.indexOf('--captures') + 1);
    await captures(folder, ids);
    process.exit();
  }
  if (wants('--small')) {
    const browser = await (await import('playwright-core')).chromium.launch({ channel: 'chrome' });
    try { await shrink(await browser.newPage(), null); } finally { await browser.close(); }
    process.exit();
  }
  const only = wants('--pictures') ? process.argv.slice(process.argv.indexOf('--pictures') + 1).filter((a) => !a.startsWith('--')) : [];
  if (wants('--pictures')) {
    const all = shown(allWorlds());
    const unknown = only.filter((id) => !all.some((w) => w.id === id));
    if (unknown.length) {
      console.error(`site/worlds.json has no ${unknown.join(', ')}. There are: ${all.map((w) => w.id).join(', ')}.`);
      process.exit(2);
    }
    await posters(only.length ? all.filter((w) => only.includes(w.id)) : all);
    if (only.length && !wants('--serve')) process.exit();
  }
  let worlds = await assemble({ keep: wants('--keep') });
  if (wants('--pictures') && !only.length) {
    await socialCard();
    worlds = await assemble({ keep: true });
  }
  console.log(`dist/site: ${worlds.map((w) => w.id).join(', ')}`);
  if (wants('--serve')) {
    const { port } = await serveSite(8081);
    console.log(`http://localhost:${port}/blood-xr/`);
  }
}
