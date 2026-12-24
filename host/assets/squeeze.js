// Compresses a picture on this device into what its GPU reads: ASTC on a headset, BC7 on a desktop, or
// plain bytes where there is neither. A file can then be a small AVIF or WebP, and still take a quarter of
// the memory and bandwidth of an unpacked one. Both formats use one mode for each kind of picture, which
// is what makes it quick enough to do while a world loads.
//
// A `colour` or `plain` picture has three channels that change together, so a block is a line between two
// colours. A `shape` has two that don't, the x and y of a surface's direction, so each has a line of its own.
// Its x comes out in red, green and blue, and its y in alpha.

/** What a URL can ask for behind its `#`. */
export const KINDS = ['colour', 'plain', 'shape'];

const ASTC = ['astc-4x4-unorm', 0x93b0, 'astc-4x4-unorm-srgb', 0x93d0];
const BC7 = ['bc7-rgba-unorm', 0x8e8c, 'bc7-rgba-unorm-srgb', 0x8e8d];
const PLAIN = ['rgba8unorm', 0x8058, 'rgba8unorm-srgb', 0x8c43];

/**
 * RGBA pixels to `{ format, width, height, levels }` for `renderer.setTexture`, with every mip level.
 * A shape is read from red and green.
 */
export function squeeze(pixels, width, height, kind, support) {
  const whole = width % 4 === 0 && height % 4 === 0;
  const names = whole && support.astc ? ASTC : whole && support.bptc ? BC7 : PLAIN;
  const pack = names === ASTC ? (kind === 'shape' ? astcPair : astcLine) : kind === 'shape' ? bc7Pair : bc7Line;
  const at = kind === 'colour' ? 2 : 0;
  const levels = [];
  let level = pixels;
  if (kind === 'shape') {
    level = new Uint8Array(pixels.length);
    for (let i = 0; i < pixels.length; i += 4) {
      level[i] = level[i + 1] = level[i + 2] = pixels[i];
      level[i + 3] = pixels[i + 1];
    }
  }
  for (let w = width, h = height; ; w = Math.max(w >> 1, 1), h = Math.max(h >> 1, 1)) {
    levels.push(names === PLAIN ? new Uint8Array(level) : blocks(level, w, h, pack));
    if (w === 1 && h === 1) break;
    level = halve(level, w, h, kind);
  }
  return { format: support.api === 'webgpu' ? names[at] : names[at + 1], width, height, levels };
}

// ── Mips ────────────────────────────────────────────────────────────────────────────────────────

// Colours are averaged as light, near enough: a square undoes the curve they are stored with.
function halve(from, w, h, kind) {
  const W = Math.max(w >> 1, 1);
  const H = Math.max(h >> 1, 1);
  const out = new Uint8Array(W * H * 4);
  const right = w > 1 ? 4 : 0;
  const below = h > 1 ? w * 4 : 0;
  const light = kind === 'colour';
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const at = (y * (h > 1 ? 2 : 1) * w + x * (w > 1 ? 2 : 1)) * 4;
      const to = (y * W + x) * 4;
      for (let c = 0; c < 4; c++) {
        const a = from[at + c], b = from[at + right + c], d = from[at + below + c], e = from[at + right + below + c];
        out[to + c] = light ? Math.sqrt((a * a + b * b + d * d + e * e) / 4) + 0.5 : (a + b + d + e + 2) >> 2;
      }
    }
  }
  return out;
}

// ── Blocks ──────────────────────────────────────────────────────────────────────────────────────

const block = new Uint8Array(64);
const ends = new Float64Array(8);
const steps = new Uint8Array(32);
const word = new Uint32Array(4);

function blocks(pixels, width, height, pack) {
  const across = Math.ceil(width / 4);
  const down = Math.ceil(height / 4);
  const out = new Uint32Array(across * down * 4);
  for (let by = 0, to = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++, to += 4) {
      for (let y = 0, k = 0; y < 4; y++) {
        const row = Math.min(by * 4 + y, height - 1) * width;
        for (let x = 0; x < 4; x++, k += 4) {
          const at = (row + Math.min(bx * 4 + x, width - 1)) * 4;
          block[k] = pixels[at];
          block[k + 1] = pixels[at + 1];
          block[k + 2] = pixels[at + 2];
          block[k + 3] = pixels[at + 3];
        }
      }
      word.fill(0);
      pack();
      out[to] = word[0];
      out[to + 1] = word[1];
      out[to + 2] = word[2];
      out[to + 3] = word[3];
    }
  }
  return new Uint8Array(out.buffer);
}

/** Writes `count` bits of a value at a bit of the block. */
function put(at, count, value) {
  const i = at >> 5;
  const shift = at & 31;
  word[i] |= value << shift;
  if (shift + count > 32) word[i + 1] |= value >>> (32 - shift);
}

/** The two ends of the line that fits the block's colours best, in `ends`: rgb, then rgb. */
function line() {
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < 64; i += 4) {
    r += block[i];
    g += block[i + 1];
    b += block[i + 2];
  }
  r /= 16;
  g /= 16;
  b /= 16;
  let rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0;
  for (let i = 0; i < 64; i += 4) {
    const x = block[i] - r, y = block[i + 1] - g, z = block[i + 2] - b;
    rr += x * x;
    rg += x * y;
    rb += x * z;
    gg += y * y;
    gb += y * z;
    bb += z * z;
  }
  // The direction in which they are spread out most.
  let x = rr + rg + rb, y = rg + gg + gb, z = rb + gb + bb;
  if (Math.abs(x) + Math.abs(y) + Math.abs(z) < 1e-6) { x = rr; y = gg; z = bb; }
  for (let i = 0; i < 4; i++) {
    const size = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
    if (size < 1e-9) break;
    x /= size;
    y /= size;
    z /= size;
    const a = rr * x + rg * y + rb * z, c = rg * x + gg * y + gb * z, d = rb * x + gb * y + bb * z;
    x = a;
    y = c;
    z = d;
  }
  const length = Math.hypot(x, y, z);
  if (length > 0) { x /= length; y /= length; z /= length; }
  let low = 0, high = 0;
  for (let i = 0; i < 64; i += 4) {
    const t = (block[i] - r) * x + (block[i + 1] - g) * y + (block[i + 2] - b) * z;
    if (t < low) low = t;
    if (t > high) high = t;
  }
  if (x + y + z < 0) { const t = low; low = high; high = t; }
  ends[0] = r + x * low;
  ends[1] = g + y * low;
  ends[2] = b + z * low;
  ends[3] = r + x * high;
  ends[4] = g + y * high;
  ends[5] = b + z * high;
}

const byte = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0);

/** Which of `last + 1` even steps from one end to the other is nearest to each texel. */
function follow(r0, g0, b0, r1, g1, b1, last) {
  const x = r1 - r0, y = g1 - g0, z = b1 - b0;
  const size = x * x + y * y + z * z;
  const k = size > 0 ? last / size : 0;
  for (let i = 0, n = 0; i < 64; i += 4, n++) {
    const t = ((block[i] - r0) * x + (block[i + 1] - g0) * y + (block[i + 2] - b0) * z) * k + 0.5;
    steps[n] = t <= 0 ? 0 : t >= last ? last : t;
  }
}

/** The same for one channel by itself, into every second place. */
function climb(channel, from, to, last, place) {
  const k = to > from ? last / (to - from) : 0;
  for (let i = channel, n = place; i < 64; i += 4, n += 2) {
    const t = (block[i] - from) * k + 0.5;
    steps[n] = t <= 0 ? 0 : t >= last ? last : t;
  }
}

function range(channel) {
  let low = 255, high = 0;
  for (let i = channel; i < 64; i += 4) {
    if (block[i] < low) low = block[i];
    if (block[i] > high) high = block[i];
  }
  return low | (high << 8);
}

// ── ASTC ────────────────────────────────────────────────────────────────────────────────────────

// ASTC packs five numbers of 0 to 2 into 8 bits, and three of 0 to 4 into 7. The tables turn its own
// unpacking around.
const TRITS = new Uint8Array(243);
const QUINTS = new Uint8Array(125);
for (let t = 255; t >= 0; t--) {
  const bit = (n) => (t >> n) & 1;
  let c, t4, t3, t2, t1, t0;
  if (((t >> 2) & 7) === 7) {
    c = ((t >> 5) << 2) | (t & 3);
    t4 = t3 = 2;
  } else {
    c = t & 31;
    if (((t >> 5) & 3) === 3) { t4 = 2; t3 = bit(7); } else { t4 = bit(7); t3 = (t >> 5) & 3; }
  }
  const low = (hi, lo) => (hi << 1) | (lo & ~hi & 1);
  if ((c & 3) === 3) { t2 = 2; t1 = c >> 4; t0 = low((c >> 3) & 1, (c >> 2) & 1); }
  else if (((c >> 2) & 3) === 3) { t2 = 2; t1 = 2; t0 = c & 3; }
  else { t2 = c >> 4; t1 = (c >> 2) & 3; t0 = low((c >> 1) & 1, c & 1); }
  TRITS[t0 + 3 * (t1 + 3 * (t2 + 3 * (t3 + 3 * t4)))] = t;
}
for (let q = 127; q >= 0; q--) {
  const bit = (n) => (q >> n) & 1;
  let c, q2, q1, q0;
  if (((q >> 1) & 3) === 3 && q >> 5 === 0) {
    q1 = q0 = 4;
    q2 = (bit(0) << 2) | ((bit(4) & ~bit(0) & 1) << 1) | (bit(3) & ~bit(0) & 1);
  } else {
    if (((q >> 1) & 3) === 3) { q2 = 4; c = (((q >> 3) & 3) << 3) | ((~(q >> 5) & 3) << 1) | bit(0); } else { q2 = q >> 5; c = q & 31; }
    if ((c & 7) === 5) { q1 = 4; q0 = c >> 3; } else { q1 = c >> 3; q0 = c & 7; }
  }
  if (q0 < 5 && q1 < 5 && q2 < 5) QUINTS[q0 + 5 * (q1 + 5 * q2)] = q;
}

// Weights are written from the top of the block down, back to front.
const mirrored = new Uint32Array(4);
let cursor = 0;
function weigh(count, value) {
  for (let i = 0; i < count; i++, cursor--) if ((value >> i) & 1) mirrored[cursor >> 5] |= 1 << (cursor & 31);
}
function begin() { mirrored.fill(0); cursor = 127; }
function finish() { for (let i = 0; i < 4; i++) word[i] |= mirrored[i]; }

// Twelve steps from end to end. ASTC doesn't number them in order.
const TWELVE = new Uint8Array(12);
for (let v = 0; v < 12; v++) {
  const trit = v >> 2, a = v & 1, b = (v >> 1) & 1;
  let t = trit * 23 + (b * 0b1000101);
  t ^= a * 127;
  t = (a * 32) | (t >> 2);
  if (t > 32) t++;
  TWELVE[Math.round((t * 11) / 64)] = v;
}

/** One line of colours in twelve steps, with ends of 8 bits a channel. */
function astcLine() {
  line();
  let r0 = byte(ends[0]), g0 = byte(ends[1]), b0 = byte(ends[2]), r1 = byte(ends[3]), g1 = byte(ends[4]), b1 = byte(ends[5]);
  // An end that is darker in sum has another meaning.
  if (r1 + g1 + b1 < r0 + g0 + b0) { let t = r0; r0 = r1; r1 = t; t = g0; g0 = g1; g1 = t; t = b0; b0 = b1; b1 = t; }
  follow(r0, g0, b0, r1, g1, b1, 11);
  // A 4 by 4 grid of weights from 0 to 11, one part, then ends as plain RGB.
  word[0] = 0b01001010001 | (8 << 13) | (r0 << 17) | (r1 << 25);
  word[1] = (r1 >> 7) | (g0 << 1) | (g1 << 9) | (b0 << 17) | (b1 << 25);
  word[2] = b1 >> 7;
  begin();
  for (let i = 0; i < 16; i += 5) {
    const last = i === 15;
    const v0 = TWELVE[steps[i]];
    const v1 = last ? 0 : TWELVE[steps[i + 1]], v2 = last ? 0 : TWELVE[steps[i + 2]];
    const v3 = last ? 0 : TWELVE[steps[i + 3]], v4 = last ? 0 : TWELVE[steps[i + 4]];
    const t = TRITS[(v0 >> 2) + 3 * ((v1 >> 2) + 3 * ((v2 >> 2) + 3 * ((v3 >> 2) + 3 * (v4 >> 2))))];
    weigh(2, v0 & 3);
    weigh(2, t & 3);
    if (last) break;
    weigh(2, v1 & 3);
    weigh(2, (t >> 2) & 3);
    weigh(2, v2 & 3);
    weigh(1, (t >> 4) & 1);
    weigh(2, v3 & 3);
    weigh(2, (t >> 5) & 3);
    weigh(2, v4 & 3);
    weigh(1, t >> 7);
  }
  finish();
}

/** Two channels, each with five steps between ends of its own. */
function astcPair() {
  const x = range(0), y = range(3);
  climb(0, x & 255, x >> 8, 4, 0);
  climb(3, y & 255, y >> 8, 4, 1);
  // Two planes of weights from 0 to 4, one part, then ends as light and alpha.
  word[0] = 0b10001010010 | (4 << 13) | ((x & 255) << 17) | ((x >> 8) << 25);
  word[1] = (x >> 15) | ((y & 255) << 1) | ((y >> 8) << 9);
  begin();
  for (let i = 0; i < 32; i += 3) {
    const q = QUINTS[steps[i] + 5 * (steps[i + 1] + 5 * (i === 30 ? 0 : steps[i + 2]))];
    weigh(i === 30 ? 5 : 7, q);
  }
  // Under the weights, which channel the second plane is for: alpha.
  weigh(2, 3);
  finish();
}

// ── BC7 ─────────────────────────────────────────────────────────────────────────────────────────

/** Mode 6: one line in sixteen steps, with ends of 7 bits and one more that their channels share. */
function bc7Line() {
  line();
  // Alpha shares the last bit, and only with that set can it be 255.
  for (let i = 0; i < 6; i++) ends[i] = byte(ends[i]) | 1;
  follow(ends[0], ends[1], ends[2], ends[3], ends[4], ends[5], 15);
  // The first texel's top bit isn't stored, so it has to be 0.
  const turned = steps[0] > 7;
  if (turned) for (let i = 0; i < 16; i++) steps[i] = 15 - steps[i];
  const from = turned ? 3 : 0;
  const to = 3 - from;
  put(0, 7, 64);
  for (let c = 0; c < 3; c++) {
    put(7 + c * 14, 7, ends[from + c] >> 1);
    put(14 + c * 14, 7, ends[to + c] >> 1);
  }
  put(49, 7, 127);
  put(56, 7, 127);
  put(63, 2, 3);
  put(65, 3, steps[0]);
  for (let i = 1; i < 16; i++) put(64 + i * 4, 4, steps[i]);
}

/** Mode 5: colour and alpha apart, each in four steps. */
function bc7Pair() {
  const x = range(0), y = range(3);
  let x0 = (x & 255) >> 1, x1 = x >> 9, y0 = y & 255, y1 = y >> 8;
  const wide = (v) => (v << 1) | (v >> 6);
  climb(0, wide(x0), wide(x1), 3, 0);
  climb(3, y0, y1, 3, 1);
  if (steps[0] > 1) {
    const t = x0;
    x0 = x1;
    x1 = t;
    for (let i = 0; i < 32; i += 2) steps[i] = 3 - steps[i];
  }
  if (steps[1] > 1) {
    const t = y0;
    y0 = y1;
    y1 = t;
    for (let i = 1; i < 32; i += 2) steps[i] = 3 - steps[i];
  }
  put(0, 6, 32);
  for (let c = 0; c < 3; c++) {
    put(8 + c * 14, 7, x0);
    put(15 + c * 14, 7, x1);
  }
  put(50, 8, y0);
  put(58, 8, y1);
  put(66, 1, steps[0]);
  put(97, 1, steps[1]);
  for (let i = 1; i < 16; i++) {
    put(65 + i * 2, 2, steps[i * 2]);
    put(96 + i * 2, 2, steps[i * 2 + 1]);
  }
}
