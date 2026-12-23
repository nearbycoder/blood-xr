// Turns a heading into a surface: the bulge its letters would have if they were made of liquid.

/**
 * The surface a liquid would have if it were held to the letters' outlines: a membrane, pushed up
 * from below. For a straight stroke this comes out exactly round. Solved coarse to fine.
 */
function membrane(ink, w, h) {
  const levels = [{ ink, w, h }];
  while (Math.min(levels[0].w, levels[0].h) > 12) {
    const from = levels[0], cw = from.w >> 1, ch = from.h >> 1, half = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = y * 2 * from.w + x * 2;
        half[y * cw + x] = (from.ink[i] + from.ink[i + 1] + from.ink[i + from.w] + from.ink[i + from.w + 1]) / 4;
      }
    }
    levels.unshift({ ink: half, w: cw, h: ch });
  }
  let u = null, was = null;
  for (const level of levels) {
    const next = new Float32Array(level.w * level.h);
    if (u) {
      for (let y = 0; y < level.h; y++) {
        const sy = Math.min(was.h - 1.001, Math.max(0, y / 2 - 0.25)), y0 = sy | 0, fy = sy - y0;
        for (let x = 0; x < level.w; x++) {
          const sx = Math.min(was.w - 1.001, Math.max(0, x / 2 - 0.25)), x0 = sx | 0, fx = sx - x0, i = y0 * was.w + x0;
          const v = (u[i] * (1 - fx) + u[i + 1] * fx) * (1 - fy) + (u[i + was.w] * (1 - fx) + u[i + was.w + 1] * fx) * fy;
          next[y * level.w + x] = v * 4 * level.ink[y * level.w + x];
        }
      }
    }
    const { w: lw, h: lh, ink: mask } = level;
    const turns = level === levels.at(-1) ? 14 : 40;
    for (let turn = 0; turn < turns * 2; turn++) {
      // The last few go without overshoot, which leaves the surface smooth.
      const over = turn < turns * 1.4 ? 1.6 : 1;
      for (let y = 1; y < lh - 1; y++) {
        for (let i = y * lw + 1 + ((y + turn) & 1), end = (y + 1) * lw - 1; i < end; i += 2) {
          const m = mask[i];
          if (m === 0) continue;
          const v = (next[i - 1] + next[i + 1] + next[i - lw] + next[i + lw] + 2) * 0.25;
          next[i] += (v * m - next[i]) * over;
        }
      }
    }
    u = next;
    was = level;
  }
  return u;
}

function blur(from, w, h) {
  const to = new Float32Array(from);
  for (let y = 1; y < h - 1; y++) {
    for (let i = y * w + 1; i < (y + 1) * w - 1; i++) {
      to[i] = (from[i] * 4 + (from[i - 1] + from[i + 1] + from[i - w] + from[i + w]) * 2 + from[i - w - 1] + from[i - w + 1] + from[i + w - 1] + from[i + w + 1]) / 16;
    }
  }
  return to;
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
 * holes }`: thickness squared and an eye mask, interleaved; the padding around the element;
 * texels per pixel; the lowest points of strokes, where drips start; and the eyes, with the letter
 * each belongs to.
 */
export function measureType(element, { eyesOpen = false } = {}) {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const size = parseFloat(style.fontSize);
  const pad = Math.ceil(size * 0.18 + 24);
  const wide = box.width + pad * 2, tall = box.height + pad * 2;
  const scale = Math.min(2, (eyesOpen ? 1700 : 1000) / wide, Math.max(0.5, 90 / size));
  const w = Math.ceil(wide * scale), h = Math.ceil(tall * scale);
  const canvas = new OffscreenCanvas(w, h);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.scale(scale, scale);
  c.font = `${style.fontWeight} ${stretch(parseFloat(style.fontStretch))} ${size}px ${style.fontFamily}`;
  c.letterSpacing = style.letterSpacing;
  c.textBaseline = 'alphabetic';

  // Letters are placed one by one, so that they land where the page has them.
  const letters = [];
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
      letters.push({ letter, x: r.left - box.left, w: r.width, y: r.top - box.top, h: r.height });
      c.save();
      c.translate(r.left - box.left + pad, base);
      c.scale(r.width / natural, 1);
      c.fillText(letter, 0, 0);
      c.restore();
    }
  }

  const { data: rgba } = c.getImageData(0, 0, w, h);
  const alpha = new Uint8Array(w * h);
  const ink = new Float32Array(w * h);
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = rgba[i * 4 + 3];
    ink[i] = alpha[i] / 255;
  }
  const u = membrane(ink, w, h);
  // Smoothed by a texel, or a letter seen from very near would have steps for edges.
  const soft = blur(eyesOpen ? blur(u, w, h) : u, w, h);
  const reached = eyesOpen ? eyes(alpha, w, h) : null;
  const data = new Float32Array(w * h * 2);
  for (let i = 0; i < alpha.length; i++) {
    data[i * 2] = soft[i] / (scale * scale);
    if (reached) data[i * 2 + 1] = reached[i] ? ink[i] : 1;
  }

  // Feet: ink with none below it, at the lowest point of its stroke.
  const feet = [];
  const step = Math.max(2, Math.round(scale * size * 0.05));
  for (let x = step; x < w - step; x += step) {
    for (let y = h - 2; y > 1; y--) {
      if (alpha[y * w + x] < 128) continue;
      // A drip needs something to hang from on both sides.
      if (alpha[(y - 2) * w + x - step] < 128 || alpha[(y - 2) * w + x + step] < 128) break;
      feet.push([x / scale - pad, y / scale - pad]);
      break;
    }
  }

  const holes = reached ? findHoles(alpha, reached, w, h, scale, pad) : [];
  for (const hole of holes) hole.letter = letters.find((l) => hole.x > l.x && hole.x < l.x + l.w && hole.y > l.y && hole.y < l.y + l.h)?.letter;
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
