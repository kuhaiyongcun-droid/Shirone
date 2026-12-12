import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {repository} from './repository.mjs'
import {cabins} from './voyage.mjs'

// The accepted preview freezes the public reading selection. Never depend on
// a machine-specific dist directory or discover private posts during a build.
const read=(path,encoding='utf8')=>readFileSync(join(repository,path),encoding)
export function collectReadings(){
  const {list,about}=JSON.parse(readFileSync(new URL('../assets/archive.json',import.meta.url),'utf8'))
  const {filing}=JSON.parse(read('site.json'))
  let journal=read(cabins[2].path+'index.html')
  if(filing.icp.approved||filing.publicSecurity.approved){
    const style=read('travel/filing.css')
    const footer=read('content/config/footer.html').trim()
    const icon='data:image/png;base64,'+read('content/public/images/filing/public-security.png','base64')
    // Mirror the Zhuji page assembly from scripts/assemble.py, with a local icon.
    journal=journal.replace('</head>',()=>'<style>\n'+style+'</style>\n</head>')
      .replace('</main>',()=>'</main>\n<footer class="travel-filing">'+footer+'</footer>')
      .replaceAll('/blog/images/filing/public-security.png',icon)
  }
  return {list,about,journal}
}
