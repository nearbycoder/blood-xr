// The page is wet. This says where: which words are liquid, what drips, what the pointer does to it,
// and how scrolling carries you in through a letter and along an artery.
//
// Without WebGL2 none of it happens and the page is an ordinary one.
import { Blood } from './blood/blood.js';
import { Cells } from './blood/cells.js';
import { Drips } from './blood/drips.js';
import { measureType } from './blood/type.js';
import { Heart } from './heart.js';
import { Gallery, Stage, still } from './worlds.js';

const root = document.documentElement;
const $ = (q, from = document) => from.querySelector(q);
const all = (q, from = document) => [...from.querySelectorAll(q)];
const clamp = (x, low = 0, high = 1) => Math.max(low, Math.min(high, x));
const ease = (x) => x * x * (3 - 2 * x);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** What each step down gives up: pixels per CSS pixel, film steps a frame, cells. */
const TIERS = [[1.75, 2, 110], [1.35, 2, 90], [1, 2, 70], [0.8, 1, 46], [0.6, 1, 24]];
/** Frames longer than this, on average, cost a step down. */
const SLOW = 19.5;
/** And if they are still longer than this at the last step, the page goes without. */
const HOPELESS = 34;

class Skin {
  heart = new Heart();
  drips = new Drips();
  #blood; #over; #tier; #cells = new Cells(TIERS[0][2]);
  #words = []; #solids = []; #edges = []; #buttons = []; #pools = []; #rims = []; #bands = []; #rocks = [];
  #pointer = { x: -999, y: -999, vx: 0, vy: 0, here: false, down: false, wet: true };
  #bead = { x: -99, y: -99, vx: 0, vy: 0, r: 0 };
  #w = 0; #h = 0; #scroll = 0; #hurry = 0; #last = 0; #times = []; #calm = 0; #sheet = null; #shut = 0; #blink = 6; #due = true; #checked = 0;
  #dive = $('.dive'); #pin = $('.pin');

  constructor(blood, stage) {
    this.#blood = blood;
    const over = Object.assign(document.createElement('canvas'), { className: 'blood over', ariaHidden: 'true' });
    document.body.append(over);
    this.#over = over.getContext('2d');
    this.stage = stage;
    // Phones start lower, and a headset's browser lower still: it draws the page twice.
    this.#tier = /OculusBrowser|Quest|Android XR/.test(navigator.userAgent) ? 3 : root.classList.contains('touch') ? 1 : 0;
    root.classList.add('wet');
  }

  async begin() {
    await document.fonts.load('800 100px Anybody').catch(() => {});
    this.#fit();
    for (const e of all('[data-wet]')) this.#words.push({ e, type: null, formed: 0, eyes: [] });
    this.#measure();
    this.#hang();
    const again = new ResizeObserver(() => { this.#fit(); this.#measure(); this.#stir(); });
    again.observe(document.body);
    again.observe(root);
    addEventListener('resize', () => { this.#fit(); this.#measure(); this.#stir(); });
    addEventListener('swap', () => { this.#measure(); this.#stir(); });
    document.addEventListener('visibilitychange', () => { this.#last = 0; });
    this.#listen();
    if (still.matches) this.#rest();
    still.addEventListener('change', () => (still.matches ? this.#rest() : this.#stir()));
    requestAnimationFrame(this.#frame);
  }

  // ── Where things are ──

  #fit() {
    const w = root.clientWidth, h = innerHeight;
    const [density, steps] = TIERS[this.#tier];
    // A phone's address bar comes and goes. A little less height isn't worth starting over for.
    if (w === this.#w && Math.abs(h - this.#h) < 90 && this.#blood.density === Math.min(density, devicePixelRatio)) return;
    if (w !== this.#w) for (const word of this.#words) this.#dry(word);
    this.#w = w;
    this.#h = h;
    this.#blood.steps = steps;
    this.#blood.resize(w, h, Math.min(density, devicePixelRatio));
  }

  #dry(word) {
    if (word.type) this.#blood.forget(word.type);
    word.type = null;
  }

  /** Reads the layout once, so that frames don't have to. Places are from the top of the page. */
  #measure() {
    const y0 = scrollY;
    const box = (e, grow = 0) => {
      const r = e.getBoundingClientRect();
      return { x: r.x - grow, y: r.y + y0 - grow, w: r.width + grow * 2, h: r.height + grow * 2, e };
    };
    const seen = (e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed';
    for (const word of this.#words) {
      word.pinned = Boolean(this.#pin?.contains(word.e));
      const r = word.e.getBoundingClientRect();
      const from = word.pinned ? this.#pin.getBoundingClientRect().top : -y0;
      Object.assign(word, { x: r.x, y: r.y - from, w: r.width, h: r.height });
    }
    const pinned = (e) => Boolean(this.#pin?.contains(e));
    this.#solids = all('main p, main ul, main ol, main dl, main table, main pre, main h2:not([data-wet]), main h3, footer p, footer > a').filter((e) => seen(e) && !e.closest('[data-pool]')).map((e) => {
      const b = { ...box(e, 10), r: 14, pinned: pinned(e) };
      if (b.pinned) b.y -= this.#pin.getBoundingClientRect().top + y0;
      return b;
    });
    this.#buttons = all('.go').filter(seen).map((e) => {
      const b = { ...box(e), pinned: pinned(e), full: this.#buttons.find((o) => o.e === e)?.full ?? (e.matches('.thin') ? 0 : 1) };
      if (b.pinned) b.y -= this.#pin.getBoundingClientRect().top + y0;
      return b;
    });
    this.#pools = all('[data-pool]').filter(seen).map((e, i) => ({ ...box(e), seed: i * 3.1 }));
    this.#rims = all('.chamber').filter(seen).map((e, i) => ({ ...box(e), seed: i * 1.7 + 0.4 }));
    this.#rocks = this.#rims.concat(all('.dark .about, .dark h2, .dark p, .dark .vein').filter(seen).map((e) => box(e)));
    this.#edges = [];
    this.#bands = [];
    // With no world to swim through, the page has cells of its own.
    if (this.#dive && !this.stage) this.#bands.push({ top: this.#dive.offsetTop, bottom: this.#dive.offsetTop + this.#dive.offsetHeight });
    for (const e of all('.dark')) {
      const b = box(e);
      const joins = all('.dark').some((o) => o !== e && Math.abs(o.getBoundingClientRect().bottom + y0 - b.y) < 2);
      if (b.y > 10 && !joins) this.#edges.push({ y: b.y, way: 1, seed: b.y % 7 });
      if (b.y + b.h < root.scrollHeight - 10 && !e.nextElementSibling?.matches('.dark') && e.nextElementSibling) this.#edges.push({ y: b.y + b.h, way: -1, seed: b.y % 5 + 2 });
      if (e.dataset.cells !== undefined) this.#bands.push({ top: b.y, bottom: b.y + b.h });
    }
  }

  /** Makes a word liquid when it is about to be seen. One a frame, since each takes a moment. */
  #wet() {
    for (const word of this.#words) {
      if (word.type) continue;
      const y = this.#place(word).y;
      if (y > this.#h * 1.5 || y + word.h < -this.#h * 0.5) continue;
      const measured = measureType(word.e, { eyesOpen: word.e.dataset.eyes !== undefined });
      word.type = this.#blood.type(measured);
      word.eyes = measured.holes.filter((hole) => hole.letter === 'o').slice(0, 2);
      return;
    }
  }

  #place(thing) {
    if (!thing.pinned) return { x: thing.x, y: thing.y - this.#scroll };
    return { x: thing.x, y: thing.y + this.#pinTop() };
  }

  #pinTop() { return Math.min(0, this.#dive.offsetTop + this.#dive.offsetHeight - this.#h - this.#scroll); }

  /** How far below a point there is nothing to read. */
  #room(x, y) {
    let room = this.#h + 200 - y;
    for (const s of this.#solids) {
      if (x < s.x - 14 || x > s.x + s.w + 14) continue;
      const top = this.#place(s).y;
      if (top + s.h > y) room = Math.min(room, Math.max(0, top - y - 12));
    }
    return room;
  }

  // ── What hangs and drips ──

  #hang() {
    for (const word of this.#words) {
      const many = word.e.dataset.wet ? Number(word.e.dataset.wet) : 5;
      for (let i = 0; i < many; i++) {
        const part = (i + 0.2 + Math.random() * 0.6) / many;
        const at = () => {
          if (!word.type || word.formed < 0.95) return null;
          const foot = word.type.feet[Math.floor(part * word.type.feet.length)];
          const { x, y } = this.#place(word);
          const [px, py, scale] = this.#zoomed(word, x + foot[0], y + foot[1] - 3);
          return scale > 6 ? null : [px, py, scale];
        };
        this.drips.add({ at, size: Math.min(15, 5 + word.w / 160) * (0.6 + Math.random() * 0.7), room: () => { const p = at(); return p ? this.#room(p[0], p[1]) : 0; }, wait: 0.6 + Math.random() * 4 });
      }
    }
    for (let i = 0; i < 9; i++) {
      const part = (i + 0.15 + Math.random() * 0.7) / 9;
      // From the header's own edge, short.
      this.drips.add({ at: () => [part * this.#w, HEADER - 12], size: 5 + Math.random() * 5, room: () => Math.min(90, this.#room(part * this.#w, HEADER)), wait: Math.random() * 14 });
    }
    for (let i = 0; i < 22; i++) {
      const part = (i + 0.1 + Math.random() * 0.8) / 22;
      const at = () => {
        const edge = this.#edges.find((e) => e.way < 0 && Math.abs(e.y - this.#scroll - this.#h / 2) < this.#h);
        return edge ? [part * this.#w, edge.y - this.#scroll + 22] : null;
      };
      this.drips.add({ at, size: 8 + Math.random() * 13, room: () => { const p = at(); return p ? this.#room(p[0], p[1]) : 0; }, wait: Math.random() * 3 });
    }
  }

  /** Blood that falls from something pressed. */
  spill(x, y, wide, many) {
    if (still.matches || this.off) return;
    const scroll = this.#scroll;
    for (let i = 0; i < many; i++) {
      const dx = (Math.random() - 0.5) * wide;
      this.drips.add({ at: () => [x + dx, y - (this.#scroll - scroll)], size: 5 + Math.random() * 8, room: () => this.#h, wait: Math.random() * 0.25, falls: true });
    }
    this.#blood.knock(x, y, 60, 1.6);
  }

  // ── What the visitor does ──

  #listen() {
    const p = this.#pointer;
    const read = 'a, button, input, pre, code, p, h2, h3, li, table, blood-xr, dl';
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' && !p.down) return;
      p.x = e.clientX;
      p.y = e.clientY;
      p.here = true;
      p.wet = !e.target.closest?.('.chamber, pre');
      const go = e.target.closest?.('a, button');
      p.over = go ? 1 : 0;
      this.#stir();
    }, { passive: true });
    document.addEventListener('pointerleave', () => { p.here = false; });
    addEventListener('pointerdown', (e) => {
      p.x = e.clientX;
      p.y = e.clientY;
      p.touch = e.pointerType === 'touch';
      p.down = !e.target.closest?.(read) || (this.#deep === 0 && Boolean(e.target.closest?.('[data-stage]')));
      p.here = true;
      const go = e.target.closest?.('.go');
      if (go) {
        const r = go.getBoundingClientRect();
        this.spill(e.clientX, r.bottom - 5, Math.min(120, r.width * 0.7), 5);
      } else if (p.down) this.#blood.knock(e.clientX, e.clientY, 46, 1.4);
    }, { passive: true });
    for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { p.down = false; if (p.touch) p.here = false; });

    let typed = '';
    addEventListener('keydown', (e) => {
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey) return;
      typed = (typed + e.key.toLowerCase()).slice(-5);
      if (typed === 'blood') this.cover(this.#w / 2, 0, () => wait(500));
    });
  }

  /**
   * A sheet of blood spreads from a point until it covers the window. `change` runs behind it, and
   * then it runs off the bottom.
   */
  async cover(x, y, change) {
    if (still.matches || this.#sheet || this.off) return change();
    this.#over.canvas.classList.add('on');
    const sheet = this.#sheet = { x, y, grow: 0, fall: 0, seed: Math.random() * 40, state: 'grow' };
    this.#stir();
    await new Promise((done) => { sheet.covered = done; });
    try { await change(); } finally {
      sheet.state = 'fall';
      this.#stir();
      await new Promise((done) => { sheet.gone = done; });
      this.#sheet = null;
      this.#over.canvas.classList.remove('on');
    }
  }

  // ── Frames ──

  /** Nothing moves for someone who asked for that. It is drawn once, as if it had been running. */
  #rest() {
    for (const word of this.#words) word.formed = 1;
    this.#shut = 0;
    this.heart.beat = 0;
    for (let i = 0; i < this.#words.length; i++) this.#wet();
    this.drips.settle();
    this.#stir();
  }

  #stir() { this.#due = true; }

  #frame = (now) => {
    if (this.off) return;
    requestAnimationFrame(this.#frame);
    const inside = root.classList.contains('inside') && !this.#sheet;
    this.#blood.canvas.hidden = root.classList.contains('inside');
    if (document.hidden || inside || this.stage?.inHeadset || this.asleep) { this.#last = 0; return; }
    const scroll = scrollY, slid = scroll - this.#scroll;
    if (still.matches && !this.#due && !slid) return;
    this.#due = false;
    const gap = this.#last ? now - this.#last : 16.7;
    this.#last = now;
    const dt = still.matches ? 0 : Math.min(0.05, gap / 1000);
    this.#scroll = scroll;
    this.#judge(gap);
    if (this.off) return;
    // Pictures and typefaces arrive when they like, and not every shift changes the page's size.
    if (now > this.#checked + 700) { this.#checked = now; this.#measure(); }
    this.#wet();

    const speed = dt ? Math.abs(slid) / dt : 0;
    this.#hurry += (clamp(speed / 3200) - this.#hurry) * (1 - Math.exp(-dt * 3));
    if (dt) this.heart.tick(dt, this.#hurry);
    const { beat } = this.heart;
    root.style.setProperty('--beat', beat.toFixed(3));
    if (this.#sheet) this.#sheetOver(dt);
    // Behind an open world there is nothing of the page to draw.
    if (!root.classList.contains('inside')) this.#draw(dt, slid, beat);
  };

  /** Steps down when frames take too long. It doesn't step back up, or it would swing between two. */
  #judge(gap) {
    // Longer than that isn't slowness: the tab was away.
    if (still.matches || gap > 3000) return;
    this.#times.push(gap);
    const { length } = this.#times;
    if (length < 50 && (length < 4 || this.#times.reduce((a, b) => a + b) < 1500)) return;
    // A few hitches while something loads don't count.
    const usual = this.#times.sort((a, b) => a - b).slice(0, Math.ceil(length * 0.9));
    const mean = usual.reduce((a, b) => a + b) / usual.length;
    this.#times = [];
    this.pace = mean;
    if (mean < SLOW) return;
    if (this.#tier < TIERS.length - 1) this.#tier = Math.min(TIERS.length - 1, this.#tier + (mean > HOPELESS ? 2 : 1));
    else if (mean > HOPELESS) return this.#dryUp();
    this.#fit();
  }

  /** This machine can't. An ordinary page that scrolls well beats a wet one that doesn't. */
  #dryUp() {
    this.off = true;
    root.classList.remove('wet', 'deep');
    root.classList.add('dry');
    this.#blood.canvas.remove();
    for (const e of all('.go.full')) e.classList.remove('full');
    // Worlds then wait for a press, and leave their pictures up until they get one.
    root.classList.add('tired');
    this.stage?.stop();
    gallery.look();
  }

  /** The dive: 0 while the page is whole, 1 once you are through the letter. */
  get #deep() { return this.#dive ? clamp(this.#scroll / (this.#h * 0.95)) : 1; }

  /** Where a point of a pinned word is once you have come nearer to its eye. */
  #zoomed(word, x, y) {
    const eye = word.pinned && word.eyes[1];
    if (!eye) return [x, y, 1];
    const { x: wx, y: wy } = this.#place(word);
    const need = Math.hypot(this.#w, this.#h) / Math.min(eye.w, eye.h) * 1.15;
    const t = this.#deep, scale = Math.exp(Math.log(need) * ease(t) ** 1.25);
    const cx = wx + eye.x, cy = wy + eye.y, to = ease(clamp(t * 1.7));
    return [cx + (x - cx) * scale + (this.#w / 2 - cx) * to, cy + (y - cy) * scale + (this.#h / 2 - cy) * to, scale];
  }

  /** The sheet goes over the words, so it is drawn by itself and kept on a canvas above them. */
  #sheetOver(dt) {
    const s = this.#sheet, { canvas } = this.#over, from = this.#blood.canvas;
    if (canvas.width !== from.width || canvas.height !== from.height) Object.assign(canvas, { width: from.width, height: from.height });
    if (s.state === 'grow') {
      s.grow = Math.min(1, s.grow + dt / 0.62);
      if (s.grow === 1) { s.state = 'held'; s.covered(); }
    } else if (s.state === 'fall') {
      s.fall = Math.min(1, s.fall + dt / 1.35);
      if (s.fall === 1) s.gone();
    }
    this.#blood.sheet = 0;
    this.#blood.draw({ shapes: [{ kind: 'sheet', x: s.grow ** 1.3 * 1.15, y: s.fall ** 1.6, a: s.x, b: s.y, seed: s.seed }], dt, run: false });
    this.#over.clearRect(0, 0, canvas.width, canvas.height);
    this.#over.drawImage(from, 0, 0);
  }

  #draw(dt, slid, beat) {
    const w = this.#w, h = this.#h, blood = this.#blood, p = this.#pointer, deep = this.#deep;
    const near = (y, tall) => y < h + 60 && y + tall > -60;

    // The artery, and what of the page is still in front of it.
    if (this.#dive) {
      const long = this.#dive.offsetHeight - h;
      const along = clamp((this.#scroll - h * 0.5) / (long - h * 0.5));
      this.#pin.style.setProperty('--deep', deep.toFixed(3));
      this.stage?.travel(along, still.matches ? 9 : dt);
      root.classList.toggle('deep', deep > 0.35 && this.#scroll < long + h - HEADER);
    }
    blood.sheet = this.#dive ? (deep < 1 ? 1 : 0) : 0;

    const words = [];
    for (const word of this.#words) {
      const { x, y } = this.#place(word);
      if (!word.type || !near(y, word.h) || (word.pinned && deep >= 1)) continue;
      if (word.formed < 1 && y < h * 0.86) word.formed = Math.min(1, word.formed + dt / 1.5);
      const [zx, zy, scale] = this.#zoomed(word, x, y);
      words.push({ type: word.type, x: zx, y: zy, scale, formed: word.formed, swell: beat * 0.09, shut: ease(this.#shut), eyes: word.eyes });
    }
    // The two o's are eyes, and eyes blink.
    this.#blink -= dt;
    if (this.#blink < 0 && deep === 0) {
      const t = -this.#blink / 0.34;
      this.#shut = t < 0.4 ? t / 0.4 : clamp(1 - (t - 0.4) / 0.6);
      if (t > 1) this.#blink = Math.random() < 0.2 ? 0.12 : 4 + Math.random() * 7;
    } else this.#shut = 0;

    const shapes = [], edges = [];
    shapes.push({ kind: 'lip', x: 0, y: HEADER, w, h: HEADER + 40, a: -1, seed: 0.3, bevel: 26 });
    for (const e of this.#edges) {
      const y = e.y - this.#scroll;
      if (y < -260 || y > h + 160) continue;
      // The lip always reaches past where the page's own dark stops, which is a straight line.
      shapes.push({ kind: 'lip', x: 0, y: y - e.way * 40, w, h: 270, a: e.way, seed: e.seed, bevel: 30 });
      edges.push({ y: y + e.way * 50, way: e.way, long: 110 });
    }
    for (const b of this.#pools) {
      const { y } = this.#place(b);
      if (near(y - 60, b.h + 120)) shapes.push({ kind: 'pool', x: b.x - 26, y: y - 22, w: b.w + 52, h: b.h + 44, a: 46, b: 62, seed: b.seed, bevel: 24, reach: 60 });
    }
    for (const b of this.#rims) {
      const { y } = this.#place(b);
      if (near(y - 60, b.h + 120)) shapes.push({ kind: 'frame', x: b.x, y, w: b.w, h: b.h, a: Math.min(60, b.h * 0.14), b: 12, seed: b.seed, bevel: 17, reach: 60 });
    }
    for (const b of this.#buttons) {
      const { x, y } = this.#place(b);
      if (!near(y, b.h) || (b.pinned && deep > 0.4)) continue;
      const over = b.e.matches(':hover, :focus-visible') ? 1 : 0;
      const want = b.e.matches('.thin') ? over : 1;
      b.full += (want - b.full) * (still.matches ? 1 : 1 - Math.exp(-dt * (want > b.full ? 7 : 4)));
      b.e.classList.toggle('full', b.full > 0.45);
      if (b.full > 0.02) shapes.push({ kind: 'vessel', x: x - over * 3, y: y - over * 2, w: b.w + over * 6, h: b.h + over * 4, a: 99, b: b.full > 0.985 ? 1 : b.full, seed: b.x, bevel: Math.min(13, b.h / 2), reach: 8, beat: beat * 1.6 });
    }

    // A bead that follows the pointer, stretched by its own speed.
    const d = this.#bead;
    if (dt) {
      const pull = 210, drag = 19;
      d.vx += ((p.x - d.x) * pull - d.vx * drag) * dt;
      d.vy += ((p.y - d.y) * pull - d.vy * drag) * dt;
      if (Math.hypot(p.x - d.x, p.y - d.y) > 700) Object.assign(d, { x: p.x, y: p.y, vx: 0, vy: 0 });
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.r += ((p.here && !p.touch && p.wet ? 8 + 5 * (p.over ?? 0) : 0) - d.r) * (1 - Math.exp(-dt * 10));
      p.vx += ((p.x - (p.ox ?? p.x)) / dt - p.vx) * 0.4;
      p.vy += ((p.y - (p.oy ?? p.y)) / dt - p.vy) * 0.4;
      if (p.wet && p.here) blood.stir(p.x, p.y, p.x - (p.ox ?? p.x), p.y - (p.oy ?? p.y), 36, p.down ? 0 : 0.015);
      if (p.down && (deep === 0 || deep === 1)) blood.pour(p.x + (Math.random() - 0.5) * 8, p.y + (Math.random() - 0.5) * 8, 13, 0.16);
      p.ox = p.x;
      p.oy = p.y;
    }
    if (d.r > 1) shapes.push({ kind: 'droplet', x: d.x - 20, y: d.y - 20, w: 40, h: 40, a: clamp(d.vx / 900, -1.4, 1.4), b: clamp(d.vy / 900, -1.4, 1.4), bevel: d.r, reach: 40 });


    this.drips.tick(dt, beat * (1 + 2 * this.#hurry));
    const bands = this.#bands.map((b) => ({ top: b.top - this.#scroll, bottom: b.bottom - this.#scroll })).filter((b) => b.top < h && b.bottom > 0);
    let cells = [];
    if (bands.length) {
      const rocks = this.#rocks.map((b) => ({ ...b, y: b.y - this.#scroll })).filter((b) => near(b.y, b.h));
      this.#cells.tick(dt, { w, h, beat, pointer: p, slid, rocks });
      cells = this.#cells.list(bands, this.#rims.map((b) => ({ ...b, y: b.y - this.#scroll }))).slice(-TIERS[this.#tier][2]);
    }

    if (!this.#dive || deep >= 1) blood.scroll(slid);
    blood.dry = deep > 0 && deep < 1 ? 0.04 : 0.0011;
    blood.beat = beat;
    blood.light = [((p.x < 0 ? w / 2 : p.x) / w - 0.5) * 1.1, ((p.y < 0 ? h / 2 : p.y) / h - 0.5) * 0.9];
    const solids = this.#solids.map((b) => ({ ...b, ...this.#place(b) })).filter((b) => near(b.y, b.h) && !(b.pinned && deep > 0.3));
    blood.draw({ words, shapes, drips: this.drips.list(), cells, edges, solids, dt, run: dt > 0 });
  }
}

/** Where the blood at the top of the window ends. */
const HEADER = 66;

const stageBox = $('[data-stage]');
const stage = stageBox && new Stage(stageBox);
const canvas = Object.assign(document.createElement('canvas'), { className: 'blood', ariaHidden: 'true' });
document.body.prepend(canvas);
const blood = Blood.create(canvas);
const skin = blood ? new Skin(blood, stage) : null;
if (!skin) {
  canvas.remove();
  root.classList.add('dry');
}
const gallery = new Gallery(all('.world'), { stage, cover: (x, y, change) => (skin ? skin.cover(x, y, change) : change()) });
if (new URLSearchParams(location.search).has('watch')) Object.assign(window, { skin, gallery, stage });

const dive = $('.dive');
if (stage) {
  const watch = () => {
    // The artery runs while you are in it. Once the page below has covered it, it can stop.
    const here = scrollY < dive.offsetTop + dive.offsetHeight - 40;
    if (here && !stage.running && !gallery.open && !still.matches && !root.classList.contains('tired')) stage.start();
    else if (!here && stage.running) stage.stop();
  };
  addEventListener('scroll', watch, { passive: true });
  addEventListener('swap', watch);
  // The words come first.
  (globalThis.requestIdleCallback ?? setTimeout)(watch, { timeout: 1200 });
}
let looked = 0;
const look = () => { cancelAnimationFrame(looked); looked = requestAnimationFrame(() => gallery.look()); };
addEventListener('scroll', look, { passive: true });
addEventListener('resize', look);
look();

for (const world of [stage, ...gallery.worlds]) {
  world?.view.addEventListener('enter', () => { if (skin) skin.asleep = true; });
  world?.view.addEventListener('leave', () => { if (skin) skin.asleep = false; });
}
const note = $('.lead [data-note]');
for (const b of all('.lead [data-enter]')) {
  b.addEventListener('click', () => {
    const world = stage ?? gallery.worlds[0];
    if (!stage && note) world.note = note;
    world.enter(b.dataset.enter);
  });
}

const sound = $('.sound');
sound?.addEventListener('click', async () => {
  const on = sound.getAttribute('aria-pressed') !== 'true';
  await skin.heart.listen(on);
  sound.setAttribute('aria-pressed', String(on));
});
if (sound && !skin) sound.hidden = true;

skin?.begin();
// Someone who came for one world gets to it.
const asked = gallery.worlds.find((w) => `#${w.box.id}` === location.hash);
if (asked) asked.box.scrollIntoView({ block: 'center' });
