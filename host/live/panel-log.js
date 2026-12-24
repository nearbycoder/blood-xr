// The conversation as the panel in the headset shows it, from `log.js`: what has changed since the panel
// was last told, and what is inside a tool call that was opened. `engine/live/panel_feed.blood` draws it.
// Nothing here runs while the panel is closed.
import { SIGNS, went } from './log.js';

// Mirrors engine/live/panel_feed.blood.
const WHO = { you: 0, agent: 1, news: 2, remark: 3, step: 4 };
const HEAD = 5, PLAIN = 6, DIFF = 7, WRONG = 8, MORE = 9, PICTURE = 10;
const KINDS = { diff: DIFF, error: WRONG };
const RUNNING = 0, FINE = 1, FAILED = 2;
/** Milliseconds between looks at words that are still coming, each of which lays the text out again. */
const COMING = 250;
/** Characters of a long text in one piece, so that more of it only means more pieces. */
const PIECE = 1500;
/** Pixels of a picture's longer side. The panel shows it about 38 cm wide. */
const SHARP = 768;
const AGAIN = 2000;

/** Remembers which lines were told, and says how to get from those to others. */
class Told {
  #told = [];

  /** `next` is `{ key, rev, make }` for each line. Null if nothing has changed. */
  change(next) {
    const was = this.#told;
    if (was.length === next.length && next.every((l, i) => l.key === was[i].key && l.rev === was[i].rev)) return null;
    this.#told = next.map(({ key, rev }) => ({ key, rev }));
    const at = new Map(next.map((l, i) => [l.key, i]));
    let drop = 0;
    while (drop < was.length && !at.has(was[drop].key)) drop++;
    const before = drop < was.length ? at.get(was[drop].key) : 0;
    let same = 0;
    while (drop + same < was.length && was[drop + same].key === next[before + same]?.key) same++;
    const lines = next.slice(before).filter((l, i) => i >= same || l.rev !== was[drop + i].rev);
    const all = (some) => some.map((l) => ({ key: l.key, ...l.make() }));
    return { drop, before: all(next.slice(0, before)), keep: before + same, lines: all(lines) };
  }

  forget() { this.#told = []; }
}

export class PanelLog {
  #live; #panel; #keys = new WeakMap(); #last = 2; #chat = new Told(); #inside = new Told();
  #stale = true; #coming = 0; #heard = 0; #words = ''; #more = null; #clock = 0; #times = new Map();
  /** The tool call that is open: { line, parts, keys, from, picture, note }. */
  #open = null;

  /** What it shows: the conversation, or with `show` what a job did. */
  #shown; #listens = new WeakSet();

  /** `panel` returns the panel, or null. */
  constructor(live, panel) {
    this.#live = live;
    this.#panel = panel;
    this.show(live.log);
    live.addEventListener('heard', ({ detail }) => { this.#hear(detail.text); });
    live.addEventListener('said', () => this.#hear(''));
    live.addEventListener('state', () => { if (live.state.talking !== this.#talking) { this.#talking = live.state.talking; this.#stale = true; } });
  }

  get shown() { return this.#shown; }

  /** Shows another log in place of this one. Its lines replace those that are there. */
  show(log) {
    if (this.#shown === log) return;
    this.#shown = log;
    this.#stale = true;
    this.close();
    if (this.#listens.has(log)) return;
    this.#listens.add(log);
    log.addEventListener('change', () => {
      if (log !== this.#shown) return;
      this.#stale = true;
      // It has ended since it was opened, and now there is a result to see.
      if (this.#open && !this.#open.line.parts && this.#open.parts) this.#fetch(this.#open);
    });
    log.addEventListener('coming', () => { this.#coming++; });
    log.addEventListener('opened', ({ detail }) => { if (detail.line === this.#open?.line) this.#fill(); });
  }

  #talking = false; #next = 0; #said = 0;

  #hear(words) { this.#words = words; this.#heard++; this.#stale = true; }

  /** Every frame. */
  drawn(now) {
    const panel = this.#panel();
    if (!panel?.open) return;
    if (this.#said !== this.#coming && now > this.#next) this.#stale = true;
    if (this.#stale) this.#tell(panel, now);
    if (panel.seen && now - this.#clock > 1000) this.#tick(panel, now);
  }

  #tell(panel, now) {
    this.#stale = false;
    this.#said = this.#coming;
    this.#next = now + COMING;
    const log = this.#shown, own = log === this.#live.log, { state } = this.#live;
    // How much to show is chosen for the conversation, and goes for these too.
    if (!own) log.level = this.#live.log.level;
    const all = log.level === 'all';
    const lines = log.shown.map((line) => ({ key: this.#key(line), rev: line.rev * 2 + (all ? 1 : 0), make: () => this.#line(line, all) }));
    const coming = log.coming.trim();
    if (coming) lines.push({ key: 1, rev: coming.length, make: () => ({ who: WHO.remark, text: coming }) });
    if (own && state.talking) lines.push({ key: 2, rev: this.#heard, make: () => ({ who: WHO.you, text: `You: ${this.#words || '…'}` }) });
    const chat = this.#chat.change(lines);
    const { more } = log;
    if (!chat && more === this.#more) return;
    this.#more = more;
    panel.tell({ chat: { ...chat, more } });
  }

  /** Lines with a clock, once a second. */
  #tick(panel, now) {
    this.#clock = now;
    const running = this.#shown.shown.filter((l) => l.state === 'running');
    if (!running.length) { this.#times.clear(); return; }
    const lines = [];
    for (const line of running) {
      const time = went(line);
      if (this.#times.get(line) !== time) lines.push({ key: this.#key(line), time });
      this.#times.set(line, time);
    }
    if (lines.length) panel.tell({ chat: { lines }, ...(running.includes(this.#open?.line) ? { detail: { about: this.#about(this.#open.line) } } : {}) });
  }

  #key(line) {
    let key = this.#keys.get(line);
    if (!key) this.#keys.set(line, key = ++this.#last);
    return key;
  }

  #line(line, all) {
    if (line.who === 'step') {
      const { state } = line;
      return {
        who: WHO.step, title: `${SIGNS[state]} ${line.title}`, text: line.text, time: went(line), peek: all ? line.peek ?? '' : '',
        state: state === 'running' ? RUNNING : state === 'failed' || state === 'refused' ? FAILED : FINE,
      };
    }
    const text = line.who === 'you' ? `You: ${line.text}` : line.who === 'agent' ? `${line.name || 'Agent'}: ${line.text}` : line.who === 'news' ? brief(line.text) : line.text;
    return { who: WHO[line.who], text };
  }

  #about(line) { return [went(line), line.text].filter(Boolean).join('  ·  '); }

  older() { this.#shown.older(); }

  // ── Inside a tool call ──

  /** Opens the tool call whose line has this key. */
  open(key) {
    const line = this.#shown.shown.find((l) => this.#keys.get(l) === key);
    if (!line) return;
    this.#open = { line, parts: null, keys: new Map(), from: new Map(), picture: null, note: 'One moment.' };
    this.#inside.forget();
    this.#fill({ fresh: true, title: `${SIGNS[line.state]} ${line.title}` });
    this.#fetch(this.#open);
  }

  close() { this.#open = null; }

  #fetch(open) {
    open.parts = null;
    this.#shown.open(open.line).then(() => { if (this.#open === open) this.#fill(); }, (e) => {
      if (this.#open !== open) return;
      open.note = e.message;
      this.#fill();
    });
  }

  /** What stands for the rest of a long text has come into view. */
  more(key) {
    const open = this.#open, part = open?.from.get(key);
    if (part === undefined || !open.line.parts) return;
    this.#shown.further(open.line, part).catch(() => {
      // Told anything at all, the panel asks again, and it shouldn't do so in every frame.
      setTimeout(() => { if (this.#open === open) this.#panel()?.tell({ detail: { lines: [] } }); }, AGAIN);
    });
  }

  #fill(first = {}) {
    const open = this.#open, { line } = open;
    if (line.parts && line.parts !== open.parts) { open.parts = line.parts; open.turn = (open.turn ?? 0) + 1; open.picture = null; this.#picture(open); }
    const change = this.#inside.change(line.parts ? this.#pieces(open) : [this.#piece('note', open.note.length, { who: PLAIN, text: open.note })]);
    this.#panel()?.tell({ detail: { ...first, title: `${SIGNS[line.state]} ${line.title}`, about: this.#about(line), ...change } });
  }

  #piece(name, rev, what) {
    const { keys, turn = 0 } = this.#open;
    if (!keys.has(name)) keys.set(name, keys.size + 1);
    return { key: keys.get(name), rev: turn * 1e7 + rev, make: () => what };
  }

  #pieces(open) {
    const out = [];
    open.from.clear();
    open.line.parts.forEach((p, i) => {
      if (p.title) out.push(this.#piece(`${i}`, 0, { who: HEAD, text: p.title }));
      if (p.kind === 'picture') {
        if (open.picture?.part === i) out.push(this.#piece(`${i} picture`, 0, { who: PICTURE, aspect: open.picture.aspect }));
        else if (open.picture) out.push(this.#piece(`${i} other`, 0, { who: PLAIN, text: open.picture.note ?? 'The page shows this one too.' }));
        return;
      }
      const texts = cut(p.text);
      const rest = p.text.length < p.size;
      texts.forEach((text, k) => out.push(this.#piece(`${i} ${k}`, text.length, { who: KINDS[p.kind] ?? PLAIN, text, joined: rest || k < texts.length - 1 })));
      if (!rest) return;
      const more = this.#piece(`${i} more`, p.text.length, { who: MORE, title: 'Fetching the rest', time: `${Math.round((100 * p.text.length) / p.size)}% here` });
      open.from.set(more.key, i);
      out.push(more);
    });
    return out;
  }

  /** The first picture, if there is one. The panel has room for one. */
  async #picture(open) {
    const part = open.parts.findIndex((p) => p.kind === 'picture');
    if (part < 0) return;
    const { data, type } = open.parts[part];
    try {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      let image = await createImageBitmap(new Blob([bytes], { type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const aspect = image.height / image.width, long = Math.max(image.width, image.height);
      if (long > SHARP) image = await createImageBitmap(image, { resizeWidth: Math.max(1, Math.round(image.width * SHARP / long)), resizeQuality: 'medium' });
      if (this.#open !== open) return;
      this.#panel()?.picture(image);
      open.picture = { part, aspect };
    } catch { open.picture = { part: -1, note: "This picture can't be shown here." }; }
    if (this.#open === open) this.#fill();
  }
}

/** A long text in pieces that end with a line where they can. The same beginning always gives the same pieces. */
export function cut(text) {
  const out = [];
  for (let from = 0; from < text.length;) {
    let to = from + PIECE;
    if (to < text.length) {
      const line = text.lastIndexOf('\n', to - 1);
      if (line > from) to = line + 1;
      // Never between the halves of one character.
      else if (/[\ud800-\udbff]/.test(text[to - 1])) to--;
    }
    out.push(text.slice(from, to));
    from = to;
  }
  return out.length ? out : [''];
}

/** A compiler's or a trap's message, down to what is worth reading in a headset. */
export function brief(text) {
  const [first, ...rest] = String(text).split('\n').map((l) => l.trim()).filter(Boolean);
  if (!rest.length) return first ?? '';
  const what = rest.find((l) => /reject|error|refus/i.test(l)) ?? rest[0];
  const where = /([\w./-]+\.blood:\d+)/.exec(text)?.[1].split('/').pop();
  const clean = what.replace(/^\[\w+\]\s*/, '').replace(/^rejected \w+:\s*/, '').replace(/\s*\([^)]*\)/g, '').replace(/ at \S+\.blood:\S+/, '');
  return `${first} ${where ? `${where}: ` : ''}${clean}`;
}
