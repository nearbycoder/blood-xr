// GLSL for the WebGL2 renderer. A program is specialised by a small bit key, so a fragment never
// branches on what its material is. `programSource(key)` turns a key into source.
import * as abi from '../abi.js';
import { BEAM_VERTEX, SURFACE_IN, SURFACE_OUT, isSurface, surfaceSource } from './surfaces.js';
import { GORE_FRAGMENT, GORE_VERTEX_MAIN, GORE_VERTEX_OUT } from './gore.js';

/** The low three bits of a key hold `SHADE_*`, or this for the sky, which no material may use. */
export const SHADE_SKY = 5;
export const KEY_SHADE = 7;
export const KEY_TEXTURE = 8;
export const KEY_TWO_SIDED = 16;
export const KEY_FOG = 32;
/** Writes real alpha. Without it a surface is solid, so it hides the room in AR. */
export const KEY_BLEND = 64;
/** Fog thins a surface away instead of tinting it: for added light, and wherever the room shows. */
export const KEY_DISSOLVE = 128;
export const KEY_MULTIVIEW = 256;
/** The rest of `SHADE_*`, for those past 7. */
const KEY_SHADE_HIGH = 0xf000;
const HIGH_SHIFT = 12;
export const shadeKey = (shade) => (shade & KEY_SHADE) | ((shade >> 3) << HIGH_SHIFT);
export const shadeOf = (key) => (key & KEY_SHADE) | (((key & KEY_SHADE_HIGH) >> HIGH_SHIFT) << 3);
/** Bends a unit tube into a tapering arc, see `MATF_TUBE`. */
export const KEY_TUBE = 512;
/** Blends each vertex towards the mesh's second shape, see `MATF_MORPH`. */
export const KEY_MORPH = 1024;
/** Leaves out what is past a plane, see `MATF_CUT`. */
export const KEY_CUT = 2048;
/** Rounds edges by a radius in metres, see `MATF_ROUND`. */
export const KEY_ROUND = 65536;

/** Uniform block binding points. */
export const BLOCK_VIEWS = 0;
export const BLOCK_ENV = 1;
export const BLOCK_MATERIAL = 2;

/** Floats per view: viewproj, eye, then the sky ray's origin, x and y steps in clip space. */
export const VIEW_FLOATS = 32;
export const ENV_FLOATS = 100;

// Both stages declare these, and block members must agree on precision to link.
const BLOCKS = `
layout(std140) uniform Env {
  highp vec4 e_sun;        // towards the sun, exposure
  highp vec4 e_sun_color;  // rgb, fog start
  highp vec4 e_top;        // rgb, 1 / fog length
  highp vec4 e_horizon;
  highp vec4 e_ground;
  highp vec4 e_above;      // average light from the upper half, for diffuse ambient
  highp vec4 e_below;
  highp vec4 e_lamp;       // where, 1 / reach squared
  highp vec4 e_lamp_color; // rgb, seconds
  highp vec4 e_rooms[16];  // the middle of a room, then half its size
};
layout(std140) uniform Material {
  highp vec4 m_info;       // shade, flags, texture, roughness
  highp vec4 m_color;
  highp vec4 m_emissive;   // rgb, metallic
  highp vec4 m_params;
};`;

const VIEWS = `
struct View { highp mat4 viewproj; highp vec4 eye; highp vec4 ray; highp vec4 ray_x; highp vec4 ray_y; };
layout(std140) uniform Views { View u_views[VIEW_COUNT]; };`;

const VERTEX = `
layout(location=0) in vec3 a_pos;
layout(location=1) in vec4 a_normal;
layout(location=2) in vec2 a_uv;
layout(location=3) in vec3 i_pos;
layout(location=4) in vec4 i_tint;
layout(location=5) in vec4 i_rot;
layout(location=6) in vec4 i_scale;  // xyz, param
#ifdef MORPH
layout(location=7) in vec3 b_pos;
layout(location=8) in vec4 b_normal;
#endif

flat out mediump vec4 v_color;
#ifdef NEEDS_VIEW
out highp vec3 v_view;
#endif
#if SHADE == LIQUID
out highp vec3 v_from;
flat out highp vec4 v_rot;
#endif
#ifdef NEEDS_NORMAL
out mediump vec3 v_normal;
#endif
#ifdef NEEDS_UV
out highp vec2 v_uv;
#endif
#ifdef SURFACE
${SURFACE_OUT}
${BEAM_VERTEX}
#endif
#if SHADE == WET
out highp vec3 v_skin;
flat out highp float v_clock;
#endif
#ifdef CUT
out highp float v_past;
#endif
#ifdef GORE
${GORE_VERTEX_OUT}
#endif

vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

void main() {
#ifdef MORPH
  vec3 local = mix(a_pos, b_pos, i_scale.w);
  vec3 facing = mix(a_normal.xyz, b_normal.xyz, i_scale.w);
#else
  vec3 local = a_pos;
  vec3 facing = a_normal.xyz;
#endif
#ifdef TUBE
  // Along the arc by a_pos.z. The chord to there turns by half as much as the tube does.
  highp float h = 0.5 * i_scale.w * a_pos.z;
  highp float chord = i_scale.z * a_pos.z * (1.0 - h * h * (1.0 - h * h * 0.05) / 6.0);
  highp vec2 at = vec2(sin(h), cos(h)) * chord;
  highp vec2 end = vec2(sin(2.0 * h), cos(2.0 * h));
  highp vec2 ring = a_pos.xy * mix(i_scale.x, i_scale.y, a_pos.z);
  vec3 world = i_pos + turn(i_rot, vec3(ring.x, at.x + ring.y * end.y, at.y - ring.y * end.x));
#else
#ifdef ROUND
  vec3 world = i_pos + turn(i_rot, local * (i_scale.xyz - 2.0 * i_scale.w) + facing * i_scale.w);
#else
  vec3 world = i_pos + turn(i_rot, local * i_scale.xyz);
#endif
#endif
#if SHADE == BEAM
  world = beam(i_pos, turn(i_rot, vec3(0.0, 1.0, 0.0)), VIEW.eye.xyz, i_scale.xyz, a_uv);
#endif
#ifdef SURFACE
  v_world = world;
  v_local = a_pos;
  v_param = i_scale.w;
#endif
  gl_Position = VIEW.viewproj * vec4(world, 1.0);
  v_color = m_color * i_tint;
#if SHADE == WET
  v_skin = a_pos * i_scale.xyz * m_params.y;
  v_clock = i_scale.w;
#endif
#if SHADE == GLOW
  v_color.rgb *= m_emissive.rgb * (1.0 + i_scale.w);
#endif
#ifdef NEEDS_VIEW
  v_view = VIEW.eye.xyz - world;
#endif
#if SHADE == LIQUID
  v_from = a_pos * i_scale.xyz - m_params.xyz;
  v_rot = i_rot;
#endif
#ifdef CUT
  v_past = dot(world, m_params.xyz) - m_params.w;
#endif
#ifdef NEEDS_NORMAL
#ifdef TUBE
  vec3 n = vec3(a_normal.xy, a_normal.z - (i_scale.y - i_scale.x) / max(i_scale.z, 1e-6));
  n = vec3(n.x, n.y * end.y + n.z * end.x, n.z * end.y - n.y * end.x);
#else
  // Products of the other two scales point the same way as dividing by the scale, and stay finite
  // when an object is squashed flat. Normalised here because a tiny object's would underflow mediump.
#ifdef ROUND
  vec3 s = vec3(1.0);
#else
  vec3 s = i_scale.xyz;
#endif
  vec3 n = facing * s.yzx * s.zxy * sign(s.x * s.y * s.z + 1e-30);
#endif
  v_normal = turn(i_rot, n / max(length(n), 1e-30));
#endif
#if SHADE == TEXT || SHADE == INLAY
  // Cells run left to right, then down; the quad's uv starts at its bottom left.
  int cell = int(i_scale.w + 0.5);
  v_uv = (vec2(cell & 15, cell >> 4) + vec2(a_uv.x, 1.0 - a_uv.y)) / 16.0;
#elif SHADE == GRID
  v_uv = world.xz / m_params.x;
#elif defined(NEEDS_UV)
  v_uv = a_uv;
#endif
#ifdef GORE
${GORE_VERTEX_MAIN}
#endif
}`;

// The sky's colour towards height y. Rougher reflections see a softer horizon. The background, fog
// and reflections all use it, so a distant object melts into what is behind it. The ground colour
// starts a little below level, so the far edge of a finite floor meets haze rather than a dark band.
const SKY = `
vec3 sky(float y, float rough) {
  float soft = mix(0.06, 0.8, rough);
  float up = 1.0 - max(y, 0.0);
  vec3 above = mix(e_top.rgb, e_horizon.rgb, mix(up * up * up, 0.4, rough));
  return mix(e_ground.rgb, above, smoothstep(-soft, soft, y + 0.12 * (1.0 - rough)));
}
vec3 encode(vec3 c) {
  // The cap keeps a very bright 16-bit colour from becoming infinity over infinity.
  c = min(c * e_sun.w, 30000.0);
  c /= 1.0 + c;
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThan(c, vec3(0.0031308))));
}`;

const FRAGMENT = `
flat in mediump vec4 v_color;
#ifdef NEEDS_VIEW
in highp vec3 v_view;
#endif
#if SHADE == LIQUID
in highp vec3 v_from;
flat in highp vec4 v_rot;
#endif
#ifdef NEEDS_NORMAL
in mediump vec3 v_normal;
#endif
#ifdef NEEDS_UV
in highp vec2 v_uv;
#endif
#if SHADE == WET
in highp vec3 v_skin;
flat in highp float v_clock;
#endif
#ifdef CUT
in highp float v_past;
#endif
#ifdef TEXTURED
uniform mediump sampler2D u_texture;
#endif
#ifdef SURFACE
${SURFACE_IN}
#endif
out vec4 color;
${SKY}
#if SHADE == TEXT || SHADE == INLAY
// How far a pixel reaches in the distances of the letters' picture, from how its place there changes. The
// distances themselves are level along the middle of a stroke, so a stroke a pixel wide would come out
// sharp, just under the threshold, and gone.
float softness(highp vec2 uv) { return clamp((length(dFdx(uv)) + length(dFdy(uv))) * 26.0, 0.004, 0.36); }
#endif
/*SURFACE*/

#if SHADE == LIQUID
// What is seen from the surface along a direction.
vec3 around(vec3 dir, float rough) {
#ifdef TEXTURED
  // Turned back into the mesh's own space, which is the picture's.
  highp vec3 d = dir + 2.0 * cross(v_rot.xyz, cross(v_rot.xyz, dir) - v_rot.w * dir);
  if (m_params.w > 0.0) {
    // Where the ray meets a ball around the place the picture was taken from.
    highp vec3 p = v_from;
    highp float b = dot(p, d);
    d = normalize(p + d * (sqrt(max(b * b - dot(p, p) + m_params.w * m_params.w, 0.0)) - b));
  }
  // The turn of the direction picks the mip level: the folds would throw off the texture unit's own.
  float turn = max(length(dFdx(d)), length(dFdy(d))) * float(textureSize(u_texture, 0).x) * 0.5;
  highp vec2 o = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  if (d.y < 0.0) o = (1.0 - abs(o.yx)) * vec2(o.x < 0.0 ? -1.0 : 1.0, o.y < 0.0 ? -1.0 : 1.0);
  vec3 c = textureLod(u_texture, o * 0.5 + 0.5, max(log2(max(turn, 1.0)), rough * 6.0 - 0.6)).rgb;
  return c * m_emissive.w / (1.0 - min(c, 0.98));
#else
  return sky(dir.y, rough);
#endif
}
#endif

#if SHADE == LIT || SHADE == LIQUID || SHADE == WET
// One sun with GGX, sky light by direction, and the sky's own reflection. Everything stays inside
// mediump: roughness is at least 0.1, and 1 - NdotH^2 comes from a cross product because the plain
// subtraction loses the highlight to rounding.
vec3 lit(vec3 base, vec3 n, vec3 v) {
  float rough = m_info.w;
#if SHADE == LIQUID
  float metal = 0.0;
#else
  float metal = m_emissive.w;
#endif
  vec3 f0 = mix(vec3(0.04), base, metal);
  vec3 diffuse = base * (1.0 - metal);
  float nv = clamp(dot(n, v), 0.0, 1.0);

  // Widen the highlight where the normal turns quickly inside a pixel, or it shimmers in a headset.
  vec3 dx = dFdx(n), dy = dFdy(n);
  float a = rough * rough;
  a = sqrt(min(a * a + min(0.5 * (dot(dx, dx) + dot(dy, dy)), 0.18), 1.0));

  vec3 l = e_sun.xyz;
  vec3 h = normalize(l + v);
  float nl = max(dot(n, l), 0.0);
  float nh = max(dot(n, h), 0.0);
  float lh = max(dot(l, h), 0.0);
  vec3 nxh = cross(n, h);
  float d = a / (dot(nxh, nxh) + nh * nh * a * a);
  float spec = min(d * d / (max(lh * lh, 0.1) * (a * 4.0 + 2.0)), 100.0);
#if SHADE == LIQUID && defined(TEXTURED)
  // The picture has the lamps in it.
  spec = 0.0;
#endif
  vec3 c = (diffuse + f0 * spec) * e_sun_color.rgb * nl;

  c += diffuse * mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5);

  // Karis's fit of the environment BRDF.
  float ry = 2.0 * dot(n, v) * n.y - v.y;
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float k = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
#if SHADE == LIQUID
  vec3 mirror = around(reflect(-v, n), rough);
#else
  vec3 mirror = mix(sky(ry, rough), mix(e_below.rgb, e_above.rgb, ry * 0.5 + 0.5), rough * rough);
#endif
  return c + mirror * (f0 * (r.z - 1.04 * k) + (r.w + 1.04 * k));
}
#endif

#if SHADE == WET
// A smooth, endless relief: which way it rises, and in w how high it is, from about -1.5 to 1.5.
highp vec4 relief(highp vec3 p) {
  p += 0.7 * sin(p.yzx * 0.77 + 1.3);
  highp vec3 s = sin(p), c = cos(p);
  return vec4(c * c.yzx - s * s.zxy, dot(s, c.yzx));
}
#endif

#ifdef GORE
${GORE_FRAGMENT}
#endif

#if SHADE == TEXT
// How much of a pixel a letter covers. Four samples keep the smallest text whole, as it is at the edges
// of a headset's view, where pixels are large.
float letter(highp vec2 uv) {
  highp vec2 dx = dFdx(uv), dy = dFdy(uv);
  float w = softness(uv);
  highp vec2 a = 0.125 * dx + 0.375 * dy, b = 0.375 * dx - 0.125 * dy;
  vec4 edge = vec4(
    texture(u_texture, uv + a, -1.0).r, texture(u_texture, uv - a, -1.0).r,
    texture(u_texture, uv + b, -1.0).r, texture(u_texture, uv - b, -1.0).r);
  return dot(smoothstep(0.5 - 1.2 * w, 0.5 + 0.8 * w, edge), vec4(0.25));
}
#endif

void main() {
  vec3 c = v_color.rgb;
  float alpha = v_color.a;
#ifdef NEEDS_VIEW
  highp float dist = length(v_view);
  vec3 v = v_view / dist;
#endif
#ifdef NEEDS_NORMAL
  vec3 n = normalize(v_normal);
#ifdef TWO_SIDED
  n = gl_FrontFacing ? n : -n;
#endif
#endif

#if SHADE == STONE
#ifdef TEXTURED
  c = stone(c, unfold_light(texture(u_texture, v_uv).rgb), n, v);
#else
  c = stone(c, mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5) + e_sun_color.rgb * max(dot(n, e_sun.xyz), 0.0), n, v);
#endif
#elif SHADE == WATER
  vec4 wet = water(v);
  c = wet.rgb;
  alpha *= wet.a;
#elif SHADE == BEAM
  c *= beam(dist);
#elif SHADE == THIN
  c = thin(c, n, v);
#elif SHADE == INLAY
  vec4 metal = inlay(c, n, v);
  c = metal.rgb;
  alpha *= metal.a;
#elif SHADE == TEXT
  alpha *= letter(v_uv);
  c += m_emissive.rgb;
#elif SHADE == GRID
  // Thin lines are drawn one pixel wide and dimmed instead, and once cells shrink below a pixel the
  // grid settles to its average, so nothing crawls in the distance.
  highp vec2 px = vec2(length(vec2(dFdx(v_uv.x), dFdy(v_uv.x))), length(vec2(dFdx(v_uv.y), dFdy(v_uv.y))));
  highp vec2 want = vec2(m_params.y / m_params.x);
  highp vec2 wide = clamp(want, px, vec2(0.5));
  highp vec2 at = 1.0 - abs(fract(v_uv) * 2.0 - 1.0);
  highp vec2 line = 1.0 - smoothstep(wide - 1.5 * px, wide + 1.5 * px, at);
  line *= clamp(want / wide, 0.0, 1.0);
  line = mix(line, want, clamp(px * 2.0 - 1.0, 0.0, 1.0));
  alpha *= mix(line.x, 1.0, line.y) * (1.0 - smoothstep(m_params.z, m_params.w, dist));
  c += m_emissive.rgb;
#elif SHADE == LIQUID
  vec3 left = pow(c, vec3(v_uv.x));
  float past = 1.0 - max(dot(n, v), 0.0);
  c = lit(m_emissive.rgb * (1.0 - left), n, v);
  // Light from behind bends a little on its way through.
  c += around(normalize(-v - 0.3 * n), 0.0) * left * (1.0 - past * past * past * past * past);
#else
#ifdef TEXTURED
  vec4 texel = texture(u_texture, v_uv);
  c *= texel.rgb;
  alpha *= texel.a;
#endif
#ifdef CUT
  // Looking past the plane into a closed mesh, the first thing seen is its back, wherever the plane
  // went through it. Shaded as the plane itself, that is exactly the face of the cut.
  if (v_past > 0.0) discard;
  if (!gl_FrontFacing) {
    n = m_params.xyz;
    c = m_emissive.rgb;
  }
  c = lit(c, n, v);
#elif SHADE == LIT
  c = lit(c, n, v) + m_emissive.rgb;
#elif SHADE == WET
  highp vec3 across = fwidth(v_skin);
  // Bumps smaller than a pixel would only sparkle, so they flatten out first.
  float px = max(across.x, max(across.y, across.z));
  highp float flow = v_clock * m_params.w;
  highp vec4 big = relief(v_skin + vec3(0.0, flow, 0.3 * flow));
  highp vec4 small = relief(v_skin * 2.7 - vec3(0.4 * flow, 1.7 * flow, 0.0));
  vec3 rise = big.xyz / (1.0 + px * px) + small.xyz * 0.5 / (1.0 + 8.0 * px * px);
  n = normalize(n - m_params.x * (rise - n * dot(rise, n)));
  c = lit(c, n, v);
  if (m_params.z > 0.0) {
    float wide = m_params.z + 1.5 * px;
    float vein = 1.0 - smoothstep(0.0, wide, abs(big.w + 0.3 * small.w));
    float since = fract(v_clock - dist * 0.04);
    float swell = smoothstep(0.0, 0.15, since) * (1.0 - since) * (1.0 - since);
    c += m_emissive.rgb * vein * vein * (m_params.z / wide) * (0.35 + 1.5 * swell);
  }
#elif SHADE == FLESH
  c = flesh(n, v, v_uv, gl_FrontFacing);
#elif SHADE == TILE
  c = tiled(n, v, v_uv, dist);
#elif SHADE == SPLASH
  vec4 drop = splash(n, v, v_uv, dist);
  c = drop.rgb;
  alpha = drop.a;
#elif SHADE == STEEL
  c = steel(gl_FrontFacing ? n : -n, v, v_uv);
#elif SHADE == BLOOD
  c = blood(n, v);
#elif SHADE == GLOW
  float facing = clamp(dot(n, v), 0.001, 1.0);
  c *= (0.45 + m_params.x * pow(1.0 - facing, m_params.y)) * pow(facing, m_params.z);
#else
  c += m_emissive.rgb;
#if SHADE == UNLIT && defined(TEXTURED)
  // Undoes ahead what encode does, so that a picture of a screen keeps its own colours.
  c = mix(c, c / (max(1.0 - c, 0.015) * e_sun.w), m_params.x);
#endif
#endif
#endif

#ifndef BLEND
  alpha = 1.0;
#endif
#ifdef FOG
  float fog = smoothstep(0.0, 1.0, (dist - e_sun_color.w) * e_top.w);
#ifdef DISSOLVE
  alpha *= 1.0 - fog;
#else
  c = mix(c, sky(max(-v.y, 0.0), 0.0), fog);
#endif
#endif
  // Premultiplied, so a display that ignores alpha and only adds light still dims what is faint.
  color = vec4(encode(c), 1.0);
#if defined(BLEND) || defined(DISSOLVE)
  color *= alpha;
#endif
}`;

const SKY_VERTEX = `
out highp vec3 v_ray;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  v_ray = VIEW.ray.xyz + VIEW.ray_x.xyz * p.x + VIEW.ray_y.xyz * p.y;
  gl_Position = vec4(p, 1.0, 1.0);
}`;

const SKY_FRAGMENT = `
in highp vec3 v_ray;
out vec4 color;
${SKY}
void main() {
  // Half a step of noise hides the bands an 8-bit gradient would show.
  highp float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color = vec4(encode(sky(normalize(v_ray).y, 0.0)) + (noise - 0.5) / 255.0, 1.0);
}`;

/** Clears bits that would compile to the same program. */
export function normalizeKey(key) {
  const shade = shadeOf(key);
  if (shade === SHADE_SKY) return key & (KEY_SHADE | KEY_MULTIVIEW);
  if (shade !== abi.SHADE_LIT && shade !== abi.SHADE_THIN) key &= ~KEY_TWO_SIDED;
  if (shade !== abi.SHADE_LIT) key &= ~KEY_CUT;
  if (key & KEY_CUT) key &= ~KEY_TWO_SIDED;
  if (shade === abi.SHADE_TEXT || shade === abi.SHADE_INLAY) key |= KEY_TEXTURE | KEY_BLEND;
  if (shade === abi.SHADE_GRID) key = (key & ~(KEY_TEXTURE | KEY_FOG)) | KEY_BLEND;
  if (!(key & KEY_FOG)) key &= ~KEY_DISSOLVE;
  return key;
}

export function programSource(key) {
  const shade = shadeOf(key);
  const gore = shade >= abi.SHADE_FLESH;
  const on = (bit) => (key & bit) !== 0;
  const multiview = on(KEY_MULTIVIEW);
  const head = ['#version 300 es'];
  if (multiview) head.push('#extension GL_OVR_multiview2 : require');
  const defines = [
    `#define UNLIT ${abi.SHADE_UNLIT}`, `#define LIT ${abi.SHADE_LIT}`, `#define GLOW ${abi.SHADE_GLOW}`,
    `#define TEXT ${abi.SHADE_TEXT}`, `#define GRID ${abi.SHADE_GRID}`, `#define SHADE ${shade}`,
    `#define STONE ${abi.SHADE_STONE}`, `#define WATER ${abi.SHADE_WATER}`, `#define BEAM ${abi.SHADE_BEAM}`,
    `#define LIQUID ${abi.SHADE_LIQUID}`, `#define THIN ${abi.SHADE_THIN}`, `#define INLAY ${abi.SHADE_INLAY}`, `#define WET ${abi.SHADE_WET}`,
    `#define FLESH ${abi.SHADE_FLESH}`, `#define TILE ${abi.SHADE_TILE}`, `#define SPLASH ${abi.SHADE_SPLASH}`,
    `#define STEEL ${abi.SHADE_STEEL}`, `#define BLOOD ${abi.SHADE_BLOOD}`,
  ];
  if (gore) defines.push('#define GORE');
  const surface = isSurface(abi, shade);
  if (surface) defines.push('#define SURFACE');
  const lit = surface || shade === abi.SHADE_LIT || shade === abi.SHADE_GLOW || shade === abi.SHADE_WET || shade === abi.SHADE_LIQUID || gore;
  if (lit) defines.push('#define NEEDS_NORMAL');
  if (lit || shade === abi.SHADE_GRID || on(KEY_FOG)) defines.push('#define NEEDS_VIEW');
  if (on(KEY_TEXTURE) || shade === abi.SHADE_GRID || shade === abi.SHADE_BEAM || shade === abi.SHADE_LIQUID || gore) defines.push('#define NEEDS_UV');
  if (on(KEY_TEXTURE)) defines.push('#define TEXTURED');
  if (on(KEY_TWO_SIDED)) defines.push('#define TWO_SIDED');
  if (on(KEY_TUBE)) defines.push('#define TUBE');
  if (on(KEY_FOG)) defines.push('#define FOG');
  if (on(KEY_BLEND)) defines.push('#define BLEND');
  if (on(KEY_DISSOLVE)) defines.push('#define DISSOLVE');
  if (on(KEY_MORPH)) defines.push('#define MORPH');
  if (on(KEY_CUT)) defines.push('#define CUT');
  if (on(KEY_ROUND)) defines.push('#define ROUND');
  const top = [...head, ...defines].join('\n');
  const views = multiview
    ? 'layout(num_views=2) in;\n#define VIEW_COUNT 2\n#define VIEW u_views[gl_ViewID_OVR]'
    : '#define VIEW_COUNT 1\n#define VIEW u_views[0]';
  const sky = shade === SHADE_SKY;
  return {
    vertex: `${top}\nprecision highp float;\n${views}\n${VIEWS}\n${BLOCKS}\n${sky ? SKY_VERTEX : VERTEX}`,
    fragment: `${top}\nprecision mediump float;\n${BLOCKS}\n${sky ? SKY_FRAGMENT : FRAGMENT.replace('/*SURFACE*/', surfaceSource(abi, shade))}`,
  };
}
