# Puts together what yard.py filmed: haze over the distance, the sky behind the trees, the white lines, and all of it in
# one picture; and the plain ground that the picture is thrown on from where the player stands.
# python3 yard_pack.py <folder with the .exr files> <demos/dry-fire>
import json
import struct
import sys
from pathlib import Path

import numpy as np
sys.path.append(__import__("os").path.expanduser("~/Library/Python/3.9/lib/python/site-packages"))
from PIL import Image

import exr
import land
import sky
from land import PARTS, WIDE, HIGH, fbm, smooth

shots, out = Path(sys.argv[1]), Path(sys.argv[2])
# The picture holds light up to this, and the game's material gives it back.
MOST = 4.0


def film(path):
    """Colour, cover and distance."""
    a = exr.read(path)
    pick = lambda s: next(v for n, v in a.items() if n.endswith(s))
    return np.stack([pick('Combined.R'), pick('Combined.G'), pick('Combined.B'), pick('Combined.A'), np.minimum(pick('Depth.Z'), 400)], -1).astype(np.float64)


def sample(a, x, y):
    """Between the dots, smoothly. `x` is a row of places and `y` a column."""
    x, y = np.clip(x - 0.5, 0, a.shape[1] - 1.001), np.clip(y - 0.5, 0, a.shape[0] - 1.001)
    i, j = x.astype(int), y.astype(int)
    f, g = (x - i)[None, :, None], (y - j)[:, None, None]
    r = lambda k: a[k][:, i] * (1 - f) + a[k][:, i + 1] * f
    return r(j) * (1 - g) + r(j + 1) * g


def shot(name, round_, up, span):
    a = film(shots / f'{name}.exr')
    (x0, x1), (low, high) = span
    return sample(a, (round_ - x0) / (x1 - x0) * a.shape[1], (high - up) / (high - low) * a.shape[0])


def merge(top, bottom, up):
    """Two films of the same thing that meet 10 degrees down."""
    return np.where(up[:, None, None] > -10, top, bottom)


def part_rows(name):
    a, b = PARTS[name]['rows']
    return land.fall(PARTS[name], (np.arange(b - a) + 0.5) / (b - a))


def misty(a, round_):
    """Colour without its cover, and paler with every metre of air before it."""
    lit = a[..., :3] / np.maximum(a[..., 3:4], 0.02)
    far = a[..., 4] / np.maximum(a[..., 3], 0.02)
    fill = 1 - np.exp(-(np.minimum(far, 200) / 250) ** 1.15)
    return lit * (1 - fill[..., None]) + sky.light(sky.haze(round_))[None] * fill[..., None]


def lines(lit, round_, up):
    """White lines across the lanes, worn by boots: only what lies on the flat."""
    d = sky.directions(round_, up)
    y = np.minimum(d[..., 1], -1e-3)
    far = (land.GROUND - land.EYE[1]) / y
    x, z = d[..., 0] * far, d[..., 2] * far
    much = np.zeros(x.shape)
    for at in (5, 10, 15, 25, 50):
        # Wider than a dot, or the far ones would crawl.
        soft = np.maximum(0.006, far * far / 1.7 * np.radians(0.03))
        much += smooth(0.045 + soft, 0.045 - soft, np.abs(-z - at)) * smooth(-3.15, -3.05, x) * smooth(4.55, 4.45, x)
    worn = smooth(-0.75, 0.25, fbm(x * 2.3, z * 2.3, 4) + 0.5 * fbm(x * 14, z * 14, 3))
    return lit * (1 + 1.25 * np.clip(much, 0, 1) * (0.35 + 0.65 * worn))[..., None]


sheet = np.zeros((HIGH, WIDE, 3))

# The lanes and their banks.
cols = -62 + (np.arange(WIDE) + 0.5) / WIDE * 124
up = part_rows('ground')
half = cols < 0
top = np.concatenate([shot('ground1', cols[half], up, ((-62, 0), (-10, 5))), shot('ground2', cols[~half], up, ((0, 62), (-10, 5)))], 1)
a = merge(top, shot('ground3', cols, up, ((-62, 62), (-42, -10))), up)
lit = lines(misty(a, cols), cols, up)
# Over the crest there is nothing, so it goes on as it was just below.
solid = a[..., 3] > 0.6
for y in range(len(up) - 2, -1, -1):
    lit[y] = np.where(solid[y][:, None], lit[y], lit[y + 1])
sheet[slice(*PARTS['ground']['rows'])] = lit

# What lies beyond them.
up = part_rows('far')
a = shot('far', cols, up, ((-62, 62), (-2, 14)))
lit, cover = misty(a, cols), np.clip(a[..., 3:4], 0, 1)
behind = sky.light(sky.paint(cols, up))
floor = sky.light(sky.haze(cols))[None] * np.array([0.42, 0.44, 0.34])
behind = np.where(up[:, None, None] < -0.2, floor, behind)
sheet[slice(*PARTS['far']['rows'])] = behind * (1 - cover) + lit * cover

# The yard on the left, through the roller door, and what is seen past the post on the right.
up = part_rows('side')
at = 0
for (x0, x1), names in zip(PARTS['side']['round'], (('side1', 'side2'), ('side3',))):
    n = int(round((x1 - x0) / 151 * WIDE))
    n = WIDE - at if x1 > 100 else n
    cols = x0 + (np.arange(n) + 0.5) / n * (x1 - x0)
    if len(names) == 2:
        a = merge(shot(names[0], cols, up, ((x0, x1), (-10, 14))), shot(names[1], cols, up, ((x0, x1), (-42, -10))), up)
    else:
        a = shot(names[0], cols, up, ((x0, x1), (-42, 14)))
    lit, cover = misty(a, cols), np.clip(a[..., 3:4], 0, 1)
    behind = sky.light(sky.paint(cols, up))
    sheet[slice(*PARTS['side']['rows']), at:at + n] = behind * (1 - cover) + lit * cover
    at += n

grain = np.random.default_rng(3).random(sheet.shape) - 0.5
seen = np.clip(sheet * 0.92 / MOST, 0, 1) ** (1 / 2.2) * 255 + grain * 0.8
Image.fromarray(np.clip(seen + 0.5, 0, 255).astype(np.uint8)).save(out / 'yard.avif', quality=62, subsampling='4:2:0', speed=4)

# The sky above it, all the way round. Rows are closer together low down: 13 + 77 * v ** 1.7 degrees up.
W, H = 4096, 512
v = 1 - (np.arange(H) + 0.5) / H
over = sky.light(sky.paint((np.arange(W) + 0.5) / W * 360, 13 + 77 * v ** 1.7)) * 0.92 / 6.0
over = np.clip(over, 0, 1) ** (1 / 2.2) * 255 + (np.random.default_rng(4).random(over.shape) - 0.5) * 1.2
Image.fromarray(np.clip(over + 0.5, 0, 255).astype(np.uint8)).save(out / 'around.webp', quality=88, method=6)

# ── The ground it lies on ──────────────────────────────────────────────────────────────────────

at, uv, tri = [], [], []


def grid(p, part, round_, up=None, keep=None):
    """A sheet of points, [rows][columns], each looking up its place in the picture as seen from the bench."""
    d = p - land.EYE
    flat = np.hypot(d[..., 0], d[..., 2])
    el = np.degrees(np.arctan2(d[..., 1], flat)) if up is None else up
    spec = PARTS[part]
    r0, r1 = spec['rows']
    v = (r0 + 0.5 + np.clip(land.share(spec, el), 0, 1) * (r1 - r0 - 1)) / HIGH
    u = np.vectorize(lambda a: land.across(spec, a))(round_) / WIDE
    u = np.clip(u, 0.5 / WIDE, 1 - 0.5 / WIDE)
    i = sum(len(a) for a in at)
    n, m = p.shape[1], p.shape[0]
    at.append(p.reshape(-1, 3))
    uv.append(np.stack([u, v], -1).reshape(-1, 2))
    k = i + (np.arange(m - 1)[:, None] * n + np.arange(n - 1)).ravel()
    if keep is not None:
        k = k[(keep[:-1, :-1] & keep[1:, :-1] & keep[:-1, 1:] & keep[1:, 1:]).ravel()]
    tri.append(np.concatenate([np.c_[k, k + 1, k + n + 1], np.c_[k, k + n + 1, k + n]]))


far = 1.7 * 1.175 ** np.arange(26)
# Nobody filmed what is behind the hall. There the left side goes on, mirrored. Where that ends, the hall is before it.
for part, x0, x1, step in (('ground', -62.0, 62.0, 3.1), ('side', -160.0, -62.0, 4.2), ('side', 62.0, 115.0, 4.2), ('side', 115.0, 200.0, 5.0)):
    n = int(round((x1 - x0) / step))
    a = x0 + (x1 - x0) * np.arange(n + 1) / n
    # The two sides lie next to each other in the picture. Half a dot in, or each shows a little of the other.
    b = np.clip(a, x0 + 0.02, x1 - 0.02) if part == 'side' else a
    if x0 >= 115:
        b = 40 - b
    x, z = np.sin(np.radians(a))[None] * far[:, None], -np.cos(np.radians(a))[None] * far[:, None]
    y = land.height(x, z)
    heaped = np.maximum.reduce(land.heaps(x, z)) > 0
    y = np.where(heaped, land.GROUND - 0.02, y)
    grid(np.stack([x, y, z], -1), part, np.broadcast_to(b, x.shape))
    # The bowl behind it.
    sky_part = 'far' if part == 'ground' else 'side'
    el = np.linspace(14.0, -2.0, 5)
    p = land.EYE + 97.0 * np.stack([np.sin(np.radians(a))[None] * np.cos(np.radians(el))[:, None], np.broadcast_to(np.sin(np.radians(el))[:, None], (5, n + 1)), -np.cos(np.radians(a))[None] * np.cos(np.radians(el))[:, None]], -1)
    grid(p[::-1], sky_part, np.broadcast_to(b, (5, n + 1)), np.broadcast_to(el[::-1, None], (5, n + 1)))

into = np.array([-0.25, 0.10, 0.45, 0.9, 1.4, 2.0, 2.6, 3.2, 3.8, 4.4, 5.0, 5.6, 6.6])
for a, b, back, deep in (((-13, 0, land.BANK), (13, 0, land.BANK), (0, 0, -1), 5.0), ((9, 0, land.BANK - 2), (9, 0, -4), (1, 0, 0), 3.4), ((-9, 0, -12), (-9, 0, land.BANK - 2), (-1, 0, 0), 3.4)):
    a, b, back = (np.array(v, float) for v in (a, b, back))
    long = np.linalg.norm(b - a)
    n = int(np.ceil(long / 1.0))
    p = a + (b - a) * (np.arange(n + 1) / n)[None, :, None] + back * (into * deep / 5.0)[:, None, None]
    p[..., 1] = land.height(p[..., 0], p[..., 2])
    p[0, :, 1] -= 0.06
    round_ = np.degrees(np.arctan2(p[..., 0], -p[..., 2]))
    grid(p, 'ground', np.clip(round_, -62, 62), keep=round_ < 62)
    # The near end of the bank on the right is past the edge of the first picture, and lies in the other.
    if round_.max() > 62:
        some = np.arange(p.shape[1]) >= np.where(round_.max(0) >= 62)[0][0] - 1
        grid(p[:, some], 'side', np.clip(round_[:, some], 62.02, 115), keep=round_[:, some] >= 60.8)

at, uv, tri = np.concatenate(at), np.concatenate(uv), np.concatenate(tri)
low, high = at.min(0), at.max(0)
middle, step = (low + high) / 2, (high - low).max() / 2 / 32767
data = np.zeros(len(at), [('at', '<i2', 3), ('_', '<i2'), ('n', '<i2', 3), ('__', '<i2'), ('uv', '<f4', 2)])
data['at'] = np.round((at - middle) / step)
data['n'] = (0, 32767, 0)
data['uv'] = np.round(uv * 16384) / 16384
body, index = data.tobytes(), tri.astype('<u2').tobytes()
index += b'\0' * (-len(index) % 4)
text = json.dumps(dict(
    asset=dict(version='2.0', generator='Blood XR, demos/dry-fire/bake'), extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'],
    scene=0, scenes=[dict(nodes=[0])], nodes=[dict(mesh=0, translation=[float(v) for v in middle], scale=[float(step)] * 3)],
    meshes=[dict(primitives=[dict(attributes=dict(POSITION=0, NORMAL=1, TEXCOORD_0=2), indices=3)])],
    buffers=[dict(byteLength=len(body) + len(index))],
    bufferViews=[dict(buffer=0, byteLength=len(body), byteStride=24, target=34962), dict(buffer=0, byteOffset=len(body), byteLength=len(index), target=34963)],
    accessors=[dict(bufferView=0, componentType=5122, count=len(at), type='VEC3', min=data['at'].min(0).tolist(), max=data['at'].max(0).tolist()),
               dict(bufferView=0, byteOffset=8, componentType=5122, normalized=True, count=len(at), type='VEC3'),
               dict(bufferView=0, byteOffset=16, componentType=5126, count=len(at), type='VEC2'),
               dict(bufferView=1, componentType=5123, count=tri.size, type='SCALAR')]), separators=(',', ':')).encode()
text += b' ' * (-len(text) % 4)
with open(out / 'yard.glb', 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(body) + len(index)))
    f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
    f.write(struct.pack('<II', len(body) + len(index), 0x004E4942) + body + index)
print(len(tri), 'triangles', len(at), 'points', {n: (out / n).stat().st_size for n in ('yard.avif', 'yard.glb', 'around.webp')})
if len(sys.argv) > 3:
    Image.fromarray(np.clip(np.clip(sheet * 0.92 / (1 + sheet * 0.92), 0, 1) ** (1 / 2.2) * 255, 0, 255).astype(np.uint8)).save(sys.argv[3])
