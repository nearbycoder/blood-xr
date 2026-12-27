// Is this folder fit to publish? node .github/check-site.mjs dist/site
//
// Anyone may change what is in a world, for themselves: with their own hands, kept in their own browser.
// Nobody else may, and an agent only on its developer's computer. So this checks that
//
//   - no page has the mark that starts host/live, and host/live isn't there: that is what listens to a
//     server and lets an agent in
//   - what a visitor downloads first can't be changed at all. It can say how it stands (`bxr_snapshot`),
//     which only reads, so that the build that can be changed takes over without a jump
//   - that second build is beside each world and answers to nothing an agent uses
//   - the scripts that send it anything (host/edit), and those that keep somebody's own worlds
//     (host/worlds), have no ear for the network, another window, another site or the page's address, and
//     never run text as code. No other script calls the first
//   - no world is larger than tools/limits.mjs lets it be. Visitors download these very files, and the tests
//     only ever weigh those that a Mac builds
//
// docs/CHANGING.md says why this is enough. The site has to work both at the top of its own domain and in
// a folder of github.io, so whatever it loads is named by a relative path. The few places that need a
// whole address, for search engines and link previews, use the `homepage` in package.json.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tooLarge } from '../tools/limits.mjs';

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

const EDITS = ['bxr_command', 'bxr_edit', 'bxr_resume'];
const HANDS_OVER = ['bxr_snapshot', 'bxr_reply'];

/**
 * Problems with one WebAssembly file. `edit` says that it is the build of a world that takes changes, which
 * has another name on the site, and `menu` that it is the headset's menu, which is nobody's world. Only experiences are looked at closely.
 */
export function checkWasm(bytes, { edit = false, menu = false } = {}) {
  const names = WebAssembly.Module.exports(new WebAssembly.Module(bytes)).map((e) => e.name);
  if (!names.some((name) => name.startsWith('bxr_'))) return [];
  const has = (name) => names.includes(name);
  const problems = names.filter((name) => name.startsWith('bxr_panel')).map((name) => `exports ${name}, which only an agent uses`);
  if (edit) problems.push(...EDITS.filter((name) => !has(name)).map((name) => `has no ${name}, so nothing in it can be changed`));
  else problems.push(...EDITS.filter(has).map((name) => `exports ${name}, so it was not built for publishing`));
  if (Buffer.from(bytes).includes('/live/plucked/')) problems.push('asks for things out of the browser that only an agent has');
  problems.push(...['bxr_frame', ...(menu ? [] : HANDS_OVER)].filter((name) => !has(name)).map((name) => `has no ${name}`));
  return problems;
}

/** Ways in from outside, and ways to turn text into code. */
const OUTSIDE = [
  [/\b(?:WebSocket|EventSource|RTCPeerConnection|BroadcastChannel|MessageChannel|SharedWorker|Worker|postMessage|onmessage|importScripts)\b/, 'can hear from outside the page'],
  [/['"`]message['"`]/, 'listens for messages'],
  [/\blocation\b|\bdocument\s*\.\s*(?:referrer|cookie|URL)\b/, 'reads the address of the page'],
  [/\b(?:window|globalThis|self)\s*\.\s*(?:parent|top|opener|name)\b/, 'reaches for another window'],
  [/\beval\b|\bFunction\s*\(|\b(?:setTimeout|setInterval)\s*\(\s*['"`]/, 'runs text as code'],
  [/\b(?:inner|outer)HTML\b|\binsertAdjacentHTML\b|\bdocument\s*\.\s*write/, 'makes a page out of text'],
  [/\bimport\s*\(\s*(?!['"][^'"]*['"]\s*\))/, 'imports from an address it puts together'],
];

// An offline game's worker lists even the optional editor files by name. Only
// the generated list of [path, digest] pairs is data. Check the worker itself.
function executable(path, source) {
  if (basename(path) !== 'sw.js') return source;
  const header = source.match(/^const VERSION = '[0-9a-f]{16}';\nconst FILES = (\[[^]*?\]);\n\n/);
  if (!header) return source;
  const body = source.slice(header[0].length);
  if (body !== readFileSync(new URL('../host/pwa/worker.js', import.meta.url), 'utf8')) return source;
  try {
    const files = JSON.parse(header[1]);
    if (files.every((pair) => Array.isArray(pair) && pair.length === 2
      && typeof pair[0] === 'string' && typeof pair[1] === 'string' && /^[0-9a-f]{64}$/.test(pair[1]))) return body;
  } catch { /* Unrecognised headers get checked in full. */ }
  return source;
}

/** Problems with one script, by its path on the site. */
export function checkScript(path, source) {
  const code = executable(path, source).replace(/\/\*[^]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  if (path.startsWith('host/live/')) return ['belongs to live editing, which stays on a developer\'s computer'];
  const hears = /^host\/(?:edit|worlds)\//.test(path) ? OUTSIDE.filter(([pattern]) => pattern.test(code)).map(([, what]) => `${what}, and what it hears could change the world`) : [];
  if (path.startsWith('host/edit/')) return hears;
  const problems = [...hears];
  if (path !== 'host/core.js' && /\bbxr_(?:command|edit|resume)\b|\.command\s*\(/.test(code)) problems.push('sends changes to a world, which only host/edit may');
  if (path !== 'host/run.js' && /['"`][^'"`]*\bedit\/(?:index|reload)\.js['"`]/.test(code)) problems.push('imports host/edit, which only host/run.js may');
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
    if (entry.name === 'own.json') found.push('says that this folder is somebody\'s own world');
    if (/\.(gguf|mtv|mlmodelc|onnx|safetensors)(\.|\/|$)|(^|\/)(speak\.py|voices\.json)$/.test(relative(folder, file))) found.push('belongs to the voices, whose licence and place are on a developer\'s computer');
    if (size > LARGEST) found.push(`is ${Math.round(size / 1e6)} MB`);
    if (/^(sitemap.*\.xml|robots\.txt)$/.test(entry.name)) {
      for (const [, url] of readFileSync(file, 'utf8').matchAll(/(?:<loc>|^sitemap:)\s*([^<\s]+)/gim)) found.push(...checkAddress('address', url));
    }
    if (file.endsWith('.html')) {
      pages++;
      found.push(...checkPage(readFileSync(file, 'utf8')));
    } else if (/\.m?js$/.test(file)) {
      found.push(...checkScript(relative(folder, file).split(sep).join('/'), readFileSync(file, 'utf8')));
    } else if (file.endsWith('.wasm')) {
      const bytes = readFileSync(file);
      const edit = file.endsWith('.edit.wasm');
      const menu = relative(folder, file) === join('dist', 'menu.wasm');
      found.push(...checkWasm(bytes, { edit, menu }));
      if (!menu && bytes.includes('bxr_frame')) {
        if (!edit) worlds++;
        const other = edit ? file.replace(/\.edit\.wasm$/, '.wasm') : file.replace(/\.wasm$/, '.edit.wasm');
        if (!existsSync(other)) found.push(`has no ${basename(other)} beside it`);
        found.push(tooLarge(basename(file, edit ? '.edit.wasm' : '.wasm'), size, edit));
      }
    }
    problems.push(...found.filter(Boolean).map((p) => `${relative(folder, file)} ${p}`));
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
