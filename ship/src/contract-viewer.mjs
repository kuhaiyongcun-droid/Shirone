import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SceneDracoLoader } from './scene-draco-loader.mjs';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { cutawayOpen,renderScale } from './interaction.mjs';
import { makeSpace } from './space.mjs';
import { orbitCamera } from './orbit-camera.mjs';
import { orbitLook } from './orbit-look.mjs';
import { applyContractCamera,captureView,restoreView,resizeContractCamera,frameSize,presentationPoints } from './contract-camera.mjs';
import { createContractLighting } from './contract-lighting.mjs';
import { BLOG_VISUAL_LIGHTING_PROFILE } from './visual-lighting-profile.mjs';
import { presentationInsets } from './presentation-layout.mjs';
import { moveCameraByKey,installTouchDollyGuard } from './camera-navigation.mjs';
import { disposeObject,verifiedBytes } from './resources.mjs';
import { loadSceneAssets } from './scene-loading.mjs';
import { parseGlbJson,validateAssetSemantics,sourcePointToWeb } from './asset-contract.mjs';
import { snapshotCompatible,assertImportedSceneHasNoLights,visibilityForView } from './runtime-guards.mjs';

export async function createViewer({viewport,hotspot,quality,state,onError,onProgress,onZoom,signal,review,initialSnapshot,runtime,orbit}) {
  if(!runtime?.ready)throw Error('Complete pinned source asset contract required');
  const {contract,cameras,lighting:recipe}=runtime,scene=new THREE.Scene(),dark=new THREE.Color(0x070b0f);
  let look=null, occlusion=null, lastZoom=null, armor=null;
  let camera=new THREE.PerspectiveCamera(38,1,.0005,400);
  const renderer=new THREE.WebGLRenderer({alpha:!!orbit,antialias:quality!=='light',powerPreference:'default'});
  renderer.toneMapping=THREE.AgXToneMapping;renderer.toneMappingExposure=2**recipe.exposure_stops;renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.shadowMap.enabled=quality!=='light';renderer.shadowMap.type=THREE.PCFShadowMap;renderer.domElement.setAttribute('aria-hidden','true');renderer.domElement.hidden=true;viewport.prepend(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);controls.enablePan=false;controls.enableDamping=false;controls.autoRotate=false;controls.rotateSpeed=.65;controls.minPolarAngle=.06;controls.maxPolarAngle=Math.PI-.06;
  const removeTouchDollyGuard=installTouchDollyGuard(controls);
  const abort=new AbortController(),draco=new SceneDracoLoader({signal:abort.signal});draco.setDecoderPath(new URL('./assets/draco/',document.baseURI).href);draco.setWorkerLimit(quality==='light'?1:2);
  const loader=new GLTFLoader().setDRACOLoader(draco),anchor=new THREE.Vector3().fromArray(sourcePointToWeb(cameras.archive_anchor_source));
  let dead=false,ready=false,raf=0,currentMode='ship',ship=null,interior=null,savedView=null,savedExteriorView=null;
  let exteriorPoints=null;
  let view=cameras.views.some(v=>v.id===review.view&&v.scope==='exterior')?review.view:cameras.defaults.exterior;
  let lightMode=review.lighting,group=review.group,matched=review.matched,gain=review.gain,frame=frameSize(1,1,false);
  const hull=[],shell=[],outline=new THREE.Group();outline.visible=false;scene.add(outline);const space=makeSpace();scene.add(space);
  const pointer=new THREE.Vector2(),ray=new THREE.Raycaster(),pmrem=new THREE.PMREMGenerator(renderer),environment=new RoomEnvironment();
  const environmentTarget=pmrem.fromScene(environment,.06);scene.environment=environmentTarget.texture;scene.environmentIntensity=recipe.environment_intensity;environment.dispose();pmrem.dispose();
  const lights=createContractLighting(scene,quality,recipe,{profile:BLOG_VISUAL_LIGHTING_PROFILE});
  function request(){if(!dead&&!document.hidden&&!raf)raf=requestAnimationFrame(render);}
  function projectBeacon(){
    if(!ready||currentMode!=='ship'||isOrbit()){hotspot.hidden=true;return;}scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);const p=anchor.clone().project(camera);
    const x=frame.x+(p.x+1)*frame.width/2,y=frame.y+(1-p.y)*frame.height/2;ray.setFromCamera(new THREE.Vector2(p.x,p.y),camera);
    const obstacle=ray.intersectObjects(hull,false)[0],obscured=obstacle&&obstacle.distance<ray.ray.origin.distanceTo(anchor)-.005;
    const bounds=matched?{left:25,right:viewport.clientWidth-25,top:115,bottom:viewport.clientHeight-150}:{left:frame.x+22,right:frame.x+frame.width-22,top:Math.max(frame.y+22,115),bottom:Math.min(frame.y+frame.height-22,viewport.clientHeight-150)};
    hotspot.hidden=p.z < -1||p.z>1||x<bounds.left||x>bounds.right||y<bounds.top||y>bounds.bottom||!!obscured;
    if(!hotspot.hidden){hotspot.style.left=`${x}px`;hotspot.style.top=`${y}px`;}
  }
  function render(){
    raf=0;
    if(dead||!ready||document.hidden)return;
    if(isOrbit() && lastZoom!==camera.zoom){lastZoom=camera.zoom;onZoom?.(camera.zoom);}
    projectBeacon();renderer.render(scene,camera);
  }
  function present(){
    // Compile and draw the studio before hiding the homepage.
    cancelAnimationFrame(raf);
    render();
    renderer.domElement.hidden=false;
  }
  function isOrbit(){return !!orbit && currentMode==='ship' && !matched && view===orbit.view;}
  function applyLighting(schedule=true){
    const scope=currentMode==='archive'?'archive':'exterior',blue=isOrbit();
    const studio=blue&&lightMode==='space';
    lights.setState({scope,mode:lightMode,view,group,gain,orbit:studio});
    space.visible=!blue&&scope==='exterior'&&lightMode==='space';
    scene.background=blue?null:dark;
    scene.environmentIntensity=studio ? .085 : recipe.environment_intensity;
    renderer.toneMappingExposure=2**(studio ? .34 : recipe.exposure_stops);
    look?.enable(blue);
    if(armor)armor.visible=blue;
    if(schedule)request();
  }
  function fit(){
    if(isOrbit())camera=orbitCamera(camera,controls);
    else camera=applyContractCamera(camera,controls,view,cameras,frame.width/frame.height,
      {portrait:!matched&&viewport.clientWidth<=650&&viewport.clientHeight>viewport.clientWidth,points:exteriorPoints,matched});
    resize();applyVisibility();applyLighting();
  }
  function resize(){
    const w=Math.max(1,viewport.clientWidth),h=Math.max(1,viewport.clientHeight),aspect=cameras.reference_resolution[0]/cameras.reference_resolution[1];
    const insets=isOrbit()&&w>h ? {} : presentationInsets(viewport,matched);
    frame=frameSize(w,h,matched,aspect,insets);
    resizeContractCamera(camera,frame.width/frame.height);
    const scale=renderScale(frame.width,frame.height,devicePixelRatio||1,quality);
    if(renderer.getPixelRatio()!==scale)renderer.setPixelRatio(scale);
    const size=renderer.getSize(new THREE.Vector2());
    if(size.x!==frame.width||size.y!==frame.height)renderer.setSize(frame.width,frame.height,false);
    Object.assign(renderer.domElement.style,{width:`${frame.width}px`,height:`${frame.height}px`,left:`${frame.x}px`,top:`${frame.y}px`,position:'absolute'});request();
  }
  // `view` is already an exact exterior camera or its published default. Filter before any event can queue a frame.
  applyLighting(false);
  const observer=new ResizeObserver(resize);observer.observe(viewport);controls.addEventListener('change',request);
  document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;}else request();},{signal:abort.signal});
  renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();if(!dead)onError();},{signal:abort.signal});
  // The extra plates are batched in scene coordinates. Keep them separate from
  // the pinned hull so picking, the AO vertex order and comparison cameras
  // are unchanged. A late or missing add-on must not block the base viewer.
  async function loadArmor(asset){
    const url=new URL(asset.uri,document.baseURI);
    url.searchParams.set('v',asset.sha256.slice(0,16));
    const bytes=await verifiedBytes(url,asset,abort.signal);
    abort.signal.throwIfAborted();
    parseGlbJson(bytes);
    const {scene:panels}=await loader.parseAsync(bytes,'');
    if(dead){disposeObject(panels);return;}
    try {
      assertImportedSceneHasNoLights(panels);
      panels.traverse(part=>{
        if(!part.isMesh)return;
        part.castShadow=part.receiveShadow=true;
        // Fragment normals alone leave stripes in the vertex-stage shadow
        // offset. Split shared edges before computing normals to keep bevels crisp.
        const geometry=part.geometry;
        if(!geometry.hasAttribute('normal')){
          if(geometry.index){
            part.geometry=geometry.toNonIndexed();
            geometry.dispose();
          }
          part.geometry.computeVertexNormals();
          part.material.flatShading=false;
        }
      });
    }catch(error){disposeObject(panels);throw error;}
    panels.visible=isOrbit();
    armor=panels;
    look?.finishArmor(armor);
    scene.add(panels);
    request();
  }
  async function loadScope(scope,load){
      const descriptor=contract.assets[scope],url=new URL(descriptor.uri,document.baseURI);url.searchParams.set('v',descriptor.sha256.slice(0,16));
      const bytes=await verifiedBytes(url,descriptor,load.signal,{load}),json=parseGlbJson(bytes),assigned=validateAssetSemantics(scope,json,runtime.semantics);
      load.reportProgress({phase:'decoding',loaded:descriptor.bytes,total:descriptor.bytes});
      load.signal.throwIfAborted();
      const gltf=await loader.parseAsync(bytes,'');
      if(dead||load.signal.aborted){disposeObject(gltf.scene);load.signal.throwIfAborted();throw Error('Viewer disposed');}
      try{assertImportedSceneHasNoLights(gltf.scene);const seen=new Set();gltf.scene.traverse(mesh=>{
        if(!mesh.isMesh)return;
        // Three sanitizes names. Associate the exact original GLB node instead.
        let object=mesh,index;
        while(object){const i=gltf.parser.associations.get(object)?.nodes;if(i!==undefined&&json.nodes[i].mesh!==undefined){index=i;break;}object=object.parent;}
        const name=index===undefined?null:json.nodes[index].name,role=assigned.get(name);if(!role)throw Error('Imported mesh lacks exact semantic node');
        if(orbit&&scope==='exterior')mesh.userData.orbitNode=index;
        seen.add(name);mesh.userData.p23SourceNode=name;mesh.userData.p23Role=role;mesh.castShadow=true;mesh.receiveShadow=true;mesh.geometry.computeBoundingSphere();
      });if(seen.size!==assigned.size)throw Error('Imported semantic node coverage differs');
        // GLB export_yup has already converted axes. Apply only the one scale.
        gltf.scene.scale.setScalar(contract.coordinate_system.root_scale);return gltf.scene;
      }catch(error){disposeObject(gltf.scene);throw error;}
  }
  function applyVisibility(){
    if(!ready||!ship)return;
    const visible=visibilityForView({mode:currentMode,viewId:view,previewOpen:cutawayOpen(state()),interiorReady:!!interior},cameras,runtime.semantics);
    ship.visible=visible.exteriorVisible;const hidden=new Set(visible.hiddenShellNodes);
    for(const mesh of shell)mesh.visible=!hidden.has(mesh.userData.p23SourceNode);
    outline.visible=visible.outlineVisible;if(interior)interior.visible=visible.interiorVisible;
  }
  function update(next){
    if(dead||!ready)return;if(next.mode!==currentMode){
      if(next.mode==='archive'){savedView=captureView(camera,controls);savedExteriorView=view;view=cameras.defaults.archive;currentMode=next.mode;fit();}
      else{currentMode=next.mode;view=savedExteriorView||cameras.defaults.exterior;if(savedView)camera=restoreView(camera,controls,savedView,frame.width/frame.height);else fit();}
      applyLighting();resize();}
    applyVisibility();request();
  }
  function hit(x,y){
    if(!ready||currentMode!=='ship'||isOrbit())return false;const rect=renderer.domElement.getBoundingClientRect();if(x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return false;
    pointer.set((x-rect.left)/rect.width*2-1,-(y-rect.top)/rect.height*2+1);scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);ray.setFromCamera(pointer,camera);
    const first=ray.intersectObjects([...hull,...shell],false)[0];return !!first&&shell.includes(first.object);
  }
  function key(name){const handled=moveCameraByKey(camera,controls,name);if(handled)request();return handled;}
  function setReview(next){const scope=currentMode==='archive'?'archive':'exterior',nextView=cameras.views.find(v=>v.id===next.view&&v.scope===scope),changed=(nextView&&nextView.id!==view)||matched!==next.matched;
    if(matched!==next.matched)savedView=null;
    if(nextView)view=nextView.id;lightMode=next.lighting;group=next.group;matched=next.matched;gain=next.gain;
    if(changed||isOrbit()!==(camera.userData.presentation?.kind==='ship-inspection'))fit();
    else {resize();applyVisibility();applyLighting();}}
  function snapshot(){camera.updateMatrixWorld(true);ship?.updateMatrixWorld(true);return {revision:contract.revision,sourceSceneSha256:contract.source_scene.sha256,modelSha256:contract.assets.exterior.sha256,archiveSha256:contract.assets.archive.sha256,cameraRecipeSha256:contract.documents.cameras.sha256,
    camera:captureView(camera,controls),cameraWorldMatrix:camera.matrixWorld.toArray(),cameraViewMatrix:camera.matrixWorldInverse.toArray(),cameraProjectionMatrix:camera.projectionMatrix.toArray(),savedView,savedExteriorView,mode:currentMode,shipMatrix:ship?.matrixWorld.toArray(),frame,view,lighting:lightMode,group,matched,gain,quality,sceneAssetsReady:ready&&!!ship&&!!interior,interiorLoaded:!!interior,interiorLoading:false,
    armorLoaded:!!armor,armorVisible:!!armor?.visible,
    render:{...renderer.info.render},memory:{...renderer.info.memory},lightingProfile:lights.profileId,framingProfile:camera.userData.presentation?.kind||(matched?'reference':'source-presentation'),browserAcceptance:false,lightingCalibrated:false};}
  function dispose(){if(dead)return;dead=true;abort.abort();observer.disconnect();cancelAnimationFrame(raf);signal?.removeEventListener('abort',dispose);look?.dispose();lights.dispose();removeTouchDollyGuard();controls.dispose();draco.dispose();disposeObject(scene);environmentTarget.dispose();renderer.renderLists.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();ship=null;interior=null;}
  try{
    if(signal?.aborted)throw Error('Viewer disposed');signal?.addEventListener('abort',dispose,{once:true});resize();
    const plating=orbit ? new Image() : null;
    if(plating){
      plating.src=orbit.plating;
      if(orbit.armor)loadArmor(orbit.armor).catch(error=>{
        if(!dead)console.warn('Armor unavailable. Showing the base hull.',error);
      });
      occlusion=fetch(orbit.occlusion,{signal:abort.signal})
        .then(response=>response.ok?response.arrayBuffer():null).catch(()=>null);
    }
    const assets=await loadSceneAssets(['exterior','archive'].map(key=>({key,bytes:contract.assets[key].bytes})),{
      load:loadScope,dispose:disposeObject,signal:abort.signal,onProgress:progress=>{if(!dead)onProgress?.(progress);},
    });
    if(dead||signal?.aborted){disposeObject(assets.exterior);disposeObject(assets.archive);throw Error('Viewer disposed');}
    ship=assets.exterior;interior=assets.archive;scene.add(ship,interior);scene.updateMatrixWorld(true);exteriorPoints=presentationPoints(ship);
    ship.traverse(mesh=>{if(!mesh.isMesh)return;if(mesh.userData.p23Role==='archive_shell'){shell.push(mesh);
      const line=new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry,24),new THREE.LineBasicMaterial({color:0xe8b775,transparent:true,opacity:.9}));line.matrixAutoUpdate=false;line.matrix.copy(mesh.matrixWorld);outline.add(line);
    }else hull.push(mesh);});if(!shell.length||!hull.length)throw Error('Missing exact exterior semantic groups');
    if(orbit){
      look=orbitLook(scene,ship,plating,request,occlusion);
      if(armor)look.finishArmor(armor);
    }
    ready=true;fit();const desiredState=state();update(desiredState);
    if(initialSnapshot?.matched===matched&&snapshotCompatible(initialSnapshot,desiredState.mode,contract,cameras,orbit?.view)){camera=restoreView(camera,controls,initialSnapshot.camera,frame.width/frame.height);savedView=initialSnapshot.savedView;savedExteriorView=initialSnapshot.savedExteriorView;view=initialSnapshot.view;}
    resize();applyVisibility();applyLighting();return {update,hit,key,dispose,setReview,snapshot,resize,present,reset:fit,locate:()=>{view=cameras.archive_locator_view;fit();return view;}};
  }catch(error){dispose();throw error;}
}
