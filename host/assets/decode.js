// Fetches a file and turns it into data for the GPU. Runs in the worker, or on the page when there
// is no worker.
import { roomPicture } from './room.js';
import { AssetError, fetchBytes } from './fetch.js';
import { loadGltf } from './gltf.js';
import { decodeKtx2, isKtx2 } from './ktx2.js';
import { KINDS, squeeze } from './squeeze.js';

/** `{ value, transfer }`: transferring the buffers makes the trip back from the worker free. */
export async function decode(kind, url, support) {
  if (kind === 'mesh') {
    const value = await loadGltf(await fetchBytes(url), (uri) => fetchBytes(new URL(uri, url).href));
    return { value, transfer: [value.vertices.buffer, value.indices.buffer] };
  }
  const value = url.startsWith('bxr-room:') ? roomPicture(url) : await prepare(await decodeTexture(await fetchBytes(url), support), new URL(url).hash.slice(1), support);
  const transfer = value.levels ? [...new Set(value.levels.map((level) => level.buffer))] : [value];
  return { value, transfer };
}

/** Compresses an image whose URL ends in `#colour`, `#plain` or `#shape`. Others go to the GPU as they are. */
async function prepare(image, kind, support) {
  if (!KINDS.includes(kind) || image.levels) return image;
  const { width, height } = image;
  const canvas = globalThis.OffscreenCanvas ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  image.close();
  return squeeze(context.getImageData(0, 0, width, height).data, width, height, kind, support);
}

async function decodeTexture(bytes, support) {
  if (isKtx2(bytes)) {
    const texture = await decodeKtx2(bytes, support);
    return texture.pixels ? bitmap(new ImageData(texture.pixels, texture.width, texture.height)) : texture;
  }
  const start = String.fromCharCode(...bytes.subarray(0, 64));
  if (start.startsWith('\xabKTX 11')) throw new AssetError('this is a KTX 1 file; convert it to KTX2');
  if (/^(\xef\xbb\xbf)?\s*</.test(start)) throw new AssetError('this is SVG, XML or a web page, not a PNG, JPEG, WebP, AVIF or KTX2 image');
  let image;
  try {
    image = await bitmap(new Blob([bytes]));
  } catch {
    throw new AssetError('the browser could not read this image');
  }
  const { width, height } = image;
  const scale = support.maxSize / Math.max(width, height);
  if (scale >= 1) return image;
  const smaller = await bitmap(image, {
    resizeWidth: Math.max(Math.floor(width * scale), 1),
    resizeHeight: Math.max(Math.floor(height * scale), 1),
    resizeQuality: 'high',
  });
  image.close();
  return smaller;
}

// Colour stays as it is in the file: the shader does its own blending and colour conversion.
const bitmap = (source, options) =>
  createImageBitmap(source, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...options });
