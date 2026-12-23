// The MCP server an agent starts: JSON-RPC on standard input and output, and a Bridge for pages.
// `node tools/live/mcp.mjs [--wifi] [--experience name] [--port n] [--voice name] [--forget]`
//
// `--join <folder>`, or BXR_LIVE_JOIN, is for an app that tools/live/agents started: it carries the
// messages to the Bridge that is already running, instead of starting another.
//
// Speaks both ways clients open a connection: with `initialize` (2025-11-25 and earlier) and
// without it, each request carrying its own version (2026-07-28).
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { joinDoor } from './agents/door.mjs';
import { Bridge } from './bridge.mjs';
import { INSTRUCTIONS, createTools } from './tools.mjs';
import { VOICES, voiceCalled } from './voices.mjs';

const MODERN = ['2026-07-28'];
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INFO = { name: 'blood-xr', version: '0.1.0' };
const META = 'io.modelcontextprotocol/';
const MAX_LINE = 4 << 20;

export function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--wifi' || a === '--forget') options[a.slice(2)] = true;
    else if (a === '--no-watch') options.watch = false;
    else if (a === '--voice') {
      const found = voiceCalled(argv[++i]);
      if (!found) throw new Error(`--voice takes one of ${VOICES.map((v) => v.id).join(', ')}.`);
      options.voice = found.id;
    } else if ((a === '--port' || a === '--experience') && argv[i + 1]) options[a.slice(2)] = a === '--port' ? Number(argv[++i]) : argv[++i];
    else throw new Error(`Unknown option ${a}. Options: --wifi, --experience <name>, --port <n>, --voice <name>, --forget, --no-watch.`);
  }
  if (options.port !== undefined && !(Number.isInteger(options.port) && options.port >= 0 && options.port < 65536)) throw new Error('--port takes a port number.');
  return options;
}

/** Answers JSON-RPC messages. `write` receives one object per message to send. */
export function createServer(bridge, write, { tools = createTools(bridge), instructions = INSTRUCTIONS } = {}) {
  const active = new Map();
  const fault = (code, message, data) => Object.assign(new Error(message), { code, data });

  async function answer(method, params, id) {
    if (method === 'initialize') {
      const asked = params.protocolVersion;
      return { protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: {} }, serverInfo: INFO, instructions };
    }
    const version = params._meta?.[`${META}protocolVersion`];
    if (version !== undefined && !MODERN.includes(version)) throw fault(-32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: version });
    const modern = version !== undefined || method === 'server/discover';
    const whole = (result, cache) => (modern
      ? { resultType: 'complete', ...result, ...(cache ? { ttlMs: 3_600_000, cacheScope: 'private' } : {}), _meta: { [`${META}serverInfo`]: INFO } }
      : result);
    if (method === 'server/discover') return whole({ supportedVersions: [...MODERN, ...LEGACY], capabilities: { tools: {} }, instructions }, true);
    if (method === 'ping') return {};
    if (method === 'tools/list') return whole({ tools: tools.definitions }, true);
    if (method === 'tools/call') {
      const abort = new AbortController();
      active.set(id, abort);
      const token = params._meta?.progressToken;
      let beats = 0;
      try {
        const result = await tools.call(params.name, params.arguments, {
          signal: abort.signal,
          progress: (message) => { if (token !== undefined && !abort.signal.aborted) write({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++beats, message } }); },
        });
        if (!result) throw fault(-32602, `There is no tool "${String(params.name).slice(0, 60)}".`);
        return whole(result);
      } finally { active.delete(id); }
    }
    throw fault(-32601, `Unknown method ${String(method).slice(0, 60)}`);
  }

  return async function receive(line) {
    let m;
    try { m = JSON.parse(line); } catch { return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON.' } }); }
    if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.method !== 'string') {
      if (m && typeof m === 'object' && !Array.isArray(m) && ('result' in m || 'error' in m)) return;
      return write({ jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Not a JSON-RPC request.' } });
    }
    if (m.id === undefined) {
      if (m.method === 'notifications/cancelled') active.get(m.params?.requestId)?.abort();
      return;
    }
    const abort = () => active.get(m.id)?.signal.aborted;
    try {
      const work = answer(m.method, m.params ?? {}, m.id);
      const cancelled = active.get(m.id)?.signal;
      const result = await work;
      if (!cancelled?.aborted) write({ jsonrpc: '2.0', id: m.id, result });
    } catch (e) {
      if (abort()) return;
      if (e.code === undefined || typeof e.code !== 'number') console.error(e);
      write({ jsonrpc: '2.0', id: m.id, error: { code: typeof e.code === 'number' ? e.code : -32603, message: e.message, ...(e.data ? { data: e.data } : {}) } });
    }
  };
}

const joining = process.argv[2] === '--join' ? process.argv[3] : process.env.BXR_LIVE_JOIN;
if (process.argv[1] === fileURLToPath(import.meta.url) && joining) {
  await joinDoor(joining).catch((e) => { console.error(`Blood XR is not answering: ${e.message}`); process.exitCode = 1; });
  process.exit();
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let bridge;
  try { bridge = await Bridge.start(parseArgs(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(2); }
  // Standard output belongs to the protocol; people read this on standard error.
  console.error(`Blood XR live editing at ${bridge.addresses.join(' or ')}`);
  // An agent may keep this open all day without a page, so the voices wait for the first one.
  bridge.on('voice', (text) => console.error(text));
  bridge.once('joined', () => bridge.voice.start());
  const receive = createServer(bridge, (m) => process.stdout.write(`${JSON.stringify(m)}\n`));
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', (line) => { if (line.trim() && line.length <= MAX_LINE) receive(line); });
  const stop = () => { bridge.close(); process.exit(0); };
  lines.on('close', stop);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
