// Loads meshes, textures and sounds. Fetching, parsing and decoding happen in a worker, so a frame
// only ever pays for the upload.
import { LOAD_MESH, LOAD_SOUND, LOAD_TEXTURE } from '../abi.js';
import { AssetError, fetchBytes } from './fetch.js';
import { textureSupport } from './ktx2.js';

export { AssetError, textureSupport };

const RETRY_MS = 1000;
/** A little over a frame at 90 Hz, so that two uploads never land in the same frame. */
const UPLOAD_GAP_MS = 12;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// ── Worker ──────────────────────────────────────────────────────────────────────────────────────

let worker; // undefined until first used, null when workers don't work here
let ready = false;
let nextJob = 1;
const jobs = new Map();

function startWorker() {
  const url = new URL('./worker.js', import.meta.url).href;
  try {
    worker = new Worker(url, { type: 'module' });
  } catch {
    // A worker script must share the page's origin. A blob does, and may import from elsewhere.
    try {
      const blob = URL.createObjectURL(new Blob([`import ${JSON.stringify(url)};`], { type: 'text/javascript' }));
      worker = new Worker(blob, { type: 'module' });
    } catch {
      worker = null;
      return;
    }
  }
  worker.onmessage = ({ data }) => {
    if (data.ready) {
      ready = true;
      return;
    }
    const job = jobs.get(data.id);
    jobs.delete(data.id);
    if (data.error === undefined) job.resolve(data.value);
    else job.reject(new AssetError(data.error, data.retry));
  };
  worker.onerror = (e) => {
    e.preventDefault();
    worker.terminate();
    // One that never started won't start next time. One that died later is worth replacing.
    worker = ready ? undefined : null;
    ready = false;
    const stranded = [...jobs.values()];
    jobs.clear();
    for (const { kind, url: from, support, resolve } of stranded) resolve(decodeHere(kind, from, support));
  };
}

async function decodeHere(kind, url, support) {
  const { decode } = await import('./decode.js');
  return (await decode(kind, url, support)).value;
}

function decodeAway(kind, url, support) {
  if (worker === undefined) startWorker();
  if (!worker) return decodeHere(kind, url, support);
  return new Promise((resolve, reject) => {
    const id = nextJob++;
    jobs.set(id, { kind, url, support, resolve, reject });
    worker.postMessage({ id, kind, url, support });
  });
}

// ── Single files ────────────────────────────────────────────────────────────────────────────────

const absolute = (url, base = globalThis.document?.baseURI) => new URL(url, base).href;

/** A glTF or GLB as one mesh: `{ vertices, indices, radius, warnings }`. Vertices are pos3 normal3 uv2. */
export async function loadMesh(url) {
  return decodeAway('mesh', absolute(url));
}

/**
 * An image or KTX2 file as a source for `renderer.setTexture`: an ImageBitmap, or
 * `{ format, width, height, levels }`. `target` is the WebGL2 context or GPUDevice it is for, and
 * decides whether `format` is a WebGL enum or a WebGPU format name.
 */
export async function loadTexture(url, target) {
  return decodeAway('texture', absolute(url), textureSupport(target));
}

/** A sound file's bytes, as the ArrayBuffer `audio.load` decodes. */
export async function loadSound(url) {
  return (await fetchBytes(absolute(url))).buffer;
}

// ── Loader ──────────────────────────────────────────────────────────────────────────────────────

const NAMES = { [LOAD_MESH]: 'mesh', [LOAD_TEXTURE]: 'texture', [LOAD_SOUND]: 'sound' };
const PLACEHOLDER_RADIUS = 0.1;

/** A small octahedron: plainly not the real thing, and too small to block a view. */
function placeholderMesh() {
  const vertices = new Float32Array(8 * 3 * 8);
  const n = 1 / Math.sqrt(3);
  let at = 0;
  for (let face = 0; face < 8; face++) {
    const x = face & 1 ? -1 : 1;
    const y = face & 2 ? -1 : 1;
    const z = face & 4 ? -1 : 1;
    const corners = [[x, 0, 0], [0, y, 0], [0, 0, z]];
    if (x * y * z < 0) corners.reverse();
    for (const c of corners) {
      vertices.set([c[0] * PLACEHOLDER_RADIUS, c[1] * PLACEHOLDER_RADIUS, c[2] * PLACEHOLDER_RADIUS, x * n, y * n, z * n, 0, 0], at);
      at += 8;
    }
  }
  return { vertices, indices: Uint32Array.from({ length: 24 }, (_, i) => i), radius: PLACEHOLDER_RADIUS };
}

/** A grey and magenta checker. */
async function placeholderTexture() {
  const pixels = new Uint8ClampedArray(8 * 8 * 4);
  for (let i = 0; i < 64; i++) {
    pixels.set((i ^ (i >> 3)) & 1 ? [150, 60, 140, 255] : [120, 120, 120, 255], i * 4);
  }
  return createImageBitmap(new ImageData(pixels, 8, 8));
}

/**
 * Answers an experience's EVENT_LOAD requests. Meshes load first, then textures, then sounds, a few
 * at a time, and their uploads are spread over frames.
 *
 * `target` is what textures are for and defaults to the renderer's `gl` or `device`. `onProgress`
 * is called with the same `{ total, done, failed }` object whenever a file finishes; `done`
 * includes failures.
 */
export function createLoader({
  renderer, experience, audio = null,
  target = renderer.gl ?? renderer.device ?? null,
  base = globalThis.document?.baseURI,
  concurrency = 4,
  onProgress = null,
}) {
  const progress = { total: 0, done: 0, failed: 0 };
  const waiting = [];
  const active = new Map(); // `${kind} ${url}` to its job, from request to upload
  let running = 0;
  let disposed = false;
  let lastUpload = Promise.resolve();
  let support = null;

  function handle(textUrl, kind, id) {
    if (disposed) return;
    if (!NAMES[kind]) {
      console.error(`[blood-xr] The experience asked to load an unknown kind of asset (${kind}).`);
      return;
    }
    let url = textUrl;
    let broken = false;
    try {
      url = absolute(textUrl, base);
    } catch {
      broken = true;
    }
    // On a build swap the ids can be reused. Clear the previous sound before
    // fetching, even for another id waiting on the same file or a failed fetch.
    if (kind === LOAD_SOUND) audio?.forgetSound?.(id);
    const key = `${kind} ${url}`;
    const known = active.get(key);
    if (known) {
      known.ids.push(id);
      return;
    }
    const job = { key, kind, url, broken, ids: [id] };
    active.set(key, job);
    progress.total++;
    let at = waiting.length;
    while (at > 0 && waiting[at - 1].kind > kind) at--;
    waiting.splice(at, 0, job);
    next();
  }

  function next() {
    while (running < concurrency && waiting.length) {
      running++;
      run(waiting.shift()).finally(() => {
        running--;
        if (!disposed) next();
      });
    }
  }

  async function fetchJob({ kind, url, broken }) {
    if (broken) throw new AssetError('this is not a valid URL');
    if (kind === LOAD_SOUND) return audio ? loadSound(url) : null;
    if (kind === LOAD_MESH) return loadMesh(url);
    support ??= textureSupport(target);
    return decodeAway('texture', url, support);
  }

  async function run(job) {
    let value = null;
    let error = null;
    try {
      value = await fetchJob(job).catch(async (e) => {
        if (!e.retry || disposed) throw e;
        await wait(RETRY_MS);
        return fetchJob(job);
      });
    } catch (e) {
      error = e;
    }
    // Each upload waits its turn. Timers run in an immersive session; the page's frames don't.
    await (lastUpload = lastUpload.then(() => wait(UPLOAD_GAP_MS)));
    if (disposed) {
      value?.close?.();
      return;
    }
    // From here a repeat of the same URL starts afresh, from the browser's cache.
    active.delete(job.key);
    if (!error) {
      try {
        await deliver(job, value);
        for (const warning of value?.warnings ?? []) console.warn(`[blood-xr] ${job.url}: ${warning}.`);
      } catch (e) {
        error = e;
      }
    }
    if (error) {
      progress.failed++;
      const standIn = job.kind === LOAD_SOUND ? 'It will be silent.' : 'A placeholder is shown instead.';
      console.error(`[blood-xr] Could not load the ${NAMES[job.kind]} ${shorten(job.url)}: ${error.message}. ${standIn}`);
      try {
        await deliver(job, job.kind === LOAD_MESH ? placeholderMesh() : job.kind === LOAD_TEXTURE ? await placeholderTexture() : null);
      } catch {
        // The renderer refused the placeholder too. The message above already says what is missing.
      }
    }
    progress.done++;
    onProgress?.(progress);
  }

  async function deliver({ kind, ids }, value) {
    for (const id of ids) {
      // The experience may have been replaced while a placeholder was being made.
      if (disposed) break;
      if (kind === LOAD_MESH) renderer.setMesh(id, value.vertices, value.indices);
      else if (kind === LOAD_TEXTURE) await renderer.setTexture(id, value);
      // Decoding takes the buffer away, so each id gets its own.
      else if (value) await audio.load(id, value.slice(0));
      if (disposed) break;
      const mesh = kind === LOAD_MESH;
      experience.loaded(kind, id, mesh ? value.radius : 0, mesh ? value.indices.length / 3 : 0);
    }
    value?.close?.();
  }

  return {
    progress,
    handle,
    /** Whether anything that can be seen is still on its way. */
    get seeing() {
      for (const { kind } of active.values()) if (kind !== LOAD_SOUND) return true;
      return false;
    },
    /** Drops everything still on its way. Call before freeing the experience. */
    dispose() {
      disposed = true;
      waiting.length = 0;
      active.clear();
    },
  };
}

const shorten = (url) => (url.length > 200 ? `${url.slice(0, 200)}…` : url);
