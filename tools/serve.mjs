// A static dev server for the repository. `node tools/serve.mjs [port]`
// `node tools/serve.mjs --wifi` serves headsets on the local network, with pairing and hot reload.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

export function serve(port = 0) {
  const server = createServer(async (req, res) => {
    let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    try {
      if ((await stat(join(root, path))).isDirectory()) path = join(path, 'index.html');
      await stat(join(root, path));
    } catch {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(join(root, path)).pipe(res);
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done({ server, port: server.address().port })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--wifi')) await (await import('./live/serve.mjs')).serveLive(process.argv.slice(2));
  else {
    const { port } = await serve(Number(process.argv[2] ?? 8080));
    console.log(`http://localhost:${port}/demos/hello/`);
  }
}
