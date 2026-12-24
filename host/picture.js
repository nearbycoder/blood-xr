// Pictures of what somebody sees, for a card or for an agent. Nothing here runs until one is asked for.
import * as abi from './abi.js';

/**
 * Copies the view to a small canvas, in the same task as the frame it was drawn in. A headset's own
 * picture can't be read back, so there the left eye's view is drawn again on the page. `draws` leaves out
 * what comes after that many draw calls. With `shape`, width over height, the middle is cut out.
 */
export function copyView(renderer, x, canvas, { size, draws, shape, inside = x.input[abi.IN_MODE] !== 0 }) {
  const { width, height } = canvas;
  if (inside) {
    const p = abi.IN_VIEWS + 16;
    const aspect = Math.abs(x.input[p + 5] / x.input[p]) || 1;
    canvas.width = Math.max(1024, size);
    canvas.height = Math.round(canvas.width / aspect);
    const all = x.out[abi.OUT_DRAWS];
    if (draws !== undefined) x.out[abi.OUT_DRAWS] = draws;
    // Nor is the menu part of the world.
    const { overlay } = renderer;
    renderer.overlay = null;
    renderer.drawFlat(x);
    renderer.overlay = overlay;
    x.out[abi.OUT_DRAWS] = all;
  }
  let [w, h] = [canvas.width, canvas.height];
  if (shape) { if (w / h > shape) w = h * shape; else h = w / shape; }
  const k = Math.min(1, size / Math.max(w, h));
  const copy = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  copy.getContext('2d').drawImage(canvas, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h, 0, 0, copy.width, copy.height);
  // Setting a size clears the canvas, so only when it was changed.
  if (inside) Object.assign(canvas, { width, height });
  return copy;
}

/** What is on a canvas as a `data:` address. */
export async function encode(canvas, type, quality) {
  const blob = await canvas.convertToBlob({ type, quality });
  return new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(r.result);
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });
}
