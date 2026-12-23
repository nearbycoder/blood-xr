// "Your worlds" on a page: making one, keeping the one that is open, and going to another. Names and
// descriptions may be somebody else's words, so they are only ever set as text.
import { MOST } from './format.js';

const STYLE = `
dialog {
  width: min(760px, calc(100% - 24px)); max-height: calc(100% - 24px); box-sizing: border-box; padding: 20px; border: 0; border-radius: 16px;
  overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #8a1a22 transparent; color-scheme: dark;
  color: #f6ead6; font: 500 15px/1.4 var(--bxr-font, system-ui, sans-serif);
  background: linear-gradient(168deg, #3d0a10, #1c0507 38%); box-shadow: inset 0 0 0 1px #8a1a2299, inset 0 1px 0 #ff8a8540, 0 12px 36px #0009;
}
dialog::backdrop { background: #0b0203b3; }
[hidden] { display: none !important; }
header { display: flex; align-items: center; gap: 12px; }
h2 { flex: 1; margin: 0; font-size: 22px; line-height: 1.2; }
p { margin: 0; color: #dcc3ae; text-wrap: pretty; }
button, input {
  font: inherit; font-weight: 600; color: inherit; border: 0; border-radius: 10px; min-height: 44px; padding: 8px 16px; box-sizing: border-box;
  background: #420c12; box-shadow: inset 0 0 0 1px #6b1b22;
}
button { cursor: pointer; }
button:hover { background: #6d161e; }
button:active { background: #8a1a22; }
button:disabled { opacity: 0.5; cursor: default; }
:is(button, input):focus-visible { outline: 2px solid #f6ead6; outline-offset: 2px; }
button.main { background: #c4161f; color: #fff6e6; box-shadow: inset 0 1px 0 #ff9d9880; }
button.main:hover { background: #e02a32; }
input { background: #1c0507; font-weight: 500; flex: 1 1 200px; min-width: 0; }
form { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
.said { min-height: 1.4em; }
ul { list-style: none; margin: 16px 0 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }
li button { display: block; width: 100%; height: 100%; padding: 0; text-align: left; overflow: hidden; }
li .picture { display: block; aspect-ratio: 16 / 9; background: radial-gradient(#5a0a10, #1c0507) center / cover; }
li .words { display: block; padding: 10px 12px 12px; }
li b { display: block; font-size: 16px; line-height: 1.25; overflow-wrap: anywhere; }
li small { display: block; margin-top: 4px; font-size: 13px; font-weight: 500; color: #dcc3ae; overflow-wrap: anywhere; }
li button[aria-current] { box-shadow: inset 0 0 0 2px #e02a32; }
`;

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const STEPS = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30, 'day'], [12, 'month'], [Infinity, 'year']];

/** "3 hours ago" */
export function ago(then, now = Date.now()) {
  let n = Math.max(0, (now - then) / 1000);
  if (n < 45) return 'just now';
  for (const [size, unit] of STEPS) {
    if (Math.round(n) < size) return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.round(n), unit);
    n /= size;
  }
  return '';
}

export class List {
  #worlds; #canvas; #box; #dialog; #parts;

  constructor(worlds, canvas) {
    this.#worlds = worlds;
    this.#canvas = canvas;
    const name = make('input', { type: 'text', maxLength: MOST.name, placeholder: 'What to call it', autocomplete: 'off' });
    name.setAttribute('aria-label', 'What to call it');
    const save = make('button', { className: 'main' });
    const form = make('form', { onsubmit: (e) => { e.preventDefault(); this.#act(() => worlds.save({ name: name.value }), 'Saved. It starts where you are now.', true); } }, name, save);
    const said = make('p', { className: 'said' });
    said.setAttribute('role', 'status');
    const list = make('ul');
    const close = make('button', { type: 'button', textContent: 'Close', onclick: () => this.#dialog.close() });
    const fresh = make('button', { type: 'button', className: 'main', textContent: 'New world', onclick: () => this.#act(() => worlds.make()) });
    const title = make('h2', { textContent: 'Your worlds', id: 'title' });
    this.#dialog = make('dialog', {}, make('header', {}, title, fresh, close), form, said, list);
    this.#dialog.setAttribute('aria-labelledby', 'title');
    this.#dialog.addEventListener('close', () => this.#canvas.focus({ preventScroll: true }));
    // Keys typed here are not for the world behind it.
    for (const type of ['keydown', 'keyup']) this.#dialog.addEventListener(type, (e) => e.stopPropagation());
    this.#parts = { name, save, said, list, fresh };
    this.#box = make('div');
    this.#box.setAttribute('part', 'your-worlds');
    this.#box.attachShadow({ mode: 'open' }).append(make('style', { textContent: STYLE }), this.#dialog);
    canvas.parentElement.append(this.#box);
  }

  show() {
    this.#say('');
    this.#fill();
    if (!this.#dialog.open) this.#dialog.showModal();
  }

  #say(text) { this.#parts.said.textContent = text; }

  /** Does what a button says, and closes unless there is something to `stay` for. */
  async #act(run, done = '', stay = false) {
    this.#busy(true);
    this.#say(stay ? '' : 'Opening…');
    try {
      await run();
      if (!stay) this.#dialog.close();
      this.#say(done);
      if (stay) await this.#fill();
    } catch (error) {
      this.#say(error.message);
    } finally { this.#busy(false); }
  }

  #busy(on) { for (const b of this.#dialog.querySelectorAll('button')) b.disabled = on; }

  async #fill() {
    const { name, save, list } = this.#parts;
    const { app } = this.#worlds;
    const own = app.world;
    name.value = own?.name ?? '';
    save.textContent = own ? 'Save' : 'Keep this world';
    let all;
    try { all = await this.#worlds.list(); } catch {
      this.#say('This browser won\'t say which worlds it keeps.');
      return;
    }
    if (!all.length) this.#say('None yet. Start a new one, or keep this one as it is now and change it from there.');
    list.replaceChildren(...all.map((w) => {
      const picture = make('span', { className: 'picture' });
      if (w.picture) picture.style.backgroundImage = `url("${w.picture}")`;
      const about = [w.about, ago(w.changed)].filter(Boolean);
      const button = make('button', { type: 'button', onclick: () => this.#act(() => this.#worlds.open(w.id)) },
        picture, make('span', { className: 'words' }, make('b', { textContent: w.name }), ...about.map((text) => make('small', { textContent: text }))));
      if (w.id === own?.id) button.setAttribute('aria-current', 'true');
      return make('li', {}, button);
    }));
  }
}
