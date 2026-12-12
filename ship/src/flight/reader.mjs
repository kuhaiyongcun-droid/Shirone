import {cabins} from './voyage.mjs'

const $=id=>document.getElementById(id)
const [archive,bridge,travel]=cabins.map(c=>c.path)

// Read only the public, assembled site. Article-only releases reuse the ship,
// so never freeze a second, potentially stale archive in the flight bundle.
async function readText(path, signal){
  const response=await fetch(path,{signal,mode:'same-origin'})
  if(!response.ok)throw Error('Reading unavailable')
  return response.text()
}
async function loadPosts(signal){
  const xml=await readText(archive+'atom.xml',signal)
  const feed=new DOMParser().parseFromString(xml,'application/xml')
  if(feed.documentElement.localName!=='feed')throw Error('Invalid archive')
  return [...feed.querySelectorAll('entry')].map(entry=>{
    const field=name=>entry.querySelector(name)?.textContent??''
    const url=new URL(entry.querySelector('link[rel=alternate]').getAttribute('href'),location.origin)
    if(!url.pathname.startsWith(archive+'posts/'))throw Error('Unexpected article path')
    return {path:url.pathname,title:field('title'),intro:field('summary'),
      date:field('published').slice(0,10),category:entry.querySelector('category')?.getAttribute('term'),
      body:field('content')}
  })
}
async function loadAbout(signal){
  const template=document.createElement('template')
  template.innerHTML=await readText(bridge,signal)
  const article=template.content.querySelector('.markdown-content[data-pagefind-body]')
  if(!article)throw Error('About text unavailable')
  for(const anchor of article.querySelectorAll('.anchor'))anchor.remove()
  return {body:article.innerHTML}
}
// The travel page keeps its own photographs, tabs and zoom controls. Fragment
// links should scroll the embedded page without adding entries to ship history.
const journalKeys=`<script>
  document.addEventListener('click',e=>{
    if(e.target.closest('a[href="/"]')){
      e.preventDefault()
      parent.postMessage('close-journal','*')
      return
    }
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
  const site=location.origin
  const book={}
  let frame,visit,route,pending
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
  async function show(path){
    pending?.abort()
    pending=new AbortController()
    const {signal}=pending
    route=path
    const room=path===travel?2:path===bridge?1:0
    $('readingRoom').textContent=cabins[room].name
    $('original').href=site+path
    body.replaceChildren(el('p','正在打开…'))
    dialog.classList.remove('journal')
    if(!dialog.open)dialog.showModal()
    else $('returnShip').focus({preventScroll:true})
    body.scrollTop=0
    try{
      if(path===travel)book.journal??=await readText(travel,signal)
      else if(path===bridge)book.about??=await loadAbout(signal)
      else book.list??=await loadPosts(signal)
      if(signal.aborted)return
      body.replaceChildren()
      render(path,room)
    }catch{
      if(signal.aborted)return
      const retry=el('button','重试')
      retry.className='pill'
      retry.onclick=()=>show(path)
      body.replaceChildren(el('p','内容暂时无法打开。可重试或点击「查看原文」。'),retry)
    }
  }
  function render(path,room){
    if(path===travel){
      dialog.classList.add('journal')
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
            if(url.protocol!=='https:'&&url.origin!==site)continue
            node.href=url.href
            node.target='_blank'
            node.rel='noopener noreferrer'
          }
        }
        article.append(copy.content)
      }
      body.append(article)
    }
  }

  // One browser history entry per reading visit, however many articles the
  // visitor opens. No URL reload and no reconstruction of the WebGL scene.
  function open(path){
    if(!inCabin()||dialog.open)return
    show(path)
    visit=Date.now()
    try{history.pushState({...history.state,shipReader:visit},'')}
    catch{visit=null}
  }
  function hide(){
    pending?.abort()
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
    if(path==='/'||path===archive||path===bridge||book.list?.some(x=>x.path===path)){
      e.preventDefault()
      if(path==='/')leave()
      else show(path)
    }
  }
  return open
}
