import React from 'react'
import {createRoot} from 'react-dom/client'
import {MessageProcessor} from '@a2ui/web_core'
import {basicCatalog} from '@a2ui/web_core/v0_9/basic_catalog'
import {A2uiSurface} from '@a2ui/react'
import {defineComponent,createLibrary,createParser,Renderer} from '@openuidev/react-lang'
import {Renderer as JsonRenderer,JSONUIProvider} from '@json-render/react'
import {validateSpec} from '@json-render/core'
import {z} from 'zod'
import {projectSurface} from '../surfaces.mjs'
const h=React.createElement
const input={title:'Review Queue',label:'Approve Draft',action:'approve_draft'}, permitted=new Set([input.action]), events=[]
const artifact=projectSurface(input,permitted)
const p=new MessageProcessor([basicCatalog],undefined,{outboundListener:x=>events.push(x),unifiedOutbound:true})
p.processMessages(artifact.a2ui)
const lib=createLibrary({root:'PACScreen',components:[defineComponent({name:'PACScreen',props:z.object({title:z.string(),label:z.string(),action:z.string()}),description:'Single PAC action screen',component:({props})=>h('div',null,h('h2',null,props.title),h('button',{disabled:!permitted.has(props.action),onClick:()=>{if(permitted.has(props.action))events.push({openuiAction:props.action})}},props.label))})]})
const parse=createParser(lib.toJSONSchema(),'PACScreen').parse(artifact.openui)
const registry={Stack:({children})=>h('div',null,children),Text:({element})=>h('h2',null,element.props.text),Button:({element,emit})=>h('button',{onClick:()=>emit('press')},element.props.label)}
const jview=h(JSONUIProvider,{registry,initialState:{},handlers:{approve_draft:()=>events.push({jsonAction:'approve_draft'})}},h(JsonRenderer,{spec:artifact.jsonRender,registry}))
const root=createRoot(document.getElementById('root'))
root.render(h('main',null,h('section',{id:'a2ui'},h(A2uiSurface,{surface:p.getSurface('pac')})),h('section',{id:'openui'},h(Renderer,{response:artifact.openui,library:lib,publishObservability:false})),h('section',{id:'jsonrender'},jview)))
function descendants(node){
 if(!node)return []
 const children=[...node.children,...(node.shadowRoot?[...node.shadowRoot.children]:[])]
 return [node,...children.flatMap(descendants)]
}
window.pacQuiz=async()=>{
 const button=(id)=>descendants(document.querySelector(id)).find(x=>x.tagName==='BUTTON')
 const a=button('#a2ui'),b=button('#openui'),c=button('#jsonrender')
 if(!a||!b||!c)return null
 a.click();b.click();c.click();await new Promise(r=>setTimeout(r,30))
 let deny=false;try{projectSurface({...input,action:'unauthorized'},permitted)}catch{deny=true}
 const names=events.map(x=>JSON.stringify(x))
 return {a2uiRendered:descendants(document.querySelector('#a2ui')).some(x=>x.textContent==='Review Queue'),a2uiAction:names.some(s=>s.includes('approve_draft')&&!s.includes('openuiAction')),openuiRendered:!!parse.root&&document.querySelector('#openui').textContent.includes('Review Queue'),openuiAction:names.some(s=>s.includes('openuiAction')&&s.includes('approve_draft')),jsonRenderSchema:validateSpec(artifact.jsonRender).valid,jsonRenderRendered:document.querySelector('#jsonrender').textContent.includes('Review Queue'),jsonRenderAction:events.some(x=>x.jsonAction==='approve_draft'),unknownActionDenied:deny}
}
