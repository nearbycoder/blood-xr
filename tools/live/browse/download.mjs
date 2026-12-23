// Files this needs and doesn't come with: a fixed list, each known by its hash, fetched once and kept.
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** What may be fetched without asking the person first. */
export const LARGEST = 3e9;

/**
 * Fetches what isn't there of `files`, each `{ url, to, size, sha256 }`, into `folder`. `progress` gets the
 * part done, 0 to 1. A file counts as there once it has been checked and given its name.
 */
export async function download(files, folder, progress = () => {}, get = fetch) {
  const missing = files.filter((f) => !existsSync(join(folder, f.to)) || statSync(join(folder, f.to)).size !== f.size);
  const all = missing.reduce((n, f) => n + f.size, 0);
  let done = 0;
  for (const f of missing) {
    const to = join(folder, f.to), making = `${to}.${process.pid}.part`;
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    try {
      const r = await get(f.url, { headers: { 'user-agent': 'node' } });
      if (!r.ok) throw new Error(`${f.url} answered ${r.status}.`);
      const hash = createHash('sha256'), out = createWriteStream(making, { mode: 0o600 });
      let size = 0;
      for await (const part of r.body) {
        size += part.length;
        if (size > f.size) throw new Error(`${f.url} is larger than it should be.`);
        hash.update(part);
        if (!out.write(part)) await new Promise((ok) => out.once('drain', ok));
        progress((done + size) / all);
      }
      await new Promise((ok, no) => { out.on('error', no); out.end(ok); });
      if (hash.digest('hex') !== f.sha256) throw new Error(`${f.url} is not the file it should be.`);
      renameSync(making, to);
      done += f.size;
    } finally { rmSync(making, { force: true }); }
  }
}
