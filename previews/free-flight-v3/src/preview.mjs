import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'

// Test standalone builds without exposing the project or its file tree.
const page=new URL('../修伯利安号·自由航行.html',import.meta.url)
const preview=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Type','text/html; charset=utf-8')
  if(req.method!=='GET'|| !['/','/portrait','/landscape','/wide'].includes(req.url)){
    res.writeHead(404).end()
    return
  }
  if(req.url==='/'){
    try {res.end(await readFile(page))}catch{res.writeHead(503).end()}
    return
  }
  const [w,h]=({'/portrait':[390,844],'/landscape':[812,375],'/wide':[1440,900]})[req.url]
  res.end(`<!doctype html><style>body{margin:0;background:#161b21}iframe{border:0;transform-origin:0 0}</style>
   <iframe src="/" title="主舰航行" width="${w}" height="${h}"></iframe>
   <script>function fit(){document.querySelector('iframe').style.transform='scale('+Math.min(1,innerWidth/${w},innerHeight/${h})+')'}fit();onresize=fit</script>`)
})
preview.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+preview.address().port+'/'))
