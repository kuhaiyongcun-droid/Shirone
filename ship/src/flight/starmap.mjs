import {worlds,inOrbit,plan,orbitRadius,sample,clamp} from './voyage.mjs'

const $=id=>document.getElementById(id)
const tilt=.34,cos=Math.cos(tilt),sin=Math.sin(tilt)
const flat=([x,y,z])=>[x*cos-z*sin,x*sin+z*cos]
const fmt=n=>Math.round(n).toLocaleString('en-US')
export function createMap(ship,travel,manual){
  const dialog=$('chart'),plot=$('plot'),marker=$('craftMark')
  let target=1,route
  let sky='',seed=3432
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  for(let i=0;i<290;i++)sky+='<circle cx="'+(rnd()*100).toFixed(1)+'%" cy="'+(rnd()*100).toFixed(1)+'%" r="'+(.32+rnd()**5*1.3).toFixed(1)+'" opacity="'+(.15+rnd()*.58).toFixed(2)+'"/>'
  const nodes=worlds.map((w,i)=>{
    const button=document.createElement('button')
    button.className='celestial'
    button.innerHTML='<i class="planet p'+i+'"></i><span class="mapCaption"><strong>'+w.name+'</strong><small></small></span>'
    button.onclick=()=>select(i)
    $('nodes').append(button)
    return button
  })
  function render(){
    if(!dialog.open||!route)return
    const w=plot.clientWidth,h=plot.clientHeight
    if(!w||!h)return
    const coords=[...worlds.map(w=>flat(w.center)),flat(ship.position)]
    const xs=coords.map(a=>a[0]),ys=coords.map(a=>a[1])
    const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys)
    const px=Math.min(108,w*.188),py=Math.min(67,h*.18)
    const sx=(w-2*px)/(x1-x0),sy=(h-2*py-18)/(y1-y0)
    const project=p=>{const [x,y]=flat(p);return [px+(x-x0)*sx,py+(y-y0)*sy]}
    const place=(node,[x,y])=>{node.style.left=x+'px';node.style.top=y+'px'}
    let rings=''
    worlds.forEach((body,i)=>{
      const p=project(body.center)
      place(nodes[i],p)
      rings+='<ellipse cx="'+p[0]+'" cy="'+p[1]+'" rx="'+(orbitRadius(body)*sx)+'" ry="'+(orbitRadius(body)*sy)+'"/>'
    })
    const pos=project(ship.position)
    const heading=ship.heading+tilt
    marker.style.rotate=Math.atan2(Math.sin(heading)*sx,Math.cos(heading)*sy)+'rad'
    // The spacecraft icon is never hidden by a large planet illustration.
    let offset=[0,0]
    for(const body of worlds){
      const [x,y]=project(body.center)
      const dx=pos[0]-x,dy=pos[1]-y
      const l=Math.hypot(dx,dy)
      const gap=w<520||h<260?35:53
      if(l<gap){
        offset=[(l?dx/l:1)*(gap-l),(l?dy/l:0)*(gap-l)]
        if(Math.abs(dx)<gap*.56)offset=[pos[0]<w*.5?gap:-gap,0]
      }
    }
    const tip=[clamp(pos[0]+offset[0],14,w-14),clamp(pos[1]+offset[1],14,h-14)]
    place(marker,tip)
    const d=route===ship.leg?ship.progress:0
    const points=[tip,...Array.from({length:80},(_,i)=>{
      const t=(i+1)/80
      const p=project(sample(route,route.dist*(d+(1-d)*t)))
      const blend=(1-t)**5
      return [p[0]+(tip[0]-pos[0])*blend,p[1]+(tip[1]-pos[1])*blend]
    })]
    const goal=project(worlds[target].center)
    const path=points.map(p=>p.map(n=>n.toFixed(1)).join(',')).join(' ')
    const [a,b]=points.at(-1)
    // Place captions after projecting the route. Prefer positions that do
    // not obscure a marker, another name, or the path at any zoom level.
    const compact=w<520||h<260
    const disks=worlds.map(body=>project(body.center))
    const used=[]
    const size=compact?[52,20]:[88,45]
    nodes.forEach((node,i)=>{
      const [x,y]=disks[i]
      const choices=compact?[[0,45],[0,-45],[57,0],[-57,0]]:[[97,0],[-97,0],[0,75],[0,-75],[89,44],[-89,-44],[89,-44],[-89,44]]
      let best=Infinity,chosen
      choices.forEach(([dx,dy],index)=>{
        const cx=x+dx,cy=y+dy
        const inside=([u,v],margin)=>Math.abs(u-cx)<size[0]/2+margin&&Math.abs(v-cy)<size[1]/2+margin
        let cost=index
        if(cx<size[0]/2+4||cx>w-size[0]/2-4||cy<size[1]/2+4||cy>h-size[1]/2-4)cost+=1e5
        if(disks.some(p=>inside(p,compact?24:44)))cost+=1000
        if(used.some(p=>inside(p,compact?24:45)))cost+=5000
        if(inside(tip,16))cost+=300
        if(points.some(p=>inside(p,4)))cost+=18
        if(cost<best){best=cost;chosen=[dx,dy]}
      })
      const label=node.querySelector('.mapCaption')
      label.style.setProperty('--x',chosen[0]+'px')
      label.style.setProperty('--y',chosen[1]+'px')
      used.push([x+chosen[0],y+chosen[1]])
    })
    plot.classList.toggle('compact',compact)
    $('network').innerHTML='<g fill="#b4dfff" stroke="none">'+sky+'</g><g class="paths">'+rings+'</g>'+
      '<polyline class="mapLine" points="'+path+'"/><path class="insertion" d="M'+a+' '+b+' L'+goal[0]+' '+goal[1]+'"/>'+
      '<circle cx="'+a+'" cy="'+b+'" r="3.5" fill="#bdedff" stroke="none"/>'
  }
  function select(i){
    const current=ship.leg?.to===i
    const r=current?ship.leg:plan(ship,i)
    if(!r)return
    target=i;route=r
    nodes.forEach((btn,k)=>{
      const here=k===ship.at&&inOrbit(ship)
      btn.disabled=here
      const detail=here?'当前轨道':worlds[k].type
      btn.querySelector('small').textContent=detail
      btn.setAttribute('aria-pressed',String(target===k))
      btn.setAttribute('aria-label',worlds[k].name+' '+detail)
    })
    const source=inOrbit(ship)?worlds[ship.at].name:'当前位置'
    const left=current?1-ship.progress:1
    $('flightName').textContent=source+' → '+worlds[i].name
    $('journeyTime').textContent=fmt(r.dist*left)+' km  ·  常速约 '+Math.max(1,Math.round(r.duration-(current?r.time:0)))+' 秒'
    $('fly').querySelector('span').textContent=current?'继续航行':'自动航行'
    render()
  }
  $('fly').onclick=()=>{dialog.close();travel(target,route,false)}
  $('leap').onclick=()=>{dialog.close();travel(target,route,true)}
  $('navigate').onclick=()=>{dialog.close();manual(target)}
  new ResizeObserver(render).observe(plot)
  return (i=ship.to)=>{
    if(dialog.open)return
    dialog.showModal()
    select(inOrbit(ship)&&i===ship.at?(i+1)%worlds.length:i)
  }
}
