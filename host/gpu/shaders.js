// WGSL for every shading model, with the same formulas as host/gl/shaders.js: change them together.
// Positions are f32; colours and directions are f16 where the GPU has it, as `mediump` is in WebGL.
// One module serves every pipeline: the overrides cut it down to one model.

import { LOOK_STEP, MAX_MATERIALS } from '../abi.js';
import { SURFACES } from './surfaces.js';
import { GORE } from './gore.js';

const REAL = `
alias real = f32;
alias real3 = vec3f;
alias real4 = vec4f;`;

const REAL_F16 = `enable f16;
alias real = f16;
alias real3 = vec3h;
alias real4 = vec4h;`;

const BODY = /* wgsl */ `
struct View {
  view_proj: mat4x4f,
  eye: vec4f,
  to_sun: vec3f,
  exposure: f32,
  sun_color: vec3f,
  fog_start: f32,
  sky_top: vec3f,
  // 1 / the distance over which fog thickens, or 0 for none.
  fog_rate: f32,
  sky_horizon: vec3f,
  // 1 if fog fades things out, 0 if it gives them the sky's colour.
  dissolve: f32,
  sky_ground: vec4f,
  // The average light from the upper and lower half of the sky.
  above: vec4f,
  below: vec4f,
  // A sky ray is ray + x * ray_x + y * ray_y, for x and y in clip space.
  ray: vec4f,
  ray_x: vec4f,
  ray_y: vec4f,
  // Where the moving lamp is, and 1 / its reach squared. Its colour, and the time in seconds.
  lamp: vec4f,
  lamp_color: vec4f,
  // The middle of a room, then half its size.
  rooms: array<vec4f, 16>,
}
struct Material {
  shade: f32,
  flags: f32,
  image: f32,
  roughness: f32,
  color: vec4f,
  emissive: vec3f,
  metallic: f32,
  params: vec4f,
}
@group(0) @binding(0) var<uniform> view: View;
@group(1) @binding(0) var<uniform> material: Material;
@group(1) @binding(1) var tex_sampler: sampler;
@group(1) @binding(2) var tex: texture_2d<f32>;

override SHADE: u32 = 1;
// False writes solid alpha, so a surface hides the room in AR.
override BLEND: bool = false;
override ADDITIVE: bool = false;
override TWO_SIDED: bool = false;
override TEXTURED: bool = false;
override TUBE: bool = false;
override CUT: bool = false;
override ROUND: bool = false;
// The moving lamp falls on it, see MATF_LAMP.
override LAMPLIT: bool = false;
// SHADE_MADE is LIT with more to it, and draws one of these patterns.
// The uv says how bright a glow is, see MATF_SOFT.
override SOFT: bool = false;
// Turns to the eye, see MATF_CARD.
override CARD: bool = false;
override MADE: bool = false;
override PATTERN: u32 = 0;

const UNLIT = 0u;
const LIT = 1u;
const GLOW = 2u;
const TEXT = 3u;
const GRID = 4u;
// A material's flag: beyond the air of the place, see MATF_FAR.
const FAR = 16384u;
// Nothing is drawn there, see MATF_ROOM.
const ROOM = 262144u;
const WET = 20u;
const LIQUID = 6u;

struct Surface {
  @builtin(position) clip: vec4f,
  @location(0) to_eye: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(flat, either) color: vec4f,
  @location(4) world: vec3f,
  @location(5) local: vec3f,
  @location(6) @interpolate(flat, either) param: f32,
  // Metres past the plane of a cut.
  @location(7) past: f32,
  // A place on a wet skin, and its clock. For liquid, the place in the mesh's own space from where its
  // picture was taken. For a model, a place on it in metres, and how much light gets there.
  @location(8) skin: vec4f,
  // How the mesh is turned, for liquid.
  @location(9) @interpolate(flat, either) rotation: vec4f,
  // Where a model faces before it is turned, and the axis of its grain.
  @location(10) facing: vec4f,
  // Along the pictures on a fine thing, and which way their v runs.
  @location(11) tangent: vec4f,
}

// How far a pixel reaches in the distances of the letters' picture, from how its place there changes.
// The distances themselves are level along the middle of a stroke, so a stroke a pixel wide would come
// out sharp, just under the threshold, and gone.
fn softness(dx: vec2f, dy: vec2f) -> f32 { return clamp((length(dx) + length(dy)) * 26.0, 0.004, 0.36); }

fn turn(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

@vertex fn vertex(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f,
  @location(3) at: vec3f, @location(4) tint: vec4f, @location(5) rotation: vec4f, @location(6) scale: vec4f,
) -> Surface {
  return surface(position, normal, uv, at, tint, rotation, scale);
}

// The same for a mesh with a second shape, see MATF_MORPH.
@vertex fn vertex_morph(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f,
  @location(3) at: vec3f, @location(4) tint: vec4f, @location(5) rotation: vec4f, @location(6) scale: vec4f,
  @location(7) position_b: vec3f, @location(8) normal_b: vec3f,
) -> Surface {
  return surface(mix(position, position_b, scale.w), mix(normal, normal_b, scale.w), uv, at, tint, rotation, scale);
}

fn surface(position: vec3f, normal: vec3f, uv: vec2f, at: vec3f, tint: vec4f, rotation: vec4f, scale: vec4f) -> Surface {
  var out: Surface;
  let s = scale.xyz;
  var local = position * s;
  // Points the same way as normal / scale, and stays finite when an object is squashed flat.
  var n = normal * s.yzx * s.zxy * sign(s.x * s.y * s.z + 1e-30);
  if (ROUND) {
    local = position * (s - 2.0 * scale.w) + normal * scale.w;
    n = normal;
  }
  if (TUBE) {
    // Along the arc by position.z. The chord to there turns by half as much as the tube does.
    let h = 0.5 * scale.w * position.z;
    let chord = s.z * position.z * (1.0 - h * h * (1.0 - h * h * 0.05) / 6.0);
    let along = vec2f(sin(h), cos(h)) * chord;
    let end = vec2f(sin(2.0 * h), cos(2.0 * h));
    let ring = position.xy * mix(s.x, s.y, position.z);
    local = vec3f(ring.x, along.x + ring.y * end.y, along.y - ring.y * end.x);
    n = vec3f(normal.xy, normal.z - (s.y - s.x) / max(s.z, 1e-6));
    n = vec3f(n.x, n.y * end.y + n.z * end.x, n.z * end.y - n.y * end.x);
  }
  var world = at + turn(rotation, local);
  if (SHADE == BEAM) { world = beam_corner(at, turn(rotation, vec3f(0.0, 1.0, 0.0)), view.eye.xyz, scale.xyz, uv); }
  var facing = turn(rotation, n / max(length(n), 1e-30));
  if (CARD) {
    let toward = normalize(view.eye.xyz - at + vec3f(0.0, 0.0, 1e-6));
    var right = vec3f(toward.z, 0.0, -toward.x);
    // Seen from straight above there is no up, and any side will do.
    right = select(vec3f(1.0, 0.0, 0.0), right / max(length(right), 1e-6), dot(right, right) > 1e-6);
    let card = mat3x3f(right, cross(toward, right), toward);
    world = at + card * (world - at);
    facing = card * facing;
  }
  out.world = world;
  out.local = position;
  out.param = scale.w;
  out.clip = view.view_proj * vec4f(world, 1.0);
  out.to_eye = view.eye.xyz - world;
  out.normal = facing;
  out.color = material.color * tint;
  if (CUT) { out.past = dot(world, material.params.xyz) - material.params.w; }
  if (SHADE == GLOW) { out.color *= vec4f(material.emissive * (1.0 + scale.w), 1.0); }
  out.uv = uv;
  out.skin = vec4f(position * scale.xyz * material.params.y, scale.w);
  if (SHADE == WORN) {
    let rgb = u32(uv.x);
    let light = vec3f(vec3u(rgb, rgb >> 8u, rgb >> 16u) & vec3u(255u)) / 127.5;
    out.skin = vec4f(light * light, 0.0);
    out.uv = vec2f(floor(uv.y / 256.0), uv.y % 256.0) / 255.0;
  }
  if (MADE) {
    out.skin = vec4f(position, uv.x);
    out.facing = vec4f(normal, uv.y);
  }
  if (SHADE == FINE) {
    let along = tangent_of(normal, uv);
    out.tangent = vec4f(turn(rotation, along.xyz * s), along.w);
  }
  if (SHADE == LIQUID) { out.skin = vec4f(position * scale.xyz - material.params.xyz, 0.0); out.rotation = rotation; }
  if (SHADE == TEXT || SHADE == INLAY) {
    // Cells run left to right, then down; the quad's uv starts at its bottom left.
    let cell = u32(scale.w + 0.5);
    out.uv = (vec2f(f32(cell & 15u), f32(cell >> 4u)) + vec2f(uv.x, 1.0 - uv.y)) / 16.0;
  } else if (SHADE == GRID) {
    out.uv = world.xz / material.params.x;
  }
  return out;
}

// The sky's colour towards height y. Rougher reflections see a softer horizon. The background, fog
// and reflections all use it, so a distant object melts into what is behind it. The ground colour
// starts a little below level, so the far edge of a finite floor meets haze rather than a dark band.
fn sky(y: real, rough: real) -> real3 {
  let soft = mix(real(0.06), real(0.8), rough);
  let up = 1.0 - max(y, 0.0);
  let above = mix(real3(view.sky_top), real3(view.sky_horizon), mix(up * up * up, real(0.4), rough));
  return mix(real3(view.sky_ground.rgb), above, smoothstep(-soft, soft, y + 0.12 * (1.0 - rough)));
}

fn ambient(y: real) -> real3 {
  return mix(real3(view.below.rgb), real3(view.above.rgb), y * 0.5 + 0.5);
}

fn encode(linear: real3) -> real3 {
  // The cap keeps a very bright f16 colour from becoming infinity over infinity.
  let x = min(linear * real(view.exposure), real3(30000.0));
  let c = x / (1.0 + x);
  return select(1.055 * pow(c, real3(1.0 / 2.4)) - 0.055, c * 12.92, c < real3(0.0031308));
}

// What is seen from a liquid's surface along a direction.
fn around(at: vec3f, rotation: vec4f, dir: real3, rough: real) -> real3 {
  if (!TEXTURED) { return sky(dir.y, rough); }
  // Turned back into the mesh's own space, which is the picture's.
  var d = turn(vec4f(-rotation.xyz, rotation.w), vec3f(dir));
  if (material.params.w > 0.0) {
    // Where the ray meets a ball around the place the picture was taken from.
    let p = at;
    let b = dot(p, d);
    d = normalize(p + d * (sqrt(max(b * b - dot(p, p) + material.params.w * material.params.w, 0.0)) - b));
  }
  // The turn of the direction picks the mip level: the folds would throw off the texture unit's own.
  let turn = max(length(dpdx(d)), length(dpdy(d))) * f32(textureDimensions(tex, 0).x) * 0.5;
  var o = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  if (d.y < 0.0) { o = (1.0 - abs(o.yx)) * select(vec2f(1.0), vec2f(-1.0), o < vec2f(0.0)); }
  let level = max(log2(max(turn, 1.0)), f32(rough) * 6.0 - 0.6);
  let c = real3(textureSampleLevel(tex, tex_sampler, o * 0.5 + 0.5, level).rgb);
  return c * real(material.metallic) / (1.0 - min(c, real3(0.98)));
}

// One sun with GGX, sky light by direction, and the sky's own reflection. Everything fits f16:
// the renderer keeps roughness above 0.1, and 1 - NdotH^2 comes from a cross product because the plain subtraction
// loses the highlight to rounding.
fn lit(base: real3, n: real3, v: real3, at: vec3f, rotation: vec4f) -> real3 {
  let rough = real(material.roughness);
  let metal = select(real(material.metallic), real(0.0), SHADE == LIQUID);
  let f0 = mix(real3(0.04), base, metal);
  let diffuse = base * (1.0 - metal);
  let nv = saturate(dot(n, v));

  // Widen the highlight where the normal turns quickly inside a pixel, or it shimmers in a headset.
  let dx = dpdx(vec3f(n));
  let dy = dpdy(vec3f(n));
  let turning = real(min(0.5 * (dot(dx, dx) + dot(dy, dy)), 0.18));
  let r2 = rough * rough;
  let a = sqrt(min(r2 * r2 + turning, 1.0));

  let l = real3(view.to_sun);
  let h = normalize(l + v);
  let nl = max(dot(n, l), 0.0);
  let nh = max(dot(n, h), 0.0);
  let lh = max(dot(l, h), 0.0);
  let nxh = cross(n, h);
  let d = a / (dot(nxh, nxh) + nh * nh * a * a);
  var spec = min(d * d / (max(lh * lh, 0.1) * (a * 4.0 + 2.0)), 100.0);
  // The picture that a liquid mirrors has the lamps in it.
  if (SHADE == LIQUID && TEXTURED) { spec = 0.0; }
  let sun = (diffuse + f0 * spec) * real3(view.sun_color) * nl;

  // Karis's fit of the environment BRDF.
  let ry = 2.0 * dot(n, v) * n.y - v.y;
  let r = rough * real4(-1.0, -0.0275, -0.572, 0.022) + real4(1.0, 0.0425, 1.04, -0.04);
  let k = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  var mirror: real3;
  if (SHADE == LIQUID) { mirror = around(at, rotation, reflect(-v, n), rough); } else { mirror = mix(sky(ry, rough), ambient(ry), rough * rough); }
  return sun + diffuse * ambient(n.y) + mirror * (f0 * (r.z - 1.04 * k) + (r.w + 1.04 * k));
}

fn hash(p: vec3f) -> real {
  var q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return real(fract((q.x + q.y) * q.z));
}
// Smooth noise from 0 to 1, one bump to a unit.
fn swirl(p: vec3f) -> real {
  let i = floor(p);
  let t = real3(p - i);
  let f = t * t * (3.0 - 2.0 * t);
  return mix(
    mix(mix(hash(i), hash(i + vec3f(1, 0, 0)), f.x), mix(hash(i + vec3f(0, 1, 0)), hash(i + vec3f(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3f(0, 0, 1)), hash(i + vec3f(1, 0, 1)), f.x), mix(hash(i + vec3f(0, 1, 1)), hash(i + vec3f(1, 1, 1)), f.x), f.y), f.z);
}
// How much of the second colour there is, how high the surface stands, how much rougher it is, and how
// bright this brick, board or tile is among the others. p is in units of the pattern, along its grain.
fn made_pattern(p: vec3f, uv: vec2f, px: f32) -> real4 {
  var o = real4(0.0, 0.0, 0.0, 1.0);
  // What is smaller than a pixel would only sparkle.
  let near = real(1.0 - smoothstep(0.25, 0.7, px));
  if (PATTERN == 1u) {
    let a = swirl(vec3f((p.x + p.z) * 60.0, p.y * 0.6, (p.x - p.z) * 60.0));
    o = real4(a * 0.6 * real(1.0 - smoothstep(0.01, 0.04, px)), 0.0, (a - 0.5) * 0.25, 1.0);
  } else if (PATTERN == 2u) {
    let q = vec3f(p.x, p.y * 0.12, p.z);
    let d = length(q.xz + vec2f(0.31, 0.17)) * 5.0 + f32(swirl(q * 2.3)) * 2.6;
    let ring = real(fract(d));
    let fibre = swirl(vec3f(p.x * 34.0, p.y * 1.3, p.z * 34.0));
    let fine = real(1.0 - smoothstep(0.02, 0.05, px));
    o = real4(ring * ring * (1.0 - smoothstep(0.86, 1.0, ring)) * 0.85 + (fibre - 0.4) * 0.5 * fine, -fibre * 0.02 * fine, 0.08 * ring, 1.0);
  } else if (PATTERN == 3u) {
    let a = swirl(p * 2.1);
    let b = swirl(p * 6.3 + 3.7);
    let c = swirl(p * 19.0);
    let far = real(1.0 - smoothstep(0.03, 0.08, px));
    o = real4(clamp(a * 0.7 + b * 0.5 + (c - 0.5) * 0.4 * far - 0.25, 0.0, 1.0), (b * 0.05 + c * 0.025 * far) * near, 0.0, 1.0);
  } else if (PATTERN == 4u) {
    let warp = f32(swirl(p * 1.7)) * 2.2;
    let a = 1.0 - abs(2.0 * swirl(p * 1.3 + warp) - 1.0);
    let b = 1.0 - abs(2.0 * swirl(p * 3.9 - warp) - 1.0);
    o = real4(clamp(pow(a, 9.0) + pow(b, 12.0) * 0.45 + 0.12 * a, 0.0, 1.0), 0.0, 0.0, 1.0);
  } else if (PATTERN == 5u) {
    var q = vec2f(uv.x, uv.y * 2.9);
    let row = floor(q.y);
    q.x += 0.5 * fract(row * 0.5) * 2.0;
    let e = 0.5 - abs(fract(q) - 0.5);
    let joint = real(1.0 - smoothstep(0.018, 0.04 + px, min(e.x, e.y * 0.36)));
    let one = hash(vec3f(floor(q.x), row, 3.0));
    let grit = swirl(p * 26.0) * near;
    o = real4(joint * (1.0 - smoothstep(0.3, 0.9, real(px))), (1.0 - joint) * 0.05 + grit * 0.012, 0.0, 0.7 + 0.5 * one + 0.12 * grit);
  } else if (PATTERN == 6u) {
    var q = vec2f(uv.x, uv.y * 1.35);
    let row = floor(q.y);
    q.x += 0.5 * fract(row * 0.5) * 2.0;
    let f = fract(q);
    // Each hangs over the one below, with a round lower edge.
    let low = 0.24 * (1.0 - sqrt(max(1.0 - 4.0 * (f.x - 0.5) * (f.x - 0.5), 0.0)));
    let edge = real(smoothstep(low, low + 0.1 + px, f.y));
    let gap = real(smoothstep(0.0, 0.05 + px, 0.5 - abs(f.x - 0.5)));
    let one = hash(vec3f(floor(q.x), row, 7.0));
    o = real4((1.0 - edge * gap) * near, (edge * gap * (1.0 - real(f.y) * 0.6)) * 0.09 * near, 0.0, 0.72 + 0.45 * one - 0.18 * real(f.y) * near);
  } else if (PATTERN == 7u) {
    let board = floor(uv.x);
    let f = fract(uv.x);
    let one = hash(vec3f(board, 5.0, 2.0));
    let long = uv.y * 0.14 + f32(one) * 7.0;
    let joint = real(1.0 - smoothstep(0.012, 0.03 + px, min(0.5 - abs(f - 0.5), (0.5 - abs(fract(long) - 0.5)) * 7.0)));
    let fibre = swirl(vec3f(uv.x * 16.0, uv.y * 0.9 + f32(one) * 40.0, 1.0)) * near;
    o = real4(clamp(joint + (fibre - 0.45) * 0.6, 0.0, 1.0), (1.0 - joint) * 0.04 - fibre * 0.008, 0.0, 0.75 + 0.4 * hash(vec3f(board, floor(long), 9.0)));
  } else if (PATTERN == 8u) {
    let a = smoothstep(0.0, 0.32, abs(2.0 * swirl(p) - 1.0)) * smoothstep(0.0, 0.3, abs(2.0 * swirl(p * 1.3 + 7.1) - 1.0));
    let big = swirl(p * 0.06);
    o = real4((1.0 - a) * 0.8 * near + 0.35 * big, a * 0.16 * near, (1.0 - a) * 0.2 * near, 1.0);
  } else if (PATTERN == 9u) {
    let q = uv * 3.14159;
    let a = real(abs(sin(q.x)) * abs(cos(q.y * 0.5)) + abs(sin(q.y)) * abs(cos(q.x * 0.5))) * 0.7;
    let big = swirl(p * 0.05);
    o = real4(((1.0 - a) * near + big * 0.5) * 0.8, a * 0.25 * near, 0.0, 1.0);
  } else if (PATTERN == 10u) {
    var q = vec2f(uv.x, uv.y * 1.6);
    let row = floor(q.y);
    q.x += 0.5 * fract(row * 0.5) * 2.0;
    let f = fract(q) - vec2f(0.5, 0.0);
    let d = real(length(f * vec2f(1.0, 0.62)));
    let rim = smoothstep(0.34, 0.52, d) * near;
    let one = hash(vec3f(floor(q.x), row, 4.0));
    o = real4(rim, (1.0 - d * 1.5) * 0.22 * near, rim * 0.3, 0.8 + 0.35 * one);
  } else if (PATTERN == 11u) {
    let a = swirl(vec3f(p.x * 2.2, p.y * 0.28, p.z * 2.2));
    let b = swirl(vec3f(p.x * 0.5, p.y * 0.12, p.z * 0.5));
    o = real4(clamp(1.35 - a * 1.6 * near - b * 0.5, 0.0, 1.0), a * 0.3 * near, 0.0, 0.8 + 0.4 * b);
  } else if (PATTERN == 12u) {
    let a = swirl(p * 1.1) * 0.6 + swirl(p * 4.3 + 2.0) * 0.3 + swirl(p * 17.0) * 0.18;
    let bare = smoothstep(0.5, 0.64, a);
    o = real4(bare, bare * -0.01, bare * 0.4, 0.85 + 0.3 * a);
  } else if (PATTERN == 13u) {
    let q = uv * 2.0;
    let over = floor(fract((floor(q.x) + floor(q.y)) * 0.25) * 2.0);
    let f = fract(q);
    let a = real(mix(sin(f.x * 3.14159), sin(f.y * 3.14159), over));
    o = real4(a * near * real(0.3 + 0.7 * over), 0.0, 0.0, 1.0);
  } else if (PATTERN == 14u) {
    let e = 0.5 - abs(fract(uv) - 0.5);
    let joint = real(1.0 - smoothstep(0.012, 0.03 + px, min(e.x, e.y)));
    let one = hash(vec3f(floor(uv), 1.0));
    o = real4(joint * near, (1.0 - joint) * 0.03 * near, joint * 0.5, 0.88 + 0.2 * one);
  } else if (PATTERN == 15u) {
    let q = abs(fract(vec2f(uv.x + uv.y, uv.x - uv.y)) - 0.5);
    let wire = real(smoothstep(0.32 - px, 0.4 + px, max(q.x, q.y)));
    o = real4(mix(0.35, wire, near), wire * 0.2 * near, 0.0, mix(0.3, 1.0, mix(0.5, wire, near)));
  }
  return o;
}
// What a smooth surface mirrors: the sky, a darker world under it, and one long soft light overhead,
// which draws the highlights that show how a surface bends.
fn made_around(r: real3, rough: real) -> real3 {
  let soft = 0.12 + rough;
  let up = sky(r.y, rough);
  let dusk = 1.0 - 0.45 * (1.0 - rough) * smoothstep(0.05, -0.12, r.y) * smoothstep(-0.9, -0.1, r.y);
  let y = max(r.y, 0.04);
  let strip = smoothstep(0.42 + soft, 0.42 - soft, abs(r.x + 0.35 * y) / y) * smoothstep(1.5 + soft, 1.5 - soft, abs(r.z) / y) * smoothstep(0.1, 0.4, r.y);
  return up * dusk + real3(view.above.rgb) * strip * 2.2 / (1.0 + 5.0 * rough);
}
fn glint(n: real3, h: real3, lh: real, a: real) -> real {
  let nxh = cross(n, h);
  let nh = max(dot(n, h), 0.0);
  let d = a / (dot(nxh, nxh) + nh * nh * a * a);
  return min(d * d / (max(lh * lh, 0.1) * (a * 4.0 + 2.0)), 100.0);
}
fn made_lit(base: real3, n: real3, flat_n: real3, v: real3, rough: real, metal: real, coat: real, open: real) -> real3 {
  let f0 = mix(real3(0.04), base, metal);
  let diffuse = base * (1.0 - metal);
  let nv = clamp(dot(n, v), 0.0, 1.0);
  let dx = dpdx(vec3f(n));
  let dy = dpdy(vec3f(n));
  let turning = real(min(0.5 * (dot(dx, dx) + dot(dy, dy)), 0.18));
  let a = sqrt(min(rough * rough * rough * rough + turning, 1.0));
  let l = real3(view.to_sun);
  let h = normalize(l + v);
  let lh = max(dot(l, h), 0.0);
  // Deep inside, the sun has no way in either.
  let sun = smoothstep(0.08, 0.5, open);
  var c = (diffuse + f0 * glint(n, h, lh, a)) * real3(view.sun_color) * max(dot(n, l), 0.0) * sun;
  // Light goes round between bright surfaces, so they darken less.
  let reach = open / (1.0 - (1.0 - open) * diffuse * 0.8);
  c += diffuse * ambient(n.y) * reach;
  let shine = clamp(pow(nv + open, exp2(-14.0 * rough - 1.0)) - 1.0 + open, 0.0, 1.0);
  let m = 2.0 * dot(n, v) * n - v;
  let r = rough * real4(-1.0, -0.0275, -0.572, 0.022) + real4(1.0, 0.0425, 1.04, -0.04);
  let k = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  let mirror = mix(made_around(m, rough), ambient(m.y), rough * rough);
  c += mirror * (f0 * (r.z - 1.04 * k) + (r.w + 1.04 * k)) * shine;
  if (coat > 0.0) {
    let cv = clamp(dot(flat_n, v), 0.0, 1.0);
    let e = 1.0 - cv;
    let f = coat * (0.04 + 0.96 * e * e * e * e * e);
    let q = 2.0 * dot(flat_n, v) * flat_n - v;
    c = c * (1.0 - f) + made_around(q, 0.06) * f * clamp(cv + open * 2.0 - 1.0, 0.0, 1.0)
      + real3(view.sun_color) * glint(flat_n, h, lh, sqrt(0.0004 + turning)) * 0.04 * coat * max(dot(flat_n, l), 0.0) * sun;
  }
  return c;
}

// A smooth, endless relief: which way it rises, and in w how high it is, from about -1.5 to 1.5.
fn relief(at: vec3f) -> vec4f {
  let p = at + 0.7 * sin(at.yzx * 0.77 + 1.3);
  let s = sin(p);
  let c = cos(p);
  return vec4f(c * c.yzx - s * s.zxy, dot(s, c.yzx));
}

// What the moving lamp adds. It falls off as it does in surfaces.js.
fn lamplight(base: real3, n: real3, v: real3, at: vec3f, metal: real) -> real3 {
  if (!LAMPLIT || CUT) { return real3(0.0); }
  let to = view.lamp.xyz - at;
  let d2 = dot(to, to);
  if (d2 * view.lamp.w >= 1.0) { return real3(0.0); }
  let left = 1.0 - d2 * view.lamp.w;
  let fall = real(left * left / (d2 + 0.12));
  let l = real3(to * inverseSqrt(d2 + 1e-4));
  let smooth_ = 1.0 - real(material.roughness);
  let along = max(dot(reflect(-v, n), l), 0.0);
  let shine = pow(along, 4.0 + 60.0 * smooth_ * smooth_) * smooth_;
  return real3(view.lamp_color.rgb) * fall * (base * (1.0 - 0.7 * metal) * max(dot(n, l) * 0.85 + 0.15, 0.0) + mix(real3(0.12), base, metal) * shine);
}

@fragment fn fragment(in: Surface, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let away = length(in.to_eye);
  let v = real3(in.to_eye / away);
  var n = real3(normalize(in.normal));
  if (TWO_SIDED && !front) { n = -n; }
  var c = real3(in.color.rgb);
  var alpha = real(in.color.a);

  if (SHADE == WORN) {
    c = real3(worn(in.color.rgb, in.skin.xyz, in.uv, in.local, in.world, in.param, vec3f(n), vec3f(v)));
  } else if (SHADE == TOWN) {
    c = real3(town(in.color.rgb, in.uv, in.local, in.world, vec3f(n), vec3f(v), away));
  } else if (SHADE == FINE) {
    c = real3(fine(in.color.rgb, in.uv, in.local, in.world, vec3f(n), in.tangent, vec3f(v)) + material.emissive);
  } else if (SHADE >= STONE && SHADE <= INLAY) {
    let nf = vec3f(n);
    let vf = vec3f(v);
    if (SHADE == STONE) {
      var light = mix(view.below.rgb, view.above.rgb, nf.y * 0.5 + 0.5) + view.sun_color * max(dot(nf, view.to_sun), 0.0);
      if (TEXTURED) { light = unfold_light(textureSample(tex, tex_sampler, in.uv).rgb); }
      c = real3(stone(in.color.rgb, light, in.local, in.world, in.param, nf, vf));
    } else if (SHADE == WATER) {
      let wet = water(in.uv, in.world, in.param, vf);
      c = real3(wet.rgb);
      alpha *= real(wet.a);
    } else if (SHADE == BEAM) {
      c *= real(beam(in.uv, in.world, in.param, away));
    } else if (SHADE == THIN) {
      c = real3(thin(in.color.rgb, in.uv, in.local, in.world, in.param, nf, vf));
    } else if (SHADE == INLAY) {
      let metal = inlay(in.color.rgb, in.uv, in.world, nf, vf);
      c = real3(metal.rgb);
      alpha *= real(metal.a);
    }
  } else if (SHADE == TEXT) {
    // How much of a pixel the letter covers, from four samples, which keep the smallest text whole.
    let dx = dpdx(in.uv);
    let dy = dpdy(in.uv);
    let w = softness(dx, dy);
    let a = 0.125 * dx + 0.375 * dy;
    let b = 0.375 * dx - 0.125 * dy;
    let edge = vec4f(
      textureSampleBias(tex, tex_sampler, in.uv + a, -1.0).r, textureSampleBias(tex, tex_sampler, in.uv - a, -1.0).r,
      textureSampleBias(tex, tex_sampler, in.uv + b, -1.0).r, textureSampleBias(tex, tex_sampler, in.uv - b, -1.0).r);
    alpha *= real(dot(smoothstep(vec4f(0.5 - 1.2 * w), vec4f(0.5 + 0.8 * w), edge), vec4f(0.25)));
  } else if (SHADE == GRID) {
    // Thin lines are drawn one pixel wide and dimmed instead, and once cells shrink below a pixel the
    // grid settles to its average, so nothing crawls in the distance.
    let across = dpdx(in.uv);
    let down = dpdy(in.uv);
    let px = vec2f(length(vec2f(across.x, down.x)), length(vec2f(across.y, down.y)));
    let want = vec2f(material.params.y / material.params.x);
    let wide = clamp(want, px, vec2f(0.5));
    let at = 1.0 - abs(fract(in.uv) * 2.0 - 1.0);
    var line = 1.0 - smoothstep(wide - 1.5 * px, wide + 1.5 * px, at);
    line *= saturate(want / wide);
    line = mix(line, want, saturate(px * 2.0 - 1.0));
    alpha *= real(mix(line.x, 1.0, line.y) * (1.0 - smoothstep(material.params.z, material.params.w, away)));
  } else if (SHADE == LIQUID) {
    let left = pow(c, real3(real(in.uv.x)));
    let past = 1.0 - max(dot(n, v), 0.0);
    c = lit(real3(material.emissive) * (1.0 - left), n, v, in.skin.xyz, in.rotation);
    // Light from behind bends a little on its way through.
    c += around(in.skin.xyz, in.rotation, normalize(-v - 0.3 * n), 0.0) * left * (1.0 - past * past * past * past * past);
  } else if (TEXTURED) {
    let texel = real4(textureSample(tex, tex_sampler, in.uv));
    c *= texel.rgb;
    alpha *= texel.a;
  }

  if (CUT) {
    // Looking past the plane into a closed mesh, the first thing seen is its back, wherever the plane
    // went through it. Shaded as the plane itself, that is exactly the face of the cut.
    if (in.past > 0.0) { discard; }
    if (!front) {
      n = real3(material.params.xyz);
      c = real3(material.emissive);
    }
  }
  if (MADE && PATTERN == 16u) {
    // The shadow under a model: nothing but how much light is missing.
    alpha *= 1.0 - real(in.skin.w);
  } else if (MADE && PATTERN == 17u) {
    // Plain, for what is far away: the varnish and the long light overhead are left out.
    c = (lit(c, n, v, in.skin.xyz, in.rotation) + lamplight(c, n, v, in.world, real(material.metallic))) * real(in.skin.w);
  } else if (MADE) {
    var rough = real(material.roughness);
    var bumped = n;
    if (PATTERN > 0u) {
      // Along the grain is y from here on. Bricks and tiles lie level whichever way a part is longest.
      var p = in.skin.xyz;
      var f = abs(in.facing.xyz);
      if (PATTERN != 5u && PATTERN != 6u && PATTERN != 14u && PATTERN != 15u) {
        if (in.facing.w > 1.5) { p = p.xzy; f = f.xzy; } else if (in.facing.w > 0.5) { p = p.yxz; f = f.yxz; }
      }
      let uv = select(select(p.xy, p.zy, f.x > f.z), select(p.xz, p.zx, f.x > f.z), f.y > max(f.x, f.z));
      let across = fwidth(p) / material.params.z;
      let strength = real(material.params.w);
      let o = made_pattern(p / material.params.z, uv / material.params.z, max(across.x, max(across.y, across.z)));
      let tint = c / max(real3(material.color.rgb), real3(0.001));
      c = mix(c, real3(material.emissive) * tint, saturate(o.x) * strength) * mix(real(1.0), o.w, strength);
      rough = clamp(rough + o.z * strength, 0.1, 1.0);
      // The slope of the relief, from how it changes between this pixel and the next.
      let sx = dpdx(in.to_eye);
      let sy = dpdy(in.to_eye);
      let r1 = cross(sy, vec3f(n));
      let r2 = cross(vec3f(n), sx);
      let det = dot(sx, r1);
      // A model that was made smaller keeps its pattern, whose relief shrinks with it.
      let shrunk = (length(sx) + length(sy)) / max(length(dpdx(p)) + length(dpdy(p)), 1e-9);
      let rise = f32(o.y) * material.params.z * f32(strength) * shrunk;
      let slope = (dpdx(rise) * r1 + dpdy(rise) * r2) * sign(det);
      bumped = normalize(n + real3(clamp(slope / max(abs(det), 1e-12), vec3f(-1.2), vec3f(1.2))));
    }
    let near = lamplight(c, bumped, v, in.world, real(material.metallic)) * (0.1 + 0.9 * real(in.skin.w));
    c = made_lit(c, bumped, n, v, rough, real(material.metallic), real(material.params.x), real(in.skin.w)) + near;
    if (BLEND) {
      // Glass shows more of what it mirrors, and less of what is behind, towards its edges.
      let rim = 1.0 - saturate(dot(n, v));
      alpha = mix(alpha, 1.0, rim * rim * rim * 0.85);
    }
  } else if (SHADE == LIT) { c = lit(c, n, v, in.skin.xyz, in.rotation) + lamplight(c, n, v, in.world, real(material.metallic)); }
  if (SHADE == WET) {
    let across = fwidth(in.skin.xyz);
    // Bumps smaller than a pixel would only sparkle, so they flatten out first.
    let px = real(max(across.x, max(across.y, across.z)));
    let clock = in.skin.w;
    let flow = clock * material.params.w;
    let big = relief(in.skin.xyz + vec3f(0.0, flow, 0.3 * flow));
    let small = relief(in.skin.xyz * 2.7 - vec3f(0.4 * flow, 1.7 * flow, 0.0));
    let rise = real3(big.xyz) / (1.0 + px * px) + real3(small.xyz) * 0.5 / (1.0 + 8.0 * px * px);
    n = normalize(n - real(material.params.x) * (rise - n * dot(rise, n)));
    c = lit(c, n, v, in.skin.xyz, in.rotation) + lamplight(c, n, v, in.world, real(material.metallic));
    if (material.params.z > 0.0) {
      let wide = real(material.params.z) + 1.5 * px;
      let vein = 1.0 - smoothstep(0.0, wide, abs(real(big.w + 0.3 * small.w)));
      let since = real(fract(clock - away * 0.04));
      let swell = smoothstep(0.0, 0.15, since) * (1.0 - since) * (1.0 - since);
      c += real3(material.emissive) * vein * vein * (real(material.params.z) / wide) * (0.35 + 1.5 * swell);
    }
  }
  if (SHADE == GLOW && SOFT) {
    let far = length(in.uv);
    c *= real(pow(saturate((1.0 - mix(far, far * far, material.params.y)) / (1.0 - material.params.x)), material.params.z));
  } else if (SHADE == GLOW) {
    let facing = clamp(dot(n, v), 0.001, 1.0);
    c *= (0.45 + real(material.params.x) * pow(1.0 - facing, real(material.params.y))) * pow(facing, real(material.params.z));
  } else if (SHADE < STONE && SHADE != LIQUID && !CUT && !MADE) {
    c += real3(material.emissive);
  }
  // Undoes ahead what encode does, so that a picture of a screen keeps its own colours.
  if (SHADE == UNLIT && TEXTURED) { c = mix(c, c / (max(1.0 - c, real3(0.015)) * real(view.exposure)), real(material.params.x)); }

  return finish(c, alpha, away, v);
}

// Fog, tone mapping and what the display wants. v points to the eye, which is so far away.
fn finish(linear: real3, cover: real, away: f32, v: real3) -> vec4f {
  var c = linear;
  var alpha = cover;
  if (!BLEND) { alpha = 1.0; }
  // A branch on a uniform, so turning fog on never compiles a pipeline.
  if (view.fog_rate > 0.0 && SHADE != GRID && (u32(material.flags) & FAR) == 0u) {
    let fog = real(smoothstep(0.0, 1.0, (away - view.fog_start) * view.fog_rate));
    if (ADDITIVE || view.dissolve > 0.0) { alpha *= 1.0 - fog; } else { c = mix(c, sky(max(-v.y, 0.0), 0.0), fog); }
  }
  if (SHADE == UNLIT && !BLEND && (u32(material.flags) & ROOM) != 0u) { return vec4f(0.0); }
  // Premultiplied, so a display that ignores alpha and only adds light still dims what is faint.
  return vec4f(vec4<real>(encode(c) * alpha, alpha));
}

struct SkyRay { @builtin(position) clip: vec4f, @location(0) ray: vec3f }

// One triangle over the whole view, at the far end of a reversed depth buffer.
@vertex fn sky_vertex(@builtin(vertex_index) i: u32) -> SkyRay {
  let p = vec2f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u));
  return SkyRay(vec4f(p, 0.0, 1.0), view.ray.xyz + view.ray_x.xyz * p.x + view.ray_y.xyz * p.y);
}

@fragment fn sky_fragment(in: SkyRay) -> @location(0) vec4f {
  // Half a step of noise hides the bands an 8-bit gradient would show.
  let noise = fract(52.9829189 * fract(dot(in.clip.xy, vec2f(0.06711056, 0.00583715))));
  return vec4f(vec3f(encode(sky(real(normalize(in.ray).y), 0.0))) + (noise - 0.5) / 255.0, 1.0);
}
`;

export function sceneShader(f16) {
  return (f16 ? REAL_F16 : REAL) + BODY + SURFACES;
}

/**
 * The same for a mesh whose vertices each name a material, see `MATF_LOOKS`: what every function reads as
 * `material` is a copy of the one that the vertex named. Its own module, so that nothing else pays for that.
 */
export function looksShader(f16) {
  const swap = (code, from, to) => {
    if (!code.includes(from)) throw new Error(`the shader has changed: no ${from}`);
    return code.replace(from, to);
  };
  let code = sceneShader(f16);
  code = swap(code, 'var<uniform> material: Material;', `var<uniform> materials: array<Material, ${MAX_MATERIALS}>;
var<private> material: Material;`);
  code = swap(code, '  @location(11) tangent: vec4f,', '  @location(11) tangent: vec4f,\n  @location(12) @interpolate(flat, either) look: u32,');
  code = swap(code, 'fn surface(position: vec3f, normal: vec3f, uv: vec2f,', 'fn surface(position: vec3f, normal: vec3f, both: vec2f,');
  code = swap(code, '  var out: Surface;', `  var out: Surface;
  let number = floor(both.y / ${LOOK_STEP}.0);
  let uv = vec2f(both.x, both.y - number * ${LOOK_STEP}.0);
  out.look = u32(number);
  material = materials[out.look];`);
  // A branch on what a vertex said may hold slopes: the four pixels they are taken from are of one triangle, and
  // a triangle wears one material.
  code = `diagnostic(off, derivative_uniformity);\n${code}`;
  return swap(code, '  let away = length(in.to_eye);', '  material = materials[in.look];\n  let away = length(in.to_eye);');
}

/** The same with the shades from 60 up, which have entry points of their own. */
export function goreShader(f16) {
  return sceneShader(f16) + GORE;
}

/** Draws one mip level from the level above it. */
export const MIP_SHADER = /* wgsl */ `
@group(0) @binding(0) var source_sampler: sampler;
@group(0) @binding(1) var source: texture_2d<f32>;
struct Corner { @builtin(position) clip: vec4f, @location(0) uv: vec2f }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Corner {
  let p = vec2f(f32(i & 1u) * 2.0, f32(i >> 1u) * 2.0);
  return Corner(vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0), p);
}
@fragment fn fragment(in: Corner) -> @location(0) vec4f { return textureSample(source, source_sampler, in.uv); }
`;
