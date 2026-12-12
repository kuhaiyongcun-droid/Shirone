import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

// Both the original side-by-side preview and previews/free-flight-v3 in Git
// use the same checked-in site sources and the ship package's locked tools.
const inRepo=new URL('../../../',import.meta.url)
const sibling=new URL('../../Shirone/',import.meta.url)
const root=[inRepo,sibling].find(url=>existsSync(new URL('ship/package.json',url))&&existsSync(new URL('site.json',url)))
if(!root)throw Error('Cannot find Shirone. Build from the repository under previews/free-flight-v3.')
export const repository=fileURLToPath(root)
