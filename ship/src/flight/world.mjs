import * as T from 'three'
import {flagship} from './hull.mjs'
import {addPropulsion} from './engines.mjs'
import {makeSystem} from './planets.mjs'
import {angle,clamp,ease,mix,smooth,worlds,cabins} from './voyage.mjs'

function debris() {
  // Faint nearby ice and dust give a velocity cue. The distant stars stay put.
  const vertices=[], phases=[], weights=[]
  let seed=6154
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  for(let i=0;i<600;i++){
    const theta=rand()*2*Math.PI,r=95+rand()*1050
    const x=r*Math.cos(theta),y=r*Math.sin(theta),z=rand()
    vertices.push(x,y,z,x,y,z)
    phases.push(0,1)
    const lum=rand()**3*.72+.16
    weights.push(lum,0)
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  geometry.setAttribute('end',new T.Float32BufferAttribute(phases,1))
  geometry.setAttribute('weight',new T.Float32BufferAttribute(weights,1))
  const mat=new T.ShaderMaterial({
    uniforms:{stepZ:{value:0},drive:{value:0}},
    vertexShader:`
      attribute float end,weight;
      varying float strength;
      uniform float stepZ,drive;
      void main(){
        float f=fract(position.z+stepZ);
        float z=f*3400.-2250.;
        strength=weight*drive*smoothstep(.02,.31,f)*(1.-smoothstep(.59,.96,f));
        z+=end*(5.+drive*119.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position.xy,z,1.);
      }`,
    fragmentShader:`varying float strength; void main(){ gl_FragColor=vec4(.61,.82,1.,strength*.7);}`,
    transparent:true,depthWrite:false,blending:T.AdditiveBlending
  })
  const field=new T.LineSegments(geometry,mat)
  field.frustumCulled=false
  return {field,mat}
}
const vec=(...a)=>new T.Vector3(...a)
export async function openSpace(canvas,onError){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'})
  canvas.addEventListener('webglcontextlost',onError,{once:true})
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(42,1,2,260000)
  const ship=await flagship(renderer)
  const system=makeSystem(renderer,scene)
  const propulsion=addPropulsion(ship.group)
  const carrier=new T.Group()
  ship.group.rotation.y=-Math.PI/2
  carrier.add(ship.group)
  const particles=debris()
  scene.add(carrier,particles.field)
  const calm=matchMedia('(prefers-reduced-motion:reduce)').matches
  const a={yaw:0,elev:0,scale:1,look:0,manual:false,bearing:0,height:0}
  const forward=vec(),temp=vec(),origin=vec()
  const clipHull=new T.Box3(), clipMatrix=new T.Matrix4()
  const navNodes=[...document.querySelectorAll('.waypoint')]
  const pinNodes=[...document.querySelectorAll('.beacon')]
  const anchors=cabins.map(c=>vec(...c.point))
  let width=0,height=0,room=0,far=0,pass=0,azimuth=0,elevation=0,zoom=1,snapNext=false,shiftX=0,shiftY=0
  let insideLast=false,cabinSide=1
  function resize(){
    width=canvas.clientWidth||1
    height=canvas.clientHeight||1
    renderer.setPixelRatio(clamp(Math.min(devicePixelRatio,1.65,Math.sqrt(2500000/(width*height))),.72,1.65))
    renderer.setSize(width,height,false)
    camera.aspect=width/height
  }
  function render(s,t,dt,cabin,first=false) {
    if(width!==canvas.clientWidth||height!==canvas.clientHeight)resize()
    const ratio=camera.aspect, tall=ratio<.92
    const motion=calm?0:1
    room=ease(room,cabin?1:0,4.65,dt)
    // Keep the scene centred on the hull for stable sub-metre detail.
    carrier.rotation.set(s.pitch*(1-room)+.005*motion*Math.sin(t*.71),-s.heading,s.bank*(1-room)+.012*motion*Math.sin(t*.52),'YXZ')
    carrier.position.y=motion*1.32*Math.sin(t*.685)
    carrier.updateMatrixWorld(true)
    const glide=s.cruise,leg=s.leg
    const free=s.mode==='free',orbit=s.mode==='orbit'
    const start=leg?smooth(0,leg.align+1.7,leg.time):1
    const arrives=orbit?1:leg?smooth(.72,1,s.progress):0
    const homeAngle=tall?.5:.655
    const orbitAngle=(tall?-1.145:-1.045)+.068*motion*Math.sin(s.orbitTravel*2)
    const orbitHeight=.058+.12*motion*Math.sin(s.orbitTravel+.22)
    let trackAngle=homeAngle,baseHeight=.061,targetFar=0
    if(free){
      trackAngle=.014
      baseHeight=.175-s.pitch*.91
      targetFar=.31+glide*.8
    }else if(orbit){
      trackAngle=orbitAngle
      baseHeight=orbitHeight
      targetFar=.16
    }else if(leg){
      const p=worlds[s.to].center
      const destHeading=Math.atan2(p[0]-s.position[0],s.position[2]-p[2])
      const bearing=clamp(angle(destHeading-s.heading),-1.55,.35)
      const departure=leg.depart==='orbit'?orbitAngle:leg.depart==='free'?0:homeAngle
      const ahead=bearing+(tall?.173:.285)
      trackAngle=mix(mix(departure,ahead,start),orbitAngle,arrives)
      baseHeight=mix(.061+.145*start+.046*glide-s.pitch*.84,orbitHeight,arrives)
      targetFar=glide+.16*arrives
    }
    const relative=a.look===1?0:a.look===2?1.34:trackAngle
    if(a.look===1)baseHeight=.185-s.pitch*.91
    if(a.look===2)baseHeight=.145-s.pitch*.12
    // A drag captures an absolute viewpoint. Flight, banking and automatic
    // camera changes cannot add to that rotation while the player is looking.
    // Enter from whichever side is already facing the camera.
    if(cabin&&!insideLast)cabinSide=Math.sin(azimuth-s.heading)<0?-1:1
    insideLast=cabin
    const aim=cabin?cabinSide*1.67+s.heading:a.manual?a.yaw:s.heading+relative
    const pitchGoal=clamp(cabin?.17:a.manual?a.elev:baseHeight,-1.22,1.22)
    if(first||snapNext){azimuth=angle(aim);elevation=pitchGoal;zoom=a.scale;far=targetFar;shiftX=shiftY=0;snapNext=false}
    const step=a.manual&&!cabin?21:free?8.6:5.25
    const limit=(a.manual&&!cabin?19:3.25)*dt
    azimuth=angle(azimuth+clamp(angle(aim-azimuth)*(1-Math.exp(-dt*step)),-limit,limit))
    elevation=ease(elevation,pitchGoal,step,dt)
    zoom=ease(zoom,cabin?1:a.scale,9,dt)
    far=ease(far,targetFar,2.75,dt)
    const tanX=clamp(ratio*.376,tall?.51:.593,1.08)
    const span=mix((tall?379:427)+far*(tall?53:91)+80*(1-zoom),tall?344:392,room)
    const dist=Math.max(410,span/(tanX*zoom))
    camera.fov=2*Math.atan(tanX/ratio*(1+(far*.044+s.boost*.036)*motion))*180/Math.PI
    forward.set(Math.sin(azimuth),0,-Math.cos(azimuth))
    camera.position.copy(forward).multiplyScalar(-dist*Math.cos(elevation))
    camera.position.y=dist*Math.sin(elevation)
    // The world vertical stays fixed, including when the ship banks.
    camera.lookAt(0,0,0)
    camera.updateProjectionMatrix()
    const centered=a.manual||a.look!==0
    const underway=free?1:leg?start*(1-arrives):0
    const vertical=tall?.14:(height<=530?.08:.176)
    const bias=centered?0:(tall?-.025:-.094)*(1-underway)
    const verticalBias=(tall?-.07:0)+(centered?0:vertical*underway)
    shiftX=ease(shiftX,mix(bias,0,room),6.5,dt)
    shiftY=ease(shiftY,mix(verticalBias,tall?-.1:-.025,room),6.5,dt)
    camera.projectionMatrix.elements[8]=shiftX
    camera.projectionMatrix.elements[9]=shiftY
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    camera.updateMatrixWorld(true)
    a.bearing=azimuth
    a.height=elevation
    const u=ship.controls
    u.localEye.value.copy(camera.position)
    ship.group.worldToLocal(u.localEye.value)
    ship.lighting.update(s.position,ship.group)
    u.lamp.value=room
    u.flight.value.set(s.power,s.heat,s.cruise,s.braking)
    u.tick.value=t
    propulsion(s,t)
    particles.field.rotation.set(s.pitch,-s.heading,0,'YXZ')
    pass+=dt*clamp(s.speed/8200)*.88
    particles.mat.uniforms.stepZ.value=pass
    particles.mat.uniforms.drive.value=motion*clamp(s.speed/6800)*(1-room)
    particles.field.visible=particles.mat.uniforms.drive.value>.01
    system(s,camera,t)
    renderer.render(scene,camera)
    if(cabin){
      for(let i=0;i<anchors.length;i++){
        temp.copy(anchors[i])
        temp.z*=cabinSide
        temp.applyMatrix4(ship.group.matrixWorld).project(camera)
        const pin=pinNodes[i]
        pin.style.left=clamp((.5+temp.x*.5)*width,62,width-62)+'px'
        pin.style.top=clamp((.5-temp.y*.5)*height,92,height-52)+'px'
        pin.style.opacity=smooth(.74,.98,room)
      }
    }
    // On the bridge HUD only. Pins use live, projected positions, never move
    // the camera and are absent in photographs and interior mode.
    if(free&&!cabin){
      // Keep labels off the hull, even while the chase camera is turning.
      clipMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(ship.group.matrixWorld)
      clipHull.copy(ship.bounds).applyMatrix4(clipMatrix)
      const left=(.5+clipHull.min.x*.5)*width-42, right=(.5+clipHull.max.x*.5)*width+42
      const top=(.5-clipHull.max.y*.5)*height-18, bottom=(.5-clipHull.min.y*.5)*height+18
      const placed=[]
      for(const [i,w] of worlds.entries()){
        const pin=navNodes[i]
        const point=temp.fromArray(w.center).sub(origin.fromArray(s.position))
        const distance=point.length()
        point.y+=w.radius*.97
        point.project(camera)
        const x=(.5+point.x*.5)*width
        const y=(.5-point.y*.5)*height-17
        const clearOfGuide=(i!==s.to||centered||Math.abs(a.scale-1)>.012) &&
          (y>(tall?145:190)||(!tall&&height>530&&Math.abs(x-width/2)>155))
        const visible=clearOfGuide && y>98 && y<height-(tall?278:133) &&
          (x<left||x>right||y<top||y>bottom) &&
          point.z<1 && point.z>0 && x>=42 && x<=width-42 &&
          !placed.some(p=>Math.abs(p.x-x)<91&&Math.abs(p.y-y)<35)
        pin.hidden=!visible
        if(visible){
          placed.push({x,y})
          pin.style.left=x+'px'
          pin.style.top=y+'px'
          pin.title='在星图中查看'+w.name+' · '+Math.round(distance)+' km'
        }
      }
    }
  }
  function reset(){
    a.manual=false
    a.look=0
    a.scale=1
  }
  function turn(dx,dy){
    if(!a.manual){a.manual=true;a.yaw=azimuth;a.elev=elevation}
    const sensitivity=clamp(4.1/width,.0022,.0064)/Math.sqrt(a.scale)
    a.yaw=angle(a.yaw-dx*sensitivity)
    a.elev=clamp(a.elev+dy*sensitivity,-1.22,1.22)
  }
  return {render,a,turn,reset,snap(){reset();room=0;snapNext=true}}
}
