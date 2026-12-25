// WGSL for the shades from 60 up, with the same formulas as host/gl/gore.js: change them together.
// It is a module of its own, so an experience without these shades never compiles it.

export const GORE = /* wgsl */ `
const FLESH = 60u;
const TILE = 61u;
const SPLASH = 62u;
const STEEL = 63u;
const BLOOD = 64u;

struct Gore {
  @builtin(position) clip: vec4f,
  @location(0) to_eye: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) at: vec3f,
  // The rest belongs to the instance.
  @location(4) @interpolate(flat, either) one: vec4f,
  @location(5) @interpolate(flat, either) two: vec4f,
  @location(6) @interpolate(flat, either) origin: vec3f,
  @location(7) @interpolate(flat, either) rotation: vec4f,
}

@vertex fn vertex_gore(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f,
  @location(3) at: vec3f, @location(4) tint: vec4f, @location(5) rotation: vec4f, @location(6) scale: vec4f,
) -> Gore {
  var out: Gore;
  let s = scale.xyz;
  var world = at + turn(rotation, position * s);
  let n = normal * s.yzx * s.zxy * sign(s.x * s.y * s.z + 1e-30);
  out.normal = turn(rotation, n / max(length(n), 1e-30));
  out.uv = uv;
  out.rotation = rotation;
  out.one = tint;
  out.two = scale;
  out.origin = at;
  if (SHADE == FLESH) {
    // The tint is a plane in the mesh's own space, and the param may hold a second one, see SHADE_FLESH.
    out.one = select(tint * 2.0 - 1.0, vec4f(0.0), tint.w > 0.999);
    out.two = vec4f(0.0);
    if (scale.w > 0.5) {
      let b = vec3f(modulo(scale.w, 256.0), modulo(floor(scale.w / 256.0), 256.0), floor(scale.w / 65536.0)) / 127.5 - 1.0;
      let up = 1.0 - abs(b.x) - abs(b.y);
      let folded = (1.0 - abs(b.yx)) * select(vec2f(1.0), vec2f(-1.0), b.xy < vec2f(0.0));
      out.two = vec4f(normalize(vec3f(select(b.xy, folded, up < 0.0), up)), b.z);
    }
    out.origin = turn(vec4f(-rotation.xyz, rotation.w), view.eye.xyz - at) / s;
    out.normal = normal;
  } else if (SHADE == STEEL) {
    out.one = vec4f(scale.w);
  } else if (SHADE == BLOOD) {
    out.one = vec4f(max(s.x, s.y));
    if (material.params.x > 0.5) {
      // A curve that leaves both ends the way the rope runs there, thinner in the middle, as a thread of
      // liquid is before it parts.
      let u = position.z;
      let r = 1.0 - u;
      let bend = tint * 2.0 - 1.0;
      let off = (bend.xy * u * r * r - bend.zw * u * u * r) * s.z;
      let slope = bend.xy * r * (1.0 - 3.0 * u) - bend.zw * u * (2.0 - 3.0 * u);
      let thick = mix(s.x, s.y, u) * (1.0 - 0.4 * u * r);
      world = at + turn(rotation, vec3f(position.xy * thick + off, u * s.z));
      out.normal = turn(rotation, normalize(vec3f(normal.xy, -dot(slope, normal.xy))));
    }
  }
  out.at = select(world, position, SHADE == FLESH || SHADE == STEEL);
  out.clip = view.view_proj * vec4f(world, 1.0);
  out.to_eye = view.eye.xyz - world;
  return out;
}

var<private> v_at: vec3f;
var<private> v_one: vec4f;
var<private> v_two: vec4f;
var<private> v_from: vec3f;
var<private> v_turn: vec4f;

fn modulo(a: f32, b: f32) -> f32 { return a - b * floor(a / b); }
fn modulo2(a: vec2f, b: vec2f) -> vec2f { return a - b * floor(a / b); }
fn mirror(y: f32, rough: f32) -> vec3f { return vec3f(sky(real(y), real(rough))); }


fn gyr(p: vec3f) -> f32 { return dot(sin(p), cos(p.yzx)); }
fn gyr_rise(p: vec3f) -> vec3f { return cos(p) * cos(p.yzx) - sin(p.zxy) * sin(p); }
fn hash1(p: vec2f) -> f32 {
  var q: vec3f = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn rod(p: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> f32 {
  let ab = b - a; let ap = p - a;
  let h = clamp(dot(ap, ab) / dot(ab, ab), 0.0, 1.0);
  return length(ap - ab * h) - mix(ra, rb, h);
}
fn egg(p: vec3f, c: vec3f, r: vec3f) -> f32 {
  let n = (p - c) / r;
  let k = length(n);
  return k * (k - 1.0) / max(length(n / r), 0.0001);
}
fn join(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0);
  return min(a, b) - h * h * 0.25 / k;
}
// The nearest and next nearest point of a jittered grid: cells of fat, air and marrow.
fn cells(p: vec3f) -> vec2f {
  let i = floor(p); let f = p - i;
  var d: vec2f = vec2f(9.0);
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32(k >> 2));
    let w = i + o;
    let j = fract(sin(vec3f(dot(w, vec3f(12.71, 31.17, 7.47)), dot(w, vec3f(26.95, 18.33, 24.61)), dot(w, vec3f(11.35, 27.19, 12.46)))) * 437.585);
    let e = o + 0.7 * j - 0.35 - f;
    let r = dot(e, e);
    d = select(vec2f(d.x, min(d.y, r)), vec2f(r, d.x), r < d.x);
  }
  return sqrt(d);
}

// If q is inside a hollow, looks through it to the far wall. Says how deep that is.
fn hollow(q: ptr<function, vec3f>, n: ptr<function, vec3f>, way: vec3f, c: vec3f, r: vec3f) -> f32 {
  let o = ((*q) - c) / r; let d = way / r;
  let k = dot(o, o) - 1.0;
  if (k >= 0.0) { return 0.0; }
  let a = dot(d, d); let b = dot(o, d);
  let t = (sqrt(b * b - a * k) - b) / a;
  (*q) += way * t;
  (*n) = -normalize(((*q) - c) / (r * r));
  return t;
}

fn folds(p: vec3f) -> f32 {
  let q = p * 8.2 + 0.9 * sin(p.yzx * 5.0 + 0.7);
  return smoothstep(0.42, 0.0, abs(gyr(q)));
}

fn brain(p: vec3f) -> f32 {
  let side = abs(p.z) - 0.21;
  let d = egg(vec3f(p.xy, side), vec3f(0.04, 0.12, 0.0), vec3f(0.74, 0.50, 0.30));
  return join(d, egg(p, vec3f(-0.46, -0.32, 0.0), vec3f(0.30, 0.21, 0.34)), 0.05);
}

fn gut(p: vec3f, cross_: ptr<function, vec2f>) -> f32 {
  let row = clamp(floor((p.y + 0.72) / 0.36), 0.0, 3.0);
  let y = p.y + 0.54 - row * 0.36;
  var d: f32 = length(vec2f(max(abs(p.x) - 0.46, 0.0), y));
  // Half rings join each row to the next, on alternate sides.
  let turn_ = clamp(floor((p.y + 0.54) / 0.36), 0.0, 2.0);
  let s = select(-1.0, 1.0, modulo(turn_, 2.0) < 0.5);
  let e = vec2f(p.x * s - 0.46, p.y + 0.36 - turn_ * 0.36);
  if (e.x > 0.0) { d = abs(length(e) - 0.18); }
  let z = p.z - 0.07 * sin(p.x * 4.0 + p.y * 3.0);
  *cross_ = vec2f(d, z);
  return length(*cross_) - 0.17;
}

// What a cut shows: the colour at q, which moves to the far wall of a hollow, with its normal and in
// w how wet it is.
fn inside(kind: i32, q: ptr<function, vec3f>, n: ptr<function, vec3f>, way: vec3f) -> vec4f {
  let fine = gyr((*q) * 31.0 + 2.0 * sin((*q).zxy * 9.0));
  let grain = gyr((*q) * 67.0);
  let blood = vec3f(0.16, 0.002, 0.004);
  if (kind == 0) {
    let wall = join(rod((*q), vec3f(-0.05, 0.16, 0.0), vec3f(0.28, -0.60, 0.08), 0.49, 0.17), rod((*q), vec3f(-0.32, 0.10, 0.10), vec3f(0.08, -0.34, 0.16), 0.33, 0.22), 0.12);
    // Fibres run round the chambers.
    let fibre = gyr(vec3f((*q).xy * 13.0, (*q).z * 13.0) + 3.0 * wall) * 0.5 + 0.5 * gyr((*q) * vec3f(24.0, 60.0, 24.0));
    var c: vec3f = mix(vec3f(0.40, 0.022, 0.022), vec3f(0.60, 0.075, 0.055), 0.5 + 0.32 * fibre);
    let fat = smoothstep(-0.075, -0.03, wall) * smoothstep(-0.35, 0.35, (*q).y + 0.12 * fine);
    c = mix(c, vec3f(0.86, 0.56, 0.20), fat * 0.9);
    let at = (*q);
    var deep: f32 = hollow(q, n, way, vec3f(0.13, -0.16, -0.05), vec3f(0.17, 0.35, 0.18));
    if (deep == 0.0) { deep = hollow(q, n, way, vec3f(-0.27, -0.03, 0.13), vec3f(0.15, 0.28, 0.16)); }
    if (deep == 0.0) { deep = hollow(q, n, way, vec3f(-0.40, 0.42, 0.0), vec3f(0.15, 0.13, 0.15)); }
    if (deep == 0.0) { deep = hollow(q, n, way, vec3f(0.28, 0.46, -0.10), vec3f(0.15, 0.12, 0.13)); }
    if (deep == 0.0) { deep = hollow(q, n, way, vec3f(-0.02, 0.62, 0.0), vec3f(0.085, 0.34, 0.085)); }
    if (deep == 0.0) { deep = hollow(q, n, way, vec3f(-0.36, 0.76, 0.0), vec3f(0.06, 0.24, 0.06)); }
    if (deep > 0.0) {
      // Cords and ridges in the lining, and blood lying in the bottom.
      let rise = gyr_rise((*q) * vec3f(26.0, 12.0, 26.0));
      (*n) = normalize((*n) - 0.55 * (rise - (*n) * dot(rise, (*n))));
      let ridge = smoothstep(-0.4, 0.9, gyr((*q) * vec3f(26.0, 12.0, 26.0)));
      c = mix(vec3f(0.17, 0.004, 0.008), vec3f(0.56, 0.085, 0.065), ridge);
      c *= 1.0 / (1.0 + 2.2 * deep);
      return vec4f(c, 1.0);
    }
    // The pale lining, just before the edge of each chamber.
    let lip = min(egg(at, vec3f(0.13, -0.16, -0.05), vec3f(0.17, 0.35, 0.18)), egg(at, vec3f(-0.27, -0.03, 0.13), vec3f(0.15, 0.28, 0.16)));
    c = mix(c, vec3f(0.80, 0.34, 0.25), smoothstep(0.045, 0.0, lip) * 0.75);
    return vec4f(c, 0.8);
  }
  if (kind == 1) {
    let d = brain((*q)) + 0.085 * folds((*q));
    let grey = smoothstep(-0.115, -0.085, d + 0.012 * fine);
    var c: vec3f = mix(vec3f(0.95, 0.76, 0.60), vec3f(0.60, 0.27, 0.26), grey);
    // The tree in the cerebellum.
    let low = egg((*q), vec3f(-0.46, -0.32, 0.0), vec3f(0.30, 0.21, 0.34));
    if (low < 0.02) { c = mix(c, vec3f(0.66, 0.30, 0.27), smoothstep(0.0, 0.5, sin(atan2((*q).y + 0.30, (*q).x + 0.22) * 22.0 + 6.0 * sin(length((*q).xy + vec2f(0.22, 0.30)) * 20.0)))); }
    let core = min(egg((*q), vec3f(0.10, 0.02, 0.13), vec3f(0.17, 0.10, 0.08)), egg((*q), vec3f(0.10, 0.02, -0.13), vec3f(0.17, 0.10, 0.08)));
    c = mix(c, vec3f(0.70, 0.40, 0.33), smoothstep(0.02, -0.01, core));
    var deep: f32 = hollow(q, n, way, vec3f(0.02, 0.18, 0.0), vec3f(0.32, 0.075, 0.085));
    if (deep > 0.0) { return vec4f(vec3f(0.34, 0.035, 0.035) / (1.0 + 5.0 * deep), 1.0); }
    // Points where small vessels were cut through.
    let k = cells((*q) * 11.0);
    c = mix(c, vec3f(0.42, 0.01, 0.012), smoothstep(0.17, 0.11, k.x));
    return vec4f(c, 0.65);
  }
  if (kind == 2) {
    var m: vec3f = vec3f(abs((*q).x), (*q).yz);
    let k = cells((*q) * 17.0);
    var c: vec3f = mix(vec3f(0.86, 0.36, 0.34), vec3f(0.48, 0.055, 0.07), smoothstep(0.42, 0.10, k.x));
    c = mix(c, vec3f(0.95, 0.60, 0.54), smoothstep(0.12, 0.0, k.y - k.x) * 0.6);
    // The airway divides on its way down, a tube with a pale ring.
    var air: f32 = min(rod(m, vec3f(0.0, 0.40, 0.0), vec3f(0.36, 0.08, 0.0), 0.062, 0.05), rod(m, vec3f(0.36, 0.08, 0.0), vec3f(0.52, -0.44, 0.02), 0.05, 0.022));
    air = min(air, min(rod(m, vec3f(0.38, 0.04, 0.0), vec3f(0.62, -0.06, 0.12), 0.036, 0.016), rod(m, vec3f(0.30, 0.12, 0.0), vec3f(0.42, 0.42, -0.04), 0.036, 0.016)));
    air = min(air, rod((*q), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.38, 0.0), 0.062, 0.062));
    c = mix(c, vec3f(0.96, 0.80, 0.68), smoothstep(0.042, 0.022, air));
    if (air < 0.0) { return vec4f(vec3f(0.11, 0.006, 0.010), 1.0); }
    let vein = abs(gyr((*q) * 6.0 + 1.7));
    c = mix(c, vec3f(0.30, 0.012, 0.03), smoothstep(0.075, 0.03, vein) * 0.8);
    return vec4f(c, 0.6);
  }
  if (kind == 3) {
    var c: vec3f = mix(vec3f(0.27, 0.026, 0.018), vec3f(0.41, 0.060, 0.034), 0.5 + 0.3 * fine);
    let k = cells((*q) * 23.0);
    c *= 0.80 + 0.35 * smoothstep(0.02, 0.16, k.y - k.x);
    // Vessels, open where the blade went through them.
    var pipe: f32 = min(rod((*q), vec3f(-0.10, -0.10, 0.05), vec3f(-0.52, 0.18, 0.0), 0.075, 0.035), rod((*q), vec3f(-0.10, -0.10, 0.05), vec3f(0.52, 0.16, 0.0), 0.075, 0.03));
    pipe = min(pipe, min(rod((*q), vec3f(-0.30, 0.03, 0.03), vec3f(-0.40, -0.24, 0.10), 0.05, 0.025), rod((*q), vec3f(0.16, 0.02, 0.03), vec3f(0.22, 0.28, -0.06), 0.045, 0.02)));
    c = mix(c, vec3f(0.72, 0.36, 0.24), smoothstep(0.035, 0.015, pipe));
    if (pipe < 0.0) { return vec4f(blood * 0.7, 1.0); }
    let gall = rod((*q), vec3f(-0.06, -0.24, 0.22), vec3f(-0.12, -0.46, 0.24), 0.075, 0.11);
    if (gall < 0.0) { return vec4f(mix(vec3f(0.05, 0.13, 0.008), vec3f(0.16, 0.30, 0.02), 0.5 + 0.4 * fine), 1.0); }
    c = mix(c, vec3f(0.36, 0.42, 0.10), smoothstep(0.03, 0.01, gall));
    return vec4f(c, 0.9);
  }
  if (kind == 4) {
    // Cortex, then the pyramids round the pale pelvis.
    let hub = (*q).xy - vec2f(-0.02, 0.0);
    let a = atan2(hub.x + 0.14, hub.y) * 1.0;
    let out_ = join(join(length((*q) - vec3f(0.04, 0.40, 0.0)) - 0.41, length((*q) - vec3f(0.04, -0.40, 0.0)) - 0.41, 0.1), length((*q) - vec3f(0.17, 0.0, 0.0)) - 0.43, 0.2);
    var c: vec3f = mix(vec3f(0.52, 0.085, 0.045), vec3f(0.66, 0.16, 0.085), 0.5 + 0.35 * fine);
    let wedge = cos(a * 6.0);
    let in_ = smoothstep(-0.12, -0.16, out_);
    let pyramid = in_ * smoothstep(-0.15, 0.10, wedge) * smoothstep(-0.42, -0.35, -length(vec3f(hub.x * 1.2, hub.y * 0.72, (*q).z)) + 0.0 - 0.06 + 0.02 * grain + 0.02);
    c = mix(c, mix(vec3f(0.30, 0.014, 0.020), vec3f(0.47, 0.055, 0.050), 0.5 + 0.5 * sin(a * 90.0)), pyramid);
    let pelvis = egg((*q), vec3f(-0.06, 0.0, 0.0), vec3f(0.17, 0.30, 0.22)) + 0.04 * wedge;
    c = mix(c, vec3f(0.93, 0.66, 0.30), smoothstep(0.03, 0.0, pelvis));
    var deep: f32 = hollow(q, n, way, vec3f(-0.08, 0.0, 0.0), vec3f(0.10, 0.19, 0.13));
    if (deep > 0.0) { return vec4f(vec3f(0.62, 0.25, 0.11) / (1.0 + 6.0 * deep), 1.0); }
    c = mix(c, vec3f(0.80, 0.46, 0.26), smoothstep(-0.022, -0.012, out_));
    return vec4f(c, 0.8);
  }
  if (kind == 5) {
    var c: vec3f = mix(vec3f(0.80, 0.30, 0.24), vec3f(0.93, 0.50, 0.40), 0.5 + 0.3 * fine);
    let at = (*q);
    var deep: f32 = hollow(q, n, way, vec3f(0.31, 0.12, 0.0), vec3f(0.28, 0.58, 0.28));
    if (deep == 0.0) { deep = hollow(q, n, way, vec3f(0.02, -0.41, 0.0), vec3f(0.36, 0.19, 0.19)); }
    if (deep == 0.0) { deep = hollow(q, n, way, vec3f(-0.50, -0.38, 0.0), vec3f(0.08, 0.20, 0.08)); }
    if (deep > 0.0) {
      // Long folds, and what is left of a meal.
      let p = (*q) * vec3f(17.0, 4.0, 17.0) + 1.4 * sin((*q).yzx * 7.0);
      let rise = gyr_rise(p);
      (*n) = normalize((*n) - 0.7 * (rise - (*n) * dot(rise, (*n))));
      c = mix(vec3f(0.40, 0.055, 0.040), vec3f(0.93, 0.42, 0.27), smoothstep(-0.7, 0.8, gyr(p)));
      let soup = smoothstep(-0.18, -0.24, (*q).y + 0.02 * fine);
      c = mix(c, mix(vec3f(0.42, 0.42, 0.03), vec3f(0.62, 0.50, 0.08), smoothstep(-0.2, 0.6, gyr((*q) * 19.0))), soup);
      return vec4f(c / (1.0 + 1.1 * deep), 1.0);
    }
    let lip = min(egg(at, vec3f(0.31, 0.12, 0.0), vec3f(0.28, 0.58, 0.28)), egg(at, vec3f(0.02, -0.41, 0.0), vec3f(0.36, 0.19, 0.19)));
    c = mix(c, vec3f(0.62, 0.075, 0.06), smoothstep(0.05, 0.02, lip));
    return vec4f(c, 0.8);
  }
  if (kind == 6) {
    let r = length((*q));
    if ((*q).z < -0.60 || (rod((*q), vec3f(0.0, 0.0, -0.5), vec3f(0.12, -0.10, -1.0), 0.11, 0.11) < 0.0 && r > 0.60)) {
      return vec4f(mix(vec3f(0.94, 0.72, 0.44), vec3f(0.78, 0.30, 0.20), smoothstep(0.2, 0.7, fine)), 0.7);
    }
    var c: vec3f = vec3f(0.90, 0.84, 0.78);
    c = mix(c, vec3f(0.42, 0.030, 0.020), smoothstep(0.585, 0.565, r));
    c = mix(c, vec3f(0.92, 0.38, 0.12), smoothstep(0.545, 0.525, r));
    // The jelly is clear: what shows is the back of the eye, with its vessels.
    let lens = egg((*q), vec3f(0.0, 0.0, 0.40), vec3f(0.23, 0.23, 0.12));
    if (lens < 0.0) { return vec4f(mix(vec3f(0.88, 0.80, 0.55), vec3f(0.55, 0.42, 0.20), smoothstep(-0.05, 0.0, lens)), 1.0); }
    if (r < 0.515) {
      var e: vec3f = (*q); var m: vec3f = (*n);
      var deep: f32 = hollow(&e, &m, way, vec3f(0.0), vec3f(0.515));
      let vein = abs(gyr(e * 9.0 + 1.5 * sin(e.zxy * 6.0)));
      var back: vec3f = mix(vec3f(0.88, 0.25, 0.07), vec3f(0.36, 0.008, 0.008), smoothstep(0.12, 0.03, vein));
      if (e.z > 0.30) { back = vec3f(0.055, 0.020, 0.012); }
      (*n) = normalize(mix((*n), m, 0.35));
      return vec4f(mix(back / (1.0 + 0.9 * deep), vec3f(0.72, 0.62, 0.52), 0.20), 1.0);
    }
    return vec4f(c, 0.8);
  }
  if (kind == 7) {
    var x: vec2f;
    let d = gut((*q), &x);
    let a = atan2(x.y, x.x);
    let wavy = 0.014 * sin(a * 11.0 + (*q).x * 30.0) + 0.010 * sin((*q).x * 57.0 + a * 5.0);
    var c: vec3f = mix(vec3f(0.95, 0.50, 0.40), vec3f(0.86, 0.26, 0.22), smoothstep(-0.02, -0.05, d));
    let open_ = smoothstep(-0.075, -0.090, d + wavy);
    c = mix(c, vec3f(0.62, 0.075, 0.07), smoothstep(-0.050, -0.068, d + wavy));
    c = mix(c, vec3f(0.13, 0.010, 0.008), open_);
    c = mix(c, vec3f(0.34, 0.20, 0.035), open_ * smoothstep(-0.12, -0.14, d) * 0.7);
    return vec4f(c, 0.9);
  }
  if (kind == 8) {
    let shaft = length((*q).yz * vec2f(1.0, 1.0));
    let tip = smoothstep(0.40, 0.58, abs((*q).x));
    let k = cells((*q) * 19.0);
    let red = mix(vec3f(0.44, 0.010, 0.014), vec3f(0.72, 0.17, 0.10), smoothstep(0.1, 0.5, k.x));
    let edge = min(rod((*q), vec3f(-0.62, 0.0, 0.0), vec3f(0.62, 0.0, 0.0), 0.125, 0.125), min(length(vec3f(abs((*q).x) - 0.70, abs((*q).y) - 0.15, (*q).z)) - 0.21, 9.0));
    var c: vec3f = vec3f(0.93, 0.84, 0.66) * (0.93 + 0.07 * fine);
    let web = mix(vec3f(0.50, 0.045, 0.035), vec3f(0.95, 0.80, 0.60), smoothstep(0.16, 0.05, k.y - k.x));
    c = mix(c, mix(red, web, tip), smoothstep(-0.035, -0.052, edge));
    return vec4f(c, 0.55);
  }
  if (kind == 9) {
    // Rings, as it grew.
    let r = length((*q)) + 0.012 * fine;
    var c: vec3f = mix(vec3f(0.42, 0.17, 0.02), vec3f(1.0, 0.66, 0.16), 0.5 + 0.5 * sin(r * 62.0));
    c = mix(c, vec3f(1.0, 0.86, 0.50), smoothstep(0.2, 0.0, r));
    return vec4f(c, 1.0);
  }
  if (kind >= 14) {
    // A limb: skin, a little fat, bundles of muscle, and the bones along the middle.
    var limb: f32; var bone: f32;
    if (kind == 14) {
      limb = join(rod((*q), vec3f(-0.82, 0.02, 0.0), vec3f(-0.12, -0.10, 0.0), 0.19, 0.135), rod((*q), vec3f(-0.12, -0.10, 0.0), vec3f(0.46, 0.06, 0.0), 0.145, 0.085), 0.08);
      limb = join(limb, egg((*q), vec3f(0.60, 0.10, 0.0), vec3f(0.18, 0.14, 0.075)), 0.08);
      bone = rod((*q), vec3f(-0.92, 0.02, 0.0), vec3f(-0.14, -0.10, 0.0), 0.060, 0.056);
      bone = min(bone, min(rod((*q), vec3f(-0.10, -0.09, 0.050), vec3f(0.46, 0.06, 0.036), 0.036, 0.030), rod((*q), vec3f(-0.10, -0.09, -0.050), vec3f(0.46, 0.06, -0.036), 0.036, 0.030)));
    } else {
      limb = join(rod((*q), vec3f(-0.80, -0.06, 0.0), vec3f(-0.02, 0.05, 0.0), 0.25, 0.150), rod((*q), vec3f(-0.02, 0.05, 0.0), vec3f(0.68, -0.03, 0.0), 0.150, 0.085), 0.08);
      limb = join(limb, egg((*q), vec3f(0.22, -0.06, 0.0), vec3f(0.28, 0.14, 0.14)), 0.10);
      limb = join(limb, rod((*q), vec3f(0.75, -0.07, 0.0), vec3f(0.80, 0.32, 0.0), 0.095, 0.080), 0.08);
      bone = rod((*q), vec3f(-0.88, -0.05, 0.0), vec3f(-0.04, 0.05, 0.0), 0.075, 0.075);
      bone = min(bone, min(rod((*q), vec3f(0.02, 0.06, 0.020), vec3f(0.68, -0.02, 0.012), 0.058, 0.044), rod((*q), vec3f(0.04, 0.0, -0.075), vec3f(0.68, -0.04, -0.045), 0.024, 0.022)));
      bone = min(bone, rod((*q), vec3f(0.75, -0.05, 0.0), vec3f(0.80, 0.28, 0.0), 0.045, 0.035));
    }
    let k: vec2f = cells((*q) * vec3f(3.0, 13.0, 13.0));
    var c: vec3f = mix(vec3f(0.36, 0.018, 0.020), vec3f(0.58, 0.070, 0.050), 0.5 + 0.3 * fine);
    c = mix(c, vec3f(0.80, 0.40, 0.30), smoothstep(0.10, 0.02, k.y - k.x) * 0.6);
    c = mix(c, vec3f(0.90, 0.62, 0.26), smoothstep(-0.040, -0.028, limb + 0.005 * fine));
    c = mix(c, material.color.rgb, smoothstep(-0.014, -0.008, limb));
    c = mix(c, vec3f(0.30, 0.012, 0.016), smoothstep(0.022, 0.008, bone));
    c = mix(c, vec3f(0.93, 0.84, 0.66), smoothstep(0.006, -0.002, bone));
    c = mix(c, mix(vec3f(0.44, 0.010, 0.014), vec3f(0.72, 0.17, 0.10), 0.5 + 0.4 * grain), smoothstep(-0.022, -0.030, bone));
    return vec4f(c, 0.8);
  }
  // A bag: nothing but blood in it.
  return vec4f(mix(vec3f(0.24, 0.002, 0.004), vec3f(0.46, 0.006, 0.010), 0.5 + 0.3 * fine), 1.0);
}

// The skin of each organ: its colour, how bumpy it is, and in w how wet.
fn outside(kind: i32, p: vec3f, uv: vec2f, n: ptr<function, vec3f>) -> vec4f {
  let one = material.color.rgb; let two = material.emissive;
  let broad = gyr(p * 4.3 + 1.1 * sin(p.zxy * 3.0));
  let fine = gyr(p * 23.0 + 1.6 * sin(p.yzx * 11.0));
  var c: vec3f = mix(one, two, uv.x) * (1.0 + 0.16 * broad + 0.07 * fine);
  var rise: vec3f = gyr_rise(p * 19.0) * 0.05 + gyr_rise(p * 7.0) * 0.05;
  var wet: f32 = 1.0;
  let vein = abs(gyr(p * 5.2 + 1.3 * sin(p.yzx * 4.0 + 2.0)));
  if (kind == 0) {
    // Fat gathers near the top and beside the vessels that run down over it.
    let muscle = 1.0 - uv.x;
    let fat = 0.75 * smoothstep(0.48, 0.20, vein + 0.10 * fine) * smoothstep(-0.85, 0.35, p.y) * muscle;
    c *= 1.0 - 0.45 * smoothstep(-0.2, 1.0, broad) * muscle;
    c = mix(c, vec3f(0.90, 0.56, 0.20), fat * 0.80);
    c = mix(c, vec3f(0.42, 0.004, 0.010), smoothstep(0.150, 0.085, vein) * muscle);
    c = mix(c, vec3f(0.13, 0.05, 0.20), smoothstep(0.075, 0.035, abs(vein - 0.27)) * 0.7 * muscle);
    rise += gyr_rise(p * vec3f(30.0, 9.0, 30.0)) * 0.05 * muscle;
  } else if (kind == 1) {
    let groove = folds(p);
    c = mix(c, vec3f(0.42, 0.055, 0.075), groove * 0.85);
    c = mix(c, vec3f(0.50, 0.012, 0.030), smoothstep(0.06, 0.02, vein) * (1.0 - groove) * 0.75);
  } else if (kind == 2) {
    let k = cells(p * 8.0);
    c = mix(c, vec3f(0.44, 0.13, 0.17), smoothstep(0.10, 0.0, k.y - k.x) * (1.0 - uv.x) * 0.55);
    c = mix(c, vec3f(0.30, 0.10, 0.14), smoothstep(0.5, 1.2, broad) * (1.0 - uv.x) * 0.35);
    wet = 0.8;
  } else if (kind == 3) {
    c = mix(c, vec3f(0.13, 0.012, 0.016), smoothstep(0.3, 1.3, broad) * 0.5 * (1.0 - uv.x));
    rise *= 0.6;
  } else if (kind == 4) {
    c = mix(c, vec3f(0.24, 0.008, 0.012), smoothstep(0.06, 0.02, vein) * (1.0 - uv.x) * 0.6);
  } else if (kind == 5 || kind == 7) {
    c = mix(c, vec3f(0.66, 0.020, 0.030), smoothstep(0.085, 0.03, vein) * 0.75);
    c = mix(c, vec3f(0.32, 0.10, 0.30), smoothstep(0.05, 0.02, abs(vein - 0.24)) * 0.35);
    if (kind == 7) { rise.x += 0.22 * cos(p.x * 40.0); c *= 0.92 + 0.10 * sin(p.x * 40.0); }
    rise += gyr_rise(p * vec3f(24.0, 6.0, 24.0)) * 0.05;
  } else if (kind == 6) {
    let r = length(p.xy);
    if (uv.x < 0.5) {
      let red = smoothstep(0.11, 0.03, abs(gyr(p * 10.0 + 1.8 * sin(p.yzx * 7.0)))) * smoothstep(0.42, -0.25, p.z);
      c = mix(c, vec3f(0.74, 0.015, 0.020), red * 0.85);
      if (p.z > 0.0) {
        let ray = sin(atan2(p.y, p.x) * 34.0 + 3.0 * sin(r * 40.0));
        let iris = mix(vec3f(0.02, 0.17, 0.30), vec3f(0.16, 0.62, 0.66), 0.5 + 0.35 * ray + 0.5 * smoothstep(0.24, 0.12, r));
        c = mix(c, iris, smoothstep(0.275, 0.262, r));
        c = mix(c, vec3f(0.004, 0.012, 0.018), smoothstep(0.030, 0.010, abs(r - 0.268)));
        c = mix(c, vec3f(0.002), smoothstep(0.120, 0.108, r));
      }
      rise *= 0.12;
    }
    wet = 1.3;
  } else if (kind == 8) {
    c = mix(c, vec3f(0.62, 0.20, 0.12), smoothstep(0.7, 1.4, fine + 0.6 * broad) * 0.6);
    c = mix(c, vec3f(0.55, 0.05, 0.04), smoothstep(0.48, 0.62, abs(p.x)) * smoothstep(0.3, 1.2, broad + 0.4) * 0.5);
    wet = 0.55;
  } else if (kind == 9) {
    rise *= 0.4;
    c *= 1.0 + 0.5 * smoothstep(0.2, 1.0, fine);
  } else if (kind == 10) {
    // The label, with a drop on it.
    if (p.z > 0.0 && uv.x < 0.5) {
      let e = abs(p.xy - vec2f(0.0, 0.16));
      let card = max(e.x - 0.33, e.y - 0.27);
      let t = clamp((p.y + 0.03) / 0.38, 0.0, 1.0);
      let mark = abs(p.x) - 0.30 * sqrt(t) * (1.0 - t);
      c = mix(c, vec3f(0.92, 0.88, 0.80), smoothstep(0.012, 0.0, card));
      c = mix(c, vec3f(0.78, 0.010, 0.016), smoothstep(0.010, 0.0, mark));
    }
    rise *= 0.3;
  } else if (kind == 11) {
    rise *= 0.0;
    if (uv.x < 0.5) {
      // Acid, with bubbles going up in it, under a clear shine.
      let k = cells(p * 9.0);
      c = mix(vec3f(0.16, 0.72, 0.02), vec3f(0.72, 1.6, 0.10), smoothstep(0.30, 0.12, k.x));
    }
    wet = 1.4;
  } else if (kind >= 14) {
    // Skin: flushed where the bone is near, blue where a vein is, and pale between.
    let bare = 1.0 - uv.x;
    c = mix(c, c * vec3f(1.0, 0.60, 0.56), smoothstep(0.2, 1.7, broad + 1.2 * smoothstep(0.35, 0.90, p.x)) * bare * 0.8);
    c = mix(c, c * vec3f(0.58, 0.74, 0.88), smoothstep(0.10, 0.02, vein) * bare * 0.42);
    rise = gyr_rise(p * 7.0) * 0.03 + gyr_rise(p * 71.0) * 0.035;
    wet = 0.75;
  } else {
    rise *= 0.5;
    wet = 0.7;
  }
  if (kind < 9 || kind >= 14) {
    // Blood that has run over it, thick enough in places to lie smooth.
    let film = smoothstep(0.50, 0.66, 0.62 * gyr(p * vec3f(4.7, 2.3, 4.7) + 2.6) + 0.17 * fine + 0.14 * broad) * select(1.0, 0.55, kind == 6);
    c = mix(c, vec3f(0.36, 0.004, 0.007), film * 0.86);
    rise *= 1.0 - 0.6 * film;
    wet = mix(wet, 1.5, film);
  }
  (*n) = normalize((*n) - (rise - (*n) * dot(rise, (*n))));
  // Hollows between things hold less light.
  c *= mix(0.42, 1.0, uv.y);
  return vec4f(c, wet);
}

// Wet flesh: light goes in and comes out redder a little further on, and a film of blood over all of
// it mirrors the lamp: a dish of light with bright bulbs in it.
fn wet_light(plain: vec3f, n: vec3f, v: vec3f, wet: f32) -> vec3f {
  // What goes in deep comes back redder, so dark parts are richer than they are pale.
  let base = plain * (0.26 + 0.74 * plain);
  let l = view.to_sun;
  let nl = dot(n, l); let nv = clamp(dot(n, v), 0.0, 1.0);
  let soak = smoothstep(vec3f(-0.55, -0.22, -0.18), vec3f(1.0), vec3f(nl));
  var c: vec3f = base * (view.sun_color * soak * 0.92 + mix(view.below.rgb, view.above.rgb, n.y * 0.5 + 0.5) * 1.25);
  let r = 2.0 * dot(n, v) * n - v;
  let to_lamp = max(dot(r, l), 0.0);
  let edge = 0.035 + 0.75 * pow(1.0 - nv, 5.0);
  let dish = smoothstep(0.78, 0.99, to_lamp) * 0.085 + pow(to_lamp, 700.0) * 0.95;
  c += view.sun_color * dish * wet;
  c += mirror(r.y, 0.12) * edge * wet;
  // The warm lamps round the wall, along the sides.
  c += vec3f(1.0, 0.50, 0.19) * smoothstep(0.42, 0.0, abs(r.y - 0.12)) * edge * wet * 0.65;
  // Light from behind along the edges keeps the outline readable against the dark.
  c += pow(1.0 - nv, 3.2) * (base * 0.8 + 0.04) * material.params.y;
  return c;
}

fn aloft(v: vec3f) -> vec3f { return v + 2.0 * cross(v_turn.xyz, cross(v_turn.xyz, v) + v_turn.w * v); }

// 'n' comes in the mesh's own space.
fn flesh(normal: vec3f, v: vec3f, uv: vec2f, front: bool) -> vec3f {
  var n = normal;
  let kind = i32(material.params.x + 0.5);
  let past = dot(v_at, v_one.xyz) - v_one.w;
  let opened = dot(v_one.xyz, v_one.xyz) > 0.5;
  // Nobody sees the inside of a whole one. The return is there because a discarded pixel is otherwise worked
  // out to the end.
  if (select(!front, past > 0.0, opened) || (dot(v_two.xyz, v_two.xyz) > 0.5 && dot(v_at, v_two.xyz) - v_two.w > 0.0)) {
    discard;
    return vec3f(0.0);
  }
  var c: vec4f;
  if (front) {
    c = outside(kind, v_at, uv, &n);
    // Blood that ran over the skin beside the cut.
    if (opened) {
      let run = smoothstep(-0.20, -0.02, past + 0.07 * gyr(v_at * 11.0) + 0.04 * gyr(v_at * 29.0));
      c = mix(c, vec4f(0.30, 0.003, 0.006, 1.5), run * 0.88);
    }
  } else {
    // The first thing seen past a plane is the back of the skin, so here is the cut. The ray enters
    // through whichever plane it meets last.
    let way = normalize(v_at - v_from);
    var t: f32 = -1.0;
    var face: vec3f = -way;
    var k: f32 = dot(way, v_one.xyz);
    if (k < -0.0001) { t = (v_one.w - dot(v_from, v_one.xyz)) / k; face = v_one.xyz; }
    k = dot(way, v_two.xyz);
    if (k < -0.0001) {
      let s = (v_two.w - dot(v_from, v_two.xyz)) / k;
      if (s > t) { t = s; face = v_two.xyz; }
    }
    var q: vec3f = v_from + way * max(t, 0.0);
    let at = q; var m: vec3f = normalize(face);
    c = inside(kind, &q, &m, way);
    let rise = gyr_rise(at * 21.0) * 0.10 + gyr_rise(at * 47.0) * 0.06;
    m = normalize(m - (rise - m * dot(rise, m)));
    // Blood wells up over the face of the cut.
    let well = smoothstep(0.35, 1.25, gyr(at * 5.0 + 2.0) + 0.45 * gyr(at * 13.0));
    c = vec4f(mix(c.rgb, vec3f(0.34, 0.004, 0.007), well * select(0.55, 0.35, kind == 8 || kind == 9)), c.w);
    c.w = c.w * 0.9 + 0.35;
    n = m;
  }
  return wet_light(c.rgb, aloft(n), v, c.w) + c.rgb * material.params.z;
}

// Blood in the air: dark where it is deep, bright red where it is thin enough for light to come through,
// and as shiny as water. A drop mirrors the lamp over it and the warm lights round the wall.
fn blood(n: vec3f, v: vec3f) -> vec3f {
  let l = view.to_sun;
  let nv = clamp(dot(n, v), 0.0, 1.0); let nl = dot(n, l);
  let deep = nv * smoothstep(0.001, 0.016, v_one.x);
  let c = mix(vec3f(0.50, 0.0050, 0.0060), vec3f(0.105, 0.0004, 0.0012), deep);
  var light: vec3f = c * (view.sun_color * smoothstep(-0.75, 1.0, nl) + mix(view.below.rgb, view.above.rgb, n.y * 0.5 + 0.5));
  // Light that went in at the far side gathers opposite the lamp.
  light += vec3f(0.30, 0.0016, 0.0020) * view.sun_color * pow(clamp(0.5 - 0.5 * nl, 0.0, 1.0), 3.0) * (0.25 + 0.75 * nv);
  let r = 2.0 * dot(n, v) * n - v;
  let edge = 0.03 + 0.80 * pow(1.0 - nv, 5.0);
  // A small thing is a mirror of the whole room: a pane of light above, a warm band beside, dark below.
  let pane = smoothstep(0.80, 0.93, dot(r, l));
  let band = smoothstep(0.28, 0.0, abs(r.y - 0.18)) * smoothstep(0.55, 1.0, sin(atan2(r.x, -r.z) * 6.0 - 1.5708) * 0.5 + 0.5);
  light += view.sun_color * pane * 0.34;
  light += vec3f(1.0, 0.52, 0.20) * band * (0.05 + edge * 0.9);
  light += mirror(r.y, 0.1) * edge * 1.6;
  return light;
}

// Glazed tile under one lamp. The mesh's uv is metres along the surface. material.params: the size of a tile,
// 0 for a wall and 1 for a floor, how much brass band there is, and how strong the lamps on the wall
// are. m_emissive is where the big lamp hangs. The instance param is how high the blood stands, 0 to 1,
// plus whole numbers of a slow clock.
fn tiled(n: vec3f, v: vec3f, uv: vec2f, dist: f32) -> vec3f {
  let flat_ = material.params.y;
  let size = material.params.x;
  let clock = floor(v_two.w) * 0.02;
  let level = fract(v_two.w) * 1.02;
  let side = select(normalize(cross(vec3f(0.0, 1.0, 0.0), n)), vec3f(1.0, 0.0, 0.0), flat_ > 0.5);
  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, -1.0), flat_ > 0.5);
  var id: vec2f;
  var lean: vec2f;   // which way the nearest edge lies
  var edge: f32;  // metres to it
  if (flat_ > 0.5) {
    // Hexagons.
    var p: vec2f = uv / size; let r = vec2f(1.0, 1.7320508);
    let a = modulo2(p, r) - r * 0.5; let b = modulo2(p - r * 0.5, r) - r * 0.5;
    let g = select(b, a, dot(a, a) < dot(b, b));
    id = p - g;
    let q = abs(g);
    let d1 = q.x; let d2 = dot(q, vec2f(0.5, 0.8660254));
    lean = select(vec2f(0.5, 0.8660254), vec2f(1.0, 0.0), d1 > d2) * sign(g + 1e-6);
    edge = (0.5 - max(d1, d2)) * size;
  } else {
    // Bricks twice as wide as they are high, and a row of upright ones now and then.
    // Or squares, one above the other.
    let each = vec2f(select(size * 2.0, size, flat_ < -0.5), size);
    var p: vec2f = uv / each;
    if (flat_ > -0.5) { p.x += 0.5 * modulo(floor(p.y), 2.0); }
    id = floor(p);
    let g = p - id - 0.5;
    let q = (0.5 - abs(g)) * each;
    lean = select(vec2f(0.0, sign(g.y)), vec2f(sign(g.x), 0.0), q.x < q.y);
    edge = min(q.x, q.y);
  }
  let wide = fwidth(uv);
  let px = max(wide.x, wide.y);
  let seen = clamp(size * 0.35 / px - 0.6, 0.0, 1.0);
  let h1 = hash1(id * 7.13 + 3.1); let h2 = hash1(id * 3.71 + 11.7);
  // An edge narrower than a pixel would only sparkle.
  let crisp = clamp(0.011 / px - 0.6, 0.0, 1.0);
  let grout = smoothstep(0.0024 + 0.7 * px, 0.0010, edge) * seen;
  let bevel = smoothstep(0.013, 0.003, edge) * seen;

  // The glaze: uneven in colour, pooled darker towards the edges, crazed here and there.
  var c: vec3f = material.color.rgb * (0.72 + 0.55 * h1 * mix(0.6, 1.0, seen));
  c = mix(c, c * vec3f(0.72, 0.86, 1.05), h2 * 0.6);
  c *= 1.0 - 0.35 * smoothstep(0.022, 0.004, edge) * seen;
  let soil = gyr(v_at * 1.7) * 0.5 + 0.5 * gyr(v_at * 4.1 + 3.0);
  c *= 0.90 + 0.14 * soil;
  let craze = select(0.0, smoothstep(0.05, 0.0, abs(gyr(vec3f(uv * 60.0, h1 * 9.0)))) * seen, h2 > 0.72);
  c *= 1.0 - 0.45 * craze;
  c = mix(c, c * 0.22 + vec3f(0.003), grout);
  var gloss: f32 = mix(1.0, 0.06, grout);

  let tilt = lean * bevel * 0.55 * crisp + (vec2f(h1, h2) - 0.5) * 0.055 * seen + 0.012 * gyr_rise(vec3f(uv * 21.0, h1 * 7.0)).xy * seen;
  var m: vec3f = normalize(n + side * tilt.x + select(up, -up, flat_ > 0.5) * tilt.y);

  // Blood finds the joints first, then the low places, then all of it.
  var pool: f32 = 0.0;
  if (flat_ > 0.5 && level > 0.003) {
    let high = 0.30 * smoothstep(0.0, 0.009, edge) * mix(0.8, 1.0, seen) + 0.27 * (1.0 + 0.62 * soil) + 0.05 * h1 + 0.030 * length(v_at.xz - v_from.xz);
    let deep = level - high;
    let soft = 0.012 + 0.6 * px;
    pool = smoothstep(-soft, soft, deep);
    let thin = vec3f(0.34, 0.003, 0.004); let thick = vec3f(0.072, 0.0006, 0.0014);
    c = mix(c, mix(thin, thick, smoothstep(0.0, 0.13, deep)), pool);
    let wave = gyr_rise(vec3f(v_at.x * 3.1, clock * 3.0, v_at.z * 3.1)) * 0.020 + gyr_rise(vec3f(v_at.x * 9.0 + clock * 4.0, clock * 5.0, v_at.z * 8.0)) * 0.011;
    // The edge of a pool stands up a little and catches the light.
    let brim = pool * smoothstep(0.055, 0.0, deep);
    let calm = normalize(vec3f(wave.x, 1.0, wave.z) + vec3f(m.x, 0.0, m.z) * brim * 1.2);
    m = normalize(mix(m, calm, pool));
    gloss = mix(gloss, 1.35, pool);
  } else if (flat_ < 0.5) {
    // Old runs down the wall from where it was splashed, and a tide mark.
    let low = smoothstep(0.30 * level + 0.05, 0.0, v_at.y + 0.05 * soil);
    c = mix(c, vec3f(0.10, 0.001, 0.002), low * step(0.02, level));
  }

  let to = material.emissive - v_at;
  let far = length(to);
  let l = to / far;
  // The big lamp throws a round pool of light with a soft edge.
  let cone = smoothstep(0.30, 0.90, l.y);
  let fall = cone * 5.6 / (1.0 + far * far * 0.42);
  let h = normalize(l + v);
  let nl = max(dot(m, l), 0.0); let nv = clamp(dot(m, v), 0.0, 1.0); let nh = max(dot(m, h), 0.0);
  let glaze = 0.045 + 0.62 * pow(1.0 - nv, 5.0);
  let warm = vec3f(1.0, 0.90, 0.74);
  var light: vec3f = c * warm * nl * fall;
  light += warm * fall * gloss * (0.55 * pow(nh, 90.0) + 3.2 * pow(nh, 900.0)) * step(0.001, nl);
  // Six gas lamps round the wall.
  let turn_ = atan2(v_at.x, -v_at.z) / 1.0471976;
  let near_ = (floor(turn_) + 0.5) * 1.0471976;
  let gas = vec3f(sin(near_), 0.0, -cos(near_)) * material.params.z + vec3f(0.0, 2.35, 0.0);
  let g = gas - v_at;
  let reach = dot(g, g);
  let to_gas = g / sqrt(reach);
  let glow = material.params.w / (0.10 + reach * 1.15);
  let amber = vec3f(1.0, 0.46, 0.14);
  light += (c * (0.35 + 0.65 * max(dot(m, to_gas), 0.0)) + 0.5 * gloss * pow(max(dot(m, normalize(to_gas + v)), 0.0), 60.0)) * amber * glow;
  light += c * mix(view.below.rgb, view.above.rgb, m.y * 0.5 + 0.5) * 0.45;
  let r = 2.0 * dot(m, v) * m - v;
  light += mirror(r.y, 0.15) * glaze * gloss;
  // The lamp itself, mirrored: a disc of small bulbs.
  let disc = smoothstep(0.970, 0.993, dot(r, l));
  light += warm * disc * glaze * gloss * 7.0 * cone;
  return light;
}

// One splash of blood on a quad. The tint is a seed, how far it has run down, and how dry it is. The
// param is its age in seconds, or below zero for a puff of spray in the air.
fn splash(n: vec3f, v: vec3f, uv: vec2f, dist: f32) -> vec4f {
  let p = uv * 2.0 - 1.0;
  let seed = v_one.x * 40.0 + 1.0;
  let age = v_two.w;
  let run = v_one.y;
  let grown = 1.0 - exp(-age * 16.0);
  // A body, thin rays thrown out by how it landed, a bead at the end of each, and some that flew further.
  var o: vec2f = p;
  o.y -= run * 0.52;
  o /= mix(1.0, 0.62, run);
  let a = atan2(o.y, o.x); let r = length(o);
  let body = 0.33 + 0.060 * sin(a * 2.0 + seed * 3.0) + 0.045 * sin(a * 3.0 + seed * 7.0) + 0.022 * sin(a * 7.0 + seed * 11.0);
  var d: f32 = r - body * grown;
  let s = (a / 6.2831853 + 0.5) * 13.0; let k0 = floor(s);
  let u0 = hash1(vec2f(k0 + 0.5, seed)); let w0 = hash1(vec2f(seed + 1.7, k0 * 1.3));
  let mid = ((k0 + 0.5 + 0.36 * (w0 - 0.5)) / 13.0 - 0.5) * 6.2831853;
  let way = vec2f(cos(mid), sin(mid));
  let reach = body + 0.04 + 0.44 * u0 * u0;
  let t = clamp(dot(o, way), 0.0, reach * grown);
  d = join(d, length(o - way * t) - mix(0.055, 0.007, t / reach), 0.075);
  d = join(d, length(o - way * reach * grown) - 0.012 - 0.026 * w0, 0.022);
  d = min(d, length(o - way * min(reach + 0.07 + 0.16 * w0, 0.95) * grown) - 0.022 * fract(u0 * 7.3 + 0.2));
  if (run > 0.0) {
    // Trails that crawl down a wall, each at its own pace, with a bead at the end.
    let lane = floor((o.x + 1.0) * 5.5);
    for (var i = -1; i < 2; i++) {
      let k = lane + f32(i); let u = hash1(vec2f(k, seed)); let w = hash1(vec2f(seed + 2.0, k));
      let x = (k + 0.3 + 0.4 * u) / 5.5 - 1.0;
      if (abs(x) > 0.34) { continue; }
      let long_ = run * (0.35 + 1.05 * w) * (1.0 - exp(-age * (0.10 + 0.5 * u)));
      let across = abs(o.x - x - 0.012 * sin(o.y * 17.0 + u * 9.0));
      let down = clamp(-o.y, 0.0, long_);
      let bead = 0.020 + 0.020 * w + 0.020 * smoothstep(long_ - 0.12, long_, down);
      d = join(d, length(vec2f(across, o.y + down)) - bead, 0.035);
    }
  }
  let px = fwidth(d) + 0.0001;
  var cover: f32 = smoothstep(px, -px, d);
  let thick = smoothstep(0.0, -0.13, d);
  let slope = vec2f(dpdx(d), dpdy(d));
  // Up the slope of the edge, in the world.
  let along = dpdx(v_at); let up = dpdy(v_at);
  let g = cross(up, n) * slope.x + cross(n, along) * slope.y;
  let size = max(length(g), 1e-9);
  let brim = smoothstep(-0.11, -0.01, d);
  let lumps = gyr(vec3f(p * 9.0, seed)) * 0.5;
  let m = normalize(n + g / size * brim * 0.85 * sign(dot(cross(along, up), n)) + 0.07 * lumps * n.yzx);
  let dry = v_one.z;
  let c = mix(mix(vec3f(0.21, 0.0016, 0.0026), vec3f(0.070, 0.0004, 0.0010), thick), vec3f(0.046, 0.0028, 0.0020), dry * 0.75);
  let l = view.to_sun;
  let h = normalize(l + v);
  let nv = clamp(dot(m, v), 0.0, 1.0); let nh = max(dot(m, h), 0.0);
  let shine = 1.0 - 0.75 * dry;
  var light: vec3f = c * (view.sun_color * max(dot(m, l), 0.0) + mix(view.below.rgb, view.above.rgb, m.y * 0.5 + 0.5) * 1.2);
  light += view.sun_color * shine * (0.010 * pow(nh, 40.0) + 0.38 * pow(nh, 600.0));
  light += mirror(2.0 * dot(m, v) * m.y - v.y, 0.15) * (0.05 + 0.7 * pow(1.0 - nv, 5.0)) * shine;
  // Whatever is bright on the far side of it, mirrored in patches.
  let over = normalize(vec3f(-v.x, 0.55, -v.z) + n * 0.4);
  let glint = max(dot(normalize(m + 0.10 * lumps * n.zxy), normalize(over + v)), 0.0);
  light += vec3f(1.0, 0.82, 0.60) * shine * (0.005 * pow(glint, 30.0) + 0.34 * pow(glint, 900.0)) * (0.3 + 0.7 * thick);
  if (age < 0.0) {
    let cloud = smoothstep(1.0, 0.1, length(p) + 0.22 * gyr(vec3f(p * 3.6, seed + age)));
    light = vec3f(0.30, 0.004, 0.006) * (0.35 + 0.65 * view.sun_color * 0.3);
    cover = cloud * cloud;
  }
  return vec4f(light, cover * v_one.w);
}

// A blade along -Z of its mesh, 0 at the hilt and -1 at the point, with an edge bright from grinding.
// The param is how bloody it is, 0 to 1, plus whole numbers of a slow clock.
fn steel(n: vec3f, v: vec3f, uv: vec2f) -> vec3f {
  let amount = fract(v_one.x) * 1.02; let clock = floor(v_one.x) * 0.02;
  let along = -v_at.z;
  let ground = smoothstep(0.62, 0.72, uv.x);
  let brushed = sin(along * 900.0 + 6.0 * sin(uv.x * 40.0)) * 0.5 + sin(uv.x * 160.0) * 0.5;
  var c: vec3f = mix(vec3f(0.20, 0.215, 0.23), vec3f(0.62, 0.64, 0.66), ground);
  // Etched veins, as in folded steel.
  let folded = gyr(vec3f(uv.x * 7.0, along * 17.0, 0.0) + 1.6 * sin(vec3f(along * 9.0, uv.x * 6.0, 2.0)));
  c *= 1.0 + 0.20 * smoothstep(-0.1, 0.1, folded) * (1.0 - ground);
  let spot = gyr(vec3f(uv.x * 5.0, along * 9.0 - clock * 0.9, 3.0)) + 0.6 * gyr(vec3f(uv.x * 13.0, along * 21.0 - clock * 1.7, 1.0));
  let lane = gyr(vec3f(uv.x * 19.0, along * 1.3 - clock * 0.5, 7.0));
  let film = 0.5 + 0.22 * spot + 0.20 * lane + 0.32 * (along - 0.55);
  let cover = smoothstep(1.0 - amount * 1.1, 1.06 - amount * 1.1, film) * step(0.01, amount);
  let edge = cover * (1.0 - smoothstep(1.06 - amount * 1.1, 1.22 - amount * 1.1, film));
  let l = view.to_sun;
  let m = normalize(n + 0.03 * brushed * vec3f(1.0, 0.0, 1.0) * (1.0 - cover) + 0.25 * edge * n.zxy);
  let nl = max(dot(m, l), 0.0); let nv = clamp(dot(m, v), 0.0, 1.0);
  let up = 2.0 * dot(m, v) * m.y - v.y;
  // Polished, it mirrors the lamp as a broad pane and the warm lamps round the wall as bands along it.
  let r = 2.0 * dot(m, v) * m - v;
  let to_lamp = max(dot(r, l), 0.0);
  let gas = vec3f(1.0, 0.56, 0.24) * smoothstep(0.40, 0.0, abs(r.y - 0.14));
  let bare = c * (mirror(up, 0.25) * 1.5 + 0.09 + gas * 1.1 + view.sun_color * (0.10 * nl + 0.46 * smoothstep(0.62, 0.98, to_lamp) + 1.8 * pow(to_lamp, 300.0)));
  let red = mix(vec3f(0.30, 0.0022, 0.0040), vec3f(0.070, 0.0005, 0.0012), smoothstep(1.04 - amount * 1.1, 1.36 - amount * 1.1, film));
  var wet: vec3f = red * (view.sun_color * (0.25 + 0.75 * nl) + view.above.rgb) + (mirror(up, 0.1) + gas * 0.8) * (0.05 + 0.7 * pow(1.0 - nv, 5.0));
  wet += view.sun_color * (0.05 * smoothstep(0.80, 0.98, to_lamp) + 1.1 * pow(to_lamp, 700.0));
  return mix(bare, wet, cover);
}

@fragment fn fragment_gore(in: Gore, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  v_at = in.at;
  v_one = in.one;
  v_two = in.two;
  v_from = in.origin;
  v_turn = in.rotation;
  let away = length(in.to_eye);
  let v = in.to_eye / away;
  var n = normalize(in.normal);
  if (TWO_SIDED && !front) { n = -n; }
  var c = vec4f(0.0, 0.0, 0.0, 1.0);
  if (SHADE == FLESH) { c = vec4f(flesh(n, v, in.uv, front), 1.0); }
  if (SHADE == TILE) { c = vec4f(tiled(n, v, in.uv, away), 1.0); }
  if (SHADE == SPLASH) { c = splash(n, v, in.uv, away); }
  if (SHADE == STEEL) { c = vec4f(steel(select(-n, n, front), v, in.uv), 1.0); }
  if (SHADE == BLOOD) { c = vec4f(blood(n, v), 1.0); }
  return finish(real3(c.rgb), real(c.a), away, real3(v));
}
`;
