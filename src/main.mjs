import React,{useSyncExternalStore,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createSystem,contract,client,bindSystem,bundles} from './system.mjs';
import {createController} from './workflow.mjs';
import {Workflow,domRenderers} from './view.mjs';
import {offlineDemo} from './notes.mjs';
import {persistPracticeNotes} from './persistence.mjs';
import './style.css';
import {verifyScenarios,graphqlInvoker} from './conformance.mjs';
const h=React.createElement;
let trace=[], subs=new Set();
const emit=event=>{trace=[...trace.slice(-7),event];for(const cb of subs)cb()};
const sub=cb=>{subs.add(cb);return()=>subs.delete(cb)};
const system=createSystem({observe:emit});
const controller=createController(client(system.fetch));
const resource=(label,href)=>h('a',{href:'./generated/'+href},label);
const focus=bundles['focus-ledger'],focusSystem=bindSystem(focus,{observe:emit});
const runFocus=client(focusSystem.fetch,undefined,focus);
function FocusPanel(){
 const [value,setValue]=useState({phase:'idle',completed:0}),[busy,setBusy]=useState(false),[message,setMessage]=useState('Start and finish a block. No timer or background effects.');
 const [next,setNext]=useState(0);
 async function command(name){
  if(busy)return;setBusy(true);
  try{const count=next+1;setNext(count);setValue(await runFocus(name,{commandId:'browser-'+count}));setMessage('Command accepted by the same runner as RideAlong.');}
  catch(e){setMessage(e.message)}
  finally{setBusy(false)}
 }
 return h('section',{className:'flow','aria-label':'Focus Ledger reference app'},
  h('p',{className:'eyebrow'},'REFERENCE APP 002'),h('h2',null,'Focus Ledger'),
  h('p',{className:'plain'},'A different app, contract, and role model. No changes to the runner.'),
  h('p',{className:'evidence'},'Phase: '+value.phase+' · Completed blocks: '+value.completed),
  h('button',{type:'button',disabled:busy,onClick:()=>void command('startBlock')},'Start focus block'),
  h('button',{type:'button',disabled:busy,onClick:()=>void command('finishBlock')},'Finish focus block'),
  h('p',{role:'status'},message));
}
function VerificationPanel(){
 const [result,set]=useState(null),[busy,setBusy]=useState(false);
 async function verify(){
  setBusy(true);set(null);
  try{
   const checks=[];
   for(const bundle of Object.values(bundles)){
    const {contract}=bundle;
    const rest=bindSystem(bundle),gql=bindSystem(bundle);
    for(const [runner,invoke] of [['REST',client(rest.fetch,undefined,bundle)],['GraphQL',graphqlInvoker(contract,gql.fetch)]]){
     const steps=await verifyScenarios(contract,invoke);
     checks.push({label:contract.title+' · '+runner,pass:steps.filter(s=>s.passed).length,total:steps.length});
    }
   }
   set(checks);
  }catch{set([])}finally{setBusy(false)}
 }
 const sum=key=>(result??[]).reduce((n,x)=>n+x[key],0);
 return h('section',{className:'flow','aria-label':'Browser conformance'},
  h('p',{className:'eyebrow'},'EXECUTABLE EVIDENCE'),h('h2',null,'Verify both contracts'),
  h('p',{className:'plain'},'Run their declared success and rejection scenarios inside this browser, in fresh runtimes. This does not change either interactive demo.'),
  h('button',{onClick:()=>void verify(),disabled:busy,type:'button'},busy?'Running…':'Run browser checks'),
  result&&h('p',{role:'status',className:'evidence'},result.length?sum('pass')+'/'+sum('total')+' browser checks passed.':'Verification could not complete.'),
  result?.length>0&&h('ul',{className:'trace'},result.map(x=>h('li',{key:x.label},h('strong',null,x.label),h('span',null,x.pass+'/'+x.total)))),
  h('p',{className:'plain'},'R1 · Runnable evidence. A0 · No agent benchmark yet. Build receipts are included; coding-session traces are not.'),
  h('div',{className:'links'},resource('Evidence levels','evidence-levels.json'),resource('Focus contract','focus-ledger/contract.json'),resource('Focus OpenAPI','focus-ledger/openapi.json'),resource('Cloud run receipts','conformance.json')));
}
function App(){
 const events=useSyncExternalStore(sub,()=>trace);
 return h(React.Fragment,null,
 h('header',null,h('span',null,'BORACODE / APP CONTRACTS'),h('span',{className:'badge'},'LAB • v'+contract.contractVersion)),
 h('main',null,
 h('div',{className:'hero'},
 h('p',{className:'eyebrow'},'REFERENCE APP 001'),
 h('h1',null,'One contract.',h('br'),h('em',null,'More than one runtime.')),
 h('p',null,'Run the same RideAlong workflow here or on a Node server. On this page, the backend executes inside your browser. No account, microphone, or model required.'),
 h('div',{className:'chips'},h('span',null,'IN-BROWSER BACKEND'),h('span',null,'REACT · DOM / TUI / MEMORY'),h('span',null,'SYNTHETIC DATA ONLY'))),
 h('div',{className:'grid'},
 h(Workflow,{controller,renderers:domRenderers,runMerge:()=>window.indexedDB?persistPracticeNotes(window.indexedDB):offlineDemo()}),
 h('aside',null,
 h('section',{className:'module'},h('p',{className:'eyebrow'},'03 / TELEMETRY'),h('h2',null,'Operation trace'),
 h('p',null,'Only the operation name, interface, outcome, and timing. No input or transcript.'),
 h('ol',{className:'trace','aria-label':'Operation trace'},events.map(({operation,surface,outcome,durationMs},i)=>h('li',{key:i},h('strong',null,operation),h('span',null,surface+' · '+outcome+' · '+durationMs.toFixed(1)+' ms'))))),
 h('section',{className:'module'},h('p',{className:'eyebrow'},'04 / GENERATED'),h('h2',null,'Read the contract'),
 h('div',{className:'links'},resource('App Contract','ridealong.json'),resource('OpenAPI','openapi.json'),resource('GraphQL','schema.graphql'),resource('MCP tools','mcp-tools.json')),
 h('p',null,'Consent and scores are authoritative. Only independent practice notes merge. Fixture state resets on reload; practice notes are stored in this browser.')))),
 h('div',{className:'grid proof'},h(FocusPanel),h(VerificationPanel)),
 h('footer',null,'REFERENCE IMPLEMENTATION · OPEN SOURCE · NO CUSTOMER DATA · ',h('a',{href:'./compiler/page.html'},'PAC Compiler Lab'))));
}
createRoot(document.getElementById('root')).render(h(App));
