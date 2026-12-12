"""Run with Blender 4.5 in background mode. Writes one AO byte per pinned exterior vertex."""
import hashlib
import json
import math
from pathlib import Path
import struct

import numpy as np
from mathutils import Vector, Quaternion, Matrix
from mathutils.bvhtree import BVHTree

root = Path(__file__).resolve().parents[1]
source = root / 'public-p26p27-final-20261022-r1/assets/p26-p27-v1/flagship-p26-p27-exterior.glb'
raw = source.read_bytes()
assert hashlib.sha256(raw).hexdigest() == 'f37d3e4a5b082100ade2d7f1f7a77b9fe70a9d2f98cda0b2c4ab9f48830b3bcb'
end = 20 + struct.unpack_from('<I', raw, 12)[0]
doc = json.loads(raw[20:end])


def read_accessor(i):
    a = doc['accessors'][i]
    view = doc['bufferViews'][a['bufferView']]
    assert 'byteStride' not in view
    offset = end + 8 + view.get('byteOffset', 0) + a.get('byteOffset', 0)
    dtype = {5123: '<u2', 5126: '<f4'}[a['componentType']]
    size = {'VEC3': 3, 'SCALAR': 1}[a['type']]
    return np.frombuffer(raw, dtype, a['count'] * size, offset).reshape(-1, 3)


points, normals, faces = [], [], []
count = 0
for node in doc['nodes']:
    assert 'matrix' not in node and 'children' not in node
    primitive, = doc['meshes'][node['mesh']]['primitives']
    pos = read_accessor(primitive['attributes']['POSITION'])
    normal = read_accessor(primitive['attributes']['NORMAL'])
    x, y, z, w = node.get('rotation', (0, 0, 0, 1))
    transform = Quaternion((w, x, y, z)).normalized().to_matrix() @ Matrix.Diagonal(node.get('scale', (1, 1, 1)))
    points.append(pos @ np.array(transform).T + np.array(node.get('translation', (0, 0, 0))))
    normals.append(normal @ np.array(transform.inverted_safe()))
    faces.append(read_accessor(primitive['indices']).astype(np.int32) + count)
    count += len(pos)

points = np.concatenate(points)
normals = np.concatenate(normals)
normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-8)
tree = BVHTree.FromPolygons(points.tolist(), np.concatenate(faces).tolist(), all_triangles=True)
# A short, cosine-weighted hemisphere. Weight the closest intersections most.
samples, radius = 20, 14.0
rays = []
for i in range(samples):
    r, a = math.sqrt((i + .5) / samples), i * 2.39996323
    rays.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(1 - r * r))))
out = bytearray()
for i, (p, n) in enumerate(zip(points, normals)):
    if i % 100000 == 0:
        print('baking', i, '/', count, flush=True)
    origin = Vector(p) + Vector(n) * .095
    rotation = Vector(n).to_track_quat('Z', 'Y')
    blocked = 0.0
    for ray in rays:
        hit = tree.ray_cast(origin, rotation @ ray, radius)[3]
        if hit is not None:
            blocked += (1.0 - hit / radius) ** 2
    out.append(round(255 * (1.0 - blocked / samples)))
assert len(out) == 646114
(root / 'src/orbit/hull-ao.bin').write_bytes(out)
print('Baked', len(out), 'vertices', flush=True)
