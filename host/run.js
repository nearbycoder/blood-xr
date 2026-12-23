// Puts an experience on a page: a canvas you can look around in, and a way into the headset.
import * as abi from './abi.js';
import { createLoader } from './assets/index.js';
import { createAudio } from './audio/audio.js';
import { Experience } from './core.js';
import { createFlatControls } from './flat/controls.js';
import { createGLRenderer } from './gl/renderer.js';
import { createQuality } from './xr/adapt.js';
import { createXRInput } from './xr/input.js';
import { openSession } from './xr/session.js';

const LONGEST_STEP = 0.1; // seconds; a stalled tab must not become one giant step
const SHARPEST = 2; // canvas pixels per CSS pixel; phones report 3, which costs twice the pixels for little

async function pickRenderer(canvas, { renderer = 'webgl2', font }) {
  if (renderer === 'webgpu') {
    const { createGPURenderer } = await import('./gpu/renderer.js');
    const gpu = await createGPURenderer(canvas, { xr: Boolean(navigator.xr), ...(font && { font }) });
    if (gpu) return gpu;
  }
  return createGLRenderer(canvas, { font });
}

class App {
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
  #options;
  #canvas;
  #loader = null;
  #textures = new Map();
  /** Files the renderer and the sound hold, by kind and id, and those kept from before a swap. */
  #held = new Map();
  #kept = new Map();
  #prefix = '';
  #last = 0;
  #music = null;
  #tune = '';
  #tuneKept = false;
  #shown = true;
  #ticking = false;
  #opening = 0;
  #listeners = new AbortController();

  constructor(canvas, renderer, options) {
    this.#canvas = canvas;
    this.#options = options;
    this.renderer = renderer;
    this.audio = createAudio();
    this.controls = createFlatControls(canvas, options.controls);
    renderer.onTexturesLost = (ids) => {
      for (const id of ids) this.#loader?.handle(this.#textures.get(id), abi.LOAD_TEXTURE, id);
    };

    const { signal } = this.#listeners;
    // Browsers only allow sound after a press. On a page with several experiences, only the one
    // that was pressed should make any.
    const wake = () => this.audio.resume();
    canvas.addEventListener('pointerdown', wake, { signal });
    canvas.addEventListener('pointerup', wake, { signal });
    canvas.addEventListener('keydown', wake, { signal });

    this.resized = new ResizeObserver(() => this.#resize());
    this.resized.observe(canvas);
    this.#resize();
    // Off screen, an experience costs nothing.
    this.seen = new IntersectionObserver(([entry]) => {
      this.#shown = entry.isIntersecting;
      if (this.#shown) this.#start();
      else if (!this.xr) this.audio.suspend();
    });
    this.seen.observe(canvas);
  }

  /** The XRSession, while in a headset. */
  get session() { return this.xr?.session ?? null; }

  /**
   * Replaces the running experience, keeping the canvas, the sound and any headset session. If the
   * new one can't be loaded, the old one carries on.
   */
  async open(url) {
    const turn = ++this.#opening;
    const wasm = fetch(url);
    const next = await Experience.load(wasm);
    const build = (await wasm).headers.get('x-bxr-build');
    if (turn !== this.#opening) {
      next.free();
      return;
    }
    this.#close();
    this.#last = 0;
    this.url = new URL(url, document.baseURI);
    this.build = build;
    this.#prefix = `bxr:${this.url.pathname}:`;
    this.restoreSaved(next);
    this.#adopt(next);
    this.live?.opened();
  }

  #adopt(next) {
    this.#loader?.dispose();
    this.#textures.clear();
    this.x = next;
    this.error = null;
    const experience = {
      loaded: (kind, id, radius, triangles) => {
        this.#held.set(`${kind} ${id}`, { url: next.loads.get(`${kind} ${id}`), radius, triangles });
        next.loaded(kind, id, radius, triangles);
      },
    };
    this.#loader = createLoader({ renderer: this.renderer, experience, audio: this.audio });
    this.#start();
  }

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
    this.#kept = next.loads.size ? new Map() : this.#held;
    this.#held = new Map();
    this.#tuneKept = true;
    this.#adopt(next);
    for (const [key, url] of next.loads) this.#load(url, ...key.split(' ').map(Number));
    return old;
  }

  #load(url, kind, id) {
    const key = `${kind} ${id}`;
    this.x.loads.set(key, url);
    if (kind === abi.LOAD_TEXTURE) this.#textures.set(id, url);
    const kept = this.#kept.get(key);
    if (kept?.url === url) {
      this.#held.set(key, kept);
      this.x.loaded(kind, id, kept.radius, kept.triangles);
    } else this.#loader.handle(url, kind, id);
  }

  #close() {
    this.#loader?.dispose();
    this.#loader = null;
    this.#textures.clear();
    this.#music?.stop();
    this.#music = null;
    this.#tune = '';
    this.#held = new Map();
    this.#kept = new Map();
    // A trap leaves its state locked, and freeing that would trap again. Its memory goes with it.
    if (!this.error) this.x?.free();
    this.x = null;
  }

  /** Enters the headset. Call it straight from a click. Rejects with a `SessionError`. */
  async enter(mode = 'immersive-vr') {
    const { renderer, x } = this;
    const opening = openSession({ mode, wants: x.wants, targetHz: x.targetHz, renderer, onEnd: () => this.#left() });
    this.audio.resume();
    const xr = await opening;
    const { session } = xr;
    const input = createXRInput(session, xr.space, xr);
    const quality = createQuality(xr, renderer);
    this.xr = xr;
    this.input = input;
    this.#last = 0;
    const tick = (now, frame) => {
      if (xr.ended) return;
      session.requestAnimationFrame(tick);
      const pose = frame.getViewerPose(xr.space);
      if (!pose || !this.x) return;
      const started = performance.now();
      input.write(frame, pose, this.x.input);
      if (!this.#step(now)) return;
      quality.update(now, pose);
      renderer.drawXR(this.x, frame, pose);
      this.live?.drawn(now, performance.now() - started);
    };
    session.requestAnimationFrame(tick);
    return xr;
  }

  /** Leaves the headset. */
  async leave() {
    await this.xr?.end();
  }

  #left() {
    this.xr = null;
    this.input = null;
    this.#last = 0;
    this.#start();
    this.#options.onLeave?.();
  }

  /** Stops everything and lets go of the page. The canvas can't be used again. */
  dispose() {
    this.#opening++;
    this.#listeners.abort();
    this.resized.disconnect();
    this.seen.disconnect();
    this.xr?.end();
    this.#close();
    this.controls.dispose();
    this.audio.dispose();
  }

  // ── Frames ───────────────────────────────────────────────────────────────────────────────────

  #resize() {
    const canvas = this.#canvas;
    const sharp = Math.min(devicePixelRatio, SHARPEST);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * sharp));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * sharp));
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
    const { width, height } = this.#canvas;
    const dt = this.#last ? Math.min((now - this.#last) / 1000, LONGEST_STEP) : 0;
    const started = performance.now();
    this.controls.write(this.x.input, width, height, dt);
    if (!this.#step(now)) return;
    this.renderer.drawFlat(this.x);
    this.live?.drawn(now, performance.now() - started);
  };

  /** Runs the experience for one frame and does what it asked for. False once it has failed. */
  #step(now) {
    const { x, renderer } = this;
    if (this.error) return false;
    const { input } = x;
    input[abi.IN_TIME] = now / 1000;
    input[abi.IN_DT] = this.#last ? Math.min((now - this.#last) / 1000, LONGEST_STEP) : 0;
    input[abi.IN_BEAT] = this.#music?.playing ? this.#music.position() : abi.NO_BEAT;
    this.#last = now;
    try {
      x.frame();
    } catch (error) {
      // A trap leaves the experience's state locked, so there is no next frame. Live editing can
      // start it again, or wait in the headset for code that works.
      if (this.live) {
        if (!this.live.trapped(error)) this.error = error;
        return false;
      }
      this.error = error;
      this.xr?.end();
      if (this.#options.onError) this.#options.onError(error);
      else console.error(error);
      return false;
    }
    x.sync(renderer);
    renderer.begin(x);
    this.audio.listen(x.input);
    const pointed = x.outFloats[abi.OUT_POINTED];
    // Nothing under the cursor keeps the last distance; jumping back would move the ray, which
    // could find the thing again and flicker.
    if (pointed > 0) this.controls.distance = pointed;
    this.frames++;
    if (x.out[abi.OUT_EVENTS]) this.#events();
    return true;
  }

  // ── What the experience asks for ─────────────────────────────────────────────────────────────

  #events() {
    const { x } = this;
    const count = x.out[abi.OUT_EVENTS];
    for (let i = 0, at = 0; i < count; i++, at += abi.EVENT_STRIDE) {
      // Read through `x` each time: a text can grow the module's memory, which detaches views.
      const f = x.eventFloats;
      const a = x.events[at + 1];
      switch (x.events[at]) {
        case abi.EVENT_SOUND:
          this.audio.play(a, f[at + 2], f[at + 3], f[at + 4], f[at + 5], f[at + 6]);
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
        case abi.EVENT_LOG:
          console.log(x.text(a));
          break;
        case abi.EVENT_EXIT:
          this.xr?.end();
          break;
        case abi.EVENT_NAVIGATE:
          this.#navigate(x.text(a));
          break;
        default:
      }
    }
  }

  #navigate(link) {
    const url = new URL(link, document.baseURI);
    if (!/^https?:$/.test(url.protocol)) return;
    if (this.#options.onNavigate) this.#options.onNavigate(url);
    else location.assign(url);
  }

  async #playMusic(bpm, seed, volume) {
    const tune = `${bpm} ${seed} ${volume}`;
    const kept = this.#tuneKept && tune === this.#tune;
    this.#tuneKept = false;
    this.#tune = tune;
    if (kept) return;
    this.#music?.stop();
    this.#music = null;
    if (!(bpm > 0)) return;
    const { createTrack } = await import('./audio/music.js');
    const track = createTrack({ audio: this.audio, bpm, seed, volume });
    this.#music = track;
    await track.ready;
    // Sound may still be waiting for a press.
    while (this.#music === track && !track.start()) await new Promise((done) => setTimeout(done, 100));
  }

  // Storage throws in private windows and when full. Losing a high score is better than stopping.
  #save(key, value) {
    try {
      localStorage.setItem(this.#prefix + key, value);
    } catch { /* see above */ }
  }

  /** Hands an experience what it saved on earlier visits. */
  restoreSaved(x) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith(this.#prefix)) x.restore(key.slice(this.#prefix.length), localStorage.getItem(key));
      }
    } catch { /* see above */ }
  }
}

/**
 * Runs the experience at `wasmUrl` in `canvas`. Resolves to the app once it is loaded.
 *
 * Options: `renderer` ('webgl2' or 'webgpu'), `font` (atlas URL), `controls` (see
 * `createFlatControls`), and the callbacks `onError(error)`, `onLeave()` and `onNavigate(url)`.
 */
export async function run(canvas, wasmUrl, options = {}) {
  const renderer = await pickRenderer(canvas, options);
  if (!renderer) throw new Error('This browser has no WebGL2, which Blood XR needs.');
  const app = new App(canvas, renderer, options);
  try {
    await app.open(wasmUrl);
  } catch (error) {
    app.dispose();
    throw error;
  }
  // The bridge in tools/live marks the pages it serves. A published page has no mark.
  if (document.querySelector('meta[name="bxr-live"]')) (await import('./live/index.js')).start(app, canvas);
  return app;
}
