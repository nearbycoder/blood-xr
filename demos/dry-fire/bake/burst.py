# A barrel going up: gas that burns and is really blown about, lit by the evening sun, filmed from the bench.
# blender -b --factory-startup -P burst.py -- <folder> [--rough]
# Leaves one picture a frame, light and cover, which fx_pack.py puts together.
import math
import shutil
import sys
from pathlib import Path

import bpy
import numpy as np

out, *more = sys.argv[sys.argv.index('--') + 1:]
out = Path(out) / 'boom'
shutil.rmtree(out, ignore_errors=True)
out.mkdir(parents=True)
rough = '--rough' in more
FRAMES = 46
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30
scene.frame_start, scene.frame_end = 1, FRAMES


def cube(name, at, size):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at)
    o = bpy.context.object
    o.name, o.scale = name, size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return o


# Blender simulates a box of 1 at its own scale, so both are blown up as something a few metres across.
SIDE, TALL = 6.4, 6.6
box = cube('air', (0, 0, TALL / 2 - 0.1), (SIDE, SIDE, TALL))
m = box.modifiers.new('fluid', 'FLUID')
m.fluid_type = 'DOMAIN'
d = m.domain_settings
d.domain_type = 'GAS'
d.resolution_max = (72 if rough else 140)
d.use_adaptive_domain = True
d.adapt_threshold = 0.005
d.cache_type = 'ALL'
d.cache_directory = str(out / 'cache')
d.cache_frame_start, d.cache_frame_end = 1, FRAMES
d.time_scale = 1.5
d.use_dissolve_smoke = True
d.dissolve_speed = 60
d.vorticity = 0.75
d.alpha, d.beta = 0.5, 2.4
d.burning_rate = 0.50
d.flame_smoke = 1.6
d.flame_vorticity = 0.9
d.flame_ignition, d.flame_max_temp = 1.4, 3.2
for side in ('left', 'right', 'front', 'back', 'top'):
    setattr(d, f'use_collision_border_{side}', False)
d.use_collision_border_bottom = True

rng = np.random.default_rng(12)


def blow(at, r, way, frames, fuel, dense):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=r, location=at)
    o = bpy.context.object
    f = o.modifiers.new('fluid', 'FLUID')
    f.fluid_type = 'FLOW'
    s = f.flow_settings
    s.flow_type = 'BOTH'
    s.flow_behavior = 'INFLOW'
    s.fuel_amount, s.density, s.temperature = fuel, dense, 1.6
    s.use_initial_velocity = True
    s.velocity_coord = way
    s.velocity_normal = 4.0
    s.surface_distance = 0.8
    s.use_inflow = True
    s.keyframe_insert('use_inflow', frame=1)
    s.use_inflow = False
    s.keyframe_insert('use_inflow', frame=1 + frames)
    o.hide_render = True


# Drums don't burst evenly: a main ball, and tongues that leave where the seams give.
blow((0.05, 0, 0.60), 0.46, (0.6, 0, 7.5), 3, 3.0, 0.9)
for i in range(15):
    a = i * 2.4 + rng.random() * 0.8
    s = rng.uniform(3, 15)
    r = rng.uniform(0.10, 0.26)
    blow((0.42 * math.cos(a), 0.42 * math.sin(a), rng.uniform(0.25, 1.0)), r, (s * math.cos(a), s * math.sin(a), rng.uniform(0, 16)), int(rng.integers(2, 5)), rng.uniform(1.8, 3.0), rng.uniform(0.6, 1.6))
bpy.context.view_layer.objects.active = box
box.select_set(True)
bpy.ops.fluid.bake_all()
print('BLOWN', flush=True)

# ── What gas looks like ────────────────────────────────────────────────────────────────────────

mat = bpy.data.materials.new('gas')
mat.use_nodes = True
t = mat.node_tree
t.nodes.clear()
end = t.nodes.new('ShaderNodeOutputMaterial')
v = t.nodes.new('ShaderNodeVolumePrincipled')
t.links.new(v.outputs[0], end.inputs['Volume'])


def ramp(name, stops, times):
    a = t.nodes.new('ShaderNodeAttribute')
    a.attribute_name = name
    r = t.nodes.new('ShaderNodeValToRGB')
    r.color_ramp.elements[0].position, r.color_ramp.elements[1].position = stops[0][0], stops[-1][0]
    r.color_ramp.elements[0].color, r.color_ramp.elements[1].color = (*stops[0][1], 1), (*stops[-1][1], 1)
    for at, c in stops[1:-1]:
        r.color_ramp.elements.new(at).color = (*c, 1)
    k = t.nodes.new('ShaderNodeMath')
    k.operation = 'MULTIPLY'
    k.inputs[1].default_value = times
    t.links.new(a.outputs['Fac'], k.inputs[0])
    t.links.new(k.outputs[0], r.inputs[0])
    return a, r


def times(a, k):
    n = t.nodes.new('ShaderNodeMath')
    n.operation = 'MULTIPLY'
    n.inputs[1].default_value = k
    t.links.new(a, n.inputs[0])
    return n.outputs[0]


a = t.nodes.new('ShaderNodeAttribute')
a.attribute_name = 'density'
v.inputs['Density Attribute'].default_value = ''
t.links.new(times(a.outputs['Fac'], 16.0), v.inputs['Density'])
v.inputs['Color'].default_value = (0.17, 0.145, 0.13, 1)
v.inputs['Anisotropy'].default_value = 0.35
# From dull red through orange to nearly white, by how much still burns.
f, r = ramp('flame', [(0.0, (0, 0, 0)), (0.10, (0.55, 0.025, 0.002)), (0.30, (1.0, 0.16, 0.012)), (0.60, (1.0, 0.42, 0.075)), (1.0, (1.0, 0.76, 0.38))], 0.75)
t.links.new(r.outputs[0], v.inputs['Emission Color'])
power = t.nodes.new('ShaderNodeMath')
power.operation = 'POWER'
power.inputs[1].default_value = 2.4
t.links.new(f.outputs['Fac'], power.inputs[0])
t.links.new(times(power.outputs[0], 85.0), v.inputs['Emission Strength'])
box.data.materials.append(mat)

world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND').inputs[0].default_value = (0.62, 0.52, 0.50, 1)
lamp = bpy.data.lights.new('sun', 'SUN')
lamp.energy, lamp.color, lamp.angle = math.pi * 3.9, (1.0, 0.60, 0.287), 0.03
sun = bpy.data.objects.new('sun', lamp)
from mathutils import Vector
sun.rotation_euler = Vector((-0.868, 0.378, 0.322)).to_track_quat('Z', 'Y').to_euler()
scene.collection.objects.link(sun)

cam = bpy.data.cameras.new('eye')
eye = bpy.data.objects.new('eye', cam)
scene.collection.objects.link(eye)
scene.camera = eye
cam.type = 'ORTHO'
# Six metres of it, from just below the ground up.
cam.ortho_scale = 6.0
eye.location = (0, -20, 3.0 - 0.15 + 0.5)
eye.rotation_euler = (math.radians(90 - 1.5), 0, 0)

scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for device in prefs.devices:
    device.use = device.type == 'METAL'
c = scene.cycles
c.device = 'GPU'
c.samples = 24 if rough else 110
c.volume_bounces = 2
c.max_bounces = 4
c.use_denoising = True
c.denoiser = 'OPENIMAGEDENOISE'
c.volume_step_rate = 0.7
scene.render.film_transparent = True
scene.view_settings.view_transform = 'Raw'
scene.render.resolution_x = scene.render.resolution_y = 170 if rough else 340
s = scene.render.image_settings
s.file_format, s.color_mode, s.color_depth, s.exr_codec = 'OPEN_EXR', 'RGBA', '16', 'ZIP'
PICK = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 22, 25, 28, 31, 34, 37, 41, 45]
for i, frame in enumerate(PICK):
    scene.frame_set(frame)
    scene.render.filepath = str(out / f'{i:02}.exr')
    bpy.ops.render.render(write_still=True)
print('SHOT', flush=True)
shutil.rmtree(out / 'cache', ignore_errors=True)
