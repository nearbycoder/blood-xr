"""Paints the skin of a wing and writes it into skin.blood: python3 demos/noctule/skin.py

The left half is the skin between two fingers and the right half the skin of the arm. Across is from
one bone to the next, and down is from the wrist to the free edge. Needs numpy and Pillow.
"""
import base64, io, pathlib, sys
import numpy as np
from PIL import Image

N, FINE = 256, 4
rng = np.random.default_rng(9)
M = N * FINE

def ridge(at, wide):
    return np.exp(-((at / wide) ** 2))

def half(kind):
    y, x = np.mgrid[0:M, 0:M // 2].astype(np.float32)
    s, t = x / (M // 2 - 1), y / (M - 1)
    middle = 4 * s * (1 - s)
    # Blood shows where the skin is thinnest: in the middle, and toward the free edge.
    light = 0.16 + 0.62 * middle ** 0.8 * (0.30 + 0.70 * t) + 0.22 * t ** 5
    # Fibres that run across from bone to bone and sag, as the skin does.
    for k in range(17):
        sag = (k + 0.5) / 17 + 0.055 * middle * (1 if k % 2 else 0.6)
        light *= 1 - 0.20 * ridge(t - sag, 0.0045)
    dark = np.zeros_like(s)
    # Veins leave a bone, wander out and fork.
    def vein(s0, t0, ds, dt, wide, depth):
        n = 150
        px, py = s0, t0
        for i in range(n):
            nonlocal dark
            w = wide * (1 - 0.65 * i / n)
            x0, x1 = int(max((px - 5 * w) * M / 2, 0)), int(min((px + 5 * w) * M / 2 + 1, M // 2))
            y0, y1 = int(max((py - 5 * w) * M, 0)), int(min((py + 5 * w) * M + 1, M))
            if x1 > x0 and y1 > y0:
                d = np.hypot((s[y0:y1, x0:x1] - px), (t[y0:y1, x0:x1] - py) * 2)
                dark[y0:y1, x0:x1] = np.maximum(dark[y0:y1, x0:x1], np.exp(-(d / w) ** 2))
            ds += rng.normal(0, 0.00022)
            px += ds; py += dt
            if not (0.0 <= px <= 1.0 and py <= 1.02): return
            if depth and i in (45, 90):
                vein(px, py, ds + rng.choice([-1, 1]) * 0.0022, dt, w * 0.75, depth - 1)
    for t0, side in [(0.08, 0), (0.22, 1), (0.40, 0), (0.56, 1), (0.72, 0)] if kind == 0 else [(0.05, 0), (0.18, 1), (0.32, 0), (0.46, 1), (0.60, 0), (0.72, 1)]:
        vein(side, t0, 0.0030 * (1 if side == 0 else -1), 0.0030, 0.013, 2)
    light *= 1 - 0.62 * dark
    # Beside a bone the skin is thick, and its free edge is a thin bright hem.
    light *= 0.45 + 0.55 * np.clip(np.minimum(s, 1 - s) / 0.07, 0, 1)
    light += 0.30 * ridge(t - 0.985, 0.012)
    light = np.clip(light, 0, 1)
    r = 0.05 + 0.88 * light ** 1.15
    g = 0.02 + 0.40 * light ** 2.4
    b = 0.05 + 0.24 * light ** 2.0
    return np.stack([r, g, b], -1)

image = np.concatenate([half(0), half(1)], 1)
image = image.reshape(N, FINE, N, FINE, 3).mean((1, 3))
picture = Image.fromarray((np.clip(image, 0, 1) * 255).astype(np.uint8))
if len(sys.argv) > 1: picture.save(sys.argv[1])
out = io.BytesIO()
picture.save(out, "WEBP", quality=60, method=6)
url = "data:image/webp;base64," + base64.b64encode(out.getvalue()).decode()
parts = [url[i:i + 3900] for i in range(0, len(url), 3900)]
text = "/// Written by skin.py.\nnamespace noctule\n\n/// The skin of a wing, as a picture, in parts because a string holds no more.\n"
text += "".join(f'const SKIN_{i}: str = "{p}"\n' for i, p in enumerate(parts))
text += '\nfn skin_picture() -> str { "' + "".join("${SKIN_%d}" % i for i in range(len(parts))) + '" }\n'
pathlib.Path(__file__).with_name("skin.blood").write_text(text)
print(len(url), len(parts))
