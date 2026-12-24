// The pictures of somebody's own worlds, as the headset's menu and the room between worlds can show them.
// Those are drawn like a world, with light in it, so a picture has to be made ready for that first.
import { OVERLAY_PEAK } from '../abi.js';

/** Pixels of the one in the room between worlds, where it is about 19 degrees wide. */
const WIDE = 480, TALL = 270;

/** What each byte of a picture has to be for the renderer's curve, x / (1 + x), to show it as it was. */
const straight = Uint8ClampedArray.from({ length: 256 }, (_, i) => {
  const s = i / 255;
  const light = Math.min(s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4, OVERLAY_PEAK / (1 + OVERLAY_PEAK));
  const v = light / (1 - light) / OVERLAY_PEAK;
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
});

/** A picture that is kept as a `data:` address. */
const bytesOf = (url) => new Blob([Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0))]);

/** A place to draw them. */
export const sheetOf = (width, height) => new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });

/**
 * Draws one on `sheet`: a `data:` address, or a file, of which as much is shown as has the right shape. Rejects if it
 * is no picture.
 */
export async function draw(sheet, picture, x, y, width, height) {
  const own = typeof picture === 'string';
  const image = await createImageBitmap(own ? bytesOf(picture) : picture, own ? { resizeWidth: width, resizeHeight: height, resizeQuality: 'medium' } : {});
  const k = Math.min(image.width / width, image.height / height);
  sheet.imageSmoothingQuality = 'high';
  sheet.drawImage(image, (image.width - width * k) / 2, (image.height - height * k) / 2, width * k, height * k, x, y, width, height);
  image.close();
  const pixels = sheet.getImageData(x, y, width, height);
  const { data } = pixels;
  for (let k = 0; k < data.length; k++) if (k % 4 !== 3) data[k] = straight[data[k]];
  sheet.putImageData(pixels, x, y);
}

/** The picture of a world somebody is on the way to, or null. */
export async function shotOf(picture) {
  if (!picture) return null;
  try {
    const sheet = sheetOf(WIDE, TALL);
    await draw(sheet, picture, 0, 0, WIDE, TALL);
    return sheet.canvas;
  } catch { return null; }
}
