import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { collectReadings } from './readings-build.mjs'
import { repository } from './repository.mjs'
import { join } from 'node:path'
import { initial, launch, update, phase, toggle, worlds, cabins, ringDistance, orbitPoint, orbitRadius,
  jump, plan, flyFree, distance, angle, direction, shield, boundary, extent, speedLimit, compass } from './voyage.mjs'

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
test('All three cabin destinations are readable in the standalone page with a local return button',()=>{
  const html=readFileSync(new URL('../修伯利安号·自由航行.html',import.meta.url),'utf8')
  const book=JSON.parse(html.match(/id="readings">([^<]+)<\/script>/)[1])
  assert.equal(JSON.stringify(book),JSON.stringify(collectReadings()))
  assert.match(html,/<dialog id="reader"[^>]*>.*?<button id="returnShip"[^>]*>.*?返回主舰<\/button>/s)
  assert.ok(book.list.length>0)
  for(const post of book.list){
    assert.ok(post.path.startsWith(cabins[0].path+'posts/')&&post.title&&post.body)
  }
  assert.ok(book.list.some(post=>post.body.includes('href="'+cabins[1].path+'"')))
  assert.equal(book.about.path,cabins[1].path)
  assert.match(book.about.body,/回到进入阅读前的舱室画面/)
  assert.match(book.journal,/<title>诸暨珍珠<\/title>/)
  assert.doesNotMatch(book.journal,/<img [^>]*src="\//)
})
test('Standalone page embeds a decodable hull and local assets, with valid cabin paths',()=>{
  const html=readFileSync(new URL('../修伯利安号·自由航行.html',import.meta.url),'utf8')
  assert.doesNotMatch(html,/<script[^>]+src=|@@[A-Z_]+@@/)
  assert.match(html,/data:image\/png;base64,/)
  assert.match(html,/data:image\/webp;base64,/)
  const {site}=JSON.parse(readFileSync(join(repository,'site.json'),'utf8'))
  assert.equal(new URL(site.url).protocol,'https:')
  assert.ok(html.includes('data-base="'+site.url+'"'))
  const buf=gunzipSync(Buffer.from(html.match(/id="hull">([^<]+)/)[1],'base64'))
  const nv=buf.readUInt32LE(),ni=buf.readUInt32LE(4)
  assert.ok(nv>500000&&ni/3>=315000)
  assert.equal(buf.length,8+2*ni+13*nv)
  let v=0
  for(let i=0;i<ni;i++){
    v+=buf.readInt16LE(8+i*2)
    assert.ok(v>=0&&v<nv)
  }
  assert.equal(cabins[0].path,site.blogBase)
  assert.equal(cabins[1].path,site.blogBase+'about/')
  assert.match(readFileSync(join(repository,cabins[2].path,'index.html'),'utf8'),/<title>诸暨珍珠<\/title>/)
})
