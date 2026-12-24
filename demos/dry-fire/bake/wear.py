# Makes what the player wears: python3 wear.py <sleeve.npy> <folder to write>
#
# Everything here is a tube: so many points around, so many along. Each is worked out finely, and then drawn with
# few triangles and pictures that hold the rest. sleeve.py lets the cloth fall; the glove is drawn up below.
import sys
from forge import *

W, H = 1536, 1024
rng = np.random.default_rng(11)
colour = np.zeros((H, W, 3))
shape = np.full((H, W, 3), 128.0)
shape[:, :, 2] = 255
finish = np.zeros((H, W, 3))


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
        cells = np.concatenate([cells[-3:], cells, cells[:3]]) if round_ else np.pad(cells, ((3, 3), (0, 0)), 'reflect')
        big = grow(cells, int(round(h / down * (down + 6))), int(round(w / across * (across + 3))))
        y0, x0 = int(round(h / down * 3)), int(round(w / across * 1.5))
        out += big[y0:y0 + h, x0:x0 + w] * much
    return out


def soft(field, r, wrap=True):
    """Blurred by about r dots, joined from top to bottom."""
    pad = int(r * 3) + 1
    f = np.concatenate([field[-pad:], field, field[:pad]]) if wrap else np.pad(field, ((pad, pad), (0, 0)), 'edge')
    f = np.pad(f, ((0, 0), (pad, pad)), 'edge')
    k = np.exp(-0.5 * (np.arange(-pad, pad + 1) / r) ** 2)
    k /= k.sum()
    n = f.shape
    size = [n[0] + 2 * pad, n[1] + 2 * pad]
    y = np.fft.irfft(np.fft.rfft(f, size[0], 0) * np.fft.rfft(k, size[0])[:, None], size[0], 0)[pad:pad + n[0]]
    y = np.fft.irfft(np.fft.rfft(y, size[1], 1) * np.fft.rfft(k, size[1])[None], size[1], 1)[:, pad:pad + n[1]]
    return y[pad:-pad, pad:-pad]


def normals(at, wrap=True):
    """Of a grid of points, rows around and columns along; and the way along each row's and column's direction."""
    p = np.concatenate([at[-1:], at, at[:1]]) if wrap else np.pad(at, ((1, 1), (0, 0), (0, 0)), 'reflect', reflect_type='odd')
    around = p[2:] - p[:-2]
    along = np.gradient(at, axis=1)
    n = unit(np.cross(along, around))
    # Outwards, whichever way the tube was drawn.
    out = at - at.mean(0, keepdims=True)
    return n * (1 if (n * out).sum() > 0 else -1), unit(along)


def wear(at, relief, box, rows, cols, look, bends=False):
    """Draws one tube. `at` is a fine grid of places [around, along, 3], `relief` what stands out of it in metres.
    `box` is its place in the picture, `rows` and `cols` where the few triangles have their corners, from 0 to 1.
    What `bends` keeps its directions around it, which hold better when the shader curls it up.
    Returns the triangles."""
    x0, y0, w, h = box
    # A row more at the bottom that repeats the first, so the picture closes.
    fine = np.stack([grow(np.concatenate([at[-4:, :, k], at[:, :, k], at[:4, :, k]]), round(h * (at.shape[0] + 8) / at.shape[0]), w) for k in range(3)], 2)
    top = round(h * 4 / at.shape[0])
    fine = fine[top:top + h]
    n, _ = normals(fine)
    high, _ = normals(fine + n * relief[:, :, None])
    # The few corners, and what the triangles between them look like to the light.
    ri = np.minimum((np.asarray(rows) * h).round().astype(int), h)
    ci = np.minimum((np.asarray(cols) * (w - 1)).round().astype(int), w - 1)
    calm = np.stack([soft(fine[:, :, k], 11) for k in range(3)], 2)
    calm[:, :3], calm[:, -3:] = fine[:, :3], fine[:, -3:]
    low_n, low_t = normals(np.stack([soft(fine[:, :, k], 9) for k in range(3)], 2))
    if bends:
        low_t = np.cross(low_n, low_t)
    P, N, T = (f[np.ix_(ri % h, ci)] for f in (calm, low_n, low_t))
    # Between the corners the shader blends the normals and tangents: do the same for each dot.
    def blend(F):
        y = np.arange(h) + 0.5
        x = np.arange(w) + 0.0
        j = np.clip(np.searchsorted(ri, y, 'right') - 1, 0, len(ri) - 2)
        i = np.clip(np.searchsorted(ci, x, 'right') - 1, 0, len(ci) - 2)
        fy = ((y - ri[j]) / (ri[j + 1] - ri[j]))[:, None, None]
        fx = ((x - ci[i]) / np.maximum(ci[i + 1] - ci[i], 1))[None, :, None]
        a, b = F[j][:, i], F[j][:, i + 1]
        c, d = F[j + 1][:, i], F[j + 1][:, i + 1]
        return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
    n = unit(blend(N))
    t = blend(T)
    t = unit(t - n * (n * t).sum(2, keepdims=True))
    b = np.cross(n, t)
    lean = np.stack([(high * t).sum(2), (high * b).sum(2)], 2)
    lean *= look.get('flat', 1)
    lean *= np.minimum(1, 0.94 / np.maximum(np.linalg.norm(lean, axis=2, keepdims=True), 1e-6))
    shape[y0:y0 + h, x0:x0 + w, :2] = 128 + lean * 127
    colour[y0:y0 + h, x0:x0 + w] = np.clip(srgb(np.maximum(look['colour'], 0)), 0, 255)
    finish[y0:y0 + h, x0:x0 + w, 0] = np.clip(look['open'], 0.03, 1) * 255
    finish[y0:y0 + h, x0:x0 + w, 1] = np.clip(look['rough'], 0.1, 1) * 255
    finish[y0:y0 + h, x0:x0 + w, 2] = 0
    # Round the patch lies more of the same, or its edge would show as a line from afar.
    for l in (colour, shape, finish):
        patch = l[y0:y0 + h, x0:x0 + w]
        l[y0 - 8:y0, x0:x0 + w], l[y0 + h:y0 + h + 8, x0:x0 + w] = patch[-8:].copy(), patch[:8].copy()
        l[y0 - 8:y0 + h + 8, x0 - 6:x0], l[y0 - 8:y0 + h + 8, x0 + w:x0 + w + 6] = l[y0 - 8:y0 + h + 8, x0:x0 + 1], l[y0 - 8:y0 + h + 8, x0 + w - 1:x0 + w]
    uv = np.stack(np.meshgrid((x0 + 0.5 + ci) / W, (y0 + ri) / H), 2)
    v = np.concatenate([P, N, uv, T, np.ones(P.shape[:2] + (1,))], 2)
    a, b, c, d = v[:-1, :-1], v[:-1, 1:], v[1:, 1:], v[1:, :-1]
    tri = np.concatenate([np.stack([a, b, c], 2).reshape(-1, 3, 12), np.stack([a, c, d], 2).reshape(-1, 3, 12)])
    # Seen from where the normals point.
    f = np.cross(tri[:, 1, AT] - tri[:, 0, AT], tri[:, 2, AT] - tri[:, 0, AT])
    wrong = (f * tri[:, :, NORMAL].mean(1)).sum(1) < 0
    tri[wrong] = tri[wrong][:, ::-1]
    return tri[np.linalg.norm(f, axis=1) > 1e-10]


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


# ── The sleeve ──────────────────────────────────────────────────────────────────────────────────

# Where the wrist turns, in the hand's own space.
JOINT = np.array([0.0318, -0.0098, 0.1205])


def ring(points, x, y, z):
    a = np.arange(points) / points * 2 * np.pi
    return np.stack([x * np.cos(a), y * np.sin(a), np.full(points, z)], 1)


def evenly(at, n):
    """The same tube with n columns, as far apart from each other all along the cloth, and how long that is."""
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(at, axis=1), axis=2).mean(0))])
    even = np.linspace(0, run[-1], n)
    return np.stack([np.stack([np.interp(even, run, at[i, :, k]) for i in range(len(at))]) for k in range(3)], 2), run


def twill(h, w, s, turn_):
    """Ridges that run askew, one thread over two."""
    pitch = 0.00135
    ridge = np.sin(2 * np.pi * (s / pitch + turn_ / (2 * np.pi) * round(2 * np.pi * 0.034 / pitch)))
    slub = cloud(h, w, (300, max(w // 11, 8), 0.5), (90, max(w // 3, 8), 0.4))
    return ridge, slub


CLOTH, FADED, THREAD = (np.array(c)[None, None] for c in ((0.074, 0.096, 0.112), (0.185, 0.210, 0.222), (0.30, 0.235, 0.13)))


def sleeve():
    fallen = np.load(sys.argv[1]).astype(np.float64).transpose(1, 0, 2)
    # The solver leaves a little rattle from one point to the next.
    fallen = np.stack([soft(fallen[:, :, k], 1.1) for k in range(3)], 2)
    box = (176, 8, 844, 736)
    w, h = box[2], box[3]
    # Rows are places down the length of the cloth, but the cloth is pushed together: spread them evenly.
    fallen, _ = evenly(fallen, 400)
    points = len(fallen)
    # In front it goes on as part of a ball that sits in the cuff, so that the wrist can turn without a gap.
    ball = [ring(points, 0.0312 * math.cos(q), 0.0348 * math.cos(q), 0.034 * math.sin(q)) for q in np.radians(np.linspace(-56, -2, 26))]
    ball = np.stack(ball, 1)
    # At the elbow it closes.
    n = fallen.shape[1]
    t = np.linspace(0, 1, n)
    dome = np.sqrt(np.clip(1 - np.clip((t - 0.90) / 0.10, 0, 1) ** 2, 0, 1))
    fallen[:, :, :2] *= dome[None, :, None]
    at, run = evenly(np.concatenate([ball, fallen[:, 3:]], 1), 700)
    long, seat = run[-1], run[25]
    print('sleeve', long, 'm of cloth')
    s = np.linspace(0, long, w)[None].repeat(h, 0)
    turn_ = (np.arange(h) / h * 2 * np.pi)[:, None].repeat(w, 1)
    ridge, slub = twill(h, w, s, turn_)
    relief = ridge * 0.000014 + slub * 0.000016
    # A flat seam the length of the arm, sewn down twice. The cloth draws up a little along it.
    side = ((turn_ - 0.55 + np.pi) % (2 * np.pi) - np.pi) * 0.038
    relief += 0.0007 * smooth(-0.0060, -0.0052, side) * smooth(0.0068, 0.0060, side) - 0.0006 * np.exp(-(((side + 0.0056) / 0.0007) ** 2))
    thread = np.maximum(stitches(s, side + 0.0036, 0.0030, 0.00036), stitches(s, side - 0.0040, 0.0030, 0.00036))
    relief += 0.00035 * np.exp(-(side / 0.012) ** 2) * cloud(h, w, (5, 60, 1.0))
    # Gathers where it is sewn into the cuff.
    pull = np.sin(turn_ * 19 + 1.6 * cloud(h, w, (7, 9, 0.6))) * smooth(seat + 0.030, seat + 0.002, s)
    relief += pull * 0.0009
    relief += thread * 0.00030 - 0.00022 * (np.exp(-((side + 0.0036) / 0.0009) ** 2) + np.exp(-((side - 0.0040) / 0.0009) ** 2))
    # How the folds shade themselves, from the cloth as it fell.
    full = np.stack([grow(at[:, :, k], h, w) for k in range(3)], 2)
    calm = np.stack([soft(full[:, :, k], 26) for k in range(3)], 2)
    n, _ = normals(calm)
    fold = ((full - calm) * n).sum(2)
    open_ = np.clip(1 - np.maximum(-fold, 0) * 130, 0.38, 1) * hollows(fold, (9, 0.16)) * hollows(relief, (3, 2.2), (8, 0.8))
    open_ *= 0.45 + 0.55 * smooth(seat - 0.004, seat + 0.012, s)
    dirt = cloud(h, w, (5, 7, 0.55), (14, 20, 0.35), (50, 70, 0.2))
    k = np.clip(0.18 + np.clip(fold * 420, 0, 1) * 0.42 + dirt * 0.10 + slub * 0.05 + ridge * 0.05 + pull * 0.10, 0, 1)[:, :, None]
    c = CLOTH * (1 - k) + FADED * k
    c = c * (1 - thread[:, :, None]) + THREAD * thread[:, :, None]
    steps = list(np.linspace(0, seat / long, 5)) + list(np.linspace(seat / long, 1, 46)[1:])
    return wear(at + JOINT, relief, box, np.linspace(0, 1, 37), steps, dict(colour=c, open=open_, rough=np.full((h, w), 0.92), flat=0.70))


def cuff():
    """A flat band, a little too wide for the wrist, which goes where the hand goes."""
    box = (14, 8, 150, 736)
    w, h = box[2], box[3]
    line = [(0.0252, 0.0290, -0.0180), (0.0266, 0.0304, -0.0225), (0.0284, 0.0322, -0.0240), (0.0304, 0.0342, -0.0238), (0.0314, 0.0352, -0.0226)]
    line += [(0.0318 + 0.0016 * t, 0.0356 + 0.0016 * t, -0.021 + 0.025 * t) for t in np.linspace(0, 1, 24)]
    line += [(0.0331, 0.0369, 0.0052), (0.0318, 0.0356, 0.0056), (0.0300, 0.0338, 0.0020)]
    at, run = evenly(np.stack([ring(96, *p) for p in line], 1), 200)
    long, front, rear = run[-1], run[4], run[4 + 24]
    s = np.linspace(0, long, w)[None].repeat(h, 0)
    turn_ = (np.arange(h) / h * 2 * np.pi)[:, None].repeat(w, 1)
    round_ = 0.034 * turn_
    ridge, slub = twill(h, w, s, turn_)
    relief = ridge * 0.000014 + slub * 0.000016
    out = smooth(front - 0.001, front + 0.001, s) * smooth(rear + 0.001, rear - 0.001, s)
    thread = np.zeros((h, w))
    for z in (front + 0.0030, rear - 0.0026):
        thread = np.maximum(thread, out * stitches(round_, s - z, 2 * np.pi * 0.034 / 74, 0.00036))
        relief -= out * 0.00022 * np.exp(-((s - z) / 0.0009) ** 2)
    # The slit, where one end lies over the other, and a button.
    over = ((turn_ - 2.35 + np.pi) % (2 * np.pi) - np.pi) * 0.034
    relief += out * 0.0011 * smooth(-0.0004, 0.0004, over) * smooth(0.030, 0.018, over)
    relief -= out * 0.0007 * np.exp(-((over + 0.0006) / 0.0008) ** 2)
    mid = (front + rear) / 2
    r = np.hypot(over - 0.0095, s - mid)
    button = smooth(0.0062, 0.0057, r)
    relief += button * (0.0019 - 0.0008 * smooth(0.0046, 0.0030, r)) - (1 - button) * 0.0005 * np.exp(-((r - 0.0072) / 0.0012) ** 2)
    holes = np.zeros((h, w))
    for dx in (-1, 1):
        for dy in (-1, 1):
            holes = np.maximum(holes, smooth(0.0010, 0.0006, np.hypot(over - 0.0095 - dx * 0.0013, s - mid - dy * 0.0013)))
    relief += thread * 0.00030 - holes * 0.0012
    dirt = cloud(h, w, (5, 3, 0.55), (14, 5, 0.35), (50, 12, 0.2))
    k = np.clip(0.18 + 0.5 * (np.exp(-((s - front) / 0.0016) ** 2) + np.exp(-((s - rear) / 0.0016) ** 2)) + dirt * 0.10 + slub * 0.05 + ridge * 0.05, 0, 1)[:, :, None]
    # Dust and gun oil, where it lies on the bench.
    c = (CLOTH * (1 - k) + FADED * k) * (1 - np.clip(0.22 * (0.8 + dirt), 0, 0.45))[:, :, None]
    c = c * (1 - thread[:, :, None]) + THREAD * thread[:, :, None]
    c = c * (1 - button[:, :, None]) + np.array([0.070, 0.045, 0.028]) * (button * (1 - holes * 0.8))[:, :, None]
    open_ = hollows(relief, (3, 2.2), (8, 0.8)) * (0.30 + 0.70 * smooth(front - 0.004, front + 0.0003, s)) * (0.4 + 0.6 * smooth(rear + 0.002, rear, s))
    steps = [0, run[2] / long, front / long, (front + 0.004) / long, mid / long, (rear - 0.002) / long, (rear + 0.0012) / long, 1]
    return wear(at + JOINT, relief, box, np.linspace(0, 1, 29), steps, dict(colour=c, open=open_, rough=0.92 - button * 0.52))


# ── The glove ───────────────────────────────────────────────────────────────────────────────────

# Across the hand: z, the middle, and half its thickness and height. From behind the wrist forward.
SLICES = np.array([
    (0.1250, 0.0318, -0.0098, 0.0010, 0.0010), (0.1240, 0.0318, -0.0098, 0.0150, 0.0170), (0.1180, 0.0318, -0.0098, 0.0236, 0.0274),
    (0.1050, 0.0314, -0.0090, 0.0240, 0.0290),
    (0.0900, 0.0310, -0.0072, 0.0222, 0.0290), (0.0700, 0.0302, -0.0045, 0.0212, 0.0340), (0.0460, 0.0305, -0.0015, 0.0190, 0.0398),
    (0.0200, 0.0318, 0.0010, 0.0162, 0.0432), (-0.0020, 0.0332, 0.0015, 0.0140, 0.0440), (-0.0130, 0.0336, 0.0015, 0.0122, 0.0428),
    (-0.0205, 0.0336, 0.0015, 0.0094, 0.0400), (-0.0245, 0.0336, 0.0015, 0.0050, 0.0360), (-0.0258, 0.0336, 0.0015, 0.0005, 0.0320)])
KNUCKLE_Y, KNUCKLE_Z = (0.034, 0.012, -0.010, -0.031), (-0.016, -0.019, -0.016, -0.010)


def glove():
    box = (1036, 8, 492, 736)
    w, h = box[2], box[3]
    # Even steps along the skin.
    step = np.hypot(np.diff(SLICES[:, 0]), np.diff(SLICES[:, 3]) * 0.7)
    run = np.concatenate([[0], np.cumsum(step)])
    u = np.linspace(0, run[-1], w)
    line = np.stack([np.interp(u, run, SLICES[:, k]) for k in range(5)], 1)
    keep = line.copy()
    for k in range(5):
        line[:, k] = soft(np.repeat(line[:, k][None], 32, 0), 7)[0]
    line[:6], line[-6:] = keep[:6], keep[-6:]
    z = line[:, 0][None].repeat(h, 0)
    a = (np.arange(h) / h * 2 * np.pi)[:, None].repeat(w, 1)
    c, q = np.cos(a), np.sin(a)
    # Rounder at the wrist than over the hand.
    p = 2.05 + 0.65 * smooth(0.10, 0.05, z)
    k = (np.abs(c) ** p + np.abs(q) ** p) ** (-1 / p)
    thick, high = line[:, 3][None], line[:, 4][None]
    x, y = c * k * thick, q * k * high
    back = smooth(-0.1, 0.5, c)
    palm = smooth(0.1, -0.5, c)
    wy = y + line[:, 2][None]
    # Knuckles, and the bones that run to them.
    out = np.zeros((h, w))
    for ky, kz in zip(KNUCKLE_Y, KNUCKLE_Z):
        out += back * 0.0046 * np.exp(-((wy - ky) / 0.0088) ** 2 - ((z - kz - 0.006) / 0.013) ** 2)
        lean = (ky - 0.001) * (1 - np.clip(z, 0, 0.09) * 4.5)
        out += back * 0.0013 * np.exp(-((wy - lean) / 0.0052) ** 2) * smooth(-0.004, 0.012, z) * smooth(0.075, 0.03, z)
        out -= palm * 0.0010 * np.exp(-((wy - ky - 0.011) / 0.003) ** 2) * smooth(0.018, 0.0, z)
    # The balls of the thumb and of the little finger, and the hollow between them.
    out += palm * 0.0062 * np.exp(-((wy - 0.016) / 0.016) ** 2 - ((z - 0.058) / 0.026) ** 2)
    out += palm * 0.0042 * np.exp(-((wy + 0.024) / 0.013) ** 2 - ((z - 0.052) / 0.028) ** 2)
    out += palm * 0.0024 * np.exp(-((z - 0.000) / 0.009) ** 2) * smooth(0.045, 0.036, np.abs(wy))
    out -= palm * 0.0020 * np.exp(-((wy + 0.004) / 0.013) ** 2 - ((z - 0.030) / 0.016) ** 2)
    r = np.hypot(x, y)
    x, y = x * (1 + out / np.maximum(r, 1e-4) * (thick > 0.004)), y * (1 + out / np.maximum(r, 1e-4) * (thick > 0.004))
    at = np.stack([x + line[:, 1][None], y + line[:, 2][None], z], 2)
    # The thumb's own bone grows out of the heel of the hand: push the skin out to a thick rod from here to there.
    heel, root = np.array([0.0295, -0.004, 0.082]), np.array([0.026, 0.0200, 0.0400])
    centre = np.stack([line[:, 1][None].repeat(h, 0), line[:, 2][None].repeat(h, 0), z], 2)
    ray = at - centre
    r = np.linalg.norm(ray, axis=2)
    ray = ray / np.maximum(r, 1e-6)[:, :, None]
    along = np.clip(((at - heel) @ (root - heel)) / ((root - heel) @ (root - heel)), 0, 1.0)
    best = r.copy()
    for grow_ in np.linspace(0, 0.016, 33):
        far = r + grow_
        spot = centre + ray * far[:, :, None]
        t = np.clip(((spot - heel) @ (root - heel)) / ((root - heel) @ (root - heel)), 0, 1)
        d = np.linalg.norm(spot - (heel + (root - heel) * t[:, :, None]), axis=2) - (0.0185 + (0.0148 - 0.0185) * t)
        best = np.where((d < 0) & (thick > 0.01), np.maximum(best, far), best)
    best = r + soft(best - r, 9)
    at = centre + ray * best[:, :, None]
    mm = 0.034 * a
    # ── What it is made of
    relief = np.zeros((h, w))
    leather = palm.copy()
    # A wavy edge between the leather and the cloth back, sewn down twice.
    edge = c + 0.10 * np.sin(z * 70) + 0.15 * smooth(0.02, -0.02, z)
    leather = smooth(0.01, -0.01, edge)
    dist = edge * 0.030
    relief += leather * 0.0007
    thread = np.maximum(stitches(z, dist + 0.0022, 0.0026, 0.00034), stitches(z, dist + 0.0044, 0.0026, 0.00034)) * smooth(0.0705, 0.067, z)
    relief -= 0.0003 * np.exp(-((dist + 0.0022) / 0.0008) ** 2) * smooth(0.0705, 0.067, z)
    # Cloth of the back: a fine rib across, stretched at the knuckles.
    rib = np.sin(z / 0.00155 * 2 * np.pi) * (1 - leather)
    relief += rib * 0.00006
    # Pads over the back of the hand: rubber, in four strips.
    pads = np.zeros((h, w))
    for ky, kz in zip(KNUCKLE_Y, KNUCKLE_Z):
        lean = (ky - 0.001) * (1 - np.clip(z, 0, 0.09) * 3.2)
        half = 0.0062
        d = np.maximum(np.abs(wy - lean) - half + 0.003, 0) ** 2 + np.maximum(np.abs(z - 0.024) - 0.013 + 0.003, 0) ** 2
        pads = np.maximum(pads, smooth(0.0034, 0.0027, np.sqrt(d)))
        # And a bigger one on each knuckle.
        d = np.hypot((wy - ky) / 0.0092, (z - kz - 0.007) / 0.0118)
        pads = np.maximum(pads, smooth(1.0, 0.93, d))
    pads *= smooth(0.15, 0.35, c)
    around_ = soft(pads, 4)
    relief += pads * 0.0013 + around_ * 0.0006 - 0.0005 * (around_ * (1 - pads))
    grip = pads * (np.sin(z / 0.0026 * 2 * np.pi) > 0.72)
    relief -= grip * 0.0004
    # Creases of the palm, and small ones everywhere in the leather.
    crease = np.zeros((h, w))
    for (y0, z0), (y1, z1), bow, deep in (((0.036, 0.012), (-0.030, 0.026), 0.007, 1), ((0.030, 0.002), (-0.036, 0.010), -0.004, 0.8), ((0.030, 0.018), (0.004, 0.078), -0.012, 1.1), ((0.010, 0.030), (-0.024, 0.060), 0.004, 0.5)):
        t = np.clip(((wy - y0) * (y1 - y0) + (z - z0) * (z1 - z0)) / ((y1 - y0) ** 2 + (z1 - z0) ** 2), 0, 1)
        off = np.hypot(wy - y0 - t * (y1 - y0), z - z0 - t * (z1 - z0) - bow * np.sin(np.pi * t))
        crease = np.maximum(crease, deep * np.exp(-(off / 0.0011) ** 2) * np.sin(np.pi * np.clip(t, 0.04, 0.96)) ** 0.4)
    veins = cloud(h, w, (110, 76, 0.7), (200, 140, 0.4))
    small = np.exp(-(veins / 0.13) ** 2)
    relief += leather * (-0.0011 * crease - 0.00007 * small + 0.00006 * cloud(h, w, (240, 160, 1.0)))
    # Wrinkles across the wrist, where it bends.
    wr = cloud(h, w, (9, 50, 0.6), (18, 90, 0.4))
    relief += 0.0008 * wr * np.exp(-((z - 0.064) / 0.013) ** 2)
    # The strap: a band with a hem, held by a tab on the back of the wrist.
    strap = smooth(0.0715, 0.0723, z) * smooth(0.0945, 0.0937, z)
    relief += strap * 0.0016 - 0.0007 * (np.exp(-((z - 0.0709) / 0.0010) ** 2) + np.exp(-((z - 0.0951) / 0.0010) ** 2))
    thread = np.maximum(thread, strap * np.maximum(stitches(mm, z - 0.0742, 2 * np.pi * 0.034 / 84, 0.00034), stitches(mm, z - 0.0918, 2 * np.pi * 0.034 / 84, 0.00034)))
    rib2 = strap * np.sin(mm / 0.0014 * 2 * np.pi)
    relief += rib2 * 0.00005
    b = ((a - 0.35 + np.pi) % (2 * np.pi) - np.pi) * 0.030
    d = np.sqrt(np.maximum(np.abs(b) - 0.0115, 0) ** 2 + np.maximum(np.abs(z - 0.0830) - 0.0065, 0) ** 2)
    tab = smooth(0.0032, 0.0026, d) * smooth(0.0, 0.2, c)
    relief += tab * 0.0014 - 0.0005 * soft(tab, 4) * (1 - tab)
    ring = np.exp(-((d - 0.0012) / 0.00035) ** 2) * tab
    thread = np.maximum(thread * (1 - tab), ring * smooth(0.46, 0.30, np.abs(((np.arctan2(z - 0.0830, b) * 7) % 1) - 0.5)))
    relief += thread * 0.00026
    # ── Colours
    dirt = cloud(h, w, (5, 6, 0.55), (14, 18, 0.35), (50, 60, 0.25))
    c_back = np.array([0.062, 0.066, 0.050]) * (1 + rib * 0.16 + dirt * 0.14)[:, :, None]
    high_spots = np.clip(palm * (out * 160), 0, 1)
    dark = np.clip(0.30 + 0.25 * dirt + 0.5 * crease + 0.10 * small + 0.35 * np.exp(-((wy - 0.012) / 0.014) ** 2 - ((z - 0.006) / 0.012) ** 2), 0, 0.85)
    c_leather = np.array([0.30, 0.170, 0.078]) * (1 - dark * 0.72)[:, :, None] * (1 + 0.25 * high_spots)[:, :, None]
    c = c_back * (1 - leather[:, :, None]) + c_leather * leather[:, :, None]
    black = np.array([0.026, 0.027, 0.026]) * (1 + dirt * 0.2 + 0.8 * np.clip(relief - soft(relief, 3), 0, 1) * 2000)[:, :, None]
    c = c * (1 - pads[:, :, None]) + black * pads[:, :, None]
    c = c * (1 - strap[:, :, None]) + np.array([0.034, 0.036, 0.031]) * (1 + rib2 * 0.18 + dirt * 0.1)[:, :, None] * strap[:, :, None]
    c = c * (1 - tab[:, :, None]) + np.array([0.20, 0.105, 0.045]) * (1 + dirt * 0.22)[:, :, None] * tab[:, :, None]
    c = c * (1 - thread[:, :, None]) + np.array([0.34, 0.27, 0.16]) * thread[:, :, None]
    rough = 0.90 - leather * (0.30 - 0.10 * dirt) - pads * 0.30 - tab * 0.28
    open_ = hollows(relief, (3, 1.3), (9, 0.45)) * (1 - 0.55 * leather * crease)
    # Between the thumb's ball and the palm, and in between the bases of the fingers.
    open_ *= 1 - 0.55 * smooth(-0.012, -0.024, z)
    steps = [0, 0.05] + list(np.linspace(0.11, 0.90, 21)) + [0.93, 0.955, 0.975, 1]
    return wear(at, relief, box, np.linspace(0, 1, 33), steps, dict(colour=c, open=open_, rough=rough))


# ── The fingers ─────────────────────────────────────────────────────────────────────────────────

def finger(kind):
    """A length of finger, one across at the skin and from 0 to 1 long, for MATF_TUBE. +Y is the side it bends to."""
    i = ('bone', 'joint', 'tip').index(kind)
    box = (8 + i * 344, 764, 324, 244)
    w, h = box[2], box[3]
    a = (np.arange(h) / h * 2 * np.pi)[:, None].repeat(w, 1)
    t = np.linspace(0, 1, w)[None].repeat(h, 0)
    long = {'bone': 0.018, 'joint': 0.017, 'tip': 0.020}[kind]
    R = 0.010
    z, mm = t * long, a * R
    if kind == 'tip':
        # The last two fifths are a rounded end, a little flat on the side that feels.
        start = 0.56
        k = np.clip((t - start) / (1 - start), 0, 1)
        radius = np.sqrt(np.clip(1 - k ** 2.3, 0, 1))
    else:
        radius = np.ones((h, w))
    flat = 1 - 0.05 * np.maximum(np.sin(a), 0) ** 2
    at = np.stack([np.cos(a) * radius, np.sin(a) * radius * flat, t], 2)
    inner = np.sin(a)
    dirt = cloud(h, w, (6, 6, 0.6), (18, 20, 0.4), (60, 70, 0.25))
    leather = np.ones((h, w)) if kind == 'tip' else smooth(-0.02, 0.02, inner + 0.12)
    dist = (inner + 0.12) * R
    relief = leather * 0.0006
    thread = np.zeros((h, w))
    if kind == 'bone':
        thread = np.maximum(stitches(z + 0.0011, dist - 0.0016, long / 8, 0.00034), 0)
        relief -= 0.0003 * np.exp(-((dist - 0.0016) / 0.0007) ** 2)
    rib = np.sin(z / 0.0015 * 2 * np.pi) * (1 - leather)
    relief += rib * 0.00006
    veins = cloud(h, w, (36, 48, 0.7), (70, 90, 0.4))
    small = np.exp(-(veins / 0.13) ** 2)
    relief -= leather * 0.00007 * small
    pad = np.zeros((h, w))
    crease = np.zeros((h, w))
    if kind == 'bone':
        # A strip of rubber along the back.
        d = np.hypot(np.maximum(np.abs((a - 1.5 * np.pi + np.pi) % (2 * np.pi) - np.pi) * R - 0.0040, 0), np.maximum(np.abs(z - long / 2) - 0.0050, 0))
        pad = smooth(0.0020, 0.0014, d)
        relief += pad * 0.0009 - 0.0004 * soft(pad, 5) * (1 - pad)
        relief -= pad * (np.sin(z / 0.0026 * 2 * np.pi) > 0.72) * 0.0003
    if kind == 'joint':
        # The leather gathers inside the bend, and the cloth stretches over the outside.
        for at_, deep in ((0.24, 0.7), (0.5, 1.0), (0.76, 0.7)):
            wave = at_ + 0.03 * np.sin(a * 5 + at_ * 9)
            crease = np.maximum(crease, deep * np.exp(-((t - wave) * long / 0.0011) ** 2) * smooth(0.0, 0.6, inner))
        relief -= crease * 0.0012
        for n in range(5):
            relief += 0.00020 * np.exp(-((t - 0.18 - n * 0.16) * long / 0.0009) ** 2) * smooth(-0.3, -0.8, inner)
    if kind == 'tip':
        # A cap of leather, sewn on: the seam runs round behind the nail and over the end.
        ring = t - 0.10 - 0.05 * np.cos(a * 1.0 + np.pi / 2)
        thread = stitches(mm, (ring - 0.06) * long, 2 * np.pi * R / 26, 0.00034)
        relief -= 0.0005 * np.exp(-(ring * long / 0.0005) ** 2)
        relief += 0.0005 * smooth(0.0, 0.02, ring)
        over = np.exp(-((np.sin(a) + 0.35) * R / 0.0006) ** 2) * smooth(0.35, 0.5, t)
        relief -= over * 0.0005
        thread = np.maximum(thread, stitches(z, (np.sin(a) + 0.35) * R - 0.0013, long / 9, 0.00034) * smooth(0.28, 0.34, t) * smooth(0.93, 0.86, t))
    relief += thread * 0.00024
    dark = np.clip(0.30 + 0.26 * dirt + 0.6 * crease + 0.10 * small + (0.35 * smooth(0.45, 0.8, t) * smooth(0, 0.8, inner) if kind == 'tip' else 0), 0, 0.85)
    c = np.array([0.30, 0.170, 0.078]) * (1 - dark * 0.72)[:, :, None]
    cloth_ = np.array([0.062, 0.066, 0.050]) * (1 + rib * 0.16 + dirt * 0.12)[:, :, None]
    c = cloth_ * (1 - leather[:, :, None]) + c * leather[:, :, None]
    c = c * (1 - pad[:, :, None]) + np.array([0.026, 0.027, 0.026]) * pad[:, :, None]
    c = c * (1 - thread[:, :, None]) + np.array([0.34, 0.27, 0.16]) * thread[:, :, None]
    open_ = hollows(relief, (3, 1.2), (8, 0.4)) * (1 - 0.6 * crease)
    rough = 0.90 - leather * (0.30 - 0.10 * dirt) - pad * 0.3
    # The relief is in metres and this tube is one across.
    steps = [0, 0.30, 0.56, 0.68, 0.79, 0.88, 0.95, 1] if kind == 'tip' else [0, 0.25, 0.5, 0.75, 1] if kind == 'joint' else [0, 1]
    true = at * [R, R, long]
    tri = wear(true, relief, box, np.linspace(0, 1, 17), steps, dict(colour=c, open=open_, rough=rough), bends=True)
    tri[:, :, AT] /= [R, R, long]
    return tri


def mirrored(tri):
    out = tri.copy()[:, ::-1]
    for k in (AT, NORMAL, ALONG):
        out[:, :, k.start] *= -1
    out[:, :, HAND] *= -1
    return out


if __name__ == '__main__':
    folder = sys.argv[2]
    os.makedirs(folder, exist_ok=True)
    for name, make in (('sleeve', sleeve), ('glove', glove)):
        if name == 'sleeve' and not os.path.exists(sys.argv[1]):
            continue
        tri = np.concatenate([make(), cuff()]) if name == 'glove' else make()
        for side, t in (('right', tri), ('left', mirrored(tri))):
            print(name, side, write_glb(f'{folder}/{name}-{side}.glb', t))
    for kind in ('bone', 'joint', 'tip'):
        print(kind, write_glb(f'{folder}/{kind}.glb', finger(kind)))
    write_pictures(folder, (colour, shape, finish), (66, 74, 62))
    print([(f, os.path.getsize(f'{folder}/{f}') // 1024) for f in sorted(os.listdir(folder))])
