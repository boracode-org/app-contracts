import {readFileSync} from 'node:fs'
import {compileDesign} from './design-contract.mjs'
import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
const resolve=x=>fileURLToPath(new URL(x,import.meta.url))
const themeId='virtual:pac-design-themes'
const themes={
 name:'pac-design-themes',
 resolveId(id){if(id===themeId)return '\0'+themeId},
 load(id){
  if(id!=='\0'+themeId)return
  const packs=['paper','night'].map(name=>{
   const file=resolve('design-examples/'+name+'/DESIGN.md')
   this.addWatchFile(file)
   const {dtcg,...theme}=compileDesign(readFileSync(file,'utf8'))
   return {name,...theme}
  })
  return 'export default '+JSON.stringify(packs)
 }
}
export default defineConfig({plugins:[themes],root:resolve('./'),base:'./',build:{outDir:process.env.PAC_COMPILER_DIST||resolve('../../dist/compiler/'),emptyOutDir:false,rollupOptions:{input:process.env.PAC_BENCH==='1'?{page:resolve('page.html'),appointment:resolve('appointment.html'),bench:resolve('bench.html'),optimize:resolve('optimize.html'),gpu:resolve('gpu-bench.html'),review:resolve('review-bench.html')}:{page:resolve('page.html'),appointment:resolve('appointment.html')}}}})
