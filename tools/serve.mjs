// Serves the repository to this computer: node tools/serve.mjs [port]
// With --wifi, tools/live serves it to headsets on the same network over HTTPS.
import { createReadStream, existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ktx2': 'image/ktx2', '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

/**
 * Starts a server that only this computer can reach. Resolves to `{ server, port }`; port 0 picks a
 * free one.
 *
 * `handle(req, res, path)` sees each request first and returns true once it has answered.
 * `page(html, path)` may change a page on its way out.
 */
export function serve(port = 0, { handle, page } = {}) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      let path = normalize(decodeURIComponent(url.pathname));
      if (handle?.(req, res, path)) return;
      // Hidden files, such as .git, are nobody's business.
      if (path.split(/[\\/]/).some((part) => part.startsWith('.'))) throw new Error('hidden');
      if ((await stat(join(root, path))).isDirectory()) {
        if (!path.endsWith('/')) {
          // Without the slash, a page's relative links would start one folder too high.
          res.writeHead(301, { location: `${url.pathname}/${url.search}` }).end();
          return;
        }
        path = join(path, 'index.html');
      }
      const file = join(root, path);
      const { size } = await stat(file);
      const type = TYPES[extname(path)] ?? 'application/octet-stream';
      const head = { 'content-type': type, 'cache-control': 'no-store' };
      if (page && extname(path) === '.html') {
        res.writeHead(200, head).end(page(await readFile(file, 'utf8'), path));
        return;
      }
      res.writeHead(200, { ...head, 'content-length': size });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
    }
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => done({ server, port: server.address().port }));
  });
}

/** Hands over to the live tool, which can reach a headset. False if it isn't there. */
export async function wifi(args) {
  const live = new URL('./live/serve.mjs', import.meta.url);
  if (!existsSync(live)) return false;
  await (await import(live)).serveLive(args);
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--wifi')) {
    if (!(await wifi(args))) {
      console.error('--wifi needs tools/live, which this copy of the repository does not have.');
      process.exitCode = 1;
    }
  } else {
    try {
      const { port } = await serve(Number(args[0] ?? 8080));
      console.log(`http://localhost:${port}/demos/hello/`);
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      console.error(`Port ${args[0] ?? 8080} is taken. Choose another: node tools/serve.mjs 8090`);
      process.exitCode = 1;
    }
  }
}
