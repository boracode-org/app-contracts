import {projectSurface} from './surfaces.mjs'

const keys=['action','button','panel']
const hex=/^#[0-9a-f]{6}$/i
export function projectRoles(fixture,decision,approvedTheme,permitted){
 if(!decision||Object.keys(decision).sort().join()!==keys.join())throw Error('Expected only approved role/action fields')
 const {panels,buttons}=fixture.selectionCatalog
 const pick=(catalog,id,allowed)=>{
  if(typeof id!=='string'||!Object.hasOwn(catalog,id)||!allowed.includes(catalog[id]))throw Error('Unknown style role ID')
  return catalog[id]
 }
 const panel=pick(panels,decision.panel,['ordinary','warning'])
 const button=pick(buttons,decision.button,['primary','quiet'])
 const {title,label}=fixture
 const format=projectSurface({title,label,action:decision.action},permitted)
 const style=(group,key)=>{
  if(!Object.hasOwn(group,key))throw Error('Missing registered theme role')
  const value=group[key]
  if(typeof value?.background!=='string'||typeof value?.color!=='string'||!hex.test(value.background)||!hex.test(value.color))throw Error('Theme must be a registered opaque color pair')
  return {background:value.background,color:value.color}
 }
 const a2uiButton=format.a2ui[1].updateComponents.components.find(c=>c.component==='Button')
 a2uiButton.variant=button==='primary'?'primary':'default'
 return {
  ...format, action:decision.action, tokens:{panel:decision.panel,button:decision.button},
  styles:{panel:style(approvedTheme.panels,panel),button:style(approvedTheme.buttons,button)},
  surfaceKinds:{panel,button},
  roleOpenUI:`root = PACStyledScreen(${[title,label,decision.action,panel,button].map(x=>JSON.stringify(x)).join(', ')})\n`,
 }
}
