// Is this folder fit to publish? node .github/check-site.mjs dist/site
//
// Live editing lets an agent change a running world. It belongs on a developer's computer, so
// nothing published may answer to it. The site also has to work from a subfolder, by itself.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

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

export function checkSite(folder) {
  const problems = [];
  let pages = 0;
  let worlds = 0;
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    let found = [];
    if (file.endsWith('.html')) {
      pages++;
      found = checkPage(readFileSync(file, 'utf8'));
    } else if (file.endsWith('.wasm')) {
      const bytes = readFileSync(file);
      found = checkWasm(bytes);
      if (bytes.includes('bxr_frame')) worlds++;
    }
    problems.push(...found.map((p) => `${relative(folder, file)} ${p}`));
  }
  if (!pages) problems.push('there are no pages');
  if (!worlds) problems.push('there are no experiences');
  return { problems, pages, worlds };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { problems, pages, worlds } = checkSite(process.argv[2] ?? 'dist/site');
  for (const p of problems) console.error(`✖ ${p}`);
  console.log(`${pages} pages and ${worlds} experiences: ${problems.length ? `${problems.length} problems` : 'fit to publish'}`);
  if (problems.length) process.exitCode = 1;
}
