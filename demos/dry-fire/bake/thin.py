# Makes the light one of each gun, for the wall: all of its parts as one mesh, without what can't be seen.
#
#   blender -b --factory-startup --python thin.py -- <sources> <triangles> <id> ...
#
# Reads <sources>/<id>.whole.npy, which guns.py leaves there, and writes <id>.thin.npy, which guns.py --whole
# turns into whole.glb.
import bpy, sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sources, most, *names = sys.argv[sys.argv.index('--') + 1:]
rng = np.random.default_rng(3)
rays = rng.normal(size=(40, 3))
rays /= np.linalg.norm(rays, axis=1, keepdims=True)
rays = [Vector(r) for r in rays]
spots = np.array([(1, 1, 1), (8, 1, 1), (1, 8, 1), (1, 1, 8), (5, 5, 1), (1, 5, 5), (5, 1, 5), (3, 2, 1), (1, 3, 2), (2, 1, 3)], float)
spots /= spots.sum(1, keepdims=True)

for name in names:
    tri = np.load(f'{sources}/{name}.whole.npy').astype(np.float64)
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
    out = np.zeros((len(made.loop_triangles), 3, 12))
    for i, t in enumerate(made.loop_triangles):
        for k, l in enumerate(t.loops):
            loop = made.loops[l]
            out[i, k] = (*made.vertices[loop.vertex_index].co, *made.corner_normals[l].vector, *made.uv_layers['uv'].data[l].uv, *loop.tangent, loop.bitangent_sign)
    np.save(f'{sources}/{name}.thin.npy', out.astype(np.float32))
    print('OK', name, len(seen), '->', len(tri), 'seen ->', len(out))
