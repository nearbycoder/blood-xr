// The shaders behind the page's blood. Heights are in CSS pixels, except in the simulation, where 1
// is about as thick as a running drip.

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

const NOISE = `
float hash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334673u;
  return float(n) * (1.0 / 4294967295.0);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
  return s;
}
`;

/** One triangle over everything. */
export const COVER = `${HEAD}
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
  gl_Position = vec4(uv * 2.0 - 1.0, 0, 1);
}`;

// ── The simulation: a thin film that runs downhill, pulls itself together and never loses a drop ──

/** One pass of a blur. The film is drawn towards where the blurred film is thick, which is what
 *  makes it bead. */
export const BLUR = `${HEAD}
uniform sampler2D film;
uniform vec2 way;
out vec4 o;
void main() {
  vec2 at = gl_FragCoord.xy / vec2(textureSize(film, 0));
  vec2 d = way / vec2(textureSize(film, 0));
  float s = texture(film, at).r * 0.227;
  s += (texture(film, at + d * 1.385).r + texture(film, at - d * 1.385).r) * 0.316;
  s += (texture(film, at + d * 3.231).r + texture(film, at - d * 3.231).r) * 0.0703;
  o = vec4(s);
}`;

/** One step. Each face's flow is worked out the same way from both of its sides, so what leaves one
 *  cell arrives in the next. y runs down the page, as it does in CSS. */
export const STEP = `${HEAD}${NOISE}
uniform sampler2D film, soft, solid;
uniform ivec2 shift;
uniform vec4 pointer;     // cell x, y, radius, how much it wipes away
uniform vec2 push;        // cells a step
uniform vec4 drops[24];   // cell x, y, radius, amount
uniform float dry, gravity;
uniform vec2 grain;       // moves the paper's grain with the page
out vec4 o;

ivec2 size;
float film_(ivec2 p) {
  p += shift;
  if (p.x < 0 || p.x >= size.x || p.y < 0 || p.y >= size.y) return 0.0;
  return texelFetch(film, p, 0).r;
}
float soft_(ivec2 p) { return texelFetch(soft, clamp(p + shift, ivec2(0), size - 1), 0).r; }
float open_(ivec2 p) { return 1.0 - texelFetch(solid, clamp(p, ivec2(0), size - 1), 0).r; }
float runs(float h) { return h * h / (0.55 + h); }

/** What crosses from a to b. */
float flow(ivec2 a, ivec2 b, float ha, float hb, float down) {
  vec2 at = (vec2(a) + vec2(b)) * 0.5 + 0.5;
  float pa = 0.42 * ha - 0.95 * soft_(a), pb = 0.42 * hb - 0.95 * soft_(b);
  float wet = 0.55 + 0.9 * noise((at + grain) * vec2(0.11, 0.035));
  float v = 0.30 * wet * 0.5 * (runs(ha) + runs(hb)) * (pa - pb + down * gravity);
  float near = exp(-dot(at - pointer.xy, at - pointer.xy) / (pointer.z * pointer.z));
  v += near * (down > 0.0 ? push.y : push.x);
  float from = v > 0.0 ? ha : hb;
  return clamp(v * from, -from * 0.23, from * 0.23) * min(open_(a), open_(b));
}

void main() {
  size = textureSize(film, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  float h = film_(p);
  ivec2 l = p - ivec2(1, 0), r = p + ivec2(1, 0), u = p - ivec2(0, 1), d = p + ivec2(0, 1);
  float n = h
    + flow(l, p, film_(l), h, 0.0) - flow(p, r, h, film_(r), 0.0)
    + flow(u, p, film_(u), h, 1.0) - flow(p, d, h, film_(d), 1.0);
  vec2 at = vec2(p) + 0.5;
  for (int i = 0; i < 24; i++) {
    vec2 e = at - drops[i].xy;
    if (drops[i].w > 0.0) n += drops[i].w * exp(-dot(e, e) / (drops[i].z * drops[i].z));
  }
  vec2 e = at - pointer.xy;
  n *= 1.0 - pointer.w * exp(-dot(e, e) / (pointer.z * pointer.z * 0.6));
  // Thin film dries; a thick run doesn't, until it has run thin.
  n -= n * dry * (1.0 + 6.0 * smoothstep(0.22, 0.02, n));
  n *= mix(1.0, 0.8, 1.0 - open_(p));
  o = vec4(n < 0.003 ? 0.0 : min(n, 6.0));
}`;

// ── Things with a fixed shape: letters, buttons, pools and frames, as heights ──

export const SHAPE_V = `${HEAD}
uniform vec4 box;     // where to draw, in pixels from the top left
uniform vec2 screen;
uniform float down;   // -1 where row 0 is the bottom
out vec2 at;          // pixels from the top left
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  at = box.xy + c * box.zw;
  gl_Position = vec4((at / screen * 2.0 - 1.0) * vec2(1, down), 0, 1);
}`;

/** Type. Red: height. Green: 1 where the page has a hole, inside a letter's eye. */
export const TYPE = `${HEAD}${NOISE}
uniform sampler2D sdf;
uniform vec4 place;   // the texture's box in pixels
uniform float scale, bevel, swell, formed, time;
in vec2 at;
out vec4 o;
void main() {
  vec2 uv = (at - place.xy) / place.zw;
  vec2 t = texture(sdf, uv).rg;
  float d = t.r * scale + swell;
  // Before it has formed, a word is beads that lie along its strokes.
  if (formed < 1.0) {
    float n = noise((at - place.xy) / (13.0 * scale)) + 0.5 * noise((at - place.xy) / (5.0 * scale) + 9.0);
    float bead = (n - 0.45) * 46.0 * scale;
    d = mix(min(d + 7.0 * scale, bead), d, smoothstep(0.0, 1.0, formed)) - (1.0 - formed) * 9.0 * scale;
  }
  // Thickness is never even, and gathers towards the feet of the letters.
  float r = bevel * (0.86 + 0.28 * noise(at * 0.017 / max(1.0, scale * 0.5) + vec2(0, time * 0.05)));
  float k = clamp(1.0 - d / r, 0.0, 1.0);
  float h = d <= -1.0 ? 0.0 : r * sqrt(max(0.0, 1.0 - k * k)) + clamp(d + 1.0, 0.0, 1.0) * 1.2;
  o = vec4(h, t.g, 0, 0);
}`;

/** Buttons, pools, frames, the droplet at the cursor and the sheet that covers the screen. */
export const SHAPE = `${HEAD}${NOISE}
uniform int kind;
uniform vec4 rect;    // x, y, width, height
uniform vec4 form;    // corner, level or thickness, seed, bevel
uniform float time, beat;
uniform vec2 screen;
in vec2 at;
out vec4 o;
float round_(vec2 p, vec2 half_, float r) {
  vec2 q = abs(p) - half_ + r;
  return r - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0);
}
float dome(float d, float r) {
  float k = clamp(1.0 - d / r, 0.0, 1.0);
  return d <= -1.0 ? 0.0 : r * sqrt(max(0.0, 1.0 - k * k)) + clamp(d + 1.0, 0.0, 1.0) * 1.2;
}
void main() {
  vec2 mid = rect.xy + rect.zw * 0.5, p = at - mid, half_ = rect.zw * 0.5;
  float seed = form.z, h = 0.0;
  if (kind == 0) {
    // A vessel, filled from the bottom to 'level'. The surface sways.
    float d = round_(p, half_, min(form.x, half_.y));
    float top = half_.y - form.y * rect.w * 1.12;
    top += sin(at.x * 0.045 + time * 2.6 + seed) * 2.6 + sin(at.x * 0.021 - time * 1.7) * 2.0;
    h = dome(min(d - 1.0 + beat, form.y >= 1.0 ? 1e3 : p.y - top), form.w);
  } else if (kind == 1) {
    // A pool with a loose edge.
    float w = fbm(at * 0.011 + seed + vec2(0, time * 0.06)) - 0.5;
    float d = round_(p, half_, min(form.x, half_.y)) + w * form.y + beat * 3.0;
    h = dome(d, form.w);
  } else if (kind == 2) {
    // The wall of a chamber: a wet rim around an opening.
    float d = round_(p, half_, form.x);
    float w = fbm(vec2(atan(p.y, p.x) * 5.0, seed) + at * 0.006) ;
    float thick = form.y * (0.45 + 1.2 * w) * (1.0 + 0.25 * beat);
    float wall = min(thick - d, d + 26.0 + 18.0 * w);
    h = dome(wall, form.w);
  } else if (kind == 3) {
    // The droplet at the cursor. 'form.xy' is its stretch.
    vec2 v = form.xy;
    float s = length(v), r = form.w;
    vec2 a = s > 0.01 ? v / s : vec2(0, 1);
    vec2 q = vec2(dot(p, a), dot(p, vec2(-a.y, a.x)));
    q.x *= q.x < 0.0 ? 1.0 / (1.0 + s) : 1.0;
    float d = r - length(q) * (1.0 + 0.25 * s * step(q.x, 0.0));
    h = dome(d + beat, r);
  } else {
    // The sheet. It spreads from a point, then runs off the bottom.
    vec2 c = form.xy;
    float grow = rect.x, fall = rect.y;
    float ang = atan(at.y - c.y, at.x - c.x);
    float n = fbm(vec2(cos(ang), sin(ang)) * 2.4 + seed);
    float reach = grow * length(screen) * 1.25;
    float d = reach * (0.72 + 0.55 * n) - length(at - c);
    float x = at.x / 90.0 + seed;
    float finger = pow(noise(vec2(x, seed)), 2.0) * 0.55 + 0.25 * noise(vec2(x * 3.1, 4.0));
    float edge = (fall * 1.9 - finger) * screen.y;
    d = min(d, fall > 0.0 ? at.y - edge : 1e3);
    h = dome(d, 34.0) + (d > 34.0 ? 9.0 * (fbm(at * 0.006 + seed + vec2(0, -time * 0.5)) - 0.45) : 0.0);
  }
  o = vec4(max(h, 0.0), 0, 0, 0);
}`;

/** Where the film may not go: under words, so they can always be read. */
export const SOLID = `${HEAD}
uniform vec4 rect;
uniform float corner;
in vec2 at;
out vec4 o;
void main() {
  vec2 q = abs(at - rect.xy - rect.zw * 0.5) - rect.zw * 0.5 + corner;
  o = vec4(clamp(corner - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0), 0.0, 1.0));
}`;

// ── What it looks like ──

export const LOOK = `${HEAD}${NOISE}
uniform sampler2D film, field;
uniform vec2 screen;      // CSS pixels
uniform float cell, density, time, beat, sheet;
uniform vec2 offset;      // the part of a cell the page has scrolled
uniform vec3 paper;       // drawn under everything where 'sheet' says so
uniform vec2 light;
in vec2 uv;
out vec4 o;

/** A cubic lookup: straight lines between cells would show as facets in the reflections. */
float cubic(vec2 p) {
  vec2 s = vec2(textureSize(film, 0));
  vec2 i = floor(p - 0.5), f = p - 0.5 - i, r = 1.0 - f;
  vec2 w1 = (4.0 + f * f * (3.0 * f - 6.0)) / 6.0, w3 = f * f * f / 6.0;
  vec2 g0 = r * r * r / 6.0 + w1, g1 = 1.0 - g0;
  vec2 a = (i - 0.5 + w1 / g0) / s, b = (i + 1.5 + w3 / g1) / s;
  return g0.y * (g0.x * texture(film, a).r + g1.x * texture(film, vec2(b.x, a.y)).r)
       + g1.y * (g0.x * texture(film, vec2(a.x, b.y)).r + g1.x * texture(film, b).r);
}

float height(vec2 at) {
  float run = cubic((at + offset) / cell);
  run = run < 0.012 ? 0.0 : 12.5 * pow(run, 0.58) * smoothstep(0.012, 0.07, run);
  float made = texture(field, vec2(at.x, screen.y - at.y) / screen).r;
  // A smooth meeting: a run leaves a letter with a neck, not a crease.
  return pow(run * run * run + made * made * made, 1.0 / 3.0);
}

/** A dark room with one tall window, a strip lamp and the pale page all around. */
vec3 room(vec3 r) {
  vec2 q = r.xy / (1.0 + max(r.z, -0.6));
  vec2 w = q - vec2(-0.42, -0.50) - light * 0.10;
  w = mat2(0.96, -0.28, 0.28, 0.96) * w;
  vec2 pane = smoothstep(vec2(0.20, 0.27), vec2(0.15, 0.22), abs(w));
  float bars = smoothstep(0.004, 0.016, abs(w.x)) * smoothstep(0.004, 0.016, abs(w.y + 0.03));
  vec3 c = vec3(1.0, 0.95, 0.90) * pane.x * pane.y * bars * 5.0;
  vec2 s = q - vec2(0.62, 0.18);
  c += vec3(1.0, 0.42, 0.36) * smoothstep(0.07, 0.0, abs(s.x + s.y * 0.35)) * smoothstep(0.55, 0.2, abs(s.y)) * 1.5;
  c += vec3(0.95, 0.72, 0.66) * smoothstep(0.2, 1.25, length(q)) * 0.32;
  return c;
}

void main() {
  vec2 at = vec2(uv.x, 1.0 - uv.y) * screen;
  float e = 1.0;
  float h = height(at);
  vec2 slope = vec2(height(at + vec2(e, 0)) - height(at - vec2(e, 0)), height(at + vec2(0, e)) - height(at - vec2(0, e))) / (2.0 * e);
  float hole = texture(field, vec2(at.x, screen.y - at.y) / screen).g;
  float under = sheet * (1.0 - smoothstep(0.35, 0.65, hole));

  // Its shadow on the page, soft with distance.
  float above = max(height(at + vec2(-5, -9)), height(at + vec2(-9, -17)) * 0.7);
  float shade = smoothstep(0.0, 22.0, above) * 0.34;

  float cover = smoothstep(0.25, 1.35, h);
  // Large still areas are never quite flat.
  float calm = smoothstep(7.0, 20.0, h);
  vec2 ripple = vec2(noise(at * 0.021 + vec2(0, time * 0.22)) - noise(at * 0.021 + vec2(3.1, time * 0.22)),
                     noise(at * 0.019 + vec2(8.0, -time * 0.17)) - noise(at * 0.019 + vec2(8.0, 2.3 - time * 0.17)));
  slope += ripple * 0.30 * calm * (1.0 + 0.5 * beat);
  vec3 n = normalize(vec3(-slope, 1.0));

  // Light comes back out red where it is thin and hardly at all where it is thick.
  float t = h / 15.0;
  vec3 body = mix(vec3(0.80, 0.030, 0.045), vec3(0.42, 0.004, 0.018), smoothstep(0.15, 0.75, t));
  body = mix(body, vec3(0.115, 0.002, 0.010), smoothstep(0.55, 1.65, t));
  // It glows on the side away from the window, where light leaves it.
  float leave = max(0.0, dot(n.xy, normalize(vec2(0.5, 0.85))));
  body += vec3(0.62, 0.018, 0.022) * pow(leave, 2.2) * (0.62 + 0.25 * beat);
  body *= 0.80 + 0.35 * n.z;

  float facing = clamp(n.z, 0.0, 1.0);
  float gloss = 0.045 + 0.70 * pow(1.0 - facing, 4.0);
  vec3 seen = room(reflect(vec3(0, 0, -1), n));
  vec3 c = body + seen * (gloss + 0.13);
  c = c / (1.0 + max(0.0, max(c.r, max(c.g, c.b)) - 0.75));

  // Paper, then shadow, then blood.
  float grainy = (hash(floor(at * density)) - 0.5) * 0.012;
  vec3 base = (paper + grainy) * under;
  float a = under;
  base *= 1.0 - shade * mix(0.5, 1.0, under);
  a = a + (1.0 - a) * shade * 0.8;
  o = vec4(mix(base, c, cover), mix(a, 1.0, cover));
}`;
