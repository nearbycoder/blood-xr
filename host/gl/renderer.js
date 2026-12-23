// WebGL2 renderer. Implements the renderer interface in docs/ARCHITECTURE.md.
import * as abi from '../abi.js';

const VERTEX = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_normal;
layout(location=2) in vec2 a_uv;
layout(location=3) in vec3 i_pos;
layout(location=4) in vec4 i_color;
layout(location=5) in vec4 i_rot;
layout(location=6) in vec4 i_scale;
uniform mat4 u_viewproj;
out vec3 v_normal;
out vec4 v_color;
vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  vec3 world = i_pos + turn(i_rot, a_pos * i_scale.xyz);
  v_normal = turn(i_rot, a_normal / i_scale.xyz);
  v_color = i_color;
  gl_Position = u_viewproj * vec4(world, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
in vec3 v_normal;
in vec4 v_color;
uniform vec4 u_color;
uniform vec3 u_emissive;
uniform vec3 u_sun_dir;
uniform vec3 u_sun_color;
uniform vec3 u_sky;
uniform vec3 u_ground;
out vec4 color;
void main() {
  vec3 n = normalize(v_normal);
  vec3 light = u_sun_color * max(dot(n, -u_sun_dir), 0.0) + mix(u_ground, u_sky, n.y * 0.5 + 0.5);
  vec3 c = u_color.rgb * v_color.rgb * light + u_emissive;
  color = vec4(pow(c / (1.0 + c), vec3(1.0 / 2.2)), u_color.a * v_color.a);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

export async function createGLRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { xrCompatible: true, antialias: true, powerPreference: 'high-performance' });
  if (!gl) return null;
  return new GLRenderer(gl);
}

class GLRenderer {
  constructor(gl) {
    this.gl = gl;
    this.kind = 'webgl2';
    this.meshes = [];
    this.materials = null;
    const p = (this.program = gl.createProgram());
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.u = {};
    for (const name of ['viewproj', 'color', 'emissive', 'sun_dir', 'sun_color', 'sky', 'ground']) {
      this.u[name] = gl.getUniformLocation(p, `u_${name}`);
    }
    this.instances = gl.createBuffer();
    this.instanceBytes = 0;
    this.viewproj = new Float32Array(16);
  }

  setMesh(id, verts, indices) {
    const { gl } = this;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    for (const [slot, size, at] of [[0, 3, 0], [1, 3, 12], [2, 2, 24]]) {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, abi.VERTEX_STRIDE * 4, at);
    }
    for (let slot = 3; slot < 7; slot++) {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribDivisor(slot, 1);
    }
    gl.bindVertexArray(null);
    this.meshes[id] = { vao, count: indices.length };
  }

  setMaterials(table, count) {
    this.materials = table.slice(0, count * abi.MATERIAL_STRIDE);
  }

  /** Uploads this frame's instances once, however many views follow. */
  begin(x) {
    const { gl } = this;
    const used = x.out[abi.OUT_INSTANCES] * abi.INSTANCE_STRIDE;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    if (this.instanceBytes < x.inst.byteLength) {
      this.instanceBytes = x.inst.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, this.instanceBytes, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, x.inst, 0, used);
  }

  /** Draws view 0 to the canvas. */
  drawFlat(x) {
    const { canvas } = this.gl;
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.#draw(x, 0, { x: 0, y: 0, width: canvas.width, height: canvas.height }, true);
  }

  async bindSession(session) {
    await this.gl.makeXRCompatible();
    this.layer = new XRWebGLLayer(session, this.gl);
    session.updateRenderState({ baseLayer: this.layer });
  }

  drawXR(x, frame, pose) {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.layer.framebuffer);
    for (let i = 0; i < pose.views.length; i++) this.#draw(x, i, this.layer.getViewport(pose.views[i]), i === 0);
  }

  unbindSession() {
    this.layer = null;
  }

  #draw(x, view, viewport, clear) {
    const { gl, u } = this;
    const { env, draws } = x;
    gl.viewport(viewport.x, viewport.y, viewport.width, viewport.height);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    if (clear) {
      const h = abi.ENV_SKY_HORIZON;
      const c = (v) => (v / (1 + v)) ** (1 / 2.2);
      gl.clearColor(c(env[h]), c(env[h + 1]), c(env[h + 2]), 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    gl.useProgram(this.program);
    const base = abi.IN_VIEWS + view * abi.VIEW_STRIDE;
    multiply(this.viewproj, x.input, base + 16, base);
    gl.uniformMatrix4fv(u.viewproj, false, this.viewproj);
    gl.uniform3fv(u.sun_dir, env, abi.ENV_SUN_DIR, 3);
    gl.uniform3fv(u.sun_color, env, abi.ENV_SUN_COLOR, 3);
    gl.uniform3fv(u.sky, env, abi.ENV_SKY_TOP, 3);
    gl.uniform3fv(u.ground, env, abi.ENV_SKY_GROUND, 3);
    const count = x.out[abi.OUT_DRAWS];
    for (let i = 0; i < count; i++) {
      const d = i * abi.DRAW_STRIDE;
      const mesh = this.meshes[draws[d + abi.DRAW_MESH]];
      const m = draws[d + abi.DRAW_MATERIAL] * abi.MATERIAL_STRIDE;
      gl.uniform4fv(u.color, this.materials, m + abi.MAT_COLOR, 4);
      gl.uniform3fv(u.emissive, this.materials, m + abi.MAT_EMISSIVE, 3);
      gl.bindVertexArray(mesh.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
      const stride = abi.INSTANCE_STRIDE * 4;
      const first = draws[d + abi.DRAW_FIRST] * stride;
      gl.vertexAttribPointer(3, 3, gl.FLOAT, false, stride, first);
      gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, stride, first + abi.INST_COLOR * 4);
      gl.vertexAttribPointer(5, 4, gl.FLOAT, false, stride, first + abi.INST_ROT * 4);
      gl.vertexAttribPointer(6, 4, gl.FLOAT, false, stride, first + abi.INST_SCALE * 4);
      gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0, draws[d + abi.DRAW_COUNT]);
    }
    gl.bindVertexArray(null);
  }
}

/** out = a[ai..] * b[bi..], column-major, where a and b share one array. */
function multiply(out, m, ai, bi) {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += m[ai + k * 4 + r] * m[bi + c * 4 + k];
      out[c * 4 + r] = sum;
    }
  }
}
