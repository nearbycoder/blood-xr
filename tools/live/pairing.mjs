// Who may connect. A person reads a short code off this computer and types it on a device; the
// device swaps it for a long random token it keeps. Only hashes of tokens are stored here.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CODE_MINUTES = 5;
const CODE_TRIES = 5;
const WINDOW = 10 * 60_000;
/** Wrong codes from everyone together, per window, before pairing closes for a while. */
const ALL_TRIES = 20;
const LOCK = 10 * 60_000;
const TOKEN_DAYS = 60;
const MAX_DEVICES = 32;

const digest = (s) => createHash('sha256').update(s).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

/** Writes a file only its owner can read, all at once. */
export function writePrivate(path, text) {
  const next = `${path}.${process.pid}.tmp`;
  writeFileSync(next, text, { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, path);
}

export class Pairing {
  #file;
  #devices = [];
  #code = null;
  #links = new Map();
  #wrong = [];
  #lockedUntil = 0;
  #now;

  constructor(home, { forget = false, now = Date.now } = {}) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    this.#file = join(home, 'devices.json');
    this.#now = now;
    if (forget) this.#save();
    else {
      try {
        const oldest = now() - TOKEN_DAYS * 86_400_000;
        this.#devices = JSON.parse(readFileSync(this.#file, 'utf8')).filter((d) => d.seen > oldest);
      } catch { /* none paired yet */ }
    }
  }

  #save() { writePrivate(this.#file, `${JSON.stringify(this.#devices, null, 1)}\n`); }

  /** The code to type, made anew when the last one was used, spent or is about to run out. */
  code() {
    const now = this.#now();
    if (!this.#code || this.#code.tries >= CODE_TRIES || this.#code.until - now < 60_000) {
      this.#code = { digits: String(randomInt(1_000_000)).padStart(6, '0'), until: now + CODE_MINUTES * 60_000, tries: 0 };
    }
    return { code: this.#code.digits, seconds: Math.round((this.#code.until - now) / 1000) };
  }

  /** A code too long to type or guess, for a link opened on this computer. Used once. */
  link() {
    const code = randomBytes(18).toString('base64url');
    if (this.#links.size > 50) this.#links.clear();
    this.#links.set(code, this.#now() + CODE_MINUTES * 60_000);
    return code;
  }

  /** Swaps a code for a token: `{ token, device }`, or `{ error, status }`. */
  redeem(given, name) {
    const now = this.#now();
    if (now < this.#lockedUntil) {
      return { status: 429, error: `Too many wrong codes. Pairing opens again in ${Math.ceil((this.#lockedUntil - now) / 60_000)} minutes.` };
    }
    const text = String(given ?? '').trim().slice(0, 64);
    // People type the digits with a gap or a dash; a link's code may hold a dash of its own.
    const digits = text.replace(/[\s-]/g, '');
    let good = false;
    for (const [link, until] of this.#links) if (until > now && text.length === link.length && same(text, link)) { this.#links.delete(link); good = true; }
    const code = this.#code;
    if (!good && code && code.until > now && code.tries < CODE_TRIES && same(digits, code.digits)) { this.#code = null; good = true; }
    if (!good) {
      if (code) code.tries++;
      this.#wrong = this.#wrong.filter((t) => t > now - WINDOW);
      this.#wrong.push(now);
      if (this.#wrong.length >= ALL_TRIES) { this.#lockedUntil = now + LOCK; this.#wrong = []; this.#code = null; }
      return { status: 403, error: 'That code is wrong, used or out of date. Ask for a new one.' };
    }
    const token = randomBytes(32).toString('base64url');
    const device = { id: randomBytes(6).toString('hex'), name: this.#freeName(name), hash: digest(token).toString('hex'), seen: now };
    this.#devices.push(device);
    if (this.#devices.length > MAX_DEVICES) this.#devices.sort((a, b) => b.seen - a.seen).length = MAX_DEVICES;
    this.#save();
    return { token, device: { id: device.id, name: device.name } };
  }

  #freeName(wanted) {
    const base = String(wanted ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 32) || 'Device';
    let name = base;
    for (let n = 2; this.#devices.some((d) => d.name.toLowerCase() === name.toLowerCase()) || name.toLowerCase() === 'all'; n++) name = `${base} ${n}`;
    return name;
  }

  /** The device a token belongs to, or null. */
  device(token) {
    if (typeof token !== 'string' || token.length !== 43) return null;
    const hash = digest(token);
    const found = this.#devices.find((d) => timingSafeEqual(Buffer.from(d.hash, 'hex'), hash));
    if (!found) return null;
    const now = this.#now();
    if (found.seen < now - TOKEN_DAYS * 86_400_000) return null;
    if (now - found.seen > 3_600_000) { found.seen = now; this.#save(); }
    return { id: found.id, name: found.name };
  }

  get paired() { return this.#devices.map((d) => d.name); }
}
