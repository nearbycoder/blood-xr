// A stand-in for an `Experience`: the same buffers, filled from JavaScript, so the renderer can be
// tested without any Blood.
import * as abi from '/host/abi.js';

export { abi };

// ── Meshes ─────────────────────────────────────────────────────────────────────────────────────

const face = (v, idx, n, u, w, half) => {
  const base = v.length / 8;
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    for (let k = 0; k < 3; k++) v.push((n[k] + u[k] * a + w[k] * b) * half);
    v.push(...n, a * 0.5 + 0.5, b * 0.5 + 0.5);
  }
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
};

const pack = (v, idx) => ({ vertices: new Float32Array(v), indices: new Uint32Array(idx) });

export function cube() {
  const v = [], i = [];
  face(v, i, [1, 0, 0], [0, 0, -1], [0, 1, 0], 0.5);
  face(v, i, [-1, 0, 0], [0, 0, 1], [0, 1, 0], 0.5);
  face(v, i, [0, 1, 0], [1, 0, 0], [0, 0, -1], 0.5);
  face(v, i, [0, -1, 0], [1, 0, 0], [0, 0, 1], 0.5);
  face(v, i, [0, 0, 1], [1, 0, 0], [0, 1, 0], 0.5);
  face(v, i, [0, 0, -1], [-1, 0, 0], [0, 1, 0], 0.5);
  return pack(v, i);
}

/** Faces +Z, a metre across. */
export function quad() {
  return pack([-0.5, -0.5, 0, 0, 0, 1, 0, 0, 0.5, -0.5, 0, 0, 0, 1, 1, 0, 0.5, 0.5, 0, 0, 0, 1, 1, 1, -0.5, 0.5, 0, 0, 0, 1, 0, 1], [0, 1, 2, 0, 2, 3]);
}

/** Faces +Y, a metre across. */
export function floor() {
  return pack([-0.5, 0, 0.5, 0, 1, 0, 0, 0, 0.5, 0, 0.5, 0, 1, 0, 1, 0, 0.5, 0, -0.5, 0, 1, 0, 1, 1, -0.5, 0, -0.5, 0, 1, 0, 0, 1], [0, 1, 2, 0, 2, 3]);
}

export function sphere(rings = 32, segments = 48) {
  const v = [], idx = [];
  for (let r = 0; r <= rings; r++) {
    for (let s = 0; s <= segments; s++) {
      const a = (r / rings) * Math.PI, b = (s / segments) * Math.PI * 2;
      const n = [Math.sin(a) * Math.cos(b), Math.cos(a), -Math.sin(a) * Math.sin(b)];
      v.push(n[0] / 2, n[1] / 2, n[2] / 2, ...n, s / segments, 1 - r / rings);
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * (segments + 1) + s, b = a + segments + 1;
      idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  return pack(v, idx);
}

// ── Materials and environment ──────────────────────────────────────────────────────────────────

export function materials(list) {
  const out = new Float32Array(abi.MAX_MATERIALS * abi.MATERIAL_STRIDE);
  list.forEach((m, i) => {
    const at = i * abi.MATERIAL_STRIDE;
    out[at + abi.MAT_SHADE] = m.shade ?? abi.SHADE_LIT;
    out[at + abi.MAT_FLAGS] = m.flags ?? 0;
    out[at + abi.MAT_TEXTURE] = m.texture ?? 0;
    out[at + abi.MAT_ROUGHNESS] = m.roughness ?? 0.8;
    out.set([...(m.color ?? [1, 1, 1]), m.opacity ?? 1], at + abi.MAT_COLOR);
    out.set([...(m.emissive ?? [0, 0, 0]), m.metallic ?? 0], at + abi.MAT_EMISSIVE);
    out.set(m.params ?? [0, 0, 0, 0], at + abi.MAT_PARAMS);
  });
  return out;
}

export function rgba(r, g, b, a = 1) {
  return ((r * 255) | ((g * 255) << 8) | ((b * 255) << 16) | ((a * 255) << 24)) >>> 0;
}

// ── A fake experience ──────────────────────────────────────────────────────────────────────────

/** `draws` is a list of { mesh, material, at: [{ pos, rot, scale, color, param }] }. */
export function experience({ env = {}, mode = abi.MODE_FLAT, blend = abi.BLEND_OPAQUE, maxInstances = 4096 } = {}) {
  const inst = new Float32Array(maxInstances * abi.INSTANCE_STRIDE);
  const words = new Uint32Array(inst.buffer);
  const x = {
    input: new Float32Array(abi.IN_WORDS), out: new Uint32Array(abi.OUT_WORDS), inst,
    draws: new Uint32Array(512 * abi.DRAW_STRIDE), env: new Float32Array(abi.ENV_WORDS),
    setDraws(list) {
      let first = 0;
      list.forEach((d, i) => {
        x.draws.set([d.mesh, d.material, first, d.at.length], i * abi.DRAW_STRIDE);
        for (const it of d.at) {
          const o = first++ * abi.INSTANCE_STRIDE;
          inst.set(it.pos ?? [0, 0, 0], o);
          words[o + abi.INST_COLOR] = it.color ?? 0xffffffff;
          inst.set(it.rot ?? [0, 0, 0, 1], o + abi.INST_ROT);
          inst.set(it.scale ?? [1, 1, 1], o + abi.INST_SCALE);
          inst[o + abi.INST_PARAM] = it.param ?? 0;
        }
      });
      x.out[abi.OUT_DRAWS] = list.length;
      x.out[abi.OUT_INSTANCES] = first;
    },
  };
  const sun = env.sun ?? [-0.4, -0.8, -0.45];
  const l = Math.hypot(...sun);
  x.env.set(sun.map((v) => v / l), abi.ENV_SUN_DIR);
  x.env[abi.ENV_EXPOSURE] = env.exposure ?? 1;
  x.env.set(env.sunColor ?? [2.4, 2.2, 2.0], abi.ENV_SUN_COLOR);
  x.env[abi.ENV_FOG_START] = env.fogStart ?? 0;
  x.env[abi.ENV_FOG_END] = env.fogEnd ?? 0;
  x.env.set(env.top ?? [0.1, 0.16, 0.3], abi.ENV_SKY_TOP);
  x.env.set(env.horizon ?? [0.45, 0.5, 0.6], abi.ENV_SKY_HORIZON);
  x.env.set(env.ground ?? [0.1, 0.09, 0.09], abi.ENV_SKY_GROUND);
  x.input[abi.IN_MODE] = mode;
  x.input[abi.IN_BLEND] = blend;
  return x;
}

/** Camera at `eye` turned by `yaw` then `pitch`. `shift` skews the frustum the way a headset's is. */
export function camera(x, view, eye, { yaw = 0, pitch = 0, fov = 1.0, aspect = 16 / 9, shift = 0 } = {}) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const right = [cy, 0, -sy], up = [sy * sp, cp, cy * sp], back = [sy * cp, -sp, cy * cp];
  const dot = (a) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
  const at = abi.IN_VIEWS + view * abi.VIEW_STRIDE;
  x.input.set([
    right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0,
    dot(right), dot(up), dot(back), 1,
  ], at);
  const f = 1 / Math.tan(fov / 2), near = 0.05, far = 200;
  x.input.set([f / aspect, 0, 0, 0, 0, f, 0, 0, shift, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0], at + 16);
}

// ── Textures ───────────────────────────────────────────────────────────────────────────────────

/** A rough distance-field font: blurred letters cross 0.5 at their edges. The cell is the ASCII code. */
export async function font() {
  const canvas = new OffscreenCanvas(1024, 1024);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#000';
  c.fillRect(0, 0, 1024, 1024);
  c.filter = 'blur(2px)';
  c.fillStyle = '#fff';
  c.font = '600 46px sans-serif';
  c.textAlign = 'center';
  for (let i = 33; i < 127; i++) c.fillText(String.fromCharCode(i), (i & 15) * 64 + 32, (i >> 4) * 64 + 48);
  return createImageBitmap(canvas);
}

/** Red, green / blue, white: row 0 of the picture is red then green. */
export async function checker(size = 64) {
  const canvas = new OffscreenCanvas(size, size);
  const c = canvas.getContext('2d');
  const h = size / 2;
  [['#f00', 0, 0], ['#0f0', h, 0], ['#00f', 0, h], ['#fff', h, h]].forEach(([s, a, b]) => {
    c.fillStyle = s;
    c.fillRect(a, b, h, h);
  });
  return createImageBitmap(canvas);
}

export function text(string, [x, y, z], size, color) {
  return [...string].map((ch, i) => ({ pos: [x + i * size * 0.62, y, z], scale: [size, size, 1], param: ch.charCodeAt(0), color }))
    .filter((g) => g.param !== 32);
}

// ── Showcase: every shading model in one view ──────────────────────────────────────────────────

export const CUBE = 0, SPHERE = 1, QUAD = 2, FLOOR = 3;

export async function showcase(renderer, options) {
  [cube(), sphere(), quad(), floor()].forEach((m, id) => renderer.setMesh(id, m.vertices, m.indices));
  const { SHADE_UNLIT, SHADE_LIT, SHADE_GLOW, SHADE_TEXT, SHADE_GRID, SHADE_LIQUID, MATF_BLEND, MATF_ADDITIVE, MATF_TWO_SIDED, MATF_NO_DEPTH_WRITE } = abi;
  // Before the materials: a text material sends the renderer looking for the real font.
  renderer.setTexture(abi.TEX_FONT, await font());
  renderer.setTexture(2, await checker());
  const rows = [];
  for (const metallic of [1, 0]) for (const roughness of [0.1, 0.3, 0.5, 0.75, 1]) rows.push({ metallic, roughness, color: metallic ? [1, 0.71, 0.29] : [0.55, 0.05, 0.05] });
  const list = [
    ...rows,
    { shade: SHADE_LIT, color: [0.3, 0.32, 0.35], roughness: 0.5 }, // 10 floor
    { shade: SHADE_GRID, color: [0.5, 0.8, 1], opacity: 0.8, params: [0.5, 0.012, 6, 30] },
    { shade: SHADE_GLOW, emissive: [0.2, 1.4, 2.6] },
    { shade: SHADE_GLOW, emissive: [2, 0.3, 0.05], flags: MATF_BLEND | MATF_ADDITIVE | MATF_NO_DEPTH_WRITE },
    { shade: SHADE_UNLIT, texture: 2, flags: MATF_TWO_SIDED },
    { shade: SHADE_LIT, texture: 2, roughness: 0.4 },
    { shade: SHADE_UNLIT, color: [0.02, 0.03, 0.05], opacity: 0.7, flags: MATF_BLEND },
    { shade: SHADE_TEXT, color: [4, 4, 4], flags: MATF_BLEND },
    { shade: SHADE_LIT, metallic: 1, roughness: 0.2, color: [0.9, 0.9, 0.92] }, // 18
    // Seen from close by, seen from far away, and mirroring the sky.
    { shade: SHADE_LIQUID, texture: 2, roughness: 0.1, color: [0.8, 0.05, 0.03], emissive: [0.2, 0.004, 0.004], metallic: 1.5, params: [0, 0.1, 0, 0.9] },
    { shade: SHADE_LIQUID, texture: 2, roughness: 0.3, color: [0.8, 0.3, 0.1], emissive: [0.2, 0.02, 0.01], metallic: 1 },
    { shade: SHADE_LIQUID, roughness: 0.1, color: [0.8, 0.05, 0.03], emissive: [0.2, 0.004, 0.004] }, // 21
  ];
  renderer.setMaterials(materials(list), list.length);
  const x = experience(options);
  x.setDraws([
    ...rows.map((_, i) => ({ mesh: SPHERE, material: i, at: [{ pos: [((i % 5) - 2) * 0.6, i < 5 ? 1.75 : 1.15, -3], scale: [0.5, 0.5, 0.5] }] })),
    { mesh: FLOOR, material: 10, at: [{ scale: [60, 1, 60] }] },
    { mesh: FLOOR, material: 11, at: [{ pos: [0, 0.002, 0], scale: [60, 1, 60] }] },
    { mesh: SPHERE, material: 12, at: [{ pos: [-1.9, 1.75, -3], scale: [0.4, 0.4, 0.4] }, { pos: [-1.9, 1.15, -3], scale: [0.4, 0.4, 0.4], param: 2 }] },
    { mesh: SPHERE, material: 13, at: [{ pos: [1.9, 1.75, -3], scale: [0.5, 0.5, 0.5] }] },
    { mesh: QUAD, material: 14, at: [{ pos: [1.9, 1.15, -3], scale: [0.45, 0.45, 1] }] },
    { mesh: CUBE, material: 15, at: [{ pos: [-0.9, 0.35, -2.6], scale: [0.4, 0.4, 0.4], rot: [0, 0.38, 0, 0.92] }] },
    { mesh: CUBE, material: 18, at: [-0.3, 0.3, 0.9].map((v, i) => ({ pos: [v, 0.35, -2.6], scale: [0.4, 0.2 + i * 0.1, 0.4], rot: [0, 0.2 * i, 0, 1 - 0.02 * i * i], color: rgba(1, 1 - i * 0.3, 1 - i * 0.4) })) },
    ...[19, 20, 21].map((material, i) => ({ mesh: SPHERE, material, at: [{ pos: [-0.55 + i * 0.35, 0.2, -1.9], scale: [0.3, 0.3, 0.3] }] })),
    { mesh: QUAD, material: 16, at: [{ pos: [0, 2.35, -3], scale: [2.6, 0.45, 1] }] },
    { mesh: QUAD, material: 17, at: text('Blood XR, sharp text 0123', [-1.12, 2.38, -2.99], 0.15).concat(text('smaller text stays readable at a glance', [-1.0, 2.24, -2.99], 0.07, rgba(0.6, 0.8, 1))) },
  ]);
  camera(x, 0, [0, 1.6, 0.6], { pitch: -0.12 });
  return x;
}

export const nextFrame = () => new Promise(requestAnimationFrame);

/** Errors since the last call. */
export function glErrors(gl) {
  const seen = [];
  for (let e = gl.getError(); e; e = gl.getError()) seen.push(`0x${e.toString(16)}`);
  return seen;
}

// ── A stand-in for a headset with projection layers ────────────────────────────────────────────

/**
 * A session, and an XRWebGLBinding on `globalThis`, that hand out a real texture array. `calls`
 * records what the renderer asked for. `broken` makes layers fail the way an old browser might.
 */
export function fakeHeadset(gl, { width = 400, height = 400, blend = 'opaque', broken = false, reversed = false } = {}) {
  // The real one waits for a headset that never comes.
  gl.makeXRCompatible = async () => {};
  const calls = { init: null };
  const makeTexture = (format) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, format, width, height, 2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return texture;
  };
  globalThis.XRWebGLBinding = class {
    createProjectionLayer(init) {
      if (broken) throw new Error('layers are not available');
      calls.init = init;
      return {
        textureArrayLength: 2, textureWidth: width, textureHeight: height, ignoreDepthValues: true,
        fixedFoveation: 0, color: makeTexture(gl.RGBA8), depth: makeTexture(init.depthFormat),
        destroy() { this.destroyed = true; },
      };
    }
    getViewSubImage(layer, view) {
      return {
        colorTexture: layer.color, depthStencilTexture: layer.depth, imageIndex: view.eye === (reversed ? 'left' : 'right') ? 1 : 0,
        colorTextureWidth: width, colorTextureHeight: height, viewport: { x: 0, y: 0, width, height },
      };
    }
  };
  globalThis.XRWebGLLayer = class {
    constructor(session, context, init) {
      calls.init = init;
      Object.assign(this, { antialias: init.antialias, framebuffer: null, fixedFoveation: null });
    }
    getViewport(view) {
      const w = gl.drawingBufferWidth / 2;
      return { x: view.eye === 'right' ? w : 0, y: 0, width: w, height: gl.drawingBufferHeight };
    }
  };
  const session = {
    enabledFeatures: ['local-floor', 'layers'],
    environmentBlendMode: blend,
    renderState: {},
    // As in a browser, a new state only applies from the next frame.
    pending: {},
    updateRenderState(state) {
      // Quest Browser's words.
      if (state.baseLayer && session.enabledFeatures?.includes('layers')) throw new DOMException("Can't use baseLayer with layers feature requested", 'InvalidStateError');
      Object.assign(session.pending, state);
    },
    nextFrame() { Object.assign(session.renderState, session.pending); },
  };
  return { session, calls, pose: { views: [{ eye: 'left' }, { eye: 'right' }] } };
}

/** The pixels of one layer of a texture array, bottom row first. */
export function readLayer(gl, texture, layer, width, height) {
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, 0, layer);
  const out = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(framebuffer);
  return out;
}

export function readCanvas(gl) {
  const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
  const out = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return out;
}

/** Mean difference of two pictures, in 0..255 steps. */
export function difference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/** Two pictures side by side as a PNG data URL, for looking at. */
export function picture(images, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width * images.length;
  canvas.height = height;
  const c = canvas.getContext('2d');
  images.forEach((pixels, i) => {
    const data = new ImageData(width, height);
    for (let y = 0; y < height; y++) data.data.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4);
    c.putImageData(data, i * width, 0);
  });
  return canvas.toDataURL('image/png');
}

/** Reads a pixel of the canvas, from the bottom left. Call in the same task as the draw. */
export function pixel(gl, x, y) {
  const out = new Uint8Array(4);
  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return [...out];
}

/**
 * A world that uses every material and has a red wall in front of the eye, and a green square that the
 * host draws, far behind that wall. `look(x)` draws and returns the pixels in the middle and at the side.
 */
export async function overlaid(renderer, look) {
  const paint = (color) => ({ shade: abi.SHADE_UNLIT, color: [0, 0, 0], emissive: color });
  const { vertices, indices } = quad();
  const x = experience();
  camera(x, 0, [0, 0, 2]);
  const wall = { mesh: 0, material: abi.MAX_MATERIALS - 1, at: [{ pos: [0, 0, 1], scale: [20, 20, 1] }] };
  const build = () => {
    renderer.setMesh(0, vertices, indices);
    renderer.setMaterials(materials(Array.from({ length: abi.MAX_MATERIALS }, () => paint([9, 0, 0]))), abi.MAX_MATERIALS);
  };
  build();
  x.setDraws([wall]);
  const over = experience({ maxInstances: 8 });
  over.setDraws([{ mesh: 3, material: 1, at: [{ pos: [0, 0, -6], scale: [4, 4, 1] }] }]);
  renderer.setOverlayMesh(3, vertices, indices);
  renderer.setOverlayMaterials(materials([paint([0, 0, 9]), paint([0, 9, 0])]), 2);
  renderer.overlay = { inst: over.inst, draws: over.draws, instanceCount: over.out[abi.OUT_INSTANCES], drawCount: over.out[abi.OUT_DRAWS] };
  const see = async () => (await look(x)).map(([r, g]) => (r > 200 ? 'red' : g > 200 ? 'green' : 'none'));
  const out = { with: await see() };
  // Going to another world clears the world's things and keeps the host's.
  renderer.reset();
  out.reset = await see();
  build();
  renderer.overlay = null;
  out.without = await see();
  return out;
}
