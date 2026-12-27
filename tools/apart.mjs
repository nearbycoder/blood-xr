// Builds worlds that have code of their own, in worlds/<name>, each apart from everything else: in a
// workspace under dist/own that holds a copy of the engine and that one world. So whatever is wrong with
// one can't keep another from being built, or the engine and demos/ from being checked. `blood` takes no
// links for packages, which is why it is a copy. It is brought up to date, not made anew, and all of
// them share it, so what was compiled of the engine for one is there for the next.
import { execFile } from 'node:child_process';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { OWN, folderOf } from './build.mjs';

/** What somebody waits at most for another build to end, in milliseconds. */
const PATIENCE = 180_000;
/** Kilobytes of what the compiler remembers before it is thrown away, which makes one build slow. */
const MOST = 3 << 20;
/** The boundary that every experience has word for word, but for the name in it. */
export const PLAIN = 'demos/hello/exports.blood';
/** What a folder says about itself: `{ v, for, from, began, exports }`. See live/own.mjs. */
export const ABOUT = 'own.json';

const text = (file) => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
const write = (file, now) => { if (text(file) !== now) writeFileSync(file, now); };

/** What the folder of a world says about itself. */
export function aboutOf(folder) { try { return JSON.parse(readFileSync(join(folder, ABOUT), 'utf8')) ?? {}; } catch { return {}; } }

/**
 * Makes `to` hold what `from` holds, but for the names in `but` at the top, which are left alone in both.
 * Files that are the same already aren't touched. With `fresh` what is copied counts as saved now. Links are
 * left out: they could lead anywhere.
 */
export function mirror(from, to, { but = [], fresh = false } = {}) {
  mkdirSync(to, { recursive: true });
  const there = new Set(readdirSync(to));
  for (const d of readdirSync(from, { withFileTypes: true })) {
    if (but.includes(d.name) || d.name === '.DS_Store' || !(d.isDirectory() || d.isFile())) continue;
    const [a, b] = [join(from, d.name), join(to, d.name)];
    const now = there.delete(d.name) ? lstatSync(b) : null;
    if (now && now.isDirectory() !== d.isDirectory()) rmSync(b, { recursive: true });
    if (d.isDirectory()) { mirror(a, b, { fresh }); continue; }
    const { size, atime, mtime, mtimeMs } = lstatSync(a);
    if (now?.isFile() && now.size === size && (fresh ? readFileSync(a).equals(readFileSync(b)) : now.mtimeMs === mtimeMs)) continue;
    copyFileSync(a, b, constants.COPYFILE_FICLONE);
    const at = new Date();
    if (fresh) utimesSync(b, at, at); else utimesSync(b, atime, mtime);
  }
  for (const name of there) if (!but.includes(name)) rmSync(join(to, name), { recursive: true, force: true });
}

const KEPT = /^ *kept_models\(mut world\)\n/m;
/** The boundary without what differs between worlds, as a short text. */
const standard = (exports) => createHash('sha256').update(exports.replace(KEPT, '').replace(/^namespace .*$/m, '')).digest('hex').slice(0, 16);

/**
 * The boundary that the world in `folder` needs with the engine as it is. The contract between a world and
 * its host changes with the engine, and nobody should have to see to that by hand. One that somebody did
 * change by hand is theirs.
 */
export function exportsFor(root, folder) {
  const now = readFileSync(join(folder, 'exports.blood'), 'utf8'), plain = readFileSync(join(root, PLAIN), 'utf8');
  const said = aboutOf(folder).exports;
  if (standard(now) === standard(plain) || standard(now) !== said) return now;
  const next = plain.replace(/^namespace .*$/m, () => /^namespace .*$/m.exec(now)[0]);
  // Models that were kept from the running world are made by a call of their own.
  return KEPT.test(now) ? next.replace(/^( *)let game = setup\(mut world\)\n/m, (line, space) => `${line}${space}kept_models(mut world)\n`) : next;
}

/** What to remember in `own.json`, to know later whether somebody has changed it by hand. */
export const standardOf = (file) => standard(readFileSync(file, 'utf8'));

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Waits until no other process builds here. Resolves to what lets the next one in. */
async function turn(at) {
  const file = join(at, 'lock'), until = Date.now() + PATIENCE;
  for (;;) {
    try { writeFileSync(file, String(process.pid), { flag: 'wx' }); return () => rmSync(file, { force: true }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const pid = Number(text(file));
    // A process that ended in the middle leaves it behind.
    if (pid && !alive(pid)) rmSync(file, { force: true });
    else if (Date.now() > until) throw new Error('Another build of a world has been going on for too long.');
    else await new Promise((done) => setTimeout(done, 60));
  }
}

/**
 * For `blood` in a workspace that isn't the project's own: what it remembers stays in that folder and goes away with
 * it. By itself it would keep that among the person's caches, a hundred megabytes for each folder there ever was.
 */
export const HERE = ['--db', '.blood'];

const looked = new Set();
/** Once for each start of a server: what the compiler remembers only ever grows. */
async function tidy(at) {
  if (looked.has(at)) return;
  looked.add(at);
  const size = await new Promise((done) => execFile('du', ['-sk', join(at, '.blood')], (e, out) => done(Number.parseInt(out, 10) || 0)));
  if (size > MOST) rmSync(join(at, '.blood'), { recursive: true, force: true });
}

/**
 * Gets the world `name` ready to be built. Resolves to `{ cwd, here, folder, source, done }`: where to run
 * `blood`, with which options and on what, the folder with exactly what will be compiled, and what to call
 * afterwards. `source` is where its code is, when it isn't in worlds/.
 */
export async function stage(root, name, { source } = {}) {
  const at = join(root, 'dist', 'own'), home = join(root, folderOf(name, root)), from = source ?? home, folder = `${OWN}/${name}`;
  mkdirSync(join(at, OWN), { recursive: true });
  const done = await turn(at);
  try {
    await tidy(at);
    const exports = exportsFor(root, from);
    if (!source && text(join(home, 'exports.blood')) !== exports) {
      writeFileSync(join(home, ABOUT), `${JSON.stringify({ ...aboutOf(home), exports: standard(exports) })}\n`);
      writeFileSync(join(home, 'exports.blood'), exports);
    }
    mirror(join(root, 'engine'), join(at, 'engine'));
    mirror(from, join(at, folder), { but: ['exports.blood'] });
    write(join(at, folder, 'exports.blood'), exports);
    for (const other of readdirSync(join(at, OWN))) if (other !== name && !existsSync(join(root, OWN, other))) rmSync(join(at, OWN, other), { recursive: true, force: true });
    write(join(at, 'workspace.blood'), workspaceWith(root, folder));
    write(join(at, 'package.lock'), readFileSync(join(root, 'package.lock'), 'utf8'));
    return { cwd: at, here: HERE, folder, source: join(at, folder), done };
  } catch (e) { done(); throw e; }
}

/** The project's workspace with the engine and only `folder` in it. */
export const workspaceWith = (root, folder) => readFileSync(join(root, 'workspace.blood'), 'utf8').replace(/members:\s*\[[^\]]*\]/, () => `members: ["engine/*", "${folder}"]`);
