"""Paints what lies around the range: an evening sky with clouds, hills one behind another in the haze, and a
line of trees. Everything comes from noise and a few laws of light: python3 demos/dry-fire/sky.py

The picture is a band round the horizon. Its rows are closer together near the horizon, where the eye looks:
row v from the bottom is LOW + (HIGH - LOW) * v ** BEND in degrees up, which `Range.around` undoes.
"""
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image

W, H = 4096, 720
LOW, HIGH, BEND = -4.0, 90.0, 2.3
# Towards the sun, as in range.blood.
SUN = np.array([-0.868, 0.322, -0.378])
SUN /= np.linalg.norm(SUN)
rng = np.random.default_rng(20)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


TABLE = rng.random((256, 256))


def noise(x, y, wrap=0):
    """Value noise. `wrap` makes it repeat after so many cells in x."""
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - ix, y - iy
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    fold = (lambda i: np.mod(i, wrap)) if wrap else (lambda i: i)
    at = lambda i, j: TABLE[np.mod(fold(i), 256), np.mod(j, 256)]
    return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy


def fbm(x, y, octaves=5, wrap=0):
    total, size, much = 0, 0.5, 0
    for o in range(octaves):
        total = total + noise(x * 2 ** o, y * 2 ** o + o * 17.3, wrap * 2 ** o) * size
        much += size
        size *= 0.5
    return total / much


def ridge(u, cells, octaves, seed):
    """A skyline: heights from 0 to 1 round the whole circle."""
    return fbm(u * cells, np.full_like(u, seed), octaves, cells)


u = (np.arange(W) + 0.5) / W
v = 1 - (np.arange(H) + 0.5) / H
az = u[None, :] * 2 * math.pi
el = np.radians(LOW + (HIGH - LOW) * v ** BEND)[:, None]
# Straight down the range is u = 0, and u grows to the right.
d = np.stack(np.broadcast_arrays(np.sin(az) * np.cos(el), np.sin(el), -np.cos(az) * np.cos(el)), -1)
near = np.clip(d[..., 0] * SUN[0] + d[..., 1] * SUN[1] + d[..., 2] * SUN[2], -1, 1)
off = np.degrees(np.arccos(near))
up = np.clip(d[..., 1], 0, 1)

# ── The air: blue above, gold along the ground, and light round the sun ───────────────────────

mix = lambda a, b, t: a + (b - a) * t[..., None]
c = lambda *rgb: np.array(rgb, dtype=float)
sky = mix(c(0.80, 0.55, 0.34), c(0.50, 0.46, 0.44), smooth(0.0, 0.16, up))
sky = mix(sky, c(0.235, 0.33, 0.47), smooth(0.08, 0.42, up))
sky = mix(sky, c(0.105, 0.185, 0.335), smooth(0.30, 1.0, up))
toward = 0.5 + 0.5 * near
sky = sky * (0.70 + 0.42 * toward ** 2)[..., None]
sky = sky + c(0.95, 0.52, 0.20) * (np.exp(-off / 17) * 0.62)[..., None] + c(1.0, 0.72, 0.38) * (np.exp(-off / 5) * 0.75)[..., None]
sky = sky + c(0.55, 0.27, 0.09) * (np.exp(-off / 42) * np.exp(-up * 5) * 0.55)[..., None]

# ── Clouds: streaks high up, and a few low banks lit from below their sunny side ──────────────

flat = np.maximum(d[..., 1], 0.02)
px, pz = d[..., 0] / flat, d[..., 2] / flat


def cover(px, pz):
    bend = fbm(px * 0.22 + 5, pz * 0.22 + 9, 3)
    return fbm(px * 0.17 + bend * 1.6 + 40, pz * 0.62 + bend * 1.1 + 71, 6)


a = cover(px, pz)
b = cover(px + SUN[0] * 0.35, pz + SUN[2] * 0.35)
veil = smooth(0.47, 0.74, a) * smooth(0.035, 0.16, up) * 0.85
lit = np.clip(0.62 + (a - b) * 3.4, 0.12, 1.25)
cloud = mix(c(0.33, 0.30, 0.35), c(1.0, 0.70, 0.47), np.clip(lit, 0, 1))
cloud = cloud * (0.72 + 0.55 * toward ** 3)[..., None] + c(1.0, 0.55, 0.22) * (np.exp(-off / 14) * 0.6)[..., None]
sky = sky * (1 - veil[..., None]) + cloud * veil[..., None]
# Long low banks near the horizon.
low = fbm(np.broadcast_to(u * 14, up.shape), np.broadcast_to(np.degrees(el) * 0.75, up.shape) + 3, 6, 14)
bank = smooth(0.50, 0.66, low) * smooth(2.0, 4.5, np.degrees(el)) * (1 - smooth(9, 17, np.degrees(el))) * 0.7
edge = fbm(np.broadcast_to(u * 14, up.shape), np.broadcast_to((np.degrees(el) + 0.7) * 0.75, up.shape) + 3, 6, 14)
rim = np.clip((low - edge) * 9 + 0.35, 0, 1)
sky = sky * (1 - bank[..., None]) + mix(c(0.40, 0.33, 0.36), c(1.05, 0.70, 0.42), rim) * (0.7 + 0.5 * toward[..., None] ** 2) * bank[..., None]
disc = 1 - smooth(0.7, 1.3, off)
sky = sky + c(3.0, 2.4, 1.6) * disc[..., None]

# ── Hills, the far ones paler ─────────────────────────────────────────────────────────────────

deg = np.degrees(np.broadcast_to(el, up.shape))
along = toward[H // 2 * 0 + int(np.argmin(np.abs(np.degrees(el[:, 0]))))]
haze = sky[int(np.argmin(np.abs(np.degrees(el[:, 0]) - 1.4)))]
# How far round from the sun each column looks, which decides the side of a hill that is lit.
side = np.sin(np.arctan2(SUN[0], -SUN[2]) - az[0])
for k, (cells, octaves, high, base, thick, hue) in enumerate([
    (5, 6, 7.4, 0.6, 0.80, c(0.20, 0.21, 0.22)), (8, 7, 5.2, 0.2, 0.60, c(0.19, 0.19, 0.16)),
    (13, 7, 3.6, 0.0, 0.40, c(0.18, 0.165, 0.11)), (19, 7, 2.4, -0.3, 0.22, c(0.15, 0.145, 0.075)),
]):
    top = base + high * np.clip(ridge(u, cells, octaves, 3.7 + k * 5.1) * 1.75 - 0.52, 0.04, 1)
    slope = np.gradient(np.convolve(np.r_[top[-6:], top, top[:6]], np.ones(13) / 13, 'valid')) * W / 360
    face = fbm(np.broadcast_to(u * cells * 9, up.shape), deg * 1.3 + k * 9, 5, cells * 9)
    light = np.clip(0.55 + slope * side * 0.55, 0.15, 1.2)[None, :] * (0.55 + 0.9 * face)
    ground = hue * (0.55 + light[..., None] * 0.95) + c(0.30, 0.17, 0.06) * (light[..., None] ** 2 * 0.35)
    # Woods on them, as darker patches with a soft edge.
    woods = smooth(0.50, 0.60, fbm(np.broadcast_to(u * cells * 5, up.shape), deg * 0.9 + 31 + k, 5, cells * 5))
    ground = ground * (1 - 0.42 * woods[..., None])
    fill = np.clip(thick + 0.20 * smooth(top[None, :], top[None, :] - 4, deg), 0, 0.94)
    ground = ground * (1 - fill[..., None]) + haze[None, :, :] * fill[..., None] * (0.92 - 0.05 * k)
    solid = smooth(-0.045, 0.045, top[None, :] - deg)
    sky = sky * (1 - solid[..., None]) + ground * solid[..., None]

# ── Trees at the edge of the field ────────────────────────────────────────────────────────────

canvas_top = np.full(W, -9.0)
shade = np.zeros((H, W))
cover_ = np.zeros((H, W))
rows = np.degrees(el[:, 0])
for depth, (count, tall, dark) in enumerate([(230, 3.4, 0.55), (150, 4.6, 0.95)]):
    for n in range(count):
        x0 = (n + rng.random()) / count * W
        clump = fbm(np.array([x0 / W * 11]), np.array([depth * 7.0 + 2]), 3, 11)[0]
        if clump < (0.40 if depth == 0 else 0.47):
            continue
        poplar = rng.random() < 0.16
        high = tall * (0.45 + 0.75 * rng.random()) * (0.65 + clump * 0.7) * (1.35 if poplar else 1)
        wide = high * (0.20 if poplar else 0.42 + 0.22 * rng.random())
        base = -1.0 - depth * 0.35
        # A crown is many leafy balls about a leaning middle.
        balls = 90 if poplar else 130
        for q in range(balls):
            t = rng.random()
            r = wide * ((0.22 if poplar else 0.09) + (0.16 if poplar else 0.17) * rng.random() ** 2)
            spread = wide * (math.sin(math.pi * min(1, 0.12 + t * 0.9)) ** 0.7)
            bx = (rng.random() * 2 - 1) * max(spread - r, 0)
            by = base + high * (0.20 + 0.76 * t)
            cx, cw = x0 + bx * W / 360, r * W / 360
            i0, i1 = int(cx - cw * 1.3) - 1, int(cx + cw * 1.3) + 2
            js = np.where(np.abs(rows - by) < r * 1.35)[0]
            if len(js) == 0:
                continue
            xs = np.arange(i0, i1)
            dx = (xs - cx) / cw
            dy = (rows[js] - by) / r
            leaf = noise(xs[None, :] * 0.8 + q * 3.1, js[:, None] * 0.8 + n) * 0.6 + noise(xs[None, :] * 0.33, js[:, None] * 0.33 + n) * 0.3
            m = smooth(1.12, 0.86, np.hypot(dx[None, :], dy[:, None]) + leaf * 0.62)
            # Light comes over its sunny shoulder.
            to_sun = side[int(x0) % W]
            glow = np.clip(0.34 + 0.45 * dy[:, None] + 0.40 * dx[None, :] * to_sun * -1, 0, 1) * (0.5 + leaf)
            ix = np.mod(xs, W)
            old = cover_[np.ix_(js, ix)]
            shade[np.ix_(js, ix)] = shade[np.ix_(js, ix)] * (1 - m) + (glow * (0.95 - 0.35 * depth)) * m
            cover_[np.ix_(js, ix)] = np.maximum(old, m * (1 if depth else 0.97))
        cx = int(x0) % W
        js = np.where((rows > base - 0.6) & (rows < base + high * 0.45))[0]
        for w in range(-1, 2):
            cover_[js, (cx + w) % W] = np.maximum(cover_[js, (cx + w) % W], 0.9)
# A hedge fills the foot of it.
hedge = -1.25 + 0.65 * fbm(u * 150, np.full_like(u, 8.0), 4, 150) + 0.5 * fbm(u * 24, np.full_like(u, 2.0), 3, 24)
foot = smooth(-0.07, 0.07, hedge[None, :] - deg)
shade = np.where(foot > cover_, 0.30 * noise(np.broadcast_to(u * 1500, up.shape), deg * 9), shade)
cover_ = np.maximum(cover_, foot)
leafy = c(0.014, 0.017, 0.009) + shade[..., None] ** 1.5 * c(0.23, 0.170, 0.050)
leafy = leafy * (0.75 + 0.5 * toward[..., None] ** 2) + haze[None, :, :] * (0.055 + 0.04 * smooth(0, -2, deg)[..., None])
# Lit through and round their edges where the sun is behind them.
leafy = leafy + c(0.65, 0.33, 0.09) * (np.exp(-off / 11) * (0.22 + 0.5 * (1 - cover_)))[..., None]
sky = sky * (1 - cover_[..., None]) + leafy * cover_[..., None]

# The field in front of the trees, down to where the real ground takes over.
field = smooth(-1.55, -1.85, deg + 0.25 * fbm(np.broadcast_to(u * 60, up.shape), deg, 3, 60))
grass = c(0.135, 0.120, 0.038) * (0.75 + 0.5 * fbm(np.broadcast_to(u * 200, up.shape), deg * 12, 4, 200))[..., None] * (0.8 + 0.5 * toward[..., None])
sky = sky * (1 - field[..., None]) + (grass * 0.8 + haze[None, :, :] * 0.10) * field[..., None]

# ── Out ───────────────────────────────────────────────────────────────────────────────────────

# These are colours as they should look. The renderer bends light by x / (1 + x), so that is undone here, and
# the picture holds a sixth of it.
seen = np.clip(sky, 0.002, 0.90)
light = seen / (1 - seen) / 6.0
light = np.clip(light, 0, 1) ** (1 / 2.2)
light += (rng.random(light.shape) - 0.5) / 255 * 1.2
out = Image.fromarray((np.clip(light, 0, 1) * 255 + 0.5).astype(np.uint8))
here = Path(__file__).parent
out.save(here / 'around.webp', quality=88, method=6)
print((here / 'around.webp').stat().st_size, 'bytes')
if len(sys.argv) > 1:
    shown = Image.fromarray((np.clip(sky, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8))
    shown.save(sys.argv[1])
