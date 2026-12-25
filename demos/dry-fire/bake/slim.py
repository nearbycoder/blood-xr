# Makes parts of a gun lighter that have more triangles than anybody sees:
#
#   python3 slim.py take <guns> <folder> <id>/<part> ...      from the meshes to arrays
#   blender -b --factory-startup --python thin.py -- <folder> <triangles> part <id>/<part> ...
#   python3 slim.py put <guns> <folder> <id>/<part> ...       and back
#
# Do it once: each round starts from what the last one left.
import json, struct, sys
import numpy as np
from forge import write_glb

what, guns, folder, *names = sys.argv[1:]
for name in names:
    flat = f'{folder}/' + name.replace('/', '+')
    if what == 'put':
        n, points = write_glb(f'{guns}/{name}.glb', np.load(f'{flat}.part.thin.npy').astype(np.float64))
        print(name, n, 'triangles', points, 'points')
        continue
    data = open(f'{guns}/{name}.glb', 'rb').read()
    size = struct.unpack('<I', data[12:16])[0]
    says = json.loads(data[20:20 + size])
    body = data[28 + size:]
    first, turned, uv, index = says['accessors']
    rows = np.frombuffer(body, dtype=[('at', '<i2', 3), ('pad', '<i2'), ('normal', '<i2', 3), ('pad2', '<i2'), ('uv', '<f4', 2)], count=first['count'])
    order = np.frombuffer(body, dtype='<u2' if index['componentType'] == 5123 else '<u4', offset=says['bufferViews'][1]['byteOffset'], count=index['count'])
    node = says['nodes'][0]
    at = rows['at'] * np.array(node['scale']) + np.array(node['translation'])
    normal = rows['normal'] / 32767
    normal /= np.linalg.norm(normal, axis=1, keepdims=True)
    # The last bits of a uv are its tangent, as host/gl/surfaces.js reads them.
    wide = rows['uv'].astype(np.float64) * 32768
    where, last = np.floor(wide) / 32768, wide % 1
    x, y, z = normal.T
    side = np.where(z >= 0, 1.0, -1.0)
    k = -1 / (side + z)
    turn = last[:, :1] * 2 * np.pi
    along = np.stack([1 + side * x * x * k, side * x * y * k, -side * x], 1) * np.cos(turn) + np.stack([x * y * k, side + y * y * k, -y], 1) * np.sin(turn)
    hand = np.where(last[:, 1:] < 0.5, 1.0, -1.0)
    np.save(f'{flat}.whole.npy', np.concatenate([at, normal, where, along, hand], 1)[order].reshape(-1, 3, 12))
    print(name, len(order) // 3, 'triangles')
