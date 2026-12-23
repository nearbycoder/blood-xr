// The page's blood: one canvas over everything that is drawn and under everything that is read.
//
// A film runs over the page on a coarse grid. Letters, buttons, pools and frames are heights drawn
// at full size. The last pass joins the two and lights them. All positions are CSS pixels from the
// top left of the window.
import { BLUR, CELL, CELL_V, COVER, DRIP, DRIP_V, LOOK, SHAPE, SHAPE_V, SOLID, STEP, TYPE } from './shaders.js';

const DROPS = 24;
/** The most drips drawn at once. */
const DRIPS = 160;
const CELLS = 140;
const EDGES = 4;
const KINDS = { vessel: 0, pool: 1, frame: 2, droplet: 3, sheet: 4, lip: 5 };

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
  #pointer = new Float32Array(4); #knock = new Float32Array(4); #melt = new Float32Array(EDGES * 3); #many; #deep; #eyes = new Float32Array(8); #push = new Float32Array(2);

  /** Null when this browser can't. */
  static create(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null;
    return new Blood(canvas, gl);
  }

  constructor(canvas, gl) {
    this.canvas = canvas;
    this.#gl = gl;
    // Half floats show as rough reflections on big letters, so use whole ones where they can be blended.
    this.#deep = gl.getExtension('EXT_color_buffer_float') && gl.getExtension('EXT_float_blend') && gl.getExtension('OES_texture_float_linear');
    this.#vao = gl.createVertexArray();
    this.#many = { drip: many(gl, DRIPS), cell: many(gl, CELLS) };
    const jobs = { blur: [COVER, BLUR], step: [COVER, STEP], type: [SHAPE_V, TYPE], shape: [SHAPE_V, SHAPE], solid: [SHAPE_V, SOLID], drip: [DRIP_V, DRIP], cell: [CELL_V, CELL], look: [COVER, LOOK] };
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
    this.#field = target(gl, this.canvas.width, this.canvas.height, this.#deep ? gl.RG32F : gl.RG16F, gl.RG);
    if (grid[0] !== this.#grid[0] || grid[1] !== this.#grid[1]) {
      const old = this.#film[0];
      const was = this.#grid;
      const film = [0, 1].map(() => target(gl, ...grid, gl.RGBA16F, gl.RGBA));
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

  /** Starts a ripple. */
  knock(x, y, radius, strength) { this.#knock.set([x / this.cell, y / this.cell, radius / this.cell, strength / this.steps]); }

  /** The page moved up by `dy` pixels, and the film goes with it. */
  scroll(dy) { this.#slip += dy; }

  /** Makes a drawable of what `measureType` returned. */
  type(measured) {
    const gl = this.#gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, this.#deep ? gl.RG32F : gl.RG16F, measured.w, measured.h, 0, gl.RG, gl.FLOAT, measured.data);
    smooth(gl);
    return { ...measured, data: null, texture };
  }

  forget(type) { this.#gl.deleteTexture(type.texture); }

  /**
   * Draws one frame. `words` are `{ type, x, y, scale, swell, formed }`, `shapes` are
   * `{ kind, x, y, w, h, a, b, seed, bevel }`, `drips` are `{ x, y0, y1, r, thread, root, seed,
   * broken }`, `cells` are `{ x, y, r, lit, ax, ay, az }`, `solids` are `{ x, y, w, h, r }`, and
   * `edges` are `{ y, way, long }`: where a lip gives way to the page's own dark.
   */
  draw({ words = [], shapes = [], drips = [], cells = [], edges = [], solids = [], dt, run = true }) {
    const gl = this.#gl;
    this.time += dt;
    gl.bindVertexArray(this.#vao);
    gl.disable(gl.BLEND);
    this.#mark(solids);
    if (run) this.#flow(dt);
    else this.#dropped = 0;
    this.#shapes(words, shapes, drips);
    this.#light(cells, edges);
  }

  /** Marks where the words are. */
  #mark(solids) {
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
  }

  #flow(dt) {
    const gl = this.#gl;
    const [w, h] = this.#grid;
    gl.viewport(0, 0, w, h);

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
        gl.uniform4fv(u.knock, this.#knock);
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
    this.#knock[3] = 0;
  }

  #pass(name, to, set) {
    const gl = this.#gl;
    const u = this.#programs[name];
    gl.useProgram(u.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.frame ?? null);
    set(u);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  #shapes(words, shapes, drips) {
    const gl = this.#gl;
    const [w, h] = this.#size;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#field.frame);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);

    let u = this.#programs.type;
    gl.useProgram(u.program);
    gl.uniform2f(u.screen, w, h);
    gl.uniform1f(u.down, -1);
    gl.uniform1f(u.time, this.time);
    for (const { type, x, y, scale = 1, swell = 0, formed = 1, shut = 0, eyes = [] } of words) {
      const place = [x - type.pad * scale, y - type.pad * scale, type.w / type.scale * scale, type.h / type.scale * scale];
      if (place[1] > h || place[1] + place[3] < 0) continue;
      gl.uniform4fv(u.place, place);
      gl.uniform4f(u.box, Math.max(0, place[0]), Math.max(0, place[1]), Math.min(w, place[0] + place[2]) - Math.max(0, place[0]), Math.min(h, place[1] + place[3]) - Math.max(0, place[1]));
      gl.uniform1f(u.scale, scale);
      gl.uniform1f(u.swell, swell);
      gl.uniform1f(u.formed, formed);
      gl.uniform1f(u.shut, eyes.length ? shut : 0);
      eyes.slice(0, 2).forEach((e, i) => this.#eyes.set([e.x + type.pad, e.y + type.pad, e.w / 2, e.h / 2], i * 4));
      gl.uniform4fv(u.eyes, this.#eyes);
      gl.uniform1f(u.most, type.size * 0.12);
      bind(gl, u.skin, 0, type);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    u = this.#programs.shape;
    gl.useProgram(u.program);
    gl.uniform2f(u.screen, w, h);
    gl.uniform1f(u.down, -1);
    gl.uniform1f(u.time, this.time);
    for (const s of shapes) {
      const kind = KINDS[s.kind];
      const out = s.reach ?? 40;
      const box = s.kind === 'sheet' ? [0, 0, w, h] : s.kind === 'lip' ? [0, s.a > 0 ? s.y - 60 : s.y - s.h, w, s.h + 60] : [s.x - out, s.y - out, s.w + out * 2, s.h + out * 2];
      if (box[1] > h || box[1] + box[3] < 0) continue;
      gl.uniform1i(u.kind, kind);
      gl.uniform4fv(u.box, box);
      gl.uniform4f(u.rect, s.x, s.y, s.w ?? 0, s.h ?? 0);
      gl.uniform4f(u.form, s.a ?? 0, s.b ?? 0, s.seed ?? 0, s.bevel ?? 12);
      gl.uniform1f(u.beat, s.beat ?? this.beat);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    this.#draw('drip', drips.filter((d) => d.y1 > -80 && d.y0 < h + 40), (d) => [d.x, d.y0, d.y1, d.r, d.thread ?? d.r * 0.4, d.root ?? 0, d.seed ?? 0, d.broken ?? 0]);
    gl.disable(gl.BLEND);
  }

  /** Draws many of one thing in one go. */
  #draw(name, things, row) {
    const gl = this.#gl;
    const { vao, buffer, data } = this.#many[name];
    const n = Math.min(things.length, data.length / 8);
    if (!n) return;
    for (let i = 0; i < n; i++) data.set(row(things[i]), i * 8);
    const u = this.#programs[name];
    gl.useProgram(u.program);
    gl.uniform2fv(u.screen, this.#size);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * 8);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.bindVertexArray(this.#vao);
  }

  #light(cells, edges) {
    const gl = this.#gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const s = this.#programs.cell;
    gl.useProgram(s.program);
    bind(gl, s.solid, 2, this.#solid);
    gl.uniform1f(s.cell, this.cell);
    this.#draw('cell', cells, (c) => [c.x, c.y, c.r, c.lit, c.ax, c.ay, c.az, 0]);
    this.#melt.fill(0);
    edges.slice(0, EDGES).forEach((e, i) => this.#melt.set([e.y, e.way, e.long], i * 3));
    this.#pass('look', null, (u) => {
      bind(gl, u.film, 0, this.#film[0]);
      bind(gl, u.field, 1, this.#field);
      bind(gl, u.solid, 2, this.#solid);
      gl.uniform2fv(u.screen, this.#size);
      gl.uniform1f(u.cell, this.cell);
      gl.uniform1f(u.density, this.density);
      gl.uniform1f(u.time, this.time);
      gl.uniform1f(u.beat, this.beat);
      gl.uniform1f(u.sheet, this.sheet);
      gl.uniform2f(u.offset, 0, this.#slip);
      gl.uniform3fv(u.paper, this.paper);
      gl.uniform2fv(u.light, this.light);
      gl.uniform3fv(u.melt, this.#melt);
    });
    gl.disable(gl.BLEND);
  }
}

function many(gl, most) {
  const vao = gl.createVertexArray(), buffer = gl.createBuffer(), data = new Float32Array(most * 8);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  for (const i of [0, 1]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
    gl.vertexAttribDivisor(i, 1);
  }
  return { vao, buffer, data };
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
  gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, inner === gl.R8 ? gl.UNSIGNED_BYTE : inner === gl.RG32F ? gl.FLOAT : gl.HALF_FLOAT, null);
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
