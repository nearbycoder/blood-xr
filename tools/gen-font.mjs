// Draws assets/font/atlas.png and engine/ui/font.blood from assets/font/B612-Regular.ttf.
//
//   node tools/gen-font.mjs            needs Chrome and `npm i`; also writes dist/shots/font-proof.png
//   node tools/gen-font.mjs --check    exits 1 if the committed files are out of date
//
// The atlas is a 2048 x 2048, 8-bit greyscale PNG with no colour profile, holding 16 x 16 cells of
// 128 texels. Cell 0 is at the top left and rows run downwards. A texel stores the signed distance
// to the outline, positive inside:
//
//   value = 0.5 + distance / (2 * RANGE)      distance and RANGE in texels, clamped to 0..1
//
// so 0.5 is the edge, and one texel of movement changes the value by 1 / (2 * RANGE) = 1/24.
// Decoded by a browser, red, green and blue all hold the value and alpha is 255.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const FONT = join(root, 'assets/font/B612-Regular.ttf');
const ATLAS = join(root, 'assets/font/atlas.png');
const TABLE = join(root, 'engine/ui/font.blood');
const PROOF = join(root, 'dist/shots/font-proof.png');

const GRID = 16;
const CELL = 128;
const SIZE = GRID * CELL;
/** Distance, in texels, that maps to 0 and 1. */
const RANGE = 12;
/** Clear texels kept between any glyph and its cell's edge. */
const MARGIN = 8;
/** Texels per em. The tallest glyph, a parenthesis, then just fits. */
const EM = 108;
/** Texels added to every side of a stroke. Light text on dark thins out in a headset's lenses. */
const WEIGHT = 0.7;
/** Pixels per texel while measuring distance. */
const DETAIL = 8;
const FALLBACK = 255;

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const codes = (s) => [...s].map((c) => c.codePointAt(0));
const LETTERS = [
  ...range(33, 126),
  ...codes('¡¢£¥§©«®°±²³µ·»½¿'),
  ...range(0xc0, 0xff),
  ...codes('ŒœŠšŸ–—‘’“”„…•€™−≤≥≈∞'),
];
// Shapes the typeface lacks or draws unevenly: `d` paths in a 100-unit box whose middle sits at half
// the capital height. A path is filled, or stroked at the letters' own weight.
const SYMBOLS = {
  '←': { stroke: 'M90 50H14M44 18L12 50L44 82' },
  '↑': { stroke: 'M50 90V14M18 44L50 12L82 44' },
  '→': { stroke: 'M10 50H86M56 18L88 50L56 82' },
  '↓': { stroke: 'M50 10V86M18 56L50 88L82 56' },
  '↻': { stroke: 'M80 32A36 36 0 1 0 86 50M83 8V34H57' },
  '■': { fill: 'M16 16H84V84H16Z' },
  '○': { stroke: 'M50 14A36 36 0 1 0 50.01 14Z' },
  '●': { fill: 'M50 12A38 38 0 1 0 50.01 12Z' },
  '▲': { fill: 'M50 14L92 86H8Z' },
  '▶': { fill: 'M20 8L92 50L20 92Z' },
  '▼': { fill: 'M50 86L92 14H8Z' },
  '◀': { fill: 'M80 8L8 50L80 92Z' },
  '★': { fill: 'M50 4L61.5 36.2L95.7 37.2L68.5 58L78.2 90.8L50 71.5L21.8 90.8L31.5 58L4.3 37.2L38.5 36.2Z' },
  '☰': { stroke: 'M10 20H90M10 50H90M10 80H90' },
  '✓': { stroke: 'M10 54L38 82L90 20' },
  '✗': { stroke: 'M16 16L84 84M84 16L16 84' },
  '⏸': { fill: 'M18 10H40V90H18ZM60 10H82V90H60Z' },
  fallback: { stroke: 'M20 0H80V100H20ZM20 0L80 100' },
};

/** Runs in the page: rasterises each glyph large and measures distances to its edge. */
async function draw({ font, letters, symbols, k }) {
  const face = new FontFace('Voice', Uint8Array.from(atob(font), (c) => c.charCodeAt(0)));
  document.fonts.add(await face.load());
  const n = k.CELL * k.DETAIL;
  const em = k.EM * k.DETAIL;
  const canvas = new OffscreenCanvas(n, n);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const ruler = new OffscreenCanvas(8, 8).getContext('2d');
  ruler.fontKerning = 'normal';
  // A codepoint the face lacks takes its width from whichever font stands in for it.
  const widths = (family) => {
    ruler.font = `1000px Voice, ${family}`;
    return letters.map((c) => ruler.measureText(String.fromCodePoint(c)).width);
  };
  const serif = widths('serif'), mono = widths('monospace');
  const missing = letters.filter((_, i) => serif[i] !== mono[i]);
  if (missing.length) throw new Error(`The typeface lacks ${String.fromCodePoint(...missing)}`);
  ruler.font = '1000px Voice';
  const cap = ruler.measureText('H').actualBoundingBoxAscent / 1000;

  // Exact squared distance to the nearest zero along one line (Felzenszwalb and Huttenlocher).
  const f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const line = (d, at, step) => {
    for (let i = 0; i < n; i++) f[i] = d[at + i * step];
    let j = 0;
    v[0] = 0; z[0] = -1e20; z[1] = 1e20;
    for (let q = 1; q < n; q++) {
      let s;
      do {
        const p = v[j];
        s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p);
      } while (s <= z[j] && --j >= 0);
      j++;
      v[j] = q; z[j] = s; z[j + 1] = 1e20;
    }
    j = 0;
    for (let q = 0; q < n; q++) {
      while (z[j + 1] < q) j++;
      d[at + q * step] = (q - v[j]) ** 2 + f[v[j]];
    }
  };
  const field = (zero) => {
    const d = new Float64Array(n * n);
    for (let i = 0; i < d.length; i++) d[i] = zero(i) ? 0 : 1e12;
    for (let x = 0; x < n; x++) line(d, x, n);
    for (let y = 0; y < n; y++) line(d, y * n, 1);
    return d;
  };

  const measure = () => {
    const rgba = g.getImageData(0, 0, n, n).data;
    const inside = (i) => rgba[i * 4 + 3] > 127;
    const out = field(inside);
    const into = field((i) => !inside(i));
    const cell = new Array(k.CELL * k.CELL);
    let border = 0;
    for (let y = 0; y < k.CELL; y++) {
      for (let x = 0; x < k.CELL; x++) {
        // The middle of a texel falls between four pixels.
        let sum = 0;
        for (const dy of [-1, 0]) {
          for (const dx of [-1, 0]) {
            const i = ((y + 0.5) * k.DETAIL + dy) * n + (x + 0.5) * k.DETAIL + dx;
            sum += inside(i) ? Math.sqrt(into[i]) - 0.5 : 0.5 - Math.sqrt(out[i]);
          }
        }
        const distance = sum / 4 / k.DETAIL + k.WEIGHT;
        const value = Math.round(255 * Math.min(1, Math.max(0, 0.5 + distance / (2 * k.RANGE))));
        const edge = Math.min(x, y, k.CELL - 1 - x, k.CELL - 1 - y);
        if (edge < k.MARGIN - 2 && value > 127) border++;
        cell[y * k.CELL + x] = value;
      }
    }
    return { cell, border };
  };

  const glyphs = [];
  for (const code of letters) {
    const c = String.fromCodePoint(code);
    const m = ruler.measureText(c);
    const cx = (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2000;
    const cy = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2000;
    g.clearRect(0, 0, n, n);
    g.font = `${em}px Voice`;
    g.fillText(c, n / 2 - cx * em, n / 2 + cy * em);
    glyphs.push({ code, advance: m.width / 1000, cx, cy, ...measure() });
  }
  for (const [name, { fill, stroke }] of Object.entries(symbols)) {
    const box = cap * 0.96 * em;
    g.clearRect(0, 0, n, n);
    g.save();
    g.translate((n - box) / 2, (n - box) / 2);
    g.scale(box / 100, box / 100);
    if (fill) g.fill(new Path2D(fill));
    else {
      g.lineWidth = 11.5;
      g.lineJoin = 'miter';
      g.stroke(new Path2D(stroke));
    }
    g.restore();
    const advance = cap * 1.2;
    const code = name === 'fallback' ? 0 : name.codePointAt(0);
    glyphs.push({ code, advance, cx: advance / 2, cy: cap / 2, ...measure() });
  }

  const kern = [];
  const pairs = letters.filter((c) => c < 0x180 || c >= 0x2010 && c < 0x2020);
  const width = pairs.map((c) => ruler.measureText(String.fromCodePoint(c)).width);
  pairs.forEach((a, i) => pairs.forEach((b, j) => {
    const by = ruler.measureText(String.fromCodePoint(a, b)).width - width[i] - width[j];
    if (Math.abs(by) >= 5) kern.push([a, b, by / 1000]);
  }));
  return { cap, space: ruler.measureText(' ').width / 1000, glyphs, kern };
}

function png(grey, width, height) {
  const rows = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    // The "up" filter suits a smooth field and is cheap to undo.
    rows[y * (width + 1)] = 2;
    for (let x = 0; x < width; x++) {
      const above = y ? grey[(y - 1) * width + x] : 0;
      rows[y * (width + 1) + 1 + x] = grey[y * width + x] - above;
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function unpng(file) {
  const at = file.indexOf('IDAT');
  return inflateSync(file.subarray(at + 4, at + 4 + file.readUInt32BE(at - 4)));
}

function list(name, type, values, doc) {
  const lines = [];
  let row = '   ';
  for (const v of values) {
    if (row.length + String(v).length + 2 > 100) { lines.push(row); row = '   '; }
    row += ` ${v},`;
  }
  lines.push(row);
  return `/// ${doc}\npub const ${name}: [${type}; ${values.length}] = [\n${lines.join('\n')}\n]\n`;
}

function table({ cap, space, glyphs, kern }, cellOf) {
  const number = (em) => {
    const s = String(+(em / cap).toFixed(4));
    return /[.e]/.test(s) ? s : `${s}.0`;
  };
  const by = (pick) => {
    const all = Array(GRID * GRID).fill('0.0');
    for (const g of glyphs) all[cellOf.get(g.code)] = number(pick(g));
    return all;
  };
  const extra = glyphs.map((g) => g.code).filter((c) => c > 126).sort((a, b) => a - b);
  const pairs = kern
    .map(([a, b, em]) => [cellOf.get(a) * 256 + cellOf.get(b), number(em)])
    .sort((a, b) => a[0] - b[0]);
  return `/// Written by \`tools/gen-font.mjs\` from B612 Regular. Lengths are in capital heights: a glyph's
/// numbers times the text size are metres.
namespace bxr.ui.font

/// Side of an atlas cell, and so of every glyph's quad.
pub const CELL: f32 = ${number(CELL / EM)}
pub const SPACE: f32 = ${number(space)}
/// Codepoints from here to \`ASCII_LAST\` are cells 0 and up. The rest are found in \`CODES\`.
pub const ASCII_FIRST: u32 = 33
pub const ASCII_LAST: u32 = 126
/// Drawn for anything the atlas lacks.
pub const FALLBACK: u32 = ${FALLBACK}

${list('CODES', 'u32', extra, 'Codepoints beyond ASCII in rising order. Entry `i` is cell `94 + i`.')}
${list('ADVANCE', 'f32', by((g) => g.advance), 'By cell: how far the pen moves.')}
${list('CENTER_X', 'f32', by((g) => g.cx), 'By cell: from the pen to the middle of the quad.')}
${list('CENTER_Y', 'f32', by((g) => g.cy), 'By cell: from the baseline up to the middle of the quad.')}
${list('KERN_PAIRS', 'u32', pairs.map((p) => p[0]), 'Left cell times 256 plus right cell, in rising order.')}
${list('KERN_BY', 'f32', pairs.map((p) => p[1]), 'What each pair adds to the pen.')}`;
}

/** Runs in the page: draws the atlas the way the renderers do, from metrics alone. */
async function proof({ atlas, glyphs, cellOf, kern, cap, space, k }) {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${atlas}`)).blob());
  const canvas = document.body.appendChild(document.createElement('canvas'));
  Object.assign(canvas, { width: 1600, height: 1500 });
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, `#version 300 es
    in vec4 a; out vec2 uv; void main() { uv = a.zw; gl_Position = vec4(a.xy, 0, 1); }`],
  [gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float; in vec2 uv; uniform sampler2D t; uniform vec3 ink; out vec4 c;
    void main() {
      float d = texture(t, uv).r;
      float a = clamp((d - 0.5) / max(fwidth(d), 1e-4) + 0.5, 0.0, 1.0);
      c = vec4(ink * a, a);
    }`]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
  }
  gl.linkProgram(program); gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const byCode = new Map(glyphs.map((g) => [g.code, g]));
  const cells = new Map(cellOf);
  const kerns = new Map(kern.map(([a, b, by]) => [a * 65536 + b, by]));
  const text = (s, x, y, capPx, ink) => {
    const em = capPx / cap, half = k.CELL / k.EM * em / 2, out = [];
    let last = 0;
    for (const c of s) {
      const code = c.codePointAt(0);
      x += (kerns.get(last * 65536 + code) ?? 0) * em;
      last = code;
      if (code === 32) { x += space * em; continue; }
      const g = byCode.get(code) ?? byCode.get(0);
      const cell = cells.get(g.code), col = cell % 16, row = cell >> 4;
      const px = x + g.cx * em, py = y - g.cy * em;
      const corner = (sx, sy) => out.push(
        (px + sx * half) / canvas.width * 2 - 1, 1 - (py + sy * half) / canvas.height * 2,
        (col + (sx + 1) / 2) / 16, (row + (sy + 1) / 2) / 16);
      corner(-1, -1); corner(1, -1); corner(1, 1); corner(-1, -1); corner(1, 1); corner(-1, 1);
      x += g.advance * em;
    }
    gl.uniform3f(gl.getUniformLocation(program, 'ink'), ...ink);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, out.length / 4);
  };
  gl.clearColor(0.086, 0.09, 0.102, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  const ink = [0.957, 0.945, 0.918], dim = [0.66, 0.65, 0.62];
  text('B612 3,472', 50, 260, 190, ink);
  text('Turn the valve clockwise', 50, 370, 60, ink);
  const all = glyphs.map((g) => g.code).filter(Boolean);
  for (let i = 0, y = 440; i < all.length; i += 38, y += 56) text(String.fromCodePoint(...all.slice(i, i + 38)), 50, y, 26, ink);
  let y = 790;
  for (const px of [30, 25, 20, 15, 12, 10, 8]) {
    text(`${px} pixels. Level 11, lives 0/8 → Score 1,204 • “Schließen” ✓ à côté`, 50, y, px, ink);
    y += px * 1.2 + 24;
  }
  text('Missing: 漢 я', 50, y + 6, 20, dim);
  gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, 1600, 350); gl.clearColor(0.957, 0.945, 0.918, 1);
  gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST);
  text('Dark on light, 0123456789', 50, 1240, 40, [0.086, 0.09, 0.102]);
  text('Red at 90 pixels: E4#', 50, 1400, 90, [0.77, 0.15, 0.18]);
}

const { chromium } = createRequire(import.meta.url)('playwright-core');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1500 } });
  await page.setContent('<style>body{margin:0}canvas{display:block}</style>');
  const k = { CELL, EM, DETAIL, RANGE, MARGIN, WEIGHT };
  const font = readFileSync(FONT).toString('base64');
  const drawn = await page.evaluate(draw, { font, letters: LETTERS, symbols: SYMBOLS, k });

  const beyond = drawn.glyphs.map((g) => g.code).filter((c) => c > 126).sort((a, b) => a - b);
  if (94 + beyond.length > FALLBACK) throw new Error('More glyphs than cells.');
  const cellOf = new Map([[0, FALLBACK]]);
  for (let c = 33; c <= 126; c++) cellOf.set(c, c - 33);
  beyond.forEach((c, i) => cellOf.set(c, 94 + i));

  const grey = new Uint8Array(SIZE * SIZE);
  for (const g of drawn.glyphs) {
    if (g.border) throw new Error(`U+${g.code.toString(16)} touches the edge of its cell.`);
    const cell = cellOf.get(g.code);
    const x0 = (cell % GRID) * CELL, y0 = Math.floor(cell / GRID) * CELL;
    for (let y = 0; y < CELL; y++) grey.set(g.cell.slice(y * CELL, (y + 1) * CELL), (y0 + y) * SIZE + x0);
    delete g.cell;
  }
  const image = png(grey, SIZE, SIZE);
  const blood = table(drawn, cellOf);
  if (process.argv.includes('--check')) {
    // Chrome versions differ by a rounding step here and there, so pixels get a little room.
    const old = unpng(readFileSync(ATLAS)), now = unpng(image);
    const same = old.length === now.length && readFileSync(TABLE, 'utf8') === blood;
    if (!same || old.reduce((n, v, i) => n + (v !== now[i]), 0) > old.length / 100) {
      console.error('The font files are out of date. Run node tools/gen-font.mjs.');
      process.exitCode = 1;
    }
  } else {
    writeFileSync(ATLAS, image);
    mkdirSync(dirname(TABLE), { recursive: true });
    writeFileSync(TABLE, blood);
    await page.evaluate(proof, { ...drawn, atlas: image.toString('base64'), cellOf: [...cellOf], k });
    mkdirSync(dirname(PROOF), { recursive: true });
    await page.screenshot({ path: PROOF });
    console.log(`${drawn.glyphs.length} glyphs, ${drawn.kern.length} kerning pairs, atlas ${(image.length / 1024).toFixed(0)} KB`);
  }
} finally {
  await browser.close();
}
