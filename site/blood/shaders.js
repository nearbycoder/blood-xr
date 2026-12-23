// The shaders behind the page's blood.
//
// Everything with a shape is drawn as thickness squared, in CSS pixels, and added up. The square of a
// round thing falls to nothing in a straight line at its edge, so it survives being sampled, and two
// shapes that touch run together the way liquid does. In the film, 1 is a full smear.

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
uniform vec4 knock;       // cell x, y, radius, strength: a ripple starts here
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
vec2 wave_(ivec2 p) { return texelFetch(film, clamp(p + shift, ivec2(0), size - 1), 0).gb; }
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
  return clamp(v * from, -from * 0.23, from * 0.23);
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
  // Words soak it up at their edge. Walls would make it pile up against them.
  n *= mix(0.80, 1.0, open_(p));

  // Ripples cross everything wet, letters too. They only bend what is drawn; no blood moves.
  vec2 w = wave_(p);
  float speed = w.y + (0.25 * (wave_(l).x + wave_(r).x + wave_(u).x + wave_(d).x) - w.x) * 0.9;
  speed -= length(push) * 0.16 * exp(-dot(e, e) / (pointer.z * pointer.z * 0.5));
  vec2 k = at - knock.xy;
  speed -= knock.w * exp(-dot(k, k) / (knock.z * knock.z));
  speed *= 0.982;
  o = vec4(n < 0.003 ? 0.0 : min(n, 6.0), clamp((w.x + speed) * 0.997, -4.0, 4.0), speed, 0);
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

/** Smooth between texels, where straight lines would show as facets in the reflections. */
const CUBIC = `
vec4 cubic(sampler2D map, vec2 p) {
  vec2 s = vec2(textureSize(map, 0));
  vec2 i = floor(p - 0.5), f = p - 0.5 - i, r = 1.0 - f;
  vec2 w1 = (4.0 + f * f * (3.0 * f - 6.0)) / 6.0, w3 = f * f * f / 6.0;
  vec2 g0 = r * r * r / 6.0 + w1, g1 = 1.0 - g0;
  vec2 a = (i - 0.5 + w1 / g0) / s, b = (i + 1.5 + w3 / g1) / s;
  return g0.y * (g0.x * texture(map, a) + g1.x * texture(map, vec2(b.x, a.y)))
       + g1.y * (g0.x * texture(map, vec2(a.x, b.y)) + g1.x * texture(map, b));
}
`;

/** Type. Red: thickness squared. Green: 1 where the page has a hole, inside a letter's eye. */
export const TYPE = `${HEAD}${NOISE}${CUBIC}
uniform sampler2D skin;
uniform vec4 place;   // the texture's box in pixels
uniform float scale, swell, formed, time, most;
uniform vec4 eyes[2]; // middle and half size of the eyes that can shut
uniform float shut;
in vec2 at;
out vec4 o;
void main() {
  vec2 uv = (at - place.xy) / place.zw;
  vec4 t = cubic(skin, uv * vec2(textureSize(skin, 0)));
  float u = t.r * scale * scale;
  vec2 q = (at - place.xy) / scale;
  // Before it has formed, a word is beads that lie along its strokes.
  if (formed < 1.0) {
    float n = noise(q / most * 0.9 + 3.0) * 0.7 + noise(q / most * 2.3 + 9.0) * 0.3;
    float away = 1.0 - formed;
    float bead = smoothstep(0.30 + 0.5 * away, 0.62 + 0.5 * away, n);
    u = u * mix(bead * 1.25, 1.0, smoothstep(0.35, 1.0, formed)) - most * most * scale * scale * 0.5 * away * (1.2 - n);
  }
  // Never quite even: it gathers in places, and slowly moves.
  float lumps = 0.62 * noise(q / most * 0.62 + vec2(0.3, -time * 0.09)) + 0.38 * noise(q / most * 1.35 + vec2(5.0, -time * 0.14));
  u *= (0.50 + 0.92 * lumps) * (1.0 + swell);
  if (shut > 0.0) {
    for (int i = 0; i < 2; i++) {
      vec2 e = q - eyes[i].xy, wide = eyes[i].zw * 1.12;
      if (abs(e.x) > wide.x || abs(e.y) > wide.y) continue;
      // A lid is a film that falls from the top, lowest in the middle.
      float edge = -wide.y + shut * wide.y * 2.1 - e.x * e.x / wide.x * 0.22 * (1.0 - shut);
      float k = clamp((edge - e.y) / (most * 0.55), 0.0, 1.0);
      u += most * most * 0.5 * scale * scale * k * (2.0 - k) * t.g;
    }
  }
  // Held under what a half float can square.
  u = max(u, 0.0);
  o = vec4(u / (1.0 + u / 9000.0), t.g, 0, 0);
}`;

/** Drips: a root where they leave what they hang from, a thread, and a bead at the end. */
export const DRIP_V = `${HEAD}
layout(location = 0) in vec4 where;   // x, top, bottom, bead radius
layout(location = 1) in vec4 form;    // thread radius, root radius, seed, how far the thread has broken
uniform vec2 screen;
out vec2 at;
flat out vec4 a, b;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  float wide = max(where.w, form.y) * 1.8 + 6.0;
  at = vec2(where.x - wide, where.y - form.y * 1.7 - where.w - 2.0) + c * vec2(wide * 2.0, where.z - where.y + form.y * 1.7 + where.w * 2.4 + 4.0);
  a = where; b = form;
  gl_Position = vec4((at / screen * 2.0 - 1.0) * vec2(1, -1), 0, 1);
}`;
export const DRIP = `${HEAD}${NOISE}
in vec2 at;
flat in vec4 a, b;
out vec4 o;
void main() {
  float y = at.y, long_ = a.z - a.y, bead = a.w, thread = b.x;
  float x = at.x - a.x - (noise(vec2(y * 0.013 + b.z, b.z)) - 0.5) * min(long_ * 0.10, 7.0);
  float up = a.z - y;                       // above the bead's middle
  float below = y - a.y;
  // The bead tapers up into the thread like a tear.
  float tear = smoothstep(0.0, 1.0, clamp(up / (bead * 3.6), 0.0, 1.0));
  float wide = mix(bead, thread, pow(tear, 0.72));
  // A thread left alone breaks into beads.
  float lump = noise(vec2(y * 0.085 / max(thread, 1.0) * 3.0 + b.z * 7.0, b.z));
  float broken = b.w * smoothstep(bead * 1.4, bead * 3.0, up);
  wide = mix(wide, thread * 2.3 * sqrt(max(0.0, lump - 0.58)) , broken);
  wide += b.y * exp(-max(below, 0.0) / (b.y * 0.9 + 0.5)) * (1.0 - broken);
  float u = wide * wide - x * x;
  // A drip that has only just begun still ends as wide as its root.
  if (up < 0.0) { float last = bead + b.y * exp(-long_ / (b.y * 0.9 + 0.5)); u = last * last - x * x - up * up * 0.86; }
  // Inside what it hangs from it fades, so there is no seam.
  if (below < 0.0) u -= below * below * (b.y > 0.0 ? 1.6 : 1.0);
  if (b.y > 0.0) u *= mix(0.30, 1.0, smoothstep(-b.y, b.y * 0.9, below));
  o = vec4(max(u, 0.0), 0, 0, 0);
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
/** How far each part of the sheet hangs back as it runs off: a few long tongues, and small ones on them. */
float drain(float x) {
  float n = noise(vec2(x / 150.0 + form.z, form.z));
  float m = noise(vec2(x / 61.0 + form.z, 4.0));
  return n * n * n * 0.85 + m * m * m * 0.16;
}
float round_(vec2 p, vec2 half_, float r) {
  vec2 q = abs(p) - half_ + r;
  return r - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0);
}
/** A rounded edge 'r' wide, then flat. Thickness squared. */
float dome(float d, float r) {
  float k = clamp(1.0 - d / r, 0.0, 1.0);
  return r * r * max(0.0, d < 0.0 ? 0.0 : 1.0 - k * k);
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
    float w = fbm((at - rect.xy) * 0.0085 + seed + vec2(0, time * 0.03));
    float v = fbm((at - rect.xy) * 0.021 + seed * 3.0);
    // Thin in most places, and gathered into cords and pads in others.
    float thick = form.y * (0.15 + 4.2 * w * w + 1.1 * v * v) * (1.0 + 0.20 * beat);
    float wall = min(thick - d, d + 5.0 + 24.0 * v * v + 12.0 * w);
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
  } else if (kind == 5) {
    // Where a dark part of the page begins or ends: a thick wet edge right across.
    float w = (fbm(vec2(at.x * 0.0052 + seed, time * 0.05 + seed)) - 0.45) * 74.0;
    float d = form.x * (at.y - rect.y) + w + beat * 4.0;
    h = dome(d, form.w);
  } else {
    // The sheet. It spreads from a point, then runs off the bottom.
    vec2 c = form.xy;
    float grow = rect.x, fall = rect.y;
    float ang = atan(at.y - c.y, at.x - c.x);
    float n = fbm(vec2(cos(ang), sin(ang)) * 2.4 + seed);
    float reach = grow * length(screen) * 1.25;
    float d = reach * (0.72 + 0.55 * n) - length(at - c);
    if (fall > 0.0) {
      float here = drain(at.x), lean = (drain(at.x + 2.0) - drain(at.x - 2.0)) / 4.0 * screen.y;
      d = min(d, (at.y - (fall * 1.9 - here) * screen.y) / sqrt(1.0 + lean * lean));
    }
    h = dome(d, 30.0) * (0.10 + 1.5 * pow(fbm(at * 0.0042 + seed + vec2(0, -time * 0.5)), 1.5));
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

export const LOOK = `${HEAD}${NOISE}${CUBIC}
uniform sampler2D film, field, solid;
uniform vec2 screen;      // CSS pixels
uniform float cell, density, time, beat, sheet;
uniform vec2 offset;      // the part of a cell the page has scrolled
uniform vec3 paper;       // drawn under everything where 'sheet' says so
uniform vec2 light;
uniform vec3 melt[4];     // where an edge gives way to the page's own dark: y, direction, length
in vec2 uv;
out vec4 o;

vec2 bend;                // how far the ripples move what is under them

/** Thickness squared. */
float thick(vec2 at) {
  float run = cubic(film, (at + offset) / cell).r;
  vec2 p = at + bend;
  return 420.0 * max(0.0, run - 0.03) + texture(field, vec2(p.x, screen.y - p.y) / screen).r;
}

/** What the surface mirrors: a dark studio with one big soft window, a strip lamp and a pale floor. */
vec3 room(vec3 r) {
  vec2 q = r.xy / (1.0 + max(r.z, -0.7));
  q -= light * 0.10;
  // A lamp bent round the top left, so that every stroke finds a piece of it, whichever way it runs.
  float far_ = length(q), turn = atan(q.y, q.x) + 2.25;
  float band = smoothstep(0.36, 0.40, far_) * smoothstep(0.60, 0.53, far_);
  float span = smoothstep(1.12, 0.98, abs(turn));
  vec3 c = vec3(1.0, 0.955, 0.92) * band * span * 3.4;
  // A dimmer one low on the right, seen through the blood's own colour.
  float low = atan(-q.y, -q.x) + 2.25;
  c += vec3(1.0, 0.24, 0.20) * smoothstep(0.52, 0.60, far_) * smoothstep(0.76, 0.66, far_) * smoothstep(0.95, 0.3, abs(low)) * 1.15;
  // The ceiling is a little lit, and the page glows up from below at the very edge.
  c += vec3(0.60, 0.40, 0.42) * smoothstep(0.35, -1.0, q.y) * 0.34;
  c += vec3(1.0, 0.70, 0.60) * smoothstep(0.85, 1.2, far_) * 0.16;
  return c;
}

void main() {
  vec2 at = vec2(uv.x, 1.0 - uv.y) * screen;
  vec2 g = (at + offset) / cell;
  float k = 1.0;
  vec2 wave = vec2(cubic(film, g + vec2(k, 0)).g - cubic(film, g - vec2(k, 0)).g, cubic(film, g + vec2(0, k)).g - cubic(film, g - vec2(0, k)).g);
  bend = clamp(wave * 9.0, -9.0, 9.0);

  float e = 0.75;
  float u = thick(at);
  vec2 rise = vec2(thick(at + vec2(e, 0)) - thick(at - vec2(e, 0)), thick(at + vec2(0, e)) - thick(at - vec2(0, e))) / (2.0 * e);
  // The distance to the edge, near enough, for a smooth outline.
  float cover = smoothstep(0.0, 1.5 / density + 0.35, u / (length(rise) + 0.02));
  float h = sqrt(u);

  float hole = texture(field, vec2(at.x, screen.y - at.y) / screen).g;
  float under = sheet * (1.0 - smoothstep(0.35, 0.65, hole));

  // Its shadow. Light that came through is red, and gathers just inside the far edge.
  float above = sqrt(max(thick(at - vec2(5, 8)), 0.5 * thick(at - vec2(11, 19))));
  float shade = smoothstep(0.0, 26.0, above);

  // The edge meets the page at an angle, not straight down.
  vec2 slope = rise * 0.5 / sqrt(u + 26.0);
  float calm = smoothstep(6.0, 22.0, h);
  vec2 ripple = vec2(noise(at * 0.017 + vec2(0, time * 0.20)) - noise(at * 0.017 + vec2(3.1, time * 0.20)),
                     noise(at * 0.015 + vec2(8.0, -time * 0.16)) - noise(at * 0.015 + vec2(8.0, 2.3 - time * 0.16)));
  slope += ripple * 0.13 * calm - wave * 0.9 * smoothstep(1.0, 9.0, h);
  vec3 n = normalize(vec3(-slope, 1.0));

  // Thin blood is bright and lets the page through. Thick blood is nearly black.
  float t = h / 20.0;
  vec3 body = mix(vec3(0.74, 0.014, 0.026), vec3(0.52, 0.004, 0.018), smoothstep(0.08, 0.45, t));
  body = mix(body, vec3(0.26, 0.0015, 0.012), smoothstep(0.35, 1.0, t));
  body = mix(body, vec3(0.085, 0.001, 0.007), smoothstep(0.85, 2.0, t));
  // Light goes in at the lamp's side and comes out red on the other.
  float leave = max(0.0, dot(n.xy, normalize(vec2(0.55, 0.83))));
  body += vec3(0.74, 0.010, 0.020) * leave * leave * n.z * (0.92 + 0.45 * beat);
  // The very edge turns away from the light.
  body *= 0.45 + 0.55 * smoothstep(0.25, 0.75, n.z);

  float facing = clamp(n.z, 0.0, 1.0);
  float gloss = 0.05 + 0.60 * pow(1.0 - facing, 3.0);
  vec3 seen = room(reflect(vec3(0, 0, -1), n));
  // Nothing shines where there are words to read.
  float words = texture(solid, at / cell / vec2(textureSize(solid, 0))).r;
  vec3 c = body + seen * (gloss + 0.16) * (1.0 - 0.88 * words);
  float bright = max(c.r, max(c.g, c.b));
  c *= bright > 0.7 ? (0.7 + 0.3 * (1.0 - exp(-(bright - 0.7) / 0.3))) / bright : 1.0;

  for (int i = 0; i < 4; i++) {
    float into = melt[i].y * (at.y - melt[i].x);
    if (melt[i].z > 0.0 && into > 0.0 && into < melt[i].z + 90.0) {
      float left = 1.0 - smoothstep(0.0, melt[i].z, into);
      cover *= left;
      shade *= left;
    }
  }

  float grainy = (hash(floor(at * density)) - 0.5) * 0.014;
  vec3 base = (paper + grainy) * under;
  float dim = shade * 0.42;
  base = base * (1.0 - dim) + vec3(0.42, 0.02, 0.02) * dim * under * 0.55;
  float a = under + (1.0 - under) * dim;
  o = vec4(mix(base, c, cover), mix(a, 1.0, cover));
}`;

// ── Red cells, drifting behind everything ──

export const CELL_V = `${HEAD}
layout(location = 0) in vec4 where;   // x, y, radius, how lit
layout(location = 1) in vec4 form;    // the way its axis points, and nothing
uniform vec2 screen;
out vec2 at, place;
flat out vec4 a, b;
void main() {
  at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.2 - 1.1;
  place = where.xy + at * where.z;
  a = where; b = form;
  gl_Position = vec4((place / screen * 2.0 - 1.0) * vec2(1, -1), 0, 1);
}`;
/** A disc with a dent in both faces, met by a ray. */
export const CELL = `${HEAD}
uniform sampler2D solid;
uniform float cell;
in vec2 at, place;
flat in vec4 a, b;
out vec4 o;
float thickness(float r2) { return 0.30 * sqrt(max(0.0, 1.0 - r2)) * (0.34 + 1.35 * r2 - 0.72 * r2 * r2); }
void main() {
  vec3 axis = normalize(b.xyz), side = normalize(cross(axis, vec3(0.31, 0.93, 0.2))), up = cross(side, axis);
  vec3 from = vec3(at, 1.2), p;
  float hit = 0.0, z = 1.2;
  for (int i = 0; i < 18; i++) {
    p = vec3(at, z);
    vec3 q = vec3(dot(p, side), dot(p, up), dot(p, axis));
    float r2 = dot(q.xy, q.xy);
    float d = r2 < 1.0 ? abs(q.z) - thickness(r2) : length(vec2(sqrt(r2) - 0.99, q.z));
    if (d < 0.012) { hit = 1.0; break; }
    z -= max(d * 0.55, 0.012);
    if (z < -1.1) break;
  }
  if (hit == 0.0) discard;
  vec3 q = vec3(dot(p, side), dot(p, up), dot(p, axis));
  float r2 = min(dot(q.xy, q.xy), 0.97), e = 0.01;
  float fall = (thickness(r2 + e) - thickness(max(r2 - e, 0.0))) / (2.0 * e);
  vec3 n = normalize(side * (-2.0 * q.x * fall) + up * (-2.0 * q.y * fall) + axis * sign(q.z));
  float lamp = max(0.0, dot(n, normalize(vec3(-0.5, -0.75, 0.55))));
  float edge = pow(1.0 - max(n.z, 0.0), 2.5);
  // Behind words it neither shines nor glows at the rim, and is a shade darker.
  float words = texture(solid, place / cell / vec2(textureSize(solid, 0))).r;
  vec3 c = mix(vec3(0.20, 0.002, 0.010), vec3(0.74, 0.030, 0.040), 0.25 + 0.75 * lamp) * (1.0 - 0.25 * words);
  c += (vec3(0.9, 0.10, 0.09) * edge + vec3(1.0, 0.7, 0.62) * pow(lamp, 24.0)) * 0.35 * (1.0 - words);
  o = vec4(c * a.w, 1.0) * smoothstep(1.06, 0.98, length(at) * 0.99);
}`;
