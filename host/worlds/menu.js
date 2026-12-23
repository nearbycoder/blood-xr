// "Your worlds" in the headset's menu. engine/menu/yours.blood draws the page and asks for things with
// links such as `#worlds/open/2`. This answers: with names and news as text, and with the pictures, which
// go into one texture. Names may be somebody else's words. Text is all they ever are here.
import { OVERLAY_PEAK } from '../abi.js';
import { PATIENCE } from './format.js';

const KEY = '@worlds';
const SHOWN = 6;
const ACROSS = 3;
/** Pixels of one picture. In the menu it is about 12 degrees wide. */
const WIDE = 320;
const TALL = 180;

/** What each byte of a picture has to be for the renderer's curve, x / (1 + x), to show it as it was. */
const straight = Uint8ClampedArray.from({ length: 256 }, (_, i) => {
  const s = i / 255;
  const light = Math.min(s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4, OVERLAY_PEAK / (1 + OVERLAY_PEAK));
  const v = light / (1 - light) / OVERLAY_PEAK;
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
});

/** A picture that is kept as a `data:` address. */
const bytesOf = (url) => new Blob([Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0))]);

export class MenuPage {
  #worlds; #cards = []; #first = 0; #turn = 0; #sheet = null; #answer = null;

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
    const [, what, n] = /^#worlds\/(list|open|new|save|yes|no)(?:\/(\d{1,6}))?$/.exec(link) ?? [];
    const worlds = this.#worlds;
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
    this.#sheet ??= new OffscreenCanvas(WIDE * ACROSS, TALL * SHOWN / ACROSS).getContext('2d', { willReadFrequently: true });
    const sheet = this.#sheet;
    let drawn = 0;
    await Promise.all(cards.map(async ({ picture }, i) => {
      if (!picture) return;
      try {
        const image = await createImageBitmap(bytesOf(picture), { resizeWidth: WIDE, resizeHeight: TALL, resizeQuality: 'medium' });
        const x = i % ACROSS * WIDE, y = Math.floor(i / ACROSS) * TALL;
        sheet.drawImage(image, x, y);
        image.close();
        const pixels = sheet.getImageData(x, y, WIDE, TALL);
        const { data } = pixels;
        for (let k = 0; k < data.length; k++) if (k % 4 !== 3) data[k] = straight[data[k]];
        sheet.putImageData(pixels, x, y);
        drawn |= 1 << i;
      } catch { /* A card without a picture is still a card. */ }
    }));
    return drawn;
  }
}
