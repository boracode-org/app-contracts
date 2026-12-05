#!/usr/bin/env node
import {join} from 'node:path'
import {homedir} from 'node:os'
import {Launcher} from './catalog.mjs'
import {serve} from './server.mjs'
const help='pac serve [PORT] | connect URL | catalog | install ID@VERSION SHA256 CATALOG_URL | installed | run ID@VERSION INPUT'
const send=x=>console.log(JSON.stringify(x,null,2))
const args=process.argv.slice(2)
try{
 if(!args.length||['help','--help'].includes(args[0])){send({usage:help});process.exit(0)}
 const [cmd,...rest]=args
 if(cmd==='serve'){
   const port=rest.length?Number(rest[0]):4316
   if(!Number.isInteger(port)||port<0||port>65535||rest.length>1)throw Error(help)
   const s=await serve({port});send({status:'listening',url:s.url})
   for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>s.close())
 }else{
   const home=process.env.PAC_HOME??join(homedir(),'.pac'), l=new Launcher(home)
   try{
     if(cmd==='connect'&&rest.length===1)send(await l.connect(rest[0]))
     else if(cmd==='catalog'&&!rest.length)send(await l.catalog())
     else if(cmd==='installed'&&!rest.length)send(l.installed())
     else if(cmd==='install'&&rest.length===3)send(await l.install(...rest))
     else if(cmd==='run'&&rest.length===2)send(l.run(...rest))
     else throw Error(help)
   }finally{l.close()}
 }
}catch(e){process.exitCode=1;console.error(JSON.stringify({status:'failed',error:e.message}))}
