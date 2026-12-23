// Following a link from one experience to another without taking the headset off.
//
// While a session is open, a link to a page of this site with a <blood-xr> on it swaps that page's
// experience into the running one. The address and title change at once. The rest of the page can't
// be swapped safely, so when the headset comes off the browser loads the page it is now on.

/** The page the browser really loaded, as opposed to the one the address bar has been moved to. */
const loaded = globalThis.location ? withoutHash(location) : '';
/** Marks history entries made here, so that a site's own are left alone. */
const MARK = 'bloodXR';

let riding = null; // the app whose session is carrying the person from page to page
let heading = null; // where to, while it loads

function withoutHash(url) {
  return url.href.slice(0, url.href.length - url.hash.length);
}

/** The experience on a page: `{ src, base, title, icon }`, or null if it has none. */
export function findExperience(html, url) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const src = page.querySelector('blood-xr[src]')?.getAttribute('src');
  if (!src) return null;
  const base = new URL(page.querySelector('base[href]')?.getAttribute('href') ?? '', url).href;
  const icon = page.querySelector('link[rel~="icon"]')?.getAttribute('href');
  return { src: new URL(src, base).href, base, title: page.title, icon: icon && new URL(icon, base).href };
}

/** What is at `url`: `findExperience` plus `page`, where `page` is its address, or null for a bare .wasm. */
async function look(url) {
  if (url.pathname.endsWith('.wasm')) return { src: url.href, base: document.baseURI, page: null };
  const response = await fetch(url, { headers: { accept: 'text/html' } });
  if (!response.ok || !response.headers.get('content-type')?.includes('html')) return null;
  const page = new URL(response.url || url);
  page.hash ||= url.hash;
  const found = findExperience(await response.text(), page.href);
  return found && { ...found, page };
}

/** Swaps in what is at `url`. Resolves to null if there is nothing to swap in, or false if overtaken. */
async function swap(app, url) {
  const found = await look(url);
  // Another link was followed, or back was pressed, while this one was looked at.
  if (heading !== url.href) return false;
  if (!found || !app.xr) return null;
  if (!(await app.open(found.src, { base: found.base }))) return false;
  return found;
}

/** Gives the tab the new page's name and icon. Call it before the address changes: links are relative to that. */
function relabel({ title, icon }) {
  document.title = title;
  const link = document.querySelector('link[rel~="icon"]');
  if (link) link.href = icon ?? link.href;
}

/** Once the session is over, the browser loads the page that was reached, unless it is there already. */
function landLater(app) {
  if (riding === app) return;
  riding = app;
  app.session.addEventListener('end', () => {
    if (riding !== app) return;
    riding = null;
    if (withoutHash(location) !== loaded) location.reload();
  }, { once: true });
}

async function leaveTo(app, url) {
  // Where a browser hands a session on to the next page of a site, ending it first would prevent that.
  const handsOver = url.origin === location.origin && navigator.xr && 'onsessiongranted' in navigator.xr;
  riding = null; // so that `landLater` doesn't load the page being left
  if (!handsOver) await app.leave();
  location.assign(url);
}

/**
 * Goes to `url`, a URL object. In a headset, an experience from the same site opens in place;
 * anything else ends the session and is followed like any link. Asking again for a page that is
 * already on its way does nothing.
 */
export async function follow(app, url) {
  if (!app.xr) {
    location.assign(url);
    return;
  }
  if (heading === url.href) return;
  heading = url.href;
  try {
    let found = null;
    if (url.origin === location.origin) found = await swap(app, url).catch(() => null);
    if (heading !== url.href || found === false) return;
    if (!found) {
      await leaveTo(app, url);
      return;
    }
    if (!found.page) return;
    if (!history.state?.[MARK]) history.replaceState({ ...history.state, [MARK]: true }, '');
    relabel(found);
    history.pushState({ [MARK]: true }, '', found.page);
    landLater(app);
  } finally {
    if (heading === url.href) heading = null;
  }
}

/** Back and forward between pages reached in a headset. */
async function moved({ state }) {
  if (!state?.[MARK]) return;
  const app = riding;
  if (!app?.xr) {
    if (withoutHash(location) !== loaded) location.reload();
    return;
  }
  const url = new URL(location.href);
  heading = url.href;
  const found = await swap(app, url).catch(() => null);
  if (heading !== url.href) return;
  heading = null;
  if (found) relabel(found);
  // Its page is the right one now, even if its experience couldn't be opened.
  else if (found === null) await app.leave();
}

globalThis.addEventListener?.('popstate', moved);
