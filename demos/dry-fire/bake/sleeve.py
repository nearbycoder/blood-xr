# Lets a sleeve fall into folds on a forearm: blender -b --factory-startup -P sleeve.py -- <out.npy>
#
# The cloth is a tube a third longer than the way it has to cover. Its cuff is held at the wrist while the other
# end is pushed down the arm, as a jacket does when somebody lifts a hand. wear.py reads the places of its points.
# Everything is ten times as large as it is, because the solver is no good at millimetres.
import bpy, math, sys
import numpy as np

out = sys.argv[sys.argv.index('--') + 1]
AROUND, ALONG = 96, 120
BIG = 10.0
# From the wrist, z = 0, to the elbow. The arm gets thicker, and the sleeve hangs wider than it.
LONG, SPARE = 0.285, 1.22


def arm(t):
    """Half its width and height at a part of the way up."""
    k = min(max(t, 0), 1)
    swell = math.sin(min(k * 1.25, 1) * math.pi / 2)
    return 0.0265 + 0.0115 * swell, 0.0300 + 0.0115 * swell


def tube(name, around, along, place):
    points = [place(i / around * 2 * math.pi, j / (along - 1)) for j in range(along) for i in range(around)]
    faces = [(j * around + i, j * around + (i + 1) % around, (j + 1) * around + (i + 1) % around, (j + 1) * around + i) for j in range(along - 1) for i in range(around)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(c * BIG for c in p) for p in points], [], faces)
    thing = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(thing)
    return thing


for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

FAR = LONG * SPARE


def inside(a, t):
    x, y = arm(t * 1.4)
    return x * math.cos(a), y * math.sin(a), -0.02 + t * (FAR + 0.05)


def outside(a, t):
    # Gathered into the cuff over the first fiftieth.
    x, y = arm(t * SPARE)
    loose = 0.0035 + 0.0085 * min(t / 0.10, 1)
    pleat = 1 + 0.018 * math.sin(a * 9) * math.exp(-t * 30)
    return (x + loose) * math.cos(a) * pleat, (y + loose) * math.sin(a) * pleat, t * FAR


bone = tube('arm', 48, 40, inside)
bone.modifiers.new('hard', 'COLLISION')
bone.collision.thickness_outer = 0.012
bone.collision.cloth_friction = 12

sleeve = tube('sleeve', AROUND, ALONG, outside)
held = sleeve.vertex_groups.new(name='held')
for j in range(ALONG):
    k = 1.0 if j < 4 or j >= ALONG - 6 else 0.0
    if k:
        held.add([j * AROUND + i for i in range(AROUND)], k, 'REPLACE')

# The far end comes down the arm and turns a little, so that the folds run askew.
sleeve.shape_key_add(name='rest')
key = sleeve.shape_key_add(name='pushed')
for j in range(ALONG - 6, ALONG):
    for i in range(AROUND):
        n = j * AROUND + i
        x, y, z = sleeve.data.vertices[n].co
        c, s = math.cos(0.55), math.sin(0.55)
        key.data[n].co = (x * c - y * s, x * s + y * c, z - (FAR - LONG) * BIG)
key.value = 0
key.keyframe_insert('value', frame=1)
key.value = 1
key.keyframe_insert('value', frame=55)

cloth = sleeve.modifiers.new('cloth', 'CLOTH')
s = cloth.settings
s.quality = 5
s.mass = 0.35
s.tension_stiffness = s.compression_stiffness = 28
s.shear_stiffness = 9
s.bending_model = 'ANGULAR'
s.bending_stiffness = 16
s.tension_damping = s.compression_damping = s.shear_damping = 12
s.bending_damping = 0.8
s.air_damping = 2
s.vertex_group_mass = 'held'
s.pin_stiffness = 60
c = cloth.collision_settings
c.collision_quality = 2
c.distance_min = 0.010
c.use_self_collision = True
c.self_distance_min = 0.014
c.self_friction = 4
cloth.point_cache.frame_end = 85

scene = bpy.context.scene
scene.frame_end = 85
# A hand is held out more often than down: the cloth hangs under the arm.
scene.gravity = (0, -2.5, 0)
for f in range(1, 86):
    scene.frame_set(f)
    if f % 5 == 0:
        print('frame', f, flush=True)
seen = sleeve.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
at = np.empty(len(seen.vertices) * 3, np.float32)
seen.vertices.foreach_get('co', at)
np.save(out, at.reshape(ALONG, AROUND, 3) / BIG)
print('written', at.reshape(-1, 3).min(0) / BIG, at.reshape(-1, 3).max(0) / BIG)
