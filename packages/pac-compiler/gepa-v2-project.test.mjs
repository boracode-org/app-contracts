import test from 'node:test'
import assert from 'node:assert/strict'
import {projectRoles} from './gepa-v2-project.mjs'
const role=(background,color)=>({background,color})
const theme={panels:{ordinary:role('#ffffff','#111111'),warning:role('#fff1c7','#441100')},
 buttons:{primary:role('#112233','#ffffff'),quiet:role('#ddffee','#112233')}}
const fixture={selectionCatalog:{panels:{leaf:'ordinary',sand:'warning'},buttons:{sun:'primary',moon:'quiet'}},
 title:'Boundary "test"',label:'Read packet'}
const approve=new Set(['read_packet'])
const input={panel:'sand',button:'moon',action:'read_packet'}
test('the host, not the draft, maps role IDs and action to both renderer forms',()=>{
 const view=projectRoles(fixture,input,theme,approve)
 assert.deepEqual(view.styles,{panel:theme.panels.warning,button:theme.buttons.quiet})
 assert.equal(view.a2ui[1].updateComponents.components.find(x=>x.component==='Button').variant,'default')
 assert.match(view.roleOpenUI, /"warning", "quiet"/)
 assert.ok(view.roleOpenUI.includes(JSON.stringify(fixture.title)))
 assert.equal(projectRoles(fixture,{...input,button:'sun'},theme,approve).a2ui[1].updateComponents.components.find(x=>x.component==='Button').variant,'primary')
})
test('unknown action, role and style injection fail before output',()=>{
 for(const attack of [{...input,panel:'__proto__'},{...input,button:'url(x)'},{...input,action:'change_packet'},{...input,style:'#000'}])
   assert.throws(()=>projectRoles(fixture,attack,theme,approve))
 assert.throws(()=>projectRoles(fixture,input,{...theme,buttons:{quiet:role('url(x)','#fff000')}},approve),/opaque color pair/)
})
