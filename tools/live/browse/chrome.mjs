// The person's installed Chrome, unmodified, as a process of its own: without a window, or with one that
// they can use at the computer too. It is told what to do over a pipe that only this process holds, so
// there is no port for anyone to find. It has a profile of its own: none of the person's cookies,
// passwords, history or extensions. Pages can see that it is driven, and nothing here hides it.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { accessSync, chmodSync, constants, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const PLACES = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', join(process.env.HOME ?? '/', 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'],
  win32: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
};
const LONGEST_MESSAGE = 64 << 20;

export class BrowserFault extends Error {}

/** Where Chrome is, or null. */
export const findChrome = () => (PLACES[process.platform] ?? []).find((file) => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } }) ?? null;

/** The bar with the tabs and the address, about. It is measured once there is a window. */
export const TRIM = 87;

/** Where it keeps its cookies and history between runs. */
export const profileIn = (home) => join(home, 'browser');

/** Its arguments. Nothing takes its sandbox away. */
export const chromeArgs = ({ profile, proxy, width, height, sharpness, window }) => [
  // A window is opened later, behind what the person is doing. It has to go on painting where nobody at the
  // computer sees it: covered, on another desktop, and with the screen locked or asleep.
  ...(window ? ['--no-startup-window', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--hide-crash-restore-bubble']
    : ['--headless=new', `--force-device-scale-factor=${sharpness}`]),
  '--remote-debugging-pipe', `--user-data-dir=${profile}`,
  // Everything goes through the guard, what is on this computer too, and nothing looks up a name around it.
  `--proxy-server=http://127.0.0.1:${proxy}`, '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic',
  '--deny-permission-prompts', '--use-mock-keychain', '--password-store=basic', '--disable-extensions', '--disable-sync',
  '--disable-background-networking', '--disable-component-update', '--disable-breakpad', '--no-pings', '--no-first-run', '--no-default-browser-check', '--mute-audio',
  `--window-size=${width},${height + (window ? TRIM : 0)}`, ...(window ? [] : ['about:blank']),
];

const alive = new Set();
process.on('exit', () => { for (const c of alive) c.kill('SIGKILL'); });

/** Speaks the DevTools protocol. Emits each event by its name, with `(params, session)`, and `gone`. */
export class Chrome extends EventEmitter {
  #child; #waiting = new Map(); #id = 0; #parts = []; #bytes = 0;

  constructor({ exe = findChrome(), home, proxy, width = 1024, height = 640, sharpness = 1.5, window = false }) {
    super();
    this.setMaxListeners(0);
    if (!exe) throw new BrowserFault('The browser needs Google Chrome on the computer, and it is not in its usual place.');
    const profile = profileIn(home);
    if (!existsSync(profile)) mkdirSync(profile, { recursive: true, mode: 0o700 });
    chmodSync(profile, 0o700);
    const child = this.#child = spawn(exe, chromeArgs({ profile, proxy, width, height, sharpness, window }), { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    alive.add(child);
    this.gone = false;
    const end = () => {
      if (this.gone) return;
      this.gone = true;
      alive.delete(child);
      for (const w of this.#waiting.values()) w.fail(new BrowserFault('The browser closed.'));
      this.#waiting.clear();
      this.emit('gone');
    };
    child.on('error', end);
    child.on('exit', end);
    child.stdio[3].on('error', () => {});
    child.stdio[4].on('data', (d) => this.#read(d));
  }

  get pid() { return this.#child.pid; }

  // Messages end with a zero byte, and one with a picture in it comes in many pieces.
  #read(piece) {
    let from = 0, at;
    while ((at = piece.indexOf(0, from)) >= 0) {
      this.#parts.push(piece.subarray(from, at));
      const text = Buffer.concat(this.#parts).toString('utf8');
      this.#parts = [];
      this.#bytes = 0;
      from = at + 1;
      this.#take(JSON.parse(text));
    }
    if (from < piece.length) {
      this.#parts.push(piece.subarray(from));
      if ((this.#bytes += piece.length - from) > LONGEST_MESSAGE) this.close();
    }
  }

  #take(m) {
    if (m.id === undefined) return void this.emit(m.method, m.params, m.sessionId);
    const w = this.#waiting.get(m.id);
    this.#waiting.delete(m.id);
    if (m.error) w?.fail(new BrowserFault(m.error.message)); else w?.done(m.result);
  }

  send(method, params = {}, session) {
    if (this.gone) return Promise.reject(new BrowserFault('The browser closed.'));
    const id = ++this.#id;
    return new Promise((done, fail) => {
      this.#waiting.set(id, { done, fail });
      this.#child.stdio[3].write(`${JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) })}\0`);
    });
  }

  async close() {
    if (this.gone) return;
    const over = new Promise((done) => this.once('gone', done));
    this.send('Browser.close').catch(() => {});
    const kill = setTimeout(() => this.#child.kill('SIGKILL'), 2000);
    await over;
    clearTimeout(kill);
  }
}
