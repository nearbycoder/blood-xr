// GLSL for the shades from SHADE_STONE on: surfaces lit beforehand that mirror a picture of their room,
// and light that comes through things or hangs in the air. host/gpu/surfaces.js holds the same formulas:
// change them together. Each shade is one function, and shaders.js calls the one its key names.

/** What the fragment stage needs besides the usual varyings. */
export const SURFACE_IN = `
in highp vec3 v_world;
in highp vec3 v_local;
flat in highp float v_param;
uniform mediump sampler2D u_noise;`;

export const SURFACE_OUT = `
out highp vec3 v_world;
out highp vec3 v_local;
flat out highp float v_param;`;

/** Unpacks the tangent that a mesh for SHADE_FINE keeps in the last bits of its uvs. */
export const TANGENT_VERTEX = `
vec4 tangent_of(vec3 n, vec2 uv) {
  vec2 last = fract(uv * 32768.0);
  n = normalize(n);
  float s = n.z >= 0.0 ? 1.0 : -1.0;
  float a = -1.0 / (s + n.z);
  float b = n.x * n.y * a;
  float turn = last.x * 6.2831853;
  return vec4(vec3(1.0 + s * n.x * n.x * a, s * b, -s * n.x) * cos(turn) + vec3(b, s + n.y * n.y * a, -n.y) * sin(turn), last.y < 0.5 ? 1.0 : -1.0);
}`;

/** Turns a unit quad towards the eye around its own Y axis. Gives the point in the world. */
export const BEAM_VERTEX = `
vec3 beam(vec3 at, vec3 axis, vec3 eye, vec3 size, vec2 corner) {
  vec3 on = at + axis * (size.y * corner.y);
  vec3 side = cross(axis, eye - on);
  return on + side * (corner.x - 0.5) * mix(size.x, size.z, corner.y) / max(length(side), 1e-4);
}`;

const ROOM = `
// Undoes the coding of a room picture, see engine/abi/abi.blood.
vec3 unfold_light(vec3 t) { return t / (1.0 - 0.98 * t); }

// What is seen from a point of a room along a direction, blurred by rough. The picture was taken from
// the middle, so the ray is followed to the wall first and that place is looked up. The mip level comes
// from how fast the direction turns, because the folds of the picture would throw off the texture unit.
vec3 look(int room, highp vec3 from, highp vec3 dir, float rough) {
  if (textureSize(u_texture, 0).x < 2) return sky(dir.y, rough);
  highp vec3 half_size = e_rooms[room * 2 + 1].xyz;
  highp vec3 p = from - e_rooms[room * 2].xyz;
  highp vec3 inv = 1.0 / (dir + vec3(lessThan(abs(dir), vec3(1e-5))) * 2e-5);
  highp vec3 far = max((half_size - p) * inv, (-half_size - p) * inv);
  highp vec3 d = p + dir * max(min(far.x, min(far.y, far.z)), 0.0);
  d /= max(length(d), 1e-4);
  highp float size = float(textureSize(u_texture, 0).y);
  float turned = max(length(dFdx(d)), length(dFdy(d))) * size * 0.5;
  float level = max(log2(max(turned, 1.0)), rough * 6.5);
  highp vec2 o = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  if (d.y < 0.0) o = (1.0 - abs(o.yx)) * vec2(o.x < 0.0 ? -1.0 : 1.0, o.y < 0.0 ? -1.0 : 1.0);
  // Off the edge, where a small mip mixes in the light map next to it.
  highp float edge = 1.0 - 1.5 * exp2(level) / size;
  o = clamp(o, vec2(-edge), vec2(edge)) * 0.5 + 0.5;
  return unfold_light(textureLod(u_texture, vec2(0.5 + 0.5 * o.x, o.y), level).rgb);
}`;

// Without a room picture there is only the sky to mirror.
const OUTSIDE = `
vec3 look(int room, highp vec3 from, highp vec3 dir, float rough) { return sky(dir.y, rough); }`;

const LAMP = `
// The moving lamp on a surface: how much arrives, and a highlight in x.
vec2 lamp(vec3 n, vec3 v, float shine) {
  highp vec3 to = e_lamp.xyz - v_world;
  highp float d2 = dot(to, to);
  if (d2 * e_lamp.w >= 1.0) return vec2(0.0);
  float fall = 1.0 - d2 * e_lamp.w;
  fall = fall * fall / (d2 + 0.12);
  vec3 l = to * inversesqrt(d2 + 1e-4);
  float along = max(dot(reflect(-v, n), l), 0.0);
  return fall * vec2(pow(along, shine), max(dot(n, l) * 0.85 + 0.15, 0.0));
}`;

// Flattens a point of a mesh so that stripes run on unbroken from floor to wall and round a column: no
// flat surface that people build is edge-on to it, and one read does for every side.
const FLATTEN = `
highp vec2 flatten_out(highp vec3 p) { return vec2(p.x + 0.5 * p.y - 0.5 * p.z, 0.866 * (p.y + p.z)); }`;

const WORN = `
vec3 worn(vec3 paint, vec3 irradiance, vec2 wear, highp vec3 local, highp vec3 at, vec3 normal, vec3 v) {
  // Use the face with the largest projected area so grain keeps its scale on sloping panels.
  highp vec3 axis = abs(cross(dFdx(local), dFdy(local)));
  highp vec2 q = axis.y > max(axis.x, axis.z) ? local.xz : axis.x > axis.z ? local.zy : local.xy;
  highp vec2 st = q * 0.83;
  // Bend the grain over several metres. Different finishes sample different patches.
  highp vec2 drift = vec2(q.x + q.y * 0.46, q.y - q.x * 0.46) * 0.083 + paint.rg * 0.31;
  vec4 cloud = texture(u_noise, drift);
  vec4 broad = texture(u_noise, q * 0.63 + (cloud.ba - 0.5) * 0.34 + cloud.g * 0.11);
  float tracks = texture(u_noise, vec2(q.x * 3.6 + cloud.a * 0.13, q.y * 0.19)).g;
  vec4 fine = texture(u_noise, q * 4.6);
  float detail = 1.0 - smoothstep(0.004, 0.032, length(fwidth(q)));
  fine = mix(vec4(0.5), fine, 0.18 + 0.82 * detail);
  vec3 grit = vec3(0.5, 0.0, 0.5);
#ifdef TEXTURED
  if (textureSize(u_texture, 0).x > 1) {
    grit = textureGrad(u_texture, vec2(0.002, 0.0) + fract(st) * vec2(0.496, 1.0), dFdx(st) * vec2(0.5, 1.0), dFdy(st) * vec2(0.5, 1.0)).rgb;
  }
#endif
  float stain = broad.g * 0.33 + cloud.g * 0.23 + fine.g * 0.27 + grit.r * 0.17;
  float age = max(max(m_params.x, m_params.y), max(m_params.z, m_emissive.x));
  float upright = 1.0 - abs(normal.y);
  float foot = upright * (1.0 - smoothstep(0.0, 0.39, abs(at.y - (e_rooms[0].y - e_rooms[1].y))));
  float shelter = min(1.0, (1.0 - wear.x) * 1.6 + foot);
  float run = smoothstep(0.51, 0.88, tracks) * upright * (0.13 + shelter);
  float scar = grit.g * m_emissive.x;
  float chip = smoothstep(0.69, 0.84, stain + m_params.x * (0.06 + 0.46 * wear.y) + scar * 0.49) * min(1.0, m_params.x * 2.0);
  float oxide = smoothstep(0.69, 0.87, stain + m_params.y * (0.08 + 0.37 * shelter + 0.28 * run + 0.18 * chip)) * m_params.y;
  float dirt = clamp(0.19 * broad.g + 0.48 * shelter + 0.46 * run + 0.19 * cloud.g, 0.0, 0.88);
  float wet = smoothstep(0.47, 0.71, broad.g * 0.70 + fine.g * 0.08 + m_params.w * 0.28) * m_params.w;
  vec3 base = paint;
  if (v_param > 99.0) {
    float line = at.y - (v_param - 200.0) + (broad.g - 0.5) * 0.042;
    float damp = 1.0 - smoothstep(0.025, 0.12, line);
    wet = max(wet, damp);
    base *= 1.0 - 0.47 * damp;
  }
  if (m_emissive.z > 0.0) {
    highp float line = (local.x + local.y + local.z) / m_emissive.z;
    float w = min(fwidth(line), 0.25);
    base *= 0.045 + 0.955 * smoothstep(0.25 - w, 0.251 + w, abs(fract(line) - 0.5));
  }
  float joint = 0.0;
  if (m_emissive.y > 0.0) {
    highp vec2 cell = local.xz / m_emissive.y;
    vec2 gap = (0.5 - abs(fract(cell) - 0.5)) * m_emissive.y;
    vec2 cut = 1.0 - smoothstep(vec2(0.004), vec2(0.009) + fwidth(local.xz), gap);
    joint = max(cut.x, cut.y);
  }
  base = mix(base, vec3(0.25, 0.26, 0.27), chip);
  base = mix(base, vec3(0.21, 0.047, 0.012) * (0.3 + fine.g), oxide);
  base *= (1.0 + age * 0.59 * (grit.r - 0.5)) * (1.0 - m_params.z * dirt);
  float rough = clamp(m_info.w + age * 0.45 * (stain - 0.5) + oxide * 0.27 - wet * 0.51 - scar * 0.3, 0.06, 0.95);
  vec2 bump = (fine.ba - 0.5) * (age * 0.14 + rough * 0.07) + (grit.rb - 0.5) * (age * 0.05 + oxide * 0.13) + (broad.ba - 0.5) * (age + wet) * 0.035;
  vec3 n = normalize(normal + vec3(bump.x, bump.y, bump.x - bump.y));
  vec3 r = reflect(-v, n);
  vec3 mirror = look(0, at, r, rough);
  float rim = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float metal = max(chip, m_emissive.w) * (1.0 - oxide);
  float shine = (0.034 + 0.32 * wet + metal * 0.27 + rim * rim * rim * 0.47) * (1.0 - rough * 0.86);
  vec2 spot = lamp(n, v, 48.0);
  // Baked lamps can be turned down. The moving one stays.
  float lit = v_param < 0.0 ? max(1.0 + v_param, 0.0) : 1.0;
  vec3 diffuse = base * (irradiance * lit + e_lamp_color.rgb * spot.y) * (1.0 - wet * 0.53);
  vec3 spec = (mirror * lit + e_lamp_color.rgb * spot.x) * shine;
  return (diffuse + spec) * (0.25 + 0.75 * wear.x * wear.x) * (1.0 - 0.91 * joint);
}
`;

const STONE = `
vec3 stone(vec3 tint, vec3 light, vec3 n, vec3 v) {
  float rough = m_info.w;
  float metal = m_emissive.w;
  highp vec3 at = v_local;
  highp vec2 shift = vec2(0.37, 0.71) * v_param;
  float joint = 0.0;
  highp vec2 q = flatten_out(at);
  if (m_params.y > 0.0) {
    // The side of the slab this is, from the mesh's own shape.
    vec3 f = abs(cross(dFdx(at), dFdy(at)) * 4096.0);
    highp vec2 p = f.y > max(f.x, f.z) ? at.xz : f.x > f.z ? at.zy : at.xy;
    // Cut flat, so the pattern lies square on each side.
    q = p;
    highp vec2 size = m_params.yz;
    highp vec2 cell = p / size;
    highp vec2 id = floor(cell);
    vec2 px = max(fwidth(p), vec2(1e-4));
    vec2 near = (0.5 - abs(cell - id - 0.5)) * size;
    // Four millimetres wide. Thinner than a pixel, it dims instead of breaking up.
    vec2 line = (1.0 - smoothstep(vec2(0.0), px + 0.002, near)) * min(0.004 / px, vec2(1.0));
    joint = max(line.x, line.y);
    shift += fract(id * vec2(0.618, 0.325) + id.yx * vec2(0.137, 0.719));
  }
  q = q / m_params.x + shift;
  vec4 wide = texture(u_noise, q);
  vec4 fine = texture(u_noise, q.yx * 2.63 + 0.31);
  float cloud = wide.g * 0.7 + fine.g * 0.3;
  float crack = 1.0 - smoothstep(0.0, 0.055 + 0.7 * fwidth(wide.r), wide.r * (0.55 + 0.9 * fine.g));
  float hair = 1.0 - smoothstep(0.0, 0.05 + 0.7 * fwidth(fine.r), fine.r);
  // A vein fades in and out along its way, with a stain either side of it.
  float stain = 1.0 - smoothstep(0.0, 0.42, wide.r);
  float vein = clamp(crack * (0.12 + 0.88 * smoothstep(0.38, 0.66, fine.g)) + stain * stain * 0.22
    + hair * 0.30 * smoothstep(0.50, 0.75, wide.g), 0.0, 1.0);
  vec3 c = tint * mix(1.35, 0.42, smoothstep(0.25, 0.78, cloud));
  c = mix(c, m_emissive.rgb, vein) * (1.0 - 0.8 * joint);

  vec2 near = lamp(n, v, 2.0 / (rough * rough + 0.004));
  vec3 lit = c * (1.0 - metal) * (light + e_lamp_color.rgb * near.y);
  int room = int(m_params.w) - 1;
  if (room < 0) return lit;
  float past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float slant = past * past;
  slant *= slant * past;
  float gloss = 1.0 - rough;
  vec3 mirror = mix(vec3(0.045 + 0.955 * slant), c * (1.0 - 0.6 * slant) + 0.6 * slant, metal);
  mirror *= mix(gloss * gloss, 1.0, metal) * (1.0 - joint);
  vec3 seen = look(room, v_world, reflect(-v, n), min(rough * (1.15 - 0.3 * cloud), 1.0));
  return lit + mirror * (seen + e_lamp_color.rgb * near.x * (0.4 + 2.0 * gloss));
}`;

const WATER = `
vec4 water(vec3 v) {
  highp vec2 p = v_world.xz;
  highp float t = e_lamp_color.w;
  vec2 slope = (texture(u_noise, p / m_params.y + vec2(0.011, 0.007) * t).ba
    + texture(u_noise, p.yx / (m_params.y * 0.43) - vec2(0.013, 0.009) * t).ab - 1.0) * m_params.x;
  float cover = 1.0;
#ifdef BLEND
  // Three crests behind one front, dying out as it widens.
  highp vec2 to = v_uv * vec2(2.0, -2.0) + vec2(-1.0, 1.0);
  highp float r = length(to);
  highp float behind = (v_param - r) * 9.0;
  float ring = smoothstep(-0.9, 0.0, behind) * (1.0 - smoothstep(1.0, 3.4, behind)) * (1.0 - v_param);
  cover = ring * (1.0 - smoothstep(0.85, 1.0, r)) * min(v_param * 12.0, 1.0);
  if (v_param >= 0.0) slope += vec2(to / max(r, 1e-3)) * cos(behind * 3.7) * 0.20 * cover;
  cover = v_param < 0.0 ? 1.0 : min(cover * 2.5, 1.0);
#endif
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  float past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float slant = past * past;
  slant *= slant * past;
  float mirror = clamp(0.03 + m_params.z * slant + 0.25 * m_params.z * past * past, 0.0, 1.0);
  // Straight down it is nearly black. The swell shows the light under the skin.
  float skin = 0.35 + 0.65 * past + 6.0 * dot(slope, vec2(0.7, 0.7));
  vec2 near = lamp(n, v, 500.0);
  vec3 c = mix(m_color.rgb, m_emissive.rgb, clamp(skin * 0.5, 0.0, 1.0));
  c += m_emissive.rgb * e_lamp_color.rgb * near.y * 1.6;
  int room = int(m_params.w) - 1;
  vec3 up = reflect(-v, n);
  up.y = abs(up.y);
  vec3 seen = room < 0 ? sky(up.y, 0.0) : look(room, v_world, up, 0.06);
  return vec4(mix(c, seen, mirror) + e_lamp_color.rgb * near.x * 3.0, cover);
}`;

const BEAM = `
float beam(float dist) {
  float x = v_uv.x * 2.0 - 1.0;
  float soft = 1.0 - x * x;
  float ends = smoothstep(0.0, max(m_params.x, 1e-3), v_uv.y) * smoothstep(0.0, max(m_params.y, 1e-3), 1.0 - v_uv.y);
  highp float t = e_lamp_color.w;
  // Long along the light and drifting across it, as dust does.
  float streak = texture(u_noise, vec2(v_uv.x * 0.21 + v_param * 0.37 + t * 0.0021, v_uv.y * 0.05 + t * 0.0013)).g;
  float drift = texture(u_noise, v_world.xy * 0.13 + vec2(t * 0.004, v_world.z * 0.09 - t * 0.006)).g;
  float dust = mix(1.0, streak * drift * 4.0, m_params.z);
  return soft * soft * ends * dust * smoothstep(m_params.w, m_params.w * 2.5 + 0.01, dist);
}`;

const THIN = `
vec3 thin(vec3 tint, vec3 n, vec3 v) {
  highp vec2 q = flatten_out(v_local) / m_params.x + vec2(0.37, 0.71) * v_param;
  vec4 grain = texture(u_noise, q);
  float vein = 1.0 - smoothstep(0.0, 0.16, grain.r);
  float thick = m_params.y * (1.0 + m_params.z * (grain.g * 2.0 - 1.0 + vein));
  vec3 left = pow(max(tint, vec3(1e-3)), vec3(max(thick, 0.0)));
  int room = int(m_params.w) - 1;
  vec3 behind = m_emissive.rgb;
  vec3 front;
  if (room < 0) {
    front = mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5);
    behind += sky(-v.y, 0.8);
#ifdef TEXTURED
    // Lit by the sky, it may have a picture of its veins, and whoever looks at the sun through it sees where it stands.
    vec4 veins = texture(u_texture, v_uv);
    left *= veins.rgb;
    tint *= veins.a;
    behind += e_sun_color.rgb * (1.0 - m_emissive.w) * pow(max(dot(v, -e_sun.xyz), 0.0), 40.0) * 3.0;
#endif
  } else {
    front = look(room, v_world, n, 1.0);
    behind += look(room, v_world, normalize(-v - n * 0.4), 0.55);
  }
  // Sunlight on the far side comes through, on the near side it bounces off.
  float sun = dot(n, e_sun.xyz);
  vec3 sunlight = e_sun_color.rgb * (1.0 - m_emissive.w);
  behind += sunlight * max(-sun, 0.0);
  front += sunlight * max(sun, 0.0);
  vec2 near = lamp(n, v, 24.0);
  front += e_lamp_color.rgb * near.y;
  // A waxy skin that catches the light at a slant.
  float past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  return left * behind + tint * front * 0.55 + front * (0.02 + 0.10 * past * past * past);
}`;

const INLAY = `
vec4 inlay(vec3 tint, vec3 n, vec3 v) {
  float edge = texture(u_texture, v_uv).r;
  float w = max(0.7 * fwidth(edge), softness(v_uv));
  // The slope of the letter's edge, turned from the screen into the world.
  highp vec3 dx = dFdx(v_world), dy = dFdy(v_world);
  highp vec3 a = cross(dy, n), b = cross(n, dx);
  highp vec3 out_ward = (a * dFdx(edge) + b * dFdy(edge)) * sign(dot(dx, a));
  float slope = (1.0 - smoothstep(0.5, 0.68, edge)) * m_params.x;
  vec3 m = normalize(n - vec3(out_ward / max(length(out_ward), 1e-9)) * slope);
  vec3 r = reflect(-v, m);
  vec2 near = lamp(m, v, 40.0);
  vec3 seen = sky(r.y, 0.45) + e_sun_color.rgb * pow(max(dot(r, e_sun.xyz), 0.0), 12.0) * 0.5;
  vec3 c = tint * (seen + mix(e_below.rgb, e_above.rgb, m.y * 0.5 + 0.5) * 0.3 + e_lamp_color.rgb * (near.x * 2.0 + near.y));
  // A dark seam where the metal meets the stone.
  c *= smoothstep(0.42, 0.54, edge);
  return vec4(c, smoothstep(0.42 - w, 0.42 + w, edge));
}`;

const TOWN = `
vec3 town(vec3 wall, vec3 n, vec3 v, highp float dist) {
  highp vec2 side = floor((v_uv + 4.0) / 8.0);
  highp vec2 q = v_uv - side * 8.0;
  int kind = int(side.x + 0.5);
  float one = float(side.y) / 7.0;
  highp float t = e_lamp_color.w;
  vec3 tint = wall / max(m_color.rgb, vec3(1e-4));
  // How far apart two pixels are, on this side and in metres.
  highp vec2 qx = dFdx(q), qy = dFdy(q);
  highp vec2 px = sqrt(max(qx * qx + qy * qy, vec2(1e-12)));
  highp vec3 wx = dFdx(v_world), wy = dFdy(v_world);
  highp float metre = max(sqrt(dot(wx, wx) + dot(wy, wy)) * 0.7, 1e-5);
  float near = float(1.0 - smoothstep(0.06, 0.22, metre));
  highp vec2 flat_at = flatten_out(v_world);
  float broad = 0.021, close = 0.19;
#ifdef TEXTURED
  // A quay or a retaining wall is ground that stands upright, and built like any other wall.
  highp vec3 lies = cross(wx, wy);
  if (kind == 3 && abs(lies.y) < 0.55 * length(lies)) {
    kind = 0;
    n = normalize(vec3(lies) * sign(dot(lies, v)));
    flat_at = flatten_out(v_world);
  }
  // Heights are seen from far off, and what lies on the ground lies level.
  if (kind == 3 || kind == 6) flat_at = v_world.xz;
  if (kind == 6) { broad = 0.0085; close = 0.031; }
  // The map of the ground, see abi.blood. A wall reads it a step in front of itself.
  highp vec2 spot = v_world.xz + n.xz * (kind == 3 ? 0.0 : 1.2);
  vec3 plan = texture(u_texture, clamp((spot - e_rooms[0].xz) / (2.0 * e_rooms[1].xz) + 0.5, 0.0, 1.0)).rgb;
#endif
  vec4 cloud = texture(u_noise, flat_at * broad);
  vec4 fine = texture(u_noise, flat_at * close + 0.31);
  vec3 light = mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5);
  float moon = max(dot(n, e_sun.xyz), 0.0);
  vec3 c = wall * (0.72 + 0.5 * one);
  vec3 own = vec3(0.0);
  float shine = 0.0;
  // Below 0 until it is known. Most of the time no light sweeps by, and nobody asks.
  float line = -1.0;
  float grain = 0.55 + 0.6 * cloud.g + 0.35 * (fine.g - 0.5);

  bool timber = false;
#ifdef TEXTURED
  // Above its ground floor such a house is plaster between beams.
  if (kind == 8) { kind = 0; timber = v_local.y > 3.75; }
#endif
  if (kind <= 1 && !timber) {
    // Courses of stone, or rows of slate that each hang over the one below.
    highp vec3 along = normalize(vec3(n.z, 0.0, -n.x) + vec3(1e-4, 0.0, 0.0));
    highp vec2 at = vec2(dot(v_world, along), dot(v_world, cross(n, along)));
    highp vec2 cell = kind == 0 ? at / vec2(0.95, 0.46) : at / vec2(0.42, 0.34);
    highp float row = floor(cell.y);
    cell.x += 0.5 * mod(row, 2.0);
    highp vec2 f = fract(cell);
    float seed = fract(sin(dot(floor(cell), vec2(12.9898, 78.233))) * 43758.5);
    if (kind == 0) {
      highp vec2 gap = (0.5 - abs(f - 0.5)) * vec2(0.95, 0.46);
      float joint = 1.0 - smoothstep(0.008, 0.03, float(min(gap.x, gap.y)));
      c *= mix(1.0, (0.80 + 0.40 * seed) * (1.0 - 0.55 * joint), near);
    } else {
      c = m_params.xyz * tint * (0.75 + 0.5 * one) * mix(1.0, (0.65 + 0.55 * seed) * (0.55 + 0.6 * float(f.y)), near);
      shine = pow(max(dot(n, normalize(e_sun.xyz + v)), 0.0), 34.0) * mix(0.16, 0.15 + 0.75 * fine.g, near);
#ifdef TEXTURED
      // Every slate lies a little differently, and moss grows in the lee.
      shine *= mix(0.5, 0.15 + 0.9 * seed * float(f.y), near);
      c = mix(c, vec3(0.020, 0.030, 0.018), 0.7 * smoothstep(0.56, 0.75, cloud.g * 0.7 + fine.g * 0.3));
      grain = 0.5 + 0.5 * grain;
#endif
    }
    c *= grain;
#ifdef TEXTURED
  } else if (timber) {
    highp vec3 lx = dFdx(v_local), ly = dFdy(v_local);
    // Along the side, from its middle, whichever way it faces.
    highp float s = abs(lx.x) + abs(ly.x) > abs(lx.z) + abs(ly.z) ? v_local.x : v_local.z;
    highp vec2 cell = vec2(s / 1.55 + 0.5, (v_local.y - 3.75) / 2.55);
    highp vec2 f = fract(cell);
    vec2 gap = vec2((0.5 - abs(f - 0.5)) * vec2(1.55, 2.55));
    float seed = fract(sin(dot(floor(cell), vec2(12.9898, 78.233)) + one * 31.0) * 43758.5);
    float beam = min(min(gap.x, gap.y), float((1.0 - abs(q.x)) * metre / px.x) - 0.06);
    // Some of the fields have a brace across them.
    float lean = seed < 0.17 ? float(f.x - f.y) : seed < 0.34 ? float(f.x + f.y) - 1.0 : 1.0;
    beam = min(beam, abs(lean) * 1.3 + 0.03);
    float soft = float(metre) * 0.8 + 0.008;
    float wood = (1.0 - smoothstep(0.10 - soft, 0.10 + soft, beam)) * float(1.0 - smoothstep(0.25, 0.8, metre) * 0.6);
    c = mix(wall * (1.5 + 0.5 * one) * (0.72 + 0.35 * cloud.g + 0.25 * fine.g), vec3(0.026, 0.021, 0.020) * (0.7 + 0.6 * fine.g), wood);
#endif
  } else if (kind == 2) {
    // A pointed arch with a bar up the middle and one across.
    float x = abs(float(q.x));
    float up = max(float(q.y) - 0.1, 0.0) * 1.92;
    float arch = 2.0 - length(vec2(x + 1.0, up));
    float soft = float(max(px.x, px.y));
    float glass = smoothstep(0.10, 0.10 + soft + 0.03, min(arch, float(q.y) + 1.0));
    float bars = max(1.0 - smoothstep(0.045, 0.06 + soft, x), 1.0 - smoothstep(0.03, 0.045 + soft, abs(float(q.y) + 0.12)));
#ifdef TEXTURED
    // Curtains in some, drawn to the sides.
    float drape = 0.5 + 0.2 * sin(one * 77.0) + 0.05 * sin(float(q.y) * 5.0 + one * 9.0);
    float cloth = one > 0.0 && fract(one * 3.7) > 0.35 ? smoothstep(drape, drape + 0.06 + soft, x) : 0.0;
#endif
    glass *= 1.0 - bars * float(1.0 - smoothstep(0.12, 0.4, max(px.x, px.y)));
    // Whoever lives there has a lamp somewhere low in the room, not a sheet of light.
    float room = 0.42 + 0.75 * exp(-2.2 * (q.x - 0.5 * sin(one * 40.0)) * (q.x - 0.5 * sin(one * 40.0)) - 1.6 * (q.y + 0.35) * (q.y + 0.35));
    own = m_emissive.rgb * mix(vec3(1.0, 0.55, 0.32), vec3(1.0, 1.0, 1.0), one) * one * 1.7 * room * glass;
#ifdef TEXTURED
    own *= mix(vec3(1.0), vec3(0.62, 0.30, 0.20) * (0.8 + 0.35 * sin(float(q.x) * 34.0)), cloth);
#endif
    c = mix(c * 0.55, vec3(0.012, 0.016, 0.026), glass);
    shine = glass * (1.0 - step(0.01, one)) * pow(max(dot(n, normalize(e_sun.xyz + v)), 0.0), 60.0) * 1.5;
#ifdef TEXTURED
  } else if (kind == 3) {
    // Setts in the streets, worn shiny and each a little askew, and yards and meadows of grass.
    float paved = smoothstep(0.35, 0.65, plan.b + (fine.g - 0.5) * 0.4);
    highp vec2 cell = v_world.xz / vec2(0.40, 0.27);
    highp float row = floor(cell.y);
    cell.x += 0.5 * mod(row, 2.0) + 0.21 * sin(row * 2.4);
    vec2 f = vec2(fract(cell)) - 0.5;
    float seed = fract(sin(dot(floor(cell), vec2(12.9898, 78.233))) * 43758.5);
    float small = float(1.0 - smoothstep(0.02, 0.10, metre));
    float joint = smoothstep(0.34, 0.49, max(abs(f.x), abs(f.y)));
    vec3 grass = m_params.xyz * (0.45 + 0.9 * fine.g + 0.5 * cloud.g);
    c = mix(grass, wall * (0.55 + 0.7 * cloud.g) * mix(0.92, (0.72 + 0.5 * seed) * (1.0 - 0.7 * joint), small), paved);
    vec3 bump = normalize(n + small * vec3(f.x + 0.6 * (seed - 0.5), 0.0, f.y + 0.4 * (seed - 0.5)) * 0.45);
    shine = paved * plan.g * (0.25 + 0.9 * fine.g) * pow(max(dot(mix(n, bump, 0.8), normalize(e_sun.xyz + v)), 0.0), 22.0) * 0.5 * (1.0 - joint * small);
    c = mix(c, vec3(0.42, 0.45, 0.50), smoothstep(0.25, 0.6, float(-q.y) + 0.7 * (cloud.g - 0.5)));
    n = bump;
    moon = max(dot(n, e_sun.xyz), 0.0);
    highp float level = v_world.y * 0.5;
    highp float step_px = max(fwidth(level), 1e-5);
    line = float(1.0 - smoothstep(0.8, 2.0, (0.5 - abs(fract(level) - 0.5)) / step_px)) * float(1.0 - smoothstep(0.1, 0.5, step_px));
  } else if (kind == 6) {
    // Heights: rock in tilted layers, snow wherever it can lie, and dark woods below.
    vec4 crag = texture(u_noise, vec2(dot(v_world.xz, vec2(0.6, 0.8)) * 0.010, v_world.y * 0.030 + 0.22 * cloud.g));
    vec2 lean = (cloud.ba - 0.5) * 1.0 + (fine.ba - 0.5) * 1.1;
    float wood = clamp(float(q.x), 0.0, 1.0);
    n = normalize(n + vec3(lean.x, 0.0, lean.y));
    float steep = 1.0 - smoothstep(0.60, 0.86, n.y + (crag.g - 0.5) * 0.5);
    float snow = smoothstep(-0.05, 0.22, float(q.y) + (fine.g - 0.5) * 0.7 - steep * 0.75);
    vec3 rock = vec3(0.085, 0.088, 0.102) * (0.35 + 1.5 * crag.g * crag.g + 0.5 * fine.g);
    c = mix(rock, vec3(0.52, 0.57, 0.66) * (0.75 + 0.4 * fine.g), snow);
    wood = smoothstep(0.35, 0.6, wood + (fine.g - 0.5) * 0.8);
    c = mix(c, m_params.xyz * (0.35 + 1.7 * fine.g * fine.g), wood);
    moon = max(dot(n, e_sun.xyz), 0.0);
    line = 0.0;
  } else if (kind == 7) {
    // Cloth, wood and faces: no courses of stone in them. The upper four shades are of the second colour.
    c = (one > 0.5 ? m_params.xyz * tint * (0.45 + 1.4 * (one - 0.571)) : wall * (0.45 + 1.4 * one)) * (0.8 + 0.4 * fine.g);
#else
  } else if (kind == 3) {
    float paved = clamp(float(q.y) * 1.3 - 0.15 + (cloud.g - 0.5) * 0.5, 0.0, 1.0);
    vec2 stone = abs(fract(v_world.xz * 0.7 + vec2(0.0, 0.5 * mod(floor(v_world.x * 0.7), 2.0))) - 0.5);
    c = mix(m_params.xyz * grain, wall * (0.7 + 0.5 * fine.g) * mix(1.0, (1.0 - smoothstep(0.40, 0.5, max(stone.x, stone.y))) * 0.5 + 0.5, near), paved);
    own = m_emissive.rgb * c * paved * smoothstep(0.42, 0.72, cloud.g) * 1.1;
    c = mix(c, vec3(0.42, 0.45, 0.50), smoothstep(0.25, 0.6, float(-q.y) + 0.7 * (cloud.g - 0.5)));
    // Heights, drawn as a map draws them.
    highp float level = v_world.y * 0.5;
    highp float step_px = max(fwidth(level), 1e-5);
    line = float(1.0 - smoothstep(0.8, 2.0, (0.5 - abs(fract(level) - 0.5)) / step_px)) * float(1.0 - smoothstep(0.1, 0.5, step_px));
#endif
  } else if (kind == 4) {
    vec2 slope = (texture(u_noise, v_world.xz * 0.043 + vec2(0.011, 0.006) * t).ba + texture(u_noise, v_world.zx * 0.117 - vec2(0.014, 0.009) * t).ab - 1.0);
    slope *= 0.34 / (1.0 + 0.012 * float(dist));
    n = normalize(vec3(-slope.x, 1.0, -slope.y));
    vec3 r = reflect(-v, n);
    float past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
    past = 0.03 + 0.85 * past * past * past;
    own = mix(wall * 0.5, sky(abs(r.y), 0.15), past);
    // The moon's road, and lamps on the quays that reach down into it.
    own += e_sun_color.rgb * pow(max(dot(r, e_sun.xyz), 0.0), 90.0) * 0.8;
#ifdef TEXTURED
    own += e_sun_color.rgb * pow(max(dot(r, e_sun.xyz), 0.0), 700.0) * 5.0;
    // What the mirrored ray passes over at the height of a lamp.
    highp vec2 hit = v_world.xz + r.xz * (4.5 / max(r.y, 0.07));
    vec3 bank = texture(u_texture, clamp((hit - e_rooms[0].xz) / (2.0 * e_rooms[1].xz) + 0.5, 0.0, 1.0)).rgb;
    own = own * (0.45 + 0.55 * bank.g) + m_emissive.rgb * (bank.r * bank.r * past * 0.9 + plan.r * 0.02);
#else
    own += m_emissive.rgb * past * smoothstep(0.55, 0.78, texture(u_noise, vec2(v_world.z * 0.031, 0.37)).g) * smoothstep(0.30, 0.95, abs(float(q.x))) * 0.35 * (0.6 + 2.0 * slope.x);
#endif
    c = vec3(0.0);
    line = 0.0;
  } else {
    c = wall * (0.45 + 1.1 * fine.g);
#ifdef TEXTURED
    // Darkest near the trunk.
    c *= 0.4 + 0.12 * min(max(float(v_local.y), 0.0), 9.0);
#endif
    line = smoothstep(0.55, 0.75, fine.g) * 0.7;
  }

  float up = max(v_local.y, 0.0);
#ifdef TEXTURED
  if (kind == 3 || kind == 6) up = 0.0;
  float street = m_emissive.w > 0.0 ? exp(-up / m_emissive.w) : 0.0;
  // How much moon and sky come down between the houses, and the light of lamps and windows.
  float open = kind == 6 ? 1.0 : mix(1.0, plan.g, exp(-up * 0.13));
  light *= 0.40 + 0.60 * open;
  light += e_sun_color.rgb * moon * open;
  if (kind != 4 && kind != 6) light += m_emissive.rgb * plan.r * street * (kind == 3 ? 2.6 : 1.7);
  street *= plan.r;
#else
  float street = m_emissive.w > 0.0 ? exp(-up / m_emissive.w) : 0.0;
  // Deep between houses there is less sky and more lamplight.
  light *= 1.0 - 0.55 * street;
  light += e_sun_color.rgb * moon * (1.0 - 0.75 * street);
  if (kind < 3) light += m_emissive.rgb * street * (0.10 + 0.95 * smoothstep(0.38, 0.75, cloud.g));
#endif
  c = c * light + e_sun_color.rgb * shine * 0.5 + own;

  // Mist lies low. How much of it is between here and the eye.
  highp float a = (v_world.y + v.y * dist) / m_info.w, b = v_world.y / m_info.w;
  highp float gap = b - a;
  highp float mean = abs(gap) < 1e-3 ? exp(-a) : (exp(-a) - exp(-b)) / gap;
  float mist = float(1.0 - exp(-min(m_params.w * max(mean, 0.0) * dist, 20.0)));
  c = mix(c, e_horizon.rgb * (0.75 + 0.5 * cloud.g) + m_emissive.rgb * 0.02 * street, mist);
  // Far away it all fades into the sky behind it, more brightly toward the moon.
  float haze = m_params.w * 0.16 * float(dist);
  haze = 1.0 - exp(-haze * sqrt(haze));
  float toward = max(dot(-v, e_sun.xyz), 0.0);
  float low = 1.0 - max(-v.y, 0.0);
  c = mix(c, mix(e_top.rgb, e_horizon.rgb, low * low * low) + e_sun_color.rgb * 0.05 * toward * toward * toward * toward, haze);

  highp float far = distance(v_world, e_lamp.xyz);
  highp float behind = inversesqrt(e_lamp.w) - far;
  if (behind > 0.0 && e_lamp.w < 1e9) {
    // The lines a passing sound draws: where the side ends, unless it is too small to have an inside.
    if (line < 0.0) {
      highp vec2 rim = (1.0 - abs(q)) / px;
      float wide = max(1.1, 0.035 / float(metre));
      line = (1.0 - smoothstep(wide * 0.5, wide * 1.6, float(min(rim.x, rim.y)))) * float(1.0 - smoothstep(0.18, 0.6, max(px.x, px.y)));
    }
    float since = float(min(behind, 300.0));
    float front = exp(-since * 0.55);
    float trail = exp(-since * 0.030);
    // Rings left standing where the sound went, closest together just behind it.
    float ring = 0.5 + 0.5 * cos(float(fract(far / 2.4)) * 6.2832);
    ring = ring * ring * ring * float(1.0 - smoothstep(0.3, 0.9, metre)) * exp(-since * 0.085);
    c *= 1.0 - 0.72 * trail * step(0.02, dot(e_lamp_color.rgb, vec3(1.0)));
    c += e_lamp_color.rgb * (1.0 - 0.6 * mist) * (front * (0.30 + 0.35 * fine.g) + line * trail * 1.15 + ring * 0.20);
  }
  return c;
}`;

const FINE = `
uniform mediump sampler2D u_shape;
uniform mediump sampler2D u_finish;
float bright(vec3 n, vec3 h, float lh, float a) {
  vec3 nxh = cross(n, h);
  float nh = max(dot(n, h), 0.0);
  float d = a / (dot(nxh, nxh) + nh * nh * a * a);
  return min(d * d / (max(lh * lh, 0.1) * (a * 4.0 + 2.0)), 100.0);
}
vec3 fine(vec3 tint, vec3 flat_n, vec4 tangent, vec3 v) {
  vec3 base = tint * texture(u_texture, v_uv).rgb;
  vec4 lean = texture(u_shape, v_uv);
  vec3 finish = texture(u_finish, v_uv).rgb;
  vec2 slope = textureSize(u_shape, 0).x > 1 ? (lean.ra * 255.0 - 128.0) / 127.0 : vec2(0.0);
  float open = finish.r;
  float metal = finish.b;

  // The grain that shows when it is held up to the eye, laid on from the side it faces most.
  highp vec3 axis = abs(cross(dFdx(v_local), dFdy(v_local)));
  highp vec2 q = (axis.y > max(axis.x, axis.z) ? v_local.xz : axis.x > axis.z ? v_local.zy : v_local.xy) / m_params.z;
  vec4 grain = texture(u_noise, q);
  float smear = texture(u_noise, q * 0.035 + 0.37).g - 0.5;
  slope += (grain.ba - 0.5) * m_params.w * mix(0.09, 0.04, metal);
  // Metal shows where it was touched. The rest is only a little uneven.
  float rough = finish.g * m_info.w + ((grain.g - 0.5) * 0.18 + smear * mix(0.10, 0.34, metal)) * m_params.w * finish.g;
  rough = clamp(rough, 0.10, 1.0);
  base *= 1.0 + (grain.g - 0.5) * 0.35 * m_params.w * (1.0 - metal);

  vec3 t = normalize(tangent.xyz - flat_n * dot(flat_n, tangent.xyz));
  vec3 b = cross(flat_n, t) * tangent.w;
  vec3 n = normalize(t * slope.x + b * slope.y + flat_n * sqrt(max(1.0 - dot(slope, slope), 0.04)));

  // Widen the highlight where the normal turns quickly inside a pixel, or it shimmers in a headset.
  highp vec3 dx = dFdx(vec3(n)), dy = dFdy(vec3(n));
  float turning = float(min(0.5 * (dot(dx, dx) + dot(dy, dy)), 0.18));
  float a = sqrt(min(rough * rough * rough * rough + turning, 1.0));
  rough = sqrt(a);

  vec3 f0 = mix(vec3(0.04), base, metal);
  vec3 diffuse = base * (1.0 - metal);
  float nv = clamp(dot(n, v), 0.0, 1.0);
  int room = int(m_params.y) - 1;
  vec3 r = reflect(-v, n);
  vec3 around, mirror;
  if (room < 0) {
    around = mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5);
    mirror = mix(sky(r.y, rough), mix(e_below.rgb, e_above.rgb, r.y * 0.5 + 0.5), rough * rough);
  } else {
    around = look(room, v_world, n, 1.0);
    mirror = look(room, v_world, r, rough);
  }
  // Light goes round between bright surfaces, so they darken less.
  vec3 c = diffuse * around * open / (1.0 - (1.0 - open) * diffuse * 0.8);
  // Karis's fit of the environment BRDF, and Lagarde's of how much of a mirror a hollow leaves open.
  vec4 k = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float edge = min(k.x * k.x, exp2(-9.28 * nv)) * k.x + k.y;
  float shine = clamp(pow(nv + open, exp2(-14.0 * rough - 1.0)) - 1.0 + open, 0.0, 1.0);
  c += mirror * (f0 * (k.z - 1.04 * edge) + (k.w + 1.04 * edge)) * shine;

  // The sun, and the lamp that moves.
  float hollow = smoothstep(0.08, 0.5, open);
  vec3 h = normalize(e_sun.xyz + v);
  c += (diffuse + f0 * bright(n, h, max(dot(e_sun.xyz, h), 0.0), a)) * e_sun_color.rgb * max(dot(n, e_sun.xyz), 0.0) * hollow;
  highp vec3 to = e_lamp.xyz - v_world;
  highp float d2 = dot(to, to);
  if (d2 * e_lamp.w < 1.0) {
    float fall = float(1.0 - d2 * e_lamp.w);
    fall = fall * fall / float(d2 + 0.12);
    vec3 l = vec3(to * inversesqrt(d2 + 1e-6));
    h = normalize(l + v);
    c += (diffuse + f0 * bright(n, h, max(dot(l, h), 0.0), a)) * e_lamp_color.rgb * fall * max(dot(n, l), 0.0) * hollow;
  }
  return c;
}`;

/** The functions one shade needs, for the top of its fragment stage. */
export function surfaceSource(abi, shade) {
  const parts = { [abi.SHADE_WORN]: WORN, [abi.SHADE_STONE]: STONE, [abi.SHADE_WATER]: WATER, [abi.SHADE_BEAM]: BEAM, [abi.SHADE_THIN]: THIN, [abi.SHADE_INLAY]: INLAY, [abi.SHADE_TOWN]: TOWN, [abi.SHADE_FINE]: FINE };
  const body = parts[shade];
  if (!body) return '';
  // Its picture of the room isn't the texture on it.
  if (shade === abi.SHADE_FINE) return `uniform mediump sampler2D u_room;${ROOM.replaceAll('u_texture', 'u_room')}${body}`;
  const looks = shade !== abi.SHADE_BEAM && shade !== abi.SHADE_INLAY && shade !== abi.SHADE_TOWN;
  return `${looks ? `#ifdef TEXTURED${ROOM}\n#else${OUTSIDE}\n#endif` : ''}${LAMP}${FLATTEN}${body}`;
}

/** Shades from here on have their functions in this file. */
export const isSurface = (abi, shade) => shade === abi.SHADE_WORN || shade === abi.SHADE_TOWN || shade === abi.SHADE_FINE || shade >= abi.SHADE_STONE && shade <= abi.SHADE_INLAY;
