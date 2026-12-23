// Puts the website together in dist/site, laid out for GitHub Pages under /blood-xr/.
//
//   node tools/site.mjs             build every world for publishing, then the site
//   node tools/site.mjs --serve     and serve it the way GitHub Pages does
//   node tools/site.mjs --pictures  retake the posters and the social card first (needs Chrome)
//
// Pages are plain HTML that also works straight from the repository, where they show only `hello`.
// Here, each marked part is written out again for every world in site/worlds.json that was built.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { publish } from './live/publish.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist/site');
const HOME = 'https://nearbycoder.github.io/blood-xr/';
/** Folders under site/ that become folders of the site itself. */
const PAGES = ['demos', 'start', 'agents'];

const text = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const quoted = (s) => text(s).replace(/"/g, '&quot;');
const poster = (w) => (existsSync(join(root, `site/posters/${w.id}.webp`)) ? `site/posters/${w.id}.webp` : '');

/** What goes between `<!-- name -->` and `<!-- /name -->`. `up` leads from the page to the root. */
export const parts = {
  front([w], up) {
    const picture = poster(w) && `\n        <img class="poster" src="${up}${poster(w)}" alt="" fetchpriority="high">`;
    return `<blood-xr src="${up}dist/${w.id}.wasm" base="${up}demos/${w.id}/" modes="${w.modes}" activate="visible" aria-label="${quoted(`${w.name}. ${w.line} Drag to look around.`)}"></blood-xr>${picture}`;
  },
  places(worlds, up) {
    if (worlds.length < 2) return '';
    const buttons = worlds.map((w, i) => `<button data-go="${up}dist/${w.id}.wasm" data-base="${up}demos/${w.id}/" data-modes="${w.modes}" aria-pressed="${i === 0}">${text(w.name)}</button>`);
    return `<nav class="places" aria-label="Worlds to step into">\n        ${buttons.join('\n        ')}\n      </nav>`;
  },
  worlds(worlds, up) {
    return worlds.map((w) => `<article class="world" id="${w.id}" data-world>
        <div class="eye" data-eye="band" data-rest="0.82">
          <blood-xr src="${up}dist/${w.id}.wasm" base="${up}demos/${w.id}/" modes="${w.modes}" activate="click" aria-label="${quoted(w.name)}. Drag to look around."></blood-xr>${poster(w) && `
          <img class="poster" src="${up}${poster(w)}" alt="" loading="lazy">`}
          <svg class="lids" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
            <path class="lid" d="M0 0H1000V1000H0ZM-90 515C200 100 700 100 1090 490C780 900 260 900 -90 515Z"/>
            <path class="rim" d="M-90 515C200 100 700 100 1090 490C780 900 260 900 -90 515Z"/>
          </svg>
        </div>
        <div class="about">
          <h2>${text(w.name)}</h2>
          <div>
            <p>${text(w.line)}</p>
            <p>${text(w.play)}</p>
          </div>
          <div class="act">
            <button class="go" data-enter="immersive-vr">Enter VR</button>${w.modes.includes('ar') ? `
            <button class="go ar" data-enter="immersive-ar">Use my room</button>` : ''}
            <button class="go no-headset" data-start>Play here</button>
            <a href="${up}demos/${w.id}/">Fill the window<span class="unseen"> with ${text(w.name)}</span></a>
            <a href="https://github.com/nearbycoder/blood-xr/tree/main/demos/${w.id}">Read its code<span class="unseen">, ${text(w.name)}</span></a>
          </div>
          <p data-note role="status"></p>
        </div>
      </article>`).join('\n      ');
  },
};

export function fill(html, worlds, up) {
  return html.replace(/<!-- (\w+) -->[^]*?<!-- \/\1 -->/g, (_, name) => parts[name](worlds, up));
}

export const allWorlds = () => JSON.parse(readFileSync(join(root, 'site/worlds.json'), 'utf8'));

/** Builds a world into the site, without the exports that let an agent change it. */
function published({ id }) {
  if (!existsSync(join(root, `demos/${id}/index.html`))) return false;
  try {
    publish(id, join(out, `dist/${id}.wasm`));
    return true;
  } catch {
    // `blood` has said why. One world that doesn't compile shouldn't take the site down with it.
    console.error(`${id}: build failed, so the site leaves it out`);
    return false;
  }
}

/** Writes dist/site and returns the worlds that are in it. */
export function assemble() {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'dist'), { recursive: true });
  const worlds = allWorlds().filter(published);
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

  // Until <blood-xr> reads `base`, a world looks for its files next to the page that shows it.
  for (const w of worlds) {
    for (const file of readdirSync(join(out, 'demos', w.id))) {
      if (file.endsWith('.html')) continue;
      for (const beside of ['', 'demos/']) {
        if (existsSync(join(out, beside, file))) throw new Error(`Two worlds have a file called ${file}. Rename one.`);
        cpSync(join(out, 'demos', w.id, file), join(out, beside, file), { recursive: true });
      }
    }
  }

  // The site's own folders move up one level.
  const lift = (html) => html.replace(/(["'])((?:\.\.\/)*)site\/(demos|start|agents)\//g, '$1$2$3/');
  page('index.html', 'index.html', (html) => lift(fill(html, worlds, '')));
  for (const name of PAGES) {
    page(`site/${name}/index.html`, `${name}/index.html`, (html) => lift(fill(html, worlds, '../../')).replaceAll('../../', '../'));
  }
  page('site/404.html', '404.html');

  const urls = ['', ...PAGES.map((p) => `${p}/`), ...worlds.map((w) => `demos/${w.id}/`)];
  writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${HOME}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  writeFileSync(join(out, '.nojekyll'), '');
  return worlds;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain',
};

/** Serves dist/site under /blood-xr/, compressed and with its 404 page, like GitHub Pages. */
export function serveSite(port = 0) {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const send = (status, path) => {
      const packed = /\.(html|js|css|wasm|json|svg|xml|txt)$/.test(path);
      const body = readFileSync(join(out, path));
      res.writeHead(status, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'max-age=600', ...(packed && { 'content-encoding': 'gzip' }) });
      res.end(packed ? gzipSync(body) : body);
    };
    if (pathname === '/') return res.writeHead(302, { location: '/blood-xr/' }).end();
    const path = join('/', decodeURIComponent(pathname)).replace(/^\/blood-xr\//, '').replace(/(^|\/)$/, '$1index.html');
    try { send(200, path); } catch { send(404, '404.html'); }
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done({ server, port: server.address().port })));
}

/** Retakes site/posters and the social card from the worlds themselves. */
async function pictures(worlds) {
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
  for (const w of worlds) {
    await page.goto(`http://localhost:${port}/blood-xr/demos/${w.id}/`);
    await page.addStyleTag({ content: 'body > :not(canvas, blood-xr) { display: none !important }' });
    await page.waitForTimeout(w.pictureAfter ?? 4000);
    await save(`site/posters/${w.id}.webp`, 'image/webp', 0.8);
  }
  worlds = assemble();
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto(`http://localhost:${port}/blood-xr/`);
  await page.setContent(fill(readFileSync(join(root, 'site/card.html'), 'utf8'), worlds, ''), { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await save('assets/brand/card.png', 'image/png');
  await browser.close();
  server.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wants = (flag) => process.argv.includes(flag);
  let worlds = assemble();
  if (wants('--pictures')) {
    await pictures(worlds);
    worlds = assemble();
  }
  console.log(`dist/site: ${worlds.map((w) => w.id).join(', ')}`);
  if (wants('--serve')) {
    const { port } = await serveSite(8081);
    console.log(`http://localhost:${port}/blood-xr/`);
  }
}
