import * as T from 'three'
import {glow,makeGlowMap} from './hull.mjs'
import {clamp,smooth,mix} from './voyage.mjs'

const nozzleShader=`
  varying vec2 vUv;
  uniform float t, power, charge, offset;
  void main() {
    vec2 p=vUv*2.-1.;
    float r=length(p);
    float a=atan(p.y,p.x);
    float line=1.-smoothstep(.008,.021,abs(r-.924));
    float cuts=step(.17,fract((a+3.141593)*5.72958));
    float teeth=smoothstep(.79,.81,r)*(1.-smoothstep(.87,.89,r))*cuts;
    float wave=.5+.5*sin(a*9.-t*1.85+offset+sin(a*3.+t)+r*12.);
    float shimmer=sin(r*37.-t*3.+wave*3.)*.065+wave*.09;
    vec3 hot=mix(vec3(.045,.36,.71),vec3(.84,.987,1.),.68+shimmer);
    vec3 edge=mix(vec3(.018,.19,.35),vec3(.047,.69,1.),power);
    vec3 core=mix(hot,edge,smoothstep(.06,.80,r+shimmer*.35-power*.22));
    core*=1.-smoothstep(.72,.805,r);
    float spin=.5+.5*cos(a*2.-t*2.4+offset);
    core+=vec3(.055,.25,.37)*(teeth*spin+line)*(.49+charge);
    core+=vec3(.25,.47,.84)*teeth*charge;
    gl_FragColor=vec4(core+vec3(.025,.065,.096),1.);
  }`

// Tapered shells. A plume is built in nozzle coordinates, with its axis
// matching the mesh. The faster central jet and outer turbulent falloff
// are separate translucent volumes, so an orbit view retains parallax.
function shellGeometry(inner) {
  const vertices=[],uv=[],indices=[]
  const sections=40, sides=36
  for(let j=0;j<=sections;j++){
    const q=j/sections
    const w=(inner?.46:.88)*(1+.13*Math.sin(12*q)*Math.exp(-2*q))*Math.pow(1-q,.63)
    for(let k=0;k<=sides;k++){
      const theta=k*Math.PI*2/sides
      vertices.push(q*(inner?.81:1),w*Math.cos(theta),w*Math.sin(theta))
      uv.push(q,k/sides)
      if(!j||!k)continue
      const d=j*(sides+1)+k
      indices.push(d-sides-2,d-1,d,d-sides-2,d,d-sides-1)
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geo.setIndex(indices)
  return geo
}
function gas(geo,values,inner) {
  const mat=new T.ShaderMaterial({
    uniforms:{...values,core:{value:inner?1:0}},
    vertexShader:`
      varying vec2 vUv;
      uniform float t,power,offset;
      void main(){
        vUv=uv;
        vec3 p=position;
        float a=uv.y*6.283185;
        float q=uv.x;
        float jitter=sin(q*28.-t*7.+cos(a*3.+t)+offset)*.032+sin(a*7.+offset+q*41.-t*6.2)*.02;
        p.yz*=1.+jitter*(q+.05);
        p.yz+=vec2(sin(q*13.-t*3.+offset),cos(q*7.-t*4.))*q*q*.046;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec2 vUv;
      uniform float t,power,offset,core;
      void main(){
        float q=vUv.x;
        float a=vUv.y*6.2831853;
        float turb=sin(a*4.+q*31.-t*6.+sin(3.*a-t)*1.7+offset);
        float rays=sin(a*15.+q*6.+turb*.41-t*1.1);
        float knots=pow(max(0.,cos(q*23.-.45+sin(t*4.+offset)*.07)),5.);
        vec3 outside=mix(vec3(.12,.81,1.),vec3(.095,.26,.98),smoothstep(.02,.57,q));
        vec3 inside=mix(vec3(.94,1.,1.),vec3(.07,.73,1.),smoothstep(.03,.66,q));
        float strength=mix(.31,.57,core)*(.44+power*.64)*(.74+.11*rays+.14*turb+.27*knots);
        gl_FragColor=vec4(mix(outside,inside,core),strength*pow(1.-q,1.48));
      }`,
    side:T.DoubleSide,forceSinglePass:true,depthWrite:false,transparent:true,blending:T.AdditiveBlending
  })
  return new T.Mesh(geo,mat)
}
export function addPropulsion(hull){
  const map=makeGlowMap(),outer=shellGeometry(false),inner=shellGeometry(true)
  const engines=[],beacons=[]
  for(const side of [-1,1]){
    for(const [z,y,r,delay] of [[92,30,19.6,.31],[72,-13,8.98,0],[114,-13,8.98,.14]]){
      const u={t:{value:0},power:{value:0},charge:{value:0},offset:{value:z*.671+side}}
      const core=new T.Mesh(new T.CircleGeometry(r,64),new T.ShaderMaterial({
        uniforms:u,
        vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader:nozzleShader
      }))
      core.rotation.y=Math.PI/2
      core.position.set(236.8,y,z*side)
      const plume=new T.Group()
      plume.position.set(237.3,y,z*side)
      plume.add(gas(outer,u,false),gas(inner,u,true))
      const halo=glow(hull,map,[241,y,z*side],r*5.6,0x339fff,.44)
      const flare=glow(hull,map,[241,y,z*side],r*2,0x71dfff,.39)
      hull.add(core,plume)
      engines.push({core,halo,flare,plume,u,r,side,delay})
    }
    for(const [x,y,z,size,c,phase] of [[91,47.15,92,10,0x9df9ff,.35],
      [180,20.2,151.7,12,side===1?0xff4433:0x50fac9,0],[-203,38,111.56,11,0xe2f3ff,.6],
      [116,3.4,151.7,8,0x88eaff,.72]]){
      const marker=glow(hull,map,[x,y,z*side],size,c,.78)
      beacons.push({marker,size,phase})
    }
  }
  return (s,t)=>{
    for(const {core,halo,flare,plume,u,r,side,delay} of engines){
      const d=s.heat>.93?1:smooth(delay,delay+.62,s.heat)
      const differential=1+.19*s.turn*side
      const power=clamp(s.power*differential*(.58+.42*d))
      const drift=.017*Math.sin(6.05*t+u.offset.value)+.009*Math.sin(11.17*t)
      u.t.value=t
      u.power.value=power
      u.charge.value=d
      core.position.x=236.7+1.3*d
      plume.scale.set((r>12?1:.82)*r*(.39+power*(2.15+6.8*s.drive))*(1+drift),r,r)
      halo.material.opacity=.15+.37*power+.085*d
      halo.scale.setScalar(r*(4.55+2.92*power))
      halo.position.x=240.8+Math.min(r,plume.scale.x*.135)
      flare.scale.set(r*(2.6+7.8*power),r*(.24+.26*power),1)
      flare.material.opacity=.12+.36*power
    }
    for(const {marker,size,phase} of beacons){
      const x=(t*.48+phase)%1
      const pulse=Math.exp(-((x-.16)**2)*890)+.74*Math.exp(-((x-.285)**2)*1160)
      marker.material.opacity=.17+.83*pulse
      marker.scale.setScalar(size*mix(.58,1.37,pulse))
    }
  }
}
