// Text from an agent, a program or a world, made safe to show.

/** Shows characters that could hide or reorder part of a text. */
export const visible = (text) => String(text).replace(/[^\P{C}\n\t]|[\u2028\u2029\u115f\u1160\u3164\uffa0]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

/** What a program wrote, without the colours it wrote for a terminal. */
export const printed = (text) => visible(String(text).replace(/\x1b\[[0-9;]*m/g, '').replace(/\r\n?/g, '\n'));

/** The start of `text` on one line, at most `most` characters of it. */
export function line(text, most = 160) {
  const one = visible(String(text ?? '').slice(0, most * 4)).replace(/\s+/g, ' ').trim();
  return one.length > most ? `${one.slice(0, most - 1)}…` : one;
}

const plain = (v) => v === null || typeof v !== 'object';

/** A value on one line. */
function flat(v) {
  if (plain(v)) return String(v);
  if (Array.isArray(v)) return v.map((x) => (plain(x) ? String(x) : `(${flat(x)})`)).join(plain(v[0]) && typeof v[0] === 'number' ? ' ' : ', ');
  return Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${k} ${plain(x) ? x : `(${flat(x)})`}`).join(', ');
}

/** A value as people read one: no quotes or brackets, and a line for each thing that doesn't fit on one. */
export function readable(v, indent = '') {
  if (plain(v)) return String(v);
  const one = flat(v);
  if (one.length <= 88 && !one.includes('\n')) return one;
  if (Array.isArray(v)) return v.map((x) => `${indent}- ${readable(x, `${indent}  `).trimStart()}`).join('\n');
  return Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => {
    const words = readable(x, `${indent}  `);
    const long = words.includes('\n');
    return `${indent}${k.replaceAll('_', ' ')}: ${long && !words.startsWith(indent) ? `\n${indent}  ${words}` : long ? `\n${words}` : words}`;
  }).join('\n');
}

const AROUND = 3;
/** Beyond this many pairs of lines, what is different isn't looked for line by line. */
const PAIRS = 1_000_000;

/** What `next` changed in `before`, a line each: it starts with "-", "+", a space, or "@" where lines were left out. */
export function diff(before, next) {
  const a = before ? before.split('\n') : [], b = next ? next.split('\n') : [];
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail);
  const all = [...a.slice(0, head).map((l) => ` ${l}`), ...between(x, y), ...(tail ? a.slice(-tail) : []).map((l) => ` ${l}`)];
  const near = new Uint8Array(all.length);
  all.forEach((l, i) => { if (l[0] !== ' ') near.fill(1, Math.max(0, i - AROUND), i + AROUND + 1); });
  const out = [];
  for (let i = 0; i < all.length; i++) {
    if (near[i]) { out.push(all[i]); continue; }
    let n = i;
    while (n < all.length && !near[n]) n++;
    out.push(`@ ${n - i} line${n - i === 1 ? '' : 's'} as before`);
    i = n - 1;
  }
  return out.join('\n');
}

/** The longest run of lines both have stays, and the rest is taken out or put in. */
function between(x, y) {
  if (x.length * y.length > PAIRS) return [...x.map((l) => `-${l}`), ...y.map((l) => `+${l}`)];
  const wide = y.length + 1, best = new Uint32Array((x.length + 1) * wide);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
    best[i * wide + j] = x[i] === y[j] ? best[(i + 1) * wide + j + 1] + 1 : Math.max(best[(i + 1) * wide + j], best[i * wide + j + 1]);
  }
  const out = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { out.push(` ${x[i++]}`); j++; } else if (i < x.length && (j === y.length || best[(i + 1) * wide + j] >= best[i * wide + j + 1])) out.push(`-${x[i++]}`);
    else out.push(`+${y[j++]}`);
  }
  return out;
}
