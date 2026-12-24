// Puts the website together in dist/site. Its paths are relative, so it works at the root of
// bloodxr.com and under /blood-xr/ alike.
//
//   node tools/site.mjs             build every world for publishing, then the site
//   node tools/site.mjs --serve     and serve it, at / and at /blood-xr/
//   node tools/site.mjs --keep      use the worlds it built last time
//   node tools/site.mjs --pictures  retake the posters and the social card first (needs Chrome)
//   node tools/site.mjs --pictures atrium heart   retake only these posters
//
// Pages are plain HTML that also works straight from the repository, where they show only `hello`.
// Here, each marked part is written out again for every world in site/worlds.json that was built.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { availableParallelism } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, MENU } from './build.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist/site');
const HOME = 'https://bloodxr.com/';
/** Those with a card on the site. The others are only gone to from inside, so they are published all the same. */
const shown = (worlds) => worlds.filter((w) => !w.hidden);
/** Folders under site/ that become folders of the site itself. */
const PAGES = ['demos', 'start', 'agents'];

const text = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const quoted = (s) => text(s).replace(/"/g, '&quot;');
const poster = (w) => (existsSync(join(root, `site/posters/${w.id}.webp`)) ? `site/posters/${w.id}.webp` : '');

const view = (w, up, label, more = '') => `<blood-xr src="${up}dist/${w.id}.wasm" base="${up}demos/${w.id}/" modes="${w.modes}" activate="click"${w.fingers ? ` fingers="${w.fingers}"` : ''}${w.drag ? ` drag="${w.drag}"` : ''} aria-label="${quoted(label)}"${more}></blood-xr>${poster(w) && `<img src="${up}${poster(w)}" alt="" loading="lazy" decoding="async">`}`;

/** What goes between `<!-- name -->` and `<!-- /name -->`. `up` leads from the page to the root. */
export const parts = {
  /** The world behind the front page: the first that is fit to be seen that way. */
  stage(worlds, up) {
    const w = worlds.find((w) => w.path) ?? worlds.find((w) => w.behind);
    if (!w) return '<div class="stage"></div>';
    return `<div class="stage" data-stage${w.path ? ` data-path="${up}demos/${w.id}/${w.path}"` : ''}>${view(w, up, `${w.name}, behind the page. ${w.line}`)}</div>`;
  },
  /** How big the smallest world is, from the file itself, so that the page can't be wrong about it. */
  size(worlds) {
    const file = readFileSync(join(out, `dist/${worlds.at(-1).id}.wasm`));
    return `${Math.round(file.length / 1024)} KB, or ${Math.round(gzipSync(file, { level: 9 }).length / 1024)} KB compressed`;
  },
  worlds(worlds, up) {
    return worlds.map((w) => `<article class="world" id="${w.id}">
          <div class="chamber">
            ${view(w, up, `${w.name}. ${w.play}`)}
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
        </article>`).join('\n        ');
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
  copy('site', (path) => !/\.html$|worlds\.json$/.test(path) && !PAGES.includes(path.slice('site/'.length)));
  for (const w of worlds) {
    copy(`demos/${w.id}`, (path) => !/\.(blood|mjs|lock|md)$/.test(path));
  }

  // The site's own folders move up one level.
  const lift = (html) => html.replace(/(["'])((?:\.\.\/)*)site\/(demos|start|agents)\//g, '$1$2$3/');
  page('index.html', 'index.html', (html) => lift(fill(html, shown(worlds), '')));
  for (const name of PAGES) {
    page(`site/${name}/index.html`, `${name}/index.html`, (html) => lift(fill(html, shown(worlds), '../../')).replaceAll('../../', '../'));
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

/** Retakes site/posters and the social card from the worlds themselves. */
async function pictures(worlds, only) {
  const { chromium } = await import('playwright-core');
  const { server, port } = await serveSite();
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const save = async (path, type, quality) => {
    const png = (await page.screenshot({ type: 'png' })).toString('base64');
    const url = await page.evaluate(async ([src, as, q]) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob());
      const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      return canvas.toDataURL(as, q);
    }, [png, type, quality]);
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    console.log(path);
  };
  for (const w of shown(worlds).filter((w) => !only.length || only.includes(w.id))) {
    await page.goto(`http://localhost:${port}/blood-xr/demos/${w.id}/`);
    await page.addStyleTag({ content: 'body > :not(canvas, blood-xr), blood-xr::part(fill), blood-xr::part(change), blood-xr::part(worlds), blood-xr::part(settings), blood-xr::part(site), blood-xr::part(bar) { display: none !important }' });
    if (w.pictureOf) {
      // A world that starts empty: what to put in it, and the key that sets it going.
      await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 20);
      for (const order of w.pictureOf.ask) {
        await page.evaluate((order) => document.querySelector('blood-xr').app.x.restore('@do', order), order);
        await page.waitForTimeout(1000);
      }
      await page.keyboard.down(w.pictureOf.hold);
    }
    await page.waitForTimeout(w.pictureAfter ?? 4000);
    await save(`site/posters/${w.id}.webp`, 'image/webp', 0.8);
    if (w.pictureOf) await page.keyboard.up(w.pictureOf.hold);
  }
  if (only.length) { await browser.close(); server.close(); return; }
  worlds = await assemble({ keep: true });
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto(`http://localhost:${port}/`);
  // The card is the front page itself, once the blood has had time to run.
  await page.addStyleTag({ content: '.bar *, .lead .act, .lead .no-headset { display: none !important } .pin h1 { font-size: 21vw; top: 84px } .lead { width: 54vw; bottom: 44px } .lead > p:first-child { font-size: 31px }' });
  await page.waitForTimeout(6500);
  await save('assets/brand/card.jpg', 'image/jpeg', 0.88);
  await browser.close();
  server.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wants = (flag) => process.argv.includes(flag);
  let worlds = await assemble({ keep: wants('--keep') });
  if (wants('--pictures')) {
    await pictures(worlds, process.argv.slice(process.argv.indexOf('--pictures') + 1).filter((a) => !a.startsWith('--')));
    worlds = await assemble({ keep: true });
  }
  console.log(`dist/site: ${worlds.map((w) => w.id).join(', ')}`);
  if (wants('--serve')) {
    const { port } = await serveSite(8081);
    console.log(`http://localhost:${port}/blood-xr/`);
  }
}
