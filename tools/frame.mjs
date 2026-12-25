// What a frame is made of, worked out from its draws, as tools/measure.mjs reads them from a page.
import {
  INST_POS, INST_ROT, INST_SCALE, INSTANCE_STRIDE, MATF_ADDITIVE, MATF_BLEND, MATF_CUT, MATF_MORPH, MATF_TUBE, MATF_TWO_SIDED, SHADE_GRID, SHADE_INLAY, SHADE_TEXT,
} from '../host/abi.js';

/** Whether what is behind it shows through. Lettering and grids always blend, whatever their flags say. */
export const blends = ({ shade, flags }) => (flags & (MATF_BLEND | MATF_ADDITIVE)) !== 0 || [SHADE_TEXT, SHADE_GRID, SHADE_INLAY].includes(shade);

/** Triangles of one draw, up to which a mesh of its own is hardly worth it. */
const SMALL = 600;

/**
 * Draws that could be one: small, solid, and in the same place in every look. A mesh whose pieces come and go at the
 * edge of the picture is still while none of those that stay has moved. `saved` is how many draws fewer it would be if
 * all of one material were joined.
 */
export function joinable(looks, shapes) {
  const pieces = looks.map((l) => new Map(l.draws.map((d) => {
    const each = new Set();
    for (let i = 0; i < d.instances.length; i += INSTANCE_STRIDE) each.add(d.instances.slice(i, i + INSTANCE_STRIDE).join());
    return [`${d.mesh} ${d.material}`, each];
  })));
  const by = new Map();
  for (const d of looks[0].draws) {
    const count = d.instances.length / INSTANCE_STRIDE;
    if (blends(d) || d.flags & (MATF_MORPH | MATF_CUT | MATF_TUBE) || !count || (count * shapes[d.mesh].count) / 3 > SMALL) continue;
    const mine = pieces[0].get(`${d.mesh} ${d.material}`);
    const still = pieces.every((p) => {
      const then = p.get(`${d.mesh} ${d.material}`);
      if (!then) return false;
      const same = [...mine].filter((piece) => then.has(piece)).length;
      return same === Math.min(mine.size, then.size);
    });
    if (still) by.set(d.material, [...(by.get(d.material) ?? []), d.mesh]);
  }
  const byMaterial = [...by].filter(([, meshes]) => meshes.length > 1).map(([material, meshes]) => ({ material, meshes })).sort((a, b) => b.meshes.length - a.meshes.length);
  const draws = byMaterial.reduce((n, j) => n + j.meshes.length, 0);
  return { byMaterial, draws, saved: draws - byMaterial.length };
}

/** How fine the picture is that areas are counted on. Good to about a hundredth of the picture. */
const SIDE = 160;
const NEAR = 0.02;

/**
 * How much of the picture see-through things cover, from one eye: `total` and by material, where 1 is the whole picture
 * once, and `most` is how many layers lie over each other at the worst place. What is behind something solid isn't
 * counted, because the GPU doesn't shade it either. Shapes that change on the GPU are taken as they are at rest.
 */
export function seeThrough({ draws, views }, shapes) {
  const depth = new Float32Array(SIDE * SIDE).fill(Infinity);
  const layers = new Uint16Array(SIDE * SIDE);
  const covered = new Map();
  for (const d of draws) if (!blends(d)) cover(d, shapes[d.mesh], views, (i, far) => { if (far < depth[i]) depth[i] = far; });
  for (const d of draws) {
    if (!blends(d)) continue;
    let n = 0;
    cover(d, shapes[d.mesh], views, (i, far) => { if (far <= depth[i]) { n++; layers[i]++; } });
    covered.set(d.material, (covered.get(d.material) ?? 0) + n / (SIDE * SIDE));
  }
  const byMaterial = [...covered].map(([material, share]) => ({ material, layers: share })).filter((l) => l.layers > 0).sort((a, b) => b.layers - a.layers);
  return { total: byMaterial.reduce((n, l) => n + l.layers, 0), most: layers.reduce((a, b) => Math.max(a, b), 0), byMaterial };
}

/** Calls `see(place, distance)` for every place of the picture that a triangle of a draw covers. */
function cover({ instances, flags }, { points, indices }, views, see) {
  const back = (flags & MATF_TWO_SIDED) !== 0;
  const eye = new Float32Array(points.length);
  for (let at = 0; at < instances.length; at += INSTANCE_STRIDE) {
    const [px, py, pz] = [0, 1, 2].map((i) => instances[at + INST_POS + i]);
    const [x, y, z, w] = [0, 1, 2, 3].map((i) => instances[at + INST_ROT + i]);
    const [sx, sy, sz] = [0, 1, 2].map((i) => instances[at + INST_SCALE + i]);
    for (let i = 0; i < points.length; i += 3) {
      const [a, b, c] = [points[i] * sx, points[i + 1] * sy, points[i + 2] * sz];
      const [tx, ty, tz] = [2 * (y * c - z * b), 2 * (z * a - x * c), 2 * (x * b - y * a)];
      const [gx, gy, gz] = [a + w * tx + y * tz - z * ty + px, b + w * ty + z * tx - x * tz + py, c + w * tz + x * ty - y * tx + pz];
      for (let r = 0; r < 3; r++) eye[i + r] = views[r] * gx + views[4 + r] * gy + views[8 + r] * gz + views[12 + r];
    }
    for (let i = 0; i < indices.length; i += 3) {
      const shape = clip([0, 1, 2].map((k) => [0, 1, 2].map((r) => eye[indices[i + k] * 3 + r])));
      for (let k = 2; k < shape.length; k++) fill([shape[0], shape[k - 1], shape[k]].map((p) => onScreen(p, views)), back, see);
    }
  }
}

/** The part of a triangle that is in front of the eye, as three or four corners. */
function clip(corners) {
  if (corners.every((p) => p[2] < -NEAR)) return corners;
  return corners.flatMap((p, i) => {
    const q = corners[(i + 1) % 3];
    const [a, b] = [-p[2] - NEAR, -q[2] - NEAR];
    const cut = a > 0 !== b > 0 ? [p.map((v, r) => v + ((q[r] - v) * a) / (a - b))] : [];
    return a > 0 ? [p, ...cut] : cut;
  });
}

const onScreen = ([x, y, z], views) => [
  ((views[16] * x + views[24] * z) / -z * 0.5 + 0.5) * SIDE,
  ((views[21] * y + views[25] * z) / -z * 0.5 + 0.5) * SIDE, -z,
];

function fill([a, b, c], back, see) {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  // Seen from behind, most materials aren't drawn.
  if (!area || (area < 0 && !back)) return;
  const range = (k) => [Math.max(0, Math.ceil(Math.min(a[k], b[k], c[k]) - 0.51)), Math.min(SIDE - 1, Math.floor(Math.max(a[k], b[k], c[k]) - 0.49))];
  const [[left, right], [low, high]] = [range(0), range(1)];
  for (let j = low; j <= high; j++) {
    for (let i = left; i <= right; i++) {
      // A little off the middle, so that no edge two triangles share runs through it and counts twice.
      const [x, y] = [i + 0.5013, j + 0.4979];
      const v = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area;
      const w = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
      // One over the distance is what is even across a triangle on the picture.
      if (v >= 0 && w >= 0 && v + w < 1) see(j * SIDE + i, 1 / ((1 - v - w) / a[2] + v / b[2] + w / c[2]));
    }
  }
}
