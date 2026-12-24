// Runs inside a page, in a world of its own that the page's scripts can't see or change. It only
// reads. What it returns was written by strangers and is treated so by whoever gets it.

/**
 * What is at a point of the page: a picture, a model, text to type in, a link, or nothing much. With `most`,
 * the first so many pictures of the page instead, in its order, each with `copy`, the file it shows them.
 */
export function look(x, y, most = 0) {
  // A frame of the same site is part of the page to whoever looks at it. Another site's is closed to us.
  let doc = document, left0 = 0, top0 = 0;
  for (let deep = 0; deep < 4; deep++) {
    const frame = doc.elementsFromPoint(x - left0, y - top0).find((el) => el.localName === 'iframe' || el.localName === 'img');
    let inner = null;
    try { inner = frame?.localName === 'iframe' ? frame.contentDocument : null; } catch { /* not ours to read */ }
    if (!inner?.body) break;
    const r = frame.getBoundingClientRect();
    left0 += r.left + frame.clientLeft; top0 += r.top + frame.clientTop;
    doc = inner;
  }
  x -= left0; y -= top0;
  const all = (root) => {
    const found = [];
    for (const el of root.elementsFromPoint(x, y)) {
      if (el.shadowRoot && el.shadowRoot !== root) found.push(...all(el.shadowRoot));
      if (!found.includes(el)) found.push(el);
    }
    return found;
  };
  const web = (url) => { try { const u = new URL(url, doc.baseURI); return /^(https?|data|blob):$/.test(u.protocol) ? u.href : null; } catch { return null; } };
  const short = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  // Where the picture itself is, for one that was fitted into a box of another shape.
  const fitted = (el) => {
    const r = el.getBoundingClientRect(), w = el.naturalWidth, h = el.naturalHeight;
    if (!w || !h || !/contain|scale-down/.test(getComputedStyle(el).objectFit)) return r;
    const k = Math.min(r.width / w, r.height / h, getComputedStyle(el).objectFit === 'scale-down' ? 1 : Infinity);
    const left = r.left + (r.width - w * k) / 2, top = r.top + (r.height - h * k) / 2;
    return { left, top, right: left + w * k, bottom: top + h * k };
  };
  const box = (el) => {
    const r = fitted(el);
    const left = Math.max(r.left + left0, 0), top = Math.max(r.top + top0, 0), right = Math.min(r.right + left0, innerWidth), bottom = Math.min(r.bottom + top0, innerHeight);
    return { x: left, y: top, w: right - left, h: bottom - top };
  };
  // Each entry of a srcset with how wide it is, or how dense.
  const widest = (set) => [...String(set ?? '').matchAll(/(\S+?)(?:\s+([\d.]+)([wx]))?\s*(?:,\s|,$|$)/g)]
    .map(([, url, n, unit]) => ({ url, size: Number(n ?? 1) * (unit === 'w' ? 1 : 1000) })).sort((a, b) => b.size - a.size).map((s) => s.url);
  // Search pages show small copies and name the original beside them.
  const originals = (el) => {
    const out = [];
    // Wikimedia makes copies of any picture in a few set sizes.
    const copy = /^https:\/\/\w+\.wikimedia\.org(\/.+)\/thumb(\/.+)\/\d+px-([^/?]+)/.exec(el.currentSrc || el.src || '');
    if (copy) out.push(`https://upload.wikimedia.org${copy[1]}/thumb${copy[2]}/1280px-${copy[3]}`, `https://upload.wikimedia.org${copy[1]}${copy[2]}`);
    const small = [];
    try {
      // Bing's copies are cut to the size that is asked for, and whole when none is.
      const it = new URL(el.currentSrc || el.src || '');
      if (/\.bing\.(com|net)$/.test(it.host) && it.pathname.startsWith('/th')) {
        for (const name of ['w', 'h', 'c', 'dpr', 'rs']) it.searchParams.delete(name);
        small.push(it.href);
      }
    } catch { /* it has no address */ }
    for (let at = el, up = 0; at && up < 6; at = at.parentElement ?? at.getRootNode().host, up++) {
      for (const name of ['data-original', 'data-full-url', 'data-zoom-image', 'data-src-large']) if (at.hasAttribute?.(name)) out.push(at.getAttribute(name));
      const m = at.getAttribute?.('m');
      if (m?.startsWith('{')) try { out.push(JSON.parse(m).murl); } catch { /* not that kind of m */ }
      if (at.localName !== 'a' || !at.href) continue;
      try {
        const link = new URL(at.href);
        for (const name of ['imgurl', 'mediaurl', 'iurl']) if (link.searchParams.get(name)) out.push(link.searchParams.get(name));
        if (/\.(png|jpe?g|webp|avif|gif)$/i.test(link.pathname)) out.push(link.href);
      } catch { /* not an address */ }
      break;
    }
    return [...out, ...small];
  };
  const answer = (kind, el, sources, more = {}) => ({
    kind, rect: box(el), label: short(el.getAttribute('alt') || el.getAttribute('aria-label') || el.getAttribute('title') || el.closest?.('figure')?.querySelector('figcaption')?.textContent),
    sources: [...new Set(sources.filter(Boolean).map(web).filter(Boolean))].slice(0, 6), ...more,
  });
  if (most) {
    const found = [];
    for (const el of document.images) {
      const r = el.getBoundingClientRect(), copy = el.currentSrc;
      // Smaller ones are signs and buttons, and far down the page nothing has been loaded yet.
      if (!el.complete || el.naturalWidth < 80 || r.width < 80 || r.height < 80 || r.top > innerHeight * 3 || found.some((f) => f.copy === copy)) continue;
      found.push(answer('picture', el, [...originals(el), ...widest(el.srcset).slice(0, 1), copy], { rect: { x: r.left, y: r.top, w: r.width, h: r.height }, copy }));
      if (found.length === most) break;
    }
    return { address: location.href, found };
  }
  const here = all(doc);
  const within = (el) => { const r = el.getBoundingClientRect(); return x >= r.left && y >= r.top && x <= r.right && y <= r.bottom && r.width >= 40 && r.height >= 40; };
  // A picture can be deaf to the pointer, and then only the link around it is found.
  for (const el of here.slice(0, 3)) {
    if (el.localName === 'img' || !el.closest('a,button,[role=button]')) continue;
    const img = [...el.querySelectorAll('img')].find((i) => getComputedStyle(i).pointerEvents === 'none' && within(i));
    if (img) here.splice(here.indexOf(el), 0, img);
  }
  for (const el of here) {
    if (el.localName === 'model-viewer' && el.getAttribute('src')) return answer('model', el, [el.getAttribute('src')]);
    const a = el.closest?.('a[href]');
    // Places that keep code, such as GitHub, link to a page about the file, and have the file itself beside that.
    if (a && /\.glb$/i.test((() => { try { return new URL(a.href).pathname; } catch { return ''; } })())) return answer('model', a, [a.href, ...(a.href.includes('/blob/') ? ['/raw/', '/resolve/'].map((to) => a.href.replace('/blob/', to)) : [])], { label: short(a.innerText || a.getAttribute('aria-label')) });
  }
  // A picture may have a clear sheet or a caption over it, so look below what is on top.
  for (const el of here.slice(0, 12)) {
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) continue;
    if (el.localName === 'img' && (el.currentSrc || el.src)) {
      const sets = [el.srcset, ...(el.parentElement?.localName === 'picture' ? [...el.parentElement.querySelectorAll('source')].map((s) => s.srcset) : [])];
      return answer('picture', el, [...originals(el), ...sets.flatMap(widest).slice(0, 2), el.currentSrc, el.src], { shown: [el.naturalWidth, el.naturalHeight] });
    }
    if (el.localName === 'canvas' || el.localName === 'video') return answer('picture', el, []);
    if (el.localName === 'svg' || (el.ownerSVGElement && el.ownerSVGElement.getBoundingClientRect().width >= 40)) return answer('picture', el.ownerSVGElement ?? el, []);
    const back = getComputedStyle(el).backgroundImage.match(/url\("([^"]+)"\)/);
    if (back && r.width < innerWidth * 0.98) return answer('picture', el, [...originals(el), back[1]]);
  }
  const top = here[0];
  const field = here.find((el) => el.matches?.('input:not([type=button],[type=submit],[type=checkbox],[type=radio],[type=range]),textarea,[contenteditable=""],[contenteditable=true]'));
  if (field) return answer('field', field, []);
  const link = top?.closest?.('a[href],button,[role=button],input,select,summary,label');
  if (link) return answer('link', link, [], { label: short(link.innerText || link.getAttribute('aria-label') || link.value) });
  return { kind: 'page', rect: null, label: '', sources: [] };
}

/** Brings the picture that shows `copy` into view, and says where its middle is. */
export function reveal(copy) {
  const el = [...document.images].find((i) => i.currentSrc === copy);
  if (!el) return null;
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** The address of the large picture that has opened since, for one that was only known by a small copy. */
export function opened() {
  const small = /^(data|blob):|^https:\/\/[^/]*\.gstatic\.com\//;
  return [...document.images].filter((i) => i.complete && i.naturalWidth > 300 && !small.test(i.currentSrc) && i.getBoundingClientRect().width > 200)
    .sort((a, b) => b.naturalWidth - a.naturalWidth)[0]?.currentSrc ?? null;
}

/**
 * What has the keyboard, for words that were spoken: null if it takes none, or whether it is `secret`, whether
 * one `search`es with it, and whether a `space` belongs between the words and what is there. What is in a
 * search field is chosen, so that the words take its place.
 */
export function writing(end) {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  try { while (el?.localName === 'iframe' && el.contentDocument?.activeElement) el = el.contentDocument.activeElement; } catch { /* another site's frame */ }
  if (!el || el.disabled || el.readOnly) return null;
  if (el.isContentEditable) return { secret: false, search: false, space: false };
  if (el.localName !== 'textarea' && (el.localName !== 'input' || /^(button|submit|checkbox|radio|range|color|file|image|reset)$/.test(el.type))) return null;
  const search = el.type === 'search' || el.name === 'q' || el.enterKeyHint === 'search' || el.getAttribute('role') === 'searchbox' || !!el.closest('search,[role=search]');
  if (search) el.select();
  // Some kinds of field don't say where in them one is.
  else if (end) try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* such as an address of e-mail */ }
  const before = el.value.slice(0, el.selectionStart ?? el.value.length);
  return { secret: el.type === 'password', search, space: !search && /\S$/.test(before) };
}

/** What it is called, and whether what has the keyboard takes text, so that one can be shown. */
export function state() {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  try { while (el?.localName === 'iframe' && el.contentDocument?.activeElement) el = el.contentDocument.activeElement; } catch { /* another site's frame */ }
  const typing = !!el && (el.isContentEditable || el.localName === 'textarea' || (el.localName === 'input' && !/^(button|submit|checkbox|radio|range|color|file|image|reset)$/.test(el.type)));
  return { title: document.title.slice(0, 200), typing };
}
