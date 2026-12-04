import {mkdirSync,writeFileSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {publishedFiles} from './server.mjs'
if(process.argv.length!==3)throw Error('Usage: node export.mjs DIST')
const root=resolve(process.argv[2])
for(const [k,v] of publishedFiles()){
 const path=resolve(root,k);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,v)
}
