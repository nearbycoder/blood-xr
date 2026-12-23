// Holds the frame rate by giving up sharpness: edges first (foveation), then all over (viewport
// scale). Frame intervals say when a frame was late but not how much time was to spare, so the only
// way to learn that quality can come back is to try it. A failed try doubles the wait before the
// next, which is what stops it from swinging back and forth.

const STEP = 1 / 3; // foveation: runtimes map 0..1 onto a few levels, so finer steps do nothing
const SCALE_STEP = 0.1;
const WINDOW_MS = 1000;
// The mean interval over a window, against the target. Between the first two, nothing changes.
const ON_TIME = 1.04;
const LATE = 1.1; // about 1 frame in 10 missed
const VERY_LATE = 1.5;
const FIRST_WAIT_MS = 8_000;
const LONGEST_WAIT_MS = 240_000;

/**
 * Chooses quality from frame intervals. Pure: no clock, no device.
 *
 * `foveation` and `scale` are the best it may choose, and where it starts.
 */
export function createAdapt({ foveation = 0, scale = 1, minScale = 0.7, canFoveate = true } = {}) {
  const levels = [{ foveation, scale }];
  if (canFoveate) {
    for (let f = foveation + STEP; f < 1 + STEP / 2; f += STEP) levels.push({ foveation: Math.min(f, 1), scale });
  }
  const strongest = levels[levels.length - 1].foveation;
  for (let s = scale - SCALE_STEP; s > minScale - SCALE_STEP / 2; s -= SCALE_STEP) {
    levels.push({ foveation: strongest, scale: s });
  }

  return new Adapt(levels);
}

class Adapt {
  constructor(levels) {
    this.steps = levels;
    this.level = 0;
    this.foveation = levels[0].foveation;
    this.scale = levels[0].scale;
    // Numbers that change every frame live here, where writing one allocates nothing: the sum of
    // this window's intervals in units of the target, and on-time milliseconds since the last late
    // window or change.
    this.running = new Float64Array(2);
    this.count = 0;
    this.lateWindows = 0;
    this.settling = true; // the first second is loading and warming up
    this.wait = FIRST_WAIT_MS;
    this.trying = false; // the last change was upwards and has not proved itself
  }

  get levels() { return this.steps.length; }

  /** Takes one frame's interval. Returns true when `foveation` or `scale` changed. */
  update(ms, targetMs) {
    if (!(ms > 0) || !(targetMs > 0)) return false;
    const { running } = this;
    // One long hitch, such as loading, says nothing about steady cost. Count it as two misses.
    running[0] += Math.min(ms / targetMs, 3);
    this.count++;
    if (running[0] * targetMs < WINDOW_MS) return false;
    const mean = running[0] / this.count;
    const span = running[0] * targetMs;
    running[0] = 0;
    this.count = 0;
    if (this.settling) {
      // Frames already in flight when quality changed belong to the old setting.
      this.settling = false;
      return false;
    }
    return mean > LATE ? this.#late(mean > VERY_LATE) : this.#fine(mean, span);
  }

  #late(bad) {
    this.running[1] = 0;
    if (++this.lateWindows < 2 && !bad) return false;
    if (!this.trying) return this.#move(this.level + (bad ? 2 : 1));
    // Back to the level that held, and no further.
    this.wait = Math.min(this.wait * 2, LONGEST_WAIT_MS);
    this.trying = false;
    return this.#move(this.level + 1);
  }

  #fine(mean, span) {
    this.lateWindows = 0;
    if (mean > ON_TIME) return false;
    const good = (this.running[1] += span);
    if (this.trying && good >= FIRST_WAIT_MS * 2) {
      this.trying = false;
      this.wait = Math.max(FIRST_WAIT_MS, this.wait / 2);
    }
    if (this.level === 0 || this.trying || good < this.wait) return false;
    this.trying = true;
    return this.#move(this.level - 1);
  }

  #move(to) {
    const before = this.level;
    this.level = Math.max(0, Math.min(this.steps.length - 1, to));
    this.foveation = this.steps[this.level].foveation;
    this.scale = this.steps[this.level].scale;
    this.lateWindows = 0;
    this.running[1] = 0;
    this.settling = true;
    return this.level !== before;
  }
}

const COMMON_HZ = [60, 72, 80, 90, 96, 100, 120];

/**
 * Works out the refresh rate from frame intervals, for browsers that don't report it. Chrome keeps
 * `supportedFrameRates` behind a flag, so this is the normal case on Android XR.
 */
export function createRefreshMeter() {
  const window = new Float32Array(64);
  let n = 0;
  return {
    /** 0 until there is enough evidence. */
    hz: 0,
    /** Takes one interval. Returns true when `hz` may have changed. */
    sample(ms) {
      window[n++] = ms;
      if (n < window.length) return false;
      n = 0;
      window.sort();
      // Only a steady cadence is evidence; a struggling one would read as a slower display.
      if (!(window[16] > 0) || window[48] > window[16] * 1.2) return false;
      // Some browsers stamp frames when they get round to them, so average the wobble away.
      let total = 0;
      for (let i = 16; i < 48; i++) total += window[i];
      let rate = 32000 / total;
      // Compositors halve or third the cadence of an app that keeps missing. No headset display
      // runs this slowly, so read it as a multiple.
      let times = 1;
      while (rate * times < 55) times++;
      rate *= times;
      this.hz = rate;
      let gap = rate * 0.03;
      for (let i = 0; i < COMMON_HZ.length; i++) {
        const away = Math.abs(COMMON_HZ[i] - rate);
        if (away < gap) {
          gap = away;
          this.hz = COMMON_HZ[i];
        }
      }
      return true;
    },
  };
}

function setFoveation(session, value) {
  const { layers, baseLayer } = session.renderState;
  if (baseLayer && 'fixedFoveation' in baseLayer) baseLayer.fixedFoveation = value;
  if (!layers) return;
  for (let i = 0; i < layers.length; i++) {
    if ('fixedFoveation' in layers[i]) layers[i].fixedFoveation = value;
  }
}

/**
 * Applies `createAdapt` to an open session. `xr` is what `openSession` returned. Call
 * `update(now, pose)` once per headset frame, before the renderer asks for its viewports.
 */
export function createQuality(xr, renderer = null) {
  const { session, profile } = xr;
  const adapt = createAdapt({
    foveation: profile.foveation,
    minScale: profile.minScale,
    canFoveate: renderer?.capabilities?.foveation ?? true,
  });
  const meter = createRefreshMeter();
  const last = new Float64Array(1);
  let given = adapt.foveation, reading = false;
  /** Tells the headset how strongly to foveate, if that has changed. */
  const foveate = () => {
    const want = reading ? Math.min(adapt.foveation, STEP) : adapt.foveation;
    if (want === given) return;
    given = want;
    // A renderer that can replace its layer has to know the setting, to carry it over.
    if (renderer && 'foveation' in renderer) renderer.foveation = want;
    else setFoveation(session, want);
  };
  return {
    /** Set while someone has words to read that may be off to the side, where foveation is strongest. */
    get reading() { return reading; },
    set reading(on) {
      reading = on;
      foveate();
    },
    get foveation() { return given; },
    get scale() { return adapt.scale; },
    get level() { return adapt.level; },

    update(now, pose) {
      const ms = now - last[0];
      last[0] = now;
      // After a pause there is no interval to judge, and a covered session is throttled on purpose.
      if (xr.visible && ms > 0 && ms < 250) {
        if (meter.sample(ms)) xr.measuredHz = meter.hz;
        const hz = xr.refreshHz;
        if (hz && adapt.update(ms, 1000 / hz)) foveate();
      }
      const { views } = pose;
      for (let i = 0; i < views.length; i++) {
        const view = views[i];
        if (!view.requestViewportScale) return;
        // The browser sees GPU load, which intervals can't show, so its advice wins when lower.
        const advised = view.recommendedViewportScale;
        view.requestViewportScale(advised > 0 && advised < adapt.scale ? advised : adapt.scale);
      }
    },
  };
}
