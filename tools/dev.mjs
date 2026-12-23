// Opens an experience and keeps it up to date while you edit it: node tools/dev.mjs <name>
//
//   --wifi       for a headset: serve this network over HTTPS, and pair with a code
//   --port <n>   use this port
//   --no-open    don't open a browser here
//
// The server is the one in tools/live. It puts each save into the running world.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { experiences } from './build.mjs';
import { Bridge } from './live/bridge.mjs';
import { serveLive } from './live/serve.mjs';

/** Reads the command line: `{ name, wifi, port, open }`, or `{ problem }`. */
export function options(args) {
  const o = { wifi: false, open: true };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--wifi') o.wifi = true;
    else if (a === '--no-open') o.open = false;
    else if (a === '--port') {
      o.port = Number(args[++i]);
      if (!Number.isInteger(o.port) || o.port < 0 || o.port > 65535) return { problem: '--port takes a port number.' };
    } else if (a.startsWith('-') || o.name) return { problem: `Unknown option ${a}. Usage: node tools/dev.mjs <name> [--wifi] [--port <n>] [--no-open]` };
    else o.name = a;
  }
  const all = experiences();
  if (!o.name) return { problem: `Say which one: node tools/dev.mjs hello. Experiences: ${all.join(', ')}.` };
  if (!all.includes(o.name)) return { problem: `There is no demos/${o.name}. Start it with: node tools/new.mjs ${o.name}` };
  return o;
}

/** Resolves once the experience compiles, saying what is wrong each time it doesn't. */
async function compiles(bridge, name, say) {
  let told = null;
  for (;;) {
    let saved;
    const change = new Promise((done) => { saved = done; });
    // Listening before compiling, so that a save made meanwhile counts.
    const stops = [`demos/${name}`, 'engine'].map((folder) => bridge.builder.watch(folder, saved));
    try {
      const result = await bridge.builder.build(name);
      if (result.ok) return say(`${name} built in ${result.ms} ms.`);
      // The system can report an earlier save late, and then nothing is new.
      if (result.diagnostics !== told) say(`${name} doesn't compile yet.\n\n${result.diagnostics}\n\nSave a fix to try again.`);
      told = result.diagnostics;
      await change;
    } finally {
      for (const stop of stops) stop();
    }
  }
}

function browse(url) {
  const [command, ...args] = { darwin: ['open'], win32: ['cmd', '/c', 'start', ''] }[process.platform] ?? ['xdg-open'];
  // Nothing to open it with is fine: the address is on the screen.
  spawn(command, [...args, url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

/** Starts it. Resolves to `{ bridge, url }` once the page can be opened. */
export async function dev({ name, wifi = false, port, open = false, say = console.log }) {
  if (wifi) {
    const bridge = await serveLive(['--wifi', '--experience', name, ...(port === undefined ? [] : ['--port', String(port)])]);
    await compiles(bridge, name, say);
    say(`Choose ${name} in the headset.`);
    return { bridge, url: `${bridge.addresses[0]}/demos/${name}/` };
  }
  const bridge = await Bridge.start({ experience: name, port });
  await compiles(bridge, name, say);
  const page = `${bridge.addresses[0]}/demos/${name}/`;
  // The link lets one browser in without a code. After that, the plain address works there.
  const url = `${page}#pair=${bridge.pairing.link()}`;
  say(`\n  ${open ? page : url}\n\nEvery save shows up there. Ctrl+C stops.\n`);
  bridge.on('built', (_, r) => say(r.ok ? `Rebuilt in ${r.ms} ms.` : `${r.diagnostics}\n\nThe page keeps running the last code that compiled.`));
  bridge.on('problem', (p) => { if (p.kind !== 'warn') say(p.text); });
  if (open) browse(url);
  return { bridge, url };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const o = options(process.argv.slice(2));
  try {
    if (o.problem) throw new Error(o.problem);
    await dev(o);
  } catch (error) {
    console.error(error.code === 'EADDRINUSE' ? 'That port is taken. Leave out --port to use a free one.' : error.message);
    process.exit(1);
  }
}
