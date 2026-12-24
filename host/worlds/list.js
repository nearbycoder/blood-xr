// "Your worlds" on a page: making one, keeping the one that is open, going to another or to how one was
// before, and copying, naming and throwing them away. Names and
// descriptions may be somebody else's words, so they are only ever set as text.
import { chooser, download } from './file.js';
import { MOST, PATIENCE, ago } from './format.js';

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
:is(button, input, summary):focus-visible { outline: 2px solid #f6ead6; outline-offset: 2px; }
button.main { background: #c4161f; color: #fff6e6; box-shadow: inset 0 1px 0 #ff9d9880; }
button.main:hover { background: #e02a32; }
input { background: #1c0507; font-weight: 500; flex: 1 1 200px; min-width: 0; }
form { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
.said { min-height: 1.4em; }
ul { list-style: none; margin: 16px 0 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }
li { position: relative; }
.open { display: block; width: 100%; padding: 0; text-align: left; overflow: hidden; }
.more { position: absolute; top: 8px; right: 8px; width: 44px; padding: 0; background: #1c0507d9; }
.act { display: grid; gap: 8px; margin-top: 8px; }
.act form { margin: 0; }
.bring { margin-top: 16px; }
.note { margin-top: 8px; font-size: 13px; }
details { margin-top: 20px; }
summary { min-height: 44px; display: flex; align-items: center; gap: 10px; cursor: pointer; font-weight: 600; border-radius: 10px; }
summary::before { content: '+'; width: 1em; text-align: center; color: #ff8a85; font-size: 20px; }
[open] > summary::before { content: '−'; }
summary::-webkit-details-marker { display: none; }
.rows { grid-template-columns: minmax(0, 1fr); gap: 8px; margin: 0; }
.rows li { display: flex; align-items: center; gap: 8px; }
.rows span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.rows small { margin: 0; }
.sure { width: min(420px, calc(100% - 24px)); }
.sure p { color: inherit; font-size: 18px; overflow-wrap: anywhere; }
.sure div { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
.sure button { flex: 1; }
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

export class List {
  #worlds; #canvas; #box; #dialog; #parts; #sure; #answer = null;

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
    const named = make('input', { type: 'text', maxLength: MOST.name, placeholder: 'Before the storm', autocomplete: 'off', required: true });
    named.setAttribute('aria-label', 'What to call this version');
    const versions = make('ul', { className: 'rows' });
    const earlier = make('details', {}, make('summary', { textContent: 'Earlier versions' }), make('p', { textContent: 'Going back keeps how it is now as a version too.' }),
      make('form', { onsubmit: (e) => { e.preventDefault(); this.#act(() => worlds.keepVersion(named.value), 'Kept. You can go back to it from here.', true).then(() => { named.value = ''; }); } }, named, make('button', { textContent: 'Keep this version' })), versions);
    const back = make('ul', { className: 'rows' });
    const thrown = make('details', {}, make('summary', { textContent: 'Thrown away' }), make('p', { textContent: 'These can be brought back for 30 days.' }), back);
    const close = make('button', { type: 'button', textContent: 'Close', onclick: () => this.#dialog.close() });
    const fresh = make('button', { type: 'button', className: 'main', textContent: 'New world', onclick: () => this.#act(() => worlds.make()) });
    const bring = make('button', { type: 'button', className: 'bring', textContent: 'Bring one from a file' });
    const title = make('h2', { textContent: 'Your worlds', id: 'title' });
    this.#dialog = make('dialog', {}, make('header', {}, title, fresh, close), form, said, list, bring, earlier, thrown);
    chooser(bring, this.#dialog, (files) => this.#act(async () => ({ say: await worlds.fromFiles(files) }), '', true), worlds.shelf.note);
    this.#dialog.setAttribute('aria-labelledby', 'title');
    this.#dialog.addEventListener('close', () => {
      // Whoever came from a link on the page is back on that link, and stays there.
      const at = document.activeElement;
      if (!at || at === document.body || at === this.#canvas.getRootNode().host) this.#canvas.focus({ preventScroll: true });
    });
    const question = make('p', { id: 'question' });
    const yes = make('button', { type: 'button', className: 'main', onclick: () => this.#answered(true) });
    this.#sure = make('dialog', { className: 'sure' }, question, make('div', {}, make('button', { type: 'button', textContent: 'Keep it', autofocus: true, onclick: () => this.#answered(false) }), yes));
    this.#sure.setAttribute('role', 'alertdialog');
    this.#sure.setAttribute('aria-labelledby', 'question');
    // Told late, when the next question may be there already.
    this.#sure.addEventListener('close', () => { if (!this.#sure.open) this.#answered(false); });
    // Keys typed here are not for the world behind it.
    for (const dialog of [this.#dialog, this.#sure]) for (const type of ['keydown', 'keyup']) dialog.addEventListener(type, (e) => e.stopPropagation());
    this.#parts = { name, save, said, list, fresh, earlier, versions, thrown, back, question, yes };
    this.#box = make('div');
    this.#box.setAttribute('part', 'your-worlds');
    this.#box.attachShadow({ mode: 'open' }).append(make('style', { textContent: STYLE }), this.#dialog, this.#sure);
    canvas.parentElement.append(this.#box);
  }

  show() {
    this.#say('');
    this.#fill();
    if (!this.#dialog.open) this.#dialog.showModal();
  }

  /** Puts a question to the person. Resolves to whether they said yes. No answer in `patience` ms is a no. */
  async confirm(question, yes, patience = PATIENCE) {
    this.#answered(false);
    this.#parts.question.textContent = question;
    this.#parts.yes.textContent = yes;
    this.#sure.showModal();
    const late = setTimeout(() => this.#answered(false), patience);
    const said = await new Promise((done) => { this.#answer = done; });
    clearTimeout(late);
    return said;
  }

  #answered(yes) {
    const answer = this.#answer;
    this.#answer = null;
    if (this.#sure.open) this.#sure.close();
    answer?.(yes);
  }

  #say(text) { this.#parts.said.textContent = text; }

  /**
   * Does what a button says, and closes unless there is something to `stay` for. If `run` gives back a
   * sentence, that is said instead of `done`.
   */
  async #act(run, done = '', stay = false) {
    this.#busy(true);
    this.#say(stay ? '' : 'Opening…');
    try {
      const told = await run();
      if (!stay) this.#dialog.close();
      if (stay) await this.#fill();
      this.#say(typeof told?.say === 'string' ? told.say : done);
    } catch (error) {
      this.#say(error.message);
    } finally { this.#busy(false); }
  }

  #busy(on) { for (const b of this.#dialog.querySelectorAll('button')) b.disabled = on; }

  async #fill() {
    const { name, save, list, earlier, versions, thrown, back } = this.#parts;
    const { app } = this.#worlds;
    const own = app.world;
    name.value = own?.name ?? '';
    save.textContent = own ? 'Save' : 'Keep this world';
    let all, before, gone;
    try { [all, before, gone] = [await this.#worlds.list(), await this.#worlds.versions(), await this.#worlds.thrown()]; } catch {
      this.#say('This browser won\'t say which worlds it keeps.');
      return;
    }
    if (!all.length) this.#say('None yet. Start a new one, or keep this one as it is now and change it from there.');
    list.replaceChildren(...all.map((w) => {
      const picture = make('span', { className: 'picture' });
      if (w.picture) picture.style.backgroundImage = `url("${w.picture}")`;
      const about = [w.about, ago(w.changed)].filter(Boolean);
      const button = make('button', { type: 'button', className: 'open', onclick: () => this.#act(() => this.#worlds.open(w.id)) },
        picture, make('span', { className: 'words' }, make('b', { textContent: w.name }), ...about.map((text) => make('small', { textContent: text }))));
      if (w.id === own?.id) button.setAttribute('aria-current', 'true');
      return make('li', {}, button, ...this.#more(w));
    }));
    earlier.hidden = !own;
    versions.replaceChildren(...before.map((v) => {
      const when = new Date(v.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      const words = make('span', { textContent: v.name || when }, make('small', { textContent: v.name ? when : ago(v.at) }));
      const go = make('button', { type: 'button', textContent: 'Go back', onclick: () => this.#act(() => this.#worlds.back(v.id)) });
      const drop = make('button', { type: 'button', textContent: 'Remove', onclick: () => this.#act(async () => {
        if (await this.confirm(`Remove the version ${v.name || when}? It can't be brought back.`, 'Remove')) await this.#worlds.dropVersion(v.id);
      }, '', true) });
      for (const b of [go, drop]) b.setAttribute('aria-label', `${b.textContent}: ${v.name || when}`);
      return make('li', {}, words, go, drop);
    }));
    thrown.hidden = !gone.length;
    back.replaceChildren(...gone.map((w) => {
      const bring = make('button', { type: 'button', textContent: 'Bring back', onclick: () => this.#act(() => this.#worlds.restore(w.id), 'It\'s back.', true) });
      bring.setAttribute('aria-label', `Bring back: ${w.name}`);
      return make('li', {}, make('span', { textContent: w.name }, make('small', { textContent: ago(w.gone) })), bring);
    }));
  }

  /** What else can be done with a world: a button, and what it opens. */
  #more(world) {
    const { id } = world;
    const worlds = this.#worlds;
    const name = make('input', { type: 'text', value: world.name, maxLength: MOST.name, required: true, autocomplete: 'off' });
    name.setAttribute('aria-label', 'New name');
    const act = make('div', { className: 'act', hidden: true },
      make('form', { onsubmit: (e) => { e.preventDefault(); this.#act(() => worlds.rename(id, name.value), 'Renamed.', true); } }, name, make('button', { textContent: 'Rename' })),
      make('button', { type: 'button', textContent: 'Make a copy', onclick: () => this.#act(async () => ({ say: `Copied to ${(await worlds.copy(id)).name}.` }), '', true) }),
      make('button', { type: 'button', textContent: 'Save as a file', onclick: () => this.#act(async () => {
        const file = await worlds.toFile(id);
        download(file.name, file.text);
        return { say: `${file.name} is where your downloads are.${file.note}` };
      }, '', true) }),
      make('button', { type: 'button', textContent: 'Throw away', onclick: () => this.#act(async () => {
        const open = worlds.app.world?.id === id;
        const gone = await worlds.remove(id, this.#canvas);
        if (gone && open) this.#dialog.close();
        return { say: gone ? `${gone.name} is under Thrown away.` : '' };
      }, '', true) }));
    const more = make('button', { type: 'button', className: 'more', textContent: '⋯', onclick: () => {
      act.hidden = !act.hidden;
      more.setAttribute('aria-expanded', String(!act.hidden));
    } });
    more.setAttribute('aria-label', `More for ${world.name}`);
    more.setAttribute('aria-expanded', 'false');
    return [more, act];
  }
}
