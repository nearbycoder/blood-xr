// Keeps an experience for later, so that it opens without a network. See docs/EMBED.md.

/** Every cache made by worker.js starts with this, then the folder it looks after. */
export const CACHE = 'blood-xr:';

const LOCAL = /^(localhost|.*\.localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

/** Whether an address belongs to the computer itself, where files change all the time. */
export const isLocal = (hostname) => LOCAL.test(hostname);

/**
 * Registers the service worker that `host/pwa/build.mjs` wrote next to the page. Resolves to its
 * registration, or null where there is none. On this computer's own address it does the opposite: it
 * removes one that was left there, so that nobody develops against yesterday's files.
 */
export async function installOffline(url = 'sw.js') {
  if (!('serviceWorker' in navigator)) return null;
  if (isLocal(location.hostname)) {
    await forget();
    return null;
  }
  // Keeping the files means fetching them, which shouldn't compete with the first visit.
  if (document.readyState !== 'complete') {
    await new Promise((done) => window.addEventListener('load', done, { once: true }));
  }
  try {
    return await navigator.serviceWorker.register(new URL(url, document.baseURI), { updateViaCache: 'none' });
  } catch (error) {
    console.warn(`[blood-xr] This page won't open offline: ${error.message}`);
    return null;
  }
}

async function forget() {
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;
  const names = (await caches.keys()).filter((name) => name.startsWith(`${CACHE}${new URL(registration.scope).pathname}:`));
  if (!names.length) return; // a worker of the site's own
  await registration.unregister();
  for (const name of names) await caches.delete(name);
}
