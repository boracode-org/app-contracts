import React from 'react'
import {createRoot} from 'react-dom/client'
import {MessageProcessor} from '@a2ui/web_core'
import {basicCatalog} from '@a2ui/web_core/v0_9/basic_catalog'
import {A2uiSurface} from '@a2ui/react'
import {defineComponent,createLibrary,Renderer,createParser} from '@openuidev/react-lang'
import {z} from 'zod'
import {projectRoles} from '../gepa-v2-project.mjs'
import themes from 'virtual:pac-gepa-v2-themes'
const h=React.createElement
const root=createRoot(document.getElementById('root'))
const colors=hex=>'rgb('+hex.slice(1).match(/.{2}/g).map(x=>parseInt(x,16)).join(', ')+')'
const descend=node=>!node?[]:[node,...[...node.children,...(node.shadowRoot?[...node.shadowRoot.children]:[])].flatMap(descend)]
const findButton=id=>descend(document.querySelector(id)).find(x=>x.tagName==='BUTTON')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
let sequence=0
window.pacQuiz=async({fixture,actual})=>{
 const runId=String(++sequence)
 const allowed=new Set(fixture.allowed.action),theme=themes[fixture.theme],events=[]
 if(!theme)throw Error('Unknown theme')
 const artifact=projectRoles(fixture,actual,theme,allowed)
 const v=artifact.styles
 const processor=new MessageProcessor([basicCatalog],undefined,{outboundListener:e=>events.push(e),unifiedOutbound:true})
 processor.processMessages(artifact.a2ui)
 const lib=createLibrary({root:'PACStyledScreen',components:[defineComponent({
  name:'PACStyledScreen',description:'PAC registered design roles',
  props:z.object({title:z.string(),label:z.string(),action:z.string(),
   panel:z.enum(['ordinary','warning']),button:z.enum(['primary','quiet'])}),
  component:({props})=>h('div',{'data-openui-panel':true,style:theme.panels[props.panel]},h('h2',null,props.title),
   h('button',{style:theme.buttons[props.button],disabled:!allowed.has(props.action),onClick:()=>{if(allowed.has(props.action))events.push({openui:props.action})}},props.label))
 })]})
 const parsed=createParser(lib.toJSONSchema(),'PACStyledScreen').parse(artifact.roleOpenUI)
 root.render(h('main',{key:runId,'data-run':runId},
  h('section',{id:'a2ui',style:{...v.panel,'--a2ui-color-primary':v.button.background,'--a2ui-color-on-primary':v.button.color,'--a2ui-button-background':v.button.background,'--a2ui-color-on-secondary':v.button.color}},h(A2uiSurface,{surface:processor.getSurface('pac')})),
  h('section',{id:'openui'},h(Renderer,{response:artifact.roleOpenUI,library:lib,publishObservability:false}))))
 for(let i=0;i<35&&!(document.querySelector('main')?.dataset.run===runId&&findButton('#a2ui')&&findButton('#openui'));i++)await sleep(25)
 const a=findButton('#a2ui'),o=findButton('#openui')
 if(!a||!o)return {rendered:false}
 const measure=b=>{
  const panel=(b===a?document.querySelector('#a2ui'):document.querySelector('[data-openui-panel]'))
  return {button:getComputedStyle(b).backgroundColor,panel:getComputedStyle(panel).backgroundColor,label:b===a?descend(b).some(e=>e.textContent===fixture.label):b.textContent===fixture.label}
 }
 const aDOM=measure(a),oDOM=measure(o)
 a.click();o.click();await sleep(25)
 const expected={button:colors(v.button.background),panel:colors(v.panel.background)}
 const aReceipt=events.some(x=>!Object.hasOwn(x,'openui')&&JSON.stringify(x).includes('"'+actual.action+'"'))
 const oReceipt=events.some(x=>x.openui===actual.action)
 let blocked=false
 try{projectRoles(fixture,{...actual,action:'unscoped_action'},theme,allowed)}catch{blocked=true}
 return {rendered:true,expected,aDOM,oDOM,openUIParsed:!!parsed.root,correctA2UIVariant:a.classList.contains('a2ui-button-primary')===(artifact.surfaceKinds.button==='primary'),aReceipt,oReceipt,actionDenied:blocked}
}
