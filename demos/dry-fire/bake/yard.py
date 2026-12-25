# Films the ground outside: gravel, banks of earth, grass and trees, in the light of sky.py, from where the player
# stands. blender -b --factory-startup -P yard.py -- <folder> <shot>...   Each shot is one .npy of light and distance;
# yard_pack.py puts them together. What moves or stands in the lanes isn't in the picture, but its shadow is.
import math
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import land
import sky
from land import fbm, smooth

out, *shots = sys.argv[sys.argv.index('--') + 1:]
out = Path(out)
rng = np.random.default_rng(5)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
FINE = '--rough' not in shots
shots = [s for s in shots if s != '--rough']


def there(p):
    """The game's axes to Blender's."""
    p = np.asarray(p, float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def mesh(name, at, faces, material, colour=None, smooth_=False, camera=True):
    """`faces` all have the same number of corners. `at` is in the game's axes."""
    m = bpy.data.meshes.new(name)
    n, k = faces.shape
    m.vertices.add(len(at))
    m.vertices.foreach_set('co', there(at).astype(np.float32).ravel())
    m.loops.add(n * k)
    m.loops.foreach_set('vertex_index', faces.astype(np.int32).ravel())
    m.polygons.add(n)
    m.polygons.foreach_set('loop_start', np.arange(0, n * k, k, dtype=np.int32))
    if smooth_:
        m.polygons.foreach_set('use_smooth', np.ones(n, bool))
    if colour is not None:
        a = m.attributes.new('hue', 'FLOAT_COLOR', 'POINT')
        a.data.foreach_set('color', np.c_[colour, np.ones(len(colour))].astype(np.float32).ravel())
    m.update(calc_edges=True)
    m.materials.append(material)
    o = bpy.data.objects.new(name, m)
    scene.collection.objects.link(o)
    o.visible_camera = camera
    return o


# ── What things are made of ────────────────────────────────────────────────────────────────────

def stuff(name, through=0.0, bump=0.0, grain=0.0, rough=1.0, hue=None, random=0.0):
    """Coloured by the mesh. `through` is how much light comes out on the other side, as in a leaf."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    end = t.nodes.new('ShaderNodeOutputMaterial')
    if hue is None:
        c = t.nodes.new('ShaderNodeAttribute')
        c.attribute_name = 'hue'
        colour = c.outputs['Color']
    else:
        c = t.nodes.new('ShaderNodeRGB')
        c.outputs[0].default_value = (*hue, 1)
        colour = c.outputs[0]
    place = t.nodes.new('ShaderNodeNewGeometry')
    if grain:
        n = t.nodes.new('ShaderNodeTexNoise')
        n.inputs['Scale'].default_value = 55
        n.inputs['Detail'].default_value = 6
        n.inputs['Roughness'].default_value = 0.75
        t.links.new(place.outputs['Position'], n.inputs['Vector'])
        k = t.nodes.new('ShaderNodeMapRange')
        k.inputs['From Min'].default_value, k.inputs['From Max'].default_value = 0.3, 0.7
        k.inputs['To Min'].default_value, k.inputs['To Max'].default_value = 1 - grain, 1 + grain
        t.links.new(n.outputs['Fac'], k.inputs['Value'])
        times = t.nodes.new('ShaderNodeVectorMath')
        times.operation = 'SCALE'
        t.links.new(colour, times.inputs[0])
        t.links.new(k.outputs[0], times.inputs['Scale'])
        colour = times.outputs[0]
    if random:
        i = t.nodes.new('ShaderNodeObjectInfo')
        k = t.nodes.new('ShaderNodeMapRange')
        k.inputs['To Min'].default_value, k.inputs['To Max'].default_value = 1 - random, 1 + random
        t.links.new(i.outputs['Random'], k.inputs['Value'])
        times = t.nodes.new('ShaderNodeVectorMath')
        times.operation = 'SCALE'
        t.links.new(colour, times.inputs[0])
        t.links.new(k.outputs[0], times.inputs['Scale'])
        colour = times.outputs[0]
    flat = t.nodes.new('ShaderNodeBsdfDiffuse')
    t.links.new(colour, flat.inputs['Color'])
    if bump:
        b = t.nodes.new('ShaderNodeBump')
        b.inputs['Distance'].default_value = bump
        n = t.nodes.new('ShaderNodeTexNoise')
        n.inputs['Scale'].default_value = 38
        n.inputs['Detail'].default_value = 8
        n.inputs['Roughness'].default_value = 0.7
        t.links.new(place.outputs['Position'], n.inputs['Vector'])
        t.links.new(n.outputs['Fac'], b.inputs['Height'])
        t.links.new(b.outputs[0], flat.inputs['Normal'])
    last = flat
    if through:
        lit = t.nodes.new('ShaderNodeBsdfTranslucent')
        t.links.new(colour, lit.inputs['Color'])
        both = t.nodes.new('ShaderNodeMixShader')
        both.inputs[0].default_value = through
        t.links.new(flat.outputs[0], both.inputs[1])
        t.links.new(lit.outputs[0], both.inputs[2])
        last = both
    t.links.new(last.outputs[0], end.inputs['Surface'])
    return m


SOIL = stuff('soil', bump=0.026, grain=0.38)
STONE = stuff('stone', grain=0.2)
BLADE = stuff('blade', through=0.45)
LEAF = stuff('leaf', through=0.42, random=0.22)
BARK = stuff('bark', hue=(0.10, 0.078, 0.058))
DARK = stuff('dark', hue=(0.05, 0.05, 0.05))

# ── Ground ─────────────────────────────────────────────────────────────────────────────────────


def bare(x, z):
    """Where a bank is naked earth: fresh slides, and the faces that are shot at."""
    a, b, c = land.heaps(x, z)
    up = np.maximum(np.maximum(a / 4.6, b / 2.4), c / 2.0)
    shot = (a > 0.02) * smooth(5.5, 3.0, np.abs(x)) * smooth(0.85, 0.55, a / 4.6)
    slid = smooth(-0.05, 0.25, fbm(x * 0.35 + 9, z * 0.35 + 4, 4) + 0.35 * (up - 0.5))
    return np.clip(np.maximum(slid * 0.95, shot), 0, 1), up


def hue(x, z, y):
    grit = land.gravel(x, z)
    b, up = bare(x, z)
    k1, k2, k3 = fbm(x * 0.23, z * 0.23, 4), fbm(x * 1.3 + 7, z * 1.3, 4), fbm(x * 6, z * 6 + 3, 3)
    c = lambda *v: np.array(v)[None, :]
    m = lambda a, b, t: a + (b - a) * t[:, None]
    stones = m(c(0.33, 0.285, 0.23), c(0.44, 0.40, 0.345), smooth(-0.5, 0.6, k2 + 0.5 * k3))
    # Damp hollows, and two paths that boots and barrows have packed.
    path = np.exp(-((np.abs(x - 0.55) - 0.75) / 0.34) ** 2) * smooth(-4, -7, z)
    stones = stones * (1 - 0.30 * smooth(0.1, 0.7, k1))[:, None] * (1 + 0.16 * path)[:, None]
    turf = m(c(0.105, 0.088, 0.045), c(0.15, 0.115, 0.062), smooth(-0.6, 0.6, k2))
    clay = m(c(0.30, 0.185, 0.095), c(0.47, 0.32, 0.18), smooth(-0.6, 0.6, k2 * 0.8 + k3 * 0.4 + 0.3 * k1))
    # Layers of what was tipped, one load on another.
    clay = clay * (0.80 + 0.28 * noise_band(x, z, y))[:, None]
    heaped = smooth(0.01, 0.10, up)
    out = m(turf, stones, grit)
    return m(out, m(turf * 1.15, clay, 0.25 + 0.75 * b), heaped)


def noise_band(x, z, y):
    return smooth(-0.5, 0.5, fbm(y * 2.2 + 0.5 * fbm(x * 0.4, z * 0.4, 2), x * 0.12 + z * 0.12, 3))


def ground(name, xs, zs, camera=True, flat=False):
    x, z = np.meshgrid(xs, zs)
    x, z = x.ravel(), z.ravel()
    y = land.height(x, z)
    if flat:
        y = np.minimum(y, land.GROUND + 0.05)
    grit = land.gravel(x, z)
    # Pebbles that are too many to make one by one.
    y = y + grit * 0.004 * fbm(x * 19, z * 19, 2)
    n, m = len(xs), len(zs)
    i = (np.arange(m - 1)[:, None] * n + np.arange(n - 1)).ravel()
    # Blender's y is -z, so this order faces up.
    f = np.c_[i, i + n, i + n + 1, i + 1]
    return mesh(name, np.c_[x, y, z], f, SOIL, hue(x, z, y), smooth_=True, camera=camera)


step = 0.05 if FINE else 0.12
near = np.r_[np.arange(-3.6, -13.0, -step * 0.6), np.arange(-13.0, -30, -step), np.arange(-30, -63, -step * 1.6)][::-1]
core = ground('core', np.arange(-15.5, 15.51, step), near)
yard = ground('yard', np.arange(-15.5, 11.5, step), np.arange(-3.6 - step, 10.5, step))
rest = []
for x0, x1, z0, z1, s in [(-96, -15.45, -96, 45, 0.45), (15.45, 96, -96, 45, 0.45), (-15.5, 15.5, -96, -62.9, 0.45), (-15.5, 15.5, 10.3, 45, 0.45), (11.4, 15.5, -3.7, 10.4, 0.3)]:
    rest.append(ground('field', np.arange(x0, x1 + s, s), np.arange(z0, z1 + s, s)))

# ── Stones ─────────────────────────────────────────────────────────────────────────────────────


def stones(n, x0, x1, z0, z1, small, big, keep, name='stones'):
    x, z = rng.uniform(x0, x1, n), rng.uniform(z0, z1, n)
    on = keep(x, z) > rng.random(n)
    x, z = x[on], z[on]
    n = len(x)
    size = small + (big - small) * rng.random(n) ** 5
    # A lump of three rings, each corner pushed about.
    turn = np.arange(6) * math.tau / 6
    base = np.concatenate([np.c_[np.cos(turn) * w, np.full(6, y), np.sin(turn) * w] for y, w in ((-0.6, 0.8), (0.0, 1.0), (0.5, 0.55))])
    faces = np.array([[r * 6 + k, r * 6 + 6 + k, r * 6 + 6 + (k + 1) % 6, r * 6 + (k + 1) % 6] for r in range(2) for k in range(6)] + [[12, 17, 16, 15], [12, 15, 14, 13]])
    p = base[None] * (0.80 + 0.40 * rng.random((n, 18, 3))) * (size[:, None] * (0.55 + 0.75 * rng.random((n, 3))))[:, None, :] * 0.5
    a = rng.random(n) * 6.283
    ca, sa = np.cos(a)[:, None], np.sin(a)[:, None]
    p = np.stack([p[..., 0] * ca - p[..., 2] * sa, p[..., 1], p[..., 0] * sa + p[..., 2] * ca], -1)
    at = np.stack([x, land.height(x, z) + size * 0.12, z], -1)
    f = (faces[None] + np.arange(n)[:, None, None] * 18).reshape(-1, 4)
    tone = (0.55 + 0.65 * rng.random(n) ** 1.5)[:, None] * np.array([0.40, 0.365, 0.32]) * (1 + 0.03 * rng.normal(size=(n, 3)))
    if name == 'clods':
        tone = (0.7 + 0.5 * rng.random(n))[:, None] * np.array([0.36, 0.235, 0.125])
    return mesh(name, (p + at[:, None]).reshape(-1, 3), f, STONE, np.repeat(np.clip(tone, 0.02, 0.8), 18, 0))


dense = 1.0 if FINE else 0.25
# Swept together by rain and wheels: thick here, nearly none there.
grit = lambda x, z: land.gravel(x, z) * (0.10 + 0.90 * smooth(-0.35, 0.75, fbm(x * 0.9 + 60, z * 0.9, 4)))
stones(int(200000 * dense), -4.5, 6, -12, -1.9, 0.007, 0.036, grit)
stones(int(110000 * dense), -4.5, 6, -30, -12, 0.018, 0.06, grit)
stones(int(50000 * dense), -4.5, 6, -55, -30, 0.03, 0.09, grit)
stones(int(190000 * dense), -14, -4, -5, 8, 0.007, 0.04, grit)
stones(int(40000 * dense), 5, 11, -5, 4, 0.012, 0.05, grit)
stones(int(45000 * dense), -15, 15, -62, -3, 0.025, 0.13, lambda x, z: (bare(x, z)[1] > 0.02) * (0.25 + 0.75 * bare(x, z)[0]) * 0.9, name='clods')

# ── Grass ──────────────────────────────────────────────────────────────────────────────────────


def grass(name, n, x0, x1, z0, z1, tall, wide, keep, blades=9, dry=0.35, spread=0.05):
    """Tufts of bent blades, each of three pieces."""
    x, z = rng.uniform(x0, x1, n), rng.uniform(z0, z1, n)
    k = keep(x, z)
    on = k > rng.random(n)
    x, z, k = x[on], z[on], k[on]
    n = len(x)
    y = land.height(x, z)
    q = n * blades
    r = lambda: rng.random(q)
    rep = lambda v: np.repeat(v, blades)
    clump = 0.55 + 0.75 * smooth(-0.5, 0.7, fbm(x * 0.8, z * 0.8, 3))
    h = tall * rep(clump * (0.7 + 0.6 * rng.random(n))) * (0.55 + 0.6 * r())
    a, lean = r() * 6.283, 0.12 + 0.75 * r() ** 1.5
    foot = np.stack([rep(x) + spread * rng.normal(size=q), rep(y) - 0.01, rep(z) + spread * rng.normal(size=q)], -1)
    # The evening wind bends them all a little the same way.
    bow = np.stack([np.cos(a) * lean + 0.10, np.zeros(q), np.sin(a) * lean + 0.03], -1) * h[:, None]
    side = np.stack([-np.sin(a), np.zeros(q), np.cos(a)], -1) * (wide * (0.6 + 0.8 * r()))[:, None]
    up = np.array([0, 1.0, 0])
    rows = [(0.0, 0.0, 1.0), (0.45, 0.22, 0.85), (0.80, 0.60, 0.5), (1.0, 1.0, 0.06)]
    p = []
    for t, b, w in rows:
        mid = foot + bow * b + up * (h * t * (1 - 0.25 * lean * t))[:, None]
        p += [mid - side * w, mid + side * w]
    p = np.stack(p, 1).reshape(-1, 3)
    f = np.array([[0, 1, 3, 2], [2, 3, 5, 4], [4, 5, 7, 6]])
    f = (f[None] + np.arange(q)[:, None, None] * 8).reshape(-1, 4)
    old = smooth(0.35, 0.65, dry + 0.35 * rep(fbm(x * 0.35 + 3, z * 0.35, 3)) + 0.28 * rng.normal(size=q))
    tone = np.array([0.125, 0.170, 0.040]) * (1 - old[:, None]) + np.array([0.42, 0.315, 0.135]) * old[:, None]
    tone = tone * (0.7 + 0.6 * r())[:, None]
    # Paler and dryer towards the tip.
    tone = (tone[:, None, :] * np.array([0.55, 0.55, 0.85, 0.85, 1.05, 1.05, 1.2, 1.2])[None, :, None]).reshape(-1, 3)
    return mesh(name, p, f, BLADE, np.clip(tone, 0, 0.8))


def turf(x, z):
    """Thin where gravel begins, and on bare earth."""
    b, up = bare(x, z)
    ragged = fbm(x * 1.7, z * 1.7, 3)
    return np.clip(1 - land.gravel(x, z) * (1.02 - 0.05 * (ragged > 0.75)), 0, 1) * np.clip(1 - smooth(0.02, 0.12, up) * b * 0.98, 0, 1)


weeds = lambda x, z: turf(x, z) * smooth(0.15, 0.55, fbm(x * 0.45 + 20, z * 0.45 + 8, 3) + 0.35 * smooth(0.03, 0.15, bare(x, z)[1]) * smooth(0.5, 0.2, bare(x, z)[1]))
grass('near', int(150000 * dense), -15.5, 15.5, -16, 9, 0.10, 0.0030, turf, blades=9)
grass('mid', int(150000 * dense), -15.5, 15.5, -36, -16, 0.13, 0.0055, turf, blades=8)
grass('back', int(110000 * dense), -15.5, 15.5, -64, -36, 0.17, 0.010, turf, blades=7)
grass('weeds', int(26000 * dense), -15.5, 15.5, -62, -4, 0.36, 0.0055, weeds, blades=12, dry=0.62, spread=0.07)
beyond = lambda x, z: 1.0 * ((np.abs(x) > 15.3) | (z < -62.8))
grass('meadow', int(330000 * dense), -62, 62, -75, 25, 0.24, 0.016, beyond, blades=6, dry=0.42, spread=0.12)
grass('far meadow', int(200000 * dense), -96, 96, -96, 45, 0.40, 0.05, lambda x, z: 1.0 * (np.maximum(np.abs(x) / 62, np.abs(z + 25) / 50) > 0.95), blades=5, dry=0.45, spread=0.3)

# ── Trees ──────────────────────────────────────────────────────────────────────────────────────


def tree(seed, high, kind):
    """Wood that forks and leaves at its ends. Returns the two meshes' data."""
    r = np.random.default_rng(seed)
    rods, ends = [], []

    def limb(at, way, long, thick, level):
        parts = 5 if level == 0 else 4
        for i in range(parts):
            a = at
            way = way + r.normal(size=3) * (0.05 if level == 0 else 0.17) + np.array([0, 0.05 if kind != 'pine' else 0.0, 0]) * (level > 0)
            way /= np.linalg.norm(way)
            at = at + way * long / parts
            t0, t1 = thick * (1 - i / parts * 0.75), thick * (1 - (i + 1) / parts * 0.75)
            rods.append((a, at, t0, t1))
            grown = (i + 1) / parts
            if level < 2 and (level > 0 or grown > (0.30 if kind == 'oak' else 0.12)):
                for _ in range({'oak': (4, 2), 'poplar': (5, 2), 'pine': (8, 3), 'bush': (4, 2)}[kind][level]):
                    side = r.normal(size=3)
                    side -= way * (side @ way)
                    side /= np.linalg.norm(side)
                    out, much = {'oak': (0.95, 0.66), 'poplar': (0.30, 0.24), 'pine': (1.6, 0.42 * (1.25 - grown)), 'bush': (0.9, 0.55)}[kind]
                    if level > 0:
                        out, much = 0.8, 0.46
                    if kind == 'pine' and level == 0:
                        side[1] = -0.12
                    w = way * (1 - 0.35 * out) + side * out
                    limb(a + (at - a) * r.random(), w / np.linalg.norm(w), long * much * (0.7 + 0.5 * r.random()), t1 * 0.55, level + 1)
            if level >= 1 and i > 0 and r.random() < 0.6:
                ends.append(at)
        ends.append(at)

    limb(np.zeros(3), np.array([0, 1.0, 0]), high * {'oak': 0.60, 'poplar': 0.86, 'pine': 0.88, 'bush': 0.6}[kind], high * 0.022, 0)
    p, f = [], []
    ring = np.array([[math.cos(k * 2.0944), math.sin(k * 2.0944)] for k in range(3)])
    for a, b, t0, t1 in rods:
        w = (b - a) / max(np.linalg.norm(b - a), 1e-6)
        s = np.cross(w, [0.31, 0.2, 0.93])
        s /= np.linalg.norm(s)
        q = np.cross(w, s)
        i = len(p) * 6
        p.append(np.concatenate([a + (ring[:, :1] * s + ring[:, 1:] * q) * t0, b + (ring[:, :1] * s + ring[:, 1:] * q) * t1]))
        f += [[i + k, i + (k + 1) % 3, i + 3 + (k + 1) % 3, i + 3 + k] for k in range(3)]
    ends = np.array(ends)
    many = {'oak': 60000, 'poplar': 30000, 'pine': 40000, 'bush': 14000}[kind]
    leaf = {'oak': 0.058, 'poplar': 0.052, 'pine': 0.066, 'bush': 0.045}[kind]
    # Leaves hang in pads round the ends of the boughs, some full and some thin, with sky between them.
    full = r.random(len(ends)) ** 1.3 + 0.12
    mine = r.choice(len(ends), size=many, p=full / full.sum())
    pad = high * {'oak': 0.046, 'poplar': 0.030, 'pine': 0.026, 'bush': 0.075}[kind] * (0.6 + 0.8 * r.random(len(ends)))
    ball = r.normal(size=(many, 3))
    ball /= np.linalg.norm(ball, axis=1)[:, None]
    ball *= (r.random(many) ** 0.5)[:, None] * np.array([1.35, 0.72 if kind != 'poplar' else 1.5, 1.35])
    at = ends[mine] + ball * pad[mine][:, None]
    at[:, 1] = np.maximum(at[:, 1], 0.05)
    s = r.normal(size=(many, 3))
    s /= np.linalg.norm(s, axis=1)[:, None]
    t = np.cross(s, r.normal(size=(many, 3)))
    t /= np.linalg.norm(t, axis=1)[:, None]
    size = leaf * (0.6 + 0.8 * r.random(many))[:, None] * (high / 9) ** 0.5
    long = 1.5 if kind != 'pine' else 2.6
    v = np.stack([at - s * size * long, at + t * size * 0.8, at + s * size * long, at - t * size * 0.8], 1).reshape(-1, 3)
    base = {'oak': (0.085, 0.115, 0.026), 'poplar': (0.13, 0.145, 0.034), 'pine': (0.035, 0.060, 0.026), 'bush': (0.095, 0.115, 0.032)}[kind]
    tone = np.array(base) * (0.75 + 0.5 * r.random(len(ends)))[mine][:, None] * (0.7 + 0.6 * r.random((many, 1))) * (1 + 0.12 * r.normal(size=(many, 3)))
    # A few boughs have turned already.
    turned = (r.random(len(ends)) < (0.16 if kind != 'pine' else 0.0))[mine] & (r.random(many) < 0.6)
    tone[turned] = np.array([0.24, 0.155, 0.035]) * (0.7 + 0.5 * r.random((turned.sum(), 1)))
    return (np.concatenate(p), np.array(f)), (v, np.arange(many * 4).reshape(-1, 4), np.clip(np.repeat(tone, 4, 0), 0, 1))


SORTS = [('oak', 10), ('oak', 8), ('oak', 12), ('poplar', 14), ('poplar', 11), ('pine', 13), ('pine', 10), ('bush', 2.4), ('bush', 1.6)]
kinds, HIGH = [], []
for i, (kind, high) in enumerate(SORTS):
    (p, f), (v, g, tone) = tree(100 + i, high, kind)
    wood = mesh(f'wood{i}', p, f, BARK)
    leaves = mesh(f'leaves{i}', v, g, LEAF, tone)
    for o in (wood, leaves):
        scene.collection.objects.unlink(o)
    kinds.append((kind, wood.data, leaves.data))
    HIGH.append(max(v.co.z for v in leaves.data.vertices) - 1.6)
trees = []


def plant(which, x, z, size, camera=True):
    y = float(land.height(np.array([x]), np.array([z]))[0]) - 0.05
    # None is higher than the strip of picture it is in.
    size = min(size, math.tan(math.radians(13.2)) * math.hypot(x, z) / HIGH[which])
    turn = rng.random() * 6.283
    for data in kinds[which][1:]:
        o = bpy.data.objects.new('tree', data)
        o.location = (x, -z, y)
        o.rotation_euler = (0, 0, turn)
        o.scale = (size * (0.9 + 0.2 * rng.random()),) * 2 + (size,)
        scene.collection.objects.link(o)
        trees.append(o)


SUNNY = math.degrees(math.atan2(land.SUN[0], -land.SUN[2]))
off = lambda a, b: abs((a - b + 180) % 360 - 180)
# Woods round the field, two and three deep, thinner where the sun comes in and with gaps to the hills.
for a in np.arange(-180, 180, 1.55):
    gap = float(fbm(np.array([a * 0.045 + 9]), np.array([4.0]), 2)[0])
    for deep in range(3):
        if rng.random() < 0.18 + (0.55 if gap < -0.35 else 0) + 0.25 * (deep == 0):
            continue
        b = a + rng.uniform(-0.8, 0.8)
        d = 72 + 9 * deep + 9 * gap + rng.uniform(-3, 3)
        near_sun = off(b, SUNNY) < 16
        pick = rng.random()
        which = int(rng.integers(7, 9)) if near_sun and pick < 0.5 else 5 + int(pick * 20) % 2 if pick < 0.20 else 3 + int(pick * 20) % 2 if pick < 0.34 else int(rng.integers(0, 3))
        plant(which, d * math.sin(math.radians(b)), -d * math.cos(math.radians(b)), rng.uniform(0.65, 1.05) * (0.62 if near_sun else 1) * (1.5 if which > 6 else 1))
    if rng.random() < 0.55:
        d = rng.uniform(60, 70)
        plant(int(rng.integers(7, 9)), d * math.sin(math.radians(a)), -d * math.cos(math.radians(a)), rng.uniform(0.8, 1.6))
# A row behind the bank on the left, whose shadows lie across the lanes.
for z, which in ((-22, 1), (-29, 3), (-35, 0), (-44, 4), (-50, 2), (-57, 1)):
    plant(which, -19.5 + rng.uniform(-3, 2), z + rng.uniform(-1.2, 1.2), rng.uniform(0.62, 0.9))
for x, z, w, s in [(17, -30, 1, 0.8), (19.5, -41, 0, 0.75), (16.5, -52, 3, 0.7), (21, -22, 7, 1.4), (15.5, -63, 2, 0.8), (3, -68, 0, 0.8), (-7, -69, 5, 0.9), (-13, -65, 1, 0.8), (9, -66, 4, 0.8),
                   (-27, 4, 7, 1.2), (-30, 9, 8, 1.7), (-24, 16, 1, 0.8), (-34, -2, 8, 1.3), (-31, -14, 7, 1.2)]:
    plant(w, x, z, s)

# ── What stands in the range, which only throws its shadow here ────────────────────────────────

boxes = []
box = lambda x, y, z, w, h, d: boxes.append((x, y, z, w, h, d))
for far in (5, 10, 15, 25, 50):
    for x in (-3.3, 4.7):
        box(x, 0.41, -far, 0.10, 1.07, 0.10)
box(2.3, 0.84, -6.8, 3.2, 0.045, 0.44)
for x in (1.1, 3.5):
    for z in (-6.94, -6.66):
        box(x, 0.36, z, 0.10, 0.96, 0.08)
box(0, 2.32, -28.75, 0.022, 0.034, 49)
for far in (7.5, 20, 36, 52):
    for s in (-0.9, 0.9):
        box(s, 1.1, -far, 0.05, 2.5, 0.05)
    box(0, 2.37, -far, 1.85, 0.05, 0.05)
box(-2.55, 0.94, -12, 2.0, 0.05, 0.09)
for s in (-0.85, 0.85):
    box(-2.55 + s, 0.40, -12, 0.06, 1.05, 0.06)
for x in (-1.97, -1.13):
    box(x, 0.72, -8.02, 0.05, 1.7, 0.05)
# The hall: its roof, its right and back walls, the left one round the door, the sill and the posts.
box(0, 3.4, 1.4, 8.9, 0.2, 8.2)
box(4.3, 1.6, 1.65, 0.22, 3.4, 7.1)
box(0, 1.6, 5.3, 8.6, 3.4, 0.22)
box(-4.3, 1.6, -1.62, 0.22, 3.4, 0.55)
box(-4.3, 1.6, 4.05, 0.22, 3.4, 2.3)
box(-4.3, 2.95, 0.8, 0.22, 0.8, 4.3)
box(0, 0.27, -1.83, 8.4, 0.80, 0.16)
for x in (-2.45, 2.45):
    box(x, 1.9, -1.83, 0.14, 2.6, 0.14)
cube = np.array([[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]) * 0.5
sides = np.array([[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]])
b = np.array(boxes)
mesh('stands', (cube[None] * b[:, None, 3:] + b[:, None, :3]).reshape(-1, 3), (sides[None] + np.arange(len(b))[:, None, None] * 8).reshape(-1, 4), DARK, camera=False)

# ── Light ──────────────────────────────────────────────────────────────────────────────────────

world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
t = world.node_tree
W, H = 1024, 512
# Blender's picture of the world has +X in its middle and goes round to the right.
round_ = (np.arange(W) + 0.5) / W * 360 - 90
# Not the sun itself, which is a lamp of its own.
picture = sky.light(sky.paint(round_, (np.arange(H) + 0.5) / H * 180 - 90, disc=False))
picture[:H // 2] = (0.10, 0.075, 0.045)
image = bpy.data.images.new('sky', W, H, float_buffer=True)
image.colorspace_settings.name = 'Non-Color'
image.pixels.foreach_set(np.concatenate([picture, np.ones((H, W, 1))], -1).astype(np.float32).ravel())
node = t.nodes.new('ShaderNodeTexEnvironment')
node.image = image
t.links.new(node.outputs[0], next(n for n in t.nodes if n.type == 'BACKGROUND').inputs[0])
lamp = bpy.data.lights.new('sun', 'SUN')
lamp.angle = math.radians(1.1)
# As in the hall: 3.9, 2.35 and 1.12 on a surface that looks straight at it.
lamp.energy = math.pi * 3.9
lamp.color = (1.0, 0.60, 0.287)
o = bpy.data.objects.new('sun', lamp)
from mathutils import Vector
o.rotation_euler = Vector(there(land.SUN)).to_track_quat('Z', 'Y').to_euler()
scene.collection.objects.link(o)

# ── The camera ─────────────────────────────────────────────────────────────────────────────────

scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for device in prefs.devices:
    device.use = device.type == 'METAL'
scene.cycles.device = 'GPU'
scene.cycles.max_bounces = 5
scene.cycles.diffuse_bounces = 3
scene.cycles.transmission_bounces = 3
scene.cycles.caustics_reflective = scene.cycles.caustics_refractive = False
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.02
scene.cycles.sample_clamp_indirect = 6
scene.cycles.use_denoising = True
scene.cycles.denoiser = 'OPENIMAGEDENOISE'
scene.render.film_transparent = True
scene.cycles.filter_width = 1.1
scene.view_settings.view_transform = 'Raw'
view = scene.view_layers[0]
view.use_pass_z = True
view.cycles.denoising_store_passes = False
cam = bpy.data.cameras.new('eye')
cam.type = 'PANO'
cam.clip_end = 1000
cam.clip_start = 0.02
eye = bpy.data.objects.new('eye', cam)
eye.location = there(land.EYE)
scene.collection.objects.link(eye)
scene.camera = eye
where = cam if hasattr(cam, 'panorama_type') else cam.cycles
where.panorama_type = 'EQUIRECTANGULAR'

# name: degrees round, degrees up, dots a degree, and what the camera sees.
SHOTS = {
    'ground1': ((-62, 0), (-10, 5), (33, 45), 'land'), 'ground2': ((0, 62), (-10, 5), (33, 45), 'land'),
    'ground3': ((-62, 62), (-42, -10), (33, 24), 'land'),
    'far': ((-62, 62), (-2, 14), (33, 34), 'trees'),
    'side1': ((-160, -62), (-10, 14), (27, 34), 'all'), 'side2': ((-160, -62), (-42, -10), (27, 20), 'all'),
    'side3': ((62, 115), (-42, 14), (27, 22), 'all'),
    'look': ((-45, -5), (-3, 10), (33, 33), 'trees'),
    'try': ((-62, 62), (-30, 12), (12, 12), 'all'),
}
for name in shots:
    (a, b), (low, high), (rx, ry), sees = SHOTS[name]
    middle = math.radians((a + b) / 2)
    eye.rotation_euler = (math.pi / 2, 0, -middle)
    half = math.radians((b - a) / 2)
    where.longitude_min, where.longitude_max = -half, half
    where.latitude_min, where.latitude_max = math.radians(low), math.radians(high)
    scene.render.resolution_x, scene.render.resolution_y = int((b - a) * rx), int((high - low) * ry)
    scene.cycles.samples = 48 if name in ('try', 'look') or not FINE else 320
    for t in trees:
        t.visible_camera = sees != 'land'
    core.visible_camera = sees != 'trees'
    for n in ('stones', 'clods', 'near', 'mid', 'back', 'weeds'):
        for o in bpy.data.objects:
            if o.name.startswith(n):
                o.visible_camera = sees != 'trees'
    file = out / f'{name}.exr'
    scene.render.image_settings.media_type = 'MULTI_LAYER_IMAGE'
    scene.render.image_settings.file_format = 'OPEN_EXR_MULTILAYER'
    # All in one part, which is simple to read.
    scene.render.image_settings.use_exr_interleave = True
    scene.render.image_settings.color_depth = '16'
    scene.render.image_settings.exr_codec = 'ZIP'
    scene.render.filepath = str(file)
    bpy.ops.render.render(write_still=True)
    print('SHOT', name, scene.render.resolution_x, scene.render.resolution_y, flush=True)
