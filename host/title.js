// The name of the next world, for the room between worlds: a picture that the browser makes, so that it is in
// the site's own lettering and can be in any script the device has letters for. engine/menu/wait.blood hangs it.
import * as abi from './abi.js';

const FACE = new URL('../assets/font/anybody-800.woff2', import.meta.url);
/** Pixels, and how high a capital is among them. `NAME_*` in wait.blood says how large it hangs there. */
const WIDE = 1280, TALL = 256, CAPITAL = 142;
const INK = '#f3e6da';

let face = null, canvas = null;

/** Fetches the lettering. Until it is there, and if it can't be had, the system's heaviest does. */
export function lettering() {
  face ??= (async () => {
    try { document.fonts.add(await new FontFace('Blood XR name', `url(${FACE})`, { weight: '800', stretch: '80% 150%' }).load()); } catch { /* see above */ }
  })();
  return face;
}

/** A picture of `name`, as large as it fits. It is the same canvas every time. */
export function title(name) {
  canvas ??= Object.assign(document.createElement('canvas'), { width: WIDE, height: TALL });
  const c = canvas.getContext('2d');
  c.reset?.();
  c.clearRect(0, 0, WIDE, TALL);
  c.textAlign = 'center';
  c.fillStyle = INK;
  // The widest letters first: a short name should be as proud as a long one.
  let size = 200;
  const set = () => { c.font = `800 ${size}px "Blood XR name", Impact, system-ui, sans-serif`; };
  c.fontStretch = 'ultra-expanded';
  c.letterSpacing = '-3px';
  set();
  const m = c.measureText('H');
  size *= CAPITAL / (m.actualBoundingBoxAscent || 140);
  set();
  const wide = c.measureText(name).width;
  if (wide > WIDE - 24) { size *= (WIDE - 24) / wide; set(); }
  const high = c.measureText('H').actualBoundingBoxAscent;
  c.fillText(name, WIDE / 2, (TALL + high) / 2);
  return canvas;
}

export const TITLE = abi.TEX_OVERLAY;
