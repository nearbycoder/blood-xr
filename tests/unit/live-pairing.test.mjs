import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { certificate, isLocalNetwork } from '../../tools/live/cert.mjs';
import { Pairing } from '../../tools/live/pairing.mjs';

const home = () => mkdtempSync(join(tmpdir(), 'bxr-pair-'));
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

test('a code works once and gives a token that lasts', () => {
  const dir = home();
  const p = new Pairing(dir);
  const { code } = p.code();
  assert.match(code, /^\d{6}$/);
  const { token, device } = p.redeem(`${code.slice(0, 3)} ${code.slice(3)}`, 'Quest 3');
  assert.equal(device.name, 'Quest 3');
  assert.equal(p.redeem(code, 'Quest 3').status, 403);
  assert.notEqual(p.code().code, code);
  // Another run of the server still knows the device; the file holds no token.
  assert.equal(new Pairing(dir).device(token).name, 'Quest 3');
  const file = join(dir, 'devices.json');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(file, 'utf8').includes(token));
  assert.equal(new Pairing(dir, { forget: true }).device(token), null);
  assert.equal(new Pairing(dir).device(token), null);
});

test('codes and links run out', () => {
  let now = 1e12;
  const p = new Pairing(home(), { now: () => now });
  const { code } = p.code();
  const link = p.link();
  now += 5 * 60_000 + 1;
  assert.equal(p.redeem(code).status, 403);
  assert.equal(p.redeem(link).status, 403);
  for (let i = 0; i < 30; i++) {
    const next = p.link();
    assert.ok(p.redeem(next).token, next);
    assert.equal(p.redeem(next).status, 403);
    now += 5 * 60_000;
  }
});

test('five wrong guesses spend a code, and twenty close pairing for ten minutes', () => {
  let now = 1e12;
  const p = new Pairing(home(), { now: () => now });
  const { code } = p.code();
  for (let i = 0; i < 5; i++) assert.equal(p.redeem(wrong(code)).status, 403);
  assert.equal(p.redeem(code).status, 403, 'the right code no longer works');
  for (let i = 0; i < 14; i++) p.redeem(wrong(p.code().code));
  assert.equal(p.redeem(p.code().code).status, 429, 'locked, even for the right code');
  now += 10 * 60_000 + 1;
  assert.ok(p.redeem(p.code().code).token);
});

test('devices get names an agent can tell apart', () => {
  const p = new Pairing(home());
  const names = ['Quest 3', 'Quest 3', 'all', '', '<b>"x"\n{}'].map((n) => p.redeem(p.code().code, n).device.name);
  assert.deepEqual(names, ['Quest 3', 'Quest 3 2', 'all 2', 'Device', 'bx']);
});

test('the certificate covers its addresses, is no authority, and is kept until they change', () => {
  const dir = home();
  const names = ['192.168.1.20', 'desk.local'];
  const a = certificate(dir, names);
  const x = new X509Certificate(a.cert);
  assert.equal(x.checkIP('192.168.1.20'), '192.168.1.20');
  assert.equal(x.checkHost('desk.local'), 'desk.local');
  assert.equal(x.checkIP('192.168.1.21'), undefined);
  assert.equal(x.ca, false);
  assert.ok(x.verify(x.publicKey));
  assert.ok(x.validToDate - Date.now() < 398 * 86_400_000);
  assert.equal(certificate(dir, names).cert.trim().startsWith(a.cert.trim()), true);
  assert.equal(certificate(dir, names).fresh, false);
  assert.equal(certificate(dir, ['10.0.0.9', 'desk.local']).fresh, true);
  // Back on the first network, the certificate the headset already accepted is used again.
  assert.equal(certificate(dir, names).fresh, false);
});

test('only private networks count as local', () => {
  for (const ip of ['192.168.0.9', '10.1.2.3', '172.16.0.1', '172.31.9.9', '100.100.1.1', '::ffff:192.168.0.9']) assert.ok(isLocalNetwork(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '2001:db8::1', '']) assert.ok(!isLocalNetwork(ip), ip);
});
