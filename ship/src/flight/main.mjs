import './style.css'
import {openSpace} from './world.mjs'
import {initial,update,toggle,phase,worlds,cabins,clamp,compass,launch,jump,plan,flyFree,nearest,angle,yaw} from './voyage.mjs'
import {createMap} from './starmap.mjs'
import {installReader} from './reader.mjs'

const $=id=>document.getElementById(id)
const body=document.body,canvas=$('space'),chart=$('chart'),tips=$('tips'),photo=$('photo')
const reader=$('reader')
const ship=initial(), held=new Set(),points=new Map()
const small=matchMedia('(pointer:coarse), (max-width:930px)')
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches
let scene,clock=0,previous=0,rendered=0,cabin=false,toast,active=true,pinch=null
let audio,volume,motor,wind,enabled=false
const icon=(btn,id)=>btn.querySelector('use').setAttribute('href','#'+id)
function changeButton(btn,id,label){
  icon(btn,id)
  btn.title=label;btn.setAttribute('aria-label',label)
}
function announce(message){
  $('toast').textContent=message
  $('toast').classList.add('on')
  clearTimeout(toast)
  toast=setTimeout(()=>$('toast').classList.remove('on'),1800)
}
function text(el,value){if(el.textContent!==value)el.textContent=value}
function chime(hz) {
  if(!enabled)return
  for(const [i,f] of [hz,hz*1.5,hz*2].entries()){
    const osc=audio.createOscillator(),v=audio.createGain()
    const t=audio.currentTime+i*.115
    osc.frequency.value=f
    v.gain.setValueAtTime(0,t)
    v.gain.linearRampToValueAtTime(.037,t+.03)
    v.gain.exponentialRampToValueAtTime(.0001,t+.81)
    osc.connect(v).connect(audio.destination)
    osc.start(t);osc.stop(t+.86)
  }
}
async function sound(){
  if(!audio){
    audio=new AudioContext()
    volume=audio.createGain()
    volume.gain.value=0
    volume.connect(audio.destination)
    motor=audio.createOscillator()
    motor.type='triangle';motor.frequency.value=48
    motor.connect(volume);motor.start()
    const buffer=audio.createBuffer(1,audio.sampleRate*3,audio.sampleRate)
    const data=buffer.getChannelData(0)
    for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1
    const hiss=audio.createBufferSource()
    hiss.buffer=buffer;hiss.loop=true
    wind=audio.createBiquadFilter()
    wind.type='lowpass';wind.frequency.value=260
    hiss.connect(wind).connect(volume);hiss.start()
  }
  if(!enabled){await audio.resume();enabled=true;chime(262)}
  else{await audio.suspend();enabled=false}
  $('sound').setAttribute('aria-pressed',String(enabled))
  changeButton($('sound'),enabled?'soundOn':'soundOff',enabled?'关闭音效':'开启音效')
}
const showMap=createMap(ship,travel,manualTarget)
let locked=false,stick=Object.create(null)
function resetHeld(){held.clear();points.clear();pinch=null;stick=Object.create(null)}
function showChart(target){
  if(cabin||locked||chart.open)return
  resetHeld()
  restoreUI()
  showMap(Number.isInteger(target)?target:ship.to)
}
function travel(id,route,skip){
  if(locked)return
  resetHeld()
  restoreUI()
  scene.reset()
  if(!skip){
    if(route===ship.leg&&ship.leg){ship.paused=false}
    else if(launch(ship,id,route))chime(196)
    sync()
    return
  }
  // Commit the destination only at the opaque midpoint of the short transition.
  const veil=$('jumpVeil')
  locked=true;veil.hidden=false
  const veilDuration=reduce?0:246
  const cover=veil.animate([{opacity:0},{opacity:1}],{duration:veilDuration,fill:'forwards'})
  cover.finished.then(()=>{
    if(jump(ship,id,route)){
      scene.snap();sync()
      scene.render(ship,reduce?0:clock,0,false)
      chime(392)
      announce('已跃迁至'+worlds[id].name+' · 环绕飞行')
    }
    previous=0
    cover.cancel()
    return veil.animate([{opacity:1},{opacity:0}],{duration:reduce?0:345}).finished
  }).finally(()=>{veil.hidden=true;locked=false;previous=0})
}
function takeControl(keepInput=false){
  if(locked||cabin)return
  if(ship.mode==='free'){
    if(keepInput)return
    if(!ship.capture){showChart();return}
    ship.capture=false
    announce('已关闭自动入轨 · 自由航行')
    sync()
    return
  }
  if(!keepInput)resetHeld()
  flyFree(ship)
  scene.reset()
  announce(small.matches?'已接管 · 用方向键控制主舰':'已接管 · W 加速，A D 转向，↑ ↓ 俯仰')
  sync()
}
function manualTarget(id){
  resetHeld()
  flyFree(ship)
  ship.to=id
  ship.capture=true
  scene.reset()
  announce('手动飞往'+worlds[id].name+' · 接近后自动环绕')
  sync()
}
const guide=$('bearingGuide')
function pointToTarget(){
  const target=worlds[ship.to]
  const v=target.center.map((n,i)=>n-ship.position[i])
  const turn=angle(yaw(v)-ship.heading)
  const pitch=Math.atan2(v[1],Math.hypot(v[0],v[2]))-ship.pitch
  const degrees=x=>Math.round(Math.abs(x)*180/Math.PI)
  const instructions=[]
  if(degrees(turn)>2)instructions.push((turn>0?'右转 ':'左转 ')+degrees(turn)+'°')
  if(degrees(pitch)>2)instructions.push((pitch>0?'抬头 ':'低头 ')+degrees(pitch)+'°')
  text(guide.querySelector('strong'),target.name+'  ·  '+Math.round(Math.hypot(...v)-target.radius).toLocaleString('en-US')+' km')
  text(guide.querySelector('small'),instructions.join('  ·  ')||(ship.capture?'已对准 · 抵达自动环绕':'船头已对准'))
  guide.querySelector('i svg').style.transform='rotate('+turn+'rad)'
}
function shortcuts(){
  if(ship.mode==='orbit'){showChart();return}
  if(ship.mode==='free'){
    const close=nearest(ship)
    if(close.range<worlds[close.id].radius*1.92){
      travel(close.id,plan(ship,close.id),false)
    }else showChart()
    return
  }
  travel(ship.to,ship.leg||plan(ship,ship.to),true)
}
function buildWaypoints(){
  worlds.forEach((w,i)=>{
    const tag=document.createElement('button')
    tag.className='waypoint'
    tag.hidden=true
    tag.innerHTML='<i></i>'+w.name
    tag.onclick=()=>showChart(i)
    $('skyLabels').append(tag)
  })
}
function inside(){
  if(!cabin)restoreUI()
  cabin=!cabin
  resetHeld()
  $('inside').hidden=!cabin
  $('cockpit').hidden=cabin
  body.classList.toggle('interior',cabin)
  const label=cabin?'返回航行':'舰内舱室'
  changeButton($('rooms'),cabin?'back':'cabins',label)
  $('rooms').querySelector('span').textContent=label
}
function buildRooms(){
  const read=installReader(()=>cabin)
  document.querySelectorAll('.beacon').forEach((pin,i)=>{
    const c=cabins[i]
    pin.href=c.path
    pin.querySelector('span').textContent=c.name
    pin.title=c.desc
    pin.setAttribute('aria-haspopup','dialog')
    const link=pin.cloneNode(false)
    link.removeAttribute('class')
    link.innerHTML='<svg><use href="#arrow"/></svg>'+c.name+'<small>'+c.desc+'</small>'
    pin.onclick=link.onclick=e=>{
      if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return
      e.preventDefault()
      resetHeld()
      read(c.path)
    }
    $('roomlinks').append(link)
  })
}
function restoreUI(){
  body.classList.remove('clean')
  $('show').hidden=true
}
function startOrStop(){
  if(locked)return
  if(ship.mode==='ready'){
    travel(ship.to,plan(ship,ship.to),false)
    return
  }
  toggle(ship)
  sync()
}
function setAction(el,symbol,label){
  text(el.querySelector('span'),label)
  if(el.querySelector('use').getAttribute('href')!=='#'+symbol)icon(el,symbol)
}
let previousMode=''
function sync(){
  const free=ship.mode==='free',auto=ship.mode==='auto',orbit=ship.mode==='orbit'
  const moving=auto||orbit||free
  const touch=small.matches&&moving
  const close=free?nearest(ship):null
  const id=free?close.id:orbit?ship.at:ship.to
  const near=free&&close.range<worlds[id].radius*1.92
  const stop=free?ship.throttle>1:moving&&!ship.paused
  const controlMode=ship.capture?'guided':ship.mode
  if(controlMode!==previousMode){
    previousMode=controlMode
    body.dataset.mode=ship.mode
    $('track').hidden=free||orbit
    $('instruments').hidden=!free
    $('laps').hidden=!orbit
    $('skyLabels').hidden=!free
    const unassisted=free&&!ship.capture
    $('manual').classList.toggle('engaged',unassisted)
    $('manual').title=ship.capture?'关闭自动入轨 (F)':free?'重新选择航线 (F)':'接管主舰 (F)'
    setAction($('manual'),unassisted?'route':'pilot',unassisted?'自动领航':'自由航行')
    $('keys').innerHTML=free?
      '<span><kbd>W</kbd><kbd>S</kbd> 调速</span><span><kbd>A</kbd><kbd>D</kbd> 转向</span><span><kbd>↑</kbd><kbd>↓</kbd> 俯仰</span><span><kbd>R</kbd> 回正</span>':
      '<span><kbd>W</kbd> 加速</span><span><kbd>F</kbd> 接管</span><span><kbd>M</kbd> 星图</span><span><kbd>R</kbd> 回正</span>'
    $('touchHelp').textContent='拖动环视 · 双指缩放 · 双击回正'
  }
  text($('worldName'),ship.capture?'手动领航':free?'自由航行':worlds[id].name)
  text($('stage'),free?(ship.notice||('最近 · '+worlds[id].name)):phase(ship))
  text($('prompt'),free?Math.round(close.range).toLocaleString('en-US')+' km':orbit?worlds[id].type:auto?Math.min(99,Math.floor(ship.progress*100))+'%':'航行目标')
  const label=ship.mode==='ready'?'启航':stop?'减速悬停':orbit?'继续环绕':free?'向前飞行':'继续航行'
  setAction($('go'),stop?'brake':'launch',label)
  setAction($('shortcut'),free||orbit?'route':'warp',orbit?'下一站':free?(near?'环绕'+worlds[id].name:'选航线'):'直接跃迁')
  if(auto||!moving){
    text($('origin'),ship.leg?.source??worlds[ship.at].name)
    text($('end'),worlds[ship.to].name)
    document.querySelector('.rail').style.setProperty('--progress',(ship.progress*100).toFixed(2)+'%')
  }
  if(free){
    text($('yaw'),compass(ship.heading))
    text($('pitch'),Math.round(ship.pitch*180/Math.PI)+'°')
    text($('velocity'),Math.round(ship.speed)+' km/s')
  }
  if(orbit){
    $('laps').querySelector('b').style.transform='rotate('+(-ship.orbitTravel)+'rad)'
    text($('circleReadout'),worlds[id].name+'轨道  ·  第 '+(1+Math.floor(ship.orbitTravel/(2*Math.PI)))+' 圈  ·  '+compass(ship.orbitTravel))
  }
  $('recenter').hidden=!scene.a.manual&&scene.a.look===0&&Math.abs(scene.a.scale-1)<.012
  guide.hidden=!free||!$('recenter').hidden
  if(!guide.hidden)pointToTarget()
  const pct=Math.round(100*ship.power)
  text($('power'),String(pct).padStart(2,'0'))
  $('meter').style.strokeDasharray=pct+' 100'
  $('touchSteer').hidden=!touch
  $('course').classList.toggle('moving',touch)
  body.classList.toggle('flying',moving)
}
function changeView(){
  const look=(scene.a.look+1)%3
  scene.reset()
  scene.a.look=look
  announce(['跟随视角','舰尾视角','侧舷视角'][look])
}
function takePhoto(){
  if(cabin||photo.open)return
  resetHeld()
  if(tips.open)tips.close()
  // Render and read in the same task so the WebGL back buffer can still
  // be discarded on ordinary frames. The HTML instruments are separate.
  try{
    scene.render(ship,reduce?0:clock,0,false)
    const image=canvas.toDataURL('image/jpeg',.95)
    if(!image.startsWith('data:image/'))throw Error('Image unavailable')
    const place=worlds[ship.at].name
    const route=ship.mode==='free'?'自由航行':ship.leg?ship.leg.source+' → '+worlds[ship.to].name:place+'轨道'
    $('exposure').textContent=route+' · '+phase(ship)
    $('still').src=image
    $('savePhoto').download='修伯利安号-'+route+'-'+Math.round(ship.progress*100)+'.jpg'
    $('savePhoto').href=image
    photo.showModal()
  }catch{announce('无法拍照，请稍后重试')}
}
function reset(){
  resetHeld()
  if(cabin)inside()
  Object.assign(ship,initial())
  tips.close()
  restoreUI()
  scene.reset();scene.snap()
  sync()
  announce('已返回蓝汐')
}
function controls(){
  // Pointer actions on the toolbar should leave Space available to the pilot.
  // Keep focus on buttons reached by keyboard so they remain operable with Tab.
  document.addEventListener('click',event=>{
    const button=event.target.closest('button')
    if(event.detail>0 && button && document.activeElement===button && !tips.open && !chart.open)button.blur()
  })
  $('manual').onclick=()=>takeControl()
  guide.onclick=()=>{ship.to=(ship.to+1)%worlds.length;pointToTarget()}
  $('shortcut').onclick=shortcuts
  $('recenter').onclick=()=>{scene.reset();restoreUI()}
  $('rooms').onclick=inside
  $('capture').onclick=takePhoto
  photo.addEventListener('close',()=>{
    $('still').removeAttribute('src')
    $('savePhoto').removeAttribute('href')
  })
  $('map').onclick=$('pick').onclick=showChart
  $('go').onclick=startOrStop
  $('reset').onclick=reset
  $('guide').onclick=()=>{resetHeld();tips.showModal()}
  $('sound').onclick=()=>sound().catch(()=>announce('当前浏览器无法播放音效'))
  $('view').onclick=changeView
  $('show').onclick=restoreUI
  $('screen').hidden=!document.fullscreenEnabled
  $('screen').onclick=async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()}
    catch{announce('当前浏览器无法切换全屏')}
  }
  document.addEventListener('fullscreenchange',()=>{
    const full=!!document.fullscreenElement
    changeButton($('screen'),full?'restore':'expand',full?'退出全屏':'全屏')
  })
  for(const panel of [tips,chart,photo]){
    panel.addEventListener('click',e=>{
      if(e.target!==panel)return
      const r=panel.getBoundingClientRect()
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)panel.close()
    })
    panel.addEventListener('close',()=>{previous=0})
  }
  window.addEventListener('keydown',e=>{
    if(!active||locked||e.altKey||e.metaKey||e.ctrlKey||chart.open||tips.open||photo.open||reader.open)return
    if(e.code==='Escape'){
      if(cabin)inside()
      else if(body.classList.contains('clean'))restoreUI()
      else scene.reset()
      return
    }
    if(e.code==='KeyC'&&!e.repeat){inside();return}
    if(cabin)return
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','KeyA','KeyD','KeyW','KeyS','Space'].includes(e.code)){
      if(e.code==='Space'&&e.target.matches('button:focus-visible')&&!['pick','go','map'].includes(e.target.id))return
      e.preventDefault()
    }
    if(e.repeat)return
    held.add(e.code)
    if(['KeyA','KeyD','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.code)){
      takeControl(true)
      if(scene.a.manual||scene.a.look!==0)scene.reset()
    }else if(e.code==='KeyW'){
      if(ship.mode==='ready'||(ship.mode!=='free'&&ship.paused))startOrStop()
      if(ship.mode==='free'&&(scene.a.manual||scene.a.look!==0))scene.reset()
    }else if(e.code==='KeyS'){
      if(ship.mode==='orbit'||ship.leg)ship.paused=true
    }else if(e.code==='Space')startOrStop()
    else if(e.code==='KeyR'){scene.reset();restoreUI();announce('已回正视角')}
    else if(e.code==='KeyF')takeControl()
    else if(e.code==='KeyV')changeView()
    else if(e.code==='KeyP')takePhoto()
    else if(e.code==='KeyH'){
      $('show').hidden=!body.classList.toggle('clean')
    }else if(e.code==='KeyM')showChart()
  })
  window.addEventListener('keyup',e=>held.delete(e.code))
  window.addEventListener('blur',resetHeld)
  document.addEventListener('visibilitychange',()=>{
    resetHeld();previous=0
    if(enabled){if(document.hidden)audio.suspend();else audio.resume()}
  })
  const distance=()=>{const [a,b]=[...points.values()];return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}
  canvas.onpointerdown=e=>{
    if(locked||cabin||e.button!==0)return
    canvas.setPointerCapture(e.pointerId)
    points.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if(points.size===2)pinch={len:distance(),z:scene.a.scale}
  }
  canvas.onpointermove=e=>{
    const p=points.get(e.pointerId)
    if(!p||cabin)return
    const dx=e.clientX-p.x,dy=e.clientY-p.y
    p.x=e.clientX;p.y=e.clientY
    if(pinch&&points.size===2)scene.a.scale=clamp(pinch.z*distance()/pinch.len,.68,1.64)
    else if(points.size===1){
      if(Math.hypot(dx,dy)>.1)scene.turn(dx,dy)
    }
  }
  for(const name of ['pointerup','pointercancel','lostpointercapture']){
    canvas.addEventListener(name,e=>{points.delete(e.pointerId);pinch=null})
  }
  canvas.onwheel=e=>{
    if(cabin)return
    e.preventDefault()
    scene.a.scale=clamp(scene.a.scale*Math.exp(-e.deltaY*.00081),.68,1.64)
  }
  canvas.ondblclick=()=>{scene.reset();restoreUI()}
  for(const id of ['port','starboard','fast','slow','up','down']){
    const key=$(id)
    key.onpointerdown=e=>{
      if(locked)return
      key.setPointerCapture(e.pointerId)
      if(scene.a.manual||scene.a.look!==0)scene.reset()
      if(id==='fast'&&ship.paused&&ship.mode!=='free')toggle(ship)
      stick[id]=true
    }
    key.onlostpointercapture=key.onpointerup=key.onpointercancel=()=>{stick[id]=false}
    key.oncontextmenu=e=>e.preventDefault()
  }
}
let rest=0
function draw(now){
  if(!active)return
  const dt=previous?clamp((now-previous)*.001,0,.1):.016
  previous=now
  requestAnimationFrame(draw)
  const modal=chart.open||tips.open||photo.open||reader.open
  const freeze=modal||cabin
  if(enabled){
    const t=audio.currentTime
    volume.gain.setTargetAtTime(freeze?.008:.018+.095*ship.power,t,.11)
    motor.frequency.setTargetAtTime(38+ship.power*36+ship.boost*13,t,.18)
    wind.frequency.setTargetAtTime(160+ship.power*620,t,.18)
  }
  if(document.hidden||modal)return
  if(locked)return
  const turn=Number(!!stick.starboard||held.has('KeyD')||held.has('ArrowRight'))-Number(!!stick.port||held.has('KeyA')||held.has('ArrowLeft'))
  const lift=Number(!!stick.up||held.has('ArrowUp'))-Number(!!stick.down||held.has('ArrowDown'))
  if(!freeze){
    clock+=dt
    const thrust=stick.fast||held.has('KeyW')
    const free=ship.mode==='free'
    const flying=!!ship.leg
    update(ship,{steer:turn,lift,thrust,brake:stick.slow||held.has('KeyS'),
      boost:free?(held.has('ShiftLeft')||held.has('ShiftRight')):thrust},dt)
    if(free&&ship.leg?.joining){scene.reset();announce('正在切入轨道 · 按 F 可接管')}
    if(flying&&!ship.leg){
      chime(392)
      announce('已抵达'+worlds[ship.at].name+' · 开始环绕')
    }
  }
  rest+=dt
  if(ship.mode==='ready'&&!points.size&&now-rendered<31)return
  rendered=now
  sync()
  scene.render(ship,reduce?0:clock,rest,cabin)
  rest=0
}
function failure(error){
  active=false
  if(audio)audio.suspend()
  for(const modal of [tips,chart,photo,reader])if(modal.open)modal.close()
  restoreUI()
  body.dataset.state='error'
  $('inside').hidden=true
  const poster=$('fallback').querySelector('img')
  poster.src=poster.dataset.src
  $('fallback').hidden=false
  console.error(error)
}
if(new URL(location.href).searchParams.get('lang')==='en')document.querySelector('.brand').href='/?lang=en'
async function start(){
  try{
    buildRooms();buildWaypoints()
    scene=await openSpace(canvas,failure)
    scene.render(ship,0,.25,false,true)
    controls()
    sync()
    body.dataset.state='ready'
    requestAnimationFrame(draw)
  }catch(error){failure(error)}
}
start()
