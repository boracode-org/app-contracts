import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {compose} from './compose.mjs'
import {compileApp} from './compile.mjs'
import {validateProduct} from './product-contract.mjs'

const fragment='contracts/storefront.json'
const sha=b=>createHash('sha256').update(b).digest('hex')
const serialize=o=>JSON.stringify(o,null,2)+'\n'
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)
const exact=(o,keys)=>object(o)&&Object.keys(o).sort().join()===keys.sort().join()
function assert(ok,message){if(!ok)throw Error(message)}
const questions=[
 ['identity','What should shoppers see as the brand, headline and subheading?'],
 ['design','What colors communicate that identity? Provide six-digit hex for background, paper, ink and accent.'],
 ['presentation','Should the collection be editorial or system-style, illustrated or text-only? Choose card radius (0–40px), gap (8–48px), and a collection heading.'],
 ['interaction','After navigation, where should keyboard focus land? How long should the transition take (80–500ms)? Reduced motion stays enforced.']
]
function luminance(s){
 const rgb=s.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4)
 return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722
}
function contrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
export async function interview(rootFile){
 const composition=await compose(rootFile)
 assert(composition.product&&composition.provenance.imports.some(x=>x.path===fragment),'storefront authoring profile not available')
 return {schema:'pac.storefront.interview/v1',baseSha256:composition.provenance.rootSha256,questions}
}
export async function propose(rootFile,answers){
 assert(exact(answers,['schema','baseSha256','identity','design','presentation','interaction'])&&answers.schema==='pac.storefront.answers/v1','unsupported answers')
 assert(exact(answers.identity,['brand','hero','tagline'])&&exact(answers.interaction,['motionMs','navigationFocus']),'invalid identity or interaction answers')
 const composition=await compose(rootFile)
 assert(answers.baseSha256===composition.provenance.rootSha256,'stale authoring base: review the current contract first')
 const rootBytes=await readFile(rootFile)
 const root=JSON.parse(rootBytes)
 const pin=root.imports?.find(x=>x.path===fragment)
 assert(pin&&sha(rootBytes)===answers.baseSha256,'authoring requires a pinned direct storefront import')
 const sourceBytes=await readFile(join(dirname(rootFile),fragment))
 assert(sha(sourceBytes)===pin.sha256,'storefront changed while authoring')
 const source=JSON.parse(sourceBytes)
 const p=source.product
 p.brand=answers.identity.brand;p.hero=answers.identity.hero;p.tagline=answers.identity.tagline
 p.design=answers.design;p.presentation=answers.presentation
 p.interaction.motionMs=answers.interaction.motionMs;p.interaction.focus.navigation=answers.interaction.navigationFocus
 validateProduct(compileApp(composition.app).plan,p,composition.agent)
 for(const [foreground,background] of [[p.design.ink,p.design.background],[p.design.ink,p.design.paper],['#fffaeb',p.design.accent],['#fffbf0',p.design.accent],['#ffffff',p.design.accent],[p.design.ink,'#ede0b9']]){
  assert(contrast(foreground,background)>=4.5,'contrast must meet 4.5:1 for foreground '+foreground+' on '+background)
 }
 const storefront=serialize(source)
 const priorSha256=pin.sha256
 pin.sha256=sha(storefront)
 const updatedRoot=serialize(root)
 return {schema:'pac.authoring.draft/v1',baseSha256:answers.baseSha256,rootSha256:sha(updatedRoot),files:[
  {path:fragment,beforeSha256:priorSha256,sha256:pin.sha256,content:storefront},
  {path:'product.pac.json',beforeSha256:answers.baseSha256,sha256:sha(updatedRoot),content:updatedRoot}
 ]}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [root,answers,draft,...extra]=process.argv.slice(2)
  assert(root&&['product.pac.json'].includes(root.split('/').at(-1))&&Boolean(answers)===Boolean(draft)&&!extra.length,'Usage: author-storefront.mjs PATH/product.pac.json [answers.json new-draft.json]')
  if(answers){
   const input=await readFile(answers)
   assert(input.length<=16384,'answers exceed authoring limit')
   const result=await propose(root,JSON.parse(input))
   await writeFile(draft,serialize(result),{flag:'wx'})
   console.log(JSON.stringify({status:'draft_only',rootSha256:result.rootSha256,files:result.files.map(x=>x.path)}))
  }else console.log(serialize(await interview(root)).trimEnd())
 }catch(e){console.error(e.message);process.exitCode=1}
}
