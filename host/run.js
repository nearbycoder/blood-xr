// Puts an experience on a page: a canvas you can look around in, and a way into the headset.
import * as abi from './abi.js';
import { createLoader } from './assets/index.js';
import { createAudio } from './audio/audio.js';
import { ExperienceError } from './core.js';
import { createFlatControls } from './flat/controls.js';
import { createGLRenderer } from './gl/renderer.js';
import { Menu } from './menu.js';
import { canGoBack, follow, goBack, homeOf, isLeaving } from './navigate.js';
import { nameOf, Wait } from './wait.js';
import { settings } from './settings.js';
import { prepare, start } from './start.js';
import { createQuality } from './xr/adapt.js';
import { createXRInput } from './xr/input.js';
import { openSession, SessionError } from './xr/session.js';

const LONGEST_STEP = 0.1; // seconds; a stalled tab must not become one giant step
// Canvas pixels per CSS pixel, by `QUALITY_*`. Phones report 3, which costs twice the pixels for little.
const SHARPEST = [2, 1, 1.5, 2];
const OURS = 'bxr.'; // keys the engine saves about the person, once for every experience on the site
// Milliseconds of a frame that may go into handing a new world's meshes to the renderer while the room is up.
const HANDING_OVER = 4;
// Milliseconds a new world may keep its person in the dark for what it could also do without at first: files
// that are still on their way, and surfaces that take long to compile.
const FILES = 4000;
const COMPILING = 12_000;
/** Frames a new world is drawn behind the dark. What a graphics driver puts off, it does in the first. */
const BEHIND = 3;
const LOST_FOR_GOOD = 5000; // milliseconds; a browser that will give the GPU back does it well before this

/** The key is the one in host/edit/store.js, which most visits have no other use for. */
function hasChanges(url) {
  try { return localStorage.getItem(`bxr-changes:${url.pathname}`) !== null; } catch { return false; }
}

async function pickRenderer(canvas, { renderer = 'webgl2', font }) {
  if (renderer === 'webgpu') {
    const { createGPURenderer } = await import('./gpu/renderer.js');
    const gpu = await createGPURenderer(canvas, { xr: Boolean(navigator.xr), ...(font && { font }) });
    if (gpu) return gpu;
  }
  return createGLRenderer(canvas, { font });
}

/**
 * `edit` events say how changing things by hand stands: `detail` is `{ on, loading, count, note, … }`,
 * where `count` is how many changes this device remembers for the world and `note` is for the person.
 */
class App extends EventTarget {
  /** Frames stepped. */
  frames = 0;
  /** What `openSession` returned, while in a headset. */
  xr = null;
  /** What stopped the experience, if something did. */
  error = null;
  x = null;
  /** The live-editing client, on a page the bridge in tools/live serves. */
  live = null;
  /** Where the running experience came from, and which build it is if its server says. */
  url = null;
  build = null;
  /** What its links and files are relative to. */
  base = null;
  /** The address of the world that leads to all the others, relative to `base`. See `homeOf`. */
  home = null;
  /** What chooses the picture's quality, while in a headset. */
  quality = null;
  /** The menu, once a headset session has loaded it. */
  menu = null;
  /** The room people wait in between worlds. See host/wait.js. */
  wait = new Wait();
  /** The world that is getting ready behind the dark, or null: how far it is, and who waits for it. */
  #coming = null;
  /** The world the person left, until the next one has been drawn. */
  #behind = null;
  /** Lets whoever asked for the last journey know that it is off, without waiting for a download. */
  #callOff = null;
  #making = null;
  #reading = false;
  // What the menu can offer here, as `MENU_*`.
  #offers = 0;
  // The menu is open, and the experience stands still. Seconds it has done so in all, and the beat at which its music waits.
  #still = false;
  #held = new Float64Array(2);
  #options;
  #canvas;
  #loader = null;
  #textures = new Map();
  /** Files the renderer and the sound hold, by kind and id, and those kept from before a swap. */
  #files = new Map();
  #kept = new Map();
  #prefix = '';
  #last = 0;
  #music = null;
  #tune = '';
  /** How to play it again: 'music' or 'song', and what that takes. */
  #played = null;
  /** What the world is called. */
  #name = '';
  #tuneKept = false;
  #shown = true;
  #ticking = false;
  #opening = 0;
  #disposed = false;
  #pressed = false;
  #drawn = false;
  #lostAt = 0;
  #hushed = false;
  /** What host/edit/index.js makes, once something has been changed or somebody wants to. */
  #edit = null;
  // What each hand held when the experience was opened: buttons, then whether its pointer was in use.
  #presses = new Uint32Array(4);
  /** How "Change things" is coming along, for the menu: `MENU_FETCHING`, `MENU_NO_EDITS` or 0. */
  #fetching = 0;
  #listeners = new AbortController();

  constructor(canvas, renderer, options) {
    super();
    this.#canvas = canvas;
    this.#options = options;
    this.renderer = renderer;
    this.audio = createAudio();
    this.home = options.home ?? null;
    this.controls = createFlatControls(canvas, options.controls);
    renderer.onTexturesLost = (ids) => {
      for (const id of ids) this.#loader?.handle(this.#textures.get(id), abi.LOAD_TEXTURE, id);
    };

    const { signal } = this.#listeners;
    this.audio.setVolume(settings.volume);
    settings.addEventListener('change', () => this.#chosen(), { signal });
    // Browsers only allow sound after a press. On a page with several experiences, only the one
    // that was pressed should make any.
    const wake = () => {
      this.#pressed = true;
      this.audio.resume();
    };
    canvas.addEventListener('pointerdown', wake, { signal });
    canvas.addEventListener('pointerup', wake, { signal });
    canvas.addEventListener('keydown', wake, { signal });
    document.addEventListener('visibilitychange', () => this.#hear(), { signal });

    this.resized = new ResizeObserver(() => this.#resize());
    this.resized.observe(canvas);
    this.#resize();
    // Off screen, an experience costs nothing.
    this.seen = new IntersectionObserver((entries) => {
      this.#shown = entries[entries.length - 1].isIntersecting;
      if (this.#shown) this.#start();
      this.#hear();
    });
    this.seen.observe(canvas);
  }

  /**
   * Whether there are words to read that may be off to the side. The edges of the view stay sharper then.
   * Whoever else has some says so here, and the menu counts by itself.
   */
  get reading() { return this.#reading || Boolean(this.menu?.open); }
  set reading(on) { this.#reading = on; }

  /** The XRSession, while in a headset. */
  get session() { return this.xr?.session ?? null; }

  /** 'immersive-vr' or 'immersive-ar' in a headset, else null. */
  get mode() {
    return this.xr && (this.xr.mode === abi.MODE_AR ? 'immersive-ar' : 'immersive-vr');
  }

  /**
   * Replaces the running experience, keeping the canvas, the sound and any headset session. The old
   * one runs until the new one has loaded. If it can't be, or wasn't made for the open session, this
   * rejects and the old one carries on. Resolves to false if a later `open` overtook this one.
   *
   * In a headset the person waits in the room meanwhile, and is asked what to do if it fails: this rejects
   * once they have chosen to return.
   *
   * `base` is what the experience's own links and files are relative to, if not this page. `home` is where
   * the menu's "All worlds" goes, and `name` is what to call the world.
   */
  async open(url, { base = document.baseURI, home = this.home, name } = {}) {
    const to = { src: new URL(url, base).href, base, home, name };
    if (this.xr) {
      const { found, error } = await this.#travel(name ?? nameOf(new URL(base)), async () => to);
      if (found !== null) {
        if (error) throw error;
        return Boolean(found);
      }
      if (this.#disposed) return false;
      // The headset came off meanwhile, so it opens on the page.
    }
    const turn = ++this.#opening;
    const next = await this.#fetch(new URL(to.src));
    if (turn !== this.#opening) {
      next.x.free();
      return false;
    }
    this.#leaveBehind();
    this.#move(next, to);
    this.#forgetBehind();
    return true;
  }

  /**
   * Takes somebody in a headset to another world by way of the room. `look` finds out about it: it resolves
   * to `{ src, base, home, name }`, or to null when there is no world there, and may be asked again. Resolves
   * to what it found once that is on show, to null if there was nothing or the headset came off, or to false if the person returned to
   * the world they were in or went somewhere else meanwhile.
   */
  async travel(name, look) { return (await this.#travel(name, look)).found; }

  #travel(name, look) {
    const turn = ++this.#opening;
    this.#callOff?.({ found: false });
    const off = new Promise((done) => { this.#callOff = done; });
    return Promise.race([off, this.#go(turn, name, look)]);
  }

  async #go(turn, name, look) {
    const { wait } = this;
    // Whatever was on its way isn't any more.
    this.#coming?.fail(new Error('Somewhere else was chosen.'));
    this.#return();
    wait.canReturn = Boolean(this.x);
    wait.open(name, this.#name);
    prepare();
    const gone = () => turn !== this.#opening || !this.xr;
    for (;;) {
      let next = null, to = null;
      try {
        to = await look();
        // Whoever has overtaken this has the room now. Without a session there is no need for one.
        if (turn !== this.#opening) return { found: false };
        if (!to || !this.xr) return { found: null };
        if (to.name) wait.called(name = to.name);
        next = await this.#fetch(new URL(to.src), wait);
        if (!gone() && !next.x.supports(this.mode)) {
          throw new ExperienceError('mode', `The experience was not made for ${this.mode === 'immersive-ar' ? 'AR' : 'VR'}.`);
        }
        if (!gone()) await wait.covered();
        if (gone()) {
          next.x.free();
          return { found: turn === this.#opening ? null : false };
        }
        wait.tell(abi.WAIT_SURFACES);
        to.name ??= name;
        this.#leaveBehind();
        const moving = next;
        next = null;
        this.#move(moving, to);
        await new Promise((done, fail) => {
          this.#coming = { stage: 'first', since: 0, behind: 0, done, fail };
        });
        this.#forgetBehind();
        wait.close();
        return { found: to };
      } catch (error) {
        next?.x.free();
        if (turn !== this.#opening) return { found: false };
        this.#return();
        if (!this.xr) return { found: null, error };
        console.warn('[blood-xr]', error.cause ?? error);
        const how = await wait.fail(error instanceof ExperienceError ? error.message
          : to ? 'The world stopped because of a mistake in it.'
            : 'It could not be reached. The connection may be down.');
        if (gone()) return { found: turn === this.#opening ? null : false };
        if (how !== abi.WAIT_AGAIN) {
          this.#stay();
          return { found: false, error };
        }
        wait.open(name, this.#name);
      }
    }
  }

  /** Returns from the room to the world the person was in, whatever is on its way. */
  stay() {
    if (!this.wait.waits || !this.x || this.wait.answer(abi.WAIT_STAY)) return;
    this.#opening++;
    this.#callOff?.({ found: false });
    this.#coming?.fail(new Error('The person went back.'));
    this.#return();
    this.#stay();
  }

  #stay() {
    this.wait.close();
    // What is still pressed was meant for the room.
    this.#presses.fill(~0);
    this.#hushed = true;
  }

  /** What the person chose in the room. */
  #chose(how) {
    if (how === abi.WAIT_AGAIN) this.wait.answer(how);
    else this.stay();
  }

  /** Fetches and starts what is at `from`: `{ x, build }`. The room, if somebody waits there, says how it goes. */
  async #fetch(from, wait = null) {
    // A world that was changed on this device opens as the build that can hold the changes.
    // Whatever goes wrong with that, the world opens as it was made.
    const changing = () => this.#changing().catch(() => null);
    const on = wait && {
      arrived: (have, of) => wait.tell(abi.WAIT_LOADING, have, of),
      compiled: () => wait.tell(abi.WAIT_SETTING_UP),
    };
    let next = hasChanges(from) ? await (await changing())?.fetch(from, on ?? undefined) : null;
    if (!next) {
      const wasm = fetch(from);
      const answered = wait && this.live?.building(from, () => wait.tell(abi.WAIT_BUILDING));
      if (answered) wasm.then(answered, answered);
      const x = await start(wasm, { on: on ?? undefined });
      next = { x, build: (await wasm).headers.get('x-bxr-build') };
    }
    if (next.x.changeable) await changing();
    return next;
  }

  /** Puts a started experience in place of what `#leaveBehind` took away. */
  #move({ x: next, build }, { src, base, home, name }) {
    const from = new URL(src);
    this.#last = 0;
    this.url = from;
    this.base = base;
    this.home = home;
    this.build = build;
    this.#name = name ?? nameOf(new URL(base));
    this.#presses.fill(~0);
    this.#hushed = true;
    this.#prefix = `bxr:${from.pathname}:`;
    this.restoreSaved(next);
    this.#adopt(this.#edit ? this.#edit.opened(next) : next);
    this.#still = false;
    this.#fetching = 0;
    this.menu?.show(false);
    this.quality?.use(settings.quality, next.targetHz);
    this.arrived();
    this.live?.opened();
  }

  #adopt(next) {
    this.#loader?.dispose();
    this.#textures.clear();
    this.x = next;
    this.error = null;
    const experience = {
      loaded: (kind, id, radius, triangles) => {
        this.#files.set(`${kind} ${id}`, { url: next.loads.get(`${kind} ${id}`), radius, triangles });
        next.loaded(kind, id, radius, triangles);
      },
    };
    this.#loader = createLoader({ renderer: this.renderer, experience, audio: this.audio, base: this.base });
    this.#start();
  }

  /** The person has chosen something, in the menu or on the page. */
  #chosen() {
    this.audio.setVolume(settings.volume);
    this.quality?.use(settings.quality, this.x?.targetHz);
    this.#resize();
  }

  /** The page this is on, or what runs on it, has changed. For navigate.js. */
  arrived() {
    const wants = this.x?.wants ?? 0;
    const levels = this.xr?.profile.levels ?? {};
    this.#offers = (canGoBack() ? abi.MENU_BACK : 0)
      | (homeOf(this) ? abi.MENU_HOME : 0)
      | (levels.smooth ? abi.MENU_SMOOTH : 0) | (levels.balanced ? abi.MENU_BALANCED : 0) | (levels.sharp ? abi.MENU_SHARP : 0)
      | (wants & abi.WANT_NO_MENU || this.#options.menu === false ? abi.MENU_AWAY : 0)
      | (wants & abi.WANT_MENU_RIGHT ? abi.MENU_RIGHT : 0)
      | (wants & abi.WANT_RUN_ON ? abi.MENU_RUNS : 0);
  }

  /** Goes back to the experience the person came from, if there is one. */
  back() { goBack(this); }

  /** Goes to the world that leads to all the others, if there is one. */
  goHome() {
    const url = homeOf(this);
    if (url) this.#follow(url);
  }

  /** Loads the menu. Where there is to be none, it still draws the room. */
  async prepareMenu() {
    if (this.menu) return;
    this.#making ??= Menu.create({
      back: () => this.back(),
      home: () => this.goHome(),
      leave: () => this.leave(),
      edit: (how) => this.#change(how),
      wait: (how) => this.#chose(how),
      pulse: (hand, strength, ms) => this.input?.pulse(hand, strength, ms),
      play: (...sound) => this.audio.play(...sound),
    });
    this.menu = await this.#making;
    this.#making = null;
  }

  /** What the menu or the experience asks for in `EVENT_EDIT`. */
  #change(how) {
    this.#fetching = abi.MENU_FETCHING;
    const done = how === 2 ? this.resetChanges() : this.edit(how === 1);
    done.then(() => { this.#fetching = 0; }, (error) => {
      this.#fetching = abi.MENU_NO_EDITS;
      console.warn('[blood-xr]', error);
    });
  }

  // ── Changing things by hand ──────────────────────────────────────────────────────────────────

  async #changing() {
    if (!this.#edit) {
      const { Edit } = await import('./edit/index.js');
      this.#edit ??= new Edit(this, this.#canvas);
    }
    return this.#edit;
  }

  /**
   * Turns "Change things" on or off. The first time, this downloads the build that allows it, and the
   * world goes on in that one. Rejects if it can't be had.
   */
  async edit(on = true) {
    if (on || this.#edit) await (await this.#changing()).turn(on);
  }

  /** Puts everything back as the world was made, and forgets what this device remembered. */
  async resetChanges() { (await this.#changing()).reset(); }

  /** Whether "Change things" is on. */
  get editing() { return this.#edit?.state.on ?? false; }

  /** How many changes this world has. */
  get changes() { return this.#edit?.state.count ?? 0; }

  /** For a world that starts again under `host/live`: gives it what this device remembers. */
  remembered(x, falls = 1) { this.#edit?.again(x, falls); }

  /**
   * Runs `next`, another build of the same experience, from the next frame on. Returns the one it
   * replaces, still alive, so that it can be swapped back. Files that `next` asks for again and the
   * same music carry on without a gap.
   */
  swap(next) {
    const old = this.x;
    next.input.set(old.input);
    // The renderer holds the other one's meshes and materials, so send this one's.
    next.meshRevs.length = 0;
    next.meshRev = next.materialRev = -1;
    // One that ran before won't ask for its files again, and its ids may have been reused since.
    this.#kept = next.loads.size ? new Map() : this.#files;
    this.#files = new Map();
    this.#tuneKept = true;
    this.#adopt(next);
    for (const [key, url] of next.loads) this.#load(url, ...key.split(' ').map(Number));
    return old;
  }

  #load(url, kind, id) {
    const key = `${kind} ${id}`;
    this.x.loads.set(key, url);
    if (kind === abi.LOAD_FIGURE) return void this.live?.figures.wanted(url, id);
    if (kind === abi.LOAD_TEXTURE) this.#textures.set(id, url);
    const kept = this.#kept.get(key);
    if (kept?.url === url) {
      this.#files.set(key, kept);
      this.x.loaded(kind, id, kept.radius, kept.triangles);
    } else this.#loader.handle(url, kind, id);
  }

  /**
   * Takes the running experience off the renderer, the sound and the page, and keeps it as it stands, in
   * case the next one can't be shown.
   */
  #leaveBehind() {
    this.#edit?.closing();
    this.#loader?.dispose();
    this.#loader = null;
    this.#textures.clear();
    this.#music?.stop();
    this.#music = null;
    this.#behind = this.x && {
      x: this.x, error: this.error, url: this.url, base: this.base, home: this.home, build: this.build,
      name: this.#name, prefix: this.#prefix, played: this.#played, beat: this.#held[1],
    };
    this.#tune = '';
    this.#played = null;
    this.#files = new Map();
    this.#kept = new Map();
    this.x = null;
    this.#drawn = false;
    // Ids start again with each experience, and what the last one left would never be freed.
    this.renderer.reset();
  }

  /** Lets go of the world the person left. */
  #forgetBehind() {
    const old = this.#behind;
    this.#behind = null;
    // A trap leaves its state locked, and freeing that would trap again. Its memory goes with it.
    if (old && !old.error) old.x.free();
  }

  /** Puts the world the person left back, if another had taken its place, as it was at that moment. */
  #return() {
    this.#coming = null;
    const old = this.#behind;
    if (!old) return;
    // Nobody has seen anything of it, so it goes without ceremony.
    const failed = this.error ? null : this.x;
    this.#leaveBehind();
    this.#behind = null;
    failed?.free();
    const { x, name, prefix, played, beat, ...was } = old;
    Object.assign(this, was);
    this.#name = name;
    this.#prefix = prefix;
    // What it loaded has to be fetched again: the renderer was emptied for the other world.
    x.meshRevs.length = 0;
    x.meshRev = x.materialRev = -1;
    this.#adopt(x);
    this.#edit?.returned(x);
    for (const [key, url] of x.loads) this.#load(url, ...key.split(' ').map(Number));
    this.arrived();
    this.live?.opened();
    // The room is still up, so the music waits at the beat where it stopped.
    this.#still = this.xr !== null;
    this.#held[1] = beat;
    if (played?.[0] === 'music') this.#playMusic(...played.slice(1));
    else if (played) this.#playSong(...played.slice(1));
  }

  /** Enters the headset. Call it straight from a click. Rejects with a `SessionError`. */
  async enter(mode = 'immersive-vr') {
    const { renderer, x } = this;
    if (!x || this.error) throw new SessionError('failed', 'The experience is not running.');
    this.prepareMenu();
    const opening = openSession({
      mode, wants: x.wants, targetHz: x.targetHz, renderer, onEnd: () => this.#left(), onVisibility: () => this.#hear(),
    });
    this.#pressed = true;
    this.audio.resume();
    const xr = await opening;
    if (this.#disposed || this.error) {
      await xr.end();
      throw new SessionError('ended', 'The experience stopped while the headset was starting.');
    }
    const { session } = xr;
    const input = createXRInput(session, xr.space, xr);
    if (this.live) input.tell = (line) => this.live.controller(line);
    const quality = createQuality(xr, renderer);
    this.xr = xr;
    this.input = input;
    this.quality = quality;
    if (settings.quality) quality.use(settings.quality, x.targetHz);
    this.arrived();
    this.#last = 0;
    const tick = (now, frame) => {
      if (xr.ended) return;
      session.requestAnimationFrame(tick);
      const pose = frame.getViewerPose(xr.space);
      if (!pose) return;
      const { wait } = this;
      if (wait.up) {
        wait.step(this.#last ? Math.min((now - this.#last) / 1000, LONGEST_STEP) : 0);
        // The world behind the dark doesn't run, unless it is being drawn there for the first time.
        if (wait.covers && this.#coming?.stage !== 'behind') {
          this.#wait(now, frame, pose);
          return;
        }
      }
      if (!this.#ready(now)) return;
      const started = performance.now();
      try {
        input.write(frame, pose, this.x.input);
        if (!this.#step(now)) return;
        // How long the first frames take says nothing about the rest.
        if (!this.#coming) {
          quality.reading = this.reading;
          quality.update(now, pose);
        }
        renderer.drawXR(this.x, frame, pose);
      } catch (error) {
        if (!this.#coming) this.#fail(error);
        else this.#coming.fail(error);
        return;
      }
      if (this.#coming && ++this.#coming.behind >= BEHIND) {
        const { done } = this.#coming;
        this.#coming = null;
        done();
      }
      this.live?.drawn(now, performance.now() - started);
      this.#edit?.drawn();
    };
    session.requestAnimationFrame(tick);
    return xr;
  }

  /**
   * A frame in which there is only the room. If a world has loaded, a part of the frame goes into getting it
   * ready.
   */
  #wait(now, frame, pose) {
    if (!this.#ready(now)) return;
    const { renderer, input } = this;
    const { nowhere } = this.wait;
    const dt = this.#last ? Math.min((now - this.#last) / 1000, LONGEST_STEP) : 0;
    this.#last = now;
    // No time passes for a world that isn't seen.
    this.#held[0] += dt;
    if (!this.#coming) this.#stand(true);
    try {
      input.write(frame, pose, nowhere.input);
      nowhere.input[abi.IN_TIME] = now / 1000;
      nowhere.input[abi.IN_DT] = dt;
      nowhere.input.set(settings.values, abi.IN_CHOICES);
      if (this.menu) {
        this.#ask(this.menu, nowhere);
        this.menu?.after(nowhere, renderer);
      }
      renderer.begin(nowhere);
      renderer.drawXR(nowhere, frame, pose);
      this.audio.listen(nowhere.input);
    } catch (error) {
      this.#fail(error);
      return;
    }
    if (!this.#coming) return;
    try {
      this.#getReady(now, frame, pose);
    } catch (error) {
      this.#coming?.fail(error);
    }
  }

  /** One step towards showing the world that is coming: its first frame, its meshes, its surfaces and files. */
  #getReady(now, frame, pose) {
    const { x, renderer } = this;
    const coming = this.#coming;
    coming.since ||= now;
    if (coming.stage === 'first') {
      this.input.write(frame, pose, x.input);
      x.input.set(settings.values, abi.IN_CHOICES);
      this.#stand(true);
      this.#run(now, 0);
      coming.stage = 'meshes';
      // It asks for its files now, and they can come while the rest goes on.
      if (x.out[abi.OUT_EVENTS]) this.#events();
      return;
    }
    if (coming.stage === 'meshes') {
      if (!x.syncSome(renderer, performance.now() + HANDING_OVER)) return;
      coming.stage = 'surfaces';
    }
    const took = now - coming.since;
    if ((renderer.prepare(x) > 0 && took < COMPILING) || (this.#loader.seeing && took < FILES)) return;
    coming.stage = 'behind';
  }

  /** Leaves the headset. */
  async leave() {
    await this.xr?.end();
  }

  #left() {
    this.xr = null;
    this.input = null;
    this.quality = null;
    this.wait.drop();
    // The page the person was going to is loaded like any other.
    this.#coming?.fail(new Error('The headset came off.'));
    this.#return();
    this.menu?.put(this.renderer);
    this.#stand(false);
    this.#last = 0;
    // Blending and the like would stay as the headset had them.
    this.x?.input.fill(0);
    this.#hear();
    this.#start();
    this.#options.onLeave?.();
  }

  /**
   * Stops everything and lets go of the page. The canvas can't be used again. Resolves once any
   * headset session is over and the browser has its WebGL context back.
   */
  async dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#opening++;
    this.#listeners.abort();
    this.#edit?.dispose();
    this.resized.disconnect();
    this.seen.disconnect();
    const { renderer } = this;
    renderer.onTexturesLost = null;
    this.#coming?.fail(new Error('The page was closed.'));
    this.#coming = null;
    this.#forgetBehind();
    this.#leaveBehind();
    this.#forgetBehind();
    this.controls.dispose();
    this.audio.dispose();
    await this.xr?.end();
    if (renderer.dispose) renderer.dispose();
    // A browser allows a page 8 to 16 contexts, and would otherwise keep this one until it collects garbage.
    else if (!renderer.gl.isContextLost()) renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  // Sound follows whoever can see the experience, and starts again only if it had been started.
  #hear() {
    const seen = this.xr ? this.xr.session.visibilityState !== 'hidden' : this.#shown && !document.hidden;
    if (!seen || this.error) this.audio.suspend();
    else if (this.#pressed) this.audio.resume();
  }

  // ── Frames ───────────────────────────────────────────────────────────────────────────────────

  #resize() {
    const canvas = this.#canvas;
    const sharp = Math.min(devicePixelRatio, SHARPEST[settings.quality]);
    const width = Math.max(1, Math.round(canvas.clientWidth * sharp));
    const height = Math.max(1, Math.round(canvas.clientHeight * sharp));
    if (width === canvas.width && height === canvas.height) return;
    canvas.width = width;
    canvas.height = height;
    // Changing the size clears the canvas, and the next frame comes after this one is shown.
    if (this.#drawn && !this.xr && !this.error) this.renderer.drawFlat(this.x);
  }

  #start() {
    if (this.#ticking) return;
    this.#ticking = true;
    this.#last = 0;
    requestAnimationFrame(this.#flat);
  }

  #flat = (now) => {
    if (!this.x || this.xr || this.error || !this.#shown) {
      this.#ticking = false;
      return;
    }
    requestAnimationFrame(this.#flat);
    if (!this.#ready(now)) return;
    const { width, height } = this.#canvas;
    const dt = this.#last ? Math.min((now - this.#last) / 1000, LONGEST_STEP) : 0;
    const started = performance.now();
    try {
      this.controls.write(this.x.input, width, height, dt);
      if (!this.#step(now)) return;
      this.renderer.drawFlat(this.x);
      this.#drawn = true;
    } catch (error) {
      this.#fail(error);
      return;
    }
    this.live?.drawn(now, performance.now() - started);
    this.#edit?.drawn();
  };

  /** Whether there is something to run and something to draw it with. */
  #ready(now) {
    if (!this.x || this.error) return false;
    if (!this.renderer.lost) {
      this.#lostAt = 0;
      return true;
    }
    // The experience waits, so nothing happens that nobody can see.
    this.#last = 0;
    this.#lostAt ||= now;
    if (now - this.#lostAt > LOST_FOR_GOOD) {
      this.#fail(new ExperienceError('graphics', 'The graphics stopped and did not come back.'));
    }
    return false;
  }

  /** Stops the experience for good, and the headset session with it. */
  #fail(error) {
    this.error = error;
    this.#music?.stop();
    this.#music = null;
    this.#tune = '';
    this.#hear();
    this.xr?.end();
    if (this.#options.onError) this.#options.onError(error);
    else console.error(error);
  }

  // The press that opened this experience was meant for the last one, so it stays hidden until it ends.
  #hush(input) {
    const held = this.#presses;
    let any = 0;
    for (let i = 0; i < 2; i++) {
      const hand = abi.IN_HANDS + i * abi.HAND_STRIDE;
      const still = (held[i] &= input[hand + abi.HAND_BUTTONS]);
      input[hand + abi.HAND_BUTTONS] -= still;
      if (still & abi.BTN_TRIGGER) input[hand + abi.HAND_TRIGGER] = 0;
      if (still & abi.BTN_SQUEEZE) input[hand + abi.HAND_SQUEEZE] = 0;
      const pointer = abi.IN_POINTERS + i * abi.POINTER_STRIDE;
      held[2 + i] &= input[pointer] === abi.POINTER_NONE ? 0 : 1;
      if (held[2 + i]) input[pointer] = abi.POINTER_NONE;
      any |= still | held[2 + i];
    }
    this.#hushed = any !== 0;
  }

  /** Runs the experience for one frame and does what it asked for. False if that closed it. */
  #step(now) {
    const { x, renderer } = this;
    const { input } = x;
    let dt = this.#last ? Math.min((now - this.#last) / 1000, LONGEST_STEP) : 0;
    this.#last = now;
    input[abi.IN_DT] = dt;
    input.set(settings.values, abi.IN_CHOICES);
    const menu = this.xr ? this.menu : null;
    const { wait } = this;
    const open = menu !== null && this.#ask(menu, x);
    if (this.xr) this.#stand(open || wait.waits);
    // The menu can be open in the room, which is none of the world's business.
    input[abi.IN_MENU_OPEN] = menu?.open && !wait.up ? 1 : 0;
    if (this.#hushed) this.#hush(input);
    // While it stands still no time passes for the experience, so nothing leaps when it goes on.
    if (this.#still) {
      this.#held[0] += dt;
      dt = 0;
    }
    if (!this.#run(now, dt)) return false;
    x.sync(renderer);
    menu?.after(x, renderer);
    renderer.begin(x);
    this.audio.listen(x.input);
    const pointed = x.outFloats[abi.OUT_POINTED];
    // Nothing under the cursor keeps the last distance; jumping back would move the ray, which
    // could find the thing again and flicker.
    if (pointed > 0) this.controls.pointed(pointed);
    this.controls.carried = x.out[abi.OUT_WALKS] !== 0;
    if (++this.frames === 1 && this.#options.onStart) renderer.ready().then(this.#options.onStart);
    if (x.out[abi.OUT_EVENTS]) this.#events();
    return this.x === x;
  }

  /** Has the experience work out its next frame, `dt` seconds on. False if it stopped. */
  #run(now, dt) {
    const { x } = this;
    const { input } = x;
    const menu = this.xr ? this.menu : null;
    input[abi.IN_TIME] = now / 1000 - this.#held[0];
    input[abi.IN_DT] = dt;
    input[abi.IN_BEAT] = this.#still ? this.#held[1] : this.#music?.playing ? this.#music.position() : abi.NO_BEAT;
    menu?.hide(input, this.wait.waits);
    try {
      x.frame();
    } catch (error) {
      // One that can't even begin isn't worth starting again. Its person goes back to where they were.
      if (this.#coming) {
        this.error = error;
        throw error;
      }
      // A trap leaves the experience's state locked, so there is no next frame. Live editing can
      // start it again, or wait in the headset for code that works.
      if (!this.live) {
        if (!this.#edit?.trapped(error)) throw error;
      } else if (!this.live.trapped(error)) this.error = error;
      return false;
    } finally {
      menu?.unhide(input);
    }
    return true;
  }

  /** Runs the menu for a frame. The experience must not suffer for a fault in it. */
  #ask(menu, x) {
    const state = this.#offers | (isLeaving() ? abi.MENU_LEAVING : 0)
      | abi.MENU_EDITS | (this.editing ? abi.MENU_EDITING : 0) | (this.changes ? abi.MENU_CHANGED : 0) | this.#fetching;
    try {
      return menu.before(x, state, this.quality.fps, this.wait);
    } catch (error) {
      console.error('The menu stopped:', error);
      menu.put(this.renderer);
      this.menu = null;
      return false;
    }
  }

  /** Stops the experience's time and its music, or lets them go on from there. */
  #stand(still) {
    if (still === this.#still) return;
    this.#still = still;
    const music = this.#music;
    if (still) {
      this.#held[1] = music?.playing ? music.position() : abi.NO_BEAT;
      music?.stop();
      return;
    }
    // A button that is still down was pressed on the menu.
    this.#presses.fill(~0);
    this.#hushed = true;
    if (music && this.#held[1] !== abi.NO_BEAT) music.resume(this.#held[1]);
  }

  // ── What the experience asks for ─────────────────────────────────────────────────────────────

  #events() {
    const { x } = this;
    const count = x.out[abi.OUT_EVENTS];
    // A callback may close the experience, and then there is nothing left to read from.
    for (let i = 0, at = 0; i < count && this.x === x; i++, at += abi.EVENT_STRIDE) {
      // Read through `x` each time: a text can grow the module's memory, which detaches views.
      const f = x.eventFloats;
      const a = x.events[at + 1];
      switch (x.events[at]) {
        case abi.EVENT_SOUND:
          // No place means inside the head, for the engine of what someone sits in.
          if (Number.isNaN(f[at + 4])) this.audio.play(a, f[at + 2], f[at + 3]);
          else this.audio.play(a, f[at + 2], f[at + 3], f[at + 4], f[at + 5], f[at + 6]);
          break;
        case abi.EVENT_HAPTIC:
          this.input?.pulse(a, f[at + 2], f[at + 3]);
          break;
        case abi.EVENT_LOAD: {
          const url = x.text(a);
          this.#load(url, x.events[at + 2], x.events[at + 3]);
          break;
        }
        case abi.EVENT_SAVE:
          this.#save(x.text(a), x.text(x.events[at + 2]));
          break;
        case abi.EVENT_MUSIC:
          this.#playMusic(f[at + 1], x.events[at + 2], f[at + 3]);
          break;
        case abi.EVENT_SONG:
          this.#playSong(x.text(a), f[at + 2], f[at + 3], f[at + 4], f[at + 5]);
          break;
        case abi.EVENT_VOLUME:
          this.#music?.setVolume(f[at + 1]);
          break;
        case abi.EVENT_LOG:
          console.log(x.text(a));
          break;
        case abi.EVENT_EXIT:
          this.xr?.end();
          break;
        case abi.EVENT_NAVIGATE:
          this.#navigate(x.text(a));
          break;
        case abi.EVENT_CHOOSE:
          settings.choose(a, f[at + 2]);
          break;
        case abi.EVENT_BACK:
          this.back();
          break;
        case abi.EVENT_HOME:
          this.goHome();
          break;
        case abi.EVENT_EDIT:
          this.#change(a);
          break;
        default:
      }
    }
  }

  #navigate(link) {
    if (!URL.canParse(link, this.base)) return;
    const url = new URL(link, this.base);
    if (!/^https?:$/.test(url.protocol)) return;
    this.#follow(url);
  }

  #follow(url) {
    if (this.#options.onNavigate) this.#options.onNavigate(url);
    else follow(this, url);
  }

  async #playMusic(bpm, seed, volume) {
    if (!this.#changeTune(`${bpm} ${seed} ${volume}`) || !(bpm > 0)) return;
    this.#played = ['music', bpm, seed, volume];
    const tune = this.#tune;
    const { createTrack } = await import('./audio/music.js');
    if (this.#tune === tune) await this.#startMusic(createTrack({ audio: this.audio, bpm, seed, volume }));
  }

  async #playSong(url, bpm, offset, volume, from) {
    const tune = `${url} ${bpm} ${offset} ${volume} ${from}`;
    if (!this.#changeTune(tune)) return;
    this.#played = ['song', url, bpm, offset, volume, from];
    try {
      const { createSong } = await import('./audio/song.js');
      if (this.#tune !== tune) return;
      await this.#startMusic(createSong({ audio: this.audio, url: new URL(url, this.base), bpm, offset, volume, from }));
    } catch (error) {
      // The experience goes on without it.
      console.error(error);
    }
  }

  /** Stops what is playing. False if it is the same tune, which a rebuilt experience asked for again. */
  #changeTune(tune) {
    const kept = this.#tuneKept && tune === this.#tune;
    this.#tuneKept = false;
    if (kept) return false;
    this.#tune = tune;
    this.#played = null;
    this.#music?.stop();
    this.#music = null;
    return true;
  }

  async #startMusic(music) {
    this.#music = music;
    await music.ready;
    // Sound may still be waiting for a press.
    while (this.#music === music && (this.#still || !music.start())) await new Promise((done) => setTimeout(done, 100));
  }

  // Storage throws in private windows and when full. Losing a high score is better than stopping.
  #save(key, value) {
    try {
      localStorage.setItem((key.startsWith(OURS) ? '' : this.#prefix) + key, value);
    } catch { /* see above */ }
  }

  /** What the running experience saved on earlier visits, and what the engine did about the person, as pairs. */
  saved() {
    const pairs = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith(this.#prefix)) pairs.push([key.slice(this.#prefix.length), localStorage.getItem(key)]);
        else if (key.startsWith(OURS)) pairs.push([key, localStorage.getItem(key)]);
      }
    } catch { /* see above */ }
    return pairs;
  }

  /** Hands an experience what it saved on earlier visits. */
  restoreSaved(x) {
    for (const [key, value] of this.saved()) x.restore(key, value);
  }
}

/**
 * Runs the experience at `wasmUrl` in `canvas`. Resolves to the app once it is loaded.
 *
 * Rejects with an `ExperienceError`.
 *
 * Options: `renderer` ('webgl2' or 'webgpu'), `font` (atlas URL), `base` (what its own files and links
 * are relative to, if not this page), `home` (where the menu's "All worlds" goes), `menu` (false leaves
 * the headset's menu out), `controls` (see `createFlatControls`), and the callbacks `onStart()` once there is something to see, `onError(error)`,
 * `onLeave()` and `onNavigate(url)`. Without `onNavigate`, links are followed as in navigate.js.
 */
export async function run(canvas, wasmUrl, options = {}) {
  prepare();
  const renderer = await pickRenderer(canvas, options);
  if (!renderer) {
    throw new ExperienceError('graphics', 'This browser cannot show 3D graphics. It needs WebGL2.');
  }
  const app = new App(canvas, renderer, options);
  try {
    await app.open(wasmUrl, options.base && { base: options.base });
    // Fetched early, so that it is there when a session opens.
    if (globalThis.navigator?.xr) app.renderer.ready().then(() => app.prepareMenu());
  } catch (error) {
    app.dispose();
    throw error;
  }
  // The bridge in tools/live marks the pages it serves. A published page has no mark.
  if (document.querySelector('meta[name="bxr-live"]')) (await import('./live/index.js')).start(app, canvas);
  return app;
}
