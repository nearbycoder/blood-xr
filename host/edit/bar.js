// The buttons for changing things on a flat page. They say the same words as the palette in a headset.
// Everything on them is made here, and what the world calls its things is only ever set as text.

const COLOURS = [
  ['#b3121d', 'Blood red'], ['#5a0a10', 'Dark red'], ['#d9622b', 'Orange'], ['#e0a92e', 'Gold'], ['#3f8f4f', 'Green'], ['#2a9d9a', 'Teal'],
  ['#2463eb', 'Blue'], ['#7a4fd0', 'Purple'], ['#e8799a', 'Pink'], ['#e8dcc4', 'Bone'], ['#7d7f85', 'Grey'], ['#17181b', 'Black'],
];
/** Rows of `[label, word, argument, key]`, and when they are there: with a thing chosen, with the sky, or always. */
const ROWS = [
  ['thing', [['Matte', 'finish', 'matte'], ['Metal', 'finish', 'metal'], ['Glowing', 'finish', 'glowing'], ['Wet', 'finish', 'wet']]],
  ['thing', [['Smaller', 'grow', '0.8', '−'], ['Bigger', 'grow', '1.25', '+'], ['Turn', 'turn', '15', '.'], ['Tip', 'tip', '15']]],
  ['thing', [['Copy', 'copy', '', 'C'], ['Delete', 'delete', '', 'Delete'], ['Put this back', 'reset this', '']]],
  ['sky', [['Darker', 'exposure', '0.8'], ['Lighter', 'exposure', '1.25']]],
  ['sky', [['Weaker sun', 'sun', '0.7'], ['Stronger sun', 'sun', '1.4']]],
  ['sky', [['Less fog', 'fog', '1.5'], ['More fog', 'fog', '0.67']]],
  ['sky', [['Turn the sun', 'sun turn', '30'], ['Put the light back', 'reset light', '']]],
  ['none', [['Ball', 'add', 'sphere'], ['Box', 'add', 'rounded box'], ['Can', 'add', 'cylinder'], ['Cone', 'add', 'cone'], ['Ring', 'add', 'torus']]],
];
const KEYS = {
  Delete: ['delete'], Backspace: ['delete'], Minus: ['grow', '0.8'], NumpadSubtract: ['grow', '0.8'], Equal: ['grow', '1.25'], NumpadAdd: ['grow', '1.25'],
  Period: ['turn', '15'], Comma: ['turn', '-15'], PageUp: ['lift', '0.1'], PageDown: ['lift', '-0.1'], KeyC: ['copy'],
};
/** Milliseconds a note stays when it is all there is to see. */
const LINGER = 9000;

const STYLE = `
:host {
  position: absolute; z-index: 2; left: 12px; top: 12px; width: 268px; max-width: calc(100% - 24px); max-height: calc(100% - 24px);
  box-sizing: border-box; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #8a1a22 transparent;
  border-radius: 14px; padding: 14px; color: #f6ead6; font: 500 14px/1.35 var(--bxr-font, system-ui, sans-serif); color-scheme: dark;
  background: linear-gradient(168deg, #3d0a10f2, #1c0507f5 38%); box-shadow: inset 0 0 0 1px #8a1a2299, inset 0 1px 0 #ff8a8540, 0 12px 36px #0009;
  -webkit-user-select: none; user-select: none; touch-action: manipulation;
}
:host(.note) { width: auto; padding: 10px 14px; pointer-events: none; }
:host(.note) > :not(p) { display: none; }
[hidden] { display: none !important; }
header { display: flex; align-items: center; gap: 10px; }
header i { flex: none; width: 18px; height: 18px; border-radius: 50%; box-shadow: inset 0 0 0 1px #fff4, inset 0 3px 4px #fff5; }
h2 { flex: 1; min-width: 0; margin: 0; font-size: 16px; line-height: 1.2; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
p { margin: 8px 0 12px; min-height: 2.7em; color: #dcc3ae; text-wrap: pretty; }
:host(.note) p { margin: 0; min-height: 0; color: #f6ead6; }
.row { display: flex; gap: 6px; margin-top: 6px; }
.colours { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; }
button, label.any {
  font: inherit; font-weight: 600; color: inherit; border: 0; border-radius: 8px; cursor: pointer; background: #420c12; box-shadow: inset 0 0 0 1px #6b1b22;
  flex: 1 1 auto; min-height: 36px; padding: 4px 6px; box-sizing: border-box; line-height: 1.15;
}
button:hover, label.any:hover { background: #6d161e; }
button:active { background: #8a1a22; }
button:focus-visible, label:focus-within { outline: 2px solid #f6ead6; outline-offset: 2px; }
button:disabled { opacity: 0.45; cursor: default; background: #420c12; }
button.colour { min-height: 32px; box-shadow: inset 0 0 0 1px #fff3, inset 0 6px 8px #ffffff2b; }
button.done { flex: none; background: #c4161f; color: #fff6e6; padding: 4px 14px; box-shadow: inset 0 1px 0 #ff9d9880; }
button.done:hover { background: #e02a32; }
label { display: flex; align-items: center; gap: 8px; margin-top: 10px; cursor: pointer; }
label.any { justify-content: center; margin-top: 6px; }
input[type=checkbox] { accent-color: #d8323a; width: 18px; height: 18px; margin: 0; }
input[type=color] { width: 26px; height: 20px; padding: 0; border: 0; background: none; }
hr { border: 0; border-top: 1px solid #6b1b2280; margin: 12px 0 6px; }
@media (max-width: 640px) {
  :host { left: 8px; right: 8px; top: auto; bottom: 8px; width: auto; max-width: none; max-height: 42%; }
  p { min-height: 0; }
  button { min-height: 44px; }
  .colours button { min-height: 36px; }
}
`;

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

export class Bar {
  #box = make('div'); #canvas; #press; #parts; #groups = []; #timer = 0; #open = false; #state = null;
  #listeners = new AbortController();

  /** `press(word, argument)` does what a button says. */
  constructor(canvas, press) {
    this.#canvas = canvas;
    this.#press = press;
    this.#box.setAttribute('part', 'edit');
    this.#box.setAttribute('role', 'group');
    this.#box.setAttribute('aria-label', 'Change things');
    this.#box.hidden = true;
    const root = this.#box.attachShadow({ mode: 'open' });
    const button = (label, word, arg = '', key = '') => {
      const b = make('button', { type: 'button', textContent: label, onclick: () => press(word, arg) });
      if (key) { b.title = `Key: ${key}`; b.setAttribute('aria-keyshortcuts', key); }
      return b;
    };
    const drop = make('i');
    const name = make('h2');
    const note = make('p', { role: 'status' });
    const done = button('Done', 'off', '', 'Escape');
    done.className = 'done';
    const colours = make('div', { className: 'colours' }, ...COLOURS.map(([hex, label]) => {
      const b = make('button', { type: 'button', className: 'colour', title: label, onclick: () => press('color', hex) });
      b.style.background = hex;
      b.setAttribute('aria-label', label);
      return b;
    }));
    const any = make('input', { type: 'color', onchange: () => press('color', any.value) });
    const alike = make('input', { type: 'checkbox', onchange: () => press('alike') });
    const [undo, redo] = [button('Undo', 'undo', '', 'Control+Z'), button('Redo', 'redo', '', 'Control+Shift+Z')];
    const sky = button('Sky and light', 'sky');
    const things = button('Back to things', 'things');
    const reset = button('Put everything back', 'reset');
    const group = (when, ...nodes) => {
      const g = make('div', {}, ...nodes);
      this.#groups.push([when, g]);
      return g;
    };
    root.append(
      make('style', { textContent: STYLE }),
      make('header', {}, drop, name, done), note,
      group('colour', colours, make('label', { className: 'any' }, any, 'Any colour')),
      ...ROWS.map(([when, row]) => group(when, make('div', { className: 'row' }, ...row.map((b) => button(...b))))),
      group('thing', make('label', {}, alike, 'Colour everything like it')),
      make('hr'),
      make('div', { className: 'row' }, undo, redo),
      make('div', { className: 'row' }, sky, things),
      make('div', { className: 'row' }, reset),
    );
    this.#parts = { drop, name, note, any, alike, undo, redo, sky, things, reset };
    // Pressing here isn't pressing in the world.
    for (const type of ['pointerdown', 'wheel', 'contextmenu']) this.#box.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    // Before the page's own keys: Escape would otherwise also leave a page that fills the window.
    addEventListener('keydown', (e) => this.#key(e), { signal: this.#listeners.signal, capture: true });
    canvas.after(this.#box);
  }

  #key(e) {
    if (!this.#open || e.isComposing) return;
    const at = e.composedPath();
    // Keys pressed elsewhere on the page are none of its business.
    if (!at.includes(this.#canvas) && !at.includes(this.#box) && at[0] !== document.body) return;
    if (at[0].matches?.('input[type=color]')) return;
    const command = e.ctrlKey || e.metaKey;
    let what;
    if (command && e.code === 'KeyZ') what = [e.shiftKey ? 'redo' : 'undo'];
    else if (command && e.code === 'KeyY') what = ['redo'];
    else if (command || e.altKey) return;
    else if (e.code === 'Escape') what = [this.#state.chosen || this.#state.sky ? 'things' : 'off'];
    else what = KEYS[e.code];
    if (!what) return;
    e.preventDefault();
    e.stopPropagation();
    this.#press(...what);
  }

  /** `state` as in `Edit`. `inside` is true in a headset, where nobody sees this. */
  show(state, inside) {
    const { drop, name, note, any, alike, undo, redo, sky, things, reset } = this.#parts;
    this.#state = state;
    this.#open = state.on && !inside;
    const text = state.loading ? 'Getting this world ready to be changed…' : state.note;
    const said = note.textContent !== text;
    note.textContent = text;
    this.#box.classList.toggle('note', !this.#open);
    if (this.#open) {
      clearTimeout(this.#timer);
      this.#timer = 0;
      this.#box.hidden = false;
    } else if (!text || inside) this.#box.hidden = true;
    else if (said || state.loading) {
      this.#box.hidden = false;
      clearTimeout(this.#timer);
      if (!state.loading) this.#timer = setTimeout(() => { this.#box.hidden = true; }, LINGER);
    } else if (!this.#timer) this.#box.hidden = true;
    if (!this.#open) return;
    const { chosen } = state;
    name.textContent = state.sky ? 'Sky and light' : chosen?.name ?? 'Change things';
    drop.hidden = !chosen;
    if (chosen) {
      drop.style.background = chosen.color;
      if (/^#[0-9a-f]{6}$/i.test(chosen.color)) any.value = chosen.color;
    }
    for (const [when, group] of this.#groups) {
      group.hidden = !(when === 'thing' ? chosen : when === 'sky' ? state.sky : when === 'colour' ? chosen || state.sky : !chosen && !state.sky);
    }
    alike.checked = state.alike;
    undo.disabled = !state.undo;
    redo.disabled = !state.redo;
    sky.hidden = state.sky;
    things.hidden = !chosen && !state.sky;
    reset.disabled = !state.count;
  }

  remove() {
    clearTimeout(this.#timer);
    this.#listeners.abort();
    this.#box.remove();
  }
}
