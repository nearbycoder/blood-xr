// Finds which way of drawing a headset can show. It runs `hello` through the engine's own session,
// changes one setting at a time, and gives each a sky of its own colour, so the person can say what
// arrived. It also reads the pixels back, which tells drawing apart from showing.
//
// Open it from `tools/dev.mjs hello --wifi`, at /tests/headset/, and the readings appear there.
import * as abi from '../../host/abi.js';
import { run } from '../../host/run.js';

const FRAMES = 230;
const STEPS = [
  { name: 'red: as shipped' },
  { name: 'green: multiview without MSAA', options: { samples: 0 } },
  { name: 'blue: multiview, depth shared with the headset', options: { depth: true } },
  { name: 'magenta: multiview, no foveation', options: { foveation: 0 } },
  { name: 'cyan: multiview, no MSAA, no foveation', options: { samples: 0, foveation: 0 } },
  { name: 'white: each eye by itself', options: { multiview: false } },
  { name: 'orange: each eye by itself, no MSAA', options: { multiview: false, samples: 0 } },
];
const COLOURS = [[6, 0, 0], [0, 6, 0], [0, 0, 6], [6, 0, 6], [0, 6, 6], [6, 6, 6], [6, 1, 0]];

const button = document.querySelector('button');
const canvas = document.querySelector('canvas');
const report = document.querySelector('pre');
const say = (label, value) => {
  const text = `CHECK ${label} ${JSON.stringify(value)}`;
  report.textContent += `${text}\n`;
  console.error(text); // the live client passes errors on to the terminal
};

let step = -1;
let frame = 0;
let image = null;
const made = [];

function spy(type, name, after) {
  const real = type?.prototype[name];
  if (!real) return;
  type.prototype[name] = function (...args) {
    try {
      const result = real.apply(this, args);
      after(result, args);
      return result;
    } catch (error) {
      made.push({ failed: name, with: args.map(brief), error: String(error) });
      throw error;
    }
  };
}
const brief = (v) => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x !== 'object')) : v);
const LAYER = ['textureWidth', 'textureHeight', 'textureArrayLength', 'ignoreDepthValues', 'fixedFoveation', 'framebufferWidth', 'framebufferHeight', 'antialias'];
const pick = (o, names) => Object.fromEntries(names.filter((n) => o[n] !== undefined).map((n) => [n, o[n]]));

spy(globalThis.XRWebGLBinding, 'createProjectionLayer', (layer, [init]) => made.push({ init, layer: pick(layer, LAYER) }));
spy(globalThis.XRWebGLBinding, 'getViewSubImage', (sub, [, view]) => { if (view.eye !== 'right') image = sub; });

const app = await run(canvas, new URL('../../dist/hello.wasm', import.meta.url).href, {
  renderer: 'webgl2', onError: (e) => say('stopped', String(e.stack ?? e)), onLeave: () => { button.disabled = false; },
});
const { renderer } = app;
const { gl } = renderer;
const debug = gl.getExtension('WEBGL_debug_renderer_info');
say('browser', { agent: navigator.userAgent, gpu: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL), attributes: gl.getContextAttributes(), extensions: gl.getSupportedExtensions().filter((e) => /multiview|depth|render_to/i.test(e)) });

const begin = renderer.begin.bind(renderer);
renderer.begin = (x) => {
  if (step >= 0) {
    for (const at of [abi.ENV_SKY_TOP, abi.ENV_SKY_HORIZON, abi.ENV_SKY_GROUND]) for (let i = 0; i < 3; i++) x.env[at + i] = COLOURS[step][i];
    x.env[abi.ENV_EXPOSURE] = 1;
    x.env[abi.ENV_FOG_END] = 0;
  }
  begin(x);
};

function errors() {
  const found = [];
  for (let e; (e = gl.getError()) && found.length < 8;) found.push(`0x${e.toString(16)}`);
  return found;
}

/** The colour of a few places in each eye's picture. */
function pixels() {
  if (!image?.colorTexture || !renderer.capabilities.multiview) return null;
  const fb = gl.createFramebuffer();
  const out = [];
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
  const { x, y, width, height } = image.viewport;
  for (let layer = 0; layer < 2; layer++) {
    gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, image.colorTexture, 0, layer);
    const status = gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) { out.push(`incomplete 0x${status.toString(16)}`); continue; }
    for (const [u, v] of [[0.5, 0.5], [0.5, 0.8], [0.3, 0.3]]) {
      const rgba = new Uint8Array(4);
      gl.readPixels(x + Math.floor(width * u), y + Math.floor(height * v), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      out.push([...rgba].join(' '));
    }
  }
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb);
  return out;
}

const draw = renderer.drawXR.bind(renderer);
renderer.drawXR = (x, xrFrame, pose) => {
  const { session } = xrFrame;
  if (step < 0) next(session);
  if (frame === 3) errors();
  draw(x, xrFrame, pose);
  frame++;
  if (frame === 4 || frame === FRAMES / 2) {
    const after = errors();
    const { x: vx, y: vy, width, height } = image?.viewport ?? {};
    say(`${STEPS[step].name} @${frame}`, {
      errors: after, pixels: pixels(), reading: errors(), can: renderer.capabilities, draws: renderer.stats.draws, waiting: renderer.stats.compiling,
      viewport: [vx, vy, width, height], index: image?.imageIndex, visible: session.visibilityState,
      layers: session.renderState.layers?.length, base: Boolean(session.renderState.baseLayer), active: session.renderState.layers?.[0] && pick(session.renderState.layers[0], LAYER),
    });
  }
  if (frame >= FRAMES) next(session);
};

function next(session) {
  step++;
  frame = 0;
  image = null;
  if (step === 0) {
    say('session', {
      features: session.enabledFeatures, blend: session.environmentBlendMode, hz: session.frameRate, rates: session.supportedFrameRates && [...session.supportedFrameRates],
      layers: made.splice(0),
    });
    return;
  }
  if (step === STEPS.length) {
    step = -1;
    say('done', {});
    session.end();
    return;
  }
  const { profile } = app.xr;
  renderer.bindSession(session, { scale: profile.scale, foveation: profile.foveation, samples: profile.samples, ...STEPS[step].options })
    .catch((e) => say('could not bind', String(e)))
    .then(() => say(`${STEPS[step]?.name} made`, made.splice(0)));
}

button.textContent = 'Start the check';
button.disabled = false;
button.addEventListener('click', () => {
  step = -1;
  frame = 0;
  button.disabled = true;
  app.enter('immersive-vr').then(() => say('entered', {}), (e) => { say('refused', `${e.code} ${e.message} ${e.cause ?? ''}`); button.disabled = false; });
});
