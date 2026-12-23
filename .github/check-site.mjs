// Is this folder fit to publish? node .github/check-site.mjs dist/site
//
// Live editing lets an agent change a running world. It belongs on a developer's computer, so
// nothing published may answer to it. The site has to work both at the top of its own domain and in
// a folder of github.io, so whatever it loads is named by a relative path. The few places that need a
// whole address, for search engines and link previews, use the `homepage` in package.json.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = new URL(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).homepage);

/** Problems with the addresses a page or file gives of itself. */
function checkAddress(name, url) {
  try {
    const { origin } = new URL(url);
    return origin === home.origin ? [] : [`gives ${url} as its ${name}, which is not on ${home.origin}`];
  } catch {
    return [`gives ${url} as its ${name}, which has to be a whole address on ${home.origin}`];
  }
}

const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find(Boolean);

/** Problems with one page, as sentences. */
export function checkPage(html) {
  const problems = [];
  if (/name\s*=\s*["']?bxr-live/i.test(html)) problems.push('turns on live editing with a bxr-live tag');
  for (const [, url] of html.matchAll(/<(?:script|img|iframe|source|video|audio|link|blood-xr)\b[^>]*?\s(?:src|href)\s*=\s*["']?([^"'\s>]+)/gi)) {
    if (/^\/(?!\/)/.test(url)) problems.push(`asks for ${url}, which is outside the site's folder`);
  }
  for (const [tag, url] of html.matchAll(/<(?:script|img|iframe|source|video|audio|link)\b[^>]*?\s(?:src|href)\s*=\s*["']?((?:https?:)?\/\/[^"'\s>]+)/gi)) {
    if (!/rel\s*=\s*["']?(canonical|alternate|me|author)/i.test(tag)) problems.push(`loads ${url} from somebody else's server`);
  }
  for (const [tag] of html.matchAll(/<(?:link|meta)\b[^>]*>/gi)) {
    if (/canonical/i.test(attribute(tag, 'rel') ?? '')) problems.push(...checkAddress('canonical link', attribute(tag, 'href')));
    const about = attribute(tag, 'property') ?? attribute(tag, 'name') ?? '';
    if (/^(og:url|og:image|twitter:image)$/i.test(about)) problems.push(...checkAddress(about, attribute(tag, 'content')));
  }
  return problems;
}

/** Problems with one WebAssembly file. Only experiences are looked at closely. */
export function checkWasm(bytes) {
  const names = WebAssembly.Module.exports(new WebAssembly.Module(bytes)).map((e) => e.name);
  if (!names.some((name) => name.startsWith('bxr_'))) return [];
  const problems = ['bxr_command', 'bxr_snapshot', 'bxr_resume', 'bxr_reply'].filter((name) => names.includes(name))
    .map((name) => `exports ${name}, so it was not built for publishing`);
  if (!names.includes('bxr_frame')) problems.push('has no bxr_frame');
  return problems;
}

// Songs are about 1.3 MB each. Something larger is a master that got in by mistake. GitHub Pages stops at
// a gigabyte, and people on a headset's Wi-Fi long before.
const LARGEST = 8e6;
const ALL = 200e6;

export function checkSite(folder) {
  const problems = [];
  let pages = 0;
  let worlds = 0;
  let bytesInAll = 0;
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const found = [];
    const { size } = statSync(file);
    bytesInAll += size;
    if (/(^|\/)\.(?!well-known\/|nojekyll$)/.test(relative(folder, file))) found.push('is hidden, so it was probably not meant to be published');
    if (/\.(gguf|mtv|mlmodelc|onnx|safetensors)(\.|\/|$)|(^|\/)(speak\.py|voices\.json)$/.test(relative(folder, file))) found.push('belongs to the voices, whose licence and place are on a developer\'s computer');
    if (size > LARGEST) found.push(`is ${Math.round(size / 1e6)} MB`);
    if (/^(sitemap.*\.xml|robots\.txt)$/.test(entry.name)) {
      for (const [, url] of readFileSync(file, 'utf8').matchAll(/(?:<loc>|^sitemap:)\s*([^<\s]+)/gim)) found.push(...checkAddress('address', url));
    }
    if (file.endsWith('.html')) {
      pages++;
      found.push(...checkPage(readFileSync(file, 'utf8')));
    } else if (file.endsWith('.wasm')) {
      const bytes = readFileSync(file);
      found.push(...checkWasm(bytes));
      if (bytes.includes('bxr_frame')) worlds++;
    }
    problems.push(...found.map((p) => `${relative(folder, file)} ${p}`));
  }
  if (!pages) problems.push('there are no pages');
  if (!worlds) problems.push('there are no experiences');
  if (bytesInAll > ALL) problems.push(`it is ${Math.round(bytesInAll / 1e6)} MB in all`);
  return { problems, pages, worlds };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { problems, pages, worlds } = checkSite(process.argv[2] ?? 'dist/site');
  for (const p of problems) console.error(`✖ ${p}`);
  console.log(`${pages} pages and ${worlds} experiences: ${problems.length ? `${problems.length} problems` : 'fit to publish'}`);
  if (problems.length) process.exitCode = 1;
}
