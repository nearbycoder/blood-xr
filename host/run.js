// Puts an experience on a page: one canvas, a flat view, and a way into the headset.
import * as abi from './abi.js';
import { Experience } from './core.js';
import { createGLRenderer } from './gl/renderer.js';

const FLAT_EYE = 1.6;
const BLEND = { opaque: abi.BLEND_OPAQUE, 'alpha-blend': abi.BLEND_ALPHA, additive: abi.BLEND_ADDITIVE };

function perspective(out, at, fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  out.fill(0, at, at + 16);
  out[at] = f / aspect;
  out[at + 5] = f;
  out[at + 10] = (far + near) / (near - far);
  out[at + 11] = -1;
  out[at + 14] = (2 * far * near) / (near - far);
}

function writePose(out, at, transform) {
  const { position: p, orientation: q } = transform;
  out[at] = p.x; out[at + 1] = p.y; out[at + 2] = p.z;
  out[at + 3] = q.x; out[at + 4] = q.y; out[at + 5] = q.z; out[at + 6] = q.w;
}

export async function run(canvas, wasmUrl) {
  const [x, renderer] = await Promise.all([Experience.load(fetch(wasmUrl)), createGLRenderer(canvas)]);
  if (!renderer) throw new Error('This browser has no WebGL2.');
  const app = { x, renderer, frames: 0, session: null, error: null };
  let last = 0;

  const step = (now, views) => {
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    x.input[abi.IN_TIME] = now / 1000;
    x.input[abi.IN_DT] = dt;
    x.input[abi.IN_VIEW_COUNT] = views;
    x.frame();
    x.sync(renderer);
    renderer.begin(x);
    app.frames++;
  };

  const flat = (now) => {
    if (app.session) return;
    requestAnimationFrame(flat);
    const w = Math.round(canvas.clientWidth * devicePixelRatio);
    const h = Math.round(canvas.clientHeight * devicePixelRatio);
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    const { input } = x;
    input[abi.IN_MODE] = abi.MODE_FLAT;
    input[abi.IN_DEVICE] = abi.DEVICE_DESKTOP;
    input[abi.IN_BLEND] = abi.BLEND_OPAQUE;
    input.set([0, FLAT_EYE, 0, 0, 0, 0, 1], abi.IN_HEAD);
    input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -FLAT_EYE, 0, 1], abi.IN_VIEWS);
    perspective(input, abi.IN_VIEWS + 16, 1.1, w / h, 0.05, 200);
    step(now, 1);
    renderer.drawFlat(x);
  };
  requestAnimationFrame(flat);

  app.enter = async (mode = 'immersive-vr') => {
    const session = await navigator.xr.requestSession(mode, {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking'],
    });
    await renderer.bindSession(session);
    const space = await session.requestReferenceSpace('local-floor');
    app.session = session;
    last = 0;
    session.addEventListener('end', () => {
      app.session = null;
      renderer.unbindSession();
      last = 0;
      requestAnimationFrame(flat);
    });
    const immersive = (now, frame) => {
      session.requestAnimationFrame(immersive);
      const pose = frame.getViewerPose(space);
      if (!pose) return;
      const { input } = x;
      input[abi.IN_BLEND] = BLEND[session.environmentBlendMode] ?? abi.BLEND_OPAQUE;
      input[abi.IN_MODE] = mode === 'immersive-ar' ? abi.MODE_AR : abi.MODE_VR;
      writePose(input, abi.IN_HEAD, pose.transform);
      pose.views.forEach((view, i) => {
        const at = abi.IN_VIEWS + i * abi.VIEW_STRIDE;
        input.set(view.transform.inverse.matrix, at);
        input.set(view.projectionMatrix, at + 16);
      });
      for (const source of session.inputSources) {
        const hand = source.handedness === 'left' ? 0 : 1;
        const at = abi.IN_HANDS + hand * abi.HAND_STRIDE;
        const grip = source.gripSpace && frame.getPose(source.gripSpace, space);
        input[at + abi.HAND_KIND] = grip ? (source.hand ? abi.HAND_TRACKED_HAND : abi.HAND_CONTROLLER) : 0;
        if (grip) writePose(input, at + abi.HAND_GRIP, grip.transform);
      }
      step(now, pose.views.length);
      renderer.drawXR(x, frame, pose);
    };
    session.requestAnimationFrame(immersive);
  };
  return app;
}
