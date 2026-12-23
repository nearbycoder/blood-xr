// The service worker for one experience. `build.mjs` writes it next to the page, after a line that
// defines `FILES`: every file the experience needs, as [address, SHA-256] pairs.
//
// All of one version's files are kept in a cache of their own, and checked against their hashes on
// the way in. A page is served from a single cache for as long as it is open, so it never sees half
// of an update. An update whose files can't all be fetched is dropped, and tried again next visit.
/* global FILES, VERSION */

const PREFIX = `blood-xr:${new URL(registration.scope).pathname}:`;
const NAME = PREFIX + VERSION;
const kept = new Set(FILES.map(([path]) => new URL(path, location.href).href));

const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

async function keep(cache, [path, hash]) {
  const url = new URL(path, location.href).href;
  if (await cache.match(url)) return;
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: the server answered ${response.status}`);
  const bytes = await response.arrayBuffer();
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== hash) throw new Error(`${path} belongs to another version`);
  // Rebuilt, because a response that was redirected can't answer a navigation.
  await cache.put(url, new Response(bytes, { headers: { 'content-type': response.headers.get('content-type') ?? '' } }));
}

addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(NAME);
    const waiting = [...FILES];
    const lane = async () => { while (waiting.length) await keep(cache, waiting.shift()); };
    try {
      await Promise.all([lane(), lane(), lane(), lane()]);
    } catch (error) {
      await caches.delete(NAME);
      throw error;
    }
  })());
});

addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && name !== NAME) await caches.delete(name);
    }
  })());
});

addEventListener('message', (event) => {
  if (event.data === 'blood-xr:take-over') skipWaiting();
});

let leaving = false;

/** Reloading the only open page is a chance to change versions with nothing left to mix. */
async function alone(request) {
  if (!registration.waiting || !request.isReloadNavigation) return false;
  const open = await clients.matchAll({ type: 'window', includeUncontrolled: true });
  return open.filter((client) => client.url.startsWith(registration.scope)).length < 2;
}

addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.hash = '';
  // A page is the same page whatever its query says.
  if (request.mode === 'navigate') url.search = '';
  if (!kept.has(url.href)) return;
  event.respondWith((async () => {
    if (request.mode === 'navigate' && (leaving || await alone(request))) {
      // From here on this version opens no more pages: its files are about to go.
      leaving = true;
      registration.waiting?.postMessage('blood-xr:take-over');
      return new Response('', { headers: { refresh: '0' } });
    }
    const cache = await caches.open(NAME);
    // Storage can be cleared behind a worker's back. The network is then all there is.
    return (await cache.match(url.href)) ?? fetch(request);
  })());
});
