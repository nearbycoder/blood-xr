"""Paints the skin of a wing, skin.webp, and an owl's feathers, plumage.webp: python3 demos/noctule/skin.py

Of the wing, the left half is the skin between two fingers and the right half the skin of the arm. Across is from
one bone to the next, and down is from the wrist to the free edge. Its colour is the light that comes
through it, and how opaque it is says how pale it is to look at. Needs numpy and Pillow.
"""
import pathlib
import numpy as np
from PIL import Image

N, FINE = 512, 3
rng = np.random.default_rng(9)
M = N * FINE

def ridge(at, wide):
    return np.exp(-((at / wide) ** 2))

def grain(size, h, w):
    """Smooth noise, about -1 to 1, in blobs `size` pixels across."""
    g = Image.fromarray(rng.normal(0, 1, (int(h / size) + 3, int(w / size) + 3)).astype(np.float32))
    return np.asarray(g.resize((g.width * int(size), g.height * int(size)), Image.BICUBIC))[:h, :w]

def half(kind):
    y, x = np.mgrid[0:M, 0:M // 2].astype(np.float32)
    s, t = x / (M // 2 - 1), y / (M - 1)
    middle = 4 * s * (1 - s)
    blot = 0.5 * grain(M // 7, M, M // 2) + 0.35 * grain(M // 17, M, M // 2) + 0.2 * grain(M // 50, M, M // 2)
    # Blood shows where the skin is thinnest: in the middle, and toward the free edge.
    light = 0.20 + 0.60 * middle ** 0.7 * (0.35 + 0.65 * t) + 0.16 * t ** 4 + 0.075 * blot
    # Fibres that run across from bone to bone and sag, as the skin does, and wrinkles that run out from the wrist.
    for k in range(34):
        sag = (k + 0.5) / 34 + (0.06 + 0.012 * (k % 3)) * middle + 0.004 * grain(M // 9, M, M // 2)
        light *= 1 - (0.10 + 0.07 * (k % 2)) * ridge(t - sag, 0.0026)
    for k in range(9):
        at = (k + 0.5) / 9 + 0.03 * np.sin(t * 5 + k * 2.1) + 0.01 * grain(M // 12, M, M // 2)
        light *= 1 - 0.13 * ridge(s - at, 0.012) * (1 - 0.6 * t)
        light *= 1 + 0.10 * ridge(s - at - 0.022, 0.012) * (1 - 0.6 * t)
    dark = np.zeros_like(s)
    # Veins leave a bone, wander out and fork, down to threads.
    def vein(s0, t0, ds, dt, wide, depth):
        n = 420
        px, py = s0, t0
        for i in range(n):
            w = wide * (1 - 0.6 * i / n)
            x0, x1 = int(max((px - 5 * w) * M / 2, 0)), int(min((px + 5 * w) * M / 2 + 1, M // 2))
            y0, y1 = int(max((py - 5 * w) * M, 0)), int(min((py + 5 * w) * M + 1, M))
            if x1 > x0 and y1 > y0:
                d = np.hypot((s[y0:y1, x0:x1] - px), (t[y0:y1, x0:x1] - py) * 2)
                dark[y0:y1, x0:x1] = np.maximum(dark[y0:y1, x0:x1], (0.45 + 0.55 * min(w / 0.009, 1)) * np.exp(-(d / w) ** 2))
            ds += rng.normal(0, 0.00024); dt += rng.normal(0, 0.00007)
            px += ds * 0.45; py += dt * 0.45
            if not (0.0 <= px <= 1.0 and py <= 1.02): return
            if depth and i % 84 == 44:
                vein(px, py, ds + rng.choice([-1, 1]) * rng.uniform(0.0016, 0.0032), dt * rng.uniform(0.7, 1.1), w * 0.62, depth - 1)
    for t0, side in [(0.05, 0), (0.17, 1), (0.33, 0), (0.50, 1), (0.66, 0), (0.80, 1)] if kind == 0 else [(0.05, 0), (0.18, 1), (0.32, 0), (0.46, 1), (0.60, 0), (0.72, 1), (0.84, 0)]:
        vein(side, t0, 0.0028 * (1 if side == 0 else -1), 0.0026, 0.0105, 3)
    light *= 1 - 0.66 * dark
    # Beside a bone the skin is thick, and its free edge is a thin bright hem.
    light *= 0.42 + 0.58 * np.clip(np.minimum(s, 1 - s) / 0.06, 0, 1)
    light += 0.26 * ridge(t - 0.988, 0.007)
    light = np.clip(light, 0, 1)
    r = 0.05 + 0.90 * light ** 1.1
    g = 0.025 + 0.46 * light ** 2.3
    b = 0.05 + 0.27 * light ** 2.0
    # What the moon shows of it from the same side: leather, creased and a little paler over the veins.
    top = np.clip(0.62 + 0.20 * blot + 0.35 * dark - 0.30 * (1 - light), 0.05, 1)
    return np.stack([r, g, b, top], -1)

def shrink(image, n):
    return image.reshape(n, FINE, n, FINE, -1).mean((1, 3))

def plumage():
    """The owl. The left half is one barred feather, root at the top. Then the body, from its pale
    belly to its dark back, and last a disc of the face, from its middle at the top to its dark rim."""
    m = 128 * FINE
    y, x = np.mgrid[0:m, 0:m].astype(np.float32) / m
    noise = np.repeat(np.repeat(rng.normal(0, 1, (64, 64)), m // 64, 0), m // 64, 1)
    pale, tawny, dark = np.array([0.80, 0.70, 0.55]), np.array([0.46, 0.33, 0.21]), np.array([0.13, 0.09, 0.07])
    def blend(a, b, t): return a + (b - a) * np.clip(t, 0, 1)[..., None]
    s = x * 2
    bars = 0.5 + 0.5 * np.sin((y + 0.05 * np.abs(s - 0.5)) * 2 * np.pi * 5.5)
    feather = blend(blend(tawny, dark, (bars - 0.45) * 5), pale, (np.abs(s - 0.5) - 0.40) * 6 + (y - 0.93) * 8)
    feather *= (1 - 0.55 * ridge(s - 0.5, 0.03))[..., None]
    s = (x - 0.5) * 4
    streak = np.clip(noise * 0.35 + np.sin(y * 2 * np.pi * 9) * 0.35, 0, 1)
    body = blend(blend(pale, tawny * 0.8, (s - 0.25) * 1.8), dark, streak * (0.35 + 0.65 * s))
    face = blend(blend(pale * 1.1, tawny * 1.25, (y - 0.25) * 1.4), dark * 0.7, (y - 0.78) * 9)
    face = blend(face, dark, (0.16 - y) * 14)
    return shrink(np.where(x[..., None] < 0.5, feather, np.where(x[..., None] < 0.75, body, face)), 128)

here = pathlib.Path(__file__).parent
skin = Image.fromarray((np.clip(shrink(np.concatenate([half(0), half(1)], 1), N), 0, 1) * 255).astype(np.uint8))
skin.save(here / "skin.webp", "WEBP", quality=80, method=6, exact=True)
FINE = 4
Image.fromarray((np.clip(plumage(), 0, 1) * 255).astype(np.uint8)).save(here / "plumage.webp", "WEBP", quality=70, method=6)
