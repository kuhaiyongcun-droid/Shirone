"""Blender 4.5, background mode, with the packed P30 v7 scene open.

Batch the bow, stern and midship into a single asset. Source and release
meshes stay intact. Coordinates in the resulting GLB are already web Y-up.
"""
import math
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

assert bpy.app.background
out = Path(__file__).resolve().parents[1] / 'src/orbit/armor-v7.glb'
parts = [obj for name in ('Orbit 05 | Forebody', 'Orbit 06 | Stern', 'Orbit 07 | Midship')
         for obj in bpy.data.collections[name].objects]
points, faces, finishes = [], [], []
for obj in parts:
    assert obj.type == 'MESH' and not obj.hide_render
    start = len(points)
    points.extend(obj.matrix_world @ vertex.co for vertex in obj.data.vertices)
    for polygon in obj.data.polygons:
        faces.append(tuple(start + i for i in polygon.vertices))
        finishes.append(obj.data.materials[polygon.material_index])
assert len(points) > 0
tree = BVHTree.FromPolygons(points, faces)

# Keep the shadowing between overlapping plates in the low-power viewer.
# The existing hull bake is tied to the pinned model's exact vertex order.
rays = []
for i in range(16):
    r = math.sqrt((i + .5) / 16)
    a = i * 2.39996323
    rays.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(1 - r * r))))


def ambient(point, normal, rotation):
    shadow = 0
    origin = point + normal * .045
    for ray in rays:
        distance = tree.ray_cast(origin, rotation @ ray, 3.6)[3]
        if distance is not None:
            shadow += (1 - distance / 3.6) ** 2
    return 1 - .64 * shadow / len(rays)


mesh = bpy.data.meshes.new('Orbit hull plating')
mesh.from_pydata([v * .01 for v in points], [], faces)
mesh.update()
assert not mesh.validate()
colors = mesh.color_attributes.new('Patina', 'BYTE_COLOR', 'CORNER')
mesh.color_attributes.active_color = colors
mesh.color_attributes.render_color_index = 0

# Treat vertex albedo as the paint palette and batch by finish.
for name, metallic, roughness in [
    ('Paint', .18, .46), ('Metal', .65, .37), ('Recess', .28, .57),
    ('Warm', 0, .38), ('Cool', 0, .38)
]:
    material = bpy.data.materials.new('Armor / ' + name)
    material.use_nodes = True
    bs = material.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = (1, 1, 1, 1)
    bs.inputs['Metallic'].default_value = metallic
    bs.inputs['Roughness'].default_value = roughness
    if name in ('Warm', 'Cool'):
        rgb = (1, .55, .19) if name == 'Warm' else (.39, .75, 1)
        bs.inputs['Emission Color'].default_value = (*rgb, 1)
        bs.inputs['Emission Strength'].default_value = 5
    mesh.materials.append(material)

slots = {'Chrome': 1, 'Bronze': 1, 'Rim': 1, 'Carbon': 2, 'Joint': 2, 'Lumen': 3, 'Ice': 4}
for face, finish in zip(mesh.polygons, finishes):
    name = finish['surface_id']
    slot = slots.get(name, 0)
    face.material_index = slot
    n = face.normal
    turn = n.to_track_quat('Z', 'Y')
    for loop in face.loop_indices:
        pt = points[mesh.loops[loop].vertex_index]
        value = 1 if slot >= 3 else ambient(pt, n, turn)
        colors.data[loop].color = (*(c * value for c in finish.diffuse_color[:3]), 1)

bpy.ops.object.select_all(action='DESELECT')
kit = bpy.data.objects.new('Orbit hull plating', mesh)
bpy.context.scene.collection.objects.link(kit)
bpy.context.view_layer.objects.active = kit
kit.select_set(True)
assert bpy.context.selected_objects == [kit]
# The relief has intentionally flat facets and actual bevels. The viewer
# rebuilds face normals after download to keep hard-edge duplicates off the wire.
result = bpy.ops.export_scene.gltf(
    filepath=str(out), export_format='GLB', use_selection=True, use_active_scene=True,
    export_normals=False, export_vertex_color='ACTIVE', export_texcoords=False,
    export_animations=False, export_yup=True, export_image_format='NONE',
    export_cameras=False, export_lights=False, export_extras=False,
)
assert 'FINISHED' in result
print('EXPORTED', out, len(mesh.loop_triangles), 'triangles', out.stat().st_size, 'bytes')
