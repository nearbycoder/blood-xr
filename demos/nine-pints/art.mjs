// Paints everything flat in the park, the boards beside the tees, the cracker, the giant's face and the town far
// away, onto one picture beside this file: node demos/nine-pints/art.mjs (needs Chrome). `art.blood` says where
// on it each thing is.
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const font = readFileSync(new URL('../../assets/font/anybody-800.woff2', import.meta.url)).toString('base64');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: Fair; font-weight: 800; font-stretch: 80% 150%; src: url(data:font/woff2;base64,${font}) }</style><p style="font: 800 20px Fair">x`);
await page.evaluate(() => document.fonts.ready);
const url = await page.evaluate(() => {
  const S = 2048;
  const canvas = Object.assign(document.createElement('canvas'), { width: S, height: S });
  const g = canvas.getContext('2d');
  const C = { cream: '#f7e6c1', red: '#c4201f', dark: '#5a0d16', teal: '#128a84', deep: '#0c4a50', gold: '#f2ae2b', ink: '#2a0c14', pink: '#f08a90', plum: '#7a2450', blue: '#2b62b4', bone: '#f3e8cc', green: '#5f9f3e' };
  let seed = 7;
  const rand = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) ^ Math.imul(seed ^ (seed >>> 13), 3266489909)) >>> 0) / 4294967296;

  const rays = (x, y, r, n, a, b) => {
    g.fillStyle = a; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    g.fillStyle = b;
    for (let i = 0; i < n; i++) {
      const u = (i / n) * Math.PI * 2, v = ((i + 0.5) / n) * Math.PI * 2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(u) * r * 1.6, y + Math.sin(u) * r * 1.6); g.lineTo(x + Math.cos(v) * r * 1.6, y + Math.sin(v) * r * 1.6); g.fill();
    }
  };
  /** Brush marks and scuffs over a painted board. */
  const wear = (x, y, w, h, much = 1) => {
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    for (let i = 0; i < w * 0.9 * much; i++) {
      g.strokeStyle = rand() < 0.5 ? 'rgba(255,240,210,.045)' : 'rgba(40,8,10,.05)';
      g.lineWidth = 1 + rand() * 4;
      const a = x + rand() * w, b = y + rand() * h;
      g.beginPath(); g.moveTo(a, b); g.lineTo(a + (rand() - 0.5) * 12, b + 30 + rand() * 120); g.stroke();
    }
    const edge = g.createRadialGradient(x + w / 2, y + h * 0.45, Math.min(w, h) * 0.3, x + w / 2, y + h / 2, Math.hypot(w, h) * 0.56);
    edge.addColorStop(0, 'rgba(60,10,10,0)'); edge.addColorStop(1, 'rgba(60,10,10,.42)');
    g.fillStyle = edge; g.fillRect(x, y, w, h);
    g.restore();
  };
  /** Sign writer's letters: outlined, with a block shadow. */
  const letters = (text, x, y, size, wide, fill, { max = 1e9, stretch = 100, shade = C.ink, deep = 5, line = 7, light = C.cream } = {}) => {
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const set = () => { g.font = `800 ${size}px Fair`; g.fontStretch = stretch < 90 ? 'extra-condensed' : stretch > 120 ? 'extra-expanded' : 'normal'; };
    set();
    while (g.measureText(text).width > max) { size *= 0.96; set(); }
    for (let i = deep; i > 0; i--) { g.strokeStyle = shade; g.lineWidth = line; g.strokeText(text, x + i, y + i); }
    g.strokeStyle = shade; g.lineWidth = line; g.strokeText(text, x, y);
    if (light) { g.strokeStyle = light; g.lineWidth = line * 0.42; g.strokeText(text, x, y); }
    g.fillStyle = fill; g.fillText(text, x, y);
    return size;
  };
  const shape = (fill, draw, line = 5) => { g.beginPath(); draw(); g.fillStyle = fill; g.fill(); if (line) { g.strokeStyle = C.ink; g.lineWidth = line; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke(); } };
  const stroke = (color, width, draw, edge = 5) => {
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (edge) { g.beginPath(); draw(); g.strokeStyle = C.ink; g.lineWidth = width + edge * 2; g.stroke(); }
    g.beginPath(); draw(); g.strokeStyle = color; g.lineWidth = width; g.stroke();
  };
  const oval = (x, y, a, b, t = 0) => g.ellipse(x, y, a, b, t, 0, Math.PI * 2);
  const shine = (x, y, a, b, t = -0.5) => { g.beginPath(); oval(x, y, a, b, t); g.fillStyle = 'rgba(255,245,225,.75)'; g.fill(); };

  // Each organ in a space 200 wide and 200 high, its middle at 0, 0.
  const organs = [
    () => { stroke(C.pink, 26, () => { g.moveTo(-70, -78); for (let i = 0; i < 4; i++) { const y = -60 + i * 38, d = i % 2 ? -1 : 1; g.lineTo(62 * d, y); g.arc(62 * d, y + 19, 19, -Math.PI / 2, Math.PI / 2, d < 0); } g.lineTo(-10, 92); });
      stroke('rgba(255,220,215,.7)', 6, () => { g.moveTo(-60, -66); g.lineTo(56, -66); g.moveTo(-50, 10); g.lineTo(56, 10); }, 0); },
    () => { shape(C.pink, () => { g.moveTo(-20, -98); g.bezierCurveTo(-24, -40, -96, -60, -88, 20); g.bezierCurveTo(-80, 96, 40, 92, 72, 46); g.lineTo(96, 52); g.lineTo(98, 24); g.bezierCurveTo(60, 10, 88, -70, 30, -66); g.bezierCurveTo(12, -64, 8, -80, 8, -98); g.closePath(); });
      shape('#c6da35', () => { g.moveTo(-82, 26); g.bezierCurveTo(-50, 12, -20, 40, 10, 24); g.bezierCurveTo(36, 12, 56, 30, 70, 44); g.bezierCurveTo(40, 88, -72, 90, -82, 26); }, 4);
      g.save(); g.translate(-6, 10); g.rotate(-0.12); shape(C.gold, () => g.rect(-26, -14, 52, 24), 4); g.restore(); shine(-58, -8, 9, 22, 0.4); },
    () => { stroke(C.bone, 15, () => { g.moveTo(0, -92); g.lineTo(0, 92); });
      for (let i = 0; i < 5; i++) { const y = -66 + i * 32, w = 60 + 18 * Math.sin(i * 0.9 + 0.4); for (const d of [-1, 1]) stroke(C.bone, 12, () => { g.moveTo(d * 6, y); g.bezierCurveTo(d * w, y - 22, d * (w + 26), y + 18, d * w * 0.55, y + 30); }, 4); } },
    () => { stroke(C.blue, 24, () => { g.moveTo(-26, -40); g.lineTo(-34, -92); }); stroke(C.red, 28, () => { g.moveTo(14, -40); g.bezierCurveTo(10, -100, 66, -90, 70, -60); });
      shape(C.red, () => { g.moveTo(-10, 96); g.bezierCurveTo(-120, 30, -98, -70, -34, -60); g.bezierCurveTo(-10, -58, 0, -40, 6, -38); g.bezierCurveTo(30, -70, 98, -60, 90, 0); g.bezierCurveTo(84, 50, 30, 80, -10, 96); });
      stroke(C.gold, 6, () => { g.moveTo(6, -36); g.bezierCurveTo(-20, 10, 10, 30, -6, 74); g.moveTo(-6, 10); g.lineTo(-44, 34); }, 0); shine(-60, -20, 12, 26, 0.3); },
    () => { stroke(C.cream, 20, () => { g.moveTo(0, -96); g.lineTo(0, -34); g.moveTo(0, -36); g.lineTo(-34, -6); g.moveTo(0, -36); g.lineTo(34, -6); });
      for (const d of [-1, 1]) { shape(C.pink, () => { g.moveTo(d * 18, -40); g.bezierCurveTo(d * 40, -100, d * 100, -30, d * 94, 70); g.bezierCurveTo(d * 92, 100, d * 60, 90, d * 20, 66); g.bezierCurveTo(d * 28, 30, d * 14, 0, d * 18, -40); }); shine(d * 62, -14, 7, 20, d * -0.3); } },
    () => { shape(C.red, () => { g.moveTo(-96, -8); g.bezierCurveTo(-60, -80, -20, -70, 0, -52); g.bezierCurveTo(20, -70, 60, -80, 96, -8); g.bezierCurveTo(60, 88, -60, 88, -96, -8); });
      shape(C.ink, () => { g.moveTo(-74, -6); g.bezierCurveTo(-40, -44, 40, -44, 74, -6); g.bezierCurveTo(40, 50, -40, 50, -74, -6); }, 0);
      for (let i = 0; i < 6; i++) { shape(i === 4 ? C.gold : '#fffaf0', () => g.roundRect(-60 + i * 20, -30 + Math.abs(i - 2.5) * 4, 19, 26, 4), 3); shape('#fffaf0', () => g.roundRect(-50 + i * 17, 16 - Math.abs(i - 2.5) * 3, 16, 20, 4), 3); } },
    () => { shape('#eaa98a', () => { g.moveTo(-20, 92); g.bezierCurveTo(-80, 40, -86, -90, 6, -94); g.bezierCurveTo(90, -92, 84, 0, 46, 24); g.bezierCurveTo(24, 40, 30, 92, -20, 92); });
      stroke(C.dark, 9, () => { let r = 48; g.moveTo(8 + r, -30); for (let a = 0; a < 15; a += 0.2) { r = 48 - a * 2.9; g.lineTo(8 + r * Math.cos(a), -30 + r * Math.sin(a)); } }, 0); shape(C.gold, () => oval(-22, 74, 9, 9), 4); },
    () => { shape('#fffaf0', () => { g.moveTo(-98, 0); g.bezierCurveTo(-50, -82, 50, -82, 98, 0); g.bezierCurveTo(50, 82, -50, 82, -98, 0); }); shape(C.blue, () => oval(0, 0, 44, 44));
      for (let i = 0; i < 16; i++) stroke('#6fb3e8', 3, () => { const a = (i / 16) * 6.283; g.moveTo(24 * Math.cos(a), 24 * Math.sin(a)); g.lineTo(39 * Math.cos(a), 39 * Math.sin(a)); }, 0);
      shape(C.ink, () => oval(0, 0, 21, 21), 0); shine(-12, -14, 9, 7); for (let i = -3; i < 4; i++) stroke(C.ink, 7, () => { g.moveTo(i * 24, -58 + Math.abs(i) * 8); g.lineTo(i * 31, -86 + Math.abs(i) * 9); }, 0); },
    () => { shape(C.pink, () => { g.moveTo(-20, 74); g.bezierCurveTo(-100, 70, -110, 0, -80, -30); g.bezierCurveTo(-76, -80, -20, -100, 6, -82); g.bezierCurveTo(60, -98, 100, -50, 92, -8); g.bezierCurveTo(104, 40, 60, 80, 20, 66); g.lineTo(14, 96); g.lineTo(-14, 96); g.closePath(); });
      stroke(C.dark, 7, () => { g.moveTo(0, -78); g.bezierCurveTo(-14, -30, 16, 0, 2, 56); for (const d of [-1, 1]) { g.moveTo(d * 24, -58); g.bezierCurveTo(d * 60, -60, d * 30, -20, d * 70, -24); g.moveTo(d * 20, -6); g.bezierCurveTo(d * 60, -14, d * 40, 30, d * 80, 16); g.moveTo(d * 20, 36); g.bezierCurveTo(d * 44, 26, d * 40, 60, d * 62, 48); } }, 0);
      stroke(C.gold, 11, () => { g.moveTo(66, -98); g.lineTo(34, -44); g.lineTo(60, -44); g.lineTo(24, 14); }, 4); },
    () => { shape('#eaa98a', () => { g.moveTo(-44, 92); g.lineTo(-60, 10); g.lineTo(-86, -20); g.arc(-72, -32, 16, 2.4, 5.6); g.lineTo(-40, -8); g.lineTo(-44, -76); g.arc(-31, -78, 13, 3.1, 6.2); g.lineTo(-10, -30); g.lineTo(-8, -86); g.arc(6, -88, 14, 3.1, 6.2); g.lineTo(18, -30); g.lineTo(26, -76); g.arc(39, -74, 13, 3.3, 6.4); g.lineTo(46, -20); g.lineTo(60, -50); g.arc(72, -44, 12, 3.6, 6.8); g.lineTo(58, 40); g.lineTo(40, 92); g.closePath(); }); shape(C.teal, () => oval(2, 28, 34, 30)); shape(C.ink, () => oval(2, 28, 9, 7), 0); },
  ];
  const signs = [
    ['THE LONG', 'GUT', 2, 'In at the mouth, and wait.', C.teal, C.deep], ['STOMACH', 'FERRY', 3, 'It sails when it likes.', C.red, C.dark], ['RIB', 'TICKLER', 2, 'Straight is blocked.', C.plum, '#4d1236'],
    ['TWO', 'VALVES', 3, 'They open on the beat.', C.teal, C.deep], ['DEEP', 'BREATH', 3, 'It leans when it breathes.', C.blue, '#163a78'], ['THE', 'CHATTERER', 3, 'It has to stop for air.', C.teal, C.deep],
    ['THE', 'COCHLEA', 2, 'Up, past the hammer, round.', C.red, C.dark], ['THE BIG', 'BLINK', 3, 'Roll in while it is dark.', C.plum, '#4d1236'], ['BRAIN', 'STORM', 3, 'Only a lit nerve carries.', C.blue, '#163a78'],
    ['', 'PRACTICE', 0, 'Three cups, no score.', C.teal, C.deep],
  ];
  const W = S * 0.2, H = S * 0.265625;
  signs.forEach(([over, name, par, tip, a, b], i) => {
    const x = (i % 5) * W, y = Math.floor(i / 5) * H, m = x + W / 2;
    g.save(); g.beginPath(); g.rect(x, y, W, H); g.clip();
    rays(m, y + H * 0.50, H * 0.62, 18, a, b);
    g.strokeStyle = C.gold; g.lineWidth = 10; g.strokeRect(x + 11, y + 11, W - 22, H - 22);
    g.strokeStyle = C.cream; g.lineWidth = 3; g.strokeRect(x + 21, y + 21, W - 42, H - 42);
    // The number of the hole in a corner, par in the other.
    shape(C.cream, () => oval(m, y + H * 0.50, 122, 122), 6);
    g.strokeStyle = C.gold; g.lineWidth = 7; g.beginPath(); oval(m, y + H * 0.50, 113, 113); g.stroke();
    g.save(); g.translate(m, y + H * 0.50); g.scale(0.94, 0.94); organs[i](); g.restore();
    if (over) letters(over, m, y + 60, 48, 0, C.cream, { max: W - 150, light: null, deep: 4, line: 9 });
    letters(name, m, y + (over ? 112 : 88), 76, 0, C.gold, { max: W - 74, stretch: name.length > 8 ? 80 : 130, deep: 7, line: 12, light: '#fff3cf' });
    if (i < 9) {
      shape(C.red, () => oval(x + 58, y + H * 0.735, 36, 36), 5); letters(String(i + 1), x + 58, y + H * 0.737, 50, 0, C.cream, { light: null, deep: 3, line: 6 });
      shape(C.gold, () => oval(x + W - 60, y + H * 0.735, 38, 38), 5); letters('PAR', x + W - 60, y + H * 0.735 - 14, 19, 0, C.dark, { light: null, deep: 0, line: 0.01 }); letters(String(par), x + W - 60, y + H * 0.735 + 11, 36, 0, C.dark, { light: null, deep: 0, line: 0.01 });
    }
    // The tip on a ribbon.
    const ry = y + H - 78;
    shape(C.dark, () => { g.moveTo(x + 24, ry + 12); g.lineTo(x + 66, ry + 12); g.lineTo(x + 66, ry + 52); g.lineTo(x + 24, ry + 52); g.lineTo(x + 38, ry + 32); }, 3);
    shape(C.dark, () => { g.moveTo(x + W - 24, ry + 12); g.lineTo(x + W - 66, ry + 12); g.lineTo(x + W - 66, ry + 52); g.lineTo(x + W - 24, ry + 52); g.lineTo(x + W - 38, ry + 32); }, 3);
    shape(C.cream, () => { g.moveTo(x + 46, ry + 4); g.quadraticCurveTo(m, ry - 10, x + W - 46, ry + 4); g.lineTo(x + W - 46, ry + 42); g.quadraticCurveTo(m, ry + 30, x + 46, ry + 42); g.closePath(); }, 4);
    letters(tip, m, ry + 19, 25, 0, C.dark, { max: W - 116, stretch: 80, light: null, deep: 0, line: 0.01 });
    g.restore();
    wear(x, y, W, H);
  });

  const box = (u, v, r, b) => [u * S, v * S, (r - u) * S, (b - v) * S];
  const inside = ([x, y, w, h], draw) => { g.save(); g.beginPath(); g.rect(x - 2, y - 2, w + 4, h + 4); g.clip(); draw(x, y, w, h); g.restore(); };
  // Every paint of `paint.blood` in a patch of its own, so that small things and far ones can share one material. The
  // light climbs only through the middle quarter, dark below and full above: whatever is far away is read from a much
  // smaller copy of this picture, in which a longer climb or a narrower patch would mix with the paints beside it.
  const paints = ['#f6e3bd', '#c81e22', '#0f8f8a', '#f0a81e', '#e2626f', '#a41b24', '#6f1f41', '#ead6aa', '#eebb58', '#9f6f43', '#faf5e8', '#1a0a0e', '#e2a086', '#c587c0', '#1b8f84', '#147067', '#65a740', '#4d8b31', '#e3eeec', '#c3d8dc', '#ffffff', '#2a62b8', '#d19b65', '#af5239'];
  const light = (hex, u) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * u); return `rgb(${c.map((v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))).join(' ')})`; };
  inside(box(0.0010, 0.54, 0.249, 0.788), (x, y, w, h) => {
    const [pw, ph] = [w / 6, h / 4];
    paints.forEach((hex, i) => { for (let k = 0; k < Math.ceil(ph) + 2; k++) { g.fillStyle = light(hex, Math.min(Math.max(0.5 - ((k + 0.5) / ph - 0.5) * 4, 0), 1)); g.fillRect(x + (i % 6) * pw - 0.5, y + Math.floor(i / 6) * ph + k, pw + 1, 1.5); } });
    // The rest of the picture is the same as before there were paints here.
    for (let i = 0; i < Math.ceil(w * 0.9); i++) for (let k = 0; k < 6; k++) rand();
  });
  inside(box(0.255, 0.54, 0.503, 0.788), (x, y, w, h) => {
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? C.cream : C.red; g.fillRect(x + (i * w) / 8 - 1, y - 2, w / 8 + 2, h + 4); }
    const fall = g.createLinearGradient(0, y, 0, y + h); fall.addColorStop(0, 'rgba(255,240,200,.22)'); fall.addColorStop(1, 'rgba(50,5,20,.45)'); g.fillStyle = fall; g.fillRect(x, y, w, h);
    for (let i = 0; i <= 16; i++) { g.fillStyle = `rgba(60,5,15,${i % 2 ? 0.12 : 0})`; g.fillRect(x + (i * w) / 16, y, w / 40, h); }
  });
  inside(box(0.5088, 0.54, 0.632, 0.663), (x, y, w, h) => {
    const bake = g.createRadialGradient(x + w / 2, y + h / 2, 20, x + w / 2, y + h / 2, w * 0.7); bake.addColorStop(0, '#f1c777'); bake.addColorStop(1, '#c98434'); g.fillStyle = bake; g.fillRect(x, y, w, h);
    for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(${rand() < 0.5 ? '120,60,10' : '255,236,180'},.13)`; g.beginPath(); oval(x + rand() * w, y + rand() * h, 2 + rand() * 6, 2 + rand() * 5); g.fill(); }
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { g.fillStyle = '#8a5118'; g.beginPath(); oval(x + ((i + 0.5) * w) / 5, y + ((j + 0.5) * h) / 5, 7, 7); g.fill(); g.fillStyle = 'rgba(255,235,180,.5)'; g.beginPath(); oval(x + ((i + 0.5) * w) / 5 + 2, y + ((j + 0.5) * h) / 5 + 4, 5, 3); g.fill(); }
  });
  inside(box(0.64, 0.54, 0.76, 0.663), (x, y, w, h) => {
    // The gauge on the giant's chest.
    g.fillStyle = C.cream; g.fillRect(x, y, w, h);
    g.fillStyle = C.ink; for (let i = 0; i <= 9; i++) { const v = y + h * (0.94 - i * 0.0978); g.fillRect(x + w * 0.08, v - 3, w * (i % 3 ? 0.22 : 0.36), 6); }
    for (let i = 3; i <= 9; i += 3) letters(String(i), x + w * 0.68, y + h * (0.94 - i * 0.0978) + (i === 9 ? 14 : 0), 54, 0, C.red, { light: null, deep: 2, line: 5 });
    letters('PINTS', x + w * 0.68, y + h * 0.90, 34, 0, C.dark, { max: w * 0.56, light: null, deep: 0, line: 0.01 });
    wear(x, y, w, h, 0.5);
  });
  inside(box(0.768, 0.54, 0.997, 0.663), (x, y, w, h) => {
    rays(x + w / 2, y + h, w * 0.8, 22, C.gold, '#e58a1c');
    letters('ONE MORE ROUND', x + w / 2, y + h * 0.36, 60, 0, C.red, { max: w * 0.9, stretch: 100, deep: 5, line: 10 });
    letters('AND HE WAKES UP', x + w / 2, y + h * 0.70, 46, 0, C.cream, { max: w * 0.86, light: null, deep: 5, line: 10 });
    wear(x, y, w, h, 0.6);
  });
  inside(box(0.5088, 0.669, 0.997, 0.785), (x, y, w, h) => {
    // A panel of the fence, which repeats every quarter of the picture.
    for (let i = 0; i < 4; i++) {
      const a = x + (i * w) / 4, m = a + w / 8;
      g.fillStyle = i % 2 ? C.teal : C.red; g.fillRect(a - 1, y - 2, w / 4 + 2, h + 4);
      g.fillStyle = i % 2 ? C.deep : C.dark; g.fillRect(a, y + h * 0.86, w / 4, h * 0.2);
      g.save(); g.beginPath(); g.moveTo(m, y + h * 0.10); g.lineTo(m + w * 0.105, y + h * 0.48); g.lineTo(m, y + h * 0.86); g.lineTo(m - w * 0.105, y + h * 0.48); g.closePath(); g.fillStyle = C.cream; g.fill(); g.lineWidth = 7; g.strokeStyle = C.gold; g.stroke(); g.clip();
      g.translate(m, y + h * 0.48); g.scale(0.46, 0.46); organs[[3, 8, 6, 5][i]](); g.restore();
      g.fillStyle = C.gold; g.fillRect(a, y, w / 4, h * 0.05); g.fillRect(a, y + h * 0.88, w / 4, h * 0.03);
    }
    wear(x, y, w, h, 0.5);
  });
  // The town and the rest of the fair at dusk. It meets itself at both ends.
  {
    const y0 = 0.794 * S, base = 0.999 * S, h = base - y0;
    g.clearRect(0, y0 - 2, S, S);
    const back = (step, low, high, color) => {
      g.fillStyle = color; g.beginPath(); g.moveTo(0, base);
      for (let x = 0; x <= S; x += 4) { const t = (x / S) * Math.PI * 2; g.lineTo(x, base - h * (low + (high - low) * (0.5 + 0.25 * Math.sin(t * step) + 0.25 * Math.sin(t * (step * 2 + 1) + 1.7)))); }
      g.lineTo(S, base); g.fill();
    };
    back(3, 0.20, 0.52, '#b4607a'); back(5, 0.12, 0.36, '#7d3d68');
    const night = '#43224f', lit = ['#ffd27a', '#ff9a4a', '#fff0c0'];
    const lamp = (x, y, r, c = lit[Math.floor(rand() * 3)]) => { const s = g.createRadialGradient(x, y, 0, x, y, r * 4); s.addColorStop(0, c); s.addColorStop(0.25, c); s.addColorStop(1, 'rgba(255,160,80,0)'); g.fillStyle = s; g.beginPath(); g.arc(x, y, r * 4, 0, 7); g.fill(); };
    const tent = (x, w, t) => { g.fillStyle = night; g.beginPath(); g.moveTo(x - w, base); g.lineTo(x - w, base - t * 0.45); g.quadraticCurveTo(x - w * 0.2, base - t * 0.62, x, base - t); g.quadraticCurveTo(x + w * 0.2, base - t * 0.62, x + w, base - t * 0.45); g.lineTo(x + w, base); g.fill(); g.fillRect(x - 1.5, base - t - 24, 3, 26); g.fillStyle = '#c4405a'; g.beginPath(); g.moveTo(x, base - t - 24); g.lineTo(x + 22, base - t - 17); g.lineTo(x, base - t - 10); g.fill(); for (let i = 0; i <= 8; i++) lamp(x - w + (i * w) / 4, base - t * 0.45 - 3, 2.2); };
    tent(180, 90, 150); tent(330, 60, 105); tent(1180, 110, 170); tent(1700, 80, 130); tent(1840, 52, 96);
    // The big wheel.
    const wx = 720, wy = base - h * 0.52, wr = h * 0.42;
    g.strokeStyle = night; g.lineWidth = 7; g.beginPath(); g.arc(wx, wy, wr, 0, 7); g.stroke(); g.lineWidth = 3; g.beginPath(); g.arc(wx, wy, wr * 0.8, 0, 7); g.stroke();
    for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.2832; g.beginPath(); g.moveTo(wx, wy); g.lineTo(wx + wr * Math.cos(a), wy + wr * Math.sin(a)); g.stroke(); g.fillStyle = i % 2 ? '#c4405a' : '#2c8f93'; g.beginPath(); g.arc(wx + wr * Math.cos(a), wy + wr * Math.sin(a) + 12, 11, 0, 7); g.fill(); lamp(wx + wr * Math.cos(a), wy + wr * Math.sin(a), 3); }
    g.lineWidth = 10; g.beginPath(); g.moveTo(wx - 80, base); g.lineTo(wx, wy); g.lineTo(wx + 80, base); g.stroke();
    // A helter skelter, a coaster and trees.
    g.fillStyle = night; g.beginPath(); g.moveTo(1420, base); g.lineTo(1440, base - 250); g.lineTo(1470, base - 300); g.lineTo(1500, base - 250); g.lineTo(1520, base); g.fill();
    g.strokeStyle = '#c4405a'; g.lineWidth = 9; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(1424 + i * 3, base - 30 - i * 45); g.quadraticCurveTo(1470, base - 14 - i * 45, 1518 - i * 3, base - 52 - i * 45); g.stroke(); lamp(1470, base - 28 - i * 45, 2.4); }
    g.strokeStyle = night; g.lineWidth = 6; g.beginPath(); for (let x = 860; x <= 1080; x += 5) g.lineTo(x, base - 70 - 60 * Math.sin((x - 860) / 34) * Math.sin(((x - 860) / 220) * Math.PI)); g.stroke(); g.lineWidth = 2.5; for (let x = 865; x < 1080; x += 14) { g.beginPath(); g.moveTo(x, base); g.lineTo(x, base - 70 - 60 * Math.sin((x - 860) / 34) * Math.sin(((x - 860) / 220) * Math.PI)); g.stroke(); }
    for (let i = 0; i < 46; i++) { const x = ((i + rand() * 0.8) / 46) * S, r = 18 + rand() * 26; g.fillStyle = '#331a42'; for (const d of [-S, 0, S]) { g.beginPath(); g.arc(x + d, base - r * 0.4, r, 0, 7); g.fill(); } }
    for (let i = 0; i < 40; i++) lamp(rand() * S, base - 14 - rand() * 34, 1.8);
  }
  return canvas.toDataURL('image/webp', 0.86);
});
await browser.close();
const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
writeFileSync(new URL('./art.webp', import.meta.url), bytes);
console.log('art.webp', bytes.length);
