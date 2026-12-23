// Fetching with a size limit and a stall timeout. `retry` on an error means a second attempt could
// help: the network failed, rather than the file being wrong.
export class AssetError extends Error {
  constructor(message, retry = false) {
    super(message);
    this.name = 'AssetError';
    this.retry = retry;
  }
}

/** No single file, decoded or not, may be larger than this. */
export const MAX_BYTES = 256 * 1024 * 1024;
const STALL_MS = 20_000;

/** Resolves to a Uint8Array that owns its whole buffer. */
export async function fetchBytes(url) {
  const abort = new AbortController();
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), STALL_MS);
  };
  try {
    alive();
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok) {
      const { status } = response;
      abort.abort();
      throw new AssetError(`the server answered ${status}`, status >= 500 || status === 408 || status === 429);
    }
    const chunks = [];
    let size = 0;
    if (response.body) {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        size += value.length;
        if (size > MAX_BYTES) {
          abort.abort();
          throw new AssetError(`the file is over ${MAX_BYTES >> 20} MB`);
        }
        chunks.push(value);
      }
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    return bytes;
  } catch (e) {
    if (e instanceof AssetError) throw e;
    throw new AssetError(abort.signal.aborted ? 'the download stalled' : `the download failed (${e.message})`, true);
  } finally {
    clearTimeout(timer);
  }
}
