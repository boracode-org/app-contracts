import React from 'react';
import {Box,Text,render,useInput,useApp} from 'ink';
import {createSystem,client} from './system.mjs';
import {createController} from './workflow.mjs';
import {Workflow} from './view.mjs';
import {offlineDemo} from './notes.mjs';
const h=React.createElement, interactive=Boolean(process.stdin.isTTY)&&!process.argv.includes('--snapshot');
const controller=createController(client(createSystem().fetch));
function Command({shortcut,act,disabled,children}){
 useInput(key=>{if(key===shortcut&&!disabled)act()});
 return h(Text,{dimColor:disabled},'['+shortcut+'] '+children);
}
function Quit(){const {exit}=useApp();useInput((key,data)=>{if(key==='q'||data.escape)exit()});return h(Text,null,'[q] Quit')}
const renderers={Panel:({children})=>h(Box,{flexDirection:'column',paddingX:1},children),Label:({kind,children})=>h(Text,{bold:kind==='title',color:kind==='evidence'?'green':undefined},children),Action:interactive?Command:()=>null};
if(!interactive){
 await controller.run('recordConsent',{granted:true}); await controller.run('capture');
 await controller.run('score'); await controller.run('appointment',{},'manager');controller.notes(offlineDemo());
}
const view=render(h(React.Fragment,null,h(Workflow,{controller,renderers,runMerge:offlineDemo}),interactive&&h(Quit)),{exitOnCtrlC:true,patchConsole:false});
if(!interactive)view.unmount();
else await view.waitUntilExit();
