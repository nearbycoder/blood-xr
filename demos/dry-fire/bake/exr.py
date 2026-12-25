# Reads the pictures that Blender writes: EXR in one part, by lines, packed with ZIP.
import struct
import zlib
from pathlib import Path

import numpy as np


def read(path):
    """{channel: rows of numbers}."""
    b = Path(path).read_bytes()
    i, head = 8, {}

    def word(i):
        j = b.index(b'\0', i)
        return b[i:j].decode(), j + 1

    while b[i]:
        name, i = word(i)
        _, i = word(i)
        n, = struct.unpack_from('<i', b, i)
        head[name] = b[i + 4:i + 4 + n]
        i += 4 + n
    i += 1
    channels, d, k = [], head['channels'], 0
    while d[k]:
        j = d.index(b'\0', k)
        channels.append((d[k:j].decode(), struct.unpack_from('<i', d, j + 1)[0]))
        k = j + 17
    x0, y0, x1, y1 = struct.unpack('<4i', head['dataWindow'])
    w, h = x1 - x0 + 1, y1 - y0 + 1
    rows = {0: 1, 2: 1, 3: 16}[head['compression'][0]]
    size = [2 if t == 1 else 4 for _, t in channels]
    out = {c: np.zeros((h, w), np.float32) for c, _ in channels}
    for o in struct.unpack_from(f'<{(h + rows - 1) // rows}Q', b, i):
        y, s = struct.unpack_from('<2i', b, o)
        raw = b[o + 8:o + 8 + s]
        many = min(rows, h - (y - y0))
        if s < sum(size) * w * many:
            t = np.frombuffer(zlib.decompress(raw), np.uint8).astype(np.int64)
            t = (np.cumsum(t - 128) + 128).astype(np.uint8)
            u = np.empty_like(t)
            half = (len(t) + 1) // 2
            u[0::2], u[1::2] = t[:half], t[half:]
            raw = u.tobytes()
        k = 0
        for r in range(many):
            for (c, t), q in zip(channels, size):
                out[c][y - y0 + r] = np.frombuffer(raw, '<f2' if t == 1 else '<f4', w, k)
                k += q * w
    return out
