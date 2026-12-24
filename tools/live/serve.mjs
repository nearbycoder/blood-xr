// The bridge for a person at a terminal: view an experience on a headset over Wi-Fi, see every
// save, and, with --agent, talk to an agent app that runs on this computer.
// `node tools/live/serve.mjs --wifi --agent claude`, or `--agents` for a list of the apps.
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { APPS, customApp, describeApps } from './agents/apps.mjs';
import { Host } from './agents/host.mjs';
import { Bridge } from './bridge.mjs';
import { parseArgs } from './mcp.mjs';

const AGENT_OPTIONS = { '--agent': 'agent', '--agent-command': 'command', '--agent-model': 'model', '--agent-effort': 'effort' };

/** `{ agent, command, model, effort, allowAll, list, rest }`, with the bridge's own options in `rest`. */
export function parseServeArgs(argv) {
  const out = { rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const key = AGENT_OPTIONS[argv[i]];
    if (argv[i] === '--agents') out.list = true;
    else if (argv[i] === '--allow-all') out.allowAll = true;
    else if (!key) out.rest.push(argv[i]);
    else if (!argv[i + 1] || (argv[i + 1].startsWith('--') && key !== 'command')) throw new Error(`${argv[i]} needs a value.`);
    else out[key] = argv[++i];
  }
  if (out.agent && out.command) throw new Error('Give --agent or --agent-command, not both.');
  if (out.agent && out.agent !== 'ask' && !APPS.some((a) => a.id === out.agent)) throw new Error(`There is no agent "${out.agent}". There are: ${APPS.map((a) => a.id).join(', ')}, or "ask" to choose on the page.`);
  if ((out.model || out.effort) && !out.agent && !out.command) throw new Error('--agent-model and --agent-effort go with --agent.');
  if (out.allowAll && !out.agent && !out.command) throw new Error('--allow-all goes with --agent.');
  return out;
}

export async function serveLive(argv) {
  const asked = parseServeArgs(argv);
  // Names and messages come from devices, and could otherwise steer the terminal.
  const say = (line = '') => process.stdout.write(`${String(line).replace(/[^\P{Cc}\n\t]/gu, '')}\n`);
  if (asked.list) {
    say('Agents on this computer:');
    for (const line of await describeApps()) say(line);
    return null;
  }
  const own = asked.command ? customApp(asked.command) : null;
  const bridge = await Bridge.start({ ...parseArgs(asked.rest), ahead: true });
  const invite = () => {
    if (!bridge.wifi) return say(`\n  Open   ${bridge.addresses[0]}/demos/${bridge.experience}/#pair=${bridge.pairing.link()}\n  on this computer. The link works once; press Enter for a new one. For a headset, add --wifi.\n`);
    const { code, seconds } = bridge.pairing.code();
    say(`\n  Open   ${bridge.addresses[0]}`);
    for (const other of bridge.addresses.slice(1)) say(`     or  ${other}`);
    say(`  Code   ${code.slice(0, 3)} ${code.slice(3)}   (works once, for ${Math.ceil(seconds / 60)} minutes; press Enter for a new one)`);
    say('  The first time, the browser warns about the certificate: choose Advanced, then Proceed.');
    say();
  };
  invite();
  bridge.on('voice', (text) => say(text));
  bridge.voice.start();
  bridge.on('paired', (name) => say(`${name} is paired. It won't need a code again.`));
  bridge.on('joined', (p) => say(`${p.name} opened ${p.experience}.`));
  bridge.on('opened', (p) => say(`${p.name} went on to ${p.world ? `"${p.world.name}", a world of their own` : p.experience}.`));
  bridge.on('left', (p) => say(`${p.name} disconnected.`));
  bridge.on('address', () => { say('This computer has a new address.'); invite(); });
  bridge.on('problem', (p) => { if (p.kind !== 'warn') say(`${p.device}: ${p.detail ?? p.text}`); });
  bridge.on('controller', (text, p) => say(`${p.name}: ${text}`));
  bridge.on('built', (name, r) => say(r.ok ? `${name} rebuilt in ${r.ms} ms.` : r.diagnostics));

  let offered = false, part = 0;
  bridge.on('shapes', (s) => {
    offered = s.state === 'ask' && (s.asks || offered);
    if (s.asks) say(`\n${s.offer}\nAnswer in the headset or the page, or type yes or no here.`);
    if (s.state === 'getting' && !s.part) { part = 0; say('Getting what makes whole things of pictures. Everything else goes on.'); }
    if (s.state === 'getting' && s.part >= part + 0.1) { part = s.part; say(`${Math.round(part * 100)}% of the model has come.`); }
    if (s.state === 'ready') say('What is taken from the web becomes a whole thing now.');
    if (s.state === 'failed') say(s.why);
  });

  // Without --agent nothing can be started from a page.
  let pending = null;
  const asks = new Map();
  if (asked.agent || own) {
    const host = bridge.host = new Host(bridge, { apps: own ? [own] : APPS, model: asked.model, effort: asked.effort, allowAll: asked.allowAll });
    const warn = () => say(host.state.asks ? 'It asks before it runs a command or changes a file outside the tools for the world.' : 'It does NOT ask first: whoever is paired can have it run commands and change files on this computer. The agent\'s panel in the world can change that.' + (host.state.always ? ' That goes for after it has read the web too.' : ' After it has read the web, you are asked once whether that goes on.'));
    if (!host.state.asks) warn();
    host.on('asking', warn);
    host.on('allowed', (r) => say(`${r.name}, without asking: ${r.title}${r.text ? `\n${r.text}` : ''}`));
    let last = '', shown = '';
    host.on('state', (s) => {
      const line = s.error ? s.error.text : s.state === 'ready' && last !== 'working' ? `${s.name} is ready. It answers when you speak or type in the world.` : null;
      if (line && line !== shown) say(line);
      shown = line ?? (s.state === 'starting' ? '' : shown);
      last = s.state;
    });
    host.on('model', (m) => say(`${m.name} uses ${m.model}${m.effort ? `, ${m.effort} effort` : ''}.`));
    host.on('request', (r) => { pending = r.id; asks.set(r.id, r.what); say(`\n${r.name} asks: ${r.title}\n${[r.text, r.details].filter(Boolean).join('\n')}\nAnswer in the page or the headset, or type yes or no here.`); });
    host.on('resolved', (id, allowed) => { const what = asks.get(id); asks.delete(id); if (pending === id) pending = null; say(what === 'standing' ? (allowed ? 'It goes on without asking.' : 'It asks each time.') : allowed ? 'Allowed, this once.' : 'Refused.'); });
    host.on('trouble', (text) => say(text));
    host.find();
    if (own || asked.agent !== 'ask') await host.choose(own?.id ?? asked.agent);
    const stop = async () => { await host.close(); bridge.close(); process.exit(0); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }
  createInterface({ input: process.stdin }).on('line', (line) => {
    const word = line.trim().toLowerCase();
    if (pending && ['yes', 'y', 'no', 'n'].includes(word)) bridge.host.answer(pending, word[0] === 'y');
    else if (offered && ['yes', 'y', 'no', 'n'].includes(word)) { offered = false; bridge.browse.allowShapes(word[0] === 'y'); }
    else if (!pending) invite();
  });
  return bridge;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { if (!(await serveLive(process.argv.slice(2)))) process.exit(); } catch (e) { console.error(e.message); process.exit(2); }
}
