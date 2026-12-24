# All that flashes, smokes and flies, in one picture of 2048 dots: a barrel going up as burst.py filmed it, and what is
# simple enough to be thrown about here: fire at a muzzle, earth and splinters under a bullet, lead on steel, smoke.
# python3 fx_pack.py <folder of burst.py> <demos/dry-fire>
#
# Cells, from the top left: 24 of the barrel, 340 dots wide, 6 in a row; below them rows of 12 cells of 170 dots.
# show.blood knows them by the same numbers.
import sys
from pathlib import Path

import numpy as np

import exr
from land import smooth

sys.path.append(__import__('os').path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))
from PIL import Image

shots, out = Path(sys.argv[1]), Path(sys.argv[2])
# Light up to this fits in the picture, and the material gives it back.
MOST = 9.0
SIZE = 2048
BIG, SMALL = 340, 170
colour, cover = np.zeros((SIZE, SIZE, 3)), np.zeros((SIZE, SIZE))
TABLE = np.random.default_rng(8).random((64, 64, 64))


def noise(x, y, z):
    """Value noise in three directions, from 0 to 1."""
    out = 0.0
    x, y, z = np.broadcast_arrays(x, y, z)
    i, j, k = (np.floor(v).astype(int) for v in (x, y, z))
    f, g, h = (v - np.floor(v) for v in (x, y, z))
    f, g, h = (v * v * (3 - 2 * v) for v in (f, g, h))
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                out = out + TABLE[(i + a) & 63, (j + b) & 63, (k + c) & 63] * (f if a else 1 - f) * (g if b else 1 - g) * (h if c else 1 - h)
    return out


def cloudy(x, y, z, octaves=4):
    return sum(noise(x * 2 ** o + 7 * o, y * 2 ** o, z + 3.1 * o) * 0.5 ** (o + 1) for o in range(octaves)) / (1 - 0.5 ** octaves)


def put(x, y, size, rgb, a, edge=6):
    """`rgb` is the light of what covers a dot, not lessened by how little of it there is."""
    n = np.arange(size)
    rim = np.minimum(np.minimum(n, size - 1 - n) / edge, 1)
    a = np.clip(a, 0, 1) * smooth(0, 1, np.minimum(rim[None, :], rim[:, None]))
    colour[y:y + size, x:x + size], cover[y:y + size, x:x + size] = rgb, a


def fire(heat):
    """How gas glows, from dull red to nearly white, for heat from 0 to 1."""
    h = np.clip(heat, 0, 1)[..., None]
    stops = [(0.0, (0.25, 0.02, 0.002)), (0.25, (1.6, 0.26, 0.02)), (0.5, (4.5, 1.5, 0.20)), (0.75, (8.0, 4.4, 1.1)), (1.0, (9.0, 7.6, 4.2))]
    out = np.zeros(h.shape[:-1] + (3,)) + stops[0][1]
    for (a, c), (b, d) in zip(stops, stops[1:]):
        t = np.clip((h - a) / (b - a), 0, 1)
        out = np.where(h > a, np.array(c) * (1 - t) + np.array(d) * t, out)
    return out


# ── The barrel ─────────────────────────────────────────────────────────────────────────────────

for i, f in enumerate(sorted((shots / 'boom').glob('*.exr'))):
    a = exr.read(f)
    rgb, k = np.stack([a['R'], a['G'], a['B']], -1).astype(float), a['A'].astype(float)
    # Thin air is nothing, and what is left of the smoke is handed over to the tufts by the end.
    k2 = np.clip((k - 0.03) / 0.97, 0, 1) * smooth(24.5, 17, i)
    rgb = rgb / np.maximum(k, 0.03)[..., None]
    # The last glow at its edges isn't black.
    put(i % 6 * BIG, i // 6 * BIG, BIG, rgb, k2, edge=22)

# ── Fire at a muzzle ───────────────────────────────────────────────────────────────────────────

cell = lambda n: (n % 12 * SMALL, 4 * BIG + n // 12 * SMALL)
g = (np.arange(SMALL) + 0.5) / SMALL * 2 - 1
X, Y = np.meshgrid(g, -g)
# Seen from the side, blowing to the right, over two cells: three shapes. The muzzle is at the left edge.
L, V = np.meshgrid((np.arange(SMALL * 2) + 0.5) / (SMALL * 2), -g)
for n in range(3):
    s = n * 9.7
    swirl = cloudy(L * 5 + s, V * 2.5 + s, s, 4) - 0.5
    l, v = L + swirl * 0.10, V + swirl * (0.15 + 0.9 * L)
    # A hot cone, then the ball where gas meets air and burns again, and tongues that tear off it.
    cone = np.exp(-(v / (0.05 + 0.30 * l)) ** 2) * smooth(0.55, 0.05, l)
    ball = np.exp(-((l - 0.42 - 0.03 * n) / 0.19) ** 2 - (v / 0.40) ** 2)
    tongue = np.exp(-(v / (0.10 + 0.22 * np.abs(np.sin(l * 9 + s)))) ** 2) * smooth(0.98, 0.45, l) * smooth(0.0, 0.2, l)
    heat = (1.0 * cone + 0.62 * ball + 0.45 * tongue) * (0.10 + 1.45 * cloudy(L * 9 + s, V * 5, s + 5, 5)) * smooth(0, 0.02, L)
    x, y = cell(n * 2)
    a = smooth(0.10, 0.55, heat) * smooth(1.0, 0.80, np.abs(V)) * smooth(1.0, 0.86, L)
    colour[y:y + SMALL, x:x + SMALL * 2], cover[y:y + SMALL, x:x + SMALL * 2] = fire(heat * 0.95), a
# And from behind or in front: a ragged star.
for n in range(4):
    s = 40 + n * 5.3
    r, t = np.hypot(X, Y), np.arctan2(Y, X)
    arms = 3 + n % 2
    ray = 0.34 + 0.40 * np.abs(np.cos(t * arms / 2 + n)) ** 5 + 0.34 * (cloudy(np.cos(t) * 2.2 + s, np.sin(t) * 2.2, s, 4) - 0.5)
    heat = smooth(1.15, 0.0, r / np.maximum(ray, 0.1)) * 0.75 * (0.25 + 1.4 * cloudy(X * 5 + s, Y * 5, s, 5)) + 0.7 * np.exp(-(r / 0.13) ** 2)
    put(*cell(6 + n), SMALL, fire(heat * 0.95), smooth(0.06, 0.5, heat))

# ── What flies ─────────────────────────────────────────────────────────────────────────────────


def spray(seed, times, scale, foot, throw, fall, tone, many, fine, drag=2.2, haze=1.0):
    """Clods, crumbs and dust thrown up from a point near the lower edge, at each of the times. Returns light and
    cover for each, lit by the low sun on the left."""
    rng = np.random.default_rng(seed)
    # It leaves in jets, a few of them much faster than what is between.
    jets = np.sort(rng.normal(size=9)) * 0.42
    of = rng.integers(0, 9, many)
    push = 0.45 + 0.75 * rng.random(9)
    a = jets[of] + rng.normal(size=many) * 0.075
    speed = throw * push[of] * (0.06 + 0.94 * rng.random(many) ** 1.1) * np.cos(a * 0.9)
    vx, vy = np.sin(a) * speed * 1.1, np.cos(a) * speed
    crumb = rng.random(many) < 0.35
    size = np.where(crumb, rng.uniform(0.008, 0.022, many), rng.uniform(0.035, 0.085, many)) * fine
    out = []
    for t in times:
        slow = (1 - np.exp(-drag * t)) / drag
        slowc = (1 - np.exp(-0.5 * t)) / 0.5
        px = vx * np.where(crumb, slowc, slow) + np.where(crumb, 0, 0.10 * t)
        py = vy * np.where(crumb, slowc, slow) - np.where(crumb, 0.5 * fall * t * t, 0.10 * fall * t * t)
        s = np.where(crumb, size, size * (0.45 + 4.2 * slow * (0.55 + 0.4 * speed / throw)))
        thick = np.where(crumb, 1.0, 0.42 * haze * np.exp(-t * 1.5) / (0.35 + 6 * slow))
        dens = np.zeros((SMALL, SMALL))
        solid = np.zeros((SMALL, SMALL))
        for x, y, q, k, c in zip(px / scale, py / scale - foot, s / scale, thick, crumb):
            if y < -foot - 0.02:
                continue
            i0, i1 = np.searchsorted(g, [x - 2.4 * q - 0.02, x + 2.4 * q + 0.02])
            j0, j1 = np.searchsorted(g, [-y - 2.4 * q - 0.02, -y + 2.4 * q + 0.02])
            if i0 >= i1 or j0 >= j1:
                continue
            w = np.maximum(q, 0.010)
            e = np.exp(-(((g[i0:i1] - x) / w) ** 2)[None, :] - (((g[j0:j1] + y) / w) ** 2)[:, None])
            (solid if c else dens)[j0:j1, i0:i1] += e * k * min(1.0, (q / 0.010) ** 2)
        puffy = 0.35 + 1.3 * cloudy(X * 3.2 + seed, Y * 3.2 + t * 1.5, seed + t * 0.8, 5)
        dens = dens * puffy ** 1.6
        a_ = 1 - np.exp(-dens * 1.25)
        b = 1 - np.exp(-solid * 1.6)
        # The sun from the left only gets so far in, and what stands before it glows at its edge.
        deep = np.cumsum(dens, 1) * (2 / SMALL) * 5
        lit = np.exp(-deep) * 1.15 + 0.35
        rgb = np.array(tone)[None, None] * (np.array([2.9, 1.75, 0.90]) * lit[..., None] + np.array([0.52, 0.46, 0.46]))
        dark = np.array(tone)[None, None] * np.array([1.0, 0.78, 0.62]) * 0.75
        k = a_ + b * (1 - a_ * 0.6)
        rgb = (rgb * a_[..., None] + dark * (b * (1 - a_ * 0.6))[..., None]) / np.maximum(k, 1e-3)[..., None]
        out.append((rgb, k * smooth(-foot - 0.10, -foot + 0.03, Y)))
    return out


# Earth, twelve moments; then what comes off concrete and wood, six; then lead bursting on steel, six.
for n, (rgb, a) in enumerate(spray(3, [0.02, 0.05, 0.09, 0.14, 0.20, 0.28, 0.37, 0.48, 0.62, 0.80, 1.02, 1.3], 1.25, 0.92, 7.0, 9.8, (0.36, 0.245, 0.14), 1500, 1.0)):
    put(*cell(12 + n), SMALL, rgb, a * smooth(1.42, 0.7, [0.02, 0.05, 0.09, 0.14, 0.20, 0.28, 0.37, 0.48, 0.62, 0.80, 1.02, 1.3][n]))
for n, (rgb, a) in enumerate(spray(11, [0.02, 0.06, 0.12, 0.22, 0.38, 0.62], 0.80, 0.92, 4.6, 9.8, (0.56, 0.50, 0.42), 700, 0.70, haze=0.8)):
    put(*cell(24 + n), SMALL, rgb, a * [1, 1, 0.95, 0.75, 0.45, 0.18][n])
rng = np.random.default_rng(21)
turns, reach, hot = rng.random(90) * 6.283, rng.random(90) ** 0.7, rng.random(90)
for n in range(6):
    heat, r, t = np.zeros((SMALL, SMALL)), np.hypot(X, Y), n / 5
    for a, k, h in zip(turns, reach, hot):
        d = X * np.cos(a) + Y * np.sin(a)
        e = np.abs(-X * np.sin(a) + Y * np.cos(a))
        tip, tail = (0.15 + 0.85 * k) * (1 - (1 - t) ** 2 * 0.75), (0.15 + 0.85 * k) * t ** 0.8 * 0.92
        heat += smooth(0.022, 0.0, e) * smooth(tail - 0.10, tail + 0.02, d) * smooth(tip + 0.01, tip - 0.10, d) * (0.6 + 0.6 * h) * (1 - 0.6 * t)
    glow = np.exp(-(r / (0.10 + 0.12 * t)) ** 2) * (1.3 * (1 - t) ** 1.5)
    grey = np.exp(-((r - 0.30 * t) / (0.12 + 0.30 * t)) ** 2) * (0.30 * (1 - t)) * (0.4 + 1.2 * cloudy(X * 4, Y * 4, t, 4))
    a = 1 - (1 - np.clip(heat + glow, 0, 1)) * (1 - np.clip(grey, 0, 1))
    k = (np.clip(heat + glow, 0, 1) / np.maximum(a, 1e-3))[..., None]
    put(*cell(30 + n), SMALL, fire(np.clip(0.62 - 0.45 * t + heat * 0.35 + glow, 0, 1)) * k + np.array([0.75, 0.62, 0.50]) * (1 - k), a)

# Firelight on the ground: added to what is there, so it covers nearly nothing. And the burnt patch it leaves.
r = np.hypot(X, Y)
put(*cell(36), SMALL, np.zeros((SMALL, SMALL, 3)) + np.array([9.0, 4.0, 1.0]), np.exp(-(r / 0.42) ** 2) * smooth(1, 0.6, r) * 0.42)
soot = smooth(1.0, 0.25, r + 0.7 * (cloudy(X * 2.4 + 3, Y * 2.4, 2, 5) - 0.5))
put(*cell(37), SMALL, np.zeros((SMALL, SMALL, 3)) + np.array([0.035, 0.028, 0.022]), soot * 0.82 * (0.5 + 0.8 * cloudy(X * 9, Y * 9, 6, 3)))
# A tuft of smoke, white: the game tints it and lets it fade.
curl = cloudy(X * 2.6 + 1.2 * cloudy(X * 2, Y * 2, 9, 3), Y * 2.6 + 1.2 * cloudy(X * 2, Y * 2, 19, 3), 30, 5)
put(*cell(38), SMALL, np.full((SMALL, SMALL, 3), MOST / 0.92), smooth(0.98, 0.0, r + 0.6 * (curl - 0.5)) * (0.45 + 0.6 * smooth(0.30, 0.75, curl)) * 0.9)

seen = np.clip(colour * 0.92 / MOST, 0, 1) ** (1 / 2.2)
# Where nothing covers, the colour goes on as it was, or the edges would be black.
flat = Image.fromarray((np.clip(seen * cover[..., None], 0, 1) * 255).astype(np.uint8))
from PIL import ImageFilter
wide, k = np.asarray(flat.filter(ImageFilter.GaussianBlur(5)), float) / 255, np.asarray(Image.fromarray((cover * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(5)), float) / 255
seen = np.where(cover[..., None] > 0.02, seen, wide / np.maximum(k, 0.004)[..., None])
picture = np.dstack([seen, cover])
picture = Image.fromarray((np.clip(picture, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')
picture.save(out / 'fx.webp', quality=82, alpha_quality=80, method=6)
print('fx.webp', (out / 'fx.webp').stat().st_size)
if len(sys.argv) > 3:
    back = np.zeros((SIZE, SIZE, 3)) + 0.55
    c = colour * 0.92
    show = (c / (1 + c)) ** (1 / 2.2) * cover[..., None] + back * (1 - cover[..., None])
    Image.fromarray((np.clip(show, 0, 1) * 255).astype(np.uint8)).save(sys.argv[3])
