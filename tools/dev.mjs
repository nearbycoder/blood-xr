// Builds an experience, opens it, and rebuilds on every save: node tools/dev.mjs <name>
//
//   --port <n>     defaults to the first free one from 8080
//   --no-open      don't open a browser
//   --wifi         serve headsets on this network instead, through tools/live
//
// `dev()` is also a library. Its `events` say what happens, and in the page every new build is
// announced by a `bxr:build` event on `window`. A listener that swaps the wasm in by itself calls
// `preventDefault()`, and then the page isn't reloaded.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, watch } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, experiences, root } from './build.mjs';
import { serve, wifi } from './serve.mjs';

const FIRST_PORT = 8080;
const PORTS = 20;
/** Editors save in several steps. The last one within this many milliseconds counts. */
const SETTLE = 60;

/**
 * Runs the loop for one experience. Resolves to `{ url, events, state, rebuild, reload, close }`.
 *
 * Events: `saved` (path), `built` and `failed` (what `build` in build.mjs resolves to), and
 * `reload`. `handle` is passed on to `serve`.
 */
export async function dev(name, { port, handle } = {}) {
  const events = new EventEmitter();
  const pages = new Set();
  /** What a page that connects now needs to know. */
  let state = { kind: 'building' };
  const tell = (message) => {
    for (const page of pages) page.write(`data: ${JSON.stringify(message)}\n\n`);
  };

  const { server, port: chosen } = await listen(port, {
    handle(req, res, path) {
      if (handle?.(req, res, path)) return true;
      if (path === '/__dev/client.js') {
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
        res.end(readFileSync(new URL('./dev-client.js', import.meta.url)));
        return true;
      }
      if (path !== '/__dev/events') return false;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(`data: ${JSON.stringify(state)}\n\n`);
      pages.add(res);
      res.on('close', () => pages.delete(res));
      return true;
    },
    // First in the page, so it is listening before anything can go wrong.
    page: (html) => html.replace(/(<meta charset[^>]*>)|$/i, '$1<script type="module" src="/__dev/client.js"></script>'),
  });

  let running = null;
  let again = false;
  /** Builds now, or once more after the build that is running. */
  function rebuild() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let result;
      do {
        again = false;
        // Symbols cost some size, and let a trap name the function it happened in.
        result = await build(name, { symbols: true });
      } while (again);
      running = null;
      state = result.ok
        ? { kind: 'built', name, id: result.id, wasm: `/dist/${name}.wasm` }
        : { kind: 'failed', name, text: result.diagnostics };
      tell(state);
      events.emit(result.ok ? 'built' : 'failed', result);
      return result;
    })();
    return running;
  }

  function reload() {
    tell({ kind: 'reload' });
    events.emit('reload');
  }

  let timer;
  const saved = new Set();
  const settle = () => {
    const paths = [...saved];
    saved.clear();
    for (const path of paths) events.emit('saved', path);
    if (paths.some((p) => p.endsWith('.blood'))) rebuild();
    else reload();
  };
  const watchers = [`demos/${name}`, 'engine', 'host', 'assets'].filter((f) => existsSync(join(root, f))).map((folder) =>
    watch(join(root, folder), { recursive: true }, (_, path) => {
      if (!path || /(^|[\\/])\.|~$|\.test\.mjs$|_tests\.blood$/.test(path) || !extname(path)) return;
      saved.add(`${folder}/${path}`);
      clearTimeout(timer);
      timer = setTimeout(settle, SETTLE);
    }));

  await rebuild();
  return {
    url: `http://localhost:${chosen}/demos/${name}/`,
    events,
    get state() { return state; },
    rebuild,
    reload,
    close() {
      clearTimeout(timer);
      for (const w of watchers) w.close();
      for (const page of pages) page.end();
      server.close();
      server.closeAllConnections();
    },
  };
}

async function listen(port, options) {
  if (port !== undefined) return serve(port, options);
  for (let next = FIRST_PORT; ; next++) {
    try {
      return await serve(next, options);
    } catch (error) {
      if (error.code !== 'EADDRINUSE' || next >= FIRST_PORT + PORTS) throw error;
    }
  }
}

async function main(args) {
  let name;
  let port;
  let show = true;
  let network = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') port = Number(args[++i]);
    else if (args[i] === '--no-open') show = false;
    else if (args[i] === '--wifi') network = true;
    else if (args[i].startsWith('-') || name) return `Unknown option ${args[i]}. Usage: node tools/dev.mjs <name> [--port <n>] [--no-open] [--wifi]`;
    else name = args[i];
  }
  const all = experiences();
  if (!all.includes(name)) {
    return `${name ? `There is no demos/${name}` : 'Which one? node tools/dev.mjs <name>'}. Experiences: ${all.join(', ')}. To start a new one: node tools/new.mjs <name>`;
  }
  if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port < 65536)) return '--port takes a port number.';
  if (network) {
    const ok = await wifi(['--wifi', '--experience', name, ...(port === undefined ? [] : ['--port', String(port)])]);
    return ok ? null : '--wifi needs tools/live, which this copy of the repository does not have.';
  }

  const report = (r) => (r.ok
    ? console.log(`${name} built in ${r.ms} ms.`)
    : console.error(`\n${r.diagnostics}\n\n${name} did not compile. The page keeps the last version that did.`));
  let session;
  try {
    session = await dev(name, { port });
  } catch (error) {
    if (error.code === 'EADDRINUSE') return `Port ${port ?? FIRST_PORT} is taken. Choose another with --port.`;
    throw error;
  }
  if (session.state.kind === 'failed') console.error(`${session.state.text}\n\n${name} did not compile. Save a fix and it opens by itself.`);
  session.events.on('built', report);
  session.events.on('failed', report);
  session.events.on('reload', () => console.log('Reloaded the page.'));
  console.log(`\n  ${session.url}\n\nSave a file to see it change. Ctrl+C stops.`);
  if (show) {
    const [command, before] = { darwin: ['open', []], win32: ['cmd', ['/c', 'start', '']] }[process.platform] ?? ['xdg-open', []];
    spawn(command, [...before, session.url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problem = await main(process.argv.slice(2));
  if (problem) {
    console.error(problem);
    process.exitCode = 1;
  }
}
