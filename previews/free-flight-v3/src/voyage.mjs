// One coordinate system for all legs. Distances between worlds are compressed
// for a short flight, not an astronomical scale model.
export const worlds=[
  {name:'蓝汐',type:'海洋行星',code:'01',center:[-520,-10150,-6810],radius:9550,color:'#81dbff'},
  {name:'琥珀环',type:'环状气态行星',code:'02',center:[0,16250,-92000],radius:6670,color:'#ffd19b',
    rings:{axis:[-.36,.825,.436],inner:1.23,outer:2.19}},
  {name:'霜岚',type:'冰封卫星',code:'03',center:[68900,2500,-42100],radius:4930,color:'#c5cbff'}
]
export const cabins=[
  {name:'档案室',desc:'阅读博客与建站记录',path:'/blog/',point:[-84,21,38.5]},
  {name:'舰桥',desc:'关于 kuhai 和这个网站',path:'/blog/about/',point:[-202,43,0]},
  {name:'旅行舱',desc:'旅行手记 · 诸暨珍珠',path:'/travel/zhuji-pearls/',point:[125,19,152]}
]
export const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x))
export const mix=(a,b,f)=>a+(b-a)*f
export const ease=(a,b,rate,dt)=>mix(a,b,1-Math.exp(-rate*dt))
export const smooth=(a,b,v)=>{const u=clamp((v-a)/(b-a));return u*u*(3-2*u)}
export const angle=a=>Math.atan2(Math.sin(a),Math.cos(a))
const sub=(a,b)=>a.map((x,i)=>x-b[i])
const plus=(a,b,k)=>a.map((x,i)=>x+b[i]*k)
const length=v=>Math.hypot(...v)
const unit=v=>{const d=length(v)||1;return v.map(x=>x/d)}
const dot=(a,b)=>a.reduce((total,v,i)=>total+v*b[i],0)
const ringedWorld=worlds.find(w=>w.rings)
const normal=unit(ringedWorld.rings.axis)
// Minimum distance to the finite annulus, including its inner hole and outer edge.
export function ringDistance(position){
  const {center,radius,rings}=ringedWorld
  const r=sub(position,center),height=dot(r,normal)
  const planar=Math.sqrt(Math.max(0,dot(r,r)-height*height))
  const edge=Math.max(0,rings.inner*radius-planar,planar-rings.outer*radius)
  return Math.hypot(edge,height)
}
export const yaw=v=>Math.atan2(v[0],-v[2])
const elevation=v=>Math.atan2(v[1],Math.hypot(v[0],v[2]))
export const distance=(a,b)=>length(sub(a,b))
const lerp=(a,b,t)=>plus(a,sub(b,a),t)
export const direction=(h,p=0)=>[Math.sin(h)*Math.cos(p),Math.sin(p),-Math.cos(h)*Math.cos(p)]
export const compass=h=>String((Math.round(angle(h)*180/Math.PI)+360)%360).padStart(3,'0')+'°'
export const speedLimit=8250
export const boundary=[22600,0,-46100]
export const extent=139000
// The protective sphere encloses the entire ring system, including the camera.
export const shield=w=>w.radius*(w.rings?.outer??1)+2110
export const orbitRadius=w=>Math.max(shield(w)+1240,w.radius*1.55)
export const orbitPoint=(w,theta)=>plus(w.center,[Math.cos(theta),0,Math.sin(theta)],orbitRadius(w))
const orbitRate=.052
export function initial(){
  return {at:0,to:1,visited:1,position:[0,0,0],heading:-.296,pitch:0,bank:0,
    mode:'ready',leg:null,paused:false,rate:0,steer:0,turn:0,speed:0,power:.075,
    heat:0,drive:0,progress:0,cruise:0,braking:0,boost:0,throttle:0,
    lift:0,orbitAngle:0,orbitTime:0,orbitTravel:0,notice:'',savedThrottle:0,capture:false}
}
export const inOrbit=s=>s.mode==='ready'||s.mode==='orbit'
export function nearest(s){
  let id=0,range=Infinity
  worlds.forEach((w,i)=>{
    const d=distance(s.position,w.center)-w.radius
    if(d<range){range=d;id=i}
  })
  return {id,range}
}
function safePosition(point,extra=0){
  let p=point
  for(const w of worlds){
    const r=shield(w)+extra
    const d=distance(p,w.center)
    if(d<r)p=plus(w.center,d>1e-6?unit(sub(p,w.center)):[0,1,0],r)
  }
  return p
}

// A guide leg can begin on the far side of any planet. Split a straight
// crossing into tangent, circular bypass and tangent before the final turn.
function detour(start,end,skip){
  const points=[start,end]
  for(const w of worlds){
    if(w===skip)continue
    const r=shield(w)+120
    for(let j=0;j<points.length-1;j++){
      const a=sub(points[j],w.center), b=sub(points[j+1],w.center)
      const na=unit(a),nb=unit(b),cos=clamp(dot(na,nb),-1,1)
      const total=Math.acos(cos)
      const enter=Math.acos(clamp(r/length(a)))
      const leave=total-Math.acos(clamp(r/length(b)))
      if(leave-enter<.0001)continue
      const span=plus(nb,na,-cos)
      const ortho=length(span)>.00001?unit(span):Math.abs(na[1])<.95?unit([-na[2],0,na[0]]):unit([0,na[2],-na[1]])
      const count=Math.max(2,Math.ceil((leave-enter)/.055))
      const arc=[]
      for(let k=0;k<=count;k++){
        const phi=mix(enter,leave,k/count)
        arc.push(plus(plus(w.center,na,r*Math.cos(phi)),ortho,r*Math.sin(phi)))
      }
      points.splice(j+1,0,...arc)
      j+=arc.length
    }
  }
  return points
}
function cubic(a,b,c,d,u){
  const q=1-u
  return a.map((v,i)=>q*q*q*v+3*q*q*u*b[i]+3*q*u*u*c[i]+u*u*u*d[i])
}
export function plan(s,to,joining=false){
  const w=worlds[to]
  if(!w || (inOrbit(s)&&to===s.at))return null
  const start=s.position.slice(), diff=sub(start,w.center)
  const rad=orbitRadius(w),flat=Math.hypot(diff[0],diff[2])
  const initialAngle=flat<1?s.heading:Math.atan2(diff[2],diff[0])
  // The final control point lies on the orbital tangent. Speed and heading
  // match the orbit on arrival, so there is no stop at the end of a leg.
  const approachTurn=joining?1.02:Math.max(.79,Math.acos(clamp(rad/Math.max(1,flat))))
  const theta=initialAngle-approachTurn
  const end=orbitPoint(w,theta)
  const back=joining?rad*.48:Math.min(rad*1.35,Math.max(rad*.48,flat*.31))
  const finalControl=plus(end,direction(theta),-back)
  const nodes=detour(start,finalControl,w)
  nodes.pop()
  const p0=nodes.at(-1)
  const p1=joining?plus(start,direction(s.heading,s.pitch),clamp((length(diff)-rad)*.52,rad*.08,rad*.55)):lerp(p0,finalControl,.43)
  if(!joining&&flat<rad*1.46){
    const push=(1-smooth(rad*.68,rad*1.46,flat))*rad
    p1[0]+=push*Math.cos(initialAngle)
    p1[2]+=push*Math.sin(initialAngle)
  }
  for(let i=1;i<=140;i++)nodes.push(cubic(p0,p1,finalControl,end,i/140))
  const points=[start],lengths=[0]
  let dist=0
  for(let j=1;j<nodes.length;j++){
    const a=nodes[j-1],b=nodes[j]
    const steps=Math.max(1,Math.ceil(distance(a,b)/570))
    for(let i=1;i<=steps;i++){
      const p=safePosition(lerp(a,b,i/steps))
      const d=distance(p,points.at(-1))
      if(d<1e-6)continue
      dist+=d;points.push(p);lengths.push(dist)
    }
  }
  const route={points,lengths,dist,start,end,theta,to}
  const first=sub(sample(route,Math.min(1400,dist*.09)),start)
  route.heading=yaw(first)
  route.pitch=clamp(elevation(first),-1.15,1.15)
  route.align=1.36+Math.abs(angle(route.heading-s.heading))*.89
  route.span=clamp(6.5+dist/7780,7,32)
  if(joining){
    // Manual targeting only. Begin at the current velocity and tangent.
    route.joining=true
    route.heading=s.heading
    route.pitch=s.pitch
    route.align=0
    route.span=clamp(dist/(.57*s.speed+.43*rad*orbitRate),2.65,9)
    route.startRate=clamp(s.speed*route.span/dist,.02,2.25)
  }
  route.duration=route.align+route.span
  route.endRate=rad*orbitRate*route.span/dist
  return route
}
export function sample(route,meters){
  const {points,lengths,dist}=route
  const d=clamp(meters,0,dist)
  let lo=0,hi=points.length-1
  while(lo+1<hi){
    const mid=(lo+hi)>>1
    if(lengths[mid]<d)lo=mid
    else hi=mid
  }
  return safePosition(lerp(points[lo],points[hi],(d-lengths[lo])/(lengths[hi]-lengths[lo])))
}
export function launch(s,to=s.to,route=plan(s,to)){
  if(!route||route.to!==to)return false
  const source=inOrbit(s)?worlds[s.at].name:'当前位置'
  s.leg={...route,time:0,h0:s.heading,p0:s.pitch,source,depart:s.mode}
  Object.assign(s,{mode:'auto',to,paused:false,progress:0,rate:1,steer:0,lift:0,notice:'',orbitTravel:0,capture:false})
  return true
}
function enterOrbit(s,to,theta){
  const w=worlds[to]
  Object.assign(s,{at:to,to:(to+1)%worlds.length,mode:'orbit',leg:null,progress:1,paused:false,rate:1,capture:false,
    orbitAngle:angle(theta),orbitTime:0,orbitTravel:0,speed:orbitRadius(w)*orbitRate,
    steer:0,lift:0,turn:0,boost:0,heading:angle(theta),pitch:0,position:orbitPoint(w,theta),notice:''})
  s.visited|=1<<to
}
export function jump(s,to=s.to,route=s.leg?.to===to?s.leg:plan(s,to)){
  if(!route||route.to!==to)return false
  enterOrbit(s,to,route.theta)
  Object.assign(s,{power:.24,drive:.22,heat:.29,cruise:0,braking:0,bank:-.06})
  return true
}
export function flyFree(s){
  if(s.mode==='free')return
  const speed=s.mode==='ready'?0:Math.min(speedLimit,s.speed)
  Object.assign(s,{mode:'free',leg:null,speed,paused:false,rate:1,steer:0,lift:0,turn:0,boost:0,capture:false,
    throttle:speed,savedThrottle:0,notice:'',progress:0})
}
export function toggle(s){
  if(s.mode==='ready'){launch(s);return}
  if(s.mode==='free'){
    if(s.throttle>1){
      s.savedThrottle=s.throttle;s.throttle=0;s.paused=true
    }else{
      s.throttle=s.savedThrottle||2350;s.paused=false
    }
  }else s.paused=!s.paused
}
export function phase(s){
  if(s.mode==='ready')return '轨道待命'
  if(s.mode==='free')return s.notice||(s.speed<10?'自由悬停':s.boost>.4?'加力飞行':'自由航行')
  if(s.paused)return s.rate>.06?'减速中':'已悬停'
  if(s.mode==='orbit')return s.boost>.4?'加速环绕':'环绕飞行'
  const p=s.leg
  if(p.joining)return '引导入轨'
  if(p.time<p.align)return p.time<.94?'引擎点火':'调整航向'
  const u=(p.time-p.align)/p.span
  if(u<.27)return '加速离轨'
  if(u<.68)return s.boost>.4?'加力巡航':'星际巡航'
  if(u<.91)return '减速进近'
  return '切入轨道'
}
function engine(s,dt,power,heat,drive,cruise,brake){
  s.power=ease(s.power,clamp(power,.075,1),4.2,dt)
  s.heat=ease(s.heat,heat,4.6,dt)
  s.drive=ease(s.drive,drive,3.6,dt)
  s.cruise=ease(s.cruise,cruise,2.95,dt)
  s.braking=ease(s.braking,brake,3.3,dt)
}
function auto(s,boost,dt){
  const l=s.leg
  s.boost=l.joining?0:ease(s.boost,boost&&!s.paused?1:0,3,dt)
  s.rate=ease(s.rate,s.paused?0:1+.85*s.boost*(1-smooth(.86,.99,s.progress)),3.8,dt)
  if(s.paused&&s.rate<.015)s.rate=0
  const t=dt*s.rate
  l.time=Math.min(l.time+t,l.duration)
  const u=clamp((l.time-l.align)/l.span)
  const facing=l.joining?1:smooth(0,l.align,l.time)
  const brake=smooth(.63,.84,u)*(1-smooth(.91,1,u))
  const prev=s.position
  s.progress=smooth(0,1,u)+l.endRate*u*u*(u-1)+(l.startRate||0)*u*(1-u)**2
  const d=l.dist*s.progress
  s.position=sample(l,d)
  const dir=sub(sample(l,d+840),sample(l,d-840))
  const h=angle(l.h0+angle(l.heading-l.h0)*facing)
  const p=mix(l.p0,l.pitch,facing)
  const finish=smooth(.92,1,u)
  const course=yaw(dir)
  const aligned=course+angle(l.theta-course)*finish
  const desired=angle(h+angle(aligned-h)*smooth(.0,.09,u))
  const dy=angle(desired-s.heading)
  s.heading=angle(s.heading+clamp(dy,-t*1.24,t*1.24))
  const incline=mix(p,clamp(elevation(dir),-1.15,1.15)*(1-finish),smooth(0,.09,u))
  s.pitch+=clamp(incline-s.pitch,-t*.8,t*.8)
  s.turn=ease(s.turn,clamp(dy/Math.max(.001,t),-1,1),3,t)
  s.bank=ease(s.bank,-s.turn*.2+finish*.055,3,t)
  s.speed=distance(s.position,prev)/dt
  const active=clamp(s.rate)
  const heat=smooth(0,1.38,l.time)*(1-.67*smooth(.78,1,u))*active
  const drive=active*smooth(l.align-.56,l.align+.61,l.time)*(1-.79*smooth(.63,.99,u))
  const power=.075+.21*heat*(1-drive)+drive*(.64+.25*(1-smooth(.2,.39,u))+.34*s.boost)
  if(l.joining){
    const f=clamp(s.speed/speedLimit)
    engine(s,dt,.075+active*(.15+.69*f),.54*active,(.42+.46*f)*active,.45*f,s.paused?1:brake)
  }else engine(s,dt,power,heat,drive,smooth(.02,.36,u)*(1-smooth(.62,.98,u))*active,s.paused?1:brake)
  if(l.time>=l.duration)enterOrbit(s,s.to,l.theta)
}
function orbit(s,boost,dt){
  s.boost=ease(s.boost,boost&&!s.paused?1:0,2.1,dt)
  s.rate=ease(s.rate,s.paused?0:1+2.2*s.boost,3.5,dt)
  if(s.paused&&s.rate<.012)s.rate=0
  const flight=dt*s.rate
  s.orbitTime+=flight
  s.orbitTravel+=flight*orbitRate
  s.orbitAngle=angle(s.orbitAngle-flight*orbitRate)
  const w=worlds[s.at]
  s.position=orbitPoint(w,s.orbitAngle)
  s.heading=s.orbitAngle
  s.pitch=0
  s.speed=orbitRadius(w)*orbitRate*s.rate
  s.turn=-.07*s.rate
  s.bank=ease(s.bank,(.087+.026*Math.sin(s.orbitTime*.4))*clamp(s.rate,0,2),2,dt)
  const a=clamp(s.rate)
  engine(s,dt,.075+.212*a+.265*s.boost+.016*a*Math.sin(s.orbitTime*.6),.49*a,.53*a+.35*s.boost,0,s.paused?1:0)
}
function free(s,input,dt){
  const {steer=0,lift=0,thrust=false,brake=false,boost=false}=input
  s.steer=ease(s.steer,clamp(steer,-1,1),5.6,dt)
  s.lift=ease(s.lift,clamp(lift,-1,1),5.8,dt)
  s.heading=angle(s.heading+s.steer*dt*.88)
  s.pitch=clamp(s.pitch+s.lift*dt*.64,-1.24,1.24)
  s.turn=s.steer
  s.bank=ease(s.bank,-s.steer*.32,3.8,dt)
  if(brake){s.throttle=Math.max(0,s.throttle-dt*6650);s.savedThrottle=0}
  else if(thrust||boost){
    s.paused=false
    s.throttle=Math.min(speedLimit,s.throttle+dt*(boost?7300:3250))
  }
  s.boost=ease(s.boost,boost&&!brake&&!s.paused?1:0,3.8,dt)
  s.speed=ease(s.speed,s.throttle,s.throttle<s.speed?4.1:2.65,dt)
  if(s.throttle===0&&s.speed<1)s.speed=0
  // Sweep a sphere on every step, then allow the tangential component of
  // the motion. Braking at the boundary never takes steering away.
  const before=s.position
  const axis=direction(s.heading,s.pitch)
  if(s.capture && !brake && !s.paused && s.speed>110 && !steer && !lift){
    const w=worlds[s.to],toTarget=sub(w.center,before)
    const near=length(toTarget)<orbitRadius(w)*1.59+s.speed*.38
    if(near&&dot(axis,unit(toTarget))>.84){
      launch(s,s.to,plan(s,s.to,true))
      auto(s,false,dt)
      return
    }
  }
  let next=plus(before,axis,s.speed*dt)
  s.notice=''
  for(const w of worlds){
    const range=distance(before,w.center),min=shield(w)
    if(range>min+3000)continue
    const outward=unit(sub(before,w.center))
    const inward=-dot(outward,axis)
    if(inward>0 && range-min<2050 && (s.speed>1||range-min<950)){
      s.notice=w.rings?'接近星环':'接近地表'
      if(range-min<950){
        const resist=(1-smooth(0,950,range-min))*inward
        next=plus(next,outward,resist*s.speed*dt)
      }
    }
  }
  next=safePosition(next,0)
  const reach=distance(next,boundary)
  if(reach>extent-2100){
    s.notice='星系边缘'
    if(reach>extent)next=plus(boundary,unit(sub(next,boundary)),extent)
  }
  if(s.notice&&s.speed>0){
    const actual=distance(next,before)/dt
    if(actual<s.speed*.75){
      s.speed=actual
      s.throttle=Math.min(s.throttle,actual)
      if(actual<.6)s.speed=s.throttle=0
    }
  }
  s.position=next
  const fast=clamp(s.speed/speedLimit)
  const braking=brake||s.paused||s.notice!==''
  engine(s,dt,.075+.88*fast+(thrust&&!braking?.145:0),smooth(0,.35,fast),
    smooth(0,.57,fast),fast*.64,braking?1:0)
}
export function update(s,input={},dt){
  if(!(dt>0))return
  if(s.mode==='auto')auto(s,!!input.boost,dt)
  else if(s.mode==='orbit')orbit(s,!!input.boost,dt)
  else if(s.mode==='free')free(s,input,dt)
  else engine(s,dt,.075,0,0,0,0)
}
