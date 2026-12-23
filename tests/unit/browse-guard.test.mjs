// What the browser in the world may reach, and what it makes of what was typed.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { connect } from 'node:net';
import test from 'node:test';
import { ENGINES, address, sniff } from '../../tools/live/browse/browser.mjs';
import { chromeArgs } from '../../tools/live/browse/chrome.mjs';
import { Guard, isPublic } from '../../tools/live/browse/guard.mjs';
import { pear, startSite } from '../fakes/site.mjs';

test('only addresses that the whole internet can reach are public', () => {
  const own = { lo0: [{ address: '127.0.0.1', family: 'IPv4' }, { address: '::1', family: 'IPv6' }, { address: 'fe80::1%lo0', family: 'IPv6' }], en0: [{ address: '203.1.2.3', family: 'IPv4' }, { address: '2600:1700:1:2::5', family: 'IPv6' }] };
  for (const no of [
    '127.0.0.1', '127.9.9.9', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', '::ffff:127.0.0.1', '::ffff:192.168.1.1', '::ffff:7f00:1', 'fe80::1', 'fd00::1', 'ff02::1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1',
    '203.1.2.3', '2600:1700:1:2::99', 'localhost', '', '1.2.3',
  ]) assert.equal(isPublic(no, own), false, no);
  for (const yes of ['8.8.8.8', '172.32.0.1', '142.250.1.1', '2607:f8b0:4004:800::200e', '::ffff:8.8.8.8']) assert.equal(isPublic(yes, own), true, yes);
});

const through = (guard, url) => new Promise((done, fail) => {
  request({ host: '127.0.0.1', port: guard.port, path: url, headers: { host: new URL(url).host } }, (res) => { let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => done({ status: res.statusCode, text })); }).on('error', fail).end();
});
const tunnel = async (guard, to) => {
  const s = connect(guard.port, '127.0.0.1');
  s.on('error', () => {});
  s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n\r\n`);
  const [first] = await once(s, 'data');
  s.destroy();
  return Number(first.toString().split(' ')[1]);
};

test('the guard refuses this computer and its network, by name, by number and after a change of mind', async (t) => {
  const site = await startSite();
  t.after(() => site.close());
  const names = { 'public.test': ['127.0.0.1'], 'both.test': ['8.8.8.8', '192.168.1.1'], 'router.test': ['192.168.1.1'] };
  const guard = await Guard.start({ also: [`127.0.0.1:${site.port}`], find: async (h) => { if (!names[h]) throw new Error('ENOTFOUND'); return names[h].map((a) => ({ address: a })); } });
  t.after(() => guard.close());
  const refused = [];
  guard.on('refused', (h) => refused.push(h));
  assert.equal((await through(guard, `${site.url}/long`)).status, 200, 'the page of the test itself');
  assert.equal((await through(guard, `http://public.test:${site.port}/long`)).status, 200);
  for (const url of ['http://127.0.0.1:8443/', 'http://localhost/', 'http://[::1]/', 'http://192.168.1.1/', 'http://router.test/', 'http://both.test/', 'http://169.254.169.254/latest/meta-data', 'http://2130706433/']) {
    assert.equal((await through(guard, url)).status, 403, url);
  }
  assert.ok(refused.includes('router.test') && refused.includes('both.test'));
  for (const to of ['127.0.0.1:8443', '[::1]:443', 'router.test:443', 'nowhere.test:443', 'nonsense']) assert.equal(await tunnel(guard, to), 403, to);
  assert.equal(await tunnel(guard, `127.0.0.1:${site.port}`), 200);
  // A page that found the port could speak to it as to any server. It gets nothing.
  const direct = await fetch(`http://127.0.0.1:${guard.port}/`);
  assert.equal(direct.status, 400);
});

test('what is typed is an address or a search, and never a file', () => {
  assert.equal(address('https://example.org/a b'), 'https://example.org/a%20b');
  assert.equal(address('example.org'), 'https://example.org/');
  assert.equal(address('images.google.com/x?y=1'), 'https://images.google.com/x?y=1');
  assert.equal(address('red dragons'), `${ENGINES.google.find}red+dragons`);
  assert.equal(address('chair', 'bing'), `${ENGINES.bing.find}chair`);
  assert.equal(address('  '), ENGINES.google.home);
  assert.equal(address('3.5'), `${ENGINES.google.find}3.5`);
  for (const no of ['file:///etc/passwd', 'chrome://settings', 'javascript:alert(1)', 'data:text/html,x', 'view-source:https://x.org', 'https://']) assert.throws(() => address(no), no);
});

test('a file is what it begins with, whatever it is called', () => {
  assert.equal(sniff(pear(8)), 'png');
  assert.equal(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(sniff(Buffer.from('glTF\x02\0\0\0', 'latin1')), 'glb');
  assert.equal(sniff(Buffer.from('<html>')), null);
  assert.equal(sniff(Buffer.alloc(0)), null);
});

test('Chrome keeps its sandbox, says what it is, and is reached through a pipe', () => {
  const args = chromeArgs({ profile: '/p', proxy: 1234, width: 1, height: 1, sharpness: 1 });
  assert.ok(args.includes('--remote-debugging-pipe') && args.includes('--proxy-bypass-list=<-loopback>'));
  assert.ok(!args.some((a) => /no-sandbox|remote-debugging-port|user-agent|AutomationControlled|disable-web-security/.test(a)), args.join(' '));
});
