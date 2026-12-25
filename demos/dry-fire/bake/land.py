# The lie of the land round the range, for everything that draws it: yard.py, which films it, and yard_pack.py, which
# makes the game's ground from it. `earth` is the same smooth shape as `earth` in range.blood, where bullets land; the
# rest of `height` is what rain and boots did to it. Metres, and the game's axes: x right, y up, -z down the lanes.
import numpy as np

GROUND = -0.12
BANK = -54.0
SUN = np.array([-0.868, 0.322, -0.378]) / np.linalg.norm([0.868, 0.322, 0.378])
# Where the picture is taken from: the middle of the bench, standing.
EYE = np.array([0.0, 1.6, 0.0])
TABLE = np.random.default_rng(20).random((256, 256))


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(x, y):
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - ix, y - iy
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    at = lambda i, j: TABLE[i & 255, j & 255]
    return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy


def fbm(x, y, octaves=4):
    """From -1 to 1, about 0."""
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    total, size, much = np.zeros(x.shape), 1.0, 0.0
    for o in range(octaves):
        total += (noise(x * 2 ** o + o * 31.7, y * 2 ** o + o * 17.3) * 2 - 1) * size
        much += size
        size *= 0.5
    return total / much * 1.6


def heap(into, along, long, high, deep):
    """How high a heap rises `into` metres past its foot, and falls away behind; it runs out over 5 m at its ends."""
    end = smooth(0, 5, np.minimum(along, long - along))
    return high * np.sin(np.clip(into / deep, 0, 1) * np.pi / 2) * end * (1 - smooth(deep, deep * 3.2, into))


def heaps(x, z):
    return (heap(BANK - z, x + 13, 26, 4.6, 5.0), heap(x - 9, -4 - z, 52, 2.4, 3.4), heap(-9 - x, -12 - z, 44, 2.0, 3.4))


def earth(x, z):
    return GROUND + np.maximum.reduce(heaps(x, z))


def height(x, z):
    a, b, c = heaps(x, z)
    out = np.zeros(np.broadcast(x, z).shape)
    for h, high, along, seed in ((a, 4.6, x, 3.0), (b, 2.4, z, 41.0), (c, 2.0, z, 77.0)):
        up = h / high
        # Tipped out by the lorry, so it comes in heaps; and then rain ran down it.
        lump = 1 + 0.20 * fbm(along * 0.30 + seed, up * 0.6 + seed, 3) * smooth(0.05, 0.5, up)
        run = np.abs(fbm(along * 1.05 + seed * 2 + 0.35 * fbm(along * 1.7, up * 3 + seed, 2), up * 0.55 + seed, 3))
        gully = (1 - smooth(0.0, 0.26, run)) * smooth(0.06, 0.4, up) * smooth(1.05, 0.72, up)
        out = np.maximum(out, h * lump - 0.055 * high ** 0.8 * gully * 1.1)
    heaped = smooth(0.02, 0.4, out)
    out = out + heaped * (0.10 * fbm(x * 0.9, z * 0.9, 3) + 0.035 * fbm(x * 3.7, z * 3.7, 3))
    # The field rolls a little, further off.
    far = np.hypot(x, z + 25)
    out = out + (0.5 + 0.9 * fbm(x * 0.028, z * 0.028, 3)) * smooth(38, 90, far) * 0.8
    # Boots, barrows and rain on the flat, never enough to float or bury what stands there.
    lane = gravel(x, z)
    out = out + (1 - heaped) * (0.010 * fbm(x * 0.8, z * 0.8, 3) * lane + (1 - lane) * (0.035 * fbm(x * 0.55, z * 0.55, 3) + 0.03))
    return GROUND + out


def gravel(x, z):
    """How much of the ground is bare gravel: the lane, the strip before the hall and the yard beside it."""
    ragged = 0.55 * fbm(x * 0.7, z * 0.7, 4)
    lane = smooth(4.55, 3.55, np.abs(x - 0.7) + ragged)
    apron = smooth(-5.9, -4.6, z + ragged) * smooth(-15.5, -12.5, x + ragged) * smooth(11.2, 9.2, x + ragged) * smooth(10.5, 8.0, z + ragged)
    return np.maximum(lane * smooth(BANK - 1, BANK + 0.5, z), apron)


# ── How the picture is laid out ───────────────────────────────────────────────────────────────

WIDE, HIGH = 4096, 2048
# Degrees round from straight down the lanes, to the right. `rows` are dots from the top.
FRONT = 62.0
PARTS = dict(
    ground=dict(rows=(0, 860), round=((-62.0, 62.0),), top=5.0, bottom=-42.0),
    far=dict(rows=(860, 1300), round=((-62.0, 62.0),), top=14.0, bottom=-2.0),
    side=dict(rows=(1300, 2048), round=((-160.0, -62.0), (62.0, 115.0)), top=14.0, bottom=-42.0),
)


def fall(part, s):
    """Degrees up, at a share of the way down one part of the picture. More dots go to what is far away."""
    top, bottom = part['top'], part['bottom']
    if part is PARTS['far']:
        return top + (bottom - top) * s
    return top + (bottom - top) * (0.42 * s + 0.58 * s * s)


def share(part, up):
    """The other way round."""
    k = (up - part['top']) / (part['bottom'] - part['top'])
    if part is PARTS['far']:
        return k
    return (-0.42 + np.sqrt(0.42 ** 2 + 4 * 0.58 * np.clip(k, 0, None))) / (2 * 0.58)


def across(part, round_):
    """Dots from the left, for degrees round."""
    at = 0.0
    whole = sum(b - a for a, b in part['round'])
    for a, b in part['round']:
        wide = (b - a) / whole * WIDE
        if a - 1e-6 <= round_ <= b + 1e-6:
            return at + (round_ - a) / (b - a) * wide
        at += wide
    raise ValueError(round_)
