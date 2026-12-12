import * as T from 'three'
import {worlds} from './voyage.mjs'
import {starDirection} from './illumination.mjs'

function randomSource(){
  let seed=27209
  return ()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
}
const rand=randomSource()

// Bake a continuous 3D noise field once into equirectangular surface channels.
// A coordinate on the sphere always samples the same volume, including at the seam.
const bakeShader=`
  precision highp sampler3D;
  uniform sampler3D field;
  uniform int body;
  varying vec2 vUv;
  float n(vec3 p){return texture(field,p/64.).r;}
  float fbm(vec3 p){
    float acc=0.,amp=.535;
    for(int i=0;i<8;i++){acc+=n(p)*amp; p=2.067*p.yzx+vec3(8.12,13.64,29.13);amp*=.47;}
    return acc;
  }
  float turbulence(vec3 p){
    float acc=0.,amp=.51;
    for(int i=0;i<6;i++){acc+=abs(2.*n(p)-1.)*amp;p=p.yzx*2.24+vec3(26.,13.,8.);amp*=.49;}
    return acc;
  }
  // Random impact bowls in a volume. Only caps intersecting the moon are visible.
  float crater(vec3 p){
    vec3 cell=floor(p)+.5;
    vec3 center=.33+.34*vec3(n(cell),n(cell+17.),n(cell+34.));
    float d=length(fract(p)-center)/(.145+.127*n(cell+9.));
    return .54*exp(-pow(abs(d-.87)*6.,2.))-.82*(1.-smoothstep(.26,.87,d));
  }
  vec3 curl(vec3 p,vec3 axis,float r,float power){
    float a=power*exp(-pow(length(p-axis)/r,2.));
    return p*cos(a)+cross(axis,p)*sin(a)+axis*dot(axis,p)*(1.-cos(a));
  }
  void main(){
    float u=vUv.x*6.283185,v=(vUv.y-.5)*3.141593;
    vec3 p=vec3(-cos(u)*cos(v),sin(v),sin(u)*cos(v));
    vec3 q=p+vec3(2.37,1.78,3.15);
    if(body==0){
      float mass=fbm(q*3.6+.55*fbm(p*11.));
      float relief=turbulence(q*19.);
      vec3 flow=curl(p,normalize(vec3(.56,.83,.17)),.25,3.4);
      flow=curl(flow,normalize(vec3(-.3,.85,.39)),.28,-3.2);
      flow=curl(flow,normalize(vec3(.55,.45,-.67)),.27,4.);
      flow=curl(flow,normalize(vec3(-.81,-.25,-.58)),.29,-3.8);
      flow.xz+=vec2(.34,.05)*sin(flow.y*4.);
      vec3 shear=flow*7.3+fbm(flow*12.)*.86;
      float cover=fbm(shear*1.52);
      float detail=fbm(shear*vec3(9.,18.,9.));
      float wisps=turbulence(flow*67.+shear*5.);
      float clouds=cover*.82+detail*.42+wisps*.26-.221;
      // Sparse lights trace the coast. Bake them with the terrain, so they
      // follow the rotating body and are attenuated under cloud cover.
      float coast=smoothstep(.528,.568,mass)*(1.-smoothstep(.604,.667,mass));
      float town=smoothstep(.49,.73,fbm(q*21.7+.65*relief));
      float windows=smoothstep(.54,.825,n(p*233.+2.37));
      float lights=coast*town*(.061+.939*windows);
      gl_FragColor=vec4(mass,clouds,relief,lights);
    }else if(body==1){
      vec3 flow=curl(p,normalize(vec3(-.21,-.29,.93)),.23,2.75);
      flow=curl(flow,normalize(vec3(.5,.26,-.81)),.21,-3.);
      float storm=fbm(flow*vec3(16.,31.,16.));
      float lat=flow.y+.061*(storm-.5)+.014*fbm(flow*74.);
      float band=n(vec3(lat*19.,14.,16.))*.52+n(vec3(lat*59.,7.,3.))*.31+n(vec3(lat*171.,27.,1.))*.17;
      float stripe=.5+.5*sin(lat*74.+2.9*sin(lat*12.));
      float grain=turbulence(flow*vec3(24.,145.,24.));
      gl_FragColor=vec4(band,storm,stripe,grain);
    }else if(body==2){
      float mountains=fbm(q*6.+.44*fbm(p*9.));
      float valleys=turbulence(p*14.+.46*mountains);
      float ice=fbm(p*67.+valleys);
      float vein=abs(fbm(q*9.+mountains*.45)-.49);
      float relief=crater(q*5.4)+.63*crater(p*12.8+7.)+.32*crater(q*31.);
      gl_FragColor=vec4(mountains,.39+.33*valleys+.34*relief,ice,1.-smoothstep(.001,.016,vein));
    }else{
      // Interstellar dust lanes. This is a fixed celestial sphere.
      float plane=dot(p,normalize(vec3(-.47,.91,.14)));
      float clusters=fbm(p*3.);
      float detail=fbm(p*21.+clusters*3.);
      float fine=turbulence(q*62.);
      float gas=exp(-abs(plane+.19*(clusters-.5))*5.);
      float remote=exp(-abs(plane)*1.42);
      float knots=smoothstep(.295,.81,.38*clusters+.58*detail+.31*fine);
      float lane=smoothstep(.041,.14,abs(plane-.072-.29*(clusters-.5)-.17*(detail-.5)));
      vec3 dust=mix(vec3(.048,.133,.26),vec3(.335,.226,.211),smoothstep(.46,.66,clusters));
      vec3 col=vec3(.004,.011,.029)+vec3(.025,.05,.086)*remote*clusters;
      col+=dust*gas*knots*knots*mix(.21,1.,lane);
      col+=vec3(.06,.078,.098)*gas*pow(max(0.,detail-.28),1.45)*lane;
      gl_FragColor=vec4(col,1.);
    }
  }`
function bake(renderer){
  const bytes=Uint8Array.from({length:64**3},()=>Math.floor(rand()*256))
  const field=new T.Data3DTexture(bytes,64,64,64)
  field.format=T.RedFormat
  field.minFilter=field.magFilter=T.LinearFilter
  field.wrapS=field.wrapT=field.wrapR=T.RepeatWrapping
  field.needsUpdate=true
  const scene=new T.Scene(),cam=new T.OrthographicCamera(-1,1,1,-1,0,2)
  const shader=new T.ShaderMaterial({
    uniforms:{field:{value:field},body:{value:0}},
    vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:bakeShader
  })
  const quad=new T.PlaneGeometry(2,2)
  scene.add(new T.Mesh(quad,shader))
  const maps=[]
  for(let id=0;id<4;id++){
    const dim=renderer.domElement.clientWidth<800?1024:2048
    const rt=new T.WebGLRenderTarget(dim,dim/2,{depthBuffer:false,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,wrapS:T.RepeatWrapping})
    renderer.setRenderTarget(rt)
    shader.uniforms.body.value=id
    shader.uniformsNeedUpdate=true
    renderer.render(scene,cam)
    maps.push(rt.texture)
  }
  renderer.setRenderTarget(null)
  field.dispose();quad.dispose();shader.dispose()
  return maps
}

const ballVertex=`
  varying vec3 N,eye;
  varying vec2 chart;
  void main(){
    vec4 pos=modelMatrix*vec4(position,1.);
    N=normalize(mat3(modelMatrix)*normal);
    eye=cameraPosition-pos.xyz;
    chart=uv;
    gl_Position=projectionMatrix*viewMatrix*pos;
  }`
const ballFragment=`
  uniform sampler2D surface;
  uniform int kind;
  uniform vec3 sun,air,axis;
  varying vec3 N,eye;
  varying vec2 chart;
  void main(){
    vec3 n=normalize(N),v=normalize(eye);
    float nl=dot(n,sun), nv=clamp(dot(n,v),0.,1.);
    float day=smoothstep(-.115,.14,nl);
    float illumination=pow(max(.0,nl),.68);
    vec4 tex=texture2D(surface,chart);
    vec3 rock;
    float clouds=0.,spec=0.;
    if(kind==0){
      float land=smoothstep(.556,.595,tex.r+.039*tex.b);
      float polar=smoothstep(.85,.994,abs(chart.y-.5)*2.+tex.b*.093);
      float foam=smoothstep(.49,.591,tex.r)*.45;
      vec3 ocean=mix(vec3(.018,.11,.238),vec3(.083,.428,.57),foam);
      vec3 ground=mix(vec3(.078,.22,.232),vec3(.46,.42,.31),tex.b);
      rock=mix(mix(ocean,ground,land),vec3(.78,.87,.95),polar);
      clouds=smoothstep(.446,.704,tex.g);
      float offsetCloud=texture2D(surface,chart+vec2(.0008,-.0012)).g;
      float height=clamp((tex.g-offsetCloud)*3.,-.28,.32);
      float wisp=clamp(.42+.69*tex.b,.4,.92);
      vec3 steam=vec3(.91,.965,1.)*(.68+.4*wisp+height);
      rock=mix(rock*(1.-smoothstep(.5,.66,offsetCloud)*.62),steam,clouds);
      float reflected=max(0.,dot(reflect(-sun,n),v));
      spec=(pow(reflected,65.)*.68+pow(reflected,290.)*.62)*(1.-land)*(1.-clouds);
    }else if(kind==1){
      float stripe=tex.r*.93+tex.g*.26+.16*tex.b+.17*tex.a-.217;
      rock=mix(vec3(.36,.128,.064),vec3(.93,.59,.32),smoothstep(.21,.72,stripe));
      rock=mix(rock,vec3(1.,.891,.69),smoothstep(.515,.8,stripe));
      rock*=.82+.37*tex.g+.05*sin(tex.r*60.);
      float h=-dot(axis,n)/dot(axis,sun);
      float rr=length(n+sun*h);
      if(h>0. && rr>1.24 && rr<2.16)rock*=.44+.16*sin(rr*63.);
    }else{
      float peaks=smoothstep(.245,.836,tex.r+.43*tex.g-.186);
      rock=mix(vec3(.208,.262,.44),vec3(.86,.925,.965),peaks);
      rock=mix(rock,vec3(.19,.30,.59),tex.a*.41);
      vec2 stepUV=vec2(.00081,.00195);
      float slope=texture2D(surface,chart-stepUV).g-texture2D(surface,chart+stepUV).g;
      rock*=clamp(.47+tex.b*.45+tex.g*.57+2.91*slope,.4,1.44);
    }
    float rim=1.-nv;
    float ambient=kind==0?.115:.094;
    vec3 lit=rock*(ambient+.37*day+.67*illumination);
    if(kind==0){
      float night=1.-smoothstep(-.41,-.025,nl);
      lit+=vec3(1.,.685,.314)*tex.a*night*(1.-.92*clouds)*1.31;
    }
    lit+=vec3(1.,.815,.61)*spec;
    vec3 column=air*(.055+pow(rim,2.8)*.52+pow(rim,12.)*.73+pow(rim,26.)*.38);
    lit+=column*(.12+.94*day)*(.82+.18*illumination);
    lit+=pow(rim,31.)*vec3(.64,.9,1.)*day;
    gl_FragColor=vec4(lit,1.);
  }`

function ringBand(planet,axis,sun,world) {
  const rings=new T.Mesh(new T.RingGeometry(world.rings.inner,world.rings.outer,384),new T.ShaderMaterial({
    transparent:true,side:T.DoubleSide,depthWrite:false,
    uniforms:{sun:{value:sun}},
    vertexShader:`varying vec3 plane;void main(){plane=mat3(modelMatrix)*position/length(modelMatrix[0].xyz);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`
      uniform vec3 sun;
      varying vec3 plane;
      void main(){
        vec3 pos=plane;
        float r=length(pos);
        float footprint=fwidth(r);
        float density=smoothstep(1.24,1.49,r)*(1.-smoothstep(2.08,2.16,r));
        density*=.94-.68*(1.-smoothstep(.012,.03+footprint,abs(r-1.858)))*(1.-smoothstep(.018,.072,footprint));
        density*=1.-.62*(1.-smoothstep(.002,.012,abs(r-1.61)))*(1.-smoothstep(.005,.021,footprint));
        float stripe=.55+.095*sin(27.*r)
          +.10*sin(93.*r)*(1.-smoothstep(1.,3.,93.*footprint))
          +.13*sin(185.*r)*(1.-smoothstep(1.,3.,185.*footprint))
          +.075*sin(641.*r)*(1.-smoothstep(1.,3.,641.*footprint))
          +.04*sin(1579.*r)*(1.-smoothstep(1.,3.,1579.*footprint));
        float behind=dot(pos,sun);
        float visibility=behind<0.?smoothstep(.95,1.03,length(pos-behind*sun)):1.;
        vec3 col=mix(vec3(.58,.31,.19),vec3(1.,.879,.717),stripe);
        gl_FragColor=vec4(col*(.17+.86*visibility),density*(.39+stripe*.58));
      }`
  }))
  rings.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),axis)
  rings.renderOrder=1
  planet.add(rings)
}

function stars(){
  const pos=[],sizes=[],colors=[]
  for(let i=0;i<12300;i++){
    const a=rand()*Math.PI*2,h=rand()*2-1,r=Math.sqrt(1-h*h)
    pos.push(r*Math.cos(a),h,r*Math.sin(a))
    const bright=rand()**7, warm=rand()>.78
    const k=.13+rand()*.33+bright*.44
    colors.push((warm?1:.71)*k,(warm?.85:.86)*k,(warm?.68:1)*k)
    sizes.push(1.09+bright*1.59+(i%117===0?4:0))
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('size',new T.Float32BufferAttribute(sizes,1))
  g.setAttribute('rgb',new T.Float32BufferAttribute(colors,3))
  const result=new T.Points(g,new T.ShaderMaterial({
    transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:`attribute float size;attribute vec3 rgb;varying vec3 v;
      void main(){v=rgb;gl_PointSize=size;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 v;void main(){float d=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(v,exp(-d*d*3.));}`
  }))
  result.scale.setScalar(195000)
  return result
}

export function makeSystem(renderer,scene){
  const charts=bake(renderer)
  const sky=new T.Mesh(new T.SphereGeometry(220000,64,48),new T.ShaderMaterial({
    depthWrite:false,side:T.BackSide,uniforms:{gas:{value:charts[3]}},
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform sampler2D gas;varying vec2 v;void main(){gl_FragColor=texture2D(gas,v);}`
  }))
  sky.renderOrder=-4
  const background=stars()
  scene.add(sky,background)
  const space=new T.Group()
  const globe=new T.SphereGeometry(1,192,128)
  const bodies=worlds.map((w,i)=>{
    const g=new T.Group()
    g.scale.setScalar(w.radius)
    g.position.fromArray(w.center)
    const sun=starDirection
    const axis=new T.Vector3(...(w.rings?.axis||[0,1,0])).normalize()
    const tint=[0x53b6ff,0xffb470,0x9b9dff][i]
    const air=new T.Color(tint).convertLinearToSRGB()
    const uniforms={surface:{value:charts[i]},kind:{value:i},air:{value:air},sun:{value:sun},axis:{value:axis}}
    const ball=new T.Mesh(globe,new T.ShaderMaterial({uniforms,vertexShader:ballVertex,fragmentShader:ballFragment}))
    if(i===1){
      ball.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),axis)
      ringBand(g,axis,sun,w)
    }else ball.rotation.z=i?.24:-.49
    const atmosphere=new T.Mesh(globe,new T.ShaderMaterial({
      uniforms,side:T.BackSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      vertexShader:ballVertex,fragmentShader:`
        uniform vec3 air,sun;
        varying vec3 N,eye;
        void main(){
          vec3 n=normalize(N);
          float horizon=abs(dot(n,normalize(eye)));
          float edge=min(1.,pow(horizon*2.62,4.));
          float facing=smoothstep(-.45,.43,dot(n,sun));
          gl_FragColor=vec4(air,edge*(.1+facing*.83));
        }`
    }))
    atmosphere.scale.setScalar(i===0?1.068:1.046)
    g.add(ball,atmosphere)
    space.add(g)
    return {ball,base:ball.quaternion.clone()}
  })
  scene.add(space)
  const up=new T.Vector3(0,1,0),spin=new T.Quaternion()
  return (s,camera,t)=>{
    space.position.fromArray(s.position).negate()
    sky.position.copy(camera.position)
    background.position.copy(camera.position)
    for(let i=0;i<3;i++)bodies[i].ball.quaternion.copy(bodies[i].base).multiply(spin.setFromAxisAngle(up,t*(i===1?.003:.0019)))
  }
}
