import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { readFile } from 'node:fs/promises';
import { parseGlbJson } from '../src/asset-contract.mjs';
import { batchHull, bindOcclusion, orbitLook } from '../src/orbit-look.mjs';
import { finishSize, makeFinishTile } from '../src/orbit-finish.mjs';
import { snapshotCompatible } from '../src/runtime-guards.mjs';
import { contract, docs, readAsset } from './fixtures/release-source.mjs';

test('the same linear finish tile can be regenerated for Cycles with sparse wear and opaque texels', () => {
  const tile = makeFinishTile();
  assert.equal(tile.length, 4 * finishSize * finishSize);
  assert.deepEqual(tile, makeFinishTile());
  let scratches = 0;
  for (let i = 0; i < tile.length; i += 4) {
    assert.equal(tile[i + 3], 255);
    if (tile[i + 2]) ++scratches;
  }
  assert.ok(scratches > 0 && scratches < finishSize * finishSize * .03);
  for (const channel of [0, 1]) {
    const values = tile.filter((_, i) => i % 4 === channel);
    assert.ok(values.some(x => x < 65) && values.some(x => x > 190));
  }
});

test('inspection shares one finish across the hull and armor, leaves windows untouched and releases the texture', async () => {
  const ship = new THREE.Group(), base = new THREE.MeshStandardMaterial({name:'STUDY_naval_paint'});
  const hull = new THREE.Mesh(new THREE.BoxGeometry(), base);
  ship.add(hull);
  const data = await readFile(new URL('../src/orbit/armor-v7.glb', import.meta.url));
  const {scene:panels} = await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.length),'');
  const image = new EventTarget();
  const look = orbitLook(new THREE.Scene(), ship, image, () => {}, Promise.resolve(null));
  look.enable(true);
  look.finishArmor(panels);
  image.dispatchEvent(new Event('load'));
  function sample(material) {
    const shader = { ...THREE.ShaderLib.standard, uniforms:{} };
    material.onBeforeCompile(shader);
    return shader.uniforms.orbitFinish?.value;
  }
  const finish = sample(hull.material);
  assert.ok(finish.isDataTexture && finish.generateMipmaps);
  assert.equal(finish.colorSpace, THREE.NoColorSpace);
  assert.equal(finish.wrapS, THREE.RepeatWrapping);
  assert.equal(finish.wrapT, THREE.RepeatWrapping);
  assert.equal(sample(base), undefined);
  const worn = [], lights = [];
  panels.traverse(part => {
    if (!part.isMesh) return;
    const texture = sample(part.material);
    if (texture) assert.equal(texture, finish);
    (texture ? worn : lights).push(part.material.name);
  });
  assert.deepEqual(worn.sort(), ['Armor / Metal','Armor / Paint','Armor / Recess']);
  assert.deepEqual(lights.sort(), ['Armor / Cool','Armor / Warm']);
  let released = 0;
  finish.addEventListener('dispose', () => ++released);
  look.enable(false);
  assert.equal(hull.material,base);
  look.enable(true);
  assert.equal(sample(hull.material),finish);
  look.dispose();
  assert.equal(released,1);
  assert.equal(hull.material,base);
});

test('armor batches the three hull sections without covering either observation strip', async () => {
  const file = await readFile(new URL('../src/orbit/armor-v7.glb', import.meta.url));
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  const glb = parseGlbJson(buffer);
  assert.equal(glb.scenes.length,1);
  assert.equal(glb.nodes.length,1);
  assert.equal(glb.meshes.length,1);
  assert.equal(glb.nodes[0].mesh,0);
  assert.ok(!glb.images && !glb.cameras && !glb.animations && !glb.buffers[0].uri);
  assert.equal(glb.meshes[0].primitives.length,5);
  const {scene} = await new GLTFLoader().parseAsync(buffer,'');
  scene.updateMatrixWorld(true);
  const counts = {bow:0,port:0,starboard:0,midPort:0,midStarboard:0};
  // Cover the full lit strip, including the slightly different heights of
  // the WebGL windows and the poster inlays, in web Y-up coordinates.
  const windows = new THREE.Box3(
    new THREE.Vector3(-1.11,.046,-.6),new THREE.Vector3(-.347,.0615,.6));
  const triangle = new THREE.Box3();
  const point = new THREE.Vector3();
  scene.traverse(mesh => {
    if(!mesh.isMesh) return;
    const {index,attributes:{position,color}} = mesh.geometry;
    assert.equal(position.count,color.count);
    const regions = Array.from({length:position.count},(_,i)=>{
      const {x,y,z} = point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
      assert.ok(y > -.28 && y < .55);
      if(x < -1.7) {
        assert.ok(x > -2.64 && Math.abs(z) < 1.2);
        return 'bow';
      }
      if(x < .3) {
        assert.ok(x > -1.39 && x < .29 && Math.abs(z)<.63);
        return z < 0 ? 'midStarboard' : 'midPort';
      }
      assert.ok(x > .3 && x < 1.4 && Math.abs(z) > .53 && Math.abs(z) < 1.46);
      return z < 0 ? 'starboard' : 'port';
    });
    for(let i=0;i<index.count;i+=3) {
      const region=regions[index.getX(i)];
      assert.equal(regions[index.getX(i+1)],region);
      assert.equal(regions[index.getX(i+2)],region);
      if(region.startsWith('mid')) {
        triangle.makeEmpty();
        for(let j=i;j<i+3;j++)
          triangle.expandByPoint(point.fromBufferAttribute(position,index.getX(j)).applyMatrix4(mesh.matrixWorld));
        assert.equal(triangle.intersectsBox(windows),false,'the original window ribbon must stay unobstructed');
      }
      counts[region]++;
    }
  });
  assert.deepEqual(counts,{bow:9316,port:5742,starboard:5742,midPort:3786,midStarboard:3786});
});

test('display batching retains world vertices and leaves the archive shell, transparent surfaces and picking nodes alone', () => {
  const ship = new THREE.Group(), paint = new THREE.MeshStandardMaterial();
  ship.scale.setScalar(.01);
  for(let i=0; i<8; ++i) {
    const part = new THREE.Mesh(new THREE.BoxGeometry(), paint);
    part.rotation.z = i/10;
    part.position.set(i, 5, -3);
    part.userData.p23Role = i<6 ? 'hull' : 'archive_shell';
    ship.add(part);
  }
  const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({transparent:true}));
  ship.add(glass);
  ship.updateMatrixWorld(true);
  const { originals, batches } = batchHull(ship);
  assert.deepEqual(originals, ship.children.slice(0, 6));
  assert.equal(batches.children.length, 1);
  assert.equal(batches.children[0].material, paint);
  const output = batches.children[0].geometry;
  assert.equal(output.index.count, 6 * ship.children[0].geometry.index.count);
  let vertex = 0;
  for (const part of originals) {
    assert.equal(part.parent, ship);
    const attr = part.geometry.attributes.position;
    for (let i=0; i<attr.count; ++i) {
      const expected = new THREE.Vector3().fromBufferAttribute(attr, i).applyMatrix4(part.matrixWorld);
      const actual = new THREE.Vector3().fromBufferAttribute(output.attributes.position, vertex++);
      assert.ok(expected.distanceTo(actual) < 1e-7);
    }
  }
  assert.equal(vertex, output.attributes.position.count);
});

test('restoration accepts the level inspection camera only for the enabled whole-ship presentation', () => {
  const cameras = docs.cameras, orbit = cameras.defaults.exterior;
  const loaded = {
    revision:contract.revision, sourceSceneSha256:contract.source_scene.sha256,
    modelSha256:contract.assets.exterior.sha256, archiveSha256:contract.assets.archive.sha256,
    cameraRecipeSha256:contract.documents.cameras.sha256, mode:'ship', view:orbit, matched:false,
    camera:{projection:'ORTHO',presentation:{kind:'ship-inspection'}},
  };
  assert.ok(snapshotCompatible(loaded,'ship',contract,cameras,orbit));
  assert.ok(!snapshotCompatible(loaded,'ship',contract,cameras));
  assert.ok(!snapshotCompatible({...loaded,matched:true},'ship',contract,cameras,orbit));
  assert.ok(!snapshotCompatible({...loaded,view:'whole-underside'},'ship',contract,cameras,orbit));
  const room = cameras.views.find(v => v.id === cameras.defaults.archive);
  const archived = {...loaded, mode:'archive',view:room.id,camera:{projection:room.projection},savedView:loaded.camera,savedExteriorView:orbit};
  assert.ok(snapshotCompatible(archived,'archive',contract,cameras,orbit));
  assert.ok(!snapshotCompatible(archived,'archive',contract,cameras));
});

test('the AO bake covers every pinned exterior vertex and follows merged draw order', async () => {
  const data = await readFile(new URL('../src/orbit/hull-ao.bin', import.meta.url));
  const glb = parseGlbJson(await readAsset(contract.assets.exterior));
  const count = glb.nodes.reduce((sum,node) => {
    const primitives = glb.meshes[node.mesh].primitives;
    assert.equal(primitives.length,1);
    return sum + glb.accessors[primitives[0].attributes.POSITION].count;
  },0);
  assert.equal(data.length, count);
  assert.ok(data.some(v=>v<90) && data.some(v=>v===255));
  const ship = new THREE.Group(), paint = new THREE.MeshStandardMaterial();
  for(const orbitNode of [3,1,0,2]){
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(),paint);
    mesh.userData.orbitNode=orbitNode;
    ship.add(mesh);
  }
  const {batches,sources} = batchHull(ship), mesh = batches.children[0];
  const apply = bindOcclusion(ship,[{mesh}],sources);
  const attribute = mesh.geometry.attributes.orbitAO;
  assert.equal(apply(new ArrayBuffer(5)),false);
  assert.equal(attribute.getX(0),1);
  assert.ok(apply(Uint8Array.from({length:16},(_,i)=>i).buffer));
  assert.deepEqual([...attribute.array],[12,13,14,15,4,5,6,7,0,1,2,3,8,9,10,11]);
});
