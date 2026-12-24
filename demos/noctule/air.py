# Paints air.webp: python3 demos/noctule/air.py. It needs NumPy, Pillow and cwebp, and takes some seconds.
#
# Everything soft in the sky, with moonlight falling on it from the upper right: two heaps of cloud on
# top, a bank of mist across the middle, and four puffs of smoke below. air.blood has the places of them.
import os, subprocess, tempfile
import numpy as np
from PIL import Image

rng = np.random.default_rng(7)


def noise(w, h, size, octaves, stretch=1.0):
    """Value noise, 0 to 1, in blobs of about `size` pixels."""
    out = np.zeros((h, w)); total = 0.0; gain = 1.0
    for o in range(octaves):
        s = max(size / 2 ** o, 1.5)
        gw, gh = int(w / (s * stretch)) + 3, int(h / s) + 3
        g = Image.fromarray(rng.random((gh, gw)).astype(np.float32))
        big = g.resize((int(gw * s * stretch), int(gh * s)), Image.BICUBIC)
        out += gain * np.asarray(big)[: h, : w]
        total += gain; gain *= 0.55
    out /= total
    return np.clip((out - out.mean()) / (out.std() * 5) + 0.5, 0, 1)


def moved(a, dx, dy):
    """`a` slid by whole pixels, with nothing coming in."""
    h, w = a.shape; out = np.zeros_like(a)
    x0, x1 = max(dx, 0), min(w + dx, w); y0, y1 = max(dy, 0), min(h + dy, h)
    if x0 < x1 and y0 < y1: out[y0:y1, x0:x1] = a[y0 - dy:y1 - dy, x0 - dx:x1 - dx]
    return out


def blur(a, r):
    k = np.exp(-np.linspace(-2, 2, 2 * r + 1) ** 2); k /= k.sum()
    a = np.apply_along_axis(np.convolve, 0, a, k, 'same')
    return np.apply_along_axis(np.convolve, 1, a, k, 'same')


def lit(thick, dense, shade, reach, dark, bright):
    """Colour and cover of something `thick`: how much of the light gets there from the upper right."""
    way = np.zeros_like(thick)
    for i in range(1, 15):
        d = i * reach / 14
        way += moved(thick, -int(d * 0.72), int(d * 0.70))
    light = np.exp(-shade * way / 14)
    cover = 1 - np.exp(-dense * thick)
    # The rim, thin enough for the light behind it to come through.
    rim = np.exp(-3.2 * thick) * cover
    k = np.clip(light * (0.75 + 0.25 * cover) + 0.7 * rim * light, 0, 1)[..., None]
    return np.array(dark) * (1 - k) + np.array(bright) * k, cover


def heap(w, h, balls):
    y, x = np.mgrid[0:h, 0:w].astype(float)
    warp = 26
    x2 = x + warp * (noise(w, h, 90, 4) - 0.5) * 4; y2 = y + warp * (noise(w, h, 90, 4) - 0.5) * 4
    thick = np.zeros((h, w))
    for (bx, by, r) in balls:
        d2 = ((x2 - bx * w) ** 2 + (y2 - by * h) ** 2) / (r * w) ** 2
        thick = np.maximum(thick, np.sqrt(np.clip(1 - d2, 0, 1)) * (0.35 + r * 2.4)) + 0.10 * np.sqrt(np.clip(1 - d2, 0, 1))
    base = np.clip((0.84 * h + 70 * (noise(w, h, 120, 4) - 0.5) - y) / (0.30 * h), 0, 1)
    thick *= base * base * (3 - 2 * base)
    # Billows: round where they swell and sharp where they meet.
    fine = 0.62 * (1 - np.abs(2 * noise(w, h, 84, 2) - 1) ** 0.8) + 0.38 * (1 - np.abs(2 * noise(w, h, 34, 3) - 1) ** 0.8)
    fine = blur(fine, 2)
    thick = np.clip(thick - 0.42 * (1 - fine), 0, None) * (0.25 + 1.5 * fine)
    edge = np.clip(np.minimum(np.minimum(x, w - 1 - x), np.minimum(y, h - 1 - y)) / 22, 0, 1)
    return blur(thick * edge, 1)


DARK, BRIGHT = (0.030, 0.042, 0.088), (0.66, 0.76, 0.98)
S = 1024
rgb = np.zeros((S, S, 3)); alpha = np.zeros((S, S))


def put(x, y, picture):
    c, a = picture; h, w = a.shape
    rgb[y:y + h, x:x + w] = c; alpha[y:y + h, x:x + w] = a


put(0, 0, lit(heap(512, 512, [(0.16, .68, .11), (0.30, .60, .15), (0.45, .48, .20), (0.60, .42, .17), (0.72, .58, .17), (0.86, .68, .10), (0.52, .28, .11), (0.40, .66, .16), (0.58, .66, .18)]), 4.0, 6.5, 74, DARK, BRIGHT))
put(512, 0, lit(heap(512, 512, [(0.12, .72, .08), (0.24, .66, .12), (0.36, .62, .13), (0.52, .58, .16), (0.66, .50, .16), (0.76, .62, .14), (0.88, .70, .09), (0.70, .36, .09), (0.44, .70, .12)]), 3.6, 6.5, 66, DARK, BRIGHT))

# Mist: long and low, torn along its top.
h, w = 256, 1024
y, x = np.mgrid[0:h, 0:w].astype(float)
long = noise(w, h, 46, 5, 4.0); top = 0.50 + 0.55 * (noise(w, h, 70, 3, 3.0)[h // 2] - 0.5)
up = 1 - y / h
body = np.clip((top[None, :] - up) / 0.30 + 0.9 * (long - 0.5), 0, 1) * np.clip(up / 0.22, 0, 1)
ends = np.clip(np.minimum(x, w - 1 - x) / 260, 0, 1); ends = ends * ends * (3 - 2 * ends)
put(0, 512, lit(np.clip(body * ends * np.clip((h - 1 - y) / 8, 0, 1), 0, 1) * (0.35 + 0.9 * long), 1.6, 1.3, 40, (0.050, 0.068, 0.125), (0.20, 0.27, 0.43)))

for i in range(4):
    w = h = 256
    y, x = np.mgrid[0:h, 0:w].astype(float)
    n1, n2 = noise(w, h, 60, 4), noise(w, h, 60, 4)
    d = np.hypot(x - 128 + 90 * (n1 - 0.5), y - 128 + 90 * (n2 - 0.5)) / 104
    thick = np.clip(1 - d * d, 0, 1) ** 1.3 * (0.30 + 1.3 * noise(w, h, 44, 5))
    put(256 * i, 768, lit(thick * np.clip(np.minimum(np.minimum(x, 255 - x), np.minimum(y, 255 - y)) / 14, 0, 1), 1.9, 1.7, 70, (0.045, 0.052, 0.090), (0.42, 0.50, 0.68)))

# Where nothing is, the colour of what is next to it, or its edge would be dark from far off.
near = np.stack([blur(rgb[..., c] * (alpha + 1e-4), 3) for c in range(3)], -1) / blur(alpha + 1e-4, 3)[..., None]
rgb = np.where((alpha > 0.02)[..., None], rgb, near)
code = np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * np.clip(rgb, 0, 1) ** (1 / 2.4) - 0.055)
out = np.dstack([code, alpha])
png = os.path.join(tempfile.gettempdir(), 'noctule-air.png')
Image.fromarray(np.uint8(np.clip(out, 0, 1) * 255 + 0.5)).save(png)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'air.webp')
subprocess.run(['cwebp', '-quiet', '-q', '78', '-alpha_q', '82', '-m', '6', '-exact', png, '-o', here], check=True)
print('air.webp, %d KB' % (os.path.getsize(here) // 1024))
