import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { Group } from 'three'
import { packFlight } from '../src/flight/pack.mjs'
import { planetaryLight, starDirection } from '../src/flight/illumination.mjs'
import { contract, readAsset } from './fixtures/release-source.mjs'
import { initial, launch, update, phase, toggle, worlds, cabins, ringDistance, orbitPoint, orbitRadius,
  jump, plan, flyFree, distance, angle, direction, shield, boundary, extent, speedLimit, compass } from '../src/flight/voyage.mjs'

function clear(s){
  for(const w of worlds)assert.ok(distance(s.position,w.center)>=shield(w)-1e-5,w.name)
  assert.ok(ringDistance(s.position)>=2109.99)
  assert.ok(distance(s.position,boundary)<=extent+.1)
  assert.ok([s.heading,s.pitch,s.bank,s.speed,s.power,...s.position].every(Number.isFinite))
}
function tick(s,n,input={},fps=60){
  for(let i=0;i<n;i++){update(s,input,1/fps);clear(s)}
}
function run(s,id,fps=30,boost=false){
  const route=plan(s,id)
  const time=route.duration
  assert.ok(launch(s,id,route))
  let frames=0,prevAngle=s.heading
  while(s.leg&&frames<fps*(time+.75)){
    const prog=s.progress
    update(s,{boost},1/fps)
    frames++
    assert.ok(s.progress>=prog-1e-8)
    assert.ok(Math.abs(angle(s.heading-prevAngle))<3.0/fps+.005)
    prevAngle=s.heading
    clear(s)
  }
  assert.equal(s.mode,'orbit')
  assert.equal(s.at,id)
  assert.ok(s.speed>300)
  assert.ok(distance(s.position,route.end)<.00001)
  assert.ok(s.visited&(1<<id))
  assert.equal(phase(s),'环绕飞行')
  if(!boost)assert.ok(Math.abs(time-frames/fps)<=1/fps+.00001)
  else assert.ok(frames/fps<.86*time)
  return frames/fps
}

test('Default and accelerated travel both join a moving orbit at different refresh rates',()=>{
  for(const hz of [15,30,60,144]){
    const s=initial()
    assert.equal(plan(s,0),null)
    assert.equal(jump(s,0),false)
    assert.equal(launch(s,5),false)
    const itinerary=plan(s,1)
    assert.ok(itinerary.duration>19&&itinerary.duration<21)
    run(s,1,hz)
    run(initial(),1,hz,true)
  }
})
test('128 seven-leg itineraries with differing orbital phases reach all 896 destinations',()=>{
  let total=0
  for(let i=0;i<128;i++){
    const s=initial()
    for(let j=0;j<7;j++){
      const to=(s.at+1+((i>>j)&1))%3
      run(s,to,20,(i+j)%2===1)
      const p=s.position.slice()
      for(let k=0;k<2+(i*7+j*37)%120;k++)update(s,{},1)
      assert.ok(distance(p,s.position)>1)
      clear(s)
      total++
    }
  }
  assert.equal(total,896)
})
test('Instant hop and skip during flight give the same orbital entry point as normal travel',()=>{
  for(const id of [1,2]){
    const a=initial(),b=initial(),c=initial()
    run(a,id)
    assert.ok(jump(b,id))
    launch(c,id)
    tick(c,565)
    assert.ok(jump(c))
    for(const s of [b,c]){
      assert.deepEqual(s.position,a.position)
      assert.equal(s.heading,a.heading)
      assert.equal(s.mode,'orbit')
      assert.equal(s.leg,null)
      assert.ok(s.speed>0)
    }
  }
})
test('Orbits cover a full circle, clear the ring, accelerate and support suspending and resuming',()=>{
  for(const id of [0,1,2]){
    const s=initial()
    flyFree(s);jump(s,id)
    const p=s.position.slice()
    tick(s,7250)
    assert.ok(s.orbitTravel>Math.PI*2&&distance(s.position,p)<60)
    assert.ok(Math.abs(distance(s.position,worlds[id].center)-orbitRadius(worlds[id]))<.01)
    const v=s.speed
    tick(s,120,{boost:true})
    assert.ok(s.speed>v*2)
    toggle(s)
    tick(s,180)
    const p2=s.position.slice()
    tick(s,70)
    assert.deepEqual(p2,s.position)
    assert.equal(s.speed,0)
    toggle(s);tick(s,40)
    assert.ok(distance(s.position,p2)>50)
  }
})
test('Taking over preserves position and subsequent manual steering is independent of the route',()=>{
  const s=initial()
  launch(s,1);tick(s,520)
  const p=s.position.slice()
  flyFree(s)
  assert.equal(s.leg,null)
  assert.deepEqual(p,s.position)
  const old=s.heading
  tick(s,95,{steer:1,lift:.42,thrust:true})
  tick(s,155)
  const h=s.heading,up=s.pitch,speed=s.speed
  assert.ok(Math.abs(angle(h-old))>1)
  assert.ok(up>.45)
  const start=s.position.slice()
  tick(s,180)
  assert.ok(Math.abs(s.heading-h)<.00001&&Math.abs(s.pitch-up)<.00001)
  assert.ok(Math.abs(s.speed-speed)<1)
  assert.ok(distance(s.position,start)>18000)
  const dir=direction(h,up)
  for(let i=0;i<3;i++)assert.ok(Math.abs(s.position[i]-start[i]-dir[i]*speed*3)<1.5)
  tick(s,150,{brake:true})
  tick(s,150)
  assert.equal(s.speed,0)
  run(s,2)
})
test('Targeted manual approaches blend into orbit, ordinary free flight retains control',()=>{
  for(const id of [0,1,2]){
    for(const capture of [true,false]){
      const s=initial()
      if(id===0)jump(s,2)
      flyFree(s)
      s.to=id
      s.capture=capture
      const v=worlds[id].center.map((n,i)=>n-s.position[i])
      s.heading=Math.atan2(v[0],-v[2])
      s.pitch=Math.atan2(v[1],Math.hypot(v[0],v[2]))
      let joining=false
      for(let frame=0;frame<3000 && s.mode!=='orbit';frame++){
        const h=s.heading,prev=s.position
        update(s,{thrust:s.mode==='free'&&frame<100},1/60)
        clear(s)
        if(s.leg?.joining){
          assert.equal(phase(s),'引导入轨')
          joining=true
          assert.ok(s.speed>100)
        }
        assert.ok(Math.abs(angle(s.heading-h))<.05)
        assert.ok(distance(s.position,prev)<150)
      }
      assert.equal(joining,capture)
      assert.equal(s.mode,capture?'orbit':'free')
      if(capture){
        assert.equal(s.at,id)
        assert.equal(s.capture,false)
        assert.ok(s.speed>300)
      }
    }
  }
})
test('Manual hover, repeated turns through north, speed limit and system edge are stable',()=>{
  const s=initial()
  flyFree(s)
  assert.equal(compass(-.001),'000°')
  tick(s,1200,{steer:-1,lift:1})
  assert.ok(s.pitch<Math.PI/2&&s.pitch>1)
  tick(s,120,{lift:-1})
  tick(s,1600,{thrust:true})
  assert.ok(s.speed<=speedLimit)
  assert.equal(s.notice,'星系边缘')
  run(s,0)
  flyFree(s)
  toggle(s)
  tick(s,200)
  assert.equal(s.speed,0)
  toggle(s)
  tick(s,120)
  assert.ok(s.speed>100)
})
test('Approaching planets head-on, restarting under cover and replanning from anywhere stay clear',()=>{
  for(const [id,w] of worlds.entries()){
    for(let i=0;i<18;i++){
      const s=initial()
      flyFree(s)
      s.position=orbitPoint(w,i*.35)
      s.heading=i*.35-Math.PI/2
      tick(s,135,{thrust:true})
      run(s,(id+i)%3,30)
    }
  }
})
test('Pausing automatic flight and rerouting from the same position do not teleport the ship',()=>{
  const s=initial()
  launch(s,1)
  tick(s,385)
  toggle(s);tick(s,165)
  const p=s.position.slice()
  tick(s,70)
  assert.deepEqual(p,s.position)
  assert.equal(s.speed,0)
  const to=plan(s,2)
  assert.deepEqual(p,to.start)
  launch(s,2,to)
  assert.deepEqual(p,s.position)
  tick(s,1700)
  assert.equal(s.at,2)
})
test('The three cabin links and home exit belong to the published site',()=>{
  const read=file=>readFileSync(new URL(file,import.meta.url),'utf8')
  const html=read('../src/flight/index.html')
  const {site}=JSON.parse(read('../../site.json'))
  assert.match(html,/<dialog id="reader"[^>]*>.*?<button id="returnShip"[^>]*>.*?返回主舰<\/button>/s)
  assert.match(html,/class="brand" href="\/"/)
  assert.equal(cabins[0].path,site.blogBase)
  assert.equal(cabins[1].path,site.blogBase+'about/')
  assert.match(read('../..'+cabins[2].path+'index.html'),/<title>诸暨珍珠<\/title>/)
  assert.doesNotMatch(html,/hong-kong|data:image|id="readings"/)
})

test('Planetary reflection follows direction, falls with distance and warms at the ring',()=>{
  const light=planetaryLight(), ship=new Group()
  const {planetDir, planetColor, stellar}=light.uniforms
  light.update([0,0,0],ship)
  const home=planetColor.value[0].clone()
  const down=planetDir.value[0].clone()
  assert.ok(home.b>home.r && down.y<0 && stellar.value.equals(starDirection))
  ship.rotation.z=Math.PI
  light.update([0,0,0],ship)
  assert.ok(planetDir.value[0].y>0 && stellar.value.y<0)
  assert.ok(home.equals(planetColor.value[0]))
  light.update(orbitPoint(worlds[1],.25),ship)
  assert.ok(planetColor.value[0].b<home.b*.03)
  assert.ok(planetColor.value[1].r>planetColor.value[1].b)
})

test('Flight conversion preserves the V3 hull, adds the V7 relief and packs valid hard edges',async()=>{
  const input=name=>readFileSync(new URL('../src/orbit/'+name,import.meta.url))
  const armor=input('armor-v7.glb')
  const gltf=JSON.parse(armor.toString('utf8',20,20+armor.readUInt32LE(12)))
  const bounds=gltf.meshes[0].primitives.map(p=>gltf.accessors[p.attributes.POSITION])
  const packed=await packFlight(await readAsset(contract.assets.exterior),armor,input('hull-ao.bin'))
  assert.equal(packed.hullTriangles,315198)
  assert.equal(packed.armorTriangles,28372)
  const buf=gunzipSync(packed.bytes)
  const nv=buf.readUInt32LE(),ni=buf.readUInt32LE(4)
  assert.equal(ni/3,packed.hullTriangles+packed.armorTriangles)
  assert.equal(buf.length,8+2*ni+13*nv)
  let v=0
  for(let i=0;i<ni;i++){
    v+=buf.readInt16LE(8+i*2)
    assert.ok(v>=0&&v<nv)
  }
  const start=nv-packed.armorTriangles*3, materials=new Set()
  const positions=new Int16Array(buf.buffer,buf.byteOffset+8+2*ni,nv*3)
  let fore=0,aft=0
  for(let i=start;i<nv;i++){
    fore=Math.min(fore,positions[3*i]/80)
    aft=Math.max(aft,positions[3*i]/80)
    materials.add(buf[8+2*ni+9*nv+4*i+3])
  }
  assert.ok(Math.abs(fore-100*Math.min(...bounds.map(a=>a.min[0])))<=1/160)
  assert.ok(Math.abs(aft-100*Math.max(...bounds.map(a=>a.max[0])))<=1/160)
  assert.deepEqual(materials,new Set([24,44,64,128,255]))
})
