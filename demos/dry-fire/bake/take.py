# Reads a glTF or GLB with Blender and writes its triangles, loose piece by loose piece, as plain arrays:
#
#   blender -b --factory-startup --python take.py -- out-folder model.gltf ...
#
# <out>/<name>.npz holds, for each corner, where it is, its normal, its uv and its tangent (Blender's space, Z
# up), and for each triangle which piece and which material it belongs to. Pieces are numbered from the one with
# the most triangles. <out>/<name>.json says what each piece was called and how large it is.
import bpy, json, os, sys
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:]
out = args[0]


def corners(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    uv = mesh.uv_layers.active
    n = len(mesh.loops)
    if uv:
        mesh.calc_tangents(uvmap=uv.name)
    grab = lambda items, what, width: np.array([getattr(i, what) for i in items], np.float64).reshape(-1, width)
    vertex = np.array([l.vertex_index for l in mesh.loops])
    at = grab(mesh.vertices, 'co', 3)[vertex]
    normal = np.array([c.vector for c in mesh.corner_normals], np.float64)
    uvs = np.array([d.uv for d in uv.data], np.float64) if uv else np.zeros((n, 2))
    along = grab(mesh.loops, 'tangent', 3) if uv else np.tile([1.0, 0, 0], (n, 1))
    hand = np.array([l.bitangent_sign for l in mesh.loops], np.float64) if uv else np.ones(n)
    world = np.array(obj.matrix_world)
    m = world[:3, :3]
    turned = np.linalg.det(m) < 0
    at = at @ m.T + world[:3, 3]
    normal = normal @ np.linalg.inv(m)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
    along = along @ m.T
    along /= np.maximum(np.linalg.norm(along, axis=1, keepdims=True), 1e-12)
    if turned:
        hand = -hand
    tri = np.array([t.loops for t in mesh.loop_triangles])
    if turned:
        tri = tri[:, ::-1]
    slot = np.array([t.material_index for t in mesh.loop_triangles])
    names = [s.material.name if s.material else '' for s in obj.material_slots] or ['']
    all_ = np.hstack([at, normal, uvs, along, hand[:, None]])
    return all_[tri], [names[i] for i in slot]


def pieces(tri):
    """Triangles that share a corner, however their edges were split, are one piece."""
    keys = np.round(tri[:, :, :3].reshape(-1, 3) * 20000).astype(np.int64)
    _, vertex = np.unique(keys, axis=0, return_inverse=True)
    vertex = vertex.reshape(-1, 3)
    parent = list(range(vertex.max() + 1))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for a, b, c in vertex:
        parent[find(a)] = find(b)
        parent[find(b)] = find(c)
    return np.array([find(v) for v in vertex[:, 0]])


for file in args[1:]:
    name = os.path.basename(file).rsplit('.', 1)[0]
    if name in ('model', 'scene'):
        name = os.path.basename(os.path.dirname(file))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=file)
    found = []
    for obj in [o for o in bpy.context.scene.objects if o.type == 'MESH']:
        tri, mats = corners(obj)
        mats = np.array(mats)
        roots = pieces(tri)
        # Numbered like anatomy: by triangles, and by the first of them where that is the same.
        order = {}
        for r in roots:
            order.setdefault(r, len(order))
        for r in order:
            mine = roots == r
            found.append((obj.name, tri[mine], mats[mine]))
    found.sort(key=lambda f: -len(f[1]))
    names = sorted({m for f in found for m in f[2]})
    np.savez_compressed(
        f'{out}/{name}.npz',
        corners=np.concatenate([f[1] for f in found]).astype(np.float32),
        piece=np.concatenate([np.full(len(f[1]), i) for i, f in enumerate(found)]).astype(np.int32),
        material=np.concatenate([[names.index(m) for m in f[2]] for f in found]).astype(np.int32),
    )
    said = [dict(name=f[0], triangles=len(f[1]), low=f[1][:, :, :3].min((0, 1)).tolist(), high=f[1][:, :, :3].max((0, 1)).tolist(),
                 materials=sorted(set(f[2]))) for f in found]
    json.dump(dict(materials=names, pieces=said), open(f'{out}/{name}.json', 'w'), indent=1)
    uv = np.concatenate([f[1] for f in found])[:, :, 6:8]
    print('OK', name, len(found), 'pieces', sum(len(f[1]) for f in found), 'triangles, uv', uv.min((0, 1)).round(3), uv.max((0, 1)).round(3), names)
