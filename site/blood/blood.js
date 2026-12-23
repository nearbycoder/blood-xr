// The page's blood: one canvas over everything that is drawn and under everything that is read.
//
// A film runs over the page on a coarse grid. Letters, buttons, pools and frames are heights drawn
// at full size. The last pass joins the two and lights them. All positions are CSS pixels from the
// top left of the window.
import { BLUR, COVER, LOOK, SHAPE, SHAPE_V, SOLID, STEP, TYPE } from './shaders.js';

const DROPS = 24;
const KINDS = { vessel: 0, pool: 1, frame: 2, droplet: 3, sheet: 4 };

export class Blood {
  /** Render pixels per CSS pixel, and the film's steps a frame. `slower` and `faster` change them. */
  density = 1;
  steps = 2;
  cell = 3;
  paper = [0.9, 0.86, 0.81];
  /** How much of the page's paper is drawn here, so that letters can have holes in it. */
  sheet = 0;
  gravity = 1;
  dry = 0.0009;
  light = [0, 0];
  time = 0;
  beat = 0;
  #gl; #programs = {}; #film = []; #soft = []; #solid; #field; #vao; #size = [0, 0]; #grid = [0, 0];
  #drops = new Float32Array(DROPS * 4); #dropped = 0; #ran = 0; #slip = 0; #grain = 0;
  #pointer = new Float32Array(4); #push = new Float32Array(2);

  /** Null when this browser can't. */
  static create(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null;
    gl.getExtension('OES_texture_float_linear');
    return new Blood(canvas, gl);
  }

  constructor(canvas, gl) {
    this.canvas = canvas;
    this.#gl = gl;
    this.#vao = gl.createVertexArray();
    const jobs = { blur: [COVER, BLUR], step: [COVER, STEP], type: [SHAPE_V, TYPE], shape: [SHAPE_V, SHAPE], solid: [SHAPE_V, SOLID], look: [COVER, LOOK] };
    // Started together, so that drivers can compile them side by side.
    const started = Object.entries(jobs).map(([name, sources]) => [name, start(gl, ...sources)]);
    for (const [name, program] of started) this.#programs[name] = finish(gl, program, name);
  }

  get lost() { return this.#gl.isContextLost(); }

  resize(w, h, density = this.density) {
    const gl = this.#gl;
    this.density = density;
    this.canvas.width = Math.round(w * density);
    this.canvas.height = Math.round(h * density);
    const grid = [Math.ceil(w / this.cell), Math.ceil(h / this.cell) + 2];
    if (this.#field) for (const t of [this.#field]) drop(gl, t);
    this.#field = target(gl, this.canvas.width, this.canvas.height, gl.RG16F, gl.RG);
    if (grid[0] !== this.#grid[0] || grid[1] !== this.#grid[1]) {
      const old = this.#film[0];
      const was = this.#grid;
      const film = [0, 1].map(() => target(gl, ...grid, gl.R16F, gl.RED));
      if (old) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old.frame);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, film[0].frame);
        const [cw, ch] = [Math.min(was[0], grid[0]), Math.min(was[1], grid[1])];
        gl.blitFramebuffer(0, 0, cw, ch, 0, 0, cw, ch, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
      for (const t of [...this.#film, ...this.#soft, this.#solid]) if (t) drop(gl, t);
      this.#film = film;
      this.#soft = [0, 1].map(() => target(gl, ...grid, gl.R16F, gl.RED));
      this.#solid = target(gl, ...grid, gl.R8, gl.RED);
      this.#grid = grid;
    }
    this.#size = [w, h];
  }

  /** Adds blood: `amount` 1 is a full drip's thickness. */
  pour(x, y, radius, amount) {
    if (this.#dropped >= DROPS) return;
    this.#drops.set([x / this.cell, y / this.cell, Math.max(1, radius / this.cell), amount / this.steps], this.#dropped++ * 4);
  }

  /** Pushes the film as something moves through it. `wipe` 0 to 1 takes some of it away. */
  stir(x, y, dx, dy, radius, wipe = 0) {
    const c = this.cell;
    this.#pointer.set([x / c, y / c, radius / c, wipe]);
    this.#push.set([limit(dx / c / this.steps, 1.2), limit(dy / c / this.steps, 1.2)]);
  }

  /** The page moved up by `dy` pixels, and the film goes with it. */
  scroll(dy) { this.#slip += dy; }

  /** Makes a drawable of what `measureType` returned. */
  type(measured) {
    const gl = this.#gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, measured.w, measured.h, 0, gl.RG, gl.FLOAT, measured.data);
    smooth(gl);
    return { ...measured, data: null, texture };
  }

  forget(type) { this.#gl.deleteTexture(type.texture); }

  /**
   * Draws one frame. `words` are `{ type, x, y, scale, swell, formed }`, `shapes` are
   * `{ kind, x, y, w, h, a, b, seed, bevel }` and `solids` are `{ x, y, w, h, r }`.
   */
  draw({ words, shapes, solids, dt, run = true }) {
    const gl = this.#gl;
    this.time += dt;
    gl.bindVertexArray(this.#vao);
    gl.disable(gl.BLEND);
    if (run) this.#flow(solids, dt);
    else this.#dropped = 0;
    this.#shapes(words, shapes);
    this.#light();
  }

  /** Runs the film on its own, for a picture of something already under way. */
  settle(solids, steps) {
    this.#gl.bindVertexArray(this.#vao);
    this.#gl.disable(this.#gl.BLEND);
    for (let i = 0; i < steps; i++) this.#flow(solids, 1 / 60);
  }

  #flow(solids, dt) {
    const gl = this.#gl;
    const [w, h] = this.#grid;
    gl.viewport(0, 0, w, h);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#solid.frame);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const s = this.#programs.solid;
    gl.useProgram(s.program);
    gl.uniform2f(s.screen, w * this.cell, h * this.cell);
    gl.uniform1f(s.down, 1);
    for (const r of solids) {
      if (r.y > this.#size[1] || r.y + r.h < 0) continue;
      gl.uniform4f(s.box, r.x, r.y, r.w, r.h);
      gl.uniform4f(s.rect, r.x, r.y, r.w, r.h);
      gl.uniform1f(s.corner, Math.min(r.r, r.h / 2));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    const shift = Math.trunc(this.#slip / this.cell);
    this.#slip -= shift * this.cell;
    this.#grain += shift;
    // The film moves in time, not frames, but never in more than a few steps.
    this.#ran = Math.min(this.#ran + dt * 60 * this.steps, this.steps * 2.5);
    let n = Math.floor(this.#ran);
    this.#ran -= n;
    if (!n && (shift || this.#dropped)) n = 1;
    for (let i = 0; i < n; i++) {
      this.#pass('blur', this.#soft[0], (u) => { bind(gl, u.film, 0, this.#film[0]); gl.uniform2f(u.way, 1.5, 0); });
      this.#pass('blur', this.#soft[1], (u) => { bind(gl, u.film, 0, this.#soft[0]); gl.uniform2f(u.way, 0, 1.5); });
      this.#pass('step', this.#film[1], (u) => {
        bind(gl, u.film, 0, this.#film[0]);
        bind(gl, u.soft, 1, this.#soft[1]);
        bind(gl, u.solid, 2, this.#solid);
        gl.uniform2i(u.shift, 0, i ? 0 : shift);
        gl.uniform4fv(u.pointer, this.#pointer);
        gl.uniform2fv(u.push, this.#push);
        gl.uniform4fv(u.drops, this.#drops);
        gl.uniform1f(u.dry, this.dry);
        gl.uniform1f(u.gravity, this.gravity);
        gl.uniform2f(u.grain, 0, this.#grain);
      });
      this.#film.reverse();
    }
    this.#drops.fill(0);
    this.#dropped = 0;
    this.#push.fill(0);
    this.#pointer[3] = 0;
  }

  #pass(name, to, set) {
    const gl = this.#gl;
    const u = this.#programs[name];
    gl.useProgram(u.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.frame ?? null);
    set(u);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  #shapes(words, shapes) {
    const gl = this.#gl;
    const [w, h] = this.#size;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#field.frame);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);

    let u = this.#programs.type;
    gl.useProgram(u.program);
    gl.uniform2f(u.screen, w, h);
    gl.uniform1f(u.down, -1);
    gl.uniform1f(u.time, this.time);
    for (const { type, x, y, scale = 1, swell = 0, formed = 1, bevel } of words) {
      const place = [x - type.pad * scale, y - type.pad * scale, type.w / type.scale * scale, type.h / type.scale * scale];
      if (place[1] > h || place[1] + place[3] < 0) continue;
      gl.uniform4fv(u.place, place);
      gl.uniform4f(u.box, Math.max(0, place[0]), Math.max(0, place[1]), Math.min(w, place[0] + place[2]) - Math.max(0, place[0]), Math.min(h, place[1] + place[3]) - Math.max(0, place[1]));
      gl.uniform1f(u.scale, scale);
      gl.uniform1f(u.swell, swell);
      gl.uniform1f(u.formed, formed);
      gl.uniform1f(u.bevel, bevel ?? Math.min(30, Math.max(5, type.size * 0.1)) * Math.sqrt(scale));
      bind(gl, u.sdf, 0, type);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    u = this.#programs.shape;
    gl.useProgram(u.program);
    gl.uniform2f(u.screen, w, h);
    gl.uniform1f(u.down, -1);
    gl.uniform1f(u.time, this.time);
    for (const s of shapes) {
      const kind = KINDS[s.kind];
      const out = s.kind === 'sheet' ? 0 : s.reach ?? 40;
      const box = s.kind === 'sheet' ? [0, 0, w, h] : [s.x - out, s.y - out, s.w + out * 2, s.h + out * 2];
      if (box[1] > h || box[1] + box[3] < 0) continue;
      gl.uniform1i(u.kind, kind);
      gl.uniform4fv(u.box, box);
      gl.uniform4f(u.rect, s.x, s.y, s.w ?? 0, s.h ?? 0);
      gl.uniform4f(u.form, s.a ?? 0, s.b ?? 0, s.seed ?? 0, s.bevel ?? 12);
      gl.uniform1f(u.beat, s.beat ?? this.beat);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
  }

  #light() {
    const gl = this.#gl;
    this.#pass('look', null, (u) => {
      bind(gl, u.film, 0, this.#film[0]);
      bind(gl, u.field, 1, this.#field);
      gl.uniform2fv(u.screen, this.#size);
      gl.uniform1f(u.cell, this.cell);
      gl.uniform1f(u.density, this.density);
      gl.uniform1f(u.time, this.time);
      gl.uniform1f(u.beat, this.beat);
      gl.uniform1f(u.sheet, this.sheet);
      gl.uniform2f(u.offset, 0, this.#slip);
      gl.uniform3fv(u.paper, this.paper);
      gl.uniform2fv(u.light, this.light);
    });
  }
}

const limit = (x, most) => Math.max(-most, Math.min(most, x));

function start(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}

function finish(gl, program, name) {
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const logs = gl.getAttachedShaders(program).map((s) => gl.getShaderInfoLog(s)).join('\n');
    throw new Error(`The ${name} shader failed: ${gl.getProgramInfoLog(program)}\n${logs}`);
  }
  const found = { program };
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const key = gl.getActiveUniform(program, i).name.replace('[0]', '');
    found[key] = gl.getUniformLocation(program, key);
  }
  return found;
}

function smooth(gl) {
  for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
}

function target(gl, w, h, inner, format) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, inner === gl.R8 ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT, null);
  smooth(gl);
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  return { texture, frame };
}

function drop(gl, { texture, frame }) {
  gl.deleteTexture(texture);
  gl.deleteFramebuffer(frame);
}

function bind(gl, location, unit, { texture }) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform1i(location, unit);
}
