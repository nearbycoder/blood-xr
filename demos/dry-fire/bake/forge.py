# Turns pieces of a model somebody else made into the parts of a gun that works. Used by guns.py.
#
# Triangles are kept loose: an array of (triangles, 3 corners, 12 numbers), which are the place, the normal,
# the uv, the tangent and the bitangent's sign. Cutting, moving, rounding and packing are then all plain sums.
import io, json, math, os, struct, sys

sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# Apple's matrix code sets flags for nothing.
np.seterr(all='ignore')

AT, NORMAL, UV, ALONG, HAND = slice(0, 3), slice(3, 6), slice(6, 8), slice(8, 11), 11


def unit(v):
    v = np.asarray(v, np.float64)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def turn(axis, degrees):
    """A matrix for row vectors: p @ turn(...)."""
    x, y, z = unit(axis)
    c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return (np.eye(3) + s * k + (1 - c) * k @ k).T


class Chunk:
    """Triangles, and for each which set of pictures its uvs are in."""

    def __init__(self, tri, skin):
        self.tri = np.asarray(tri, np.float64).reshape(-1, 3, 12)
        self.skin = np.asarray(skin if np.ndim(skin) else [skin] * len(self.tri), object)
        # Made here from round shapes, so it needs no more rounding, and may be too deep inside to be seen from afar.
        self.made = np.zeros(len(self.tri), bool)

    def copy(self):
        out = Chunk(self.tri.copy(), self.skin.copy())
        out.made = self.made.copy()
        return out

    def take(self, keep):
        out = Chunk(self.tri[keep], self.skin[keep])
        out.made = self.made[keep]
        return out

    def __add__(self, other):
        out = Chunk(np.concatenate([self.tri, other.tri]), np.concatenate([self.skin, other.skin]))
        out.made = np.concatenate([self.made, other.made])
        return out

    @property
    def low(self):
        return self.tri[:, :, AT].min((0, 1))

    @property
    def high(self):
        return self.tri[:, :, AT].max((0, 1))

    @property
    def mid(self):
        return (self.low + self.high) / 2

    def moved(self, by):
        out = self.copy()
        out.tri[:, :, AT] += by
        return out

    def turned(self, axis, degrees, pivot=(0, 0, 0)):
        m, out = turn(axis, degrees), self.copy()
        out.tri[:, :, AT] = (out.tri[:, :, AT] - pivot) @ m + pivot
        out.tri[:, :, NORMAL] = out.tri[:, :, NORMAL] @ m
        out.tri[:, :, ALONG] = out.tri[:, :, ALONG] @ m
        return out

    def scaled(self, by, pivot=(0, 0, 0)):
        by, out = np.broadcast_to(np.asarray(by, float), 3), self.copy()
        out.tri[:, :, AT] = (out.tri[:, :, AT] - pivot) * by + pivot
        out.tri[:, :, NORMAL] = unit(out.tri[:, :, NORMAL] / by)
        out.tri[:, :, ALONG] = unit(out.tri[:, :, ALONG] * by)
        if np.prod(by) < 0:
            out.tri = out.tri[:, ::-1]
            out.tri[:, :, HAND] *= -1
        return out

    def flipped(self):
        """The same surface seen from its other side."""
        out = self.copy()
        out.tri = out.tri[:, ::-1]
        out.tri[:, :, NORMAL] *= -1
        out.tri[:, :, HAND] *= -1
        return out

    def lining(self, thick=0.0006):
        """The inside of a thin wall whose outside this is."""
        out = self.copy()
        out.tri[:, :, AT] -= unit(out.tri[:, :, NORMAL]) * thick
        return out.flipped()

    def where(self, test):
        """Those whose middle passes a test of x, y, z."""
        x, y, z = self.tri[:, :, AT].mean(1).T
        return self.take(np.broadcast_to(test(x, y, z), len(self.tri)))

    def facing(self, test):
        """Those whose true normal passes a test of x, y, z."""
        x, y, z = faces(self.tri).T
        return self.take(test(x, y, z))

    def cut(self, point, normal):
        """What lies on the side a normal points to, with triangles cut along the plane."""
        d = (self.tri[:, :, AT] - np.asarray(point, float)) @ unit(normal)
        d[np.abs(d) < 1e-7] = 0
        above = (d > 0).sum(1)
        below = (d < 0).sum(1)
        out, skin, made = [], [], []
        whole = below == 0
        out.append(self.tri[whole & (above > 0)])
        skin.append(self.skin[whole & (above > 0)])
        made.append(self.made[whole & (above > 0)])
        for i in np.nonzero((above > 0) & (below > 0))[0]:
            poly = []
            for a in range(3):
                b = (a + 1) % 3
                if d[i, a] >= 0:
                    poly.append(self.tri[i, a])
                if d[i, a] * d[i, b] < 0:
                    t = d[i, a] / (d[i, a] - d[i, b])
                    poly.append(self.tri[i, a] * (1 - t) + self.tri[i, b] * t)
            for k in range(1, len(poly) - 1):
                out.append(np.array([[poly[0], poly[k], poly[k + 1]]]))
                skin.append(self.skin[i:i + 1])
                made.append(self.made[i:i + 1])
        r = Chunk(np.concatenate(out), np.concatenate(skin))
        r.made = np.concatenate(made)
        r.tri[:, :, NORMAL] = unit(r.tri[:, :, NORMAL])
        r.tri[:, :, ALONG] = unit(r.tri[:, :, ALONG])
        return r

    def shut(self, point, normal, finish='steel', shade=0.0):
        """The same with flat lids where cut() has opened it. Each hole must be about round."""
        n = unit(normal)
        on = np.abs((self.tri[:, :, AT] - np.asarray(point, float)) @ n) < 2e-7
        rim = []
        for a in range(3):
            b = (a + 1) % 3
            k = on[:, a] & on[:, b]
            rim.append(np.stack([self.tri[k, a, AT], self.tri[k, b, AT]], 1))
        rim = np.concatenate(rim)
        # Edges that share a corner go round the same hole.
        hole = np.arange(len(rim))
        ends = np.round(rim / 2e-6).astype(np.int64)
        seen = {}
        for i, pair in enumerate(ends):
            for corner in map(tuple, pair):
                hole[hole == hole[i]] = hole[seen.setdefault(corner, i)]
        out = self
        for i, (a, b) in enumerate(rim):
            middle = rim[hole == hole[i]].mean((0, 1))
            if np.dot(np.cross(a - middle, b - middle), n) > 0:
                a, b = b, a
            if np.linalg.norm(np.cross(a - middle, b - middle)) > 1e-10:
                out = out + quad(middle, a, b, middle, finish, (shade,) * 4).take(slice(0, 1))
        return out

    def box(self, low, high):
        """What lies in a box, cut at its sides. None leaves a side open."""
        out = self
        for k in range(3):
            for side, limit in ((1, low[k]), (-1, high[k])):
                if limit is not None:
                    n = np.zeros(3)
                    n[k] = side
                    p = np.zeros(3)
                    p[k] = limit
                    out = out.cut(p, n)
        return out

    def without(self, low, high):
        """What lies outside a box, cut at its sides."""
        rest, out = self, None
        for k in range(3):
            for side, limit in ((1, low[k]), (-1, high[k])):
                if limit is None:
                    continue
                n, p = np.zeros(3), np.zeros(3)
                n[k], p[k] = side, limit
                away = rest.cut(p, -n)
                rest = rest.cut(p, n)
                out = away if out is None else out + away
        return out


def faces(tri):
    return unit(np.cross(tri[:, 1, AT] - tri[:, 0, AT], tri[:, 2, AT] - tri[:, 0, AT]))


def nothing():
    return Chunk(np.zeros((0, 3, 12)), np.zeros(0, object))


# ── Sources ─────────────────────────────────────────────────────────────────────────────────────

class Source:
    """What take.py made of a file, in the gun's space: -Z to the muzzle, +Y up, metres."""

    def __init__(self, folder, name, forward, up, scale, origin=(0, 0, 0)):
        data = np.load(f'{folder}/{name}.npz')
        self.name = name
        self.about = json.load(open(f'{folder}/{name}.json'))
        tri = data['corners'].astype(np.float64)
        back, up = -unit(forward), unit(up)
        axes = np.array([np.cross(up, back), up, back]).T
        tri[:, :, AT] = (tri[:, :, AT] - np.asarray(origin, float)) @ axes * scale
        tri[:, :, NORMAL] = tri[:, :, NORMAL] @ axes
        tri[:, :, ALONG] = tri[:, :, ALONG] @ axes
        # Pictures are counted from their top.
        tri[:, :, 7] = 1 - tri[:, :, 7]
        skins = np.array([f'{name}/{m}' for m in self.about['materials']], object)
        self.all = Chunk(tri, skins[data['material']])
        self.piece = data['piece']

    def __getitem__(self, which):
        if which == slice(None):
            return self.all.copy()
        return self.all.take(np.isin(self.piece, which if isinstance(which, (tuple, list, range)) else [which]))

    def named(self, *words):
        return self[[i for i, p in enumerate(self.about['pieces']) if any(w in p['name'] for w in words)]]


# ── Shapes ──────────────────────────────────────────────────────────────────────────────────────
#
# A made shape takes its look from a swatch: u runs across an even patch of a finish, and v from where all the
# light reaches, 0, to where none does, 1.

def lathe(profile, finish, sides=32, axis='z', shade=None, start=0.0, sweep=360.0, crease=30.0):
    """Turns a line of (radius, along) about an axis. The surface faces to the left of the line, seen with the
    axis pointing right and the radius up, so a line that runs towards +axis faces out."""
    line = np.asarray(profile, float)
    shade = np.zeros(len(line)) if shade is None else np.broadcast_to(np.asarray(shade, float), len(line))
    step = np.diff(line, axis=0)
    size = np.maximum(np.hypot(step[:, 0], step[:, 1]), 1e-12)
    out = np.stack([step[:, 1] / size, -step[:, 0] / size], 1)  # radius, along
    n = len(step)
    normal = np.zeros((n, 2, 2))
    for i in range(n):
        for end, other in ((0, i - 1), (1, i + 1)):
            mine = out[i]
            if 0 <= other < n and mine @ out[other] > math.cos(math.radians(crease)):
                mine = unit(mine + out[other])
            normal[i, end] = mine
    run = np.concatenate([[0], np.cumsum(size)])
    a = np.radians(start + sweep * np.arange(sides + 1) / sides)
    ring = np.stack([np.cos(a), np.sin(a)], 1)
    corner = np.zeros((n, 2, sides + 1, 12))
    for i in range(n):
        for end in range(2):
            r, z = line[i + end]
            c = corner[i, end]
            c[:, 0:2] = ring * r
            c[:, 2] = z
            c[:, 3:5] = ring * normal[i, end, 0]
            c[:, 5] = normal[i, end, 1]
            c[:, 6] = run[i + end] / max(run[-1], 1e-9)
            c[:, 7] = shade[i + end]
            c[:, 8:10] = np.stack([-ring[:, 1], ring[:, 0]], 1)
            c[:, 11] = 1
    a, b, c, d = corner[:, 0, :-1], corner[:, 0, 1:], corner[:, 1, 1:], corner[:, 1, :-1]
    tri = np.concatenate([np.stack([a, b, c], 2).reshape(-1, 3, 12), np.stack([a, c, d], 2).reshape(-1, 3, 12)])
    area = np.linalg.norm(np.cross(tri[:, 1, AT] - tri[:, 0, AT], tri[:, 2, AT] - tri[:, 0, AT]), axis=1)
    tri = tri[area > 1e-13]
    wrong = (faces(tri) * tri[:, :, NORMAL].mean(1)).sum(1) < 0
    tri[wrong] = tri[wrong][:, ::-1]
    out = Chunk(tri, f'made/{finish}')
    out.made[:] = True
    if axis != 'z':
        # x, y, z of the shape go to these.
        order = dict(x=[2, 0, 1], y=[1, 2, 0])[axis]
        for part in (AT, NORMAL, ALONG):
            out.tri[:, :, part] = out.tri[:, :, part][:, :, order]
    return out


def bore(radius, front, back, finish='steel-in', sides=32, dark=0.92, bright=0.15, depth=0.05, funnel=0.0):
    """The inside of a tube along Z, seen from either end, getting darker towards its middle."""
    zs = np.linspace(back, front, 9)
    ends = np.minimum(np.abs(zs - back), np.abs(zs - front))
    shade = bright + (dark - bright) * np.clip(ends / depth, 0, 1) ** 0.6
    rs = np.full(len(zs), radius) + funnel * np.exp(-np.abs(zs - back) / 0.002)
    return lathe(np.stack([rs, zs], 1), finish, sides, shade=shade)


def tube(radius, front, back, finish='steel', sides=32, bevel=0.0004, shade=0.0):
    """A closed rod along Z with its edges taken off."""
    r, b = radius, bevel
    return lathe([(0, front), (r - b, front), (r, front + b), (r, back - b), (r - b, back), (0, back)], finish, sides, shade=shade)


def ring(inner, outer, z, towards, finish='steel', sides=32, shade=0.0):
    """A flat washer at z, facing +Z or -Z. With inner 0 it is a disc."""
    line = [(outer, z), (inner, z)] if towards > 0 else [(inner, z), (outer, z)]
    return lathe(line, finish, sides, shade=shade)


def quad(a, b, c, d, finish='steel', shade=(0, 0, 0, 0)):
    """Four corners, counter-clockwise from the front."""
    p = np.array([a, b, c, d], float)
    n = unit(np.cross(p[1] - p[0], p[3] - p[0]))
    along = unit(p[1] - p[0])
    rows = np.zeros((4, 12))
    rows[:, AT] = p
    rows[:, NORMAL] = n
    rows[:, 6] = [0, 1, 1, 0]
    rows[:, 7] = np.broadcast_to(shade, 4)
    rows[:, ALONG] = along
    rows[:, HAND] = -1
    out = Chunk(np.stack([rows[[0, 1, 2]], rows[[0, 2, 3]]]), f'made/{finish}')
    out.made[:] = True
    return out


def block(low, high, finish='steel', bevel=0.0004, shade=0.0, open_=()):
    """A box with its edges taken off. Sides named in open_, such as '+y', are left out."""
    low, high = np.asarray(low, float), np.asarray(high, float)
    mid, half = (low + high) / 2, (high - low) / 2
    b = min(bevel, half.min() * 0.45)
    out = nothing()
    for k in range(3):
        for s in (-1, 1):
            if f'{"-+"[s > 0]}{"xyz"[k]}' in open_:
                continue
            u, v = (k + 1) % 3, (k + 2) % 3
            def at(i, j, inset=True):
                p = mid.copy()
                p[k] += s * half[k]
                p[u] += i * (half[u] - b)
                p[v] += j * (half[v] - b)
                return p
            c = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)]
            out = out + (quad(*c, finish, shade) if s > 0 else quad(*c[::-1], finish, shade))
    # Twelve narrow faces along the edges, and eight corners.
    for k in range(3):
        u, v = (k + 1) % 3, (k + 2) % 3
        for i in (-1, 1):
            for j in (-1, 1):
                def at(end, which):
                    p = mid.copy()
                    p[k] += end * (half[k] - b)
                    p[u] += i * (half[u] - (b if which else 0))
                    p[v] += j * (half[v] - (0 if which else b))
                    return p
                c = [at(-1, 0), at(1, 0), at(1, 1), at(-1, 1)]
                q = quad(*c, finish, shade)
                away = np.zeros(3)
                away[u], away[v] = i, j
                out = out + (q if q.tri[0, 0, NORMAL] @ away > 0 else quad(*c[::-1], finish, shade))
    for i in (-1, 1):
        for j in (-1, 1):
            for l in (-1, 1):
                s = np.array([i, j, l])
                c = [mid + s * (half - b + b * np.eye(3)[k]) for k in range(3)]
                q = quad(c[0], c[1], c[2], c[2], finish, shade).take([True, False])
                if q.tri[0, 0, NORMAL] @ s < 0:
                    q = quad(c[2], c[1], c[0], c[0], finish, shade).take([True, False])
                out = out + q
    return out


def pocket(low, high, finish='steel-in', open_=('+y',), shade=(0.25, 0.9), deep=1):
    """The inside of a box, seen through its open sides. Darkens from its open side to the other end of the axis
    numbered `deep`."""
    out = nothing()
    low, high = np.asarray(low, float), np.asarray(high, float)
    towards = 1 if f'+{"xyz"[deep]}' in open_ else -1
    for k in range(3):
        for s in (-1, 1):
            if f'{"-+"[s > 0]}{"xyz"[k]}' in open_:
                continue
            u, v = (k + 1) % 3, (k + 2) % 3
            c = []
            for i, j in ((0, 0), (1, 0), (1, 1), (0, 1)):
                p = np.zeros(3)
                p[k] = high[k] if s > 0 else low[k]
                p[u] = (low, high)[i][u]
                p[v] = (low, high)[j][v]
                c.append(p)
            if s > 0:
                c = c[::-1]
            t = [(high[deep] - p[deep]) / (high[deep] - low[deep]) if towards > 0 else (p[deep] - low[deep]) / (high[deep] - low[deep]) for p in c]
            out = out + quad(*c, finish, [shade[0] + (shade[1] - shade[0]) * x for x in t])
    return out


def prism(outline, front, back, finish='steel', bevel=0.0004, shade=0.0, crease=40.0):
    """An outline of (x, y), counter-clockwise seen from +Z, drawn out along Z with its edges taken off. The middle
    must see every corner of it."""
    line = np.asarray(outline, float)
    n = len(line)
    step = np.roll(line, -1, 0) - line
    out = unit(np.stack([step[:, 1], -step[:, 0]], 1))
    sharp = (out * np.roll(out, 1, 0)).sum(1) < math.cos(math.radians(crease))
    both = unit(out + np.roll(out, 1, 0))
    into = line - both * bevel
    mid = line.mean(0)
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(step, axis=1))])
    run /= run[-1]
    rows = []

    def corner(at, z, normal, u, along):
        return np.array([at[0], at[1], z, *normal, u, shade, *along, 1.0])
    for i in range(n):
        j = (i + 1) % n
        na = out[i] if sharp[i] else both[i]
        nb = out[i] if sharp[j] else both[j]
        for za, zb, pa, pb, tip in ((front + bevel, back - bevel, line, line, 0), (back - bevel, back, line, into, 1), (front, front + bevel, into, line, -1)):
            lean = lambda v: np.array([v[0], v[1], tip]) / math.sqrt(1 + tip * tip)
            t = (step[i][0], step[i][1], 0) / np.linalg.norm(step[i])
            a, b = corner(pa[i], za, lean(na), run[i], t), corner(pa[j], za, lean(nb), run[i + 1], t)
            c, d = corner(pb[j], zb, lean(nb), run[i + 1], t), corner(pb[i], zb, lean(na), run[i], t)
            rows += [[a, b, c], [a, c, d]]
        for z, s in ((back, 1), (front, -1)):
            f = [corner(p, z, (0, 0, s), 0.5 + 8 * (p[0] - mid[0]), (1, 0, 0)) for p in (mid, into[i], into[j])]
            rows.append(f if s > 0 else f[::-1])
    out_ = Chunk(np.array(rows), f'made/{finish}')
    out_.made[:] = True
    return out_


def cloth(at, finish='steel', shade=0.0, around=False):
    """A sheet through a grid of points, seen from the side where its rows run right and its columns up."""
    p = np.asarray(at, float)
    rows, cols = p.shape[:2]
    if around:
        across = np.roll(p, -1, 1) - np.roll(p, 1, 1)
        across[:, -1] = across[:, 0] = p[:, 1] - p[:, -2]
    else:
        across = np.gradient(p, axis=1)
    normal = np.cross(across, np.gradient(p, axis=0))
    size = np.linalg.norm(normal, axis=2, keepdims=True)
    normal = np.where(size > 1e-14, normal / np.maximum(size, 1e-14), 0)
    flat = (normal ** 2).sum(2) < 0.5
    normal[flat] = unit(normal[~flat].mean(0))
    c = np.zeros((rows, cols, 12))
    c[:, :, AT], c[:, :, NORMAL] = p, normal
    c[:, :, 6] = np.linspace(0, 1, cols)
    c[:, :, 7] = shade if np.isscalar(shade) else np.asarray(shade)
    long = np.linalg.norm(across, axis=2, keepdims=True)
    c[:, :, ALONG] = np.where(long > 1e-12, across / np.maximum(long, 1e-12), (1, 0, 0))
    c[:, :, 11] = 1
    a, b, d, e = c[:-1, :-1], c[:-1, 1:], c[1:, 1:], c[1:, :-1]
    tri = np.concatenate([np.stack([a, b, d], 2).reshape(-1, 3, 12), np.stack([a, d, e], 2).reshape(-1, 3, 12)])
    area = np.linalg.norm(np.cross(tri[:, 1, AT] - tri[:, 0, AT], tri[:, 2, AT] - tri[:, 0, AT]), axis=1)
    out = Chunk(tri[area > 1e-13], f'made/{finish}')
    out.made[:] = True
    return out


def spring(radius, wire, front, back, turns, finish='steel', sides=8, steps=14):
    """A coil about Z."""
    n = int(turns * steps)
    a = np.arange(n + 1) / steps * 2 * math.pi
    z = front + (back - front) * np.arange(n + 1) / n
    mid = np.stack([np.cos(a) * radius, np.sin(a) * radius, z], 1)
    along = unit(np.stack([-np.sin(a) * radius, np.cos(a) * radius, np.full(n + 1, (back - front) / turns / (2 * math.pi))], 1))
    out = np.stack([np.cos(a), np.sin(a), np.zeros(n + 1)], 1)
    side = np.cross(along, out)
    b = np.arange(sides + 1) / sides * 2 * math.pi
    rows = np.zeros((n + 1, sides + 1, 12))
    normal = out[:, None] * np.cos(b)[None, :, None] + side[:, None] * np.sin(b)[None, :, None]
    rows[:, :, AT] = mid[:, None] + normal * wire
    rows[:, :, NORMAL] = normal
    rows[:, :, 6] = np.arange(n + 1)[:, None] / n
    rows[:, :, 7] = 0.15 + 0.35 * (1 - np.cos(b)) / 2
    rows[:, :, ALONG] = along[:, None]
    rows[:, :, HAND] = 1
    p, q, r, s = rows[:-1, :-1], rows[1:, :-1], rows[1:, 1:], rows[:-1, 1:]
    tri = np.concatenate([np.stack([p, q, r], 2).reshape(-1, 3, 12), np.stack([p, r, s], 2).reshape(-1, 3, 12)])
    wrong = (faces(tri) * tri[:, :, NORMAL].mean(1)).sum(1) < 0
    tri[wrong] = tri[wrong][:, ::-1]
    out = Chunk(tri, f'made/{finish}')
    out.made[:] = True
    return out


# ── Rounding ────────────────────────────────────────────────────────────────────────────────────

def weld(tri, step=2e-6):
    keys = np.round(tri[:, :, AT].reshape(-1, 3) / step).astype(np.int64)
    _, first, back = np.unique(keys, axis=0, return_index=True, return_inverse=True)
    return back.reshape(-1, 3), tri[:, :, AT].reshape(-1, 3)[first]


def rounder(chunk, angle=15.0, shortest=0.0010, times=2):
    """Adds triangles where a round thing shows that it is made of flats, on the curve its neighbours describe."""
    old = chunk.take(~chunk.made)
    tri, skin = old.tri, old.skin
    for _ in range(times):
        if not len(tri):
            break
        ids, place = weld(tri)
        real = np.cross(tri[:, 1, AT] - tri[:, 0, AT], tri[:, 2, AT] - tri[:, 0, AT])
        flat = unit(real)
        # The direction of the surface at each corner, from the faces there that go on smoothly from this one. By
        # area, so that a wide flat next to a narrow bevel stays flat.
        order = np.argsort(ids.ravel(), kind='stable')
        sorted_ids = ids.ravel()[order]
        starts = np.concatenate([[0], np.nonzero(np.diff(sorted_ids))[0] + 1, [len(sorted_ids)]])
        smooth = np.zeros((len(tri), 3, 3))
        for s, e in zip(starts[:-1], starts[1:]):
            corners = order[s:e]
            f = corners // 3
            near = flat[f] @ flat[f].T > math.cos(math.radians(50))
            smooth[f, corners % 3] = near.astype(float) @ real[f]
        smooth = unit(smooth)
        edges = {}
        for t in range(len(tri)):
            for k in range(3):
                a, b = ids[t, k], ids[t, (k + 1) % 3]
                if a != b:
                    edges.setdefault((a, b) if a < b else (b, a), []).append((t, k, a > b))
        middle = {}
        limit = math.cos(math.radians(angle))
        for (a, b), users in edges.items():
            d = place[b] - place[a]
            size = np.linalg.norm(d)
            if size < shortest:
                continue
            sides = []
            for t, k, back in users:
                n0, n1 = smooth[t, k], smooth[t, (k + 1) % 3]
                sides.append((n1, n0) if back else (n0, n1))
            if len(sides) != 2:
                continue
            (a0, a1), (b0, b1) = sides
            crease = a0 @ b0 < 0.94 or a1 @ b1 < 0.94
            if crease:
                t0, t1 = np.cross(a0, b0), np.cross(a1, b1)
                if np.linalg.norm(t0) < 0.25 or np.linalg.norm(t1) < 0.25:
                    continue
                t0, t1 = unit(t0), unit(t1)
                t0, t1 = t0 * np.sign(t0 @ d), t1 * np.sign(t1 @ d)
                if t0 @ t1 > limit or t0 @ t1 < 0.5:
                    continue
                bulge = (t0 - t1) * size / 8
            else:
                n0, n1 = unit(a0 + b0), unit(a1 + b1)
                if n0 @ n1 > limit or n0 @ n1 < 0.4:
                    continue
                bulge = -(d @ n0 * n0 - d @ n1 * n1) / 8
            if np.linalg.norm(bulge) > size * 0.11:
                continue
            middle[(a, b)] = (place[a] + place[b]) / 2 + bulge
        if not middle:
            break
        out, out_skin = [], []
        for t in range(len(tri)):
            m = []
            for k in range(3):
                a, b = ids[t, k], ids[t, (k + 1) % 3]
                p = middle.get((a, b) if a < b else (b, a))
                if p is None:
                    m.append(None)
                    continue
                c = (tri[t, k] + tri[t, (k + 1) % 3]) / 2
                c[AT] = p
                c[NORMAL], c[ALONG] = unit(c[NORMAL]), unit(c[ALONG])
                m.append(c)
            v = tri[t]
            have = [k for k in range(3) if m[k] is not None]
            if not have:
                new = [v]
            elif len(have) == 3:
                new = [[v[0], m[0], m[2]], [m[0], v[1], m[1]], [m[2], m[1], v[2]], [m[0], m[1], m[2]]]
            elif len(have) == 1:
                k = have[0]
                new = [[v[k], m[k], v[(k + 2) % 3]], [m[k], v[(k + 1) % 3], v[(k + 2) % 3]]]
            else:
                # The corner between the two edges that are cut, then what is left, across its shorter diagonal.
                k = next(k for k in range(3) if m[k] is not None and m[(k + 1) % 3] is not None)
                p, q, r = v[(k + 1) % 3], v[(k + 2) % 3], v[k]
                mp, mq = m[k], m[(k + 1) % 3]
                new = [[mp, p, mq]]
                if np.linalg.norm(mp[AT] - q[AT]) < np.linalg.norm(mq[AT] - r[AT]):
                    new += [[r, mp, q], [mp, mq, q]]
                else:
                    new += [[r, mp, mq], [r, mq, q]]
            out.extend(new)
            out_skin.extend([skin[t]] * len(new))
        tri, skin = np.array(out, float), np.array(out_skin, object)
    return Chunk(tri, skin) + chunk.take(chunk.made)


# ── Pictures ────────────────────────────────────────────────────────────────────────────────────

class Pictures:
    """Colour, shape and finish of one of the sources' materials, as floats from 0 to 255."""

    def __init__(self, colour, shape, orm, ao=None, size=None):
        load = lambda f: Image.open(f).convert('RGB')
        colour, shape, orm = load(colour), load(shape), load(orm)
        size = size or max(colour.size[0], shape.size[0])
        fit = lambda i: np.asarray(i.resize((size, size), Image.LANCZOS) if i.size != (size, size) else i, np.float32).copy()
        self.colour, self.shape, self.finish, self.size = fit(colour), fit(shape), fit(orm), size
        if ao is None:
            self.finish[:, :, 0] = 255
        elif ao != orm:
            self.finish[:, :, 0] = fit(load(ao))[:, :, 0]

    def heal(self, *boxes, lean=True):
        """Fills boxes (left, top, right, bottom, from 0 to 1) from what is round them, with their grain, or with
        that at a place given after them."""
        for l, t, r, b, *grain in boxes:
            n = self.size
            x0, y0, x1, y1 = int(l * n), int(t * n), math.ceil(r * n), math.ceil(b * n)
            for picture in (self.colour, self.finish) + ((self.shape,) if lean else ()):
                fill(picture, x0, y0, x1, y1, [int(g * n) for g in grain])

    def rub(self, *lines):
        """Takes writing out of wood that has a figure of its own. Each line (x, y, x, y, how far round it, and the way
        to a clean place, all from 0 to 1) is covered with what is at that place, soft at its edge."""
        was = [np.array(p) for p in (self.colour, self.finish, self.shape)]
        v, u = np.mgrid[:self.size, :self.size].astype(np.float32) / self.size
        for x0, y0, x1, y1, wide, dx, dy in lines:
            along = np.array([x1 - x0, y1 - y0])
            t = np.clip(((u - x0) * along[0] + (v - y0) * along[1]) / max(along @ along, 1e-12), 0, 1)
            far = np.hypot(u - x0 - t * along[0], v - y0 - t * along[1]) / wide
            some = np.nonzero(far < 1.3)
            clean = some[0] + round(dy * self.size), some[1] + round(dx * self.size)
            much = np.clip((1.3 - far[some]) / 0.3, 0, 1)
            much = (much * much * (3 - 2 * much))[:, None]
            edge = far[some] > 1
            for picture, old in zip((self.colour, self.finish, self.shape), was):
                new = old[clean] + (old[some][edge].mean(0) - old[clean][edge].mean(0))
                picture[some] = np.clip(picture[some] * (1 - much) + new * much, 0, 255)

    def under(self, chunk, spare=3):
        """Which of its dots some triangles wear, and a few round them."""
        mask = Image.new('L', (self.size, self.size))
        pen = ImageDraw.Draw(mask)
        for corners in chunk.tri[:, :, 6:8] % 1 * self.size:
            pen.polygon([tuple(c) for c in corners], fill=255)
        return np.asarray(mask.filter(ImageFilter.MaxFilter(2 * spare + 1))) > 0

    def tone(self, colour=None, rough=None, metal=None, where=None):
        """Changes with functions of the whole picture's values."""
        m = slice(None) if where is None else where(self)
        if colour:
            self.colour[m] = np.clip(colour(self.colour[m]), 0, 255)
        if rough:
            self.finish[:, :, 1][m] = np.clip(rough(self.finish[:, :, 1][m]), 0, 255)
        if metal is not None:
            self.finish[:, :, 2][m] = metal


def fill(picture, x0, y0, x1, y1, grain=()):
    h, w = y1 - y0, x1 - x0
    # Straight from each side to the one opposite, the nearer one counting more.
    smooth = lambda line: np.stack([np.convolve(np.pad(line[:, c], 4, 'edge'), np.ones(9) / 9, 'valid') for c in range(3)], 1)
    left, right, top, bottom = (smooth(p.mean(k)) if p.size else None for p, k in (
        (picture[y0:y1, max(x0 - 6, 0):x0], 1), (picture[y0:y1, x1:x1 + 6], 1), (picture[max(y0 - 6, 0):y0, x0:x1], 0), (picture[y1:y1 + 6, x0:x1], 0)))
    # At the edge of the picture there is one side only.
    left, right = right if left is None else left, left if right is None else right
    top, bottom = bottom if top is None else top, top if bottom is None else bottom
    x, y = (np.arange(w) + 0.5) / w, (np.arange(h) + 0.5) / h
    across = left[:, None] * (1 - x)[None, :, None] + right[:, None] * x[None, :, None]
    down = top[None] * (1 - y)[:, None, None] + bottom[None] * y[:, None, None]
    near_x, near_y = 1 / np.minimum(x, 1 - x)[None, :, None] / w, 1 / np.minimum(y, 1 - y)[:, None, None] / h
    even = (across * near_x + down * near_y) / (near_x + near_y)
    # The grain comes from the emptiest side, turned over as often as needed.
    best, score = None, 1e9
    for by, bx in ([(grain[1] - y0, grain[0] - x0)] if grain else [(-h, 0), (h, 0), (0, -w), (0, w)]):
        a, b = y0 + by, x0 + bx
        if a < 0 or b < 0 or a + h > picture.shape[0] or b + w > picture.shape[1]:
            continue
        patch = picture[a:a + h, b:b + w]
        rough = np.abs(np.diff(patch, axis=0)).mean() + np.abs(np.diff(patch, axis=1)).mean()
        if rough < score:
            best, score = patch, rough
    if best is not None:
        k = 9
        pad = np.pad(best, ((k, k), (k, k), (0, 0)), 'reflect')
        total = np.pad(pad.cumsum(0).cumsum(1), ((1, 0), (1, 0), (0, 0)))
        s = 2 * k + 1
        blurred = (total[s:, s:] - total[:-s, s:] - total[s:, :-s] + total[:-s, :-s]) / (s * s)
        grain = best - blurred[:h, :w]
        spread = grain.std() * 2.5 + 1e-3
        even = even + np.clip(grain, -spread, spread)
    picture[y0:y1, x0:x1] = np.clip(even, 0, 255)


# How the made shapes look: linear colour, roughness, metal, and how uneven.
FINISHES = {
    'steel': ((0.42, 0.42, 0.43), 0.36, 1, 0.10),
    'steel-in': ((0.26, 0.26, 0.27), 0.42, 1, 0.16),
    'steel-dark': ((0.065, 0.068, 0.075), 0.46, 1, 0.12),
    'steel-blue': ((0.045, 0.052, 0.068), 0.33, 1, 0.10),
    'phosphate': ((0.075, 0.078, 0.075), 0.72, 0.85, 0.16),
    'polymer': ((0.016, 0.016, 0.017), 0.62, 0, 0.12),
    'brass': ((0.78, 0.52, 0.20), 0.27, 1, 0.07),
    'copper': ((0.72, 0.36, 0.20), 0.27, 1, 0.06),
    'nickel': ((0.62, 0.59, 0.53), 0.28, 1, 0.08),
    'lead': ((0.17, 0.17, 0.18), 0.58, 1, 0.14),
    'primer': ((0.62, 0.55, 0.42), 0.38, 1, 0.10),
    'red': ((0.30, 0.018, 0.014), 0.42, 0, 0.06),
    'green': ((0.05, 0.12, 0.04), 0.45, 0, 0.06),
    'follower': ((0.42, 0.10, 0.02), 0.5, 0, 0.06),
    'rubber': ((0.012, 0.012, 0.012), 0.85, 0, 0.10),
    'wood': ((0.16, 0.065, 0.025), 0.5, 0, 0.25),
    'flint': ((0.10, 0.09, 0.08), 0.45, 0, 0.35),
    'leather': ((0.10, 0.045, 0.02), 0.75, 0, 0.2),
    'white': ((0.75, 0.75, 0.72), 0.5, 0, 0.02),
}


def srgb(c):
    c = np.asarray(c, np.float64)
    return np.where(c < 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-9) ** (1 / 2.4) - 0.055) * 255


def swatch(name, width, height, seed=5):
    colour, rough, metal, uneven = FINISHES[name]
    rng = np.random.default_rng(seed + len(name))
    noise = np.zeros((height, width))
    for step, weight in ((32, 0.35), (12, 0.3), (4, 0.2), (1, 0.15)):
        coarse = rng.normal(size=(height // step + 2, width // step + 2))
        image = Image.fromarray(coarse.astype(np.float32)).resize((width + step, height + step), Image.BICUBIC)
        noise += np.asarray(image)[:height, :width] * weight
    # Turned on a lathe: rings run across.
    noise += np.repeat(rng.normal(size=(1, width)) * 0.2, height, 0)
    light = 1 + noise * uneven
    c = srgb(np.asarray(colour)[None, None] * light[:, :, None])
    s = np.full((height, width, 3), 128.0)
    s[:, :, 2] = 255
    f = np.zeros((height, width, 3))
    open_ = 1 - (np.arange(height) - 6) / (height - 12)
    f[:, :, 0] = np.clip(open_, 0.02, 1)[:, None] * 255
    f[:, :, 1] = np.clip(rough * (1 + noise * uneven * 1.4), 0.08, 1) * 255
    f[:, :, 2] = metal * 255
    return c, s, f


# ── Packing ─────────────────────────────────────────────────────────────────────────────────────

CELL = 8


def islands(uv):
    """Which patch of the picture each triangle belongs to."""
    keys = np.round(uv.reshape(-1, 2) * 40000).astype(np.int64)
    _, vertex = np.unique(keys, axis=0, return_inverse=True)
    vertex = vertex.reshape(-1, 3)
    parent = np.arange(vertex.max() + 1)

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for a, b, c in vertex:
        ra, rb, rc = find(a), find(b), find(c)
        parent[ra] = rb
        parent[find(rb)] = rc
    root = np.array([find(v) for v in vertex[:, 0]])
    return np.unique(root, return_inverse=True)[1]


def groups(uv, res=1024):
    """Islands, with those that lie over each other counted as one, because they wear the same patch. Moves each
    into the picture first. Gives a number for each triangle."""
    which = islands(uv)
    n = which.max() + 1
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            i = parent[i]
        return i
    drawn = np.full((res, res), -1, np.int32)
    size = [0] * n
    for i in range(n):
        mine = which == i
        low = uv[mine].min((0, 1))
        uv[mine] -= np.floor(low + 1e-4)
    for i in np.argsort([-(which == i).sum() for i in range(n)]):
        t = uv[which == i] * res
        x0, y0 = np.floor(t.min((0, 1))).astype(int)
        x1, y1 = np.ceil(t.max((0, 1))).astype(int) + 1
        image = Image.new('1', (max(x1 - x0, 1), max(y1 - y0, 1)))
        pen = ImageDraw.Draw(image)
        for p in t:
            pen.polygon([tuple(c - (x0, y0)) for c in p], fill=1)
        mask = np.asarray(image)
        ys, xs = np.nonzero(mask)
        ys, xs = np.clip(ys + y0, 0, res - 1), np.clip(xs + x0, 0, res - 1)
        under = drawn[ys, xs]
        hit = under[under >= 0]
        if len(ys) and len(hit) > 0.25 * len(ys):
            for other in np.unique(hit):
                if (hit == other).sum() > 0.1 * len(ys):
                    parent[find(i)] = find(int(other))
        drawn[ys, xs] = np.where(under < 0, i, under)
    return np.unique([find(i) for i in which], return_inverse=True)[1]


def place(masks, side):
    """Puts shapes made of cells on a square, large ones first. None if they don't fit."""
    taken = np.zeros((side, side), np.float32)
    out = [None] * len(masks)
    shape = (side * 2, side * 2)
    ground = np.fft.rfft2(taken, shape)
    for i in sorted(range(len(masks)), key=lambda i: -max(masks[i].shape) * 1000 - masks[i].sum()):
        m = masks[i]
        h, w = m.shape
        if h > side or w > side:
            return None
        hits = np.fft.irfft2(ground * np.conj(np.fft.rfft2(m.astype(np.float32), shape)), shape)[:side - h + 1, :side - w + 1]
        free = np.nonzero(hits.ravel() < 0.5)[0]
        if not len(free):
            return None
        ys, xs = np.divmod(free, side - w + 1)
        # Towards the corner, which leaves the rest in one piece.
        best = np.argmin(np.maximum(ys + h, xs + w) * 4 + ys + xs)
        y, x = ys[best], xs[best]
        out[i] = (x, y)
        taken[y:y + h, x:x + w] += m
        ground = np.fft.rfft2(taken, shape)
    return out


def spill(layers, covered):
    """Fills what nothing covers with the colour of the nearest patches, so that no seam shows from afar."""
    if covered.all():
        return
    h, w = covered.shape
    if h == 1 or w == 1:
        return
    weight = covered.astype(np.float32)
    pool = lambda a: a.reshape(h // 2, 2, w // 2, 2, -1).sum((1, 3))
    few = pool(weight)[:, :, 0]
    small = [pool(l * weight[:, :, None]) / np.maximum(few, 1e-6)[:, :, None] for l in layers]
    spill(small, few > 0)
    for l, s in zip(layers, small):
        big = s.repeat(2, 0).repeat(2, 1)
        l[~covered] = big[~covered]


class Atlas:
    """One set of pictures for everything a gun is made of."""

    def __init__(self, pictures, size=2048, least=0.35, most=2.2):
        self.pictures, self.size, self.least, self.most = pictures, size, least, most

    def pack(self, chunks, weight=lambda name: 1.0):
        """Gives each of a list of (name, chunk) its place, and returns colour, shape and finish."""
        entries = []
        made = sorted({s for _, c in chunks for s in c.skin if s.startswith('made/')})
        for skin in made:
            entries.append(dict(skin=skin, users=[], swatch=(96, 64), density=None))
        for skin in sorted({s for _, c in chunks for s in c.skin if not s.startswith('made/')}):
            tri, back = [], []
            for k, (name, c) in enumerate(chunks):
                mine = np.nonzero(c.skin == skin)[0]
                tri.append(c.tri[mine])
                back.append(np.stack([np.full(len(mine), k), mine], 1))
            tri, back = np.concatenate(tri), np.concatenate(back)
            uv = tri[:, :, UV].copy()
            # Upside down ends of a strip that reach a little over the edge.
            group = groups(uv)
            pixels = self.pictures[skin].size
            for g in range(group.max() + 1):
                mine = group == g
                u = uv[mine]
                low, high = np.clip(u.min((0, 1)), 0, 1), np.clip(u.max((0, 1)), 0, 1)
                flat = np.abs(np.cross(u[:, 1] - u[:, 0], u[:, 2] - u[:, 0])).sum() / 2 * pixels * pixels
                t = tri[mine]
                area = np.linalg.norm(np.cross(t[:, 1, AT] - t[:, 0, AT], t[:, 2, AT] - t[:, 0, AT]), axis=1).sum() / 2
                wanted = max(weight(chunks[k][0]) for k in np.unique(back[mine][:, 0]))
                x0, y0 = np.floor(low * pixels).astype(int) - 2
                x1, y1 = np.ceil(high * pixels).astype(int) + 2
                entries.append(dict(skin=skin, uv=u, users=back[mine], box=(x0, y0, x1, y1), pixels=pixels,
                                    density=math.sqrt(flat / max(area, 1e-12)), wanted=wanted))
        lo, hi, best = 500.0, 40000.0, None
        for _ in range(11):
            dense = math.sqrt(lo * hi)
            for e in entries:
                if e['density'] is None:
                    e['scale'] = 1.0
                    e['mask'] = np.ones((e['swatch'][1] // CELL, e['swatch'][0] // CELL), bool)
                    continue
                e['scale'] = min(max(dense * e['wanted'] / e['density'], self.least), self.most)
                e['mask'] = self.cells(e)
            if sum(e['mask'].sum() for e in entries) > (self.size // CELL) ** 2 * 0.97:
                spots = None
            else:
                spots = place([e['mask'] for e in entries], self.size // CELL)
            if spots:
                best = (dense, [e['scale'] for e in entries], spots)
                lo = dense
            else:
                hi = dense
            if hi / lo < 1.02:
                break
        if not best:
            raise SystemExit('nothing fits')
        dense, scales, spots = best
        layers = [np.zeros((self.size, self.size, 3), np.float32) for _ in range(3)]
        covered = np.zeros((self.size, self.size), bool)
        for e, scale, (cx, cy) in zip(entries, scales, spots):
            e['scale'] = scale
            X, Y = cx * CELL, cy * CELL
            if e['density'] is None:
                w, h = e['swatch']
                for l, s in zip(layers, swatch(e['skin'][5:], w, h)):
                    l[Y:Y + h, X:X + w] = s
                covered[Y:Y + h, X:X + w] = True
                for k, (name, c) in enumerate(chunks):
                    mine = c.skin == e['skin']
                    u = c.tri[mine][:, :, UV]
                    new = c.tri[mine]
                    new[:, :, 6] = (X + 6 + np.clip(u[:, :, 0], 0, 1) * (w - 12)) / self.size
                    new[:, :, 7] = (Y + 6 + np.clip(u[:, :, 1], 0, 1) * (h - 12)) / self.size
                    c.tri[mine] = new
                continue
            x0, y0, x1, y1 = e['box']
            p = self.pictures[e['skin']]
            w, h = max(round((x1 - x0) * scale), 1), max(round((y1 - y0) * scale), 1)
            ys, xs = np.clip(np.arange(y0, y1), 0, p.size - 1), np.clip(np.arange(x0, x1), 0, p.size - 1)
            mask = self.cells(e).repeat(CELL, 0).repeat(CELL, 1)[:h, :w]
            H, W = mask.shape
            for l, source in zip(layers, (p.colour, p.shape, p.finish)):
                crop = source[ys][:, xs]
                fit = np.stack([np.asarray(Image.fromarray(crop[:, :, c]).resize((w, h), Image.LANCZOS)) for c in range(3)], 2)
                l[Y:Y + H, X:X + W][mask] = fit[:H, :W][mask]
            covered[Y:Y + H, X:X + W] |= mask
            new = np.stack([X + (e['uv'][:, :, 0] * p.size - x0) * w / (x1 - x0), Y + (e['uv'][:, :, 1] * p.size - y0) * h / (y1 - y0)], 2) / self.size
            for (k, t), at in zip(e['users'], new):
                chunks[k][1].tri[t, :, UV] = at
        for l in layers:
            np.clip(l, 0, 255, out=l)
        spill(layers, covered)
        # Shrinking and stretching shortens a direction.
        lean = (layers[1][:, :, :2] - 128) / 127
        size = np.sqrt(np.maximum((lean ** 2).sum(2) + ((layers[1][:, :, 2] - 128) / 127) ** 2, 1e-6))
        layers[1][:, :, :2] = lean / size[:, :, None] * 127 + 128
        layers[1][:, :, 2] = 255
        print(f'  {len(entries)} patches at {dense:.0f} pixels a metre, {covered.mean():.0%} of the picture used')
        return layers

    def cells(self, e):
        """The cells of the picture that a patch touches at its new size, and those next to them."""
        x0, y0, x1, y1 = e['box']
        k = e['scale'] / CELL
        w, h = math.ceil((x1 - x0) * k) + 1, math.ceil((y1 - y0) * k) + 1
        fine = 4
        image = Image.new('L', (w * fine, h * fine))
        pen = ImageDraw.Draw(image)
        for p in (e['uv'] * e['pixels'] - (x0, y0)) * k * fine:
            pen.polygon([tuple(c) for c in p], fill=1, outline=1)
        m = np.asarray(image).reshape(h, fine, w, fine).max((1, 3)) > 0
        # Half a cell of room on every side.
        grown = m.copy()
        grown[1:] |= m[:-1]
        grown[:-1] |= m[1:]
        m2 = grown.copy()
        grown[:, 1:] |= m2[:, :-1]
        grown[:, :-1] |= m2[:, 1:]
        return grown


# ── Files ───────────────────────────────────────────────────────────────────────────────────────

def packed(tri):
    """Vertices as they are stored: place in steps, normal in 16 bits, and uvs with the tangent in their last bits."""
    rows = tri.reshape(-1, 12)
    low, high = rows[:, AT].min(0), rows[:, AT].max(0)
    middle, half = (low + high) / 2, max((high - low).max() / 2, 1e-6)
    step = half / 32767
    at = np.round((rows[:, AT] - middle) / step).astype(np.int16)
    stored = np.round(unit(rows[:, NORMAL]) * 32767).astype(np.int16)
    # What the shader sees: read back as floats, made unit length, and rounded to ten bits.
    seen = unit(stored.astype(np.float32) * np.float32(1 / 32767))
    seen = unit(np.floor(seen * 511 + 0.5) / 511)
    x, y, z = seen.T
    s = np.where(z >= 0, 1.0, -1.0)
    a = -1 / (s + z)
    b = x * y * a
    t1 = np.stack([1 + s * x * x * a, s * b, -s * x], 1)
    t2 = np.stack([b, s + y * y * a, -y], 1)
    angle = np.arctan2((rows[:, ALONG] * t2).sum(1), (rows[:, ALONG] * t1).sum(1)) / (2 * math.pi) % 1
    part = np.floor(angle * 256 + 0.5) % 256 / 256 + 1 / 512
    cell = np.clip(np.round(rows[:, UV] * 32768), 0, 32767)
    uv = np.stack([(cell[:, 0] + part) / 32768, (cell[:, 1] + np.where(rows[:, HAND] > 0, 0.25, 0.75)) / 32768], 1).astype(np.float32)
    both = np.zeros(len(rows), dtype=[('at', '<i2', 3), ('pad', '<i2'), ('normal', '<i2', 3), ('pad2', '<i2'), ('uv', '<f4', 2)])
    both['at'], both['normal'], both['uv'] = at, stored, uv
    unique, back = np.unique(both, return_inverse=True)
    index = back.reshape(-1, 3)
    index = index[(index[:, 0] != index[:, 1]) & (index[:, 1] != index[:, 2]) & (index[:, 0] != index[:, 2])]
    # In the order the triangles use them, which the GPU's cache likes.
    seen_first, first = np.unique(index.ravel(), return_index=True)
    order = seen_first[np.argsort(first)]
    new = np.zeros(len(unique), np.int64)
    new[order] = np.arange(len(order))
    return unique[order], new[index], middle, step


def write_glb(path, tri):
    vertices, index, middle, step = packed(tri)
    small = len(vertices) < 65536
    data = vertices.tobytes()
    flat = index.ravel().astype('<u2' if small else '<u4').tobytes()
    flat += b'\0' * (-len(flat) % 4)
    n = len(vertices)
    json_ = dict(
        asset=dict(version='2.0', generator='Blood XR, demos/dry-fire/bake'),
        extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'],
        scene=0, scenes=[dict(nodes=[0])],
        nodes=[dict(mesh=0, translation=[round(float(v), 7) for v in middle], scale=[float(step)] * 3)],
        meshes=[dict(primitives=[dict(attributes=dict(POSITION=0, NORMAL=1, TEXCOORD_0=2), indices=3)])],
        buffers=[dict(byteLength=len(data) + len(flat))],
        bufferViews=[dict(buffer=0, byteLength=len(data), byteStride=24, target=34962), dict(buffer=0, byteOffset=len(data), byteLength=len(flat), target=34963)],
        accessors=[
            dict(bufferView=0, componentType=5122, count=n, type='VEC3', min=vertices['at'].min(0).tolist(), max=vertices['at'].max(0).tolist()),
            dict(bufferView=0, byteOffset=8, componentType=5122, normalized=True, count=n, type='VEC3'),
            dict(bufferView=0, byteOffset=16, componentType=5126, count=n, type='VEC2'),
            dict(bufferView=1, componentType=5123 if small else 5125, count=index.size, type='SCALAR')],
    )
    text = json.dumps(json_, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    body = data + flat
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(body)))
        f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
        f.write(struct.pack('<II', len(body), 0x004E4942) + body)
    return len(index), n


def write_pictures(folder, layers, quality=(72, 78, 66)):
    colour, shape, finish = [Image.fromarray(np.round(l).astype(np.uint8)) for l in layers]
    finish = finish.resize((finish.width // 2, finish.height // 2), Image.BOX)
    for name, image, q in (('colour', colour, quality[0]), ('shape', shape, quality[1]), ('finish', finish, quality[2])):
        image.save(f'{folder}/{name}.avif', quality=q, subsampling='4:4:4', speed=4)
