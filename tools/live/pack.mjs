// Sends files small, and only once: packed, and with a tag by which a browser asks whether what it has is
// still right. Over Wi-Fi a world is mostly waiting for its bytes, and an unchanged one then sends none. A
// browser also keeps the machine code of a world it is allowed to keep.
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

/** What gets smaller. Pictures, sound and models of the other kinds are packed already. */
const PACKS = new Set(['.html', '.js', '.css', '.wasm', '.json', '.svg', '.glb', '.gltf']);
/** Below this many bytes it saves no packet. */
const LEAST = 1400;
const MOST_KEPT = 64;

const brotli = promisify(brotliCompress), zip = promisify(gzip);
/** By tag and way of packing, the last used at the end. Promises, so that two who ask at once share the work. */
const kept = new Map();

const tagOf = (body) => createHash('sha256').update(body).digest('base64url').slice(0, 22);

function pack(body, tag, how) {
  const key = `${tag} ${how}`;
  let made = kept.get(key);
  kept.delete(key);
  // Level 5 takes 70 ms for a world of 3 MB on an M-series Mac and leaves a third. Higher ones take seconds.
  made ??= how === 'br'
    ? brotli(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
    : zip(body, { level: 4 });
  kept.set(key, made);
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value);
  return made;
}

/**
 * Answers with `body`, or with nothing when the browser has it. `type` is its content type, `path` its name,
 * and `tag` stands for what is in it, if there is something better for that than all its bytes.
 */
export async function send(req, res, body, { path, type, tag }) {
  body = Buffer.from(body);
  tag ??= tagOf(body);
  const headers = { 'content-type': type, etag: `"${tag}"`, vary: 'accept-encoding', 'cache-control': 'private, no-cache' };
  if ((req.headers['if-none-match'] ?? '').includes(`"${tag}"`)) return void res.writeHead(304, headers).end();
  // The page counts what comes out of the packing, and the length only says how much goes in.
  headers['x-bxr-bytes'] = body.length;
  const takes = String(req.headers['accept-encoding'] ?? '').split(',').map((way) => way.trim().split(';')[0]);
  const how = body.length < LEAST || !PACKS.has(extname(path)) ? null : ['br', 'gzip'].find((way) => takes.includes(way));
  if (how) {
    body = await pack(body, tag, how);
    headers['content-encoding'] = how;
  }
  headers['content-length'] = body.length;
  res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
}
