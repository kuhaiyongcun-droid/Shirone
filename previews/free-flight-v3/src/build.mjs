// Run with node src/build.mjs. Only the standalone HTML is written.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { collectReadings } from './readings-build.mjs'
import { repository } from './repository.mjs'

const src = fileURLToPath(new URL('.', import.meta.url))
const ship = join(repository,'ship')
const deps = createRequire(join(ship,'package.json'))
const { Matrix4, Matrix3, Vector3, Quaternion, Box3 } = await import(pathToFileURL(
  join(ship,'node_modules/three/build/three.module.js')))
const { MeshoptSimplifier: simplify } = await import(pathToFileURL(
  deps.resolve('three/examples/jsm/libs/meshopt_simplifier.module.js')))
const { build } = deps('esbuild')
const read = path => readFileSync(join(ship,path))
const bin = read('public-p26p27-final-20261022-r1/assets/p26-p27-v1/flagship-p26-p27-exterior.glb')
const end = bin.readUInt32LE(12)+20
const scene = JSON.parse(bin.toString('utf8',20,end))

// This is a converter for the uncompressed, flat P26-P27 export, not a full glTF loader.
function accessor(index) {
  const a = scene.accessors[index], b = scene.bufferViews[a.bufferView]
  const T = {5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType]
  const width = {VEC3:3, SCALAR:1}[a.type]
  if (b.byteStride || !T || !width || a.sparse) throw Error('Unexpected mesh format')
  return new T(bin.buffer,bin.byteOffset+end+8+(b.byteOffset||0)+(a.byteOffset||0),a.count*width)
}
const box=new Box3(), v=new Vector3(), n=new Vector3()
const vertices=[], normals=[], colors=[], indices=[]
await simplify.ready
for (const obj of scene.nodes) {
  if (obj.children || obj.matrix || obj.mesh===undefined) throw Error('Unexpected scene graph')
  const transform = new Matrix4().compose(new Vector3(...obj.translation||[0,0,0]),
    new Quaternion(...obj.rotation||[0,0,0,1]), new Vector3(...obj.scale||[1,1,1]))
  const normal = new Matrix3().getNormalMatrix(transform)
  for(const p of scene.meshes[obj.mesh].primitives) {
    const pos=accessor(p.attributes.POSITION), norms=accessor(p.attributes.NORMAL)
    const mat=scene.materials[p.material], props=mat.pbrMetallicRoughness
    const color=props.baseColorFactor || [.18,.21,.23]
    const emissive=mat.emissiveFactor?.some(x=>x>.025)
    const glow=emissive ? (/cool|plasma/.test(mat.name) ? 255 : 128) : 0
    let faces=accessor(p.indices)
    if(faces.length>=420) {
      const goal=Math.max(180,Math.floor(faces.length*.61/3)*3)
      ;[faces]=simplify.simplify(faces,pos,3,goal,.0018,['Permissive'])
    }
    const remap=new Int32Array(pos.length/3).fill(-1)
    for(const i of faces) {
      if(remap[i]<0) {
        remap[i]=vertices.length/3
        v.fromArray(pos,i*3).applyMatrix4(transform)
        box.expandByPoint(v)
        n.fromArray(norms,i*3).applyMatrix3(normal).normalize()
        for(const f of v) {
          if (Math.abs(f)>409) throw Error('Out of packing range')
          vertices.push(Math.round(f*80))
        }
        for(const f of n) normals.push(Math.round(f*127))
        colors.push(...color.slice(0,3).map(f=>Math.round(Math.sqrt(f)*255)),glow)
      }
      indices.push(remap[i])
    }
  }
}
// Quantize to 1/80 unit and delta encode the index stream before compression.
const head=Buffer.alloc(8)
head.writeUInt32LE(vertices.length/3,0)
head.writeUInt32LE(indices.length,4)
const idx=Int16Array.from(indices,(i,j)=>{
  const delta=i-(indices[j-1]||0)
  if(Math.abs(delta)>32767) throw Error('Index delta overflow')
  return delta
})
const packed = gzipSync(Buffer.concat([head, Buffer.from(idx.buffer),
  Buffer.from(Int16Array.from(vertices).buffer),Buffer.from(Int8Array.from(normals).buffer),Buffer.from(colors)]),{level:9})
console.log({bounds:box,vertices:vertices.length/3,triangles:indices.length/3,bytes:packed.length})
const code = await build({entryPoints:[join(src,'main.mjs')],nodePaths:[join(ship,'node_modules')],
 bundle:true,minify:true,write:false,format:'iife',target:'es2021',legalComments:'inline'})
const assets={
  APP: code.outputFiles[0].text.replaceAll('</script','<\\/script'),
  CSS:readFileSync(join(src,'style.css'),'utf8'),
  THREE_LICENSE:read('node_modules/three/LICENSE').toString(),
  SHIP:packed.toString('base64'),
  POSTER:read('src/orbit/blue-wide.webp').toString('base64'),
  ARMOR:readFileSync(join(src,'../assets/armor-surface.png'),'base64'),
  SITE:JSON.parse(read('../site.json')).site.url,
  READINGS:JSON.stringify(collectReadings()).replaceAll('<','\\u003c'),
}
const output=readFileSync(join(src,'index.html'),'utf8').replace(/@@([A-Z_]+)@@/g,(_,name)=>{
  if(!(name in assets))throw Error(name)
  return assets[name]
})
writeFileSync(join(src,'..','修伯利安号·自由航行.html'),output)
console.log('修伯利安号·自由航行.html',Buffer.byteLength(output),'bytes')
