// The headset bridge in host/xr, against emulated headsets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

const iwer = readFileSync(new URL('../../node_modules/iwer/build/iwer.min.js', import.meta.url), 'utf8');
const LEFT = abi.IN_HANDS;
const RIGHT = abi.IN_HANDS + abi.HAND_STRIDE;
const near = (got, want, what = '') => want.forEach((v, i) => {
  assert.ok(Math.abs(got[i] - v) < 1e-4, `${what} word ${i}: got ${got[i]}, wanted ${v}`);
});

/**
 * Chrome on Android XR as its source describes it: hands only, no refresh rate API, and a user agent
 * that says desktop Linux. `additive` makes it clear-lens glasses such as XREAL Aura. This stands in
 * for the browser's surface, not for how either device behaves.
 */
const androidXR = ({ additive = false } = {}) => `${iwer};
  const linux = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
  window.headset = new IWER.XRDevice({
    name: 'Android XR',
    controllerConfig: undefined,
    supportedSessionModes: ['inline', 'immersive-vr', 'immersive-ar'],
    supportedFeatures: ['viewer', 'local', 'local-floor', 'unbounded', 'anchors', 'plane-detection', 'hit-test',
      'hand-tracking', 'depth-sensing', 'light-estimation', 'layers'],
    supportedFrameRates: [],
    isSystemKeyboardSupported: true,
    internalNominalFrameRate: 72,
    environmentBlendModes: { 'immersive-vr': 'opaque', 'immersive-ar': '${additive ? 'additive' : 'alpha-blend'}' },
    interactionMode: 'world-space',
    userAgent: linux,
  });
  headset.installRuntime({ forceInstall: true });
  headset.position.set(0, 1.6, 0);
  headset.primaryInputMode = 'hand';
  for (const side of ['left', 'right']) {
    headset.hands[side].inputSource.profiles.splice(0, 9,
      'generic-hand-select-grasp', 'generic-hand-select', 'generic-hand', 'generic-trigger-squeeze');
  }
  for (const name of ['frameRate', 'supportedFrameRates', 'updateTargetFrameRate']) delete XRSession.prototype[name];
  Object.defineProperty(navigator, 'userAgentData', {
    value: { getHighEntropyValues: async () => ({ formFactors: ['Desktop', 'XR'] }) }, configurable: true,
  });`;

/** Opens an empty page with a headset and a small driver around host/xr. */
async function bridge(t, script = null) {
  const it = await open('/host/abi.js', { headset: !script });
  t.after(it.close);
  // A plain script has no icon link, so Chrome asks for one that isn't there.
  await it.page.route('**/favicon.ico', (route) => route.fulfill({ status: 204 }));
  if (script) await it.page.addInitScript({ content: script });
  await it.page.reload();
  it.errors.length = 0;
  await it.page.evaluate(async () => {
    const [abi, session, input, adapt, depth] = await Promise.all([
      import('/host/abi.js'), import('/host/xr/session.js'), import('/host/xr/input.js'),
      import('/host/xr/adapt.js'), import('/host/xr/depth.js'),
    ]);
    const gl = document.createElement('canvas').getContext('webgl2', { xrCompatible: true });
    const renderer = {
      kind: 'webgl2', capabilities: { foveation: true }, bound: 0, log: [],
      async bindSession(s, o) {
        this.options = o;
        this.bound++;
        s.updateRenderState({ baseLayer: new XRWebGLLayer(s, gl) });
      },
      unbindSession() { this.bound--; },
    };
    window.t = {
      abi, renderer, words: new Float32Array(abi.IN_WORDS), frames: 0, xr: null, io: null, ends: 0, visible: [],
      supportedModes: session.supportedModes,
      async open(options) {
        const xr = await session.openSession({
          renderer, ...options, onEnd: () => { t.ends++; t.io.clear(t.words); }, onVisibility: (v) => t.visible.push(v),
        });
        t.xr = xr;
        t.io = input.createXRInput(xr.session, xr.space, xr);
        t.quality = adapt.createQuality(xr, renderer);
        t.depth = depth.createDepth(xr.session, gl);
        const loop = (now, frame) => {
          xr.session.requestAnimationFrame(loop);
          const pose = frame.getViewerPose(xr.space);
          if (!pose) return;
          t.quality.update(now, pose);
          t.io.write(frame, pose, t.words);
          t.frames++;
        };
        xr.session.requestAnimationFrame(loop);
        await t.step();
        return { device: xr.device, name: xr.profile.name, features: [...xr.features], hz: xr.refreshHz, mode: xr.mode };
      },
      // Two frames: one for the emulator to take up a change, one to write it.
      async step(n = 3) {
        const goal = t.frames + n;
        while (t.frames < goal) await new Promise((done) => requestAnimationFrame(done));
      },
      async read() {
        await t.step();
        return [...t.words];
      },
    };
  });
  return it;
}

test('Quest 3: a known pose reaches the right words', async (t) => {
  const { page, errors } = await bridge(t);
  assert.deepEqual(await page.evaluate(() => t.supportedModes()), { vr: true, ar: true });
  const opened = await page.evaluate((wants) => t.open({ wants, targetHz: 90 }), abi.WANT_VR);
  assert.equal(opened.device, abi.DEVICE_QUEST);
  assert.equal(opened.hz, 90);
  assert.ok(!opened.features.includes('hand-tracking'), 'only wanted features are asked for');

  const s = Math.SQRT1_2;
  const w = await page.evaluate(async () => {
    const { left, right } = headset.controllers;
    left.position.set(-0.3, 1.1, -0.5);
    left.quaternion.set(0, 0, 0, 1);
    right.position.set(0.2, 1.2, -0.4);
    right.quaternion.set(0, Math.SQRT1_2, 0, Math.SQRT1_2);
    headset.position.set(0.1, 1.7, 0.2);
    left.updateButtonValue('trigger', 0.25);
    left.updateButtonValue('y-button', 1);
    right.updateButtonValue('squeeze', 1);
    right.updateButtonValue('a-button', 1);
    right.updateButtonTouch('thumbstick', true);
    right.updateAxes('thumbstick', 0.5, -0.75);
    left.updateAxes('thumbstick', -1, 0);
    return t.read();
  });
  assert.equal(w[abi.IN_MODE], abi.MODE_VR);
  assert.equal(w[abi.IN_BLEND], abi.BLEND_OPAQUE);
  assert.equal(w[abi.IN_DEVICE], abi.DEVICE_QUEST);
  assert.equal(w[abi.IN_REFRESH_HZ], 90);
  assert.equal(w[abi.IN_VIEW_COUNT], 2);
  near(w.slice(abi.IN_HEAD), [0.1, 1.7, 0.2, 0, 0, 0, 1], 'head');
  // Each eye is half of 63 mm from the head; a view matrix holds the opposite of the eye's place.
  near(w.slice(abi.IN_VIEWS + 12), [-0.1 + 0.0315, -1.7, -0.2, 1], 'left eye');
  near(w.slice(abi.IN_VIEWS + abi.VIEW_STRIDE + 12), [-0.1 - 0.0315, -1.7, -0.2, 1], 'right eye');
  assert.ok(w[abi.IN_VIEWS + 16] > 0 && w[abi.IN_VIEWS + 16 + 11] === -1, 'projection');

  near(w.slice(LEFT + abi.HAND_AIM), [-0.3, 1.1, -0.5, 0, 0, 0, 1], 'left aim');
  near(w.slice(RIGHT + abi.HAND_AIM), [0.2, 1.2, -0.4, 0, s, 0, s], 'right aim');
  for (const hand of [LEFT, RIGHT]) {
    assert.equal(w[hand + abi.HAND_KIND], abi.HAND_CONTROLLER);
    assert.equal(w[hand + abi.HAND_TRACKED], abi.TRACKED_GRIP | abi.TRACKED_AIM);
    const apart = Math.hypot(...[0, 1, 2].map((i) => w[hand + abi.HAND_GRIP + i] - w[hand + abi.HAND_AIM + i]));
    assert.ok(apart > 0.01 && apart < 0.1, 'the grip is near the aim, but not at it');
  }
  assert.equal(w[LEFT + abi.HAND_TRIGGER], 0.25);
  assert.equal(w[LEFT + abi.HAND_BUTTONS] & abi.BTN_SECONDARY, abi.BTN_SECONDARY);
  assert.equal(w[LEFT + abi.HAND_BUTTONS] & (abi.BTN_PRIMARY | abi.BTN_SQUEEZE), 0);
  assert.equal(w[LEFT + abi.HAND_STICK_X], -1);
  assert.equal(w[RIGHT + abi.HAND_BUTTONS], abi.BTN_SQUEEZE | abi.BTN_PRIMARY);
  assert.equal(w[RIGHT + abi.HAND_TOUCHES], abi.BTN_SQUEEZE | abi.BTN_PRIMARY | abi.BTN_STICK);
  assert.equal(w[RIGHT + abi.HAND_SQUEEZE], 1);
  near(w.slice(RIGHT + abi.HAND_STICK_X), [0.5, -0.75], 'right stick');
  assert.ok(w.slice(LEFT + abi.HAND_JOINTS, RIGHT).every((v) => v === 0), 'a controller has no joints');

  assert.equal(await page.evaluate(() => t.io.pulse(1, 0.5, 20)), true);
  assert.deepEqual(errors, []);
});

test('Quest 3: hands and controllers swap mid-session', async (t) => {
  const { page, errors } = await bridge(t);
  await page.evaluate((wants) => t.open({ wants }), abi.WANT_VR | abi.WANT_HANDS);
  let w = await page.evaluate(async () => {
    headset.controllers.right.updateButtonValue('trigger', 1);
    headset.controllers.right.updateButtonValue('b-button', 1);
    return t.read();
  });
  assert.equal(w[RIGHT + abi.HAND_BUTTONS], abi.BTN_TRIGGER | abi.BTN_SECONDARY);

  w = await page.evaluate(async () => {
    headset.primaryInputMode = 'hand';
    headset.hands.left.position.set(-0.2, 1.3, -0.4);
    headset.hands.right.position.set(0.2, 1.3, -0.4);
    return t.read();
  });
  for (const hand of [LEFT, RIGHT]) {
    assert.equal(w[hand + abi.HAND_KIND], abi.HAND_TRACKED_HAND);
    assert.equal(w[hand + abi.HAND_TRACKED], abi.TRACKED_GRIP | abi.TRACKED_AIM | abi.TRACKED_JOINTS);
    assert.equal(w[hand + abi.HAND_BUTTONS], 0, 'the controller\'s buttons are gone');
    for (let i = 0; i < abi.JOINT_COUNT; i++) {
      const at = hand + abi.HAND_JOINTS + i * abi.JOINT_STRIDE;
      const q = Math.hypot(...w.slice(at + 3, at + 7));
      assert.ok(Math.abs(q - 1) < 1e-3, `joint ${i} has a unit rotation, not ${q}`);
      assert.ok(w[at + 7] > 0.002 && w[at + 7] < 0.05, `joint ${i} radius ${w[at + 7]}`);
    }
    // Wrist, then the tips: thumb 4, index 9, little 24.
    const joint = (i) => w.slice(hand + abi.HAND_JOINTS + i * abi.JOINT_STRIDE).slice(0, 3);
    const between = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
    assert.ok(between(joint(0), joint(9)) > 0.1);
    assert.ok(between(joint(5), joint(9)) > between(joint(8), joint(9)));
  }
  assert.ok(w[LEFT + abi.HAND_JOINTS] < 0 && w[RIGHT + abi.HAND_JOINTS] > 0, 'left and right are not swapped');

  // The browser's own answer for one joint, read a different way.
  const same = await page.evaluate(() => new Promise((done) => {
    t.xr.session.requestAnimationFrame((now, frame) => {
      const hand = [...t.xr.session.inputSources].find((s) => s.handedness === 'right');
      const { transform, radius } = frame.getJointPose(hand.hand.get('ring-finger-phalanx-distal'), t.xr.space);
      const { position: p, orientation: q } = transform;
      done([p.x, p.y, p.z, q.x, q.y, q.z, q.w, radius]);
    });
  }));
  const got = w.slice(RIGHT + abi.HAND_JOINTS + 18 * abi.JOINT_STRIDE).slice(0, 8);
  near(got, same, 'ring distal');

  w = await page.evaluate(async () => {
    headset.hands.left.updatePinchValue(1);
    return t.read();
  });
  assert.equal(w[LEFT + abi.HAND_BUTTONS], abi.BTN_TRIGGER);
  assert.equal(w[RIGHT + abi.HAND_BUTTONS], 0);

  w = await page.evaluate(async () => {
    headset.primaryInputMode = 'controller';
    return t.read();
  });
  assert.equal(w[LEFT + abi.HAND_KIND], abi.HAND_CONTROLLER);
  assert.ok(w.slice(LEFT + abi.HAND_JOINTS, RIGHT).every((v) => v === 0), 'no joints left behind');

  w = await page.evaluate(async () => {
    headset.controllers.left.connected = false;
    return t.read();
  });
  assert.ok(w.slice(LEFT, RIGHT).every((v) => v === 0), 'a disconnected controller leaves nothing');
  assert.equal(w[RIGHT + abi.HAND_KIND], abi.HAND_CONTROLLER);
  assert.deepEqual(errors, []);
});

test('sessions end, clean up and open again', async (t) => {
  const { page, errors } = await bridge(t);
  await page.evaluate(() => t.open({}));
  assert.equal(await page.evaluate(() => t.renderer.bound), 1);
  assert.equal(await page.evaluate(() => t.open({}).then(() => 'opened', (e) => e.code)), 'busy');

  await page.evaluate(async () => {
    headset.controllers.right.updateButtonValue('trigger', 1);
    await t.step();
    headset.updateVisibilityState('visible-blurred');
    await t.step();
    headset.updateVisibilityState('visible');
    await t.step();
  });
  assert.deepEqual(await page.evaluate(() => t.visible), [false, true]);

  // The person leaves through the system menu.
  let after = await page.evaluate(async () => {
    await t.xr.session.end();
    await new Promise((done) => setTimeout(done));
    return { ended: t.xr.ended, bound: t.renderer.bound, ends: t.ends, words: [...t.words].slice(t.abi.IN_HANDS) };
  });
  assert.deepEqual([after.ended, after.bound, after.ends], [true, 0, 1]);
  assert.ok(after.words.every((v) => v === 0), 'nothing is left held');

  const again = await page.evaluate(() => t.open({ mode: 'immersive-ar' }));
  assert.equal(again.mode, abi.MODE_AR);
  const w = await page.evaluate(() => t.read());
  assert.equal(w[RIGHT + abi.HAND_KIND], abi.HAND_CONTROLLER);
  assert.equal(w[abi.IN_BLEND], abi.BLEND_ALPHA);
  after = await page.evaluate(async () => {
    await t.xr.end();
    await t.xr.end();
    return { bound: t.renderer.bound, ends: t.ends };
  });
  assert.deepEqual(after, { bound: 0, ends: 2 });
  assert.deepEqual(errors, []);
});

test('Android XR: hands only, with the refresh rate measured', async (t) => {
  const { page, errors } = await bridge(t, androidXR());
  const opened = await page.evaluate((wants) => t.open({ wants, targetHz: 90 }), abi.WANT_VR | abi.WANT_HANDS);
  assert.equal(opened.device, abi.DEVICE_ANDROID_XR);
  assert.equal(opened.name, 'Android XR headset');
  const w = await page.evaluate(async () => {
    headset.hands.right.position.set(0.2, 1.3, -0.4);
    headset.hands.right.updatePinchValue(1);
    return t.read();
  });
  for (const hand of [LEFT, RIGHT]) {
    assert.equal(w[hand + abi.HAND_KIND], abi.HAND_TRACKED_HAND);
    assert.equal(w[hand + abi.HAND_TRACKED] & abi.TRACKED_JOINTS, abi.TRACKED_JOINTS);
  }
  assert.equal(w[RIGHT + abi.HAND_BUTTONS], abi.BTN_TRIGGER);
  assert.equal(w[RIGHT + abi.HAND_TRIGGER], 1);
  assert.equal(w[LEFT + abi.HAND_BUTTONS], 0);
  assert.equal(w[abi.IN_POINTERS], abi.POINTER_NONE);
  near(w.slice(RIGHT + abi.HAND_AIM), [0.2, 1.3, -0.4], 'aim');
  assert.equal(await page.evaluate(() => t.io.pulse(1, 1, 10)), false, 'a bare hand has nothing to vibrate');
  await page.waitForFunction(() => t.xr.refreshHz > 0);
  assert.ok(await page.evaluate(async () => (await t.read())[t.abi.IN_REFRESH_HZ] > 0));
  assert.deepEqual(errors, []);
});

test('clear-lens glasses: an additive display, by hand or by pointer', async (t) => {
  const { page, errors } = await bridge(t, androidXR({ additive: true }));
  const opened = await page.evaluate(
    (wants) => t.open({ wants, mode: 'immersive-ar' }), abi.WANT_AR | abi.WANT_HANDS | abi.WANT_PLANES | abi.WANT_ANCHORS,
  );
  assert.equal(opened.device, abi.DEVICE_ANDROID_XR);
  assert.equal(opened.name, 'XREAL Aura');
  assert.ok(opened.features.includes('plane-detection'));
  assert.ok(!opened.features.includes('depth-sensing'));
  assert.equal(await page.evaluate(() => t.depth), null);
  let w = await page.evaluate(() => t.read());
  assert.equal(w[abi.IN_BLEND], abi.BLEND_ADDITIVE);
  assert.equal(w[abi.IN_MODE], abi.MODE_AR);
  assert.equal(w[RIGHT + abi.HAND_KIND], abi.HAND_TRACKED_HAND);

  // The emulator has no transient pointers, so list one beside the hands. It borrows the left hand's
  // ray, to be told apart from the right hand it belongs to.
  w = await page.evaluate(async () => {
    const { session } = t.xr;
    const list = Object.getOwnPropertyDescriptor(XRSession.prototype, 'inputSources').get;
    window.extra = {
      handedness: 'right', targetRayMode: 'transient-pointer', profiles: ['generic-button'],
      targetRaySpace: headset.hands.left.inputSource.targetRaySpace,
    };
    Object.defineProperty(session, 'inputSources', {
      get() { return window.extra ? [...list.call(session), window.extra] : list.call(session); }, configurable: true,
    });
    headset.hands.left.position.set(-0.4, 1.4, -0.3);
    headset.hands.right.updatePinchValue(1);
    return t.read();
  });
  assert.equal(w[abi.IN_POINTERS], abi.POINTER_RIGHT);
  near(w.slice(abi.IN_POINTERS + 1), [-0.4, 1.4, -0.3], 'pointer');
  assert.equal(w[RIGHT + abi.HAND_BUTTONS], 0, 'the pointer already reports this pinch');
  assert.equal(w[RIGHT + abi.HAND_TRIGGER], 0);
  assert.equal(w[RIGHT + abi.HAND_TRACKED] & abi.TRACKED_JOINTS, abi.TRACKED_JOINTS, 'the hand is still there to draw');

  // With the hands out of sight there is only the pointer, as with a touchpad.
  w = await page.evaluate(async () => {
    window.extra.handedness = 'none';
    headset.hands.left.connected = false;
    headset.hands.right.connected = false;
    return t.read();
  });
  assert.equal(w[abi.IN_POINTERS], abi.POINTER_ANY);
  assert.equal(w[LEFT + abi.HAND_KIND] + w[RIGHT + abi.HAND_KIND], 0);
  w = await page.evaluate(async () => {
    window.extra = null;
    return t.read();
  });
  assert.ok(w.slice(abi.IN_POINTERS, abi.IN_DESKTOP).every((v) => v === 0));
  assert.deepEqual(errors, []);
});

test('an old browser without the newer calls still works', async (t) => {
  const { page, errors } = await bridge(t);
  await page.evaluate(() => {
    for (const name of ['enabledFeatures', 'frameRate', 'supportedFrameRates', 'updateTargetFrameRate']) {
      delete XRSession.prototype[name];
    }
    delete XRFrame.prototype.fillPoses;
    delete XRFrame.prototype.fillJointRadii;
    delete XRView.prototype.requestViewportScale;
    headset.primaryInputMode = 'hand';
  });
  await page.evaluate((wants) => t.open({ wants, mode: 'immersive-ar' }), 127);
  const w = await page.evaluate(() => t.read());
  assert.equal(w[RIGHT + abi.HAND_TRACKED], abi.TRACKED_GRIP | abi.TRACKED_AIM | abi.TRACKED_JOINTS);
  assert.ok(w[RIGHT + abi.HAND_JOINTS + 7] > 0);
  assert.equal(w[abi.IN_PLANE_COUNT], 0);
  assert.deepEqual(errors, []);
});

test('a frame allocates nothing in host/xr', async (t) => {
  const { page } = await bridge(t);
  await page.evaluate((wants) => {
    headset.primaryInputMode = 'hand';
    return t.open({ wants });
  }, abi.WANT_VR | abi.WANT_HANDS);
  await page.evaluate(() => t.step(300));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.startSampling', {
    samplingInterval: 64, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
  });
  const from = await page.evaluate(() => t.frames);
  await page.evaluate(() => t.step(1000));
  const frames = (await page.evaluate(() => t.frames)) - from;
  const { profile } = await cdp.send('HeapProfiler.stopSampling');
  const bytes = {};
  const walk = (node) => {
    const { url, functionName } = node.callFrame;
    if (url.includes('/host/xr/')) {
      const key = `${url.split('/').at(-1)} ${functionName}`;
      bytes[key] = (bytes[key] ?? 0) + node.selfSize;
    }
    node.children.forEach(walk);
  };
  walk(profile.head);
  const sum = (file) => Object.entries(bytes).reduce((n, [key, size]) => n + (key.startsWith(file) ? size : 0), 0) / frames;
  console.log(`bytes a frame over ${frames} frames: input.js ${sum('input.js').toFixed(1)}, adapt.js ${sum('adapt.js').toFixed(1)}`);
  assert.ok(sum('input.js') < 8, JSON.stringify(bytes));
  // A few numbers get boxed until V8 has optimised this file; it does so after some minutes.
  assert.ok(sum('adapt.js') < 100, JSON.stringify(bytes));
});
