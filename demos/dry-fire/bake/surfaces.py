# What the scripts here share for drawing cloth, wood and leather: noise that joins up, soft edges, stitches, and
# how a relief turns into the way its surface leans and how open it lies.
from forge import *

rng = np.random.default_rng(11)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def grow(field, h, w):
    """A field of numbers made larger, or smaller, smoothly."""
    return np.asarray(Image.fromarray(np.asarray(field, np.float32)).resize((w, h), Image.BICUBIC), np.float64)


def cloud(h, w, *layers, round_=True):
    """Noise that joins up from top to bottom, with (cells down, cells across, how much) for each layer."""
    out = np.zeros((h, w))
    for down, across, much in layers:
        cells = rng.normal(size=(down, across + 3))
        cells = np.concatenate([cells[-3:], cells, cells[:3]]) if round_ else np.pad(cells, ((3, 3), (0, 0)), 'reflect' if down > 3 else 'edge')
        big = grow(cells, int(round(h / down * (down + 6))), int(round(w / across * (across + 3))))
        y0, x0 = int(round(h / down * 3)), int(round(w / across * 1.5))
        out += big[y0:y0 + h, x0:x0 + w] * much
    return out


def soft(field, r, wrap=True):
    """Blurred by about r dots, joined from top to bottom."""
    pad = min(int(r * 3) + 1, field.shape[0])
    f = np.concatenate([field[-pad:], field, field[:pad]]) if wrap else np.pad(field, ((pad, pad), (0, 0)), 'edge')
    f = np.pad(f, ((0, 0), (pad, pad)), 'edge')
    k = np.exp(-0.5 * (np.arange(-pad, pad + 1) / r) ** 2)
    k /= k.sum()
    n = f.shape
    size = [n[0] + 2 * pad, n[1] + 2 * pad]
    y = np.fft.irfft(np.fft.rfft(f, size[0], 0) * np.fft.rfft(k, size[0])[:, None], size[0], 0)[pad:pad + n[0]]
    y = np.fft.irfft(np.fft.rfft(y, size[1], 1) * np.fft.rfft(k, size[1])[None], size[1], 1)[:, pad:pad + n[1]]
    return y[pad:-pad, pad:-pad]


def hollows(relief, *layers):
    """How open each dot is, from how far it lies below what is round it: (dots, how much a millimetre counts)."""
    out = np.ones(relief.shape)
    for r, much in layers:
        out *= np.exp(-np.maximum(soft(relief, r) - relief, 0) * 1000 * much)
    return out


def stitches(along, across, pitch, wide):
    """A row of stitches: dots `across` metres from a line, `along` it."""
    k = np.abs((along / pitch) % 1 - 0.5)
    return np.exp(-(across / wide) ** 2) * smooth(0.46, 0.30, k)


class Sheet:
    """The three pictures, and the patches that are drawn into them."""

    def __init__(self, width, height):
        self.w, self.h = width, height
        self.colour = np.zeros((height, width, 3))
        self.shape = np.full((height, width, 3), 128.0)
        self.shape[:, :, 2] = 255
        self.finish = np.zeros((height, width, 3))

    def put(self, box, lean, colour, open_, rough, metal=0.0, wrap=True, room=(8, 6)):
        """`lean` is how far the surface leans along the picture's x and y. Round the patch lies `room` dots more of the
        same, or its edge would show as a line from afar."""
        x0, y0, w, h = box
        s = slice(y0, y0 + h), slice(x0, x0 + w)
        self.shape[s][:, :, :2] = 128 + lean * 127
        self.colour[s] = np.clip(srgb(np.maximum(colour, 0)), 0, 255)
        self.finish[s][:, :, 0] = np.clip(open_, 0.03, 1) * 255
        self.finish[s][:, :, 1] = np.clip(rough, 0.1, 1) * 255
        self.finish[s][:, :, 2] = np.clip(metal, 0, 1) * 255
        b, a = room
        top = min(b, y0)
        for l in (self.colour, self.shape, self.finish):
            patch = l[s]
            l[y0 - top:y0, x0:x0 + w] = patch[-top:].copy() if wrap and top else patch[:1]
            under = l[y0 + h:y0 + h + b, x0:x0 + w]
            under[:] = patch[:len(under)].copy() if wrap else patch[-1:]
            tall = slice(y0 - top, y0 + h + b)
            l[tall, max(x0 - a, 0):x0] = l[tall, x0:x0 + 1]
            l[tall, x0 + w:x0 + w + a] = l[tall, x0 + w - 1:x0 + w]

    def write(self, folder, quality):
        write_pictures(folder, (self.colour, self.shape, self.finish), quality)
