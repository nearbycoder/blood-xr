// Turns a heading into a distance field, so the shader can give its letters a round, wet surface.

const FAR = 1e10;

/** Squared distances along one line (Felzenszwalb and Huttenlocher), in place. */
function line(grid, offset, stride, n, f, v, z) {
  v[0] = 0;
  z[0] = -FAR;
  z[1] = FAR;
  f[0] = grid[offset];
  for (let q = 1, k = 0, s = 0; q < n; q++) {
    f[q] = grid[offset + q * stride];
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = FAR;
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
  }
}

function distances(grid, w, h) {
  const n = Math.max(w, h);
  const f = new Float64Array(n), z = new Float64Array(n + 1), v = new Uint16Array(n);
  for (let x = 0; x < w; x++) line(grid, x, w, h, f, v, z);
  for (let y = 0; y < h; y++) line(grid, y * w, 1, w, f, v, z);
}

const STRETCHES = { 'semi-condensed': 87.5, normal: 100, 'semi-expanded': 112.5, expanded: 125, 'extra-expanded': 150 };

/** A canvas takes widths by name only. */
function stretch(percent) {
  const off = (name) => Math.abs(STRETCHES[name] - percent);
  return Object.keys(STRETCHES).reduce((best, name) => (off(name) < off(best) ? name : best));
}

/** The holes in letters: whatever is not ink and can't be reached from outside. */
function eyes(alpha, w, h) {
  const seen = new Uint8Array(w * h);
  const stack = [0];
  seen[0] = 1;
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    if (x > 0 && !seen[i - 1] && alpha[i - 1] < 128) { seen[i - 1] = 1; stack.push(i - 1); }
    if (x < w - 1 && !seen[i + 1] && alpha[i + 1] < 128) { seen[i + 1] = 1; stack.push(i + 1); }
    if (i >= w && !seen[i - w] && alpha[i - w] < 128) { seen[i - w] = 1; stack.push(i - w); }
    if (i < w * (h - 1) && !seen[i + w] && alpha[i + w] < 128) { seen[i + w] = 1; stack.push(i + w); }
  }
  return seen;
}

/**
 * Draws an element's text where the browser laid it out. Returns `{ data, w, h, pad, scale, feet,
 * holes }`: distances in CSS pixels and an eye mask, interleaved; the padding around the element;
 * texels per pixel; the lowest points of strokes, where drips start; and the middles of the eyes.
 */
export function measureType(element, { eyesOpen = false } = {}) {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const size = parseFloat(style.fontSize);
  const pad = Math.ceil(size * 0.18 + 24);
  const wide = box.width + pad * 2, tall = box.height + pad * 2;
  const scale = Math.min(2, 1000 / wide, Math.max(0.5, 90 / size));
  const w = Math.ceil(wide * scale), h = Math.ceil(tall * scale);
  const canvas = new OffscreenCanvas(w, h);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.scale(scale, scale);
  c.font = `${style.fontWeight} ${stretch(parseFloat(style.fontStretch))} ${size}px ${style.fontFamily}`;
  c.letterSpacing = style.letterSpacing;
  c.textBaseline = 'alphabetic';

  // Letters are placed one by one, so that they land where the page has them.
  const range = document.createRange();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const caps = c.measureText('H');
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (let i = 0; i < node.length; i++) {
      const letter = node.data[i];
      if (!letter.trim()) continue;
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      const natural = c.measureText(letter).width;
      if (!r.width || !natural) continue;
      const base = r.top - box.top + pad + (r.height + caps.fontBoundingBoxAscent - caps.fontBoundingBoxDescent) / 2;
      c.save();
      c.translate(r.left - box.left + pad, base);
      c.scale(r.width / natural, 1);
      c.fillText(letter, 0, 0);
      c.restore();
    }
  }

  const { data: rgba } = c.getImageData(0, 0, w, h);
  const alpha = new Uint8Array(w * h);
  const outside = new Float64Array(w * h), inside = new Float64Array(w * h);
  for (let i = 0; i < alpha.length; i++) {
    const a = rgba[i * 4 + 3];
    alpha[i] = a;
    const d = 0.5 - a / 255;
    outside[i] = a === 255 ? 0 : a === 0 ? FAR : Math.max(0, d) ** 2;
    inside[i] = a === 255 ? FAR : a === 0 ? 0 : Math.max(0, -d) ** 2;
  }
  distances(outside, w, h);
  distances(inside, w, h);
  const reached = eyesOpen ? eyes(alpha, w, h) : null;
  const data = new Float32Array(w * h * 2);
  for (let i = 0; i < alpha.length; i++) {
    data[i * 2] = (Math.sqrt(inside[i]) - Math.sqrt(outside[i])) / scale;
    if (reached) data[i * 2 + 1] = alpha[i] < 128 && !reached[i] ? 1 : alpha[i] >= 128 ? 0.5 : 0;
  }

  // Feet: ink with none below it, at the lowest point of its stroke.
  const feet = [];
  const step = Math.max(2, Math.round(scale * size * 0.05));
  for (let x = step; x < w - step; x += step) {
    for (let y = h - 2; y > 1; y--) {
      if (alpha[y * w + x] < 128) continue;
      feet.push([x / scale - pad, y / scale - pad]);
      break;
    }
  }

  const holes = reached ? findHoles(alpha, reached, w, h, scale, pad) : [];
  return { data, w, h, pad, scale, feet, holes, size };
}

function findHoles(alpha, reached, w, h, scale, pad) {
  const found = [];
  const mark = new Uint8Array(w * h);
  for (let i = 0; i < mark.length; i++) {
    if (mark[i] || reached[i] || alpha[i] >= 128) continue;
    let n = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    const stack = [i];
    mark[i] = 1;
    while (stack.length) {
      const j = stack.pop(), x = j % w, y = (j / w) | 0;
      n++; sx += x; sy += y;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const k of [j - 1, j + 1, j - w, j + w]) {
        if (k >= 0 && k < mark.length && !mark[k] && !reached[k] && alpha[k] < 128) { mark[k] = 1; stack.push(k); }
      }
    }
    if (n > 60) found.push({ x: sx / n / scale - pad, y: sy / n / scale - pad, w: (x1 - x0) / scale, h: (y1 - y0) / scale });
  }
  return found.sort((a, b) => a.x - b.x);
}
