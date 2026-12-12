import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { finishGLSL } from './orbit-finish.mjs';
import { createFinishTexture } from './orbit-texture.mjs';

// The hull is stationary in this viewer. Project in one space across both
// the scaled base ship and the add-on (which is already in web units).
function plate(paint, finish, atlas = null) {
  paint.map = atlas;
  if (/paint/i.test(paint.name) && !/ochre/i.test(paint.name) && paint.metalness < .05) {
    paint.metalness = .16;
  }
  paint.onBeforeCompile = shader => {
    shader.uniforms.orbitFinish = { value:finish };
    const varyings = 'varying vec3 platePoint, plateNormal; varying float cavity;\n';
    shader.vertexShader = '#ifdef USE_MAP\nattribute float orbitAO;\n#endif\n' + varyings + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef USE_MAP
        cavity = orbitAO;
      #else
        cavity = 1.;
      #endif
      platePoint = (modelMatrix * vec4(position, 1.)).xyz;
      plateNormal = transformNormalByInverseViewMatrix(transformedNormal, viewMatrix);
    `);
    shader.fragmentShader = varyings + finishGLSL + shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 w = pow(abs(normalize(plateNormal)), vec3(6.0));
      w /= max(dot(w, vec3(1.)), .0001);
      vec3 wear = finishSample(platePoint, w);
      diffuseColor.rgb *= finishTone(wear);
      float panel = .6;
      #ifdef USE_MAP
        vec3 uvw = platePoint / .67;
        panel = dot(w, vec3(texture2D(map, uvw.zy).r,
                            texture2D(map, uvw.xz).r,
                            texture2D(map, uvw.xy).r));
        diffuseColor.rgb *= (.36 + .96 * panel) * mix(.48, 1., cavity);
      #endif
    `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      roughnessFactor = finishRoughness(wear, roughnessFactor + .32 * (panel - .6));
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      // Derive the micro-relief from the same samples as the paint.
      vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
      vec3 rx = cross(sy, normal), ry = cross(normal, sx);
      float area = dot(sx, rx);
      float height = .00135 * panel + .000167 * dot(wear, vec3(.42, .30, -.62));
      vec3 gradient = sign(area) * (dFdx(height) * rx + dFdy(height) * ry);
      normal = normalize(normal - gradient / max(abs(area), 1.e-9));
    `).replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      reflectedLight.indirectDiffuse *= mix(.32, 1., cavity);
      reflectedLight.indirectSpecular *= mix(.45, 1., cavity);
    `);
  };
  paint.needsUpdate = true;
}

// All panes share one draw. Their positions follow the recessed strips in
// the verified GLB, so they respect occlusion through the entire orbit.
function deckLights(strips, fairings) {
  const panes = new THREE.InstancedMesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, toneMapped: false,
  }), strips.length * 20 + fairings.length * 40);
  const matrix = new THREE.Matrix4();
  const palette = [0xffeed3, 0xd9edff, 0xfff7ec, 0xffdfb8];
  let seed = 71, count = 0;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (const { min, max } of strips) {
    const z = max.z > -min.z ? max.z + .00025 : min.z - .00025;
    for (const band of [.32, .7]) {
      const y = THREE.MathUtils.lerp(min.y, max.y, band);
      for (let i = 1; i <= 10; ++i) {
        if (random() < .22) continue;
        const x = THREE.MathUtils.lerp(min.x, max.x, i * .09);
        matrix.makeScale(i % 3 === 1 ? .0132 : .0096, .0058, 1).setPosition(x, y, z);
        panes.setMatrixAt(count, matrix);
        panes.setColorAt(count++, new THREE.Color(palette[Math.floor(random() * palette.length)]));
      }
    }
  }
  // Sample the actual curved shoulder and service bay once, in world space.
  // Share the aft windows' draw call and keep the inlays flush with the hull.
  const ray = new THREE.Raycaster(), up = new THREE.Vector3(0,1,0);
  for (const mesh of fairings) {
    const shoulder = /shoulder/i.test(mesh.userData.p23SourceNode);
    const side = Math.sign(new THREE.Box3().setFromObject(mesh).min.z);
    ray.ray.direction.set(shoulder ? 1 : 0, 0, shoulder ? 0 : -side);
    const rows = shoulder ? [[18,39,.076],[25,39,.058]] : [[-40,-12,.052]];
    for (const [from,to,y] of rows) {
      for (let i=from; i<to; ++i) {
        if ((i+1)%6===0 || random()<.18) continue;
        ray.ray.origin.set(shoulder ? -3.2 : .0275*i, y, side*(shoulder ? i*.021 : 1));
        const hit = ray.intersectObject(mesh,false)[0];
        if (!hit) continue;
        const normal = hit.face.normal.transformDirection(mesh.matrixWorld);
        if (normal.dot(ray.ray.direction)>-.54) continue;
        const tangent = new THREE.Vector3().crossVectors(up,normal).normalize();
        const vertical = new THREE.Vector3().crossVectors(normal,tangent);
        matrix.makeBasis(tangent.multiplyScalar(.013),vertical.multiplyScalar(.0065),normal);
        matrix.setPosition(hit.point.addScaledVector(normal,.0007));
        panes.setMatrixAt(count, matrix);
        panes.setColorAt(count++, new THREE.Color(palette[Math.floor(random()*palette.length)]));
      }
    }
  }
  panes.count = count;
  return panes;
}

// Recess each optical core behind its own rim. A single depth-tested draw
// keeps the bright side out of sight when viewing the front of the ship.
function engineLights(rims) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `varying vec2 disc;
      void main() {
        disc = uv * 2. - 1.;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `varying vec2 disc;
      void main() {
        float r = length(disc);
        vec3 core = mix(vec3(.81,.98,1.), vec3(.34,.72,1.), smoothstep(.06,.72,r));
        core = mix(core, vec3(.02,.38,.76), smoothstep(.68,.98,r));
        gl_FragColor = vec4(core, 1. - smoothstep(.69,1.,r));
        #include <colorspace_fragment>
      }`,
  });
  const cores = new THREE.InstancedMesh(new THREE.PlaneGeometry(), material, rims.length);
  rims.forEach((box, i) => {
    const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const diameter = Math.min(size.y, size.z) * .88;
    center.x -= .018;
    const matrix = new THREE.Matrix4().makeRotationY(Math.PI / 2);
    matrix.scale(new THREE.Vector3(diameter, diameter, 1)).setPosition(center);
    cores.setMatrixAt(i, matrix);
  });
  return cores;
}

// Batch opaque, rigid details of the pinned hull for display only. Keep the
// original nodes available for raycasts and reference views. The opening shell
// stays independent and never gets baked into a batch.
export function batchHull(ship) {
  const groups = new Map(), originals = [], batches = new THREE.Group(), sources = new Map();
  ship.traverse(mesh => {
    if (!mesh.isMesh || mesh.children.length || mesh.userData.p23Role === 'archive_shell' ||
        mesh.material.transparent || mesh.matrixWorld.determinant() <= 0) return;
    const key = mesh.material.id + ':' + Object.keys(mesh.geometry.attributes).join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(mesh);
  });
  for (const group of groups.values()) {
    if (group.length < 4) continue;
    const geometry = mergeGeometries(group.map(mesh => mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)));
    if (!geometry) continue;
    const merged = new THREE.Mesh(geometry, group[0].material);
    merged.castShadow = merged.receiveShadow = true;
    batches.add(merged);
    sources.set(merged, group);
    originals.push(...group);
  }
  return { batches, originals, sources };
}

// The bake is in GLB node order. The loader and the material batches may both
// reorder nodes. Preserve each primitive's vertex order within its new draw.
export function bindOcclusion(ship, surfaces, sources) {
  const parts = [];
  ship.traverse(mesh => { if (mesh.isMesh) parts.push(mesh); });
  parts.sort((a,b) => a.userData.orbitNode - b.userData.orbitNode);
  const offsets = new Map();
  let total = 0;
  for (const part of parts) {
    offsets.set(part, total);
    total += part.geometry.attributes.position.count;
  }
  for (const {mesh} of surfaces) {
    const values = new Uint8Array(mesh.geometry.attributes.position.count).fill(255);
    mesh.geometry.setAttribute('orbitAO', new THREE.BufferAttribute(values, 1, true));
  }
  return buffer => {
    if (buffer?.byteLength !== total) return false;
    const baked = new Uint8Array(buffer);
    for (const {mesh} of surfaces) {
      const attr = mesh.geometry.attributes.orbitAO;
      let target = 0;
      for (const part of sources.get(mesh) || [mesh]) {
        const start = offsets.get(part), count = part.geometry.attributes.position.count;
        attr.array.set(baked.subarray(start, start + count), target);
        target += count;
      }
      attr.needsUpdate = true;
    }
    return true;
  };
}

export function orbitLook(scene, ship, image, request, occlusion) {
  const detail = new THREE.Group(), paints = new Map(), surfaces = [];
  const rims = [], strips = [], fairings = [], { batches, originals, sources } = batchHull(ship);
  const bridge = new THREE.MeshBasicMaterial({ color:0xffd7a0, toneMapped:false, side:THREE.DoubleSide });
  const glazing = [];
  const atlas = new THREE.Texture(image);
  atlas.wrapS = atlas.wrapT = THREE.RepeatWrapping;
  atlas.anisotropy = 4;
  const finish = createFinishTexture();
  function finishArmor(panels) {
    panels.traverse(part => {
      if (part.isMesh && /^Armor \/ (Paint|Metal|Recess)$/.test(part.material.name)) {
        plate(part.material, finish);
      }
    });
  }
  const grouped = new Set(originals);
  function collect(mesh) {
    if (!mesh.isMesh || grouped.has(mesh)) return;
    const base = mesh.material;
    if (base.name==='BRIDGE01_glazing_proxy') {
      glazing.push({mesh,base,paint:bridge});
      return;
    }
    if (!base.map && /paint|graphite|structure|armor|alloy|s_metal|s_service|s_dark|s_seal|_housing|_support|hot_liner/i.test(base.name)) {
      if (!paints.has(base)) paints.set(base, base.clone());
      surfaces.push({ mesh, base, paint: paints.get(base) });
    }
  }
  ship.traverse(mesh => {
    const name = mesh.userData.p23SourceNode;
    if (/aperture outer rim/i.test(name)) rims.push(new THREE.Box3().setFromObject(mesh));
    if (/outboard recessed deck strip/i.test(name)) strips.push(new THREE.Box3().setFromObject(mesh));
    if (/swept forward shoulder body|integrated service bay lower fairing/i.test(name)) fairings.push(mesh);
    collect(mesh);
  });
  batches.traverse(collect);
  const applyOcclusion = bindOcclusion(ship, surfaces, sources);
  let disposed = false;
  occlusion.then(bytes => { if (!disposed && applyOcclusion(bytes)) request(); });
  // The decorative texture downloads alongside the GLBs. Keep the original
  // paint if it is unavailable, and never block the first frame waiting for it.
  function applyAtlas() {
    atlas.needsUpdate = true;
    for (const paint of paints.values()) plate(paint, finish, atlas);
    request();
  }
  if (image.naturalWidth) applyAtlas();
  else image.addEventListener('load', applyAtlas, {once:true});
  detail.add(deckLights(strips, fairings), engineLights(rims));
  const finishes = [...surfaces, ...glazing];
  detail.visible = batches.visible = false;
  scene.add(detail, batches);
  function enable(value) {
    if (detail.visible === value) return;
    detail.visible = batches.visible = value;
    for (const mesh of originals) mesh.visible = !value;
    for (const {mesh, base, paint} of finishes) mesh.material = value ? paint : base;
  }
  function dispose() {
    disposed = true;
    enable(false);
    image.removeEventListener('load', applyAtlas);
    for (const item of detail.children) item.dispose();
    for (const paint of paints.values()) paint.dispose();
    bridge.dispose();
    paints.clear();
    atlas.dispose();
    finish.dispose();
  }
  return { enable, finishArmor, dispose };
}
