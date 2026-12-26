// Makes a page installable and able to open offline: writes `sw.js` and `app.webmanifest` next to it,
// and points the page at both. Run it last, on a copy that will be published and not on the source,
// because the worker holds a hash of every file.
//
//   node host/pwa/build.mjs <page folder> [--root <site folder>] [--name "Name"] [more files…]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createManifest } from './manifest.js';

const WORKER = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const SKIPPED = /(^|\/)(sw\.js|\..*|.*\.(blood|mjs|map|md))$/;

/** Files a module or page names, as written. Misses addresses put together while running. */
export function references(text, type) {
  const found = [];
  const collect = (pattern) => { for (const match of text.matchAll(pattern)) found.push(match[1]); };
  if (type === '.html') {
    collect(/\s(?:src|href|poster)\s*=\s*["']([^"'#]+)["']/g);
    // Some clips are shared by worlds and named only inside their WebAssembly.
    for (const [, list] of text.matchAll(/\sdata-offline-files\s*=\s*["']([^"']+)["']/g)) {
      found.push(...list.trim().split(/\s+/).filter(Boolean));
    }
  }
  if (type !== '.css') {
    collect(/\b(?:import|export)\s[^'"`;]*?from\s*['"](\.[^'"]+)['"]/g);
    collect(/\bimport\s*\(?\s*['"](\.[^'"]+)['"]/g);
    collect(/\bnew URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g);
  }
  if (type !== '.js') collect(/\burl\(\s*["']?([^"')]+)["']?\s*\)/g);
  return found.filter((ref) => !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref));
}

/** Every file a page needs: what it names, what those name, and everything in its own folder. */
export function collectFiles(folder, root, more = []) {
  const files = new Set();
  const visit = (file) => {
    if (files.has(file) || !existsSync(file)) return;
    if (relative(root, file).startsWith('..')) throw new Error(`${file} is outside the site, ${root}.`);
    if (statSync(file).isDirectory()) return;
    files.add(file);
    const type = extname(file);
    // What somebody changed by hand has to be there without a connection too, and needs this build.
    if (type === '.wasm' && !file.endsWith('.edit.wasm')) visit(file.replace(/\.wasm$/, '.edit.wasm'));
    if (!['.html', '.js', '.css'].includes(type)) return;
    for (const ref of references(readFileSync(file, 'utf8'), type)) {
      const path = decodeURIComponent(ref.split(/[?#]/)[0]);
      // Links to other pages are left alone; each has a worker of its own.
      if (!path || path.endsWith('/') || path.endsWith('.html')) continue;
      const target = path.startsWith('/') ? join(root, path) : resolve(dirname(file), path);
      // Live editing only runs on pages that tools/live serves, never on published ones.
      if (/[\\/]host[\\/]live[\\/]/.test(target)) continue;
      // A module may only seem to name a file, in a comment for example. A page means it.
      if (type === '.html' && !existsSync(target)) throw new Error(`${file} names ${ref}, which is not there.`);
      visit(target);
    }
  };
  visit(join(folder, 'index.html'));
  for (const file of readdirSync(folder, { recursive: true })) {
    if (!SKIPPED.test(file.split(sep).join('/')) && !file.endsWith('.html')) visit(join(folder, file));
  }
  for (const file of more) {
    if (!existsSync(file)) throw new Error(`There is no ${file}.`);
    visit(resolve(file));
  }
  files.delete(join(folder, 'sw.js'));
  return [...files].sort();
}

/** The page with a manifest linked and `offline` on its first `<blood-xr>`, where it lacks them. */
export function connect(html) {
  let page = html;
  if (!/<link[^>]+rel=["']?manifest/i.test(page)) {
    page = page.replace(/<\/title>/i, '$&\n  <link rel="manifest" href="app.webmanifest">');
  }
  if (!/<blood-xr\b[^>]*\soffline\b/i.test(page)) page = page.replace(/<blood-xr\b/i, '$& offline');
  return page;
}

/**
 * Writes the manifest, unless the page has its own, and the worker. `more` names files that the
 * experience loads from outside its folder; those inside it are always kept.
 */
export function makeInstallable({ folder, root = folder, more = [], ...manifest }) {
  const page = resolve(folder);
  const html = connect(readFileSync(join(page, 'index.html'), 'utf8'));
  writeFileSync(join(page, 'index.html'), html);
  const own = join(page, 'app.webmanifest');
  if (manifest.name || !existsSync(own)) {
    const name = manifest.name ?? /<title>([^<]+)</i.exec(html)?.[1].trim() ?? basename(page);
    const icon = /<link[^>]+rel=["']icon["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1];
    const icons = manifest.icons ?? (icon ? [icon] : []);
    writeFileSync(own, `${JSON.stringify(createManifest({ ...manifest, name, icons }), null, 2)}\n`);
  }
  const hash = (data) => createHash('sha256').update(data).digest('hex');
  const files = collectFiles(page, resolve(root), more).map((file) => {
    const path = relative(page, file).split(sep).map(encodeURIComponent).join('/').replaceAll('%2E%2E', '..');
    return [path, hash(readFileSync(file))];
  });
  const index = files.find(([path]) => path === 'index.html');
  files.push(['./', index[1]]);
  // The worker's own text counts, so that a change to it makes a new version too.
  const version = hash(JSON.stringify(files) + WORKER).slice(0, 16);
  const list = `const VERSION = '${version}';\nconst FILES = ${JSON.stringify(files, null, 1)};\n`;
  writeFileSync(join(page, 'sw.js'), `${list}\n${WORKER}`);
  return { version, files: files.map(([path]) => path) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true, options: { root: { type: 'string' }, name: { type: 'string' } },
  });
  const [folder, ...more] = positionals;
  if (!folder) {
    console.error('Usage: node host/pwa/build.mjs <page folder> [--root <site folder>] [--name "Name"] [more files…]');
    process.exit(1);
  }
  const { version, files } = makeInstallable({ folder, more, root: values.root, name: values.name });
  console.log(`${folder}: version ${version}, ${files.length} files`);
}
