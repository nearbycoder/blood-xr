// "Your worlds" in the headset's menu. engine/menu/yours.blood draws the page and asks for things with
// links such as `#worlds/open/2`. This answers: with names and news as text, and with the pictures, which
// go into one texture. Names may be somebody else's words. Text is all they ever are here.
//
// "All worlds" is the same page with the site's worlds on it, one group at a time.
import { GROUPS, pictureOf, places } from '../places.js';
import { BLANK, PATIENCE } from './format.js';
import { draw, sheetOf } from './shots.js';

const KEY = '@worlds';
const SHOWN = 6;
const ACROSS = 3;
/** Pixels of one picture. In the menu it is about 12 degrees wide. */
const WIDE = 320;
const TALL = 180;

/** The picture of one of the site's worlds as a file, or null. They are kept: there are few, and they are small. */
const files = new Map();
function pictured(id) {
  if (!files.has(id)) {
    const get = async (small) => { const there = await fetch(pictureOf(id, small)); return there.ok ? there.blob() : null; };
    // A new world may only have the large one yet.
    files.set(id, get(true).then((file) => file ?? get(false)).catch(() => { files.delete(id); return null; }));
  }
  return files.get(id);
}

export class MenuPage {
  #worlds; #cards = []; #first = 0; #turn = 0; #sheet = null; #answer = null;
  /** The worlds of the site that are shown. */
  #doors = [];

  constructor(worlds) { this.#worlds = worlds; }

  get #menu() { return this.#worlds.app.menu; }

  /** Opens the menu at this page. */
  show() {
    this.#menu?.tell(KEY, 'open');
    this.#menu?.show();
  }

  /** Puts a question to the person there. Resolves to whether they said yes: shutting the menu or no answer is a no. */
  async confirm(question, yes, patience = PATIENCE) {
    this.#answer?.(false);
    this.#menu?.tell(KEY, `ask\n${question.replaceAll('\n', ' ')}\n${yes}`);
    this.#menu?.show();
    const until = performance.now() + patience;
    let seen = false, timer = 0;
    const said = await new Promise((done) => {
      this.#answer = done;
      timer = setInterval(() => {
        const open = Boolean(this.#menu?.open);
        seen ||= open;
        if ((seen && !open) || performance.now() > until || !this.#worlds.app.xr) done(false);
      }, 200);
    });
    clearInterval(timer);
    this.#answer = null;
    this.#menu?.tell(KEY, 'ask\n\n');
    return said;
  }

  /** What the page asked for. It may be asked again before the last answer is there. */
  async asked(link) {
    const [, what, n] = /^#worlds\/(list|open|new|save|yes|no|enter)(?:\/(\d{1,6}))?$/.exec(link) ?? [];
    const worlds = this.#worlds;
    const [, group, from] = /^#worlds\/all\/([0-2])\/(\d{1,6})$/.exec(link) ?? [];
    if (group) return this.#show(Number(group), Number(from));
    if (what === 'enter') return void (this.#doors[Number(n)] && await worlds.app.enterWorld(this.#doors[Number(n)].id));
    try {
      if (what === 'list') await this.#fill(Number(n), worlds.shelf.lasting ? '' : 'This browser forgets them when you close it.');
      else if (what === 'open' && this.#cards[this.#first + Number(n)]) await worlds.open(this.#cards[this.#first + Number(n)].id);
      else if (what === 'yes' || what === 'no') this.#answer?.(what === 'yes');
      else if (what === 'new') await worlds.make();
      else if (what === 'save') {
        this.#say('Saving…');
        const { name } = await worlds.save();
        await this.#fill(0, `Kept as ${name}. You start here next time.`);
      }
    } catch (error) {
      this.#say(error.message);
    }
  }

  /** Somebody points at one of them, or at the button for a new one, and may go there. */
  soon(link) {
    const [, what, n] = /^#worlds\/(open|new|enter)(?:\/(\d))?$/.exec(link) ?? [];
    if (what === 'enter') return void (this.#doors[Number(n)] && this.#worlds.app.expectWorld(this.#doors[Number(n)].id));
    if (what === 'new') return this.#worlds.expect({ start: BLANK });
    const world = what && this.#cards[this.#first + Number(n)];
    if (world && world.id !== this.#worlds.app.world?.id) this.#worlds.expect(world);
  }

  /** Shows six worlds of a group of the site's, from there on. */
  async #show(group, from) {
    const turn = ++this.#turn;
    const { app } = this.#worlds;
    const all = (await places()).filter((w) => w.group === GROUPS[group]);
    const first = Math.min(from, Math.max(0, Math.ceil(all.length / SHOWN) - 1) * SHOWN);
    const shown = all.slice(first, first + SHOWN);
    const say = (drawn) => {
      const here = shown.findIndex((w) => app.isIn(w.id)) + 1;
      this.#menu?.tell(KEY, [[first, all.length, here, drawn, group, 'all'].join(' '), shown.length ? '' : 'Nothing here yet.', ...shown.map((w) => w.name)].join('\n'));
    };
    if (turn !== this.#turn) return;
    this.#doors = shown;
    // The names at once: the pictures have some way to come.
    say(0);
    const drawn = await this.#draw(await Promise.all(shown.map(async ({ id }) => ({ picture: await pictured(id) }))));
    if (turn !== this.#turn) return;
    if (this.#sheet) this.#menu?.showPictures(this.#sheet.canvas);
    say(drawn);
  }

  async #fill(from, news) {
    const turn = ++this.#turn;
    const cards = await this.#worlds.list();
    if (turn !== this.#turn) return;
    const first = Math.min(from, Math.max(0, Math.ceil(cards.length / SHOWN) - 1) * SHOWN);
    const drawn = await this.#draw(cards.slice(first, first + SHOWN));
    if (turn !== this.#turn) return;
    this.#cards = cards;
    this.#first = first;
    if (this.#sheet) this.#menu?.showPictures(this.#sheet.canvas);
    this.#say(news || (cards.length ? '' : 'None yet. Begin a new one, or keep this one and change it.'), drawn);
  }

  #drawn = 0;
  #say(news, drawn = this.#drawn) {
    this.#drawn = drawn;
    const { app } = this.#worlds;
    const names = this.#cards.slice(this.#first, this.#first + SHOWN);
    const here = names.findIndex((w) => w.id === app.world?.id) + 1;
    this.#menu?.tell(KEY, [[this.#first, this.#cards.length, here, drawn, Number(Boolean(app.world))].join(' '), news.replaceAll('\n', ' '), ...names.map((w) => w.name)].join('\n'));
  }

  /** Puts the cards' pictures side by side. Resolves to which of them have one, by bits. */
  async #draw(cards) {
    if (!cards.some((w) => w.picture)) return 0;
    this.#sheet ??= sheetOf(WIDE * ACROSS, TALL * SHOWN / ACROSS);
    let drawn = 0;
    await Promise.all(cards.map(async ({ picture }, i) => {
      if (!picture) return;
      try {
        await draw(this.#sheet, picture, i % ACROSS * WIDE, Math.floor(i / ACROSS) * TALL, WIDE, TALL);
        drawn |= 1 << i;
      } catch { /* A card without a picture is still a card. */ }
    }));
    return drawn;
  }
}
