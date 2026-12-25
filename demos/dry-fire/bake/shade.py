# Writes into every gun.json what shape its shadow has: python3 shade.py <guns folder> [<id> ...]
#
# A gun seen from its side is cut into slices along the barrel, each a little prism: from z to z, from y to y at
# both of its ends, and from x to x, in millimetres. sunshade.blood lays them on the bench along the sun.
import glob, re
from forge import *

STEP = 0.002


def corners(path):
    data = open(path, 'rb').read()
    size, = struct.unpack('<I', data[12:16])
    about = json.loads(data[20:20 + size])
    body = data[28 + size:]
    node, views, access = about['nodes'][0], about['bufferViews'], about['accessors']
    n = access[0]['count']
    rows = np.frombuffer(body, np.uint8, n * views[0]['byteStride']).reshape(n, -1)
    at = rows[:, :6].copy().view('<i2').astype(float) * node['scale'][0] + node['translation']
    kind = '<u2' if access[3]['componentType'] == 5123 else '<u4'
    return at[np.frombuffer(body, kind, access[3]['count'], views[1]['byteOffset'])].reshape(-1, 3, 3)


def slices(tri):
    low, high = tri.min((0, 1)) - STEP, tri.max((0, 1)) + STEP
    w, h = (np.ceil((high - low)[[2, 1]] / STEP)).astype(int)
    image = Image.new('L', (w * 2, h * 2))
    pen = ImageDraw.Draw(image)
    left, right = np.full((h, w), 9.0), np.full((h, w), -9.0)
    for t in tri:
        p = (t[:, [2, 1]] - low[[2, 1]]) / STEP
        pen.polygon([tuple(q * 2) for q in p], fill=255)
        a, b = np.floor(p.min(0)).astype(int), np.ceil(p.max(0)).astype(int) + 1
        s = slice(a[1], b[1]), slice(a[0], b[0])
        left[s], right[s] = np.minimum(left[s], t[:, 0].min()), np.maximum(right[s], t[:, 0].max())
    full = np.asarray(image.resize((w, h), Image.BOX)) > 100
    # Slits and slivers don't show in a shadow, and would each cost a slice.
    round_ = lambda m, f, n: np.asarray(Image.fromarray(m.astype(np.uint8) * 255).filter(f(n))) > 0
    padded = np.pad(full, 8)
    full = round_(round_(round_(round_(padded, ImageFilter.MaxFilter, 3), ImageFilter.MinFilter, 3), ImageFilter.MinFilter, 3), ImageFilter.MaxFilter, 3)[8:-8, 8:-8]
    columns = []
    for i in range(w):
        edge = np.flatnonzero(np.diff(np.concatenate([[0], full[:, i], [0]])))
        columns.append(edge.reshape(-1, 2))
    out = []
    i = 0
    while i < w:
        j, fits = i + 1, i + 1
        while j < w and len(columns[j]) == len(columns[i]) and j - i < 90:
            t = np.linspace(0, 1, j - i + 1)[:, None, None]
            a, b = np.array(columns[i], float), np.array(columns[j], float)
            if not len(a) or np.abs(a * (1 - t) + b * t - np.array(columns[i:j + 1], float)).max() <= 1.9:
                fits = j
            elif j - fits > 8:
                break
            j += 1
        j = min(fits, w - 1)
        for a, b in zip(columns[i], columns[j] if len(columns[j]) == len(columns[i]) else columns[i]):
            s = slice(int(min(a[0], b[0])), int(max(a[1], b[1]))), slice(i, j + 1)
            y = lambda q: round((low[1] + q * STEP) * 1000)
            out.append([round((low[2] + i * STEP) * 1000), round((low[2] + (j + (j == fits == i + 1 and len(columns[j]) != len(columns[i]))) * STEP) * 1000),
                        y(a[0]), y(a[1]), y(b[0]), y(b[1]), round(left[s].min() * 1000), round(right[s].max() * 1000)])
        i = max(j, i + 1)
    return [o for o in out if o[1] > o[0]]


for path in sorted(glob.glob(f'{sys.argv[1]}/*/gun.json')):
    name = path.split('/')[-2]
    if len(sys.argv) > 2 and name not in sys.argv[2:]:
        continue
    text = re.sub(r',\s*"shade": \[.*?\]', '', open(path).read())
    found = slices(corners(os.path.dirname(path) + '/whole.glb'))
    end = text.rstrip()
    assert end.endswith('}')
    text = end[:-1].rstrip() + ',\n  "shade": ' + json.dumps([n for one in found for n in one]) + '\n}\n'
    json.loads(text)
    open(path, 'w').write(text)
    print(name, len(found), 'slices')
