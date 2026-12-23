// Puts the repository's own pages in dist/site. Only used while there is no tools/site.mjs.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publish } from '../tools/live/publish.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist/site');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'dist'), { recursive: true });
for (const folder of ['host', 'assets']) {
  cpSync(join(root, folder), join(out, folder), { recursive: true, filter: (from) => !from.endsWith('.test.mjs') });
}
const links = [];
for (const name of readdirSync(join(root, 'demos'))) {
  const page = join(root, 'demos', name, 'index.html');
  if (!existsSync(page)) continue;
  publish(name, join(out, 'dist', `${name}.wasm`));
  publish(name, join(out, 'dist', `${name}.edit.wasm`), { edit: true });
  cpSync(join(root, 'demos', name), join(out, 'demos', name), { recursive: true, filter: (from) => !/\.(blood|mjs)$/.test(from) });
  const title = readFileSync(page, 'utf8').match(/<title>([^<]*)/)?.[1] ?? name;
  links.push(`<li><a href="demos/${name}/">${title}</a></li>`);
}
writeFileSync(join(out, 'index.html'), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blood XR</title>
<link rel="icon" href="assets/icon.svg">
<h1>Blood XR</h1>
<ul>${links.join('')}</ul>
</html>
`);
