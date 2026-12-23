// A self-signed certificate for this computer's addresses on the local network, so a headset can
// open a secure page here. WebXR refuses to start without one. It is not a certificate authority
// and is never added to any trust store: each device shows its warning once and the person accepts
// this one certificate for this one address.
import { X509Certificate, createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { isIPv4 } from 'node:net';
import { writePrivate } from './pairing.mjs';

const DAYS = 397;

/** Private, link-local and carrier-grade (which Tailscale uses) IPv4 ranges. */
export function isLocalNetwork(address) {
  const ip = address.replace(/^::ffff:/, '');
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128);
}

export function lanAddresses() {
  const found = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list) if (i.family === 'IPv4' && !i.internal && isLocalNetwork(i.address)) found.push(i.address);
  }
  // Home networks first: that is the one a headset is on.
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
  return found.sort((x, y) => rank(x) - rank(y));
}

export function localName() {
  const name = hostname().split('.')[0].toLowerCase();
  return /^[a-z0-9-]{1,63}$/.test(name) ? `${name}.local` : null;
}

// ── DER, just enough for one certificate ──

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const n = body.length;
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const seq = (...parts) => der(0x30, ...parts);
const oid = (text) => {
  const [a, b, ...rest] = text.split('.').map(Number);
  const out = [a * 40 + b];
  for (const n of rest) {
    const bytes = [n & 127];
    for (let v = n >> 7; v; v >>= 7) bytes.unshift((v & 127) | 128);
    out.push(...bytes);
  }
  return der(6, Buffer.from(out));
};
const utc = (date) => der(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));
const extension = (id, critical, value) => seq(oid(id), ...(critical ? [der(1, Buffer.from([255]))] : []), der(4, value));

/** Signs a certificate for DNS names and IPv4 addresses. Returns PEM. */
export function selfSigned(names, now = new Date()) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecdsa = seq(oid('1.2.840.10045.4.3.2'));
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 1;
  const subject = seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from('Blood XR on this computer')))));
  const alt = names.map((n) => (isIPv4(n) ? der(0x87, Buffer.from(n.split('.').map(Number))) : der(0x82, Buffer.from(n))));
  const body = seq(
    der(0xa0, der(2, Buffer.from([2]))),
    der(2, serial),
    ecdsa,
    subject,
    seq(utc(new Date(now.getTime() - 86_400_000)), utc(new Date(now.getTime() + DAYS * 86_400_000))),
    subject,
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(
      extension('2.5.29.19', true, seq()), // not a certificate authority
      extension('2.5.29.15', true, der(3, Buffer.from([7, 0x80]))), // digital signature
      extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))), // servers only
      extension('2.5.29.17', false, seq(...alt)),
    )),
  );
  const signature = sign('sha256', body, privateKey);
  const cert = seq(body, ecdsa, der(3, Buffer.from([0]), signature));
  const lines = cert.toString('base64').match(/.{1,64}/g).join('\n');
  return { cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/**
 * The kept certificate for these names, or a new one, which each device must accept again. There
 * is one per set of addresses, so coming home from another network brings back the accepted one.
 */
export function certificate(home, names) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const place = createHash('sha256').update([...names].sort().join()).digest('hex').slice(0, 12);
  const file = join(home, `certificate-${place}.pem`);
  try {
    const pem = readFileSync(file, 'utf8');
    const cert = new X509Certificate(pem);
    const key = pem.slice(pem.indexOf('-----BEGIN PRIVATE KEY-----'));
    const covers = names.every((n) => (isIPv4(n) ? cert.checkIP(n) : cert.checkHost(n)));
    if (covers && cert.checkPrivateKey(createPrivateKey(key)) && cert.validToDate - Date.now() > 7 * 86_400_000) return { cert: pem, key, fresh: false };
  } catch { /* none yet, or unreadable */ }
  const made = selfSigned(names);
  writePrivate(file, made.cert + made.key);
  return { ...made, fresh: true };
}
