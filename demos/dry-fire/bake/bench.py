# Makes the top of the bench with its mat, and a box for rounds: python3 bench.py <folder to write>
from surfaces import *

# Each strip is a third of a board. The mat and the box's sides lie below them.
W, H = 2048, 1536
sheet = Sheet(W, H)
STRIP = 1.75 * 2 / 3
BOARD = 0.144
# What a strip shows of a board: its top and a little of both sides.
SHOWN = 0.158
triangles = []


def lean_of(relief, mx, my):
    """How far a relief in metres leans, with that many metres to a dot."""
    gy, gx = np.gradient(relief)
    s = np.stack([-gx / mx, -gy / my], 2)
    return s / np.sqrt(1 + (s ** 2).sum(2, keepdims=True))


def scratches(h, w, count, long, seed):
    """Fine lines in all directions, most of them along the board."""
    pick = np.random.default_rng(seed)
    image = Image.new('L', (w * 2, h * 2))
    pen = ImageDraw.Draw(image)
    for _ in range(count):
        x, y, l = pick.uniform(0, w * 2), pick.uniform(0, h * 2), pick.exponential(long) * 2
        a = pick.normal(0, 0.5) if pick.random() < 0.7 else pick.uniform(0, 3.1)
        bend = pick.normal(0, 0.12)
        points = [(x + math.cos(a + bend * t) * l * t, y + math.sin(a + bend * t) * l * t) for t in np.linspace(0, 1, 6)]
        pen.line(points, fill=int(pick.uniform(60, 255)), width=1 if pick.random() < 0.8 else 2)
    return np.asarray(image.resize((w, h), Image.BOX), float) / 255


def plank(box, seed, screws):
    """A strip of an old oiled board. x runs along it."""
    global rng
    import surfaces
    surfaces.rng = rng = np.random.default_rng(seed)
    x0, y0, w, h = box
    mx, my = STRIP / w, SHOWN / h
    x = (np.arange(w) * mx)[None].repeat(h, 0)
    z = ((np.arange(h) + 0.5) * my - SHOWN / 2)[:, None].repeat(w, 1)
    # Rings of a trunk that the saw went through at a slight angle.
    c = lambda *layers: cloud(h, w, *layers, round_=False)
    wander = c((2, 5, 1.0), (3, 11, 0.35))
    deep = 0.028 + 0.030 * np.sin(x * 2.1 + seed) + 0.012 * wander
    off = z - rng.uniform(-0.03, 0.03) + 0.010 * c((1, 4, 1.0))
    r = np.hypot(off, deep)
    knots = np.zeros((h, w))
    for _ in range(rng.integers(1, 3)):
        kx, kz, size = rng.uniform(0.1, STRIP - 0.1), rng.uniform(-0.05, 0.05), rng.uniform(0.006, 0.011)
        d = np.hypot((x - kx) * 0.62, z - kz)
        # The grain goes round it.
        r += 0.016 * np.exp(-(d / (size * 2.6)) ** 2)
        knots = np.maximum(knots, smooth(size * 1.15, size * 0.8, d) * (0.75 + 0.25 * np.sin(d / 0.0011)))
    ring = (r / 0.0046 + 0.25 * c((9, 9, 0.6), (30, 14, 0.3))) % 1
    late = smooth(0.35, 0.93, ring) * smooth(1.0, 0.95, ring)
    fibre = c((h // 2, 26, 0.6), (h, 60, 0.5))
    pores = np.clip(c((h, 170, 1.0)) - 1.15, 0, 1) * (1 - late * 0.6)
    # What years on a bench do to it.
    stain = np.clip(c((3, 7, 0.7), (7, 22, 0.4)) - 0.55, 0, 1.2)
    rub = np.clip(c((2, 5, 0.6), (6, 16, 0.4), (30, 70, 0.25)) + 0.1, 0, 1.2)
    edge = smooth(BOARD / 2 - 0.013, BOARD / 2 - 0.002, np.abs(z) + 0.004 * c((16, 60, 1.0)))
    cut = scratches(h, w, 260, 46, seed)
    dents = np.zeros((h, w))
    burn = np.zeros((h, w))
    for _ in range(16):
        # Rims of cases that somebody set down hard, or that rolled under a palm.
        kx, kz, rr, a = rng.uniform(0, STRIP), rng.uniform(-0.06, 0.06), rng.choice([0.0048, 0.0052, 0.0101]), rng.uniform(0, 6.3)
        d, t = np.hypot(x - kx, z - kz), np.arctan2(z - kz, x - kx)
        dents = np.maximum(dents, np.exp(-((d - rr) / 0.0006) ** 2) * smooth(-0.3, 0.5, np.cos(t - a)) * rng.uniform(0.4, 1))
    for _ in range(3):
        kx, kz, rr = rng.uniform(0, STRIP), rng.uniform(-0.05, 0.05), rng.uniform(0.006, 0.016)
        burn = np.maximum(burn, np.exp(-(np.hypot((x - kx) * 0.6, z - kz) / rr) ** 2) * rng.uniform(0.3, 0.7))
    # A tin of oil or a mug stood here.
    kx, kz = rng.uniform(0.2, STRIP - 0.2), rng.uniform(-0.05, 0.05)
    d = np.hypot(x - kx, z - kz)
    mug = np.exp(-((d - 0.039 - 0.0006 * wander) / 0.0013) ** 2) * np.clip(0.5 + c((8, 60, 0.8)), 0, 1) * 0.7
    relief = -late * 0.00004 * -1 + fibre * 0.000028 - pores * 0.00025 - cut * 0.00016 - dents * 0.00045 - knots * 0.00005
    split = np.zeros((h, w))
    kz = rng.uniform(-0.04, 0.04)
    path = kz + 0.004 * wander
    split = np.exp(-((z - path) / (0.0004 + 0.0008 * smooth(0.35, 0.0, x))) ** 2) * smooth(0.42, 0.30, x)
    relief -= split * 0.0012
    head = np.zeros((h, w))
    slot = np.zeros((h, w))
    for sx, sz in screws:
        d = np.hypot(x - sx, z - sz)
        a = rng.uniform(0, 3.1)
        head = np.maximum(head, smooth(0.0046, 0.0043, d))
        slot = np.maximum(slot, smooth(0.0046, 0.0043, d) * smooth(0.0007, 0.0004, np.abs((x - sx) * math.sin(a) - (z - sz) * math.cos(a))))
        relief -= 0.0011 * smooth(0.0064, 0.0050, d) - 0.0006 * head * smooth(0.0046, 0.0025, d)
        burn = np.maximum(burn, 0.45 * np.exp(-((d - 0.005) / 0.003) ** 2))
    relief -= slot * 0.0009
    k = np.clip(0.50 * late + 0.10 * fibre + 0.35 * pores + 0.2, 0, 1)[:, :, None]
    col = np.array([0.330, 0.175, 0.080]) * (1 - k) + np.array([0.150, 0.062, 0.026]) * k
    col = col * (1 - knots[:, :, None] * 0.75) + np.array([0.050, 0.020, 0.009]) * knots[:, :, None] * 0.75
    grey = np.array([0.345, 0.235, 0.140])
    rubbed = np.clip(0.30 * rub + 0.55 * edge * (0.6 + 0.4 * fibre) + 0.55 * cut, 0, 0.8)[:, :, None]
    col = col * (1 - rubbed) + grey * (0.8 + 0.25 * (1 - k)) * rubbed
    dark = np.clip(0.75 * stain + 0.55 * mug + 0.85 * burn + 0.45 * dents + 0.9 * split + 0.10 * c((60, 140, 1.0)), -0.2, 0.92)[:, :, None]
    col = col * (1 - dark) + np.array([0.020, 0.012, 0.007]) * np.maximum(dark, 0) * 0.6
    steel = np.array([0.30, 0.27, 0.23]) * (1 + 0.25 * fibre)[:, :, None]
    m = head * (1 - slot)
    col = col * (1 - head[:, :, None]) + (steel * m[:, :, None] + 0.01 * slot[:, :, None])
    rough = np.clip(0.60 - 0.16 * stain - 0.10 * mug + 0.14 * rubbed[:, :, 0] + 0.06 * fibre + 0.3 * burn - 0.22 * m, 0.25, 0.95)
    open_ = hollows(relief, (2.5, 1.6), (6, 0.7))
    sheet.put(box, lean_of(relief, mx, my) * 1.0, col, open_, rough, m * 0.9, wrap=False)


def patch(p, n, t, uv, down):
    """A grid of corners [rows, columns]: places, normals, the way x of the picture runs, and uvs in dots."""
    hand = np.sign((np.cross(n, t) * down).sum(2, keepdims=True))
    uv = uv / [W, H]
    v = np.concatenate([p, n, uv, t, np.where(hand == 0, 1, hand)], 2)
    a, b, c, d = v[:-1, :-1], v[:-1, 1:], v[1:, 1:], v[1:, :-1]
    tri = np.concatenate([np.stack([a, b, c], 2).reshape(-1, 3, 12), np.stack([a, c, d], 2).reshape(-1, 3, 12)])
    f = np.cross(tri[:, 1, AT] - tri[:, 0, AT], tri[:, 2, AT] - tri[:, 0, AT])
    wrong = (f * tri[:, :, NORMAL].mean(1)).sum(1) < 0
    tri[wrong] = tri[wrong][:, ::-1]
    triangles.append(tri[np.linalg.norm(f, axis=1) > 1e-10])


def board(z, strips, flips, front):
    """`strips` has the three patches for its left, middle and right third; a flip turns one round."""
    half, r = BOARD / 2 - 0.0014, 0.0045
    # Round the edge and down: (height, across, normal's height, normal across).
    side = [(-r - r * 0 + r * math.sin(q), half - r + r * math.cos(q), math.sin(q), math.cos(q)) for q in np.radians([0, 25, 50, 72, 90])]
    line = [(-0.044 if front else -0.016, half, 0, 1)] + side
    line = line + [(0.0, 0.0, 1, 0)] + [(y, -a, ny, -na) for y, a, ny, na in reversed(line)]
    line = np.array(line)
    x_at = [-1.75, -1.75 + STRIP, 1.75 - STRIP, 1.75]
    for k in range(3):
        (x0, y0, w, h), (fx, fz) = strips[k], flips[k]
        xs = np.linspace(x_at[k], x_at[k + 1], 3)
        rows, cols = len(line), len(xs)
        p = np.zeros((rows, cols, 3)); n = np.zeros_like(p); uv = np.zeros((rows, cols, 2)); t = np.zeros_like(p); down = np.zeros_like(p)
        p[:, :, 0], p[:, :, 1], p[:, :, 2] = xs[None], line[:, :1], z + line[:, 1:2]
        n[:, :, 1], n[:, :, 2] = line[:, 2:3], line[:, 3:4]
        # Along the skin from the middle; what goes over the edge of the patch comes back.
        run = np.abs(line[:, 1]) + np.minimum(-line[:, 0], 0.044) * (np.abs(line[:, 1]) > half - r - 1e-6)
        run = np.where(run > SHOWN / 2 - 0.001, SHOWN - 0.002 - run, run) * np.sign(line[:, 1])
        u = np.linspace(0, 1, cols)
        uv[:, :, 0] = x0 + 1 + (1 - u if fx else u)[None] * (w - 2)
        uv[:, :, 1] = (y0 + h / 2 + (-run if fz else run) / SHOWN * h)[:, None]
        t[:, :, 0] = -1 if fx else 1
        way = np.stack([np.zeros(rows), -line[:, 3], line[:, 2]], 1) * (-1 if fz else 1)
        down[:] = way[:, None]
        patch(p, n, t, uv, down)
    # The sawn ends.
    for x, k, u in ((-1.75, 0, 0), (1.75, 2, 1)):
        x0, y0, w, h = strips[k]
        p = np.array([[[x, 0, z - half], [x, 0, z + half]], [[x, -0.044, z - half], [x, -0.044, z + half]]], float)
        n = np.zeros((2, 2, 3)); n[:, :, 0] = np.sign(x)
        uv = np.array([[[x0 + 30, y0 + 8], [x0 + 30, y0 + h - 8]], [[x0 + 70, y0 + 8], [x0 + 70, y0 + h - 8]]], float)
        t = np.zeros((2, 2, 3)); t[:, :, 1] = -1
        down = np.zeros((2, 2, 3)); down[:, :, 2] = 1
        patch(p, n, t, uv, down)


def mat(box):
    """Waxed canvas with a hem, corners of leather, and the creases of having been folded up."""
    import surfaces
    surfaces.rng = np.random.default_rng(77)
    x0, y0, w, h = box
    X, Z = 1.16, 0.44
    mx, my = X / w, Z / h
    x = ((np.arange(w) + 0.5) * mx - X / 2)[None].repeat(h, 0)
    z = ((np.arange(h) + 0.5) * my - Z / 2)[:, None].repeat(w, 1)
    c = lambda *layers: cloud(h, w, *layers, round_=False)
    ex, ez = X / 2 - np.abs(x), Z / 2 - np.abs(z)
    e = np.minimum(ex, ez)
    weave = c((h, w // 7, 0.5), (h // 6, w, 0.5))
    hem = smooth(0.0165, 0.0155, e)
    relief = weave * 0.00005 + hem * 0.0006 + 0.0011 * c((5, 12, 0.7), (11, 27, 0.35)) * (1 - hem * 0.5)
    crease = np.zeros((h, w))
    for d in (x - X / 6, x + X / 6, z + 0.006):
        d = d + 0.0010 * c((7, 9, 1.0))
        crease = np.maximum(crease, np.exp(-(d / 0.0014) ** 2))
        relief += 0.0012 * np.exp(-(d / 0.006) ** 2)
    relief -= crease * 0.0003
    # Small ones where the wax has cracked.
    veins = np.exp(-(c((26, 60, 0.7), (60, 140, 0.4)) / 0.035) ** 2) * np.clip(c((4, 9, 1.0)) + 0.2, 0, 1)
    thread = np.zeros((h, w))
    for d in (0.0035, 0.0125):
        thread = np.maximum(thread, stitches(x, ez - d, 0.0040, 0.0006) * (ex > d))
        thread = np.maximum(thread, stitches(z, ex - d, 0.0040, 0.0006) * (ez > d))
        relief -= 0.0003 * np.exp(-((e - d) / 0.0012) ** 2)
    corner = smooth(0.0705, 0.0695, ex + ez)
    seam = np.maximum(stitches((ex - ez) * 0.7071, (ex + ez) * 0.7071 - 0.0465, 0.0040, 0.0006), 0)
    thread = np.maximum(thread * (1 - corner), seam)
    relief += corner * 0.0010 + thread * 0.0003
    rivet = smooth(0.0052, 0.0047, np.hypot(ex - 0.018, ez - 0.018))
    relief += rivet * (0.0012 + 0.0004 * smooth(0.005, 0.001, np.hypot(ex - 0.018, ez - 0.018)))
    dirt = c((4, 9, 0.6), (11, 27, 0.35), (50, 130, 0.2))
    oil = np.clip(c((5, 13, 0.8), (14, 34, 0.35)) - 0.75, 0, 1.4)
    pale = np.clip(0.25 + 0.30 * dirt + 0.55 * crease + 0.35 * veins + 0.10 * weave + 0.35 * np.exp(-((e) / 0.0016) ** 2), 0, 1)[:, :, None]
    col = np.array([0.048, 0.070, 0.040]) * (1 - pale) + np.array([0.165, 0.182, 0.115]) * pale
    col *= (1 - np.clip(oil, 0, 0.8) * 0.72)[:, :, None]
    # Soot and brass dust, where the muzzles and the magazines come to lie.
    soot = np.clip(np.exp(-((x + 0.33) / 0.10) ** 2 - ((z + 0.12) / 0.06) ** 2) + np.exp(-((x + 0.02) / 0.08) ** 2 - ((z + 0.13) / 0.05) ** 2), 0, 1) * np.clip(0.6 + dirt, 0, 1)
    col *= (1 - 0.45 * soot)[:, :, None]
    lc = np.clip(0.4 + 0.35 * dirt + 0.3 * veins, 0, 0.9)[:, :, None]
    col = col * (1 - corner[:, :, None]) + (np.array([0.20, 0.098, 0.042]) * (1 - lc * 0.6)) * corner[:, :, None]
    col = col * (1 - thread[:, :, None]) + np.array([0.33, 0.27, 0.16]) * thread[:, :, None]
    col = col * (1 - rivet[:, :, None]) + np.array([0.62, 0.40, 0.16]) * rivet[:, :, None]
    rough = np.clip(0.80 - 0.34 * np.clip(oil, 0, 1) - 0.20 * corner + 0.08 * dirt - 0.45 * rivet, 0.25, 0.95)
    sheet.put(box, lean_of(relief, mx, my), col, hollows(relief, (2.5, 1.0), (8, 0.35)), rough, rivet, wrap=False)
    # Flat, with its edge turned down.
    high, thin = 0.0015, 0.0022
    xs, zs = np.array([-X / 2 - 0.0006, -X / 2 + 0.0012, X / 2 - 0.0012, X / 2 + 0.0006]), np.array([-Z / 2 - 0.0006, -Z / 2 + 0.0012, Z / 2 - 0.0012, Z / 2 + 0.0006])
    p = np.zeros((4, 4, 3)); n = np.zeros_like(p); t = np.zeros_like(p); down = np.zeros_like(p); uv = np.zeros((4, 4, 2))
    p[:, :, 0], p[:, :, 2] = 0.08 + xs[None], -0.66 + zs[:, None]
    p[1:3, 1:3, 1] = high
    n[:, :, 1] = 0.6
    n[:, 0, 0], n[:, 3, 0], n[0, :, 2], n[3, :, 2] = -1, 1, -1, 1
    n[1:3, 1:3] = [0, 1, 0]
    n = unit(n)
    t[:, :, 0] = 1
    down[:, :, 2] = 1
    uv[:, :, 0] = x0 + np.array([0.5, 2, w - 2, w - 0.5])[None]
    uv[:, :, 1] = y0 + np.array([0.5, 2, h - 2, h - 0.5])[:, None]
    patch(p, n, t, uv, down)


def card(box, size, paint, seed, band=0.0):
    """A side of a cardboard box, worn at its edges. `size` in metres."""
    import surfaces
    surfaces.rng = np.random.default_rng(seed)
    x0, y0, w, h = box
    X, Y = size
    x = ((np.arange(w) + 0.5) / w * X)[None].repeat(h, 0)
    y = ((np.arange(h) + 0.5) / h * Y)[:, None].repeat(w, 1)
    c = lambda *layers: cloud(h, w, *layers, round_=False)
    e = np.minimum(np.minimum(x, X - x), np.minimum(y, Y - y)) + 0.0010 * c((9, 21, 1.0))
    worn = np.clip(smooth(0.0032, 0.0002, e) + 0.6 * smooth(1.5, 2.2, c((14, 34, 0.8), (40, 90, 0.6))), 0, 1)
    flute = np.sin(x / 0.0042 * 2 * np.pi)
    fold = np.exp(-(c((6, 11, 0.8), (17, 30, 0.3)) / 0.02) ** 2) * np.clip(c((3, 5, 1.0)), 0, 1)
    relief = flute * 0.000035 + 0.00004 * c((h // 2, w // 2, 1.0)) - fold * 0.0002 - worn * 0.00008
    kraft = np.array([0.285, 0.165, 0.078]) * (1 + 0.10 * c((h // 2, w // 5, 1.0), (8, 12, 0.6)))[:, :, None]
    printed = np.array(paint) * (1 + 0.08 * c((6, 12, 1.0)))[:, :, None]
    ink = (smooth(band, band + 0.0006, y) if band else np.ones((h, w))) * (0 if paint is None else 1)
    # A thin line in the card's own colour, as printers leave one.
    inner = np.minimum(np.minimum(x, X - x), np.minimum(y - band, Y - y))
    ink = ink * (1 - 0.85 * np.exp(-((inner - 0.0052) / 0.0005) ** 2) * (1 if band >= 0 else 0))
    k = (ink * (1 - worn))[:, :, None]
    col = kraft * (1 + 0.25 * worn)[:, :, None] * (1 - k) + printed * k
    col *= (1 - 0.30 * np.clip(c((3, 7, 0.8), (9, 20, 0.4)), 0, 1) - 0.4 * fold)[:, :, None]
    sheet.put(box, lean_of(relief, X / w, Y / h), col, hollows(relief, (3, 1.0)), 0.82 - 0.14 * k[:, :, 0], wrap=False)


def crate():
    """A box for rounds, open, with its lid leaning back. Its middle is at the origin."""
    hx, hy, hz, d = 0.077, 0.027, 0.054, 0.0018
    front, side, lid = (1584, 1034, 312, 108), (1584, 1156, 218, 108), (1584, 1278, 312, 200)
    card(front, (hx * 2, hy * 2), (0.034, 0.060, 0.050), 5)
    card(side, (hz * 2, hy * 2), (0.034, 0.060, 0.050), 6)
    card(lid, (hx * 2, 0.100), (0.285, 0.165, 0.078), 7, band=-1)

    def face(origin, u, v, box, shade=1.0, part=(0, 0, 1, 1)):
        o, u, v = (np.array(q, float) for q in (origin, u, v))
        n = unit(np.cross(v, u))
        p = np.array([[o, o + u], [o + v, o + u + v]])
        x0, y0, w, h = box
        a, b, c, e = part
        uv = np.array([[[x0 + a * w, y0 + b * h], [x0 + c * w, y0 + b * h]], [[x0 + a * w, y0 + e * h], [x0 + c * w, y0 + e * h]]])
        s = lambda q: np.broadcast_to(q, (2, 2, 3)).copy()
        patch(p, s(n), s(unit(u)), uv, s(unit(v)))
    X, Y, Z = hx * 2, hy * 2, hz * 2
    # Outside: front, back, left, right. Each is seen from outside with y down the picture.
    face((-hx, hy, hz), (X, 0, 0), (0, -Y, 0), front)
    face((hx, hy, -hz), (-X, 0, 0), (0, -Y, 0), front)
    face((-hx, hy, -hz), (0, 0, Z), (0, -Y, 0), side)
    face((hx, hy, hz), (0, 0, -Z), (0, -Y, 0), side)
    # Inside, down to where the rounds hide it, and the floor.
    face((hx - d, hy, hz - d), (-X + 2 * d, 0, 0), (0, -Y, 0), lid, part=(0.05, 0.5, 0.95, 0.9))
    face((-hx + d, hy, -hz + d), (X - 2 * d, 0, 0), (0, -Y, 0), lid, part=(0.05, 0.5, 0.95, 0.9))
    face((-hx + d, hy, hz - d), (0, 0, -Z + 2 * d), (0, -Y, 0), lid, part=(0.1, 0.5, 0.7, 0.9))
    face((hx - d, hy, -hz + d), (0, 0, Z - 2 * d), (0, -Y, 0), lid, part=(0.1, 0.5, 0.7, 0.9))
    face((-hx, -hy + 0.003, -hz), (X, 0, 0), (0, 0, Z), lid, part=(0.05, 0.1, 0.95, 0.9))
    # The cut edge of the card.
    for o, u, v in (((-hx, hy, hz - d), (X, 0, 0), (0, 0, d)), ((-hx, hy, -hz), (X, 0, 0), (0, 0, d)), ((-hx, hy, -hz), (d, 0, 0), (0, 0, Z)), ((hx - d, hy, -hz), (d, 0, 0), (0, 0, Z))):
        face(o, u, v, lid, part=(0.0, 0.0, 0.9, 0.012))
    # The lid leans back so that one can read its front, with a flap at its top.
    q = 1.12
    back = np.array([0, math.sin(q), -math.cos(q)])
    out = np.array([0, math.cos(q), math.sin(q)])
    foot = np.array([-hx, hy, -hz])
    wide = np.array([X, 0, 0])
    long = 0.104
    face(foot + back * long, wide, -back * long, lid)
    face(foot + back * long - out * d + wide, -wide, -back * long, front)
    flap = out * 0.020 + back * 0.004
    face(foot + back * long + flap, wide, -flap, lid, part=(0, 0, 1, 0.2))
    face(foot + back * long + wide, -wide, flap, front, part=(0, 0, 1, 0.4))
    for s in (0, 1):
        edge = foot + wide * s
        ear = out * 0.018
        o = edge + back * long
        face(*((o + ear, -ear, -back * long * 0.9) if s else (o, ear, -back * long * 0.9)), lid, part=(0, 0, 0.1, 0.9))
        face(*((o, ear, -back * long * 0.9) if s else (o + ear, -ear, -back * long * 0.9)), side, part=(0, 0, 0.15, 0.9))


if __name__ == '__main__':
    folder = sys.argv[1]
    os.makedirs(folder, exist_ok=True)
    strips = [(8, 8 + 256 * i, 2032, 240) for i in range(4)]
    # Where the frame's legs are, the boards are screwed down: near an end, or in the middle.
    ends = [(0.13, -0.045), (0.13, 0.045)]
    middle = [(STRIP / 2, -0.045), (STRIP / 2, 0.045)]
    plank(strips[0], 3, ends)
    plank(strips[1], 8, middle)
    plank(strips[2], 21, ends)
    plank(strips[3], 34, middle)
    a, b, c, d = strips
    # Left, middle and right, each strip turned round where it would be known again.
    for i, (s, f) in enumerate([((a, b, c), ((0, 0), (0, 0), (1, 0))), ((c, d, a), ((0, 1), (0, 0), (1, 1))), ((a, b, c), ((0, 1), (1, 1), (1, 1))), ((c, d, a), ((0, 0), (1, 1), (1, 0))), ((a, b, c), ((0, 0), (1, 0), (1, 1)))]):
        board(-1.14 + BOARD * (i + 0.5), s, f, i == 4)
    mat((8, 1032, 1560, 496))
    print('top', write_glb(f'{folder}/top.glb', np.concatenate(triangles)))
    triangles.clear()
    crate()
    print('crate', write_glb(f'{folder}/crate.glb', np.concatenate(triangles)))
    sheet.write(folder, (60, 66, 58))
    print([(f, os.path.getsize(f'{folder}/{f}') // 1024) for f in sorted(os.listdir(folder))])
