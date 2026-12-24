// WGSL for the shades from SHADE_STONE on, with the same formulas as host/gl/surfaces.js: change them
// together. Each shade is one function, and shaders.js calls the one its pipeline is for.

export const SURFACES = /* wgsl */ `
@group(1) @binding(3) var noise: texture_2d<f32>;
// The other pictures of SHADE_FINE: which way it leans, its finish, and the room around it.
@group(1) @binding(4) var shape: texture_2d<f32>;
@group(1) @binding(5) var finish_tex: texture_2d<f32>;
@group(1) @binding(6) var room_tex: texture_2d<f32>;

const WORN = 80u;
const STONE = 8u;
const WATER = 9u;
const BEAM = 10u;
const THIN = 11u;
const INLAY = 12u;
const FINE = 90u;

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
  var diffuse = base * (irradiance + view.lamp_color.rgb * spot.y) * (1.0 - wet * 0.53);
  var spec = (mirror + view.lamp_color.rgb * spot.x) * shine;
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

fn thin(tint: vec3f, local: vec3f, world: vec3f, param: f32, n: vec3f, v: vec3f) -> vec3f {
  let grain = pattern(flatten_out(local) / material.params.x + vec2f(0.37, 0.71) * param);
  let vein = 1.0 - smoothstep(0.0, 0.16, grain.r);
  let thick = material.params.y * (1.0 + material.params.z * (grain.g * 2.0 - 1.0 + vein));
  let left = pow(max(tint, vec3f(1e-3)), vec3f(max(thick, 0.0)));
  let room = i32(material.params.w) - 1;
  var behind = material.emissive;
  var front = mix(view.below.rgb, view.above.rgb, n.y * 0.5 + 0.5);
  if (room < 0) {
    behind += vec3f(sky(real(-v.y), 0.8));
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
