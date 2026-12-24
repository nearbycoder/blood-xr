# Makes the guns: python3 guns.py <sources> <guns folder> <id> ...
#
# <sources> holds what take.py wrote, and a folder of pictures for each model. CREDITS.md says where each comes
# from. A recipe says which loose pieces of a model belong to which part, adds what the model hasn't got inside,
# takes off makers' marks, and says how each part moves.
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
        f = lambda n: n and f'{self.sources}/{n}'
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
    g.wears(t, t + '_diff_4k.jpg', t + '_nor_gl_4k.jpg', t + '_arm_4k.jpg', t + '_arm_4k.jpg', 2048)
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


RECIPES = {f.__name__: f for f in (rounds, pistol, revolver, pump)}

if __name__ == '__main__':
    if '--whole' in sys.argv:
        sources, out, *names = [a for a in sys.argv[1:] if a != '--whole']
        for name in names:
            n, _ = write_glb(f'{out}/{name}/whole.glb', np.load(f'{sources}/{name}.thin.npy').astype(np.float64))
            print(f'{name}: whole.glb, {n} triangles')
        sys.exit()
    sources, out, *names = sys.argv[1:]
    for name in names or RECIPES:
        gun = Gun(sources, out, name)
        RECIPES[name](gun)
        gun.write(512 if name == 'rounds' else 2048)
