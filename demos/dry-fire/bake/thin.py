# Makes the light ones of each gun, for the bench and the wall: all of its parts as one mesh, without what can't be
# seen. And of the rounds, for those nobody holds before their eyes.
#
#   blender -b --factory-startup --python thin.py -- <sources> <triangles> whole|far|light|part <id> ...
#
# Reads <sources>/<id>.whole.npy, which guns.py leaves there, and writes <id>.whole.thin.npy or what else was
# asked for, which guns.py --thin turns into a mesh. A round's id is like rounds/9mm/round.
import bpy, sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sources, most, kind, *names = sys.argv[sys.argv.index('--') + 1:]
rng = np.random.default_rng(3)
rays = rng.normal(size=(40, 3))
rays /= np.linalg.norm(rays, axis=1, keepdims=True)
rays = [Vector(r) for r in rays]
spots = np.array([(1, 1, 1), (8, 1, 1), (1, 8, 1), (1, 1, 8), (5, 5, 1), (1, 5, 5), (5, 1, 5), (3, 2, 1), (1, 3, 2), (2, 1, 3)], float)
spots /= spots.sum(1, keepdims=True)

for name in names:
    file = f'{sources}/' + name.replace('/', '+')
    tri = np.load(f'{file}.whole.npy').astype(np.float64)
    points = tri[:, :, :3].reshape(-1, 3)
    tree = BVHTree.FromPolygons([tuple(p) for p in points], [(i, i + 1, i + 2) for i in range(0, len(points), 3)])
    face = np.cross(tri[:, 1, :3] - tri[:, 0, :3], tri[:, 2, :3] - tri[:, 0, :3])
    face /= np.maximum(np.linalg.norm(face, axis=1, keepdims=True), 1e-15)
    seen = np.zeros(len(tri), bool)
    for i in range(len(tri)):
        n = Vector(face[i])
        out = [r for r in rays if r.dot(n) > 0.05]
        # A large one can show at its edges only.
        for k in spots:
            at = Vector(k @ tri[i, :, :3] + face[i] * 2e-5)
            if any(tree.ray_cast(at, r)[0] is None for r in out):
                seen[i] = True
                break
    tri = tri[seen]

    # One vertex where place, normal and uv are the same, so that the edges of patches are edges of the mesh.
    rows = tri.reshape(-1, tri.shape[2])
    _, first, vertex = np.unique(np.round(rows[:, :3] * 1e5).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    corners = vertex.reshape(-1, 3)
    good = (corners[:, 0] != corners[:, 1]) & (corners[:, 1] != corners[:, 2]) & (corners[:, 2] != corners[:, 0])
    corners, tri = corners[good], tri[good]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(p) for p in rows[first][:, :3]], [], [tuple(int(v) for v in c) for c in corners])
    uv = mesh.uv_layers.new(name='uv')
    flat = tri.reshape(-1, tri.shape[2])
    if len(mesh.polygons) == len(tri):
        order = np.arange(len(flat))
    else:
        raise SystemExit(f'{name}: Blender dropped some triangles')
    uv.data.foreach_set('uv', flat[order][:, 6:8].astype(np.float32).ravel())
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.normals_split_custom_set([tuple(n) for n in flat[:, 3:6]])
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    thin = obj.modifiers.new('thin', 'DECIMATE')
    thin.ratio = min(1, int(most) / len(tri))
    thin.use_collapse_triangulate = True
    made = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    made.calc_loop_triangles()
    made.calc_tangents(uvmap='uv')
    # Making it light leaves normals bent towards whatever went, and flat steel then shines like a barrel. So each
    # corner asks the whole gun which way its surface leans there.
    shape = BVHTree.FromPolygons([tuple(p) for p in tri[:, :, :3].reshape(-1, 3)], [(i, i + 1, i + 2) for i in range(0, 3 * len(tri), 3)])
    cross = np.cross(tri[:, 1, :3] - tri[:, 0, :3], tri[:, 2, :3] - tri[:, 0, :3])
    lean = cross / np.maximum(np.linalg.norm(cross, axis=1, keepdims=True), 1e-15)

    def normal(corner, middle, facing):
        at = corner * 0.85 + middle * 0.15
        near = [(d, i, p) for p, _, i, d in shape.find_nearest_range(Vector(at), 0.004) if lean[i] @ facing > 0.6]
        if not near:
            return None
        _, i, p = min(near, key=lambda n: n[0])
        a, b, c = tri[i, :, :3]
        k = np.linalg.lstsq(np.stack([np.append(a, 0.01), np.append(b, 0.01), np.append(c, 0.01)], 1), np.append(np.array(p), 0.01), rcond=None)[0]
        n = np.clip(k, 0, 1) @ tri[i, :, 3:6]
        return n / max(np.linalg.norm(n), 1e-9)

    # A corner that is still where it was keeps its own tangent, if its picture hasn't changed there either. Only
    # for parts seen up close: the tangents of a strip a few pixels wide can't be found again from its uvs.
    kept = {}
    if kind == 'part':
        for row in flat:
            kept.setdefault(tuple(np.round(row[:3] * 2e4).astype(int)), []).append(row)

    def own(co, uv, facing):
        same = [r for r in kept.get(tuple(np.round(np.array(co) * 2e4).astype(int)), []) if abs(r[6] - uv[0]) + abs(r[7] - uv[1]) < 4e-4 and r[3:6] @ facing > 0.2]
        return max(same, key=lambda r: r[3:6] @ facing) if same else None

    out = np.zeros((len(made.loop_triangles), 3, 12))
    for i, t in enumerate(made.loop_triangles):
        for k, l in enumerate(t.loops):
            loop = made.loops[l]
            out[i, k] = (*made.vertices[loop.vertex_index].co, *made.corner_normals[l].vector, *made.uv_layers['uv'].data[l].uv, *loop.tangent, loop.bitangent_sign)
        middle, facing = out[i, :, :3].mean(0), np.array(t.normal)
        for k in range(3):
            was = own(out[i, k, :3], out[i, k, 6:8], facing)
            if was is not None:
                out[i, k, 8:12] = was[8:12]
            n = normal(out[i, k, :3], middle, facing)
            if n is not None:
                along = out[i, k, 8:11] - n * (n @ out[i, k, 8:11])
                out[i, k, 3:6] = n
                out[i, k, 8:11] = along / max(np.linalg.norm(along), 1e-9)
    # Corners that say nearly the same become one again, or every triangle would bring three of its own.
    seen_at = {}
    for corner in out.reshape(-1, 12):
        like = seen_at.setdefault((*np.round(corner[:3], 6), *np.round(corner[6:8], 5), corner[11]), [])
        same = next((c for c in like if c[3:6] @ corner[3:6] > 0.985 and c[8:11] @ corner[8:11] > 0.94), None)
        if same is None:
            like.append(corner)
        else:
            corner[:] = same
    np.save(f'{file}.{kind}.thin.npy', out.astype(np.float32))
    print('OK', name, len(seen), '->', len(tri), 'seen ->', len(out))
