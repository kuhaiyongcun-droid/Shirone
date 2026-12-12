// Convert the two verified GLBs to a single flight draw at build time.
// The inspector keeps the full geometry and its original per-part metadata.
import { gzipSync } from 'node:zlib'
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three'
import { MeshoptSimplifier as simplify } from 'three/addons/libs/meshopt_simplifier.module.js'

function model(bin) {
  const end = bin.readUInt32LE(12) + 20
  const scene = JSON.parse(bin.toString('utf8', 20, end))
  function data(index) {
    const a = scene.accessors[index], view = scene.bufferViews[a.bufferView]
    const Type = {5121:Uint8Array, 5123:Uint16Array, 5125:Uint32Array, 5126:Float32Array}[a.componentType]
    const width = {VEC3:3, VEC4:4, SCALAR:1}[a.type]
    if (view.byteStride || !Type || !width || a.sparse) throw Error('Unexpected flight mesh format')
    return new Type(bin.buffer, bin.byteOffset + end + 8 + (view.byteOffset || 0) + (a.byteOffset || 0), a.count * width)
  }
  return {scene, data}
}

export async function packFlight(exterior, plates, occlusion) {
  const vertices = [], normals = [], colors = [], indices = []
  const v = new Vector3(), n = new Vector3()
  function vertex(rgb, kind, shade) {
    for (const f of v) {
      if (!(Math.abs(f) <= 409)) throw Error('Flight vertex out of range')
      vertices.push(Math.round(f * 80))
    }
    for (const f of n) normals.push(Math.round(f * 127))
    for (let i = 0; i < 3; i++) colors.push(Math.round(Math.sqrt(rgb[i] * shade) * 255))
    colors.push(kind)
  }

  const {scene, data} = model(exterior)
  let offset = 0
  await simplify.ready
  for (const obj of scene.nodes) {
    if (obj.children || obj.matrix || obj.mesh === undefined) throw Error('Unexpected scene graph')
    const transform = new Matrix4().compose(new Vector3(...obj.translation || [0,0,0]),
      new Quaternion(...obj.rotation || [0,0,0,1]), new Vector3(...obj.scale || [1,1,1]))
    const normal = new Matrix3().getNormalMatrix(transform)
    for (const p of scene.meshes[obj.mesh].primitives) {
      const pos = data(p.attributes.POSITION), norms = data(p.attributes.NORMAL)
      const mat = scene.materials[p.material]
      const rgb = mat.pbrMetallicRoughness.baseColorFactor || [.18,.21,.23]
      const glow = mat.emissiveFactor?.some(x => x > .025) ? (/cool|plasma/.test(mat.name) ? 255 : 128) : 0
      let faces = data(p.indices)
      if (faces.length >= 420) {
        const goal = Math.max(180, Math.floor(faces.length * .61 / 3) * 3)
        ;[faces] = simplify.simplify(faces, pos, 3, goal, .0018, ['Permissive'])
      }
      const remap = new Int32Array(pos.length / 3).fill(-1)
      for (const i of faces) {
        if (remap[i] < 0) {
          remap[i] = vertices.length / 3
          v.fromArray(pos,i*3).applyMatrix4(transform)
          n.fromArray(norms,i*3).applyMatrix3(normal).normalize()
          vertex(rgb, glow, glow ? 1 : .48 + .52 * occlusion[offset + i] / 255)
        }
        indices.push(remap[i])
      }
      offset += remap.length
    }
  }
  if (offset !== occlusion.length) throw Error('Hull occlusion does not match the exterior')

  // The plates have linear UNORM16 paint and baked occlusion. They are already
  // Y-up, at 1/100 of the source scale. Split the corners for flat bevels.
  const kit = model(plates), start = indices.length
  const a = new Vector3(), b = new Vector3(), c = new Vector3()
  const kinds = {Paint:24, Metal:44, Recess:64, Warm:128, Cool:255}
  for (const p of kit.scene.meshes[0].primitives) {
    const kind = kinds[kit.scene.materials[p.material].name.replace('Armor / ', '')]
    const pos = kit.data(p.attributes.POSITION), rgb = kit.data(p.attributes.COLOR_0)
    const faces = kit.data(p.indices)
    if (!kind || !(rgb instanceof Uint16Array) || rgb.length * 3 !== pos.length * 4) throw Error('Unexpected armor paint')
    for (let j = 0; j < faces.length; j += 3) {
      a.fromArray(pos, faces[j]*3)
      b.fromArray(pos, faces[j+1]*3).sub(a)
      c.fromArray(pos, faces[j+2]*3).sub(a)
      n.crossVectors(b,c).normalize()
      for (let k = j; k < j + 3; k++) {
        const i = faces[k]
        indices.push(vertices.length / 3)
        v.fromArray(pos, i*3).multiplyScalar(100)
        vertex(rgb.subarray(i*4, i*4+3), kind, 1/65535)
      }
    }
  }
  const header = Buffer.alloc(8)
  header.writeUInt32LE(vertices.length/3, 0)
  header.writeUInt32LE(indices.length, 4)
  const delta = Int16Array.from(indices, (value,i) => {
    const d = value - (indices[i-1] || 0)
    if (Math.abs(d) > 32767) throw Error('Flight index delta overflow')
    return d
  })
  const bytes = gzipSync(Buffer.concat([header, Buffer.from(delta.buffer),
    Buffer.from(Int16Array.from(vertices).buffer), Buffer.from(Int8Array.from(normals).buffer),
    Buffer.from(colors)]), {level:9})
  return {bytes, hullTriangles:start/3, armorTriangles:(indices.length-start)/3}
}
