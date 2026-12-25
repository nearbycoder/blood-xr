"""Paints the pictures that Nightwatch wears: python3 demos/nightwatch/pictures.py [name]. Needs numpy and Pillow."""
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def save(name, light, **options):
    """Linear light, 0 to 1, as a picture on a screen has it."""
    c = np.clip(light, 0, 1)
    c = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)
    Image.fromarray((c * 255 + 0.5).astype(np.uint8)).save(os.path.join(HERE, name), **options)


def glove():
    """From a bare fingertip at the left to the cuff at the right: skin, a hem with a seam, and leather."""
    x = np.linspace(0, 1, 256)[:, None]
    skin = np.array([0.50, 0.235, 0.150]) * (0.86 + 0.2 * smooth(0.0, 0.16, x)) + np.array([0.10, 0.0, 0.0]) * (1 - smooth(0.0, 0.12, x))
    leather = np.array([0.105, 0.038, 0.022])
    hide = leather * (0.85 + 0.9 * np.exp(-((x - 0.68) / 0.07) ** 2) + 0.35 * np.exp(-((x - 0.45) / 0.05) ** 2) - 0.25 * smooth(0.8, 1.0, x))
    c = np.where(x < 0.245, skin * (1 - 0.8 * smooth(0.19, 0.245, x)), hide)
    c = np.where((x >= 0.245) & (x < 0.315), np.array([0.21, 0.070, 0.034]), c)
    c = np.where((x >= 0.325) & (x < 0.340), leather * 0.25, c)
    save('glove.png', np.repeat(c[None], 4, 0))


def noise(h, w, cell, seed, tall=1.0):
    """Smooth noise around 0 that repeats across."""
    r = np.random.default_rng(seed)
    nx, ny = max(int(round(w / cell)), 1), max(int(round(h / (cell * tall))), 1) + 2
    grid = r.normal(size=(ny, nx))
    x, y = np.arange(w) * nx / w, np.arange(h) / (cell * tall)
    i, j = x.astype(int), y.astype(int)
    fx, fy = (x - i)[None], (y - j)[:, None]
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    at = lambda b, a: grid[np.minimum(j + b, ny - 1)][:, (i + a) % nx]
    return (at(0, 0) * (1 - fx) + at(0, 1) * fx) * (1 - fy) + (at(1, 0) * (1 - fx) + at(1, 1) * fx) * fy


def grain(h, w, seed):
    """Worn stone: how bright it is, around 1."""
    g = 0.10 * noise(h, w, 150, seed) + 0.09 * noise(h, w, 46, seed + 1) + 0.07 * noise(h, w, 15, seed + 2) + 0.07 * noise(h, w, 5, seed + 3) + 0.05 * noise(h, w, 2, seed + 4)
    pits = smooth(1.15, 1.9, noise(h, w, 9, seed + 5)) * smooth(-0.4, 0.8, noise(h, w, 60, seed + 6))
    pale = smooth(1.2, 2.0, noise(h, w, 24, seed + 7))
    return (1 + g) * (1 - 0.45 * pits) * (1 + 0.35 * pale)


def scratch(c, x0, y0, x1, y1, wide, deep=0.62):
    """A gouge from one place to another in pixels, with a lit lower lip."""
    h, w = c.shape[:2]
    lo, hi = max(int(min(y0, y1) - 12), 0), min(int(max(y0, y1) + 12), h)
    le, ri = max(int(min(x0, x1) - 12), 0), min(int(max(x0, x1) + 12), w)
    yy, xx = np.mgrid[lo:hi, le:ri].astype(float)
    d = np.array([x1 - x0, y1 - y0], float)
    t = np.clip(((xx - x0) * d[0] + (yy - y0) * d[1]) / (d @ d), 0, 1)
    size = wide * np.sqrt(np.clip(1.02 - (2 * t - 1) ** 2, 0, 1)) + 0.3
    bend = 2.5 * np.sin(t * 5 + x0)
    far = lambda dx, dy: np.hypot(xx - x0 - d[0] * t - bend - dx, yy - y0 - d[1] * t - dy)
    dark, light = 1 - smooth(size * 0.6, size * 1.3, far(0, 0)), 1 - smooth(size * 0.5, size * 1.4, far(1.6, 2.2))
    c[lo:hi, le:ri] *= (1 + 0.55 * light * (1 - dark) - deep * dark)[..., None]


def stone():
    """The balcony's stone. Above, the inside of its wall from the left end to the right, 4.97 m by 0.98: the moon
    never gets there, so what the lit doorway behind the player throws on it is painted in. Below, plain grain for
    all that is trodden or leant on, and at the very bottom what shows between two stones."""
    w, h = 2048, 512
    a = ((np.arange(w) + 0.5) / w * 3.5 - 1.75)[None]
    y = (0.96 - (np.arange(h) + 0.5) / h * 0.98)[:, None]
    # The doorway is a tall patch of light 1.88 m behind the middle.
    glow = 0
    for dx in (-0.45, 0.0, 0.45):
        for dy in (0.4, 1.1, 1.9):
            to = np.stack(np.broadcast_arrays(dx - 1.42 * np.sin(a), dy - y, 1.88 + 1.42 * np.cos(a)))
            d2 = (to ** 2).sum(0)
            inward = np.clip((-np.sin(a) * to[0] + np.cos(a) * to[2]) / np.sqrt(d2), 0, 1)
            glow = glow + inward * np.clip(to[2] / np.sqrt(d2), 0, 1) / d2
    glow = glow / glow.max()
    # It is what the moon does light on the left, where stone is only stone.
    shade = smooth(-0.95, -0.40, a)
    foot, lip = 1 - 0.55 * np.exp(-np.clip(y, 0, 1) / 0.10), 1 - 0.5 * np.exp(-(0.96 - y) / 0.05)
    base = np.array([0.098, 0.080, 0.080])
    warm = np.array([0.52, 0.27, 0.135])
    c = base * (1 - shade[..., None]) + (base * 0.9 + warm * (0.12 + 0.88 * glow[..., None])) * shade[..., None]
    c = c * (grain(h, w, 3) * foot * lip)[..., None]
    # Rain has run down from the coping, and moss sits at the foot.
    run = smooth(0.5, 1.7, noise(h, w, 13, 21, 40)) * smooth(0.1, 0.9, y + 0.12 * noise(h, w, 30, 22))
    c = c * (1 - 0.42 * run)[..., None]
    moss = smooth(0.2, 1.1, noise(h, w, 34, 31) * 0.6 + noise(h, w, 9, 32) * 0.45 + 1.3 - y / 0.17)
    c = c * (1 - 0.7 * moss)[..., None] + np.array([0.030, 0.042, 0.016]) * (moss * (0.6 + 0.5 * glow))[..., None]
    px = lambda az: (az + 1.75) / 3.5 * w
    py = lambda up: (0.96 - up) / 0.98 * h
    # Something came over the wall, more than once.
    for az, up, n, long, lean in ((0.30, 0.86, 4, 0.30, 0.10), (0.98, 0.90, 3, 0.22, -0.07), (-0.62, 0.80, 4, 0.24, 0.12)):
        for k in range(n):
            s = 1 - 0.13 * abs(k - 1.3)
            scratch(c, px(az) + k * 15, py(up) + 5 * abs(k - 1.3), px(az) + k * 15 + lean * 418 * s, py(up - long * s), 3.4)
    # And somebody counted the nights: four and a stroke through them, and two more.
    for k in range(7):
        x = px(0.70) + (k * 13 if k < 4 else 58 + (k - 5) * 13)
        if k == 4:
            scratch(c, px(0.70) - 9, py(0.55), px(0.70) + 49, py(0.62), 1.9)
        else:
            scratch(c, x + (k % 3) - 1, py(0.64), x + (k % 2) * 2, py(0.535 + 0.006 * (k % 3)), 1.9)
    plain = np.array([0.104, 0.085, 0.084]) * grain(h, w, 60)[..., None]
    lichen = smooth(1.1, 1.8, noise(h, w, 40, 71) + 0.5 * noise(h, w, 8, 72))[..., None]
    plain = plain * (1 - 0.35 * lichen) + np.array([0.055, 0.060, 0.030]) * lichen
    plain[-16:] = np.array([0.012, 0.009, 0.009])
    save('stone.webp', np.concatenate([c, plain]), quality=82, method=6)


PICTURES = {'glove': glove, 'stone': stone}
for name in sys.argv[1:] or PICTURES:
    PICTURES[name]()
