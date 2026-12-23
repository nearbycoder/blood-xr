// The bridge without an agent, for a person at a terminal: view an experience on a headset over
// Wi-Fi and see every save. `node tools/serve.mjs --wifi` runs this.
import { createInterface } from 'node:readline';
import { Bridge } from './bridge.mjs';
import { parseArgs } from './mcp.mjs';

export async function serveLive(argv) {
  const bridge = await Bridge.start(parseArgs(argv));
  // Names and messages come from devices, and could otherwise steer the terminal.
  const say = (line = '') => process.stdout.write(`${line.replace(/[^\P{Cc}\n\t]/gu, '')}\n`);
  const invite = () => {
    const { code, seconds } = bridge.pairing.code();
    say(`\n  Open   ${bridge.addresses[0]}`);
    for (const other of bridge.addresses.slice(1)) say(`     or  ${other}`);
    say(`  Code   ${code.slice(0, 3)} ${code.slice(3)}   (works once, for ${Math.ceil(seconds / 60)} minutes; press Enter for a new one)`);
    if (bridge.wifi) say('  The first time, the browser warns about the certificate: choose Advanced, then Proceed.');
    say();
  };
  invite();
  bridge.on('paired', (name) => say(`${name} is paired. It won't need a code again.`));
  bridge.on('joined', (p) => say(`${p.name} opened ${p.experience}.`));
  bridge.on('left', (p) => say(`${p.name} disconnected.`));
  bridge.on('address', () => { say('This computer has a new address.'); invite(); });
  bridge.on('problem', (p) => { if (p.kind !== 'warn') say(`${p.device}: ${p.text}`); });
  bridge.on('built', (name, r) => say(r.ok ? `${name} rebuilt in ${r.ms} ms.` : r.diagnostics));
  createInterface({ input: process.stdin }).on('line', invite);
  return bridge;
}
