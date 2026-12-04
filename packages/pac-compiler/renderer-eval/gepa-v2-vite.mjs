import {defineConfig} from 'vite'
import {lint,contrastRatio} from '@google/design.md/linter'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const themeId='virtual:pac-gepa-v2-themes'
function theme(id){
 const source=readFileSync(new URL('./gepa-v2-themes/'+id+'.md',import.meta.url),'utf8')
 const result=lint(source)
 if(result.findings.some(f=>f.severity==='error'||f.rule==='contrast-ratio'))throw Error('Invalid theme fixture '+id)
 function role(key){
  const props=result.designSystem.components.get(key)?.properties
  const [bg,fg]=['backgroundColor','textColor'].map(k=>props?.get(k))
  if(![bg,fg].every(x=>x?.type==='color'&&(x.a===undefined||x.a===1))||contrastRatio(bg,fg)<4.5)throw Error('Invalid role '+key)
  return {background:bg.hex,color:fg.hex}
 }
 return {panels:{ordinary:role('panel'),warning:role('panel-warning')},buttons:{primary:role('button-primary'),quiet:role('button-quiet')}}
}
if(!process.env.PAC_RENDERERS_DIST)throw Error('Set isolated PAC_RENDERERS_DIST')
export default defineConfig({
 base:'./',plugins:[{
  name:'eval-theme-packs',
  resolveId(id){if(id===themeId)return '\0'+themeId},
  load(id){if(id==='\0'+themeId)return 'export default '+JSON.stringify({fern:theme('fern'),ink:theme('ink')})}
 }],build:{outDir:process.env.PAC_RENDERERS_DIST,emptyOutDir:false,rollupOptions:{input:fileURLToPath(new URL('./gepa-v2.html',import.meta.url))}}
})
