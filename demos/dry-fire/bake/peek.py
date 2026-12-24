# Pictures of a finished gun by Blender, to look at while a recipe is being written:
#
#   blender -b --factory-startup --python peek.py -- <guns folder> <out.jpg> <id> '{"pose":{"slide":1},"views":[[az,el,dist,[x,y,z],lens]],"hide":[],"clay":false}'
#
# A pose moves a part from 0 to 1 of its travel. Views are degrees round the gun (0 is its right side, 90 its
# muzzle), degrees up, metres away and the point looked at.
import bpy, json, math, sys, os
import mathutils
from mathutils import Matrix, Vector

folder, out, gun, *rest = sys.argv[sys.argv.index('--') + 1:]
ask = json.loads(rest[0]) if rest else {}
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
about = json.load(open(f'{folder}/{gun}/gun.json')) if os.path.exists(f'{folder}/{gun}/gun.json') else {}
parts = about.get('parts', {})
pose = ask.get('pose', {})

mat = bpy.data.materials.new('gun')
mat.use_nodes = True
tree = mat.node_tree
shader = tree.nodes['Principled BSDF']


def image(name, plain):
    node = tree.nodes.new('ShaderNodeTexImage')
    node.image = bpy.data.images.load(f'{folder}/{gun}/{name}.avif')
    if plain:
        node.image.colorspace_settings.name = 'Non-Color'
    return node


if not ask.get('clay'):
    colour, shape, finish = image('colour', False), image('shape', True), image('finish', True)
    split = tree.nodes.new('ShaderNodeSeparateColor')
    bump = tree.nodes.new('ShaderNodeNormalMap')
    mix = tree.nodes.new('ShaderNodeMixRGB')
    mix.blend_type = 'MULTIPLY'
    mix.inputs[0].default_value = 1
    link = tree.links.new
    link(finish.outputs[0], split.inputs[0])
    link(colour.outputs[0], mix.inputs[1])
    link(split.outputs[0], mix.inputs[2])
    link(mix.outputs[0], shader.inputs['Base Color'])
    link(split.outputs[1], shader.inputs['Roughness'])
    link(split.outputs[2], shader.inputs['Metallic'])
    link(shape.outputs[0], bump.inputs['Color'])
    link(bump.outputs[0], shader.inputs['Normal'])
else:
    shader.inputs['Base Color'].default_value = (.5, .5, .5, 1)
    shader.inputs['Roughness'].default_value = .5


if ask.get('back'):
    # Whatever is seen from behind turns pink: a headset won't draw it, so there it would be a hole.
    pink = tree.nodes.new('ShaderNodeEmission')
    pink.inputs[0].default_value = (1, 0, .6, 1)
    pick = tree.nodes.new('ShaderNodeMixShader')
    side = tree.nodes.new('ShaderNodeNewGeometry')
    tree.links.new(side.outputs['Backfacing'], pick.inputs[0])
    tree.links.new(shader.outputs[0], pick.inputs[1])
    tree.links.new(pink.outputs[0], pick.inputs[2])
    tree.links.new(pick.outputs[0], tree.nodes['Material Output'].inputs[0])


def moved(name):
    """Where a part is, in the gun's space."""
    m = Matrix.Identity(4)
    while name:
        p = parts[name]
        k = pose.get(name, 0) * (p.get('to', 0) if pose.get(name, 0) >= 0 else -p.get('from', 0))
        axis = Vector(p.get('axis', (0, 0, 1)))
        if p.get('kind') in ('slide', 'free'):
            m = Matrix.Translation(axis * k) @ m
        elif p.get('kind') == 'turn':
            at = Vector(p.get('pivot', (0, 0, 0)))
            m = Matrix.Translation(at) @ Matrix.Rotation(math.radians(k), 4, axis) @ Matrix.Translation(-at) @ m
        name = p.get('parent')
    return m


up = Matrix.Rotation(math.radians(90), 4, 'X')
names = ask.get('only') or [n for n in parts if n not in ask.get('hide', [])]
lay = ask.get('rounds', [])
if ask.get('whole'):
    names, parts, lay = ['whole'], {'whole': {'mesh': 'whole.glb'}}, []
for name, file, place in [(n, f'{folder}/{gun}/{parts[n].get("mesh", n + ".glb")}', moved(n)) for n in names] + [
        (f, f'{folder}/rounds/{f}.glb', Matrix.Translation(at[:3]) @ Matrix.Rotation(math.radians(at[3] if len(at) > 3 else 0), 4, 'X')) for f, at in lay]:
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=file)
    for o in set(bpy.data.objects) - before:
        if o.type == 'MESH':
            o.data.materials.clear()
            o.data.materials.append(mat)
        if not o.parent:
            o.matrix_world = up @ place @ up.inverted() @ o.matrix_world

world = bpy.data.worlds.new('w')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (.30, .31, .34, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = ask.get('light', .7)


def light(v, energy, size):
    l = bpy.data.lights.new('l', 'AREA')
    l.energy, l.size = energy, size
    o = bpy.data.objects.new('l', l)
    scene.collection.objects.link(o)
    o.location = Vector(v)
    o.rotation_euler = (-o.location).to_track_quat('-Z', 'Y').to_euler()


for v, e, s in (((.7, -1, 1.4), 22, .6), ((-1, 1, 1.2), 22, .5), ((-.6, -1.2, .3), 8, .25), ((.2, 1.2, -.6), 6, .5)):
    light(v, e, s)
cam = bpy.data.cameras.new('c')
eye = bpy.data.objects.new('c', cam)
scene.collection.objects.link(eye)
scene.camera = eye
cam.clip_start, cam.clip_end = .001, 20
scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
scene.eevee.taa_render_samples = 16
w, h = ask.get('size', [1000, 620])
scene.render.resolution_x, scene.render.resolution_y = w, h
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.quality = 90
scene.view_settings.view_transform = 'AgX'
views = ask.get('views', [[0, 8, .6, [0, -.03, 0], 50], [180, 8, .6, [0, -.03, 0], 50]])
for i, (az, el, dist, at, lens) in enumerate(views):
    a, e = math.radians(az), math.radians(el)
    to = Vector((math.cos(a) * math.cos(e), math.sin(e), -math.sin(a) * math.cos(e)))
    p = up @ (Vector(at) + to * dist)
    look = up @ Vector(at)
    cam.lens = lens
    eye.location = p
    eye.rotation_euler = (look - p).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = f'{out[:-4]}.{i}.jpg'
    bpy.ops.render.render(write_still=True)
print('OK')
