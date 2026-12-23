// The only way out for the browser that is streamed into the world: a proxy on this computer that
// goes to public addresses and nowhere else. It looks a name up itself, checks every answer, and
// connects to the address it checked, so a redirect, a picture inside a page and a name that changes
// its answer later all pass through the same gate. The bridge, the router and other machines on the
// network are never reached, whatever a page asks for.
import { lookup } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { createServer, request } from 'node:http';
import { BlockList, connect, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) PRIVATE.addSubnet(net, bits, 'ipv4');
// Of IPv6 only 2000::/3 is public, and inside it these carry an IPv4 address or are for examples.
const GLOBAL = new BlockList();
GLOBAL.addSubnet('2000::', 3, 'ipv6');
const SPECIAL = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) SPECIAL.addSubnet(net, bits, 'ipv6');

/** Whether anyone on the internet could reach this address. `own` is what this computer calls itself. */
export function isPublic(address, own = networkInterfaces()) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const ip = mapped ? mapped[1] : address;
  const kind = isIP(ip);
  if (kind === 4 && PRIVATE.check(ip, 'ipv4')) return false;
  if (kind === 6 && (!GLOBAL.check(ip, 'ipv6') || SPECIAL.check(ip, 'ipv6'))) return false;
  if (!kind) return false;
  // At home every machine has a public IPv6 address too, and shares the first half of it with this one.
  // Each kind is asked about its own kind only: to a list, `::1` and its neighbours are also every IPv4 address.
  const near = new BlockList();
  for (const { address: mine, family } of Object.values(own).flat()) {
    if (family !== `IPv${kind}`) continue;
    if (kind === 4) near.addAddress(mine, 'ipv4'); else near.addSubnet(mine.replace(/%.*$/, ''), 64, 'ipv6');
  }
  return !near.check(ip, kind === 4 ? 'ipv4' : 'ipv6');
}

const HOP = new Set(['connection', 'keep-alive', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

/** Events: `refused` with a host that isn't public. */
export class Guard extends EventEmitter {
  #server; #sockets = new Set(); #also; #find;

  /** `also` holds `address:port` pairs that tests serve their pages from. */
  static async start({ also = [], find = (host) => lookup(host, { all: true, verbatim: true }) } = {}) {
    const guard = new Guard();
    guard.#also = new Set(also);
    guard.#find = find;
    const server = guard.#server = createServer((req, res) => guard.#plain(req, res));
    server.on('connect', (req, socket, head) => guard.#tunnel(req, socket, head));
    server.on('connection', (s) => { guard.#sockets.add(s); s.on('close', () => guard.#sockets.delete(s)); s.on('error', () => s.destroy()); });
    server.on('clientError', (_, s) => s.destroy());
    await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
    guard.port = server.address().port;
    return guard;
  }

  /** How to connect to `host`, or null after saying that there is no address of it that may be reached. */
  async #way(host, port) {
    const bare = host.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
    let found;
    try { found = isIP(bare) ? [{ address: bare }] : await this.#find(bare); } catch { return null; }
    // One private answer among public ones is how a name is made to change its mind, so all have to pass.
    const good = found.length > 0 && found.every(({ address }) => isPublic(address) || this.#also.has(`${address}:${port}`));
    if (!good) this.emit('refused', bare);
    if (!good) return null;
    // It may have several, and not all of them answer: many homes have an IPv6 that goes nowhere. They
    // are tried in turn, and only these, for the name isn't looked up again.
    const all = found.map(({ address }) => ({ address, family: isIP(address) }));
    return { host: bare, port, autoSelectFamily: all.length > 1, autoSelectFamilyAttemptTimeout: 400, lookup: (_, options, done) => (options.all ? done(null, all) : done(null, all[0].address, all[0].family)) };
  }

  async #tunnel(req, socket, head) {
    socket.on('error', () => socket.destroy());
    const m = /^(.+):(\d{1,5})$/.exec(req.url);
    const to = m && await this.#way(m[1], Number(m[2]));
    if (!to) return void socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    const out = connect(to, () => {
      socket.write('HTTP/1.1 200 OK\r\n\r\n');
      out.write(head);
      out.pipe(socket).pipe(out);
    });
    this.#sockets.add(out);
    out.on('close', () => { this.#sockets.delete(out); socket.destroy(); });
    out.on('error', () => (out.bytesRead ? socket.destroy() : socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')));
    socket.on('close', () => out.destroy());
  }

  async #plain(req, res) {
    let url;
    // Only a browser that uses this as its proxy names the whole address.
    try { url = new URL(req.url); } catch { return void res.writeHead(400).end(); }
    if (url.protocol !== 'http:') return void res.writeHead(400).end();
    const port = Number(url.port || 80);
    const to = await this.#way(url.hostname, port);
    if (!to) return void res.writeHead(403, { 'content-type': 'text/plain' }).end('This browser only opens public addresses.');
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k)));
    const out = request({ ...to, method: req.method, path: url.pathname + url.search, headers: { ...headers, host: url.host }, agent: false }, (answer) => {
      res.writeHead(answer.statusCode, answer.statusMessage, Object.fromEntries(Object.entries(answer.headers).filter(([k]) => !HOP.has(k))));
      answer.pipe(res);
    });
    out.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    res.on('close', () => out.destroy());
    req.pipe(out);
  }

  close() {
    this.#server.close();
    for (const s of this.#sockets) s.destroy();
  }
}
