// Reads and writes text files inside one experience's folder, and nowhere else.
import { constants, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, sep } from 'node:path';
import { ownWorlds } from '../build.mjs';

const TEXT = new Set(['.blood', '.html', '.css', '.js', '.mjs', '.json', '.md', '.txt', '.svg', '.webmanifest']);
const MAX_BYTES = 1 << 20;

export class FileFault extends Error {}

/** The folders of demos/ that hold a package.blood. */
export function demos(root) {
  return readdirSync(join(root, 'demos'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[a-z0-9][a-z0-9_-]*$/i.test(d.name) && existsSync(join(root, 'demos', d.name, 'package.blood')))
    .map((d) => d.name).sort();
}

/** Everything that can be run: those, and people's own worlds that have code of their own. */
export const experiences = (root) => [...new Set([...demos(root), ...ownWorlds(root)])];

/** The absolute path for `path` inside the folder, having refused every way out of it. */
function inside(folder, path) {
  if (typeof path !== 'string' || !path || path.length > 300 || /[\0\\]/.test(path)) throw new FileFault('A path is relative to the experience, like "game.blood".');
  const parts = path.split('/');
  if (path.startsWith('/') || parts.some((p) => p === '' || p === '.' || p === '..' || p.startsWith('.'))) {
    throw new FileFault(`"${path}" is not allowed: paths stay inside the experience's folder and skip hidden files.`);
  }
  if (!TEXT.has(extname(path))) throw new FileFault(`Only text files can be read or written here: ${[...TEXT].join(' ')}.`);
  // Walk down rather than resolve: a link anywhere on the way could lead outside.
  let at = realpathSync(folder);
  for (const p of parts) {
    at = join(at, p);
    let info;
    try { info = lstatSync(at); } catch { continue; }
    if (info.isSymbolicLink()) throw new FileFault(`"${path}" goes through a symbolic link, which is not allowed.`);
  }
  return at;
}

export function listFiles(folder) {
  const out = [];
  const walk = (at, depth) => {
    if (depth > 8 || out.length >= 500) return;
    for (const d of readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue;
      const path = join(at, d.name);
      if (d.isDirectory()) walk(path, depth + 1);
      else if (d.isFile() && TEXT.has(extname(d.name))) out.push({ path: relative(folder, path).split(sep).join('/'), bytes: lstatSync(path).size });
    }
  };
  walk(folder, 0);
  return out;
}

export function readSource(folder, path) {
  const file = inside(folder, path);
  let fd;
  try { fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); } catch (e) {
    if (e.code !== 'ENOENT') throw new FileFault(`"${path}" can't be opened (${e.code}).`);
    throw new FileFault(`There is no "${path}". Files here: ${listFiles(folder).map((f) => f.path).join(', ')}.`);
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile()) throw new FileFault(`"${path}" is not a file.`);
    if (info.size > MAX_BYTES) throw new FileFault(`"${path}" is over 1 MB.`);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

/** Replaces the whole file with `content`, or makes `edits`, each an exact `find` and `replace`: all of them or none. Returns the new text. */
export function writeSource(folder, path, { content, edits }) {
  const file = inside(folder, path);
  let next = content;
  if (next === undefined) {
    if (!Array.isArray(edits) || !edits.length) throw new FileFault('Give either "content" or "edits".');
    next = readSource(folder, path);
    for (const [i, { find, replace } = {}] of edits.entries()) {
      if (typeof find !== 'string' || !find || typeof replace !== 'string') throw new FileFault('Each of "edits" has a "find" and a "replace".');
      const which = edits.length > 1 ? `"find" of edit ${i + 1}` : '"find"', none = edits.length > 1 ? ' Nothing was changed.' : '';
      const at = next.indexOf(find);
      if (at < 0) throw new FileFault(`${which} doesn't occur in ${path}. It must match exactly, spaces included; read the file again.${none}`);
      if (next.indexOf(find, at + 1) >= 0) throw new FileFault(`${which} occurs more than once in ${path}; include more of the lines around it.${none}`);
      next = next.slice(0, at) + replace + next.slice(at + find.length);
    }
  }
  if (typeof next !== 'string') throw new FileFault('"content" is a string.');
  if (Buffer.byteLength(next) > MAX_BYTES) throw new FileFault('A file is at most 1 MB.');
  mkdirSync(dirname(file), { recursive: true });
  let fd;
  try {
    fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o644);
  } catch (e) { throw new FileFault(`"${path}" can't be written (${e.code}).`); }
  try { writeFileSync(fd, next); } finally { closeSync(fd); }
  return next;
}
