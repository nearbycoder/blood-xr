# Makes the guns: python3 guns.py <sources> <guns folder> <id> ...
#
# <sources> holds what take.py wrote, and a folder of pictures for each model. CREDITS.md says where each comes
# from. A recipe says which loose pieces of a model belong to which part, adds what the model hasn't got inside,
# takes off makers' marks, and says how each part moves.
import glob
from forge import *


class Gun:
    def __init__(self, sources, out, name):
        self.sources, self.name = sources, name
        self.folder = f'{out}/{name}'
        self.out = out
        self.pictures = {}
        self.parts = {}
        self.chunks = {}
        self.sockets = {}
        self.rounds = {}
        self.quiet = {}
        self.mass = 1.0
        self.about = {'name': name}
        self.stack = None
        self.round_ = dict()

    def wears(self, skin, colour, shape, orm, ao=None, size=None):
        # The ending may be left out: a file says for itself what it is.
        f = lambda n: n and (f'{self.sources}/{n}' if '.' in n.split('/')[-1] else sorted(glob.glob(f'{self.sources}/{n}.*'))[0])
        self.pictures[skin] = Pictures(f(colour), f(shape), f(orm), f(ao), size)
        return self.pictures[skin]

    def part(self, name, chunk, kind='fixed', axis=None, pivot=None, from_=None, to=None, parent=None):
        about = {}
        for key, value in (('parent', parent), ('kind', kind), ('axis', axis), ('pivot', pivot), ('from', from_), ('to', to)):
            if value is not None:
                about[key] = [round(float(v), 6) for v in value] if key in ('axis', 'pivot') else value
        self.parts[name] = about
        self.chunks[name] = chunk
        return chunk

    def write(self, size=2048, weight=None, angle=15.0, quality=(72, 78, 66)):
        os.makedirs(self.folder, exist_ok=True)
        weight = weight or {}
        every = []
        total = 0
        for name, chunk in list(self.chunks.items()) + [(f'rounds/{k}', c) for k, c in self.rounds.items()]:
            smooth = rounder(chunk, **{**dict(angle=angle), **self.round_.get(name, {})})
            every.append((name, smooth))
        atlas = Atlas(self.pictures, size)
        layers = atlas.pack(every, lambda n: weight.get(n, 1.0))
        write_pictures(self.folder, layers, quality)
        for name, chunk in every:
            path = f'{self.folder}/{name}.glb'
            os.makedirs(os.path.dirname(path), exist_ok=True)
            n, v = write_glb(path, chunk.tri)
            total += 0 if name.startswith('rounds/') else n
            print(f'  {name:14} {n:6} triangles from {len(self.chunks.get(name, chunk).tri):6}, {os.path.getsize(path) // 1024} KB')
            if name in self.parts:
                self.parts[name]['mesh'] = f'{name}.glb'
        if self.about is not None:
            np.save(f'{self.sources}/{self.name}.whole.npy', np.concatenate([c.tri for _, c in every]).astype(np.float32))
        for name, chunk in every:
            if self.about is None or name in ('magazine', 'clip'):
                np.save(f'{self.sources}/{self.name}+' + name.replace('/', '+') + '.whole.npy', chunk.tri.astype(np.float32))
        if self.about is not None:
            self.describe()
        used = sum(os.path.getsize(f'{self.folder}/{f}') for f in os.listdir(self.folder) if f != 'rounds')
        print(f'{self.name}: {total} triangles, {used // 1024} KB')


    def describe(self):
        """Says what was made in gun.json, and leaves what it says about handling as it is."""
        path = f'{self.folder}/gun.json'
        about = json.load(open(path)) if os.path.exists(path) else {}
        about.update(mass=self.mass, whole='whole.glb', **self.about)
        was, parts = about.get('parts', {}), {}
        for name, part in self.parts.items():
            old = {k: v for k, v in was.get(name, {}).items() if k in ('hold', 'reach')}
            if 'hold' in old:
                # Fingers go to the part itself, wherever a stand-in had it.
                chunk = self.chunks[name]
                old['hold'] = np.clip(old['hold'], chunk.low, chunk.high)
            parts[name] = {**old, **part}
        about['parts'] = parts
        about['sockets'] = {**about.get('sockets', {}), **self.sockets}
        if self.stack:
            about['stack'] = self.stack
        about['solid'], about['center'] = boxes(np.concatenate([c.tri for c in self.chunks.values()]))

        def short(v):
            if isinstance(v, dict):
                return '{' + ', '.join(f'"{k}": {short(x)}' for k, x in v.items()) + '}'
            if isinstance(v, (list, tuple, np.ndarray)):
                return '[' + ', '.join(short(x) for x in v) + ']'
            if isinstance(v, (float, np.floating)):
                return json.dumps(round(float(v), 5) + 0.0)
            return json.dumps(v)
        rows = []
        for k, v in about.items():
            if k in ('parts', 'sockets') and v:
                rows.append(f'  "{k}": {{\n' + ',\n'.join(f'    "{n}": {short(x)}' for n, x in v.items()) + '\n  }')
            elif k == 'solid':
                rows.append(f'  "{k}": [\n' + ',\n'.join('    ' + short(x) for x in v) + '\n  ]')
            else:
                rows.append(f'  "{k}": {short(v)}')
        open(path, 'w').write('{\n' + ',\n'.join(rows) + '\n}\n')


def boxes(tri, count=5, bins=72):
    """A few boxes one behind the other that hold a gun, for lying on a table and knocking against things. Also
    where it balances, as if it were as thick everywhere."""
    at = tri[:, :, AT]
    low, high = at[:, :, 2].min(), at[:, :, 2].max()
    edges = np.linspace(low, high, bins + 1)
    size = np.zeros((bins, 2, 2))
    for i in range(bins):
        inside = at[(at[:, :, 2].min(1) < edges[i + 1]) & (at[:, :, 2].max(1) > edges[i])]
        # Long triangles are only partly in here.
        a, b = inside, np.roll(inside, -1, 1)
        points = [a[(a[:, :, 2] >= edges[i]) & (a[:, :, 2] <= edges[i + 1])]]
        for e in edges[i:i + 2]:
            d = b[:, :, 2] - a[:, :, 2]
            t = (e - a[:, :, 2]) / np.where(np.abs(d) < 1e-9, 1e9, d)
            hit = (t > 0) & (t < 1)
            points.append((a + (b - a) * t[:, :, None])[hit])
        points = np.concatenate(points)
        size[i] = points[:, :2].min(0), points[:, :2].max(0)
    cost = lambda i, j: float((size[i:j, 1].max(0) - size[i:j, 0].min(0))[1]) * (j - i)
    best = [[(cost(0, j), [0]) for j in range(1, bins + 1)]]
    for _ in range(count - 1):
        last = best[-1]
        best.append([min([(last[j - 1][0], last[j - 1][1])] + [(last[i - 1][0] + cost(i, j), last[i - 1][1] + [i]) for i in range(1, j)]) for j in range(1, bins + 1)])
    cuts = best[-1][-1][1] + [bins]
    out = []
    for i, j in zip(cuts, cuts[1:]):
        a, b = np.array([*size[i:j, 0].min(0), edges[i]]), np.array([*size[i:j, 1].max(0), edges[j]])
        out.append(dict(box=[round(float(v), 4) for v in b - a], at=[round(float(v), 4) for v in (a + b) / 2], look='steel'))
    area = np.linalg.norm(np.cross(at[:, 1] - at[:, 0], at[:, 2] - at[:, 0]), axis=1)
    middle = (at.mean(1) * area[:, None]).sum(0) / area.sum()
    return out, [0, round(float(middle[1]), 3), round(float(middle[2]), 3)]


def revolver(g):
    """Six shots of .38, double action. The model is a larger one, made to the size of its cartridge."""
    s = Source(g.sources, 'revolver-bdb6af', (0, 1, 0), (0, 0, 1), 0.00086)
    at = -np.array([0, 0.04722, 0.112])
    at[0] = -s[26].mid[0]
    take = lambda *n: s[n].moved(at)
    p = g.wears('revolver-bdb6af/Taurus', 'revolver-bdb6af/0.jpg', 'revolver-bdb6af/2.png', 'revolver-bdb6af/1.png', 'revolver-bdb6af/1.png')
    # Names, a bull's head, a red stripe down the back: a maker's, so they go.
    k = 1024
    p.heal(*[[v / k for v in box] for box in (
        (122, 50, 458, 104, 122, 168), (394, 676, 466, 704), (278, 686, 360, 716), (494, 614, 542, 662), (664, 692, 698, 724),
        (548, 902, 608, 934), (126, 782, 154, 798), (824, 802, 854, 820), (326, 548, 402, 628), (812, 200, 868, 238))])
    p.tone(colour=lambda c: c * 0 + 38, where=lambda p: (p.colour[:, :, 0] > p.colour[:, :, 1] * 1.8) & (p.colour[:, :, 0] > 60))
    # Two of its four windows off the barrel, which leaves the length that a gun of this size has.
    barrel, short = take(2, 38, 41), 0.0582
    barrel = barrel.cut((0, 0, -0.14255), (0, 0, 1)) + barrel.cut((0, 0, -0.14255 - short), (0, 0, -1)).moved((0, 0, short))
    # A maker's medal sat in the grip. Now a plain screw head does.
    cap = lathe([(0.0053, 0.0092), (0.0053, 0.0104), (0.0046, 0.0109), (0, 0.0112)], 'steel-dark', 28, 'x').moved((0, -0.1010, 0.0278))
    g.part('frame', take(1, 3, 4, 5, 9, 10, 12, 13, 14, 15, 33, 36, 40, 43, 44) + barrel + cap + cap.scaled((-1, 1, 1)))
    g.part('crane', take(8, 25, 42, 37), 'turn', (0, 0, 1), (-0.0040, -0.0385, 0), 0, 92)
    g.part('cylinder', take(0), 'turn', (0, 0, 1), (0, -0.01237, 0), 0, 360, 'crane')
    g.part('ejector', take(23, 24, 32, 34, 35, 39), 'slide', (0, 0, 1), None, 0, 0.022, 'crane')
    g.part('hammer', take(7), 'turn', (1, 0, 0), (0, -0.030, -0.030), 0, 35)
    g.part('trigger', take(22), 'turn', (-1, 0, 0), (0, -0.036, -0.058), 0, 16)
    g.part('latch', take(6, 11), 'slide', (0, 0, -1), None, 0, 0.0035)
    g.mass = 1.15
    g.about = {}
    base = 0.0686 - 0.112
    g.sockets = dict(grip=[0, -0.062, 0.006], support=[0, -0.070, -0.006], muzzle=[0, 0, -0.2671 + short], chamber=[0, 0, base],
                     eject=[0, 0, base], sight_front=[0, 0.0204, -0.254 + short], sight_rear=[0, 0.0192, 0.0815 - 0.112], gate=[0, 0, base])


def cartridge(wide, case, long, radius, finish='copper', rimmed=False, neck=None, belt=0.0, flat=0.0):
    """A round of ammunition, as its case after the shot, its bullet, and the two together."""
    mouth = radius + 0.00028
    top = neck or mouth
    rim = wide * (1.14 if rimmed else 1.0)
    thick = 0.0013
    # From the mouth, along the outside to the base.
    out = [(top - 0.00018, -case), (top, -case + 0.0002)]
    if neck:
        out += [(neck, -case + 0.17 * case), (wide * 0.93, -case + 0.27 * case)]
    groove = [(wide, -0.0036), (wide * 0.87, -0.0030), (wide * 0.87, -thick)] if not rimmed else [(wide, -thick)]
    edge = [(rim - 0.0002, -thick), (rim, -thick + 0.0002), (rim, -0.0002), (rim - 0.0002, 0)]
    pocket_ = 0.00225 if wide < 0.0055 else 0.0027
    flat_ = [(pocket_ + 0.00012, 0), (pocket_, -0.00018)]
    inside = [(0, -0.0045), (min(top, wide) - 0.0009, -0.0050)] + ([(wide * 0.86, -case + 0.30 * case), (neck - 0.0004, -case + 0.18 * case)] if neck else []) + [(top - 0.0004, -case + 0.0001), (top - 0.00018, -case)]
    sides = 24
    body = lathe(out + groove + edge + flat_, 'brass', sides, crease=25)
    hollow = lathe(inside, 'brass', sides, shade=np.linspace(0.97, 0.35, len(inside)), crease=25)
    primer = lathe([(pocket_, -0.00018), (pocket_ - 0.0003, -0.00008), (0, -0.00008)], 'primer', 20, shade=[0.5, 0.05, 0])
    struck = lathe([(pocket_, -0.00018), (pocket_ - 0.0003, -0.00008), (0.0009, -0.0001), (0.0006, -0.0004), (0, -0.00052)], 'primer', 20, shade=[0.5, 0.05, 0.05, 0.4, 0.5], crease=60)
    # The nose is a curve that starts along the side.
    nose = min(long - case, radius * 5.5) if neck else (long - case) * 0.94
    t = np.linspace(0, 1, 9)
    tip = max(flat, 0.0002)
    curve = [(tip + (radius - tip) * math.sqrt(max(1 - (1 - x) ** (1.75 if neck else 2.3), 0)), -long + nose * x) for x in t]
    seat = -case + 0.006
    shot = lathe([(0, -long)] + curve + [(radius, seat - 0.0004), (radius - 0.0004, seat), (0, seat)], finish, sides, crease=40)
    outer = lathe([(top - 0.00018, -case), (radius, -case + 0.0002)][::-1], 'brass', sides, shade=0.5)
    return dict(case=body + hollow + struck, bullet=shot, round=body + primer + outer + shot.take(shot.tri[:, :, 2].max(1) < -case + 0.0065))


def shell(r=0.01015, long=0.060):
    """A shotgun shell: a ribbed hull in a brass head. Closed by a star of six folds, and opened by the shot."""
    head, sides = 0.0165, 32
    brass = lathe([(r + 0.00005, -head), (r + 0.0002, -head + 0.0002), (r + 0.0002, -0.0052), (r + 0.00005, -0.0046), (r + 0.0002, -0.0040), (r + 0.0002, -0.0016),
                   (r + 0.0011, -0.0014), (r + 0.0011, -0.0003), (r + 0.0008, 0), (0.0062, 0), (0.0060, -0.0002), (0.0046, -0.0002), (0.0044, 0), (0.0031, 0), (0.0030, -0.0002)], 'brass', sides, crease=25)
    primer = lathe([(0.0030, -0.0002), (0.0027, -0.0001), (0, -0.0001)], 'nickel', 24, shade=[0.5, 0, 0])
    struck = lathe([(0.0030, -0.0002), (0.0027, -0.0001), (0.0011, -0.0001), (0.0008, -0.0005), (0, -0.0006)], 'nickel', 24, shade=[0.5, 0, 0, 0.4, 0.5], crease=60)
    around = np.linspace(0, 2 * np.pi, 24 * 4 + 1)
    ribs = 0.00011 * np.cos(24 * around)
    ring_ = lambda radius, z: np.stack([radius * np.cos(around), radius * np.sin(around), np.broadcast_to(z, around.shape)], 1)
    hull = lambda end: cloth([ring_(r + ribs, -head + 0.0004), ring_(r + ribs, end)], 'red', around=True)
    folds = np.abs(((around * 6 / (2 * np.pi)) % 1) - 0.5) * 2  # 1 on a crease, 0 between
    star = [ring_(r + ribs * (1 - k) - 0.0012 * k * k, -long + 0.0008 - 0.0009 * math.sin(k * math.pi / 2)) for k in np.linspace(0, 1, 5)]
    for q in np.linspace(0.93, 0, 8):
        star.append(ring_((r - 0.0012) * q, -long + 0.0022 * (1 - q) ** 0.6 + 0.0010 * (1 - folds) ** 3 * min(1, (1 - q) * 5) * (0.35 + 0.65 * q)))
    shut = cloth(star, 'red', shade=np.concatenate([np.zeros(5), np.linspace(0.1, 0.55, 8)])[:, None] * np.ones(len(around)), around=True)
    # After the shot the folds stand up again, not quite straight.
    lift = [ring_(r + ribs * (1 - k) - 0.0007 * k * (1 - folds) ** 2, -long + 0.0075 - 0.0125 * k + 0.0014 * k * (1 - folds) ** 4) for k in np.linspace(0, 1, 7)]
    within = [np.concatenate([p[:, :2] * (1 - 0.0008 / r), p[:, 2:]], 1) for p in lift[::-1]]
    opened = cloth(lift, 'red', around=True) + cloth([lift[-1], within[0]], 'red', around=True)
    opened += cloth(within, 'red', shade=np.linspace(0.05, 0.4, 7)[:, None] * np.ones(len(around)), around=True)
    hollow = lathe([(0, -0.014), (r - 0.0014, -0.0145), (r - 0.0008, -0.030), (r - 0.0008, -long + 0.0075)], 'red', sides, shade=[0.99, 0.98, 0.8, 0.4])
    a = np.linspace(-np.pi / 2, np.pi / 2, 9)
    pellet = lathe(np.stack([0.0042 * np.cos(a), 0.0042 * np.sin(a) - 0.0042], 1), 'lead', 14, crease=60)
    return {'case': brass + struck + (hull(-long + 0.0075) + opened).flipped() + hollow, 'round': brass + primer + (hull(-long + 0.0008) + shut).flipped(), 'bullet': pellet}


def rounds(g):
    """Every kind of round, made to its real size, with a loader for six and a clip for five."""
    mm = lambda *v: [x / 1000 for x in v]
    kinds = {
        '9mm': cartridge(*mm(4.96, 19.1, 29.7, 4.5)),
        '45': cartridge(*mm(6.05, 22.8, 32.4, 5.7)),
        '38': cartridge(*mm(4.8, 29.3, 39, 4.5), finish='lead', rimmed=True, flat=0.0012),
        '45-long': cartridge(*mm(6.1, 32.6, 40.6, 5.7), finish='lead', rimmed=True, flat=0.0026),
        '30-lever': cartridge(*mm(5.35, 51.8, 64.8, 3.9), rimmed=True, neck=0.0042, flat=0.0014),
        '30-rifle': cartridge(*mm(5.95, 63.3, 84.8, 3.9), neck=0.0043),
        '30-rimmed': cartridge(*mm(6.2, 53.7, 77.0, 3.95), rimmed=True, neck=0.0043),
        '22-rifle': cartridge(*mm(4.8, 44.7, 57.4, 2.85), neck=0.0032),
        '12-gauge': shell(),
    }
    a = np.linspace(-np.pi / 2, np.pi / 2, 13)
    ball = lathe(np.stack([0.0068 * np.cos(a), 0.0068 * np.sin(a) - 0.0068], 1), 'lead', 22, crease=60)
    kinds['ball'] = dict(round=ball, bullet=ball)
    for name, set_ in kinds.items():
        for what, chunk in set_.items():
            g.part(f'{name}/{what}', chunk)
    # The loader holds six rounds by their rims, as far apart as the revolver's chambers are.
    apart, hole = 0.0124, 0.0053
    line = []
    for k in range(6):
        mid = math.pi / 2 + k * math.pi / 3
        c = np.array([math.cos(mid), math.sin(mid)]) * apart
        for t in np.linspace(-1, 1, 9):
            a = mid + math.pi - t * 1.25
            line.append(c + hole * np.array([math.cos(a), math.sin(a)]))
        end = mid + math.pi / 6
        for t in (-0.06, 0, 0.06):
            line.append(0.0150 * np.array([math.cos(end + t), math.sin(end + t)]))
    body = prism(line, -0.0060, 0.0004, 'polymer', 0.0004)
    plate = tube(0.0168, 0.0004, 0.0042, 'polymer', 48, 0.0007)
    knob = [(math.cos(a) * r_, math.sin(a) * r_) for i, a in enumerate(np.arange(72) * math.pi / 36) for r_ in [0.0074 if i % 2 else 0.0070]]
    g.part('loader', body + plate + tube(0.0055, 0.004, 0.0075, 'steel', 32) + prism(knob, 0.0068, 0.0162, 'steel', 0.0006) + tube(0.0042, 0.0160, 0.0168, 'steel-dark', 24))
    # A strip of spring steel folded over the rims of five rifle rounds.
    step, half, deep = 0.0121, 0.0304, 0.0061
    strip = block((-deep - 0.0006, -half, 0.0002), (deep + 0.0006, half, 0.0009), 'phosphate', 0.0002)
    for sx in (-1, 1):
        low, high = sorted((sx * (deep + 0.0006), sx * deep))
        strip += block((low, -half, -0.0022), (high, half, 0.0007), 'phosphate', 0.0002)
        low, high = sorted((sx * (deep + 0.0006), sx * (deep - 0.0010)))
        strip += block((low, -half, -0.0027), (high, half, -0.0021), 'phosphate', 0.0002)
        strip += block((sx * 0.0030 - 0.0006, -half + 0.002, -0.0001), (sx * 0.0030 + 0.0006, half - 0.002, 0.0003), 'phosphate', 0.0002)
    g.part('clip', strip)
    g.about = None


def pistol(g):
    """Nine millimetres, eight in the grip, an open-topped slide and a hammer."""
    s = Source(g.sources, 'service_pistol', (1, 0, 0), (0, 0, 1), 1, (0.010, 0.0006, 0.061))
    t = 'service_pistol/service_pistol'
    p = g.wears(t, t + '_diff_4k.jpg', t + '_nor_gl_4k.jpg', t + '_arm_4k.jpg', t + '_arm_4k.jpg', 2048)
    # It said nine, and eight go in.
    marks(p, ((785, 591, 822, 645),), flat=True)
    g.part('frame', s[0, 17, 18, 32, 33, 34, 35, 38, 44])
    g.part('slide', s[5, 19, 26, 29, 41], 'slide', (0, 0, 1), None, 0, 0.042)
    g.part('safety', s[23], 'turn', (1, 0, 0), (-0.012, 0.0045, 0.0165), 0, 40, 'slide')
    g.part('hammer', s[21], 'turn', (1, 0, 0), (0, -0.010, 0.036), 0, 40)
    g.part('trigger', s[31], 'turn', (-1, 0, 0), (0, -0.020, -0.047), 0, 18)
    # The catch that takes it apart, which here is the one that holds it open as well.
    g.part('slide_stop', s[36], 'slide', (0, 1, 0), None, 0, 0.0015)
    g.part('mag_release', s[40], 'slide', (1, 0, 0), None, 0, 0.002)
    g.part('magazine', s[3, 27].moved((0, 0, -0.1)), 'free')
    g.mass = 0.85
    g.about = dict(says='A steel slide, a hammer to thumb and eight in the grip.', holds=8)
    g.stack = dict(at=[0, -0.0128, 0.012], turn=[4, 0, 0], step=[0, -0.0103, 0.0023], zig=0, count=8)
    g.sockets = dict(grip=[0, -0.066, 0.016], support=[0, -0.07, 0.0], guard=[0, -0.036, -0.044], muzzle=[0, 0, -0.1638], chamber=[0, 0, -0.026],
                     eject=dict(at=[0.004, 0.008, -0.022], turn=[60, -90, 0]), magwell=dict(at=[0, -0.06, 0.009], turn=[-12.6, 0, 0]),
                     gate=[0, 0.006, -0.02], sight_front=[0, 0.0167, -0.155], sight_rear=[0, 0.0170, 0.016])


def pump(g):
    """Twelve bore. The hand under the barrel works it."""
    s = Source(g.sources, 'pump-20', (0, 1, 0), (0, 0, 1), 0.118, (0, -1.62, 0.6124))
    t = 'pump-20/'
    p = g.wears(t + 'R870', t + '5.png', t + '8.png', t + '6.png', t + '6.png')
    p.tone(colour=lambda c: c * 1.35 + 5)
    p.heal(*[[v / 1024 for v in box] for box in ((136, 425, 153, 488), (132, 518, 156, 682), (560, 344, 586, 446), (600, 462, 622, 588), (912, 470, 958, 584))])
    g.part('frame', s[0, 1, 3, 4, 5, 6, 10, 13, 18, 19, 20, 21, 22, 24, 25, 26, 27, 28, 32, 33, 34, 35, 36, 37, 39])
    g.part('pump', s[2, 9, 14], 'slide', (0, 0, 1), None, 0, 0.094)
    g.part('bolt', s[8, 38, 40], 'slide', (0, 0, 1), None, 0, 0.094)
    g.part('lifter', s[7], 'turn', (1, 0, 0), (0, -0.040, -0.134), 0, 11)
    g.part('trigger', s[23], 'turn', (-1, 0, 0), (0, -0.047, -0.046), 0, 16)
    g.part('safety', s[17], 'slide', (-1, 0, 0), None, 0, 0.0035)
    g.part('slide_stop', s[29], 'slide', (0, 1, 0), None, 0, 0.003)
    g.mass = 3.2
    g.about = {}
    g.sockets = dict(grip=[0, -0.105, 0.0], support=[0, -0.036, -0.46], guard=[0, -0.064, -0.05], muzzle=[0, 0, -0.7763], chamber=[0, 0, -0.2215],
                     eject=dict(at=[0.019, 0.002, -0.17], turn=[25, -80, 0]), gate=dict(at=[0, -0.045, -0.17], turn=[35, 0, 0]),
                     sight_front=[0, 0.0208, -0.757], sight_rear=[0, 0.0208, -0.03], butt=0.362)


def marks(p, boxes, side=1024, flat=False):
    """Takes writing off a picture. Where the surface is flat its shape is simply made even."""
    p.heal(*[[v / side for v in box] for box in boxes], lean=not flat)
    if flat:
        for box in boxes:
            x0, y0, x1, y1 = (round(v / side * p.size) for v in box[:4])
            p.shape[y0:y1, x0:x1] = np.median(p.shape[y0:y1, x0:x1], (0, 1))


def red(p):
    """Where a picture is wood that came out too red."""
    c = p.colour
    return (c[:, :, 0] > c[:, :, 2] * 1.7) & (p.finish[:, :, 2] < 128)


def walnut(c):
    """The same grain in the brown of oiled walnut."""
    light = c @ np.array([0.5, 0.35, 0.15], np.float32)
    return light[:, None] * np.array([0.86, 0.52, 0.32], np.float32) + 4


def classic(g):
    """A steel frame, a hammer, eight fat rounds. The model has it twice, shut and open, and the second says
    exactly how far everything goes and about what."""
    s = Source(g.sources, 'classic-03', (0, 1, 0), (0, 0, 1), 1, (0, 0.160, 0.1158))
    t = 'classic-03/'
    p = g.wears(t + 'set1', t + '0', t + '2', t + '1', t + '1')
    marks(p, ((502, 296, 538, 506, 562, 345), (502, 500, 538, 706, 562, 345), (576, 258, 602, 364, 562, 372)), flat=True)
    marks(p, ((846, 702, 906, 762),))
    p = g.wears(t + 'set2', t + '3', t + '5', t + '4', t + '4')
    marks(p, ((355, 296, 384, 394),))
    # The insides of the housing and the grip safety are the back of the well.
    g.part('frame', s[0, 11, 13, 15, 21, 37, 38, 39, 40, 50, 54, 55] + s[15, 21].lining())
    g.part('slide', s[2, 19, 23, 25, 31, 33, 35, 45, 52, 63, 65], 'slide', (0, 0, 1), None, 0, 0.0476)
    g.part('barrel', s[4], 'turn', (1, 0, 0), (0, -0.0165, -0.1287), 0, 2)
    g.part('hammer', s[9], 'turn', (1, 0, 0), (0, -0.0177, 0.0170), 0, 63)
    pivot = (0, -0.0222, 0.0265)
    g.part('safety', s[17].turned((1, 0, 0), -11, pivot), 'turn', (1, 0, 0), pivot, 0, 11)
    g.part('trigger', s[29], 'slide', (0, 0, 1), None, 0, 0.004)
    g.part('slide_stop', s[27], 'turn', (-1, 0, 0), (0, -0.0173, -0.0557), 0, 8.4)
    g.part('mag_release', s[58], 'slide', (1, 0, 0), None, 0, 0.0015)
    g.part('magazine', s[6, 46, 60], 'free')
    g.mass = 1.1
    g.about = {}
    g.stack = dict(at=[0, -0.0145, -0.0004], turn=[6, 0, 0], step=[0, -0.0124, 0.0038], zig=0, count=8)
    g.sockets = dict(grip=[0, -0.066, 0.014], support=[0, -0.07, -0.002], guard=[0, -0.038, -0.05], muzzle=[0, 0, -0.163], chamber=[0, 0, -0.041],
                     eject=dict(at=[0.010, 0.007, -0.046], turn=[40, -95, 0]), magwell=dict(at=[0, -0.06, 0.012], turn=[-14, 0, 0]),
                     gate=[0, 0.006, -0.036], sight_front=[0, 0.0141, -0.153], sight_rear=[0, 0.0146, 0.003])


def frontier(g):
    """The old single action: one chamber at a time through a gate in its side."""
    s = Source(g.sources, 'frontier-12', (0, -1, 0), (0, 0, 1), 0.069, (0, 1.0, 0.1946))
    t = 'frontier-12/'
    p = g.wears(t + 'other', t + '0', t + '2', t + '1', t + '1')
    marks(p, ((90, 46, 120, 344),))
    # Blued, against a frame that is not.
    p.tone(colour=lambda c: c * (0.46, 0.49, 0.55), rough=lambda r: r * 0.85)
    p = g.wears(t + 'body', t + '3', t + '5', t + '4', t + '4')
    marks(p, ((3, 346, 72, 408), (752, 412, 802, 574), (956, 152, 992, 222), (420, 690, 446, 750)))
    p.tone(colour=walnut, where=red)
    g.part('frame', s[0, 2, 3, 4, 6, 7, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 29, 30, 31, 32, 34, 35])
    g.part('cylinder', s[1, 26, 33], 'turn', (0, 0, 1), (0, -0.01343, 0), 0, 360)
    g.part('gate', s[8], 'turn', (0, 0, -1), (0.0140, -0.0305, 0), 0, 80)
    g.part('ejector', s[9], 'slide', (0, 0, 1), None, 0, 0.045)
    g.part('hammer', s[5, 28], 'turn', (1, 0, 0), (0, -0.0366, -0.0292), 0, 50)
    g.part('trigger', s[27], 'turn', (-1, 0, 0), (0, -0.0441, -0.0439), 0, 14)
    g.mass = 1.05
    g.about = {}
    g.sockets = dict(grip=[0, -0.068, 0.018], support=[0, -0.07, 0.004], guard=[0, -0.066, -0.036], muzzle=[0, 0, -0.279], chamber=[0, 0, -0.0483],
                     eject=[0.0116, -0.0067, -0.0483], gate=[0.0116, -0.0067, -0.0483], sight_front=[0, 0.0131, -0.262], sight_rear=[0, 0.0128, -0.034])


def double(g):
    """Two barrels side by side, which fall open about a pin in front of the action."""
    # The bores run down a little towards the breech, so the model is tipped until they are level.
    s = Source(g.sources, 'double-22', (0, -1, 0.00491), (0, 0.00491, 1), 0.001, (0, 95, 55.7))
    t = 'double-22/'
    for m in ('Double_barrel_Izh_54', 'Double_barrel_Izh_54_2'):
        p = g.wears(t + m, t + '0', t + '2', t + '1', t + '1')
        # Rainbows, where only a shut gun was meant to be seen.
        p.tone(colour=lambda c: np.repeat(np.clip(c.mean(1), 74, 96)[:, None], 3, 1),
               where=lambda p: (np.ptp(p.colour, 2) > 12) & (p.colour[:, :, 0] < p.colour[:, :, 1:].max(2) + 4))
    g.part('frame', s[0, 2, 11, 12, 14, 15, 16, 19] + block((-0.0022, -0.0087, -0.1462), (0.0022, -0.0045, -0.1390), 'steel', 0.0003))
    g.part('barrels', s[1, 3, 5, 8, 9, 10, 13, 17, 18, 20], 'turn', (-1, 0, 0), (0, -0.024, -0.196), 0, 42)
    # What lifts the shells sits between the chambers and follows both.
    lift = block((-0.0030, -0.0125, -0.1470), (0.0030, -0.0045, -0.1411), 'steel', 0.0003)
    for x in (-1, 1):
        for k in range(6):
            line = [(x * (0.0139 + r * math.cos(a)), r * math.sin(a)) for r, a in ((r, math.radians(155 + (k + i) * 17)) for r, i in ((0.0105, 0), (0.0105, 1), (0.0128, 1), (0.0128, 0)))]
            lift += prism(line if x < 0 else line[::-1], -0.1470, -0.1410, 'steel', 0.0002)
    g.part('extractor', lift, 'slide', (0, 0, 1), None, 0, 0.008, 'barrels')
    g.part('latch', s[4], 'turn', (0, -1, 0), (0, 0.012, -0.113), 0, 32)
    # The model has one trigger. Two barrels have two, the one in front for the right.
    g.part('trigger', s[6].moved((0.0024, 0, -0.010)), 'turn', (-1, 0, 0), (0, -0.050, -0.100), 0, 16)
    g.part('trigger_2', s[6].moved((-0.0024, 0, 0.012)), 'turn', (-1, 0, 0), (0, -0.050, -0.078), 0, 16)
    g.part('safety', s[7], 'slide', (0, 0, 1), None, 0, 0.007)
    g.mass = 3.2
    g.about = {}
    g.sockets = dict(grip=[0, -0.066, 0.012], support=[0, -0.034, -0.31], guard=[0, -0.066, -0.082], muzzle=[0.0112, 0, -0.871], muzzle_2=[-0.0112, 0, -0.871],
                     chamber=[0.0138, 0, -0.1412], chamber_2=[-0.0138, 0, -0.1412], eject=dict(at=[0, 0.004, -0.141], turn=[40, 180, 0]),
                     gate=[0, 0.004, -0.137], butt=0.277, sight_front=[0, 0.0166, -0.865], sight_rear=[0, 0.0166, -0.15])


def lever(g):
    """Brass and walnut. The hand that shoots throws the lever, which moves everything."""
    s = Source(g.sources, 'lever-15', (1, 0, 0), (0, 0, 1), 0.5, (-0.47, -0.001, 0.1377))
    t = 'lever-15/'
    p = g.wears(t + 'M_Trims', t + '0', t + '2', t + '1', t + '1')
    # The model never moved, and where its parts touched it is as dark as night.
    p.finish[:, :, 0] = np.maximum(p.finish[:, :, 0], 110)
    p = g.wears(t + 'M_Brass', t + '6', t + '8', t + '7', t + '7')
    night = p.colour.mean(2) < 8
    p.tone(colour=lambda c: c * 0 + (112, 98, 58), rough=lambda r: r * 0 + 110, metal=230, where=lambda _: night)
    p.finish[:, :, 0][night] = 80
    p = g.wears(t + 'M_Walnut', t + '3', t + '5', t + '4', t + '4')
    p.tone(colour=lambda c: c * (1.35, 1.12, 0.92))
    g.wears(t + 'M_Steel', t + '9', t + '11', t + '10', t + '10')
    # Its long range sight stood up in the way of the other. A plain blade with a bead goes in front.
    sight = s[5].without((-1, 0.0152, -0.3085), (1, 1, -0.2965))
    sight += block((-0.0073, 0.0145, -0.3072), (0.0073, 0.0163, -0.3005), 'steel-dark', 0.0003)
    blade = block((-0.0009, 0.0165, -0.7155), (0.0009, 0.0236, -0.7045), 'steel-dark', 0.0003) + tube(0.0013, -0.7150, -0.7040, 'brass', 16, 0.0003).moved((0, 0.0236, 0))
    g.part('frame', s[0, 1, 3, 4, 6, 7, 10, 11, 12] + sight + blade)
    g.part('bolt', tube(0.0078, -0.2125, -0.150, 'steel', 32, 0.0006) + block((-0.0022, 0.0050, -0.2132), (0.0022, 0.0086, -0.172), 'steel-dark', 0.0004), 'slide', (0, 0, 1), None, 0, 0.052)
    g.part('lever', s[2], 'turn', (1, 0, 0), (0, -0.040, -0.130), 0, 58)
    g.part('hammer', s[8], 'turn', (1, 0, 0), (0, -0.030, -0.050), 0, 56)
    g.part('trigger', s[9], 'turn', (-1, 0, 0), (0, -0.045, -0.080), 0, 18)
    r = 0.0060
    line = [(0.1534 - r * math.cos(x), r * math.sin(x)) for x in np.linspace(math.pi / 2, -math.pi / 2, 11)] + [(0.1800, -r), (0.1800, r)]
    gate = prism(line, 0.0104, 0.0120, 'steel', 0.0004).turned((0, 1, 0), 90).moved((0, -0.0225, 0))
    g.part('gate', gate, 'turn', (0, 1, 0), (0.0112, -0.0225, -0.1480), 0, 14)
    g.mass = 3.4
    g.about = {'round': '45-long'}
    g.sockets = dict(grip=[0, -0.050, 0.004], support=[0, -0.030, -0.34], guard=[0, -0.066, -0.095], muzzle=[0, 0, -0.735], chamber=[0, 0, -0.2130],
                     eject=dict(at=[0, 0.012, -0.19], turn=[70, -60, 0]), gate=dict(at=[0.0125, -0.0225, -0.165], turn=[0, 18, 0]),
                     butt=0.265, sight_front=[0, 0.0249, -0.710], sight_rear=[0, 0.0236, -0.268])


def flintlock(g):
    """A horse pistol. The model was cocked, with its pan open; here it rests, with its pan shut."""
    s = Source(g.sources, 'flintlock-07', (0.99188, -0.0344, 0.12714), (-0.12714, 0, 0.99188), 0.01, (-18.64, -2.874, 0.695))
    t = 'flintlock-07/'
    g.wears(t + 'Metal_Mat.001', t + '0', t + '2', t + '1')
    g.wears(t + 'Wood_Mat', t + '3', t + '5', t + '4')
    cock, steel = (0.032, -0.0104, -0.0790), (0.0253, -0.0029, -0.1318)
    g.part('frame', s[0, 4, 5, 7, 9, 10, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30, 31, 32]
           + block((0.0135, -0.0045, -0.1200), (0.0150, 0.0035, -0.1090), 'steel-in', 0.0002, 0.7) + tube(0.0047, -0.0280, -0.0150, 'steel-dark', 20).turned((0, 1, 0), -90).moved((0, *steel[1:])))
    g.part('hammer', s[1, 2, 6, 8, 16, 18, 24].turned((-1, 0, 0), 38, cock), 'turn', (1, 0, 0), cock, 0, 46)
    g.part('frizzen', s[3].turned((1, 0, 0), 80, steel), 'turn', (-1, 0, 0), steel, 0, 80)
    g.part('trigger', s[14], 'turn', (-1, 0, 0), (0, -0.0322, -0.0709), 0, 14)
    g.part('ramrod', s[12], 'free')
    g.mass = 1.2
    g.about = {}
    g.sockets = dict(grip=[0, -0.052, 0.012], support=[0, -0.028, -0.20], guard=[0, -0.050, -0.075], muzzle=[0, 0, -0.4288], chamber=[0, 0, -0.125],
                     eject=[0, 0, -0.125], gate=dict(at=[0, 0, -0.4288], turn=[0, 180, 0]), sight_front=[0, 0.0165, -0.353], sight_rear=[0, 0.0150, -0.118])


def battle(g):
    """Eight in a clip that goes in whole from above, and jumps out after the last."""
    s = Source(g.sources, 'battle-09', (0, 1, 0), (0, 0, 1), 0.5515, (-0.015, -0.55, 0.0285))
    t = 'battle-09/'
    p = g.wears(t + 'M1_Garand', t + '3', t + '5', t + '4', t + '4')
    marks(p, ((821, 537, 834, 572, 786, 550), (835, 539, 844, 571, 787, 545), (844, 539, 852, 571, 787, 552)))
    wood = p.colour[:, :, 0] > p.colour[:, :, 2] * 1.6
    p.tone(colour=lambda c: c * 1.45, where=lambda _: wood)
    p.tone(colour=lambda c: c * 1.3, where=lambda _: ~wood)
    g.wears(t + 'Bullets', t + '0', t + '2', t + '1', t + '1')
    g.part('frame', s[0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 15, 16, 17, 18, 27, 28, 29, 31, 32, 33, 35, 36, 38, 39, 40, 41, 42, 43, 45, 8]
           + pocket((-0.0145, -0.0560, -0.2410), (0.0145, -0.0060, -0.1350), 'steel-in', ('+y', '+z'), (0.35, 0.95))
           + pocket((-0.0145, -0.0350, -0.1352), (0.0145, -0.0060, -0.1000), 'steel-in', ('+y', '-z'), (0.35, 0.95))
           + block((-0.0045, 0.0150, -0.1086), (0.0045, 0.0218, -0.1078), 'steel-in', 0.0004, 0.5)
           + tube(0.0045, -0.8155, -0.8145, 'steel-in', 20, 0.0002, 0.5).moved((0, 0.0182, 0)))
    g.part('bolt', s[9, 44], 'slide', (0, 0, 1), None, 0, 0.098)
    g.part('charging', s[34], 'slide', (0, 0, 1), None, 0, 0.098)
    g.part('trigger', s[30], 'turn', (-1, 0, 0), (0, -0.0520, -0.0960), 0, 12)
    g.part('safety', s[37], 'turn', (-1, 0, 0), (0, -0.0580, -0.1090), 0, 14)
    g.part('clip', s[14].moved((0.0, -0.1290, 0.0077)), 'free')
    g.mass = 4.3
    g.about = {}
    g.stack = dict(at=[0, -0.0139, -0.1465], turn=[0, 0, 0], step=[0, -0.0058, 0], zig=-0.0052, count=8)
    g.sockets = dict(grip=[0, -0.060, 0.004], support=[0, -0.046, -0.39], guard=[0, -0.070, -0.088], muzzle=[0, 0, -0.8548], chamber=[0, 0, -0.2375],
                     eject=dict(at=[0.010, 0.012, -0.20], turn=[50, -70, 0]), gate=dict(at=[0, 0.004, -0.190], turn=[-90, 0, 0]),
                     magwell=dict(at=[0, -0.030, -0.160], turn=[180, 0, 0]), butt=0.248)


def smg(g):
    """Fires from an open bolt. The model's stock was out, and so it is here."""
    s = Source(g.sources, 'smg-38', (1, 0, 0), (0, 0, 1), 0.982, (0.004, 0, 0.0998))
    t = 'smg-38/'
    p = g.wears(t + 'MP40', t + '0', t + '2', t + '1')
    # Blued, and less worn.
    p.tone(colour=lambda c: c ** 1.25 * 0.16 * np.array([0.98, 0.99, 1.02], np.float32), where=lambda p: p.finish[:, :, 2] > 128)
    p.tone(rough=lambda r: 112 + r * 0.25, where=lambda p: p.finish[:, :, 2] < 128)
    stock, end = (0, -0.0380, 0.0140), (0, -0.0380, 0.2400)
    g.part('frame', s[0, 1, 2, 3, 5, 6, 7, 12, 13, 14, 16, 17, 19, 22, 23, 24, 26, 28, 29, 33, 34, 35, 36, 37, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 52])
    g.part('bolt', s[10, 38], 'slide', (0, 0, 1), None, 0, 0.1)
    g.part('charging', s[9, 20], 'slide', (0, 0, 1), None, 0, 0.1)
    g.part('trigger', s[31], 'turn', (-1, 0, 0), (0, -0.0520, -0.0620), 0, 14)
    g.part('mag_release', s[21], 'slide', (1, 0, 0), None, 0, 0.003)
    g.part('stock', s[8, 11], 'turn', (1, 0, 0), stock, 0, 178)
    g.part('butt', s[4], 'turn', (1, 0, 0), end, 0, 90, 'stock')
    g.part('magazine', s[15, 27, 30, 32, 50, 51], 'free')
    g.mass = 4.0
    g.about = {}
    g.stack = dict(at=[0, -0.0118, -0.2815], turn=[0, 0, 0], step=[0, -0.0087, 0], zig=0.0023, count=25)
    g.sockets = dict(grip=[0, -0.092, 0.006], support=[0, -0.052, -0.205], guard=[0, -0.070, -0.046], muzzle=[0, 0, -0.5713], chamber=[0, 0, -0.3195],
                     eject=dict(at=[0.017, 0.006, -0.305], turn=[35, -80, 0]), magwell=[0, -0.100, -0.2965], gate=[0.016, 0.004, -0.305], butt=0.262,
                     sight_front=[0, 0.0297, -0.543], sight_rear=[0, 0.0297, -0.166])


def bolt(g):
    """A long rifle with a stock of thin layers. Without its telescope and the cloth around its butt."""
    s = Source(g.sources, 'bolt_action_rifle_7_62', (1, 0, 0), (0, 0, 1), 1, (-0.37, 0, 0.051))
    t = 'bolt_action_rifle_7_62/'
    n = t + 'bolt_action_rifle_7_62'
    p = g.wears(n, n + '_diff_4k', n + '_nor_gl_4k', n + '_arm_4k', n + '_arm_4k', 2048)
    marks(p, ((842, 361, 902, 385), (788, 67, 828, 80), (198, 668, 267, 686), (239, 730, 279, 758), (556, 753, 575, 771, 300, 737),
              (743, 831, 781, 842), (1009, 919, 1019, 949)))
    # What was burnt into the wood: letters and a year behind, two letters, a number and four crosses in front.
    p.rub(*[[v / 1024 for v in line] for line in (
        (825, 731, 854, 706, 12, -62, 2), (860, 746, 885, 720, 12, -72, -5), (885, 720, 906, 704, 10, -100, 0), (912.5, 699, 912.5, 699, 3, -60, 2),
        (117, 795, 129, 796, 10, -34, 0), (107, 809, 135, 814, 6.5, 0, 13),
        (70, 810, 70, 810, 5, 0, -14), (76.5, 816, 76.5, 816, 5, 0, -15), (88, 819, 88, 819, 5, 0, -17), (101, 821.5, 101, 821.5, 5, 0, -17))])
    # The star on the end of the knob is only pressed in.
    y, x = np.mgrid[:p.size, :p.size] * 1024 / p.size
    p.shape[np.hypot(x - 564.5, y - 763.5) < 10.6] = (128, 128, 255)
    g.part('frame', s[1, 5, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 27, 28, 29, 30, 31, 32, 33, 37, 40, 41, 44, 47, 48]
           + pocket((-0.0100, -0.0440, -0.2120), (0.0100, -0.0120, -0.1270), 'steel-in', ('+y', '-y'), (0.5, 0.9)))
    # The knob behind is turned aside to make it safe, with all but the bar below it.
    at, up, down = (0, -0.0084, 0), (0, 1, 0), (0, -1, 0)
    g.part('bolt', s[4].cut(at, down).shut(at, down), 'slide', (0, 0, 1), None, 0, 0.105)
    g.part('safety', s[4].cut(at, up).shut(at, up), 'turn', (0, 0, 1), (0, 0, 0), 0, 45, 'bolt')
    g.part('handle', s[2], 'turn', (0, 0, 1), (0, 0, 0), 0, 90, 'bolt')
    g.part('trigger', s[21], 'turn', (-1, 0, 0), (0, -0.0430, -0.0850), 0, 12)
    g.mass = 4.0
    g.about = {'round': '30-rimmed'}
    g.stack = dict(at=[0, -0.0150, -0.1320], turn=[0, 0, 0], step=[0, -0.0125, 0], zig=0.0, count=5)
    # Its top is closed, so a strip of rounds goes in aslant, through the window.
    g.sockets = dict(grip=[0, -0.056, 0.004], support=[0, -0.044, -0.36], guard=[0, -0.068, -0.078], muzzle=[0, 0, -0.966], chamber=[0, 0, -0.2165],
                     eject=dict(at=[0.012, 0.008, -0.17], turn=[45, -80, 0]), gate=dict(at=[0.008, 0.004, -0.17], turn=[-50, 90, -90]), butt=0.265,
                     sight_front=[0, 0.0205, -0.925], sight_rear=[0, 0.0190, -0.338])


def carbine(g):
    """Thirty small rounds and a stock that slides. The model wore a telescope, a radio and a strap."""
    s = Source(g.sources, 'carbine-00', (0, 1, 0), (0, 0, 1), 0.1235, (-0.007, -0.65, -0.018))
    t = 'carbine-00/'
    p = g.wears(t + 'ar15_1', t + '0', t + '2', t + '1', t + '1')
    # A maker's label and rubbed copper where there should be steel.
    marks(p, ((508, 584, 536, 660), (757, 759, 784, 829, 787, 759), (736, 765, 757, 822, 790, 765), (716, 765, 736, 822, 790, 765)))
    c = p.colour
    p.tone(colour=lambda c: np.repeat(c.mean(1)[:, None] * 0.62, 3, 1), metal=250, where=lambda _: c[:, :, 0] > c[:, :, 2] * 1.12 + 6)
    p.tone(colour=lambda c: np.repeat(c.mean(1)[:, None], 3, 1), where=lambda _: np.ptp(c, 2) > 14)
    p.tone(colour=lambda c: np.minimum(c * 1.35, 105))
    # Its shade was made with the port covered, and leaves the cover and what is round it black.
    p.finish[:, :, 0] = 100 + p.finish[:, :, 0] * 155 / 255
    for corner in s[5, 68, 69, 70].tri[:, :, 6:8] % 1 * p.size:
        (x0, y0), (x1, y1) = corner.min(0).astype(int), corner.max(0).astype(int) + 1
        p.finish[y0:y1, x0:x1, 0] = np.maximum(p.finish[y0:y1, x0:x1, 0], 215)
    # The end of the barrel was painted in blots.
    end = p.under(s[10])
    p.tone(colour=lambda c: c * 0.12 + 40, rough=lambda r: r * 0.3 + 88, metal=250, where=lambda _: end)
    p = g.wears(t + 'ar_15_2', t + '3', t + '5', t + '4', t + '4')
    # The grip in front is of plastic, and was painted as metal polished in spots, which shone like splinters.
    grip = p.under(s[1, 24])
    p.tone(colour=lambda c: c * 0.5 + 8, rough=lambda r: np.clip(r, 80, 140) * 0.25 + 106, metal=0, where=lambda _: grip)
    p.tone(colour=lambda c: c * 0 + (58, 46, 30), rough=lambda r: r * 0 + 60, where=lambda p: p.colour.min(2) > 105)
    p.tone(colour=lambda c: c * 1.15)
    z, y = lambda v: -(v + 0.65) * 0.1235, lambda v: (v + 0.018) * 0.1235
    # A small sight to look through, behind.
    rear, high = -0.012, 0.0681
    sight = block((-0.0115, 0.0360, rear - 0.012), (0.0115, 0.0450, rear + 0.010), 'phosphate', 0.0010)
    for x in (-1, 1):
        a, b = sorted((x * 0.0112, x * 0.0090))
        sight += block((a, 0.0440, rear - 0.0060), (b, 0.0740, rear + 0.0060), 'phosphate', 0.0007)
    leaf = lathe([(0.0022, rear - 0.0012), (0.0060, rear - 0.0012), (0.0064, rear - 0.0008), (0.0064, rear + 0.0008), (0.0060, rear + 0.0012), (0.0022, rear + 0.0012), (0.0022, rear - 0.0012)], 'phosphate', 28)
    sight += leaf.moved((0, high, 0)) + block((-0.0042, 0.0440, rear - 0.0011), (0.0042, high - 0.0050, rear + 0.0011), 'phosphate', 0.0003)
    # What the open port shows: a dark box, open below for the magazine, and the end of the barrel.
    inside = pocket((-0.0075, -0.0145, -0.2095), (0.0145, 0.0150, -0.1130), 'steel-in', ('+x', '-y'), (0.35, 0.9), 0)
    inside += lathe([(0.0128, -0.2110), (0.0126, -0.2085), (0.0062, -0.2085), (0.0052, -0.2110), (0.0050, -0.2350), (0, -0.2350)][::-1], 'steel', 28)
    g.part('frame', inside + s[1, 6, 8, 10, 11, 13, 14, 22, 23, 24, 27, 30, 38, 39, 44, 45, 59, 67, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 83, 84, 85, 86, 104, 105, 106, 107, 108, 109] + sight)
    g.part('bolt', s[12], 'slide', (0, 0, 1), None, 0, 0.095)
    hinge = (0.0183, y(-0.046), 0)
    g.part('cover', s[5, 68, 69, 70].turned((0, 0, 1), 172, hinge), 'turn', (0, 0, -1), hinge, 0, 172)
    g.part('charging', s[32, 64], 'slide', (0, 0, 1), None, 0, 0.080)
    g.part('trigger', s[57], 'turn', (-1, 0, 0), (0, y(-0.53), z(0.0)), 0, 14)
    g.part('safety', s[58, 82], 'turn', (-1, 0, 0), (0, y(-0.376), z(-0.395)), 0, 90)
    g.part('mag_release', s[66], 'slide', (-1, 0, 0), None, 0, 0.0020)
    g.part('slide_stop', s[56], 'turn', (0, 0, 1), (-0.0164, y(-0.19), 0), 0, 8)
    g.part('stock', s[7, 50, 55], 'slide', (0, 0, -1), None, 0, 0.052)
    g.part('magazine', s[0, 112, 113], 'free')
    g.mass = 3.0
    g.about = {}
    g.stack = dict(at=[0.0004, -0.0190, -0.1250], turn=[3, 0, 0], step=[0, -0.0055, -0.0009], zig=0.0043, count=30)
    g.sockets = dict(grip=[0, -0.100, 0.006], support=[0, -0.022, -0.34], guard=[0, -0.078, -0.084], muzzle=[0, 0, -0.5513], chamber=[0, 0, -0.2070],
                     eject=dict(at=[0.018, 0.006, -0.16], turn=[25, -70, 0]), magwell=[0, -0.072, -0.155], gate=[0.016, 0.004, -0.16], butt=0.285,
                     sight_front=[0, 0.0681, -0.473], sight_rear=[0, 0.0681, rear])


RECIPES = {f.__name__: f for f in (rounds, pistol, revolver, pump, classic, frontier, double, lever, flintlock, battle, smg, bolt, carbine)}

if __name__ == '__main__':
    if sys.argv[1] == '--thin':
        kind, sources, out, *names = sys.argv[2:]
        for name in names:
            path = f'{name}-light.glb' if kind == 'light' else f'{name}/{kind}.glb'
            n, _ = write_glb(f'{out}/{path}', np.load(f'{sources}/' + name.replace('/', '+') + f'.{kind}.thin.npy').astype(np.float64))
            print(f'{path}, {n} triangles')
        sys.exit()
    sources, out, *names = sys.argv[1:]
    for name in names or RECIPES:
        gun = Gun(sources, out, name)
        RECIPES[name](gun)
        gun.write(512 if name == 'rounds' else 2048)
