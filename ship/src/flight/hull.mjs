import * as T from 'three'
import {finishGLSL} from '../orbit-finish.mjs'
import {createFinishTexture} from '../orbit-texture.mjs'
import {planetaryLight} from './illumination.mjs'
import {worlds} from './voyage.mjs'

async function decode(url) {
  const response = await fetch(url, {signal:AbortSignal.timeout(120000)})
  if (!response.ok) throw Error('Flight model unavailable')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const buf = await new Response(stream).arrayBuffer()
  const [nv,ni]=new Uint32Array(buf,0,2)
  if (!nv || !ni || ni%3 || buf.byteLength !== 8+2*ni+13*nv) throw Error('Invalid flight model')
  const delta=new Int16Array(buf,8,ni)
  let last=0
  const mesh=new T.BufferGeometry()
  mesh.setIndex(new T.BufferAttribute(Uint32Array.from(delta,d=>last+=d),1))
  const begin=8+ni*2
  const pos=Float32Array.from(new Int16Array(buf,begin,nv*3),v=>v/80)
  mesh.setAttribute('position',new T.BufferAttribute(pos,3))
  mesh.setAttribute('normal',new T.BufferAttribute(new Int8Array(buf,begin+nv*6,nv*3),3,true))
  mesh.setAttribute('paint',new T.BufferAttribute(new Uint8Array(buf,begin+nv*9,nv*4),4,true))
  return mesh
}

// A cached ship-space shadow pass supplies stable detail on the moving hull.
function sunlight(renderer,geometry) {
  const camera=new T.OrthographicCamera(-346,346,346,-346,2,1450)
  camera.position.set(-.36,.76,.65).setLength(720)
  camera.lookAt(0,0,0)
  const world=new T.Scene()
  const material=new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false})
  world.add(new T.Mesh(geometry,material))
  const rt=new T.WebGLRenderTarget(1536,1536,{depthTexture:new T.DepthTexture(1536,1536)})
  renderer.setRenderTarget(rt)
  renderer.render(world,camera)
  renderer.setRenderTarget(null)
  material.dispose()
  return {depth:{value:rt.depthTexture},sunVP:{value:new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)},
    sun:{value:camera.position.clone().normalize()}}
}

export function makeGlowMap() {
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=128
  const ctx=canvas.getContext('2d')
  const grad=ctx.createRadialGradient(64,64,0,64,64,64)
  for(const [offset,alpha] of [[0,1],[.12,.76],[.25,.34],[.44,.13],[.69,.04],[1,0]])
    grad.addColorStop(offset,'rgba(255,255,255,'+alpha+')')
  ctx.fillStyle=grad
  ctx.fillRect(0,0,128,128)
  return new T.CanvasTexture(canvas)
}
export function glow(parent,map,position,size,color,opacity=.7) {
  const light=new T.Sprite(new T.SpriteMaterial({map,color,depthWrite:false,opacity,blending:T.AdditiveBlending}))
  parent.add(light)
  light.scale.set(size,size,1)
  light.position.set(...position)
  return light
}
export async function flagship(renderer){
  const [geo,armor]=await Promise.all([
    decode(document.body.dataset.hull),
    new T.TextureLoader().loadAsync(document.body.dataset.plating)
  ])
  armor.wrapS=armor.wrapT=T.RepeatWrapping
  armor.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy())
  const lighting=planetaryLight()
  const controls={panels:{value:armor},orbitFinish:{value:createFinishTexture()},
    ...lighting.uniforms,...sunlight(renderer,geo),
    tick:{value:0}, flight:{value:new T.Vector4()},
    localEye:{value:new T.Vector3()},lamp:{value:0}}
  const material=new T.ShaderMaterial({
    uniforms:controls,
    side:T.DoubleSide,
    vertexShader:`
      attribute vec4 paint;
      varying vec4 pigment;
      varying vec3 point, n;
      void main(){
        n=normal; point=position; pigment=paint;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform sampler2D panels, depth;
      uniform mat4 sunVP;
      uniform vec3 sun;
      uniform vec3 localEye, stellar;
      uniform vec3 planetDir[${worlds.length}], planetColor[${worlds.length}];
      uniform float tick, lamp;
      uniform vec4 flight;
      varying vec3 point, n;
      varying vec4 pigment;
      ${finishGLSL}
      float shade(vec3 N){
        vec4 q=sunVP*vec4(point+N*.39,1.);
        vec3 s=q.xyz*.5+.5;
        float vis=0.;
        for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
          vis+=step(s.z-.00032,texture2D(depth,s.xy+vec2(float(i),float(j))*.00056).r);
        }
        return vis/9.;
      }
      void main() {
        vec3 N=normalize(n);
        vec3 V=normalize(localEye-point);
        if(dot(N,V)<0.)N=-N;
        vec3 base=pigment.rgb*pigment.rgb;
        vec3 p=point/67.;
        vec3 w=pow(abs(N),vec3(6.));
        w/=max(.001,dot(w,vec3(1.)));
        float mask=dot(w,vec3(texture2D(panels,p.zy).r,texture2D(panels,p.xz).r,texture2D(panels,p.xy).r));
        vec3 wear=finishSample(point*.01,w);
        // Additional plates already have seams and bevels, unlike the base hull.
        float panel=mix(mask,.6,step(.05,pigment.a));
        float finish=(.36+.96*panel)*finishTone(wear);
        float matte=pigment.a<.14?.46:(pigment.a<.21?.37:.57);
        float rough=finishRoughness(wear,matte+.32*(panel-.6));
        float lit=shade(N);
        float diffuse=max(0.,dot(N,sun));
        float spec=pow(max(dot(N,normalize(V+stellar)),0.),mix(116.,12.,rough));
        float rim=pow(1.-max(dot(N,V),0.),3.6);
        vec3 ambient=vec3(.115,.17,.255)+max(N.y,0.)*vec3(.13,.15,.18);
        vec3 bounce=vec3(0.), reflected=vec3(0.);
        for(int i=0;i<${worlds.length};i++){
          float facing=max(0.,dot(N,planetDir[i]));
          bounce+=planetColor[i]*(.05+.92*facing);
          float shine=max(0.,dot(reflect(-V,N),planetDir[i]));
          reflected+=planetColor[i]*pow(shine,5.)*(.065+.35*rim);
        }
        float daylight=max(0.,dot(N,stellar));
        vec3 gold=vec3(1.,.78,.53);
        vec3 col=base*finish*(ambient+bounce+vec3(1.45,1.67,1.94)*diffuse*lit+gold*daylight*.88);
        col+=gold*(spec*finish*.64+rim*daylight*.52)+reflected;
        col+=vec3(.082,.14,.22)*rim*(.35+.65*lit);
        // Windows are shaded directly on the original recessed strips.
        // Flight channels are thrust, ignition, cruise and braking.
        float feed=smoothstep(.02,.38,flight.y-.48*clamp((point.x+235.)/470.,0.,1.));
        vec3 warm=mix(vec3(1.,.63,.27),vec3(.38,.87,1.),feed);
        vec3 signal=mix(warm,vec3(1.,.42,.11),flight.w);
        if(pigment.a>.8)col=vec3(.17,.72,1.2)*(.68+feed*.72)+.26*base;
        else if(pigment.a>.3)col=signal*(.8+feed*.76);
        if(abs(point.z)>151.42 && abs(point.z)<151.82 && point.x>80. && point.x<183. && abs(N.z)>.89){
          float h=min(abs(point.y+12.8),min(abs(point.y-3.2),abs(point.y-20.2)));
          float x=mod(point.x-80.,27.);
          float stripe=(1.-smoothstep(.26,1.,abs(h-.66)))*step(.65,x)*step(x,21.3);
          float pane=(1.-smoothstep(.22,.49,abs(fract(x/2.74)-.5)));
          float seed=fract(sin(floor(point.x/2.74)*78.11+floor(point.y/5.)*5.37)*124.47);
          float wave=1.-smoothstep(.0,.22,abs(fract((point.x-80.)/108.-tick*.44)-.5));
          col+=stripe*mix(.27,1.,step(.24,seed))*pane*(.76+feed*.65+wave*flight.y)*signal;
        }
        // Recesses within the 50 x 28 chamfered centre plate between the banks.
        if(point.x>234.92 && abs(point.z)<25.1 && abs(point.y+2.)<14.1){
          vec2 a=abs(vec2(point.z,point.y+2.));
          float border=min(min(23.2-a.x,12.45-a.y),30.3-a.x-a.y);
          float inset=smoothstep(-.32,.35,border);
          col*=1.-.83*inset+.53*smoothstep(.91,1.46,border);
          float grille=(1.-smoothstep(6.7,7.3,a.y))*smoothstep(3.3,4.1,a.x)*(1.-smoothstep(16.5,17.2,a.x));
          float slats=smoothstep(-.36,.63,cos((a.y+.15)*2.89));
          col*=1.-grille*(.94-.66*slats);
          float lights=(1.-smoothstep(.39,.93,abs(a.y-9.1)))*(1.-smoothstep(14.,15.,a.x));
          float segments=1.-smoothstep(1.53,2.17,abs(mod(a.x,5.)-2.5));
          col+=lights*segments*signal*(.28+.82*feed+1.19*flight.w);
          col+=vec3(.045,.114,.154)*grille*flight.y*(1.-slats);
        }
        // Coloured bounce from both banks on the surrounding aft armour.
        vec3 rel=vec3(point.xy,abs(point.z))-vec3(239.,30.,92.);
        float light=exp(-length(rel)*.036)+.8*exp(-length(rel+vec3(0.,43.,0.))*.036);
        col+=vec3(.016,.42,1.)*light*(.075+flight.x*.96)*(.34+max(N.x,0.));
        float transit=exp(-abs(point.x-(-270.+555.*fract(tick*.31)))*.043);
        col+=(vec3(.024,.077,.15)*flight.y*transit+vec3(.039,.09,.16)*flight.z)*max(.1,rim);
        col+=lamp*base*vec3(.38,.5,.63);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`
  })
  const group=new T.Group()
  group.add(new T.Mesh(geo,material))
  geo.computeBoundingBox()
  return {group,controls,lighting,bounds:geo.boundingBox}
}
