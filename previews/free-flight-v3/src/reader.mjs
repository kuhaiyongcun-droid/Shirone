import {cabins} from './voyage.mjs'

const $=id=>document.getElementById(id)
const [archive,bridge,travel]=cabins.map(c=>c.path)
// The travel page keeps its own photographs, tabs and zoom controls. Fragment
// links should scroll the embedded page without adding entries to ship history.
const journalKeys=`<script>
  document.addEventListener('click',e=>{
    const a=e.target.closest('a[href^="#"]')
    if(!a)return
    e.preventDefault()
    document.getElementById(a.hash.slice(1))?.scrollIntoView()
  })
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||document.querySelector('dialog[open]'))return
    e.preventDefault()
    parent.postMessage('close-journal','*')
  })
</script>`

export function installReader(inCabin){
  const dialog=$('reader'),body=$('readingBody')
  const site=document.body.dataset.base
  let book,frame,visit,route
  const el=(tag,label)=>{
    const node=document.createElement(tag)
    node.textContent=label
    return node
  }
  function link(path,label){
    const a=el('a',label)
    a.href=site+path
    return a
  }
  function show(path){
    book??=JSON.parse($('readings').textContent)
    route=path
    const room=path===travel?2:path===bridge?1:0
    $('readingRoom').textContent=cabins[room].name
    $('original').href=site+path
    body.replaceChildren()
    dialog.classList.toggle('journal',path===travel)
    if(path===travel){
      frame=document.createElement('iframe')
      frame.title=cabins[room].desc
      frame.setAttribute('sandbox','allow-scripts allow-popups allow-popups-to-escape-sandbox')
      frame.srcdoc=book.journal.replace('</body>',journalKeys+'</body>')
      body.append(frame)
    }else{
      const article=document.createElement('article')
      if(path===archive){
        article.append(el('h1','kuhai 的档案室'))
        for(const post of book.list){
          const card=link(post.path,'')
          card.className='entryLink'
          card.append(el('small',[post.date,post.category].filter(Boolean).join('  ·  ')),
            el('strong',post.title),el('span',post.intro))
          article.append(card)
        }
        article.append(link(bridge,'关于本站'))
      }else{
        const post=path===bridge?book.about:book.list.find(x=>x.path===path)
        article.append(link(archive,'‹  档案室'))
        if(path!==bridge)article.append(el('h1',post.title),el('time',post.date))
        const copy=document.createElement('template')
        copy.innerHTML=post.body
        for(const node of copy.content.querySelectorAll('*')){
          if(!node.matches('h1,h2,h3,h4,p,section,em,strong,ul,ol,li,a,span,br,blockquote,pre,code')){
            node.remove()
            continue
          }
          const href=node.getAttribute('href')
          for(const attr of [...node.attributes])node.removeAttribute(attr.name)
          if(node.tagName==='A'&&href){
            const url=new URL(href,site+path)
            if(url.protocol!=='https:')continue
            node.href=url.href
            node.target='_blank'
            node.rel='noopener noreferrer'
          }
        }
        article.append(copy.content)
      }
      body.append(article)
    }
    if(!dialog.open)dialog.showModal()
    else $('returnShip').focus({preventScroll:true})
    body.scrollTop=0
  }

  // One browser history entry per reading visit, however many articles the
  // visitor opens. No URL reload and no reconstruction of the WebGL scene.
  function open(path){
    if(!inCabin()||dialog.open)return
    show(path)
    visit=Date.now()
    try{history.pushState({...history.state,shipReader:visit},'')}
    catch{visit=null} // Some file viewers do not expose the History API.
  }
  function hide(){
    dialog.close()
    body.replaceChildren()
    frame=null
  }
  function leave(){
    if(!dialog.open)return
    hide()
    if(visit&&history.state?.shipReader===visit)history.back()
  }
  window.addEventListener('popstate',e=>{
    if(visit&&e.state?.shipReader===visit&&inCabin())show(route)
    else if(dialog.open)hide()
  })
  window.addEventListener('message',e=>{
    if(frame&&e.source===frame.contentWindow&&e.data==='close-journal')leave()
  })
  $('returnShip').onclick=leave
  dialog.oncancel=e=>{e.preventDefault();leave()}
  dialog.onclick=e=>{
    if(e.target===dialog){
      const r=dialog.getBoundingClientRect()
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)leave()
    }
  }
  body.onclick=e=>{
    const a=e.target.closest('a')
    if(!a||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return
    const url=new URL(a.href)
    if(url.origin!==site)return
    const path=url.pathname
    if(path==='/'||path===archive||path===bridge||book.list.some(x=>x.path===path)){
      e.preventDefault()
      if(path==='/')leave()
      else show(path)
    }
  }
  return open
}
