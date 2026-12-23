// The server half of the WebSocket protocol (RFC 6455): text messages, bounded in size, and bytes to the page only.
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const TEXT = 1, CONTINUE = 0, BINARY = 2, CLOSE = 8, PING = 9, PONG = 10;
/** A peer this far behind is gone or stuck, and must not hold our memory. */
const MAX_BACKLOG = 16 << 20;

/** Completes an upgrade the caller has already authorised. Returns null after refusing it. */
export function accept(req, socket, head, { maxMessage = 8 << 20 } = {}) {
  const key = req.headers['sec-websocket-key'];
  if (req.method !== 'GET' || !/^websocket$/i.test(req.headers.upgrade ?? '') || req.headers['sec-websocket-version'] !== '13'
    || !/^[A-Za-z0-9+/]{22}==$/.test(key ?? '')) {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return null;
  }
  const answer = createHash('sha1').update(key + GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${answer}\r\n\r\n`);
  return new Peer(socket, head, maxMessage);
}

/** Emits `message` (string) and `close`. */
class Peer extends EventEmitter {
  #socket;
  #held;
  #parts = [];
  #partBytes = 0;
  #max;
  #answered = true;
  #open = true;

  constructor(socket, head, maxMessage) {
    super();
    this.#socket = socket;
    this.#held = head;
    this.#max = maxMessage;
    socket.setNoDelay(true);
    socket.setTimeout(0);
    socket.on('data', (d) => { this.#held = this.#held.length ? Buffer.concat([this.#held, d]) : d; this.#read(); });
    // An HTTP server's sockets stay half open unless told otherwise, and this peer would seem alive.
    socket.on('end', () => socket.destroy());
    socket.on('close', () => this.#ended());
    socket.on('error', () => socket.destroy());
    if (head.length) queueMicrotask(() => this.#read());
  }

  get open() { return this.#open; }

  send(text) {
    if (!this.#open) return false;
    if (this.#socket.writableLength > MAX_BACKLOG) { this.#socket.destroy(); return false; }
    this.#frame(TEXT, Buffer.from(text));
    return true;
  }

  /** Bytes, for a picture. Whoever sends many waits for an answer to each, so they never pile up here. */
  sendBytes(bytes) {
    if (!this.#open || this.#socket.writableLength > MAX_BACKLOG) return false;
    this.#frame(BINARY, bytes);
    return true;
  }

  /** Call on a timer. A peer that never answered the last one is cut off. */
  beat() {
    if (!this.#answered) { this.#socket.destroy(); return; }
    this.#answered = false;
    this.#frame(PING, Buffer.alloc(0));
  }

  close(code = 1000) {
    if (!this.#open) return;
    const body = Buffer.alloc(2);
    body.writeUInt16BE(code);
    this.#frame(CLOSE, body);
    this.#socket.end();
    this.#ended();
  }

  #ended() {
    if (!this.#open) return;
    this.#open = false;
    this.emit('close');
  }

  #frame(op, body) {
    const n = body.length;
    const head = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10);
    head[0] = 0x80 | op;
    if (n < 126) head[1] = n;
    else if (n < 65536) { head[1] = 126; head.writeUInt16BE(n, 2); }
    else { head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    this.#socket.write(head);
    if (n) this.#socket.write(body);
  }

  #read() {
    while (this.#open) {
      const b = this.#held;
      if (b.length < 2) return;
      const fin = b[0] & 0x80, op = b[0] & 15;
      // Reserved bits belong to extensions we never agreed to; a client must mask.
      if (b[0] & 0x70 || !(b[1] & 0x80)) return this.close(1002);
      let n = b[1] & 127, at = 2;
      if (op >= 8 && (n > 125 || !fin)) return this.close(1002);
      if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); at = 4; }
      else if (n === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(this.#max)) return this.close(1009);
        n = Number(big); at = 10;
      }
      if (this.#partBytes + n > this.#max) return this.close(1009);
      if (b.length < at + 4 + n) return;
      const mask = b.subarray(at, at + 4);
      const body = Buffer.from(b.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
      this.#held = b.subarray(at + 4 + n);
      this.#take(op, fin, body);
    }
  }

  #take(op, fin, body) {
    if (op === PING) return this.#frame(PONG, body);
    if (op === PONG) { this.#answered = true; return; }
    if (op === CLOSE) return this.close(1000);
    if (op === BINARY) return this.close(1003);
    if ((op === TEXT) === (this.#parts.length > 0) || (op !== TEXT && op !== CONTINUE)) return this.close(1002);
    this.#parts.push(body);
    this.#partBytes += body.length;
    if (!fin) return;
    const whole = Buffer.concat(this.#parts);
    this.#parts = [];
    this.#partBytes = 0;
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(whole); } catch { return this.close(1007); }
    this.emit('message', text);
  }
}
