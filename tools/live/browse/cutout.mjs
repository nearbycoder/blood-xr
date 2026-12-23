// Runs cutout.swift: the subject of a picture, and how deep it is, in about a third of a second.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync } from 'node:fs';
import { homedir, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BrowserFault } from './chrome.mjs';
import { download } from './download.mjs';

const run = promisify(execFile);
const SOURCE = fileURLToPath(new URL('./cutout.swift', import.meta.url));
/** Darwin 25 is macOS 26. The recogniser is older, but only this has been tried. */
const FIRST_DARWIN = 25;
/** With nothing to do for this long it goes, and its memory with it. */
const IDLE = 10 * 60_000;

/** Depth Anything V2 small, as Apple converted it. Apache 2.0, 50 MB. */
const AT = 'https://huggingface.co/apple/coreml-depth-anything-v2-small/resolve/cfef6f6f2a70783dedc0bfae40cecbc2052285d3/DepthAnythingV2SmallF16.mlpackage/';
const DEPTH = [
  { to: 'Manifest.json', size: 617, sha256: '2883ae290c48fe916dc5ececac03a7d847fa277165a49ef5652fa1d2b9cb55f7' },
  { to: 'Data/com.apple.CoreML/model.mlmodel', size: 399433, sha256: '44ac97a3efcfd52113183fb2862ff59cd0368e9ec2e30a90a54980dd11407042' },
  { to: 'Data/com.apple.CoreML/weights/weight.bin', size: 49419072, sha256: 'fa60d9b6a155734f59029ebb882fd54e549bfaee3539c1a9cbd2cbbab64a0fed' },
].map((f) => ({ ...f, url: AT + f.to }));

/**
 * The pictures are strangers' and the system's decoders are large, so what reads them has no network, can
 * change nothing but its own folder and Core ML's caches, and can't read what the person keeps.
 */
export const profile = (home, folder) => `(version 1)(allow default)(deny network*)
(deny file-write*)(allow file-write* (subpath ${q(folder)}) (subpath ${q(realpathSync(tmpdir()))}) (subpath "/private/var/folders") (subpath ${q(join(homedir(), 'Library/Caches'))}) (literal "/dev/null"))
(deny file-read-data (subpath ${q(homedir())}) (subpath "/Volumes") (subpath "/private/tmp"))(allow file-read-data (subpath ${q(home)}) (subpath ${q(folder)}) (subpath ${q(join(homedir(), 'Library/Caches'))}))
(deny process-exec*)(allow process-exec (regex #"/cutout-[0-9a-f]+$"))`;
const q = (path) => JSON.stringify(path);

export class Cutter {
  #home; #folder; #ready = null; #child = null; #waiting = new Map(); #idle = null; #next = 0; #depth = null;

  /** `home` holds the tool and its model, `folder` the pictures. */
  constructor(home, folder) { this.#home = home; this.#folder = folder; }

  get available() { return process.platform === 'darwin' && parseInt(release(), 10) >= FIRST_DARWIN && existsSync('/usr/bin/swiftc'); }

  /** Has the tool built, and running if `warm`, so that the first picture doesn't wait. */
  prepare() {
    return (this.#ready ??= (async () => {
      mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
      const name = createHash('sha256').update(readFileSync(SOURCE)).update(release()).digest('hex').slice(0, 16);
      const tool = join(this.#home, `cutout-${name}`);
      if (!existsSync(tool)) {
        const making = `${tool}.${process.pid}`;
        await run('/usr/bin/swiftc', ['-Ounchecked', '-parse-as-library', SOURCE, '-o', making], { timeout: 180_000 });
        renameSync(making, tool);
      }
      return tool;
    })().catch((e) => { this.#ready = null; throw e; }));
  }

  /** The depth model, fetched the first time. The tool works without it, only flatter. */
  depth(progress) {
    return (this.#depth ??= (async () => {
      const made = join(this.#home, 'models/depth-anything-v2-small.mlmodelc');
      if (existsSync(made)) return made;
      const from = join(this.#home, 'models/depth-anything-v2-small.mlpackage');
      await download(DEPTH, from, progress);
      await run(await this.prepare(), ['compile', from, made], { timeout: 120_000 });
      // One that runs now has started without it.
      this.#end();
      return made;
    })().catch(() => { this.#depth = null; return null; }));
  }

  async start() {
    if (this.#child) return this.#child;
    const tool = await this.prepare(), made = join(this.#home, 'models/depth-anything-v2-small.mlmodelc');
    if (this.#child) return this.#child;
    const child = spawn('/usr/bin/sandbox-exec', ['-p', profile(realpathSync(this.#home), realpathSync(this.#folder)), tool, ...(existsSync(made) ? [made] : [])], { stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', HOME: homedir(), TMPDIR: tmpdir() } });
    this.#child = child;
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (line) => {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      this.#waiting.get(m.id)?.(m);
    });
    const over = () => {
      if (this.#child === child) this.#child = null;
      for (const [id, done] of [...this.#waiting]) if (done.child === child) { this.#waiting.delete(id); done({ ok: false, error: 'The picture could not be read.' }); }
    };
    child.on('error', over);
    child.on('exit', over);
    return child;
  }

  /** `{ subject, picture, labels, how, ms }`, with the files beside the picture. `at` is where in the picture they point. */
  cut(file, folder, at = null) { return this.#ask({ file: realpathSync(file), folder: realpathSync(folder), at }); }

  /** Joins pictures in `folder` into one: `{ name, across, size, tiles }`, each tile a `file` or null and a `color` to put over it. */
  async sheet(folder, sheet) {
    if (!this.available) throw new BrowserFault('This model wears several pictures, and only a Mac can join them.');
    return this.#ask({ file: '', folder: realpathSync(folder), sheet });
  }

  async #ask(what) {
    const child = await this.start();
    clearTimeout(this.#idle);
    const id = String(++this.#next);
    const answer = await new Promise((done) => {
      const timer = setTimeout(() => { this.#waiting.delete(id); child.kill('SIGKILL'); done({ ok: false, error: 'That picture took too long.' }); }, 40_000);
      this.#waiting.set(id, Object.assign((m) => { clearTimeout(timer); this.#waiting.delete(id); done(m); }, { child }));
      child.stdin.write(`${JSON.stringify({ id, ...what })}\n`);
    });
    this.#idle = setTimeout(() => this.#end(), IDLE);
    this.#idle.unref();
    if (!answer.ok) throw new Error(answer.error);
    return answer;
  }

  #end() { clearTimeout(this.#idle); this.#child?.stdin.end(); this.#child = null; }
  close() { this.#end(); }
}
