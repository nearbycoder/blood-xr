// The code of worlds, kept while the page is open: whoever goes back to one doesn't download or compile it
// again. The server is still asked whether it is the same, which over Wi-Fi is one short answer.
import { compile, ExperienceError } from './core.js';

/** A headset has a few gigabytes for everything, and a world's machine code takes some megabytes. */
const MOST = 6;
/** By address, the last used at the end: `{ tag, module }`. */
const kept = new Map();

/** What tells one build from another, or null where the server doesn't say. */
const tagOf = (response) => response.headers.get('x-bxr-build') ?? response.headers.get('etag');

/**
 * The compiled experience at `url`: `{ module, build }`. `asked` is the request for it if that has been made.
 * `on` hears `arrived(have, of)`, in bytes, then `compiled()`. Rejects with an `ExperienceError`.
 */
export async function moduleAt(url, { asked = fetch(url), on = {} } = {}) {
  const key = new URL(url).href;
  let response;
  try {
    response = await asked;
  } catch (error) {
    throw new ExperienceError('network', 'The experience could not be downloaded. Check the connection.', error);
  }
  const tag = response.ok ? tagOf(response) : null;
  const old = kept.get(key);
  let module;
  if (tag && old?.tag === tag) {
    // Not needed after all, and what hasn't come yet needn't.
    response.body?.cancel().catch(() => {});
    ({ module } = old);
  } else module = await compile(response, on.arrived);
  if (tag) {
    kept.delete(key);
    kept.set(key, { tag, module });
    if (kept.size > MOST) kept.delete(kept.keys().next().value);
  }
  on.compiled?.();
  return { module, build: response.headers.get('x-bxr-build') };
}
