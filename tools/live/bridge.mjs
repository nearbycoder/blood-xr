// One server for the page, its wasm and the live socket. Everything comes from a single origin,
// so accepting its certificate once covers all three, and a page only ever talks to the server it
// came from.
//
// Assume strangers share the network. Until a device has paired it gets the pairing page and
// nothing else. No request over the network can read source, write source or start a build: only
// the agent, on this process's standard input, can.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, realpathSync, readFileSync, statSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { createServer as createNet } from 'node:net';
import { homedir } from 'node:os';
import { Library } from './keep.mjs';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROWSER, MENU, OWN, folderOf } from '../build.mjs';
import { BrowseService } from './browse/service.mjs';
import { Builder } from './builder.mjs';
import { Early } from './early.mjs';
import { send } from './pack.mjs';
import { certificate, isLocalNetwork, lanAddresses, localName } from './cert.mjs';
import { demos, experiences } from './files.mjs';
import { nameIn } from './foreign.mjs';
import { Own, isOwn } from './own.mjs';
import { Pairing } from './pairing.mjs';
import { forEar } from '../../host/live/ear.js';
import { LONGEST, Voice } from './voice.mjs';
import { Choices, LIST, VOICES } from './voices.mjs';
import { HomeWorlds, answer as worldsAnswer } from './worlds.mjs';
import { accept } from './ws.mjs';

export const LOOPBACK_PORT = 8091;
export const WIFI_PORT = 8443;
/** Where everything of live editing is, and where the worlds of the person are that uses it. */
export const HOME = process.env.BXR_LIVE_HOME ?? join(homedir(), '.blood-xr', 'live');
export const worldsOf = (home) => (home === join(homedir(), '.blood-xr', 'live') ? join(home, '..', 'worlds') : join(home, 'worlds'));
const COOKIE = 'bxr_live';
const BEAT = 5000;
const MAX_PEERS = 16;
/** Answers one device can have read to it at once. */
const MAX_SPEAKING = 3;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ktx2': 'image/ktx2',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.jpeg': 'image/jpeg', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};
const PAIR_PAGE = readFileSync(new URL('./pair.html', import.meta.url), 'utf8');
const PAIR_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export class DeviceFault extends Error {}

/** Events: `joined`, `left`, `opened` (a page has gone on to another world), `controller` (what one reports, as a line), `said`, `agent`, `problem` (agents hear its `text`, and only the terminal its `detail`), `paired`, `address`, `built`, `voice` (news of the voices, as a line). */
export class Bridge extends EventEmitter {
  static async start(options = {}) {
    const bridge = new Bridge(options);
    await bridge.#listen(options.port);
    return bridge;
  }

  #home; #timers = []; #server; #front; #names = []; #hosts = new Set(); #secret; #stops = []; #written = new Map(); #sockets = new Set(); #plain; #serial = 0; #pushes = new Map(); #choices; #speaking = new Map(); #excuse = ''; #early = null; #explained = new Map(); #told = [];

  constructor({ root = fileURLToPath(new URL('../..', import.meta.url)), wifi = false, home = HOME, forget = false, experience, watch = true, ahead = false, voice, browse } = {}) {
    super();
    this.root = realpathSync(root);
    this.wifi = wifi;
    this.#home = home;
    this.pairing = new Pairing(home, { forget });
    this.voice = new Voice(home);
    this.library = new Library(home);
    // Worlds are the person's, not live editing's, so they are where somebody would look for them.
    const worlds = worldsOf(home);
    this.worlds = new HomeWorlds(worlds);
    /** The code that some of those have of their own. */
    this.own = new Own(this.root, join(worlds, 'code'));
    this.own.needed = (name) => this.worlds.from(name).flatMap((w) => w.sources);
    this.builder = new Builder(this.root, { own: this.own });
    this.browse = new BrowseService(this, home, browse);
    this.voice.speaker.on('news', (text) => this.emit('voice', text));
    this.voice.speaker.on('state', () => this.#voicesChanged());
    this.#choices = new Choices(home, voice);
    /** Connected pages, most recently active first. */
    this.peers = [];
    this.lastBuild = null;
    /** Set when apps can be started here: pages then get host/live/agent.js. */
    this.hosting = false;
    const known = experiences(this.root);
    if (experience && !known.includes(experience)) throw new Error(`There is no experience "${experience}". Found: ${known.join(', ')}.`);
    this.experience = experience ?? (known.includes('hello') ? 'hello' : known[0]);
    if (watch) mkdirSync(join(this.root, OWN), { recursive: true });
    if (watch) for (const folder of ['demos', OWN, 'engine']) this.#stops.push(this.builder.watch(folder, (f, p) => this.#saved(f, p)));
    if (ahead) this.#early = new Early(this.builder, () => experiences(this.root));
  }

  // ── Listening ──

  async #listen(wanted) {
    const first = wanted ?? (this.wifi ? WIFI_PORT : LOOPBACK_PORT);
    const handler = (req, res) => this.#request(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    if (this.wifi) {
      this.#secret = this.#certificate();
      this.#server = createHttps(this.#secret, handler);
      // Someone typing a bare address may arrive over http: send them to https on the same port.
      const plain = this.#plain = createHttp((req, res) => {
        const host = this.#hosts.has(req.headers.host) ? req.headers.host : null;
        res.writeHead(host ? 308 : 421, host ? { location: `https://${host}/` } : {}).end();
      });
      this.#front = createNet((socket) => {
        if (!this.#mayReach(socket)) return socket.destroy();
        socket.on('error', () => socket.destroy());
        socket.setTimeout(15_000, () => socket.destroy());
        socket.once('data', (first) => {
          socket.setTimeout(0);
          socket.pause();
          socket.unshift(first);
          (first[0] === 0x16 ? this.#server : plain).emit('connection', socket);
          process.nextTick(() => socket.resume());
        });
      });
    } else {
      this.#server = createHttp(handler);
      this.#front = this.#server;
    }
    this.#server.on('upgrade', (req, socket, head) => this.#upgrade(req, socket, head));
    this.#server.on('tlsClientError', () => {});
    this.#server.headersTimeout = 15_000;
    this.port = await this.#bind(first, wanted === undefined);
    this.busyPort = wanted === undefined && this.port !== first ? first : null;
    this.#address();
    this.#timers.push(setInterval(() => this.#beat(), BEAT));
    if (this.wifi) this.#timers.push(setInterval(() => this.#moved(), 5000));
    for (const t of this.#timers) t.unref();
  }

  async #bind(port, mayMove) {
    for (let n = 0; ; n++) {
      try {
        await new Promise((ok, no) => {
          this.#front.once('error', no);
          this.#front.listen(port === 0 ? 0 : port + n, this.wifi ? '0.0.0.0' : '127.0.0.1', () => { this.#front.off('error', no); ok(); });
        });
        return this.#front.address().port;
      } catch (e) {
        if (e.code !== 'EADDRINUSE' || !mayMove || n >= 10) throw e;
      }
    }
  }

  #mayReach(socket) {
    const from = (socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    return from === '127.0.0.1' || isLocalNetwork(from);
  }

  #certificate() {
    this.#names = [...lanAddresses(), ...(localName() ? [localName()] : [])];
    const { cert, key, fresh } = certificate(this.#home, [...this.#names, 'localhost', '127.0.0.1']);
    this.freshCertificate = fresh;
    return { cert, key };
  }

  #address() {
    const names = this.wifi ? [...this.#names, 'localhost', '127.0.0.1'] : ['localhost', '127.0.0.1'];
    this.#hosts = new Set(names.map((n) => `${n}:${this.port}`));
    this.addresses = (this.wifi ? this.#names : ['localhost']).map((n) => `${this.scheme}://${n}:${this.port}`);
  }

  get scheme() { return this.wifi ? 'https' : 'http'; }

  /** The computer joined another network: answer at the new address too. */
  #moved() {
    const now = [...lanAddresses(), ...(localName() ? [localName()] : [])];
    if (now.join() === this.#names.join()) return;
    this.#server.setSecureContext(this.#certificate());
    this.#address();
    this.emit('address');
  }

  close() {
    this.browse.close();
    for (const t of this.#timers) clearInterval(t);
    for (const stop of this.#stops) stop();
    this.#early?.stop();
    this.voice.close();
    for (const ws of this.#sockets) ws.close(1001);
    this.#front.close();
    this.#plain?.closeAllConnections();
    this.#server.closeAllConnections?.();
  }

  // ── Requests ──

  #origin(req) {
    const origin = req.headers.origin;
    return typeof origin === 'string' && origin.startsWith(`${this.scheme}://`) && this.#hosts.has(origin.slice(this.scheme.length + 3));
  }

  #device(req) {
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const at = part.indexOf('=');
      if (part.slice(0, at).trim() === COOKIE) { const d = this.pairing.device(part.slice(at + 1).trim()); if (d) return d; }
    }
    return null;
  }

  async #request(req, res) {
    // A name that isn't ours means a site has pointed its own name at this address.
    if (!this.#hosts.has(req.headers.host)) return void res.writeHead(421).end();
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('cache-control', 'no-store');
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return void res.writeHead(400).end(); }
    if (path === '/live/pair' && req.method === 'POST') return this.#pair(req, res);
    const device = this.#device(req);
    if (!device) {
      if (req.method !== 'GET' || (req.headers['sec-fetch-dest'] ?? 'document') !== 'document') return void res.writeHead(401).end();
      return void res.writeHead(401, { 'content-type': TYPES['.html'], 'content-security-policy': PAIR_POLICY }).end(PAIR_PAGE);
    }
    if (req.method === 'POST' && (path === '/live/hear' || path === '/live/speak')) return this.#voice(path, req, res, device);
    const back = /^\/live\/worlds\/([a-z0-9]{12})\/code$/.exec(path)?.[1];
    if (back) return this.#back(back, req, res);
    if (path === '/live/worlds' || path.startsWith('/live/worlds/')) {
      const [status, text] = await worldsAnswer(this.worlds, req, path, this.#origin(req), this.root);
      return void res.writeHead(status, { 'content-type': TYPES['.json'], ...(status === 413 && { connection: 'close' }) }).end(text);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
    if (path === '/live/me') return void res.writeHead(200, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ name: device.name }));
    // Compiling holds a world's file back for as long as it takes. The page that waits says so meanwhile.
    if (path.startsWith('/live/building/')) {
      const name = path.slice('/live/building/'.length);
      this.own.revive(name);
      return void res.writeHead(200, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ building: experiences(this.root).includes(name) && !this.builder.ready(name) }));
    }
    if (path === '/') return void res.writeHead(200, { 'content-type': TYPES['.html'] }).end(this.#index());
    if (path.startsWith('/live/plucked/')) return this.#plucked(path, res);
    return this.#file(path, req, res);
  }

  /**
   * Puts back the code that a world of theirs had before. No request can write source, and this is no way to: it
   * only chooses among what ran on this computer already.
   */
  async #back(id, req, res) {
    if (req.method !== 'POST') return void res.writeHead(405).end();
    if (!this.#origin(req)) return void res.writeHead(403).end();
    const source = new URL(req.url, 'http://x').searchParams.get('source') ?? '', name = this.own.of(id);
    const kept = name && this.own.find(name, source);
    if (!kept) return void res.writeHead(404).end();
    this.own.restore(name, kept, (path, text) => this.wroteFile(`${OWN}/${name}/${path}`, text));
    this.builder.changed(name);
    const build = await this.builder.back(name, kept);
    // The page that asked opens the world again. Others that show it are brought along then.
    res.writeHead(build ? 200 : 409, { 'content-type': TYPES['.json'] }).end(build ? JSON.stringify({ source: build.id }) : '');
  }

  /** A picture or model taken out of a web page. They stay on this computer, outside of the repository. */
  #plucked(path, res) {
    const file = this.browse.file(path.slice('/live/plucked/'.length));
    if (!file) return void res.writeHead(404).end();
    // Whatever it really is, it can only be shown as what its name says, and never run.
    // A picture or model never changes. The figure is whichever stage it has come to.
    if (extname(file) !== '.figure') res.setHeader('cache-control', 'private, max-age=31536000, immutable');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': "default-src 'none'; sandbox" }).end(readFileSync(file));
  }

  /** Speech for a paired device: a recording in and words out, or the reverse. */
  async #voice(path, req, res, device) {
    const hears = path === '/live/hear';
    if (!(hears ? this.voice.available : this.voice.speaks)) return void res.writeHead(404).end();
    if (!this.#origin(req)) return void res.writeHead(403).end();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      if ((bytes += chunk.length) > (hears ? LONGEST : 8192)) return void res.writeHead(413, { connection: 'close' }).end();
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const asked = new URL(req.url, 'http://x').searchParams;
    try {
      if (hears) {
        const text = await this.voice.hear(body, asked.get('language'));
        res.writeHead(200, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ text }));
      } else await this.#speak(body.toString('utf8'), asked, res, device);
    } catch (error) {
      if (res.headersSent) return void res.destroy();
      res.writeHead(422, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ error: error.message }));
    }
  }

  /** Sends speech as it is made. The page plays it as it comes, and hangs up to silence it. */
  async #speak(text, asked, res, device) {
    const busy = this.#speaking.get(device.id) ?? 0;
    if (busy >= MAX_SPEAKING) return void res.writeHead(429).end();
    this.#speaking.set(device.id, busy + 1);
    try {
      const { voice, speed } = this.#choices.of(device.id);
      const sample = VOICES.find((v) => v.id === asked.get('sample'));
      for await (const sound of this.voice.speak(sample?.hello ?? text, { voice: sample?.id ?? voice, speed, language: sample ? 'en' : asked.get('language') ?? 'en', only: !!sample, device: device.id })) {
        if (res.closed) return;
        if (!res.headersSent) res.writeHead(200, { 'content-type': 'audio/pcm' });
        if (!res.write(sound) && !res.closed) await new Promise((on) => { res.once('drain', on); res.once('close', on); });
      }
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'audio/pcm' });
      res.end();
    } finally {
      const left = this.#speaking.get(device.id) - 1;
      if (left) this.#speaking.set(device.id, left); else this.#speaking.delete(device.id);
    }
  }

  // ── Which voice ──

  /** What a page needs to know: the voices there are, and what its device chose. */
  #voices(peer) { return { voices: this.voice.chooses ? LIST : [], ...this.#choices.of(peer.device.id) }; }

  #choose(peer, change, hear = false) {
    this.#choices.set(peer.device.id, change);
    for (const p of this.peers) if (p.device.id === peer.device.id) p.ws.send(JSON.stringify({ type: 'voice', ...this.#voices(p), ...(hear && p === peer ? { hear } : {}) }));
  }

  #voicesChanged() {
    const { state, why } = this.voice.speaker;
    if (state === 'failed') this.#excuse = why;
    if (state !== 'failed' && state !== 'ready') return;
    for (const p of this.peers) p.ws.send(JSON.stringify({ type: 'voice', ...this.#voices(p) }));
    this.#apologise();
  }

  /** Says once, to whoever is here first, why answers have a plainer voice than they should. */
  #apologise() {
    if (!this.#excuse || !this.peers.length) return;
    this.tell({ type: 'note', text: this.#excuse });
    this.#excuse = '';
  }

  /** The voice, speed and `muted` of a page's device, changed by what is given of them. */
  prefer(peer, change = {}) {
    // Whoever asks for another voice wants to hear it, also when they typed.
    if (change.voice) peer.spoke = true;
    if (Object.keys(change).length) this.#choose(peer, change, !!change.voice);
    return this.#choices.of(peer.device.id);
  }

  /**
   * Starts on the words of a `say` that is about to come, so that the sound is there when the page asks for
   * it. `say` does this itself; call it sooner when something else has to happen first. Harmless if none comes.
   */
  speakSoon(peer, { text, speak } = {}) {
    const { voice, speed, muted } = this.#choices.of(peer.device.id);
    const flat = peer.mode === 'flat';
    if (!/[^\s.]/.test(text ?? '') || muted || !(speak ?? (peer.spoke || !flat))) return;
    this.voice.speakSoon(peer.device.id, forEar(text, flat ? 'page' : 'panel'), { voice, speed, language: peer.language });
  }

  async #pair(req, res) {
    const reply = (status, body, headers = {}) => res.writeHead(status, { 'content-type': TYPES['.json'], ...headers }).end(JSON.stringify(body));
    if (!this.#origin(req) || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) return void res.writeHead(403).end();
    let text = '';
    for await (const chunk of req) { text += chunk; if (text.length > 1024) return void res.writeHead(413, { connection: 'close' }).end(); }
    let asked;
    try { asked = JSON.parse(text); } catch { return reply(400, { error: 'Not JSON.' }); }
    const got = this.pairing.redeem(asked?.code, asked?.name);
    if (got.error) return reply(got.status, { error: got.error });
    this.emit('paired', got.device.name);
    // HttpOnly: no script on the page, the experience's own included, can read or leak it.
    reply(200, { name: got.device.name }, { 'set-cookie': `${COOKIE}=${got.token}; Path=/; Max-Age=${60 * 86_400}; HttpOnly; SameSite=Strict${this.wifi ? '; Secure' : ''}` });
  }

  #index() {
    // Their own worlds are opened from their list, where they have a name, a picture and what was built in them.
    const links = demos(this.root).filter((n) => !isOwn(this.root, n)).filter((n) => existsSync(join(this.root, 'demos', n, 'index.html'))).map((n) => `<a href="/demos/${n}/">${n}</a>`).join('');
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Blood XR</title><style>body{margin:0;padding:48px;background:#14161a;color:#e8e9ec;font:600 28px system-ui}a{display:block;max-width:560px;margin:0 0 16px;padding:28px 32px;border-radius:12px;background:#23262d;color:#fff;text-decoration:none}a:hover{background:#b3121d}</style>${links}`;
  }

  async #file(path, req, res) {
    const missing = () => void res.writeHead(404).end('Not found');
    if (path.includes('\0') || path.split('/').some((p) => p.startsWith('.') || p === 'node_modules')) return missing();
    const wasm = /^\/dist\/([^/]+)\.wasm$/.exec(path)?.[1];
    const world = wasm ?? /^\/demos\/([^/]+)\//.exec(path)?.[1];
    if (world) this.own.revive(world);
    // At the address of any other world, so that links to it and what is kept for it stay as they are.
    if (world && !wasm && isOwn(this.root, world)) {
      path = `/${OWN}/${path.slice('/demos/'.length)}`;
      res.setHeader('x-bxr-own', '1');
    }
    let body, tag;
    if (wasm === MENU || wasm === BROWSER || (wasm && experiences(this.root).includes(wasm))) {
      const build = await this.builder.current(wasm);
      if (!build) return void res.writeHead(503).end('The experience does not compile yet.');
      this.#explain(wasm);
      res.setHeader('x-bxr-build', build.id);
      body = build.bytes;
      tag = build.id;
    } else {
      try {
        let file = realpathSync(join(this.root, path));
        if (statSync(file).isDirectory()) {
          if (!path.endsWith('/')) return void res.writeHead(308, { location: `${path}/` }).end();
          file = realpathSync(join(file, 'index.html'));
        }
        // Only what a page is made of: no Blood source, no keys, nothing without a known type.
        if (!file.startsWith(this.root + sep) || !TYPES[extname(file)]) return missing();
        body = readFileSync(file);
        path = file;
      } catch { return missing(); }
      if (extname(path) === '.html') body = withLive(body.toString('utf8'), this.hosting, [this.voice.available && 'hear', this.voice.speaks && 'speak'].filter(Boolean).join(' '));
    }
    return send(req, res, body, { path, type: TYPES[extname(path)], tag });
  }

  // ── Pages ──

  #upgrade(req, socket, head) {
    socket.on('error', () => socket.destroy());
    const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (!this.#hosts.has(req.headers.host)) return refuse('421 Misdirected Request');
    if (req.url !== '/live/socket') return refuse('404 Not Found');
    if (!this.#origin(req)) return refuse('403 Forbidden');
    const device = this.#device(req);
    if (!device) return refuse('401 Unauthorized');
    if (this.#sockets.size >= MAX_PEERS) return refuse('503 Service Unavailable');
    const ws = accept(req, socket, head);
    if (!ws) return;
    this.#sockets.add(ws);
    const peer = { ws, device, name: this.#peerName(device.name), experience: null, world: null, mode: 'flat', build: null, waiting: new Map(), problems: [], connected: Date.now() };
    const late = setTimeout(() => ws.close(1008), 10_000);
    ws.on('message', (text) => {
      let m;
      try { m = JSON.parse(text); } catch { return ws.close(1007); }
      if (!m || typeof m !== 'object') return ws.close(1007);
      if (!peer.experience) {
        if (m.type !== 'hello' || !experiences(this.root).includes(m.experience)) return ws.close(1008);
        clearTimeout(late);
        this.#joined(peer, m);
      } else this.#heard(peer, m);
    });
    ws.on('close', () => {
      clearTimeout(late);
      this.#sockets.delete(ws);
      for (const w of peer.waiting.values()) w.fail(new DeviceFault(`${peer.name} disconnected before it answered. It reconnects by itself; try again.`));
      const at = this.peers.indexOf(peer);
      if (at >= 0) { this.peers.splice(at, 1); this.emit('left', peer); }
    });
  }

  #peerName(base) {
    let name = base;
    for (let n = 2; this.peers.some((p) => p.name === name); n++) name = `${base} (page ${n})`;
    return name;
  }

  #joined(peer, m) {
    this.#runs(peer, m);
    peer.mode = mode(m.mode);
    peer.language = clip(m.language, 40) || 'en';
    // A page that slept through its own disconnect comes back beside its old self: drop that one.
    for (const p of [...this.peers]) if (m.page && p.page === m.page) { p.ws.close(1000); peer.name = p.name; }
    peer.page = clip(m.page, 64);
    this.peers.unshift(peer);
    peer.ws.send(JSON.stringify({ type: 'welcome', name: peer.name, listening: this.listening, browser: this.browse.available, browser_window: this.browse.window, shapes: this.browse.shapes, ...this.#voices(peer) }));
    this.#apologise();
    this.emit('joined', peer);
    this.#catchUp(peer).catch(() => {});
    this.#tellOf(peer);
  }

  /** What a page says it runs. `world` is the person's own world, if it is one of those. */
  #runs(peer, { experience, build, world }) {
    peer.experience = experience;
    peer.build = clip(build, 40);
    peer.world = world && typeof world === 'object' ? { id: clip(world.id, 40), name: clip(world.name, 60), about: clip(world.about, 300), web: Array.isArray(world.web) ? world.web.filter((k) => k === 'name' || k === 'about') : [] } : null;
  }

  /** The name of the code that the world a page shows is made of: its own, if it has got some since it was opened. */
  codeOf(peer) { return this.own.of(peer.world?.id) ?? peer.experience; }

  /** Gives the world of theirs that a page shows code of its own, unless it has some. Returns its name. */
  giveCode({ world, experience }) { return this.own.of(world.id) ?? this.own.begin({ id: world.id, name: nameIn(world), start: experience }); }

  /** Copies of a world of theirs start from its code. Before that changes, each of them gets its own. */
  part(name) {
    if (!isOwn(this.root, name)) return;
    for (const w of this.worlds.from(name)) if (w.id !== this.own.whose(name) && !this.own.of(w.id)) this.own.begin({ id: w.id, name: nameIn(w), start: name });
  }

  /** It may have missed a rebuild while it was away, or elsewhere. */
  async #catchUp(peer) {
    const name = this.codeOf(peer);
    const good = name === peer.experience ? this.builder.good.get(name) : await this.builder.current(name);
    if (good && peer.build && !(peer.build === good.id && peer.experience === name) && this.peers.includes(peer) && this.codeOf(peer) === name) await this.#push(peer, name, good.id);
  }

  /** Says once why a world of theirs runs code from before, if it does. */
  #explain(name) {
    const why = this.builder.why.get(name);
    if (!why || this.#explained.get(name) === why) return;
    this.#explained.set(name, why);
    this.#told.push({ type: 'note', text: `The newest code of this world doesn't work, so it runs the last that did. Nothing is lost.\n${clip(why, 1500)}`, for: name });
  }

  /** Tells a page that has just opened a world what there is to know about it. */
  #tellOf(peer) {
    for (const note of this.#told.filter((n) => n.for === this.codeOf(peer))) {
      this.#told.splice(this.#told.indexOf(note), 1);
      peer.ws.send(JSON.stringify({ type: note.type, text: note.text }));
    }
  }

  #heard(peer, m) {
    if (m.type === 'result') {
      const w = peer.waiting.get(m.id);
      if (!w) return;
      if (m.error !== undefined) w.fail(new DeviceFault(clip(m.error, 4000))); else w.done(m.value);
    } else if (m.type === 'said') {
      this.touch(peer);
      const text = clip(m.text, 2000).trim();
      peer.spoke = m.how === 'spoken';
      if (text) this.emit('said', { text, how: m.how === 'spoken' ? 'spoken' : 'typed', device: peer.name, ref: clip(m.ref, 40) || undefined, at: new Date().toISOString(), ...this.browse.told(peer, m) });
    } else if (m.type === 'opened') {
      if (!experiences(this.root).includes(m.experience)) return peer.ws.close(1008);
      const before = `${peer.experience} ${peer.world?.id}`;
      this.#runs(peer, m);
      if (before !== `${peer.experience} ${peer.world?.id}`) this.emit('opened', peer);
      // And others that show the same world, whose code may be another by now.
      const code = this.codeOf(peer);
      for (const p of this.peers) if (this.codeOf(p) === code) this.#catchUp(p).catch(() => {});
      this.#tellOf(peer);
    } else if (m.type === 'fell') {
      // It ran at first and stopped soon after, so whoever comes next had better get what ran before.
      this.builder.refuse(this.codeOf(peer), clip(m.build, 40), clip(m.text, 1000)).catch(() => {});
    } else if (m.type === 'browse') {
      this.touch(peer);
      this.browse.heard(m, peer);
    } else if (m.type === 'agent') {
      this.emit('agent', m, peer);
    } else if (m.type === 'voice') {
      this.#choose(peer, m);
    } else if (m.type === 'mode') {
      peer.mode = mode(m.mode);
      if (peer.mode !== 'flat') this.touch(peer);
    } else if (m.type === 'back') {
      this.emit('back', peer);
    } else if (m.type === 'controller') {
      this.emit('controller', clip(m.text, 400), peer);
    } else if (m.type === 'problem') {
      const problem = { kind: clip(m.kind, 20), text: clip(m.text, 4000), device: peer.name };
      if (peer.problems.push(problem) > 50) peer.problems.shift();
      this.emit('problem', problem);
    }
  }

  touch(peer) {
    const at = this.peers.indexOf(peer);
    if (at > 0) { this.peers.splice(at, 1); this.peers.unshift(peer); }
  }

  #beat() {
    for (const p of this.peers) { p.ws.beat(); p.ws.send('{"type":"beat"}'); }
  }

  /** Sends every page a message. */
  tell(message) {
    const text = JSON.stringify(message);
    for (const p of this.peers) p.ws.send(text);
  }

  /** Tells pages whether an agent is waiting to hear from the person. */
  set hearing(on) {
    if (this.listening === on) return;
    this.listening = on;
    this.tell({ type: 'listening', on });
  }
  listening = false;

  /** The pages `device` means: a name, "all", or nothing for the most recently active one. */
  choose(device) {
    if (this.peers.length === 0) throw new DeviceFault('No page is connected. Call live_status for the address and code to give the person.');
    if (device === undefined || device === null || device === '') return [this.peers[0]];
    if (device === 'all') return [...this.peers];
    const wanted = String(device).toLowerCase();
    const found = this.peers.find((p) => p.name.toLowerCase() === wanted);
    if (!found) throw new DeviceFault(`No device called "${clip(device, 60)}" is connected. Connected: ${this.peers.map((p) => p.name).join(', ')}. "all" means every one.`);
    return [found];
  }

  /** Asks one page to do something and resolves to its answer. */
  ask(peer, method, params = {}, timeout = 15_000) {
    if (method === 'say') this.speakSoon(peer, params);
    const id = ++this.#serial;
    return new Promise((done, fail) => {
      const timer = setTimeout(() => { peer.waiting.delete(id); fail(new DeviceFault(`${peer.name} didn't answer in ${timeout / 1000} seconds. A page stops while the headset is off or its tab is hidden.`)); }, timeout);
      const end = (then) => (v) => { clearTimeout(timer); peer.waiting.delete(id); then(v); };
      peer.waiting.set(id, { done: end(done), fail: end(fail) });
      if (!peer.ws.send(JSON.stringify({ type: 'ask', id, method, params }))) peer.waiting.get(id)?.fail(new DeviceFault(`${peer.name} is not connected.`));
    });
  }

  // ── Building ──

  /** Source the agent just wrote: its save should not also set off a build. */
  wrote(name, path, text) { this.wroteFile(`${folderOf(name, this.root)}/${path}`, text); }

  /** The same for any file of the project. `text` is null for one that was deleted. */
  wroteFile(file, text) { this.#written.set(file, text); }

  #saved(folder, path) {
    const file = `${folder}/${path}`.split(sep).join('/');
    if (this.#written.has(file)) {
      try { if (readFileSync(join(this.root, file), 'utf8') === this.#written.get(file)) return; } catch { return; }
      this.#written.delete(file);
    }
    const name = folder === 'engine' ? null : path.split(sep)[0];
    // Written by apart.mjs while it builds, and never by anybody else.
    if (folder === OWN && (path.endsWith(`${sep}exports.blood`) || name.endsWith('.tmp'))) return;
    if (file.endsWith('.blood')) {
      this.builder.changed(name);
      this.#early?.soon();
    }
    const running = new Set(this.peers.map((p) => this.codeOf(p)).filter((e) => !name || e === name));
    if (!file.endsWith('.blood')) {
      for (const p of this.peers) if (running.has(this.codeOf(p)) && name) p.ws.send(JSON.stringify({ type: 'note', text: `${path.split(sep).slice(1).join('/')} changed. Reload the page to see it.` }));
      return;
    }
    for (const e of running) this.rebuild(e).then((r) => this.emit('built', e, r), () => {});
  }

  /** Compiles and sends the result to every page running it: `{ ok, ms, diagnostics?, devices }`. */
  async rebuild(name) {
    const built = await this.builder.build(name);
    this.lastBuild = { experience: name, ok: built.ok, at: new Date().toISOString(), ...(built.ok ? {} : { diagnostics: built.diagnostics }) };
    const pages = this.peers.filter((p) => this.codeOf(p) === name);
    if (!built.ok) {
      for (const p of pages) p.ws.send(JSON.stringify({ type: 'build_failed', compiled: built.compiled, text: clip(built.diagnostics, 4000) }));
      return { ...built, devices: [] };
    }
    const devices = await Promise.all(pages.map(async (p) => {
      try { return { device: p.name, ...(await this.#push(p, name, built.id)) }; } catch (e) { return { device: p.name, ok: false, error: e.message }; }
    }));
    const fell = devices.find((d) => d.fell);
    if (fell) await this.builder.refuse(name, built.id, fell.error);
    return { ...built, devices };
  }

  async #push(peer, name, id) {
    const before = this.#pushes.get(peer) ?? Promise.resolve();
    const run = before.catch(() => {}).then(async () => {
      // Asked only now: a save the system reports twice makes the same code twice, close together.
      if (peer.build === id && peer.experience === name) return { ok: true, note: 'Already running this code.' };
      const own = isOwn(this.root, name) && { start: name, from: this.own.from(name), ...(peer.world && { world: peer.world.id }) };
      const result = await this.ask(peer, 'reload', { build: id, url: `/dist/${name}.wasm?build=${id}`, ...own }, 30_000);
      if (result?.ok) peer.build = id;
      return result;
    });
    this.#pushes.set(peer, run);
    return run;
  }
}

const mode = (m) => (m === 'vr' || m === 'ar' ? m : 'flat');
const clip = (v, n) => String(v ?? '').slice(0, n);

/**
 * Marks a page as served by the bridge, with what the computer can do for it: "hear", "speak". Published
 * copies lack the mark, so they never look for one.
 */
export function withLive(html, hosting = false, can = '') {
  const tag = `<meta name="bxr-live"${can ? ` content="${can}"` : ''}>${hosting ? '<script type="module" src="/host/live/agent.js"></script>' : ''}`;
  const at = /<meta charset[^>]*>|<head[^>]*>|<html[^>]*>|<!doctype[^>]*>/gi;
  let end = 0;
  for (const m of html.matchAll(at)) end = m.index + m[0].length;
  return html.slice(0, end) + tag + html.slice(end);
}
