# The evening sky over the range: air, sun, clouds, and hills one behind another in the haze. Everything comes from
# noise and a few laws of light. yard.py lights the ground with it, and yard_pack.py paints it behind the trees.
#
# `paint` takes a row of degrees round (0 is straight down the lanes, to the right) and a column of degrees up, and
# gives colours as they should look on a screen, before the curve that a screen puts on them.
import math

import numpy as np

SUN = np.array([-0.868, 0.322, -0.378])
SUN /= np.linalg.norm(SUN)
TABLE = np.random.default_rng(20).random((256, 256))


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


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


mix = lambda a, b, t: a + (b - a) * t[..., None]
c = lambda *rgb: np.array(rgb, dtype=float)


def directions(round_, up):
    az, el = np.radians(np.asarray(round_, float))[None, :], np.radians(np.asarray(up, float))[:, None]
    return np.stack(np.broadcast_arrays(np.sin(az) * np.cos(el), np.sin(el), -np.cos(az) * np.cos(el)), -1)


def air(d):
    """Blue above, gold along the ground, and light round the sun."""
    near = np.clip(d @ SUN, -1, 1)
    off = np.degrees(np.arccos(near))
    up = np.clip(d[..., 1], 0, 1)
    sky = mix(c(0.80, 0.55, 0.34), c(0.50, 0.46, 0.44), smooth(0.0, 0.16, up))
    sky = mix(sky, c(0.235, 0.33, 0.47), smooth(0.08, 0.42, up))
    sky = mix(sky, c(0.105, 0.185, 0.335), smooth(0.30, 1.0, up))
    toward = 0.5 + 0.5 * near
    sky = sky * (0.70 + 0.42 * toward ** 2)[..., None]
    sky = sky + c(0.95, 0.52, 0.20) * (np.exp(-off / 17) * 0.62)[..., None] + c(1.0, 0.72, 0.38) * (np.exp(-off / 5) * 0.75)[..., None]
    return sky + c(0.55, 0.27, 0.09) * (np.exp(-off / 42) * np.exp(-up * 5) * 0.55)[..., None]


def haze(round_):
    """What the distance fades to, for each way round: like the air over the horizon, but it never outshines what
    stands in it. As it should look."""
    toward = 0.5 + 0.5 * (directions(round_, [1.4])[0] @ SUN)
    return mix(c(0.50, 0.43, 0.38), c(0.80, 0.60, 0.41), toward ** 4)


def paint(round_, up, hills=True, disc=True):
    round_, deg1 = np.asarray(round_, float), np.asarray(up, float)
    d = directions(round_, deg1)
    deg = np.broadcast_to(deg1[:, None], d.shape[:2])
    u = np.broadcast_to(((round_ / 360) % 1)[None, :], d.shape[:2])
    near = np.clip(d @ SUN, -1, 1)
    off = np.degrees(np.arccos(near))
    up = np.clip(d[..., 1], 0, 1)
    toward = 0.5 + 0.5 * near
    sky = air(d)

    # Clouds: streaks high up, and a few low banks lit from below their sunny side.
    flat = np.maximum(d[..., 1], 0.02)
    px, pz = d[..., 0] / flat, d[..., 2] / flat

    def cover(px, pz):
        bend = fbm(px * 0.22 + 5, pz * 0.22 + 9, 3)
        return fbm(px * 0.17 + bend * 1.6 + 40, pz * 0.62 + bend * 1.1 + 71, 7)

    a = cover(px, pz)
    b = cover(px + SUN[0] * 0.35, pz + SUN[2] * 0.35)
    veil = smooth(0.47, 0.74, a) * smooth(0.035, 0.16, up) * 0.85
    lit = np.clip(0.62 + (a - b) * 3.4, 0.12, 1.25)
    cloud = mix(c(0.33, 0.30, 0.35), c(1.0, 0.70, 0.47), np.clip(lit, 0, 1))
    cloud = cloud * (0.72 + 0.55 * toward ** 3)[..., None] + c(1.0, 0.55, 0.22) * (np.exp(-off / 14) * 0.6)[..., None]
    sky = sky * (1 - veil[..., None]) + cloud * veil[..., None]
    low = fbm(u * 14, deg * 0.75 + 3, 6, 14)
    bank = smooth(0.50, 0.66, low) * smooth(2.0, 4.5, deg) * (1 - smooth(9, 17, deg)) * 0.7
    edge = fbm(u * 14, (deg + 0.7) * 0.75 + 3, 6, 14)
    rim = np.clip((low - edge) * 9 + 0.35, 0, 1)
    sky = sky * (1 - bank[..., None]) + mix(c(0.40, 0.33, 0.36), c(1.05, 0.70, 0.42), rim) * (0.7 + 0.5 * toward[..., None] ** 2) * bank[..., None]
    if disc:
        sky = sky + c(3.0, 2.4, 1.6) * (1 - smooth(0.7, 1.3, off))[..., None]
    if not hills:
        return sky

    # Hills, the far ones paler.
    mist = haze(round_)[None, :, :]
    whole = (np.arange(8192) + 0.5) / 8192
    side = np.sin(np.arctan2(SUN[0], -SUN[2]) - np.radians(round_))
    for k, (cells, octaves, high, base, thick, hue) in enumerate([
        (5, 6, 7.4, 0.6, 0.80, c(0.20, 0.21, 0.22)), (8, 7, 5.2, 0.2, 0.60, c(0.19, 0.19, 0.16)), (13, 7, 3.6, 0.0, 0.42, c(0.18, 0.165, 0.11)),
    ]):
        line = base + high * np.clip(fbm(whole * cells, np.full_like(whole, 3.7 + k * 5.1), octaves, cells) * 1.75 - 0.52, 0.04, 1)
        lean = np.gradient(np.convolve(np.r_[line[-12:], line, line[:12]], np.ones(25) / 25, 'valid')) * 8192 / 360
        top, slope = np.interp(u[0], whole, line), np.interp(u[0], whole, lean)
        face = fbm(u * cells * 9, deg * 1.3 + k * 9, 6, cells * 9)
        light = np.clip(0.55 + slope * side * 0.55, 0.15, 1.2)[None, :] * (0.55 + 0.9 * face)
        ground = hue * (0.55 + light[..., None] * 0.95) + c(0.30, 0.17, 0.06) * (light[..., None] ** 2 * 0.35)
        # Woods on them, as darker patches with a ragged edge.
        woods = smooth(0.49, 0.56, fbm(u * cells * 5, deg * 0.9 + 31 + k, 7, cells * 5))
        ground = ground * (1 - 0.45 * woods[..., None])
        fill = np.clip(thick + 0.20 * smooth(top[None, :], top[None, :] - 4, deg), 0, 0.94)
        ground = ground * (1 - fill[..., None]) + mist * fill[..., None] * (0.92 - 0.05 * k)
        # Their crest is trees too, seen from miles away.
        crest = top[None, :] + 0.05 * (fbm(u * 900, deg * 0 + k, 2, 900) * 2 - 1) * (k + 0.5)
        solid = smooth(-0.03, 0.03, crest - deg)
        sky = sky * (1 - solid[..., None]) + ground * solid[..., None]
    return sky


def light(seen):
    """The renderer bends light by x / (1 + x), after an exposure of 0.92. This is what it has to be given."""
    seen = np.clip(seen, 0.002, 0.90)
    return seen / (1 - seen) / 0.92
