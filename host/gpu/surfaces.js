// WGSL for the shades from SHADE_STONE on, with the same formulas as host/gl/surfaces.js: change them
// together. Each shade is one function, and shaders.js calls the one its pipeline is for.

export const SURFACES = /* wgsl */ `
@group(1) @binding(3) var noise: texture_2d<f32>;
// The other pictures of SHADE_FINE: which way it leans, its finish, and the room around it.
@group(1) @binding(4) var shape: texture_2d<f32>;
@group(1) @binding(5) var finish_tex: texture_2d<f32>;
@group(1) @binding(6) var room_tex: texture_2d<f32>;

const WORN = 80u;
const TOWN = 90u;
const STONE = 8u;
const WATER = 9u;
const BEAM = 10u;
const THIN = 11u;
const INLAY = 12u;
const FINE = 100u;

// Turns a unit quad towards the eye around its own Y axis. Gives the point in the world.
fn beam_corner(at: vec3f, axis: vec3f, eye: vec3f, size: vec3f, corner: vec2f) -> vec3f {
  let on = at + axis * (size.y * corner.y);
  let side = cross(axis, eye - on);
  return on + side * (corner.x - 0.5) * mix(size.x, size.z, corner.y) / max(length(side), 1e-4);
}

// Undoes the coding of a room picture, see engine/abi/abi.blood.
fn unfold_light(t: vec3f) -> vec3f { return t / (1.0 - 0.98 * t); }

fn pattern(p: vec2f) -> vec4f { return textureSample(noise, tex_sampler, p); }

// What is seen from a point of a room along a direction, blurred by rough. The picture was taken from
// the middle, so the ray is followed to the wall first and that place is looked up. The mip level comes
// from how fast the direction turns, because the folds of the picture would throw off the texture unit.
fn look(room: i32, at: vec3f, dir: vec3f, rough: f32) -> vec3f {
  let wide = select(textureDimensions(tex, 0), textureDimensions(room_tex, 0), SHADE == FINE);
  if (!TEXTURED || wide.x < 2u) { return vec3f(sky(real(dir.y), real(rough))); }
  let half_size = view.rooms[room * 2 + 1].xyz;
  let p = at - view.rooms[room * 2].xyz;
  let inv = 1.0 / (dir + select(vec3f(0.0), vec3f(2e-5), abs(dir) < vec3f(1e-5)));
  let far = max((half_size - p) * inv, (-half_size - p) * inv);
  var d = p + dir * max(min(far.x, min(far.y, far.z)), 0.0);
  d /= max(length(d), 1e-4);
  let size = f32(wide.y);
  let turned = max(length(dpdx(d)), length(dpdy(d))) * size * 0.5;
  let level = max(log2(max(turned, 1.0)), rough * 6.5);
  var o = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  if (d.y < 0.0) { o = (1.0 - abs(o.yx)) * vec2f(select(1.0, -1.0, o.x < 0.0), select(1.0, -1.0, o.y < 0.0)); }
  // Off the edge, where a small mip mixes in the light map next to it.
  let edge = 1.0 - 1.5 * exp2(level) / size;
  o = clamp(o, vec2f(-edge), vec2f(edge)) * 0.5 + 0.5;
  let place = vec2f(0.5 + 0.5 * o.x, o.y);
  if (SHADE == FINE) { return unfold_light(textureSampleLevel(room_tex, tex_sampler, place, level).rgb); }
  return unfold_light(textureSampleLevel(tex, tex_sampler, place, level).rgb);
}

// The moving lamp on a surface: how much arrives, and a highlight in x.
fn lamp(at: vec3f, n: vec3f, v: vec3f, shine: f32) -> vec2f {
  let to = view.lamp.xyz - at;
  let d2 = dot(to, to);
  if (d2 * view.lamp.w >= 1.0) { return vec2f(0.0); }
  var fall = 1.0 - d2 * view.lamp.w;
  fall = fall * fall / (d2 + 0.12);
  let l = to * inverseSqrt(d2 + 1e-4);
  let along = max(dot(reflect(-v, n), l), 0.0);
  return fall * vec2f(pow(along, shine), max(dot(n, l) * 0.85 + 0.15, 0.0));
}

// Flattens a point of a mesh so that stripes run on unbroken from floor to wall and round a column: no
// flat surface that people build is edge-on to it, and one read does for every side.
fn flatten_out(p: vec3f) -> vec2f { return vec2f(p.x + 0.5 * p.y - 0.5 * p.z, 0.866 * (p.y + p.z)); }

fn worn(paint: vec3f, irradiance: vec3f, wear: vec2f, local: vec3f, at: vec3f, param: f32, normal: vec3f, v: vec3f) -> vec3f {
  let axis = abs(cross(dpdx(local), dpdy(local)));
  let q = select(select(local.xy, local.zy, axis.x > axis.z), local.xz, axis.y > max(axis.x, axis.z));
  let st = q * 0.83;
  // Bend the grain over several metres. Different finishes sample different patches.
  let drift = vec2f(q.x + q.y * 0.46, q.y - q.x * 0.46) * 0.083 + paint.rg * 0.31;
  let cloud = pattern(drift);
  let broad = pattern(q * 0.63 + (cloud.ba - 0.5) * 0.34 + cloud.g * 0.11);
  let tracks = pattern(vec2f(q.x * 3.6 + cloud.a * 0.13, q.y * 0.19)).g;
  let detail = 1.0 - smoothstep(0.004, 0.032, length(fwidth(q)));
  let fine = mix(vec4f(0.5), pattern(q * 4.6), 0.18 + 0.82 * detail);
  var grit = vec3f(0.5, 0.0, 0.5);
  if (TEXTURED && textureDimensions(tex, 0).x > 1u) {
    grit = textureSampleGrad(tex, tex_sampler, vec2f(0.002, 0.0) + fract(st) * vec2f(0.496, 1.0), dpdx(st) * vec2f(0.5, 1.0), dpdy(st) * vec2f(0.5, 1.0)).rgb;
  }
  let stain = broad.g * 0.33 + cloud.g * 0.23 + fine.g * 0.27 + grit.r * 0.17;
  let age = max(max(material.params.x, material.params.y), max(material.params.z, material.emissive.x));
  let upright = 1.0 - abs(normal.y);
  let foot = upright * (1.0 - smoothstep(0.0, 0.39, abs(at.y - (view.rooms[0].y - view.rooms[1].y))));
  let shelter = min(1.0, (1.0 - wear.x) * 1.6 + foot);
  let run = smoothstep(0.51, 0.88, tracks) * upright * (0.13 + shelter);
  let scar = grit.g * material.emissive.x;
  let chip = smoothstep(0.69, 0.84, stain + material.params.x * (0.06 + 0.46 * wear.y) + scar * 0.49) * min(1.0, material.params.x * 2.0);
  let oxide = smoothstep(0.69, 0.87, stain + material.params.y * (0.08 + 0.37 * shelter + 0.28 * run + 0.18 * chip)) * material.params.y;
  let dirt = clamp(0.19 * broad.g + 0.48 * shelter + 0.46 * run + 0.19 * cloud.g, 0.0, 0.88);
  var wet = smoothstep(0.47, 0.71, broad.g * 0.70 + fine.g * 0.08 + material.params.w * 0.28) * material.params.w;
  var base = paint;
  if (param > 99.0) {
    let line = at.y - (param - 200.0) + (broad.g - 0.5) * 0.042;
    let damp = 1.0 - smoothstep(0.025, 0.12, line);
    wet = max(wet, damp);
    base *= 1.0 - 0.47 * damp;
  }
  if (material.emissive.z > 0.0) {
    var line = (local.x + local.y + local.z) / material.emissive.z;
    var w = min(fwidth(line), 0.25);
    base *= 0.045 + 0.955 * smoothstep(0.25 - w, 0.251 + w, abs(fract(line) - 0.5));
  }
  var joint = 0.0;
  if (material.emissive.y > 0.0) {
    var cell = local.xz / material.emissive.y;
    var gap = (0.5 - abs(fract(cell) - 0.5)) * material.emissive.y;
    var cut = 1.0 - smoothstep(vec2f(0.004), vec2f(0.009) + fwidth(local.xz), gap);
    joint = max(cut.x, cut.y);
  }
  base = mix(base, vec3f(0.25, 0.26, 0.27), chip);
  base = mix(base, vec3f(0.21, 0.047, 0.012) * (0.3 + fine.g), oxide);
  base *= (1.0 + age * 0.59 * (grit.r - 0.5)) * (1.0 - material.params.z * dirt);
  let rough = clamp(material.roughness + age * 0.45 * (stain - 0.5) + oxide * 0.27 - wet * 0.51 - scar * 0.3, 0.06, 0.95);
  let bump = (fine.ba - 0.5) * (age * 0.14 + rough * 0.07) + (grit.rb - 0.5) * (age * 0.05 + oxide * 0.13) + (broad.ba - 0.5) * (age + wet) * 0.035;
  var n = normalize(normal + vec3f(bump.x, bump.y, bump.x - bump.y));
  var r = reflect(-v, n);
  var mirror = look(0, at, r, rough);
  var rim = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  var metal = max(chip, material.metallic) * (1.0 - oxide);
  var shine = (0.034 + 0.32 * wet + metal * 0.27 + rim * rim * rim * 0.47) * (1.0 - rough * 0.86);
  var spot = lamp(at, n, v, 48.0);
  // Baked lamps can be turned down. The moving one stays.
  let lit = select(1.0, max(1.0 + param, 0.0), param < 0.0);
  var diffuse = base * (irradiance * lit + view.lamp_color.rgb * spot.y) * (1.0 - wet * 0.53);
  var spec = (mirror * lit + view.lamp_color.rgb * spot.x) * shine;
  return (diffuse + spec) * (0.25 + 0.75 * wear.x * wear.x) * (1.0 - 0.91 * joint);
}

fn stone(tint: vec3f, light: vec3f, at: vec3f, world: vec3f, param: f32, n: vec3f, v: vec3f) -> vec3f {
  let rough = material.roughness;
  let metal = material.metallic;
  var shift = vec2f(0.37, 0.71) * param;
  var joint = 0.0;
  var q = flatten_out(at);
  if (material.params.y > 0.0) {
    // The side of the slab this is, from the mesh's own shape.
    let f = abs(cross(dpdx(at), dpdy(at)) * 4096.0);
    let p = select(select(at.xy, at.zy, f.x > f.z), at.xz, f.y > max(f.x, f.z));
    // Cut flat, so the pattern lies square on each side.
    q = p;
    let size = material.params.yz;
    let cell = p / size;
    let id = floor(cell);
    let px = max(fwidth(p), vec2f(1e-4));
    let near = (0.5 - abs(cell - id - 0.5)) * size;
    // Four millimetres wide. Thinner than a pixel, it dims instead of breaking up.
    let line = (1.0 - smoothstep(vec2f(0.0), px + 0.002, near)) * min(0.004 / px, vec2f(1.0));
    joint = max(line.x, line.y);
    shift += fract(id * vec2f(0.618, 0.325) + id.yx * vec2f(0.137, 0.719));
  }
  q = q / material.params.x + shift;
  let wide = pattern(q);
  let fine = pattern(q.yx * 2.63 + 0.31);
  let cloud = wide.g * 0.7 + fine.g * 0.3;
  let crack = 1.0 - smoothstep(0.0, 0.055 + 0.7 * fwidth(wide.r), wide.r * (0.55 + 0.9 * fine.g));
  let hair = 1.0 - smoothstep(0.0, 0.05 + 0.7 * fwidth(fine.r), fine.r);
  // A vein fades in and out along its way, with a stain either side of it.
  let stain = 1.0 - smoothstep(0.0, 0.42, wide.r);
  let vein = clamp(crack * (0.12 + 0.88 * smoothstep(0.38, 0.66, fine.g)) + stain * stain * 0.22
    + hair * 0.30 * smoothstep(0.50, 0.75, wide.g), 0.0, 1.0);
  var c = tint * mix(1.35, 0.42, smoothstep(0.25, 0.78, cloud));
  c = mix(c, material.emissive, vein) * (1.0 - 0.8 * joint);

  let near = lamp(world, n, v, 2.0 / (rough * rough + 0.004));
  let lit = c * (1.0 - metal) * (light + view.lamp_color.rgb * near.y);
  let room = i32(material.params.w) - 1;
  if (room < 0) { return lit; }
  let past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  let slant = past * past * past * past * past;
  let gloss = 1.0 - rough;
  var mirror = mix(vec3f(0.045 + 0.955 * slant), c * (1.0 - 0.6 * slant) + 0.6 * slant, metal);
  mirror *= mix(gloss * gloss, 1.0, metal) * (1.0 - joint);
  let seen = look(room, world, reflect(-v, n), min(rough * (1.15 - 0.3 * cloud), 1.0));
  return lit + mirror * (seen + view.lamp_color.rgb * near.x * (0.4 + 2.0 * gloss));
}

fn water(uv: vec2f, world: vec3f, param: f32, v: vec3f) -> vec4f {
  let p = world.xz;
  let t = view.lamp_color.w;
  var slope = (pattern(p / material.params.y + vec2f(0.011, 0.007) * t).ba
    + pattern(p.yx / (material.params.y * 0.43) - vec2f(0.013, 0.009) * t).ab - 1.0) * material.params.x;
  var cover = 1.0;
  if (BLEND && param >= 0.0) {
    // Three crests behind one front, dying out as it widens.
    let to = uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
    let r = length(to);
    let behind = (param - r) * 9.0;
    let ring = smoothstep(-0.9, 0.0, behind) * (1.0 - smoothstep(1.0, 3.4, behind)) * (1.0 - param);
    cover = ring * (1.0 - smoothstep(0.85, 1.0, r)) * min(param * 12.0, 1.0);
    slope += to / max(r, 1e-3) * cos(behind * 3.7) * 0.20 * cover;
    cover = min(cover * 2.5, 1.0);
  }
  let n = normalize(vec3f(-slope.x, 1.0, -slope.y));
  let past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  let slant = past * past * past * past * past;
  let mirror = clamp(0.03 + material.params.z * slant + 0.25 * material.params.z * past * past, 0.0, 1.0);
  // Straight down it is nearly black. The swell shows the light under the skin.
  let skin = 0.35 + 0.65 * past + 6.0 * dot(slope, vec2f(0.7, 0.7));
  let near = lamp(world, n, v, 500.0);
  var c = mix(material.color.rgb, material.emissive, clamp(skin * 0.5, 0.0, 1.0));
  c += material.emissive * view.lamp_color.rgb * near.y * 1.6;
  let room = i32(material.params.w) - 1;
  var up = reflect(-v, n);
  up.y = abs(up.y);
  var seen = vec3f(sky(real(up.y), 0.0));
  if (room >= 0) { seen = look(room, world, up, 0.06); }
  return vec4f(mix(c, seen, mirror) + view.lamp_color.rgb * near.x * 3.0, cover);
}

fn beam(uv: vec2f, world: vec3f, param: f32, away: f32) -> f32 {
  let x = uv.x * 2.0 - 1.0;
  let soft = 1.0 - x * x;
  let edges = max(material.params.xy, vec2f(1e-3));
  let ends = smoothstep(0.0, edges.x, uv.y) * smoothstep(0.0, edges.y, 1.0 - uv.y);
  let t = view.lamp_color.w;
  // Long along the light and drifting across it, as dust does.
  let streak = pattern(vec2f(uv.x * 0.21 + param * 0.37 + t * 0.0021, uv.y * 0.05 + t * 0.0013)).g;
  let drift = pattern(world.xy * 0.13 + vec2f(t * 0.004, world.z * 0.09 - t * 0.006)).g;
  let dust = mix(1.0, streak * drift * 4.0, material.params.z);
  return soft * soft * ends * dust * smoothstep(material.params.w, material.params.w * 2.5 + 0.01, away);
}

fn thin(colour: vec3f, uv: vec2f, local: vec3f, world: vec3f, param: f32, n: vec3f, v: vec3f) -> vec3f {
  var tint = colour;
  let veins = textureSample(tex, tex_sampler, uv);
  let grain = pattern(flatten_out(local) / material.params.x + vec2f(0.37, 0.71) * param);
  let vein = 1.0 - smoothstep(0.0, 0.16, grain.r);
  let thick = material.params.y * (1.0 + material.params.z * (grain.g * 2.0 - 1.0 + vein));
  var left = pow(max(tint, vec3f(1e-3)), vec3f(max(thick, 0.0)));
  let room = i32(material.params.w) - 1;
  var behind = material.emissive;
  var front = mix(view.below.rgb, view.above.rgb, n.y * 0.5 + 0.5);
  if (room < 0) {
    behind += vec3f(sky(real(-v.y), 0.8));
    if (TEXTURED) {
      // Lit by the sky, it may have a picture of its veins, and whoever looks at the sun through it sees where it stands.
      left *= veins.rgb;
      tint *= veins.a;
      behind += view.sun_color * (1.0 - material.metallic) * pow(max(dot(v, -view.to_sun), 0.0), 40.0) * 3.0;
    }
  } else {
    front = look(room, world, n, 1.0);
    behind += look(room, world, normalize(-v - n * 0.4), 0.55);
  }
  // Sunlight on the far side comes through, on the near side it bounces off.
  let sun = dot(n, view.to_sun);
  let sunlight = view.sun_color * (1.0 - material.metallic);
  behind += sunlight * max(-sun, 0.0);
  front += sunlight * max(sun, 0.0);
  let near = lamp(world, n, v, 24.0);
  front += view.lamp_color.rgb * near.y;
  // A waxy skin that catches the light at a slant.
  let past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  return left * behind + tint * front * 0.55 + front * (0.02 + 0.10 * past * past * past);
}

fn inlay(tint: vec3f, uv: vec2f, world: vec3f, n: vec3f, v: vec3f) -> vec4f {
  let edge = textureSample(tex, tex_sampler, uv).r;
  let w = max(0.7 * fwidth(edge), softness(dpdx(uv), dpdy(uv)));
  // The slope of the letter's edge, turned from the screen into the world.
  let dx = dpdx(world);
  let dy = dpdy(world);
  let a = cross(dy, n);
  let b = cross(n, dx);
  let out_ward = (a * dpdx(edge) + b * dpdy(edge)) * sign(dot(dx, a));
  let slope = (1.0 - smoothstep(0.5, 0.68, edge)) * material.params.x;
  let m = normalize(n - out_ward / max(length(out_ward), 1e-9) * slope);
  let r = reflect(-v, m);
  let near = lamp(world, m, v, 40.0);
  let seen = vec3f(sky(real(r.y), 0.45)) + view.sun_color * pow(max(dot(r, view.to_sun), 0.0), 12.0) * 0.5;
  var c = tint * (seen + mix(view.below.rgb, view.above.rgb, m.y * 0.5 + 0.5) * 0.3
    + view.lamp_color.rgb * (near.x * 2.0 + near.y));
  // A dark seam where the metal meets the stone.
  c *= smoothstep(0.42, 0.54, edge);
  return vec4f(c, smoothstep(0.42 - w, 0.42 + w, edge));
}

// The map of the ground that a textured town has, see abi.blood.
fn town_plan(at: vec2f) -> vec3f {
  return textureSample(tex, tex_sampler, clamp((at - view.rooms[0].xz) / (2.0 * view.rooms[1].xz) + 0.5, vec2f(0.0), vec2f(1.0))).rgb;
}

// Which way the water faces. Few places are water, so its patterns are read with slopes of their own: WebGPU works
// none out inside a branch.
fn waves(world: vec3f, wx: vec3f, wy: vec3f, t: f32, dist: f32) -> vec3f {
  let ripple = textureSampleGrad(noise, tex_sampler, world.xz * 0.043 + vec2f(0.011, 0.006) * t, wx.xz * 0.043, wy.xz * 0.043).ba
    + textureSampleGrad(noise, tex_sampler, world.zx * 0.117 - vec2f(0.014, 0.009) * t, wx.zx * 0.117, wy.zx * 0.117).ab - 1.0;
  let slope = ripple * 0.34 / (1.0 + 0.012 * dist);
  return normalize(vec3f(-slope.x, 1.0, -slope.y));
}

fn town(wall: vec3f, uv: vec2f, local: vec3f, world: vec3f, normal: vec3f, v: vec3f, dist: f32) -> vec3f {
  let side = floor((uv + 4.0) / 8.0);
  let q = uv - side * 8.0;
  var kind = i32(side.x + 0.5);
  let one = side.y / 7.0;
  let t = view.lamp_color.w;
  let tint = wall / max(material.color.rgb, vec3f(1e-4));
  // How far apart two pixels are, on this side and in metres.
  let qx = dpdx(q);
  let qy = dpdy(q);
  let px = sqrt(max(qx * qx + qy * qy, vec2f(1e-12)));
  let wx = dpdx(world);
  let wy = dpdy(world);
  let metre = max(sqrt(dot(wx, wx) + dot(wy, wy)) * 0.7, 1e-5);
  let near = 1.0 - smoothstep(0.06, 0.22, metre);
  var n = normal;
  var flat_at = flatten_out(world);
  var broad = 0.021;
  var close = 0.19;
  if (TEXTURED) {
    // A quay or a retaining wall is ground that stands upright, and built like any other wall.
    let lies = cross(wx, wy);
    if (kind == 3 && abs(lies.y) < 0.55 * length(lies)) {
      kind = 0;
      n = normalize(lies * sign(dot(lies, v)));
      flat_at = flatten_out(world);
    }
    // Heights are seen from far off, and what lies on the ground lies level.
    if (kind == 3 || kind == 6) { flat_at = world.xz; }
    if (kind == 6) { broad = 0.0085; close = 0.031; }
  }
  let cloud = pattern(flat_at * broad);
  let fine = pattern(flat_at * close + 0.31);
  let lit = material.emissive;
  var plan = vec3f(0.0, 1.0, 0.0);
  var crag = vec4f(0.5);
  var bank = vec3f(0.0);
  var wave = n;
  var sideways = 0.0;
  if (TEXTURED) {
    // A wall reads the map a step in front of itself.
    plan = town_plan(world.xz + n.xz * select(1.2, 0.0, kind == 3));
    crag = pattern(vec2f(dot(world.xz, vec2f(0.6, 0.8)) * 0.010, world.y * 0.030 + 0.22 * cloud.g));
    wave = waves(world, wx, wy, t, dist);
    let glance = reflect(-v, wave);
    // What the ray mirrored in water passes over at the height of a lamp.
    bank = town_plan(world.xz + glance.xz * (4.5 / max(glance.y, 0.07)));
    // Along the side of a house, from its middle, whichever way it faces.
    let lx = dpdx(local);
    let ly = dpdy(local);
    sideways = select(local.z, local.x, abs(lx.x) + abs(ly.x) > abs(lx.z) + abs(ly.z));
  }
  var light = mix(view.below.rgb, view.above.rgb, n.y * 0.5 + 0.5);
  var moon = max(dot(n, view.to_sun), 0.0);
  var c = wall * (0.72 + 0.5 * one);
  var own = vec3f(0.0);
  var shine = 0.0;
  // Below 0 until it is known. Most of the time no light sweeps by, and nobody asks.
  var line = -1.0;
  var grain = 0.55 + 0.6 * cloud.g + 0.35 * (fine.g - 0.5);

  // Above its ground floor such a house is plaster between beams.
  let timber = TEXTURED && kind == 8 && local.y > 3.75;
  if (TEXTURED && kind == 8) { kind = 0; }
  if (kind <= 1 && !timber) {
    // Courses of stone, or rows of slate that each hang over the one below.
    let along = normalize(vec3f(n.z, 0.0, -n.x) + vec3f(1e-4, 0.0, 0.0));
    let at = vec2f(dot(world, along), dot(world, cross(n, along)));
    var cell = select(at / vec2f(0.42, 0.34), at / vec2f(0.95, 0.46), kind == 0);
    let row = floor(cell.y);
    cell.x += 0.5 * (row - 2.0 * floor(row * 0.5));
    let f = fract(cell);
    let seed = fract(sin(dot(floor(cell), vec2f(12.9898, 78.233))) * 43758.5);
    if (kind == 0) {
      let gap = (0.5 - abs(f - 0.5)) * vec2f(0.95, 0.46);
      let joint = 1.0 - smoothstep(0.008, 0.03, min(gap.x, gap.y));
      c *= mix(1.0, (0.80 + 0.40 * seed) * (1.0 - 0.55 * joint), near);
    } else {
      c = material.params.xyz * tint * (0.75 + 0.5 * one) * mix(1.0, (0.65 + 0.55 * seed) * (0.55 + 0.6 * f.y), near);
      shine = pow(max(dot(n, normalize(view.to_sun + v)), 0.0), 34.0) * mix(0.16, 0.15 + 0.75 * fine.g, near);
      if (TEXTURED) {
        // Every slate lies a little differently, and moss grows in the lee.
        shine *= mix(0.5, 0.15 + 0.9 * seed * f.y, near);
        c = mix(c, vec3f(0.020, 0.030, 0.018), 0.7 * smoothstep(0.56, 0.75, cloud.g * 0.7 + fine.g * 0.3));
        grain = 0.5 + 0.5 * grain;
      }
    }
    c *= grain;
  } else if (timber) {
    let cell = vec2f(sideways / 1.55 + 0.5, (local.y - 3.75) / 2.55);
    let f = fract(cell);
    let gap = (0.5 - abs(f - 0.5)) * vec2f(1.55, 2.55);
    let seed = fract(sin(dot(floor(cell), vec2f(12.9898, 78.233)) + one * 31.0) * 43758.5);
    var beam = min(min(gap.x, gap.y), (1.0 - abs(q.x)) * metre / px.x - 0.06);
    // Some of the fields have a brace across them.
    let lean = select(select(1.0, f.x + f.y - 1.0, seed < 0.34), f.x - f.y, seed < 0.17);
    beam = min(beam, abs(lean) * 1.3 + 0.03);
    let soft = metre * 0.8 + 0.008;
    let wood = (1.0 - smoothstep(0.10 - soft, 0.10 + soft, beam)) * (1.0 - smoothstep(0.25, 0.8, metre) * 0.6);
    c = mix(wall * (1.5 + 0.5 * one) * (0.72 + 0.35 * cloud.g + 0.25 * fine.g), vec3f(0.026, 0.021, 0.020) * (0.7 + 0.6 * fine.g), wood);
  } else if (kind == 2) {
    // A pointed arch with a bar up the middle and one across.
    let x = abs(q.x);
    let up = max(q.y - 0.1, 0.0) * 1.92;
    let arch = 2.0 - length(vec2f(x + 1.0, up));
    let soft = max(px.x, px.y);
    var glass = smoothstep(0.10, 0.10 + soft + 0.03, min(arch, q.y + 1.0));
    let bars = max(1.0 - smoothstep(0.045, 0.06 + soft, x), 1.0 - smoothstep(0.03, 0.045 + soft, abs(q.y + 0.12)));
    glass *= 1.0 - bars * (1.0 - smoothstep(0.12, 0.4, soft));
    // Whoever lives there has a lamp somewhere low in the room, not a sheet of light.
    let lamp_x = q.x - 0.5 * sin(one * 40.0);
    let room = 0.42 + 0.75 * exp(-2.2 * lamp_x * lamp_x - 1.6 * (q.y + 0.35) * (q.y + 0.35));
    own = lit * mix(vec3f(1.0, 0.55, 0.32), vec3f(1.0), one) * one * 1.7 * room * glass;
    if (TEXTURED) {
      // Curtains in some, drawn to the sides.
      let drape = 0.5 + 0.2 * sin(one * 77.0) + 0.05 * sin(q.y * 5.0 + one * 9.0);
      let cloth = select(0.0, smoothstep(drape, drape + 0.06 + soft, x), one > 0.0 && fract(one * 3.7) > 0.35);
      own *= mix(vec3f(1.0), vec3f(0.62, 0.30, 0.20) * (0.8 + 0.35 * sin(q.x * 34.0)), cloth);
    }
    c = mix(c * 0.55, vec3f(0.012, 0.016, 0.026), glass);
    shine = glass * (1.0 - step(0.01, one)) * pow(max(dot(n, normalize(view.to_sun + v)), 0.0), 60.0) * 1.5;
  } else if (TEXTURED && kind == 3) {
    // Setts in the streets, worn shiny and each a little askew, and yards and meadows of grass.
    let paved = smoothstep(0.35, 0.65, plan.b + (fine.g - 0.5) * 0.4);
    var cell = world.xz / vec2f(0.40, 0.27);
    let row = floor(cell.y);
    cell.x += 0.5 * (row - 2.0 * floor(row * 0.5)) + 0.21 * sin(row * 2.4);
    let f = fract(cell) - 0.5;
    let seed = fract(sin(dot(floor(cell), vec2f(12.9898, 78.233))) * 43758.5);
    let small = 1.0 - smoothstep(0.02, 0.10, metre);
    let joint = smoothstep(0.34, 0.49, max(abs(f.x), abs(f.y)));
    let grass = material.params.xyz * (0.45 + 0.9 * fine.g + 0.5 * cloud.g);
    c = mix(grass, wall * (0.55 + 0.7 * cloud.g) * mix(0.92, (0.72 + 0.5 * seed) * (1.0 - 0.7 * joint), small), paved);
    let bump = normalize(n + small * vec3f(f.x + 0.6 * (seed - 0.5), 0.0, f.y + 0.4 * (seed - 0.5)) * 0.45);
    shine = paved * plan.g * (0.25 + 0.9 * fine.g) * pow(max(dot(mix(n, bump, 0.8), normalize(view.to_sun + v)), 0.0), 22.0) * 0.5 * (1.0 - joint * small);
    c = mix(c, vec3f(0.42, 0.45, 0.50), smoothstep(0.25, 0.6, -q.y + 0.7 * (cloud.g - 0.5)));
    n = bump;
    moon = max(dot(n, view.to_sun), 0.0);
    let level = world.y * 0.5;
    let step_px = max(0.5 * (abs(wx.y) + abs(wy.y)), 1e-5);
    line = (1.0 - smoothstep(0.8, 2.0, (0.5 - abs(fract(level) - 0.5)) / step_px)) * (1.0 - smoothstep(0.1, 0.5, step_px));
  } else if (TEXTURED && kind == 6) {
    // Heights: rock in tilted layers, snow wherever it can lie, and dark woods below.
    let lean = (cloud.ba - 0.5) * 1.0 + (fine.ba - 0.5) * 1.1;
    n = normalize(n + vec3f(lean.x, 0.0, lean.y));
    // Falling, as WGSL wants its edges in order.
    let steep = 1.0 - smoothstep(0.60, 0.86, n.y + (crag.g - 0.5) * 0.5);
    let snow = smoothstep(-0.05, 0.22, q.y + (fine.g - 0.5) * 0.7 - steep * 0.75);
    let rock = vec3f(0.085, 0.088, 0.102) * (0.35 + 1.5 * crag.g * crag.g + 0.5 * fine.g);
    c = mix(rock, vec3f(0.52, 0.57, 0.66) * (0.75 + 0.4 * fine.g), snow);
    let wood = smoothstep(0.35, 0.6, clamp(q.x, 0.0, 1.0) + (fine.g - 0.5) * 0.8);
    c = mix(c, material.params.xyz * (0.35 + 1.7 * fine.g * fine.g), wood);
    moon = max(dot(n, view.to_sun), 0.0);
    line = 0.0;
  } else if (TEXTURED && kind == 7) {
    // Cloth, wood and faces: no courses of stone in them. The upper four shades are of the second colour.
    c = select(wall * (0.45 + 1.4 * one), material.params.xyz * tint * (0.45 + 1.4 * (one - 0.571)), one > 0.5) * (0.8 + 0.4 * fine.g);
  } else if (kind == 3) {
    let paved = clamp(q.y * 1.3 - 0.15 + (cloud.g - 0.5) * 0.5, 0.0, 1.0);
    let row = floor(world.x * 0.7);
    let stone = abs(fract(world.xz * 0.7 + vec2f(0.0, 0.5 * (row - 2.0 * floor(row * 0.5)))) - 0.5);
    c = mix(material.params.xyz * grain, wall * (0.7 + 0.5 * fine.g) * mix(1.0, (1.0 - smoothstep(0.40, 0.5, max(stone.x, stone.y))) * 0.5 + 0.5, near), paved);
    own = lit * c * paved * smoothstep(0.42, 0.72, cloud.g) * 1.1;
    c = mix(c, vec3f(0.42, 0.45, 0.50), smoothstep(0.25, 0.6, -q.y + 0.7 * (cloud.g - 0.5)));
    // Heights, drawn as a map draws them.
    let level = world.y * 0.5;
    let step_px = max(0.5 * (abs(wx.y) + abs(wy.y)), 1e-5);
    line = (1.0 - smoothstep(0.8, 2.0, (0.5 - abs(fract(level) - 0.5)) / step_px)) * (1.0 - smoothstep(0.1, 0.5, step_px));
  } else if (kind == 4) {
    if (!TEXTURED) { wave = waves(world, wx, wy, t, dist); }
    n = wave;
    let r = reflect(-v, n);
    var past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
    past = 0.03 + 0.85 * past * past * past;
    own = mix(wall * 0.5, vec3f(sky(real(abs(r.y)), 0.15)), past);
    // The moon's road, and lamps on the quays that reach down into it.
    own += view.sun_color * pow(max(dot(r, view.to_sun), 0.0), 90.0) * 0.8;
    if (TEXTURED) {
      own += view.sun_color * pow(max(dot(r, view.to_sun), 0.0), 700.0) * 5.0;
      own = own * (0.45 + 0.55 * bank.g) + lit * (bank.r * bank.r * past * 0.9 + plan.r * 0.02);
    } else {
      let quay = textureSampleGrad(noise, tex_sampler, vec2f(world.z * 0.031, 0.37), vec2f(wx.z * 0.031, 0.0), vec2f(wy.z * 0.031, 0.0)).g;
      own += lit * past * smoothstep(0.55, 0.78, quay) * smoothstep(0.30, 0.95, abs(q.x)) * 0.35 * (0.6 - 2.0 * n.x / n.y);
    }
    c = vec3f(0.0);
    line = 0.0;
  } else {
    c = wall * (0.45 + 1.1 * fine.g);
    // Darkest near the trunk.
    if (TEXTURED) { c *= 0.4 + 0.12 * clamp(local.y, 0.0, 9.0); }
    line = smoothstep(0.55, 0.75, fine.g) * 0.7;
  }

  var up = max(local.y, 0.0);
  if (TEXTURED && (kind == 3 || kind == 6)) { up = 0.0; }
  var street = 0.0;
  if (material.metallic > 0.0) { street = exp(-up / material.metallic); }
  if (TEXTURED) {
    // How much moon and sky come down between the houses, and the light of lamps and windows.
    let open = select(mix(1.0, plan.g, exp(-up * 0.13)), 1.0, kind == 6);
    light *= 0.40 + 0.60 * open;
    light += view.sun_color * moon * open;
    if (kind != 4 && kind != 6) { light += lit * plan.r * street * select(1.7, 2.6, kind == 3); }
    street *= plan.r;
  } else {
    // Deep between houses there is less sky and more lamplight.
    light *= 1.0 - 0.55 * street;
    light += view.sun_color * moon * (1.0 - 0.75 * street);
    if (kind < 3) { light += lit * street * (0.10 + 0.95 * smoothstep(0.38, 0.75, cloud.g)); }
  }
  c = c * light + view.sun_color * shine * 0.5 + own;

  // Mist lies low. How much of it is between here and the eye.
  let a = (world.y + v.y * dist) / material.roughness;
  let b = world.y / material.roughness;
  let gap = b - a;
  var mean = exp(-a);
  if (abs(gap) >= 1e-3) { mean = (exp(-a) - exp(-b)) / gap; }
  let mist = 1.0 - exp(-min(material.params.w * max(mean, 0.0) * dist, 20.0));
  c = mix(c, view.sky_horizon * (0.75 + 0.5 * cloud.g) + lit * 0.02 * street, mist);
  // Far away it all fades into the sky behind it, more brightly toward the moon.
  var haze = material.params.w * 0.16 * dist;
  haze = 1.0 - exp(-haze * sqrt(haze));
  let toward = max(dot(-v, view.to_sun), 0.0);
  let low = 1.0 - max(-v.y, 0.0);
  c = mix(c, mix(view.sky_top, view.sky_horizon, low * low * low) + view.sun_color * 0.05 * toward * toward * toward * toward, haze);

  let far = distance(world, view.lamp.xyz);
  let behind = inverseSqrt(view.lamp.w) - far;
  if (behind > 0.0 && view.lamp.w < 1e9) {
    // The lines a passing sound draws: where the side ends, unless it is too small to have an inside.
    if (line < 0.0) {
      let rim = (1.0 - abs(q)) / px;
      let wide = max(1.1, 0.035 / metre);
      line = (1.0 - smoothstep(wide * 0.5, wide * 1.6, min(rim.x, rim.y))) * (1.0 - smoothstep(0.18, 0.6, max(px.x, px.y)));
    }
    let since = min(behind, 300.0);
    let front = exp(-since * 0.55);
    let trail = exp(-since * 0.030);
    // Rings left standing where the sound went, closest together just behind it.
    var ring = 0.5 + 0.5 * cos(fract(far / 2.4) * 6.2832);
    ring = ring * ring * ring * (1.0 - smoothstep(0.3, 0.9, metre)) * exp(-since * 0.085);
    c *= 1.0 - 0.72 * trail * step(0.02, dot(view.lamp_color.rgb, vec3f(1.0)));
    c += view.lamp_color.rgb * (1.0 - 0.6 * mist) * (front * (0.30 + 0.35 * fine.g) + line * trail * 1.15 + ring * 0.20);
  }
  return c;
}

// Unpacks the tangent that a mesh for SHADE_FINE keeps in the last bits of its uvs.
fn tangent_of(normal: vec3f, uv: vec2f) -> vec4f {
  let last = fract(uv * 32768.0);
  // In ten bits, as WebGL stores it: where z is about 0, rounding decides which of two frames it is.
  let n = normalize(floor(normalize(normal) * 511.0 + 0.5) / 511.0);
  let s = select(-1.0, 1.0, n.z >= 0.0);
  let a = -1.0 / (s + n.z);
  let b = n.x * n.y * a;
  let turn = last.x * 6.2831853;
  return vec4f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x) * cos(turn) + vec3f(b, s + n.y * n.y * a, -n.y) * sin(turn), select(-1.0, 1.0, last.y < 0.5));
}

fn bright(n: vec3f, h: vec3f, lh: f32, a: f32) -> f32 {
  let nxh = cross(n, h);
  let nh = max(dot(n, h), 0.0);
  let d = a / (dot(nxh, nxh) + nh * nh * a * a);
  return min(d * d / (max(lh * lh, 0.1) * (a * 4.0 + 2.0)), 100.0);
}

fn fine(tint: vec3f, uv: vec2f, local: vec3f, world: vec3f, flat_n: vec3f, tangent: vec4f, v: vec3f) -> vec3f {
  var base = tint * textureSample(tex, tex_sampler, uv).rgb;
  let lean = textureSample(shape, tex_sampler, uv);
  let finish = textureSample(finish_tex, tex_sampler, uv).rgb;
  var slope = select(vec2f(0.0), (lean.ra * 255.0 - 128.0) / 127.0, textureDimensions(shape, 0).x > 1u);
  let open = finish.r;
  let metal = finish.b;

  // The grain that shows when it is held up to the eye, laid on from the side it faces most.
  let axis = abs(cross(dpdx(local), dpdy(local)));
  let q = select(select(local.xy, local.zy, axis.x > axis.z), local.xz, axis.y > max(axis.x, axis.z)) / material.params.z;
  let grain = pattern(q);
  let smear = pattern(q * 0.035 + 0.37).g - 0.5;
  slope += (grain.ba - 0.5) * material.params.w * mix(0.09, 0.04, metal);
  // Metal shows where it was touched. The rest is only a little uneven.
  var rough = finish.g * material.roughness + ((grain.g - 0.5) * 0.18 + smear * mix(0.10, 0.34, metal)) * material.params.w * finish.g;
  rough = clamp(rough, 0.10, 1.0);
  base *= 1.0 + (grain.g - 0.5) * 0.35 * material.params.w * (1.0 - metal);

  let t = normalize(tangent.xyz - flat_n * dot(flat_n, tangent.xyz));
  let b = cross(flat_n, t) * tangent.w;
  let n = normalize(t * slope.x + b * slope.y + flat_n * sqrt(max(1.0 - dot(slope, slope), 0.04)));

  // Widen the highlight where the normal turns quickly inside a pixel, or it shimmers in a headset.
  let dx = dpdx(n);
  let dy = dpdy(n);
  let turning = min(0.5 * (dot(dx, dx) + dot(dy, dy)), 0.18);
  let a = sqrt(min(rough * rough * rough * rough + turning, 1.0));
  rough = sqrt(a);

  let f0 = mix(vec3f(0.04), base, metal);
  let diffuse = base * (1.0 - metal);
  let nv = clamp(dot(n, v), 0.0, 1.0);
  let room = i32(material.params.y) - 1;
  let r = reflect(-v, n);
  var around = vec3f(ambient(real(n.y)));
  var mirror = mix(vec3f(sky(real(r.y), real(rough))), vec3f(ambient(real(r.y))), rough * rough);
  if (room >= 0) {
    around = look(room, world, n, 1.0);
    mirror = look(room, world, r, rough);
  }
  // Light goes round between bright surfaces, so they darken less.
  var c = diffuse * around * open / (1.0 - (1.0 - open) * diffuse * 0.8);
  // Karis's fit of the environment BRDF, and Lagarde's of how much of a mirror a hollow leaves open.
  let k = rough * vec4f(-1.0, -0.0275, -0.572, 0.022) + vec4f(1.0, 0.0425, 1.04, -0.04);
  let edge = min(k.x * k.x, exp2(-9.28 * nv)) * k.x + k.y;
  let shine = clamp(pow(nv + open, exp2(-14.0 * rough - 1.0)) - 1.0 + open, 0.0, 1.0);
  c += mirror * (f0 * (k.z - 1.04 * edge) + (k.w + 1.04 * edge)) * shine;

  // The sun, and the lamp that moves.
  let hollow = smoothstep(0.08, 0.5, open);
  var h = normalize(view.to_sun + v);
  c += (diffuse + f0 * bright(n, h, max(dot(view.to_sun, h), 0.0), a)) * view.sun_color * max(dot(n, view.to_sun), 0.0) * hollow;
  let to = view.lamp.xyz - world;
  let d2 = dot(to, to);
  if (d2 * view.lamp.w < 1.0) {
    var fall = 1.0 - d2 * view.lamp.w;
    fall = fall * fall / (d2 + 0.12);
    let l = to * inverseSqrt(d2 + 1e-6);
    h = normalize(l + v);
    c += (diffuse + f0 * bright(n, h, max(dot(l, h), 0.0), a)) * view.lamp_color.rgb * fall * max(dot(n, l), 0.0) * hollow;
  }
  return c;
}
`;
