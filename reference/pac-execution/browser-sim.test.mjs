import {test} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {browserStore} from './storage.mjs'
import {frontend,host,memory} from './runtime.mjs'
test('headless IndexedDB: portable command, offline pending and restart before replay',async()=>{
 const indexedDB=new IDBFactory()
 const common={mode:'connected',authorityId:'sim',session:{subject:'agent',scope:'demo'},allowed:()=>true}
 let device=await browserStore('pac-fixture',indexedDB)
 const c=frontend({...common,device})
 const draft={operation:'board.saveDraft',requestId:'1',input:{text:'draft'}}
 assert.equal((await c.invoke(draft)).state,'local-saved')
 assert.equal((await c.invoke({operation:'board.publish',requestId:'2',input:{text:'publish'}})).state,'queued')
 device.close()
 device=await browserStore('pac-fixture',indexedDB)
 assert.deepEqual(Object.values((await device.read()).drafts),['draft'])
 const authority=memory()
 const renewed=frontend({...common,device,primary:host({authorityId:'sim',store:authority,allowed:()=>true})})
 assert.equal((await renewed.replay())[0].state,'confirmed')
 assert.deepEqual((await device.read()).queue,{})
 assert.equal(Object.values((await authority.read()).outbox).length,1)
 device.close()
})
