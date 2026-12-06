import {createCipheriv,createDecipheriv,createHash, randomBytes} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {openSubscriptionStore} from './subscription-sqlite.mjs';
import {shape} from './query-runtime.mjs';
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const lineLimit=131072;

export function bindSubscriptions(plan,path,query,authenticate,config) {
  if(!hex(config.cursorKey))throw Error('Subscription host requires an explicit persistent cursor key');
  const store=openSubscriptionStore(path,plan);
  const key=Buffer.from(config.cursorKey,'hex'), watches=new Map(plan.subscriptions.map(w=>[w.name,w]));
  const broker=makeBroker(config.broker,config.brokerToken,store.epoch);
  let alive=true,draining=false,retry=null;
  const clients=new Set();
  async function drain(){
    if(draining||!alive)return;
    draining=true;
    try {
      for(let i=0;alive&&i<8;i++){
        const pending=store.pending();
        if(pending===null) break;
        await broker.publish(pending);
        if(alive)store.acknowledge(pending);
      }
    } catch { /* retained in the authoritative journal for retry */ }
    finally {
      draining=false;
      if(alive&&store.pending()!==null&&!retry){
        retry=setTimeout(()=>{retry=null;void drain();},750);
        retry.unref?.();
      }
    }
  }
  const closeClient=client=>{clients.delete(client);client.res.end();};
  const stable=canonical=>digest([store.epoch,plan.queryPlanSha256,canonical]);
  function seal(scope,head,last) {
    const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(scope,'hex'));
    const encrypted=Buffer.concat([cipher.update(JSON.stringify([head,last])),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
  }
  function unseal(scope,value) {
    if(typeof value!=='string'||!/^[-_a-zA-Z0-9]{32,512}$/.test(value))return null;
    try{
      const raw=Buffer.from(value,'base64url'), cipher=createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));
      cipher.setAAD(Buffer.from(scope,'hex'));
      cipher.setAuthTag(raw.subarray(12,28));
      const [head,last]=JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString());
      return Number.isSafeInteger(head)&&head>=0&&hex(last)?{head,last}:null;
    }catch{return null;}
  }
  function deliver(c,first=false){
    const actor=authenticate(c.headers);
    if(!actor||stable([c.watch.name,actor.tenant,actor.id,actor.role,c.input])!==c.scope){
      c.res.write('event: revoked\ndata: {}\n\n');closeClient(c);return;
    }
    const snapshot=store.snapshot(query,actor,c.watch.query,c.input);
    if(!snapshot.data){closeClient(c);return;}
    const {head,data}=snapshot, last=digest(data);
    // Each broker message is only a wake-up. Its claimed sequence is never
    // rendered; a single authority transaction supplies both watermark and page.
    if(head<c.head||!first&&last===c.last)return;
    const mode=first?(c.head<0?'snapshot':last!==c.last&&head-c.head>c.watch.replayWindow?'reset':'resume'):'update';
    if(!first&&c.last===last)return;
    c.head=head;c.last=last;
    const cursor=seal(c.scope,head,last);
    const event='id: '+cursor+'\nevent: projection\ndata: '+JSON.stringify({mode,data})+'\n\n';
    if(Buffer.byteLength(event)>lineLimit||!c.res.write(event))closeClient(c);
  }
  function processDue(){
    if(!alive||!broker.isReady()||!config.dispatchDue)return;
    try{if(config.dispatchDue())void drain();}
    catch{/* Committed stages remain durable and will be reconciled on the next heartbeat. */}
  }
  const onSignal=()=>{
    for(const c of clients)try{deliver(c);}catch{closeClient(c);}
    processDue();
  };
  broker.onSignal(onSignal);
  broker.onDisconnect(()=>{for(const c of clients)closeClient(c);});
  const heartbeat=setInterval(()=>{
    for(const c of clients)try{
      if(!authenticate(c.headers)){
        c.res.write('event: revoked\ndata: {}\n\n');closeClient(c);
      }else if(!c.res.write(': keepalive\n\n'))closeClient(c);
    }catch{closeClient(c);}
    processDue();
  },5000);
  heartbeat.unref?.();
  setImmediate(()=>void drain());
  const respond=async(req,res)=>{
    const json=(status,code)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify({ok:false,code}));
    const headers=new Headers(req.headers);
    const actor=authenticate(headers);
    if(!actor)return json(401,'AUTH_REQUIRED');
    const name=/^\/subscriptions\/([a-z][a-z0-9_]{0,31})$/.exec(req.url)?.[1],w=watches.get(name);
    if(!w||req.method!=='POST')return json(404,'SUBSCRIPTION_NOT_FOUND');
    if(!w.roles.includes(actor.role))return json(403,'SUBSCRIPTION_DENIED');
    if(!broker.isReady())return json(503,'SUBSCRIPTION_UNAVAILABLE');
    if(req.headers['content-type']!=='application/json')return json(415,'JSON_REQUIRED');
    const chunks=[];let size=0;
    for await(const part of req){size+=part.length;if(size>8192)return json(413,'TOO_LARGE');chunks.push(part);}
    let request;
    try{request=JSON.parse(Buffer.concat(chunks).toString());}catch{return json(400,'SUBSCRIPTION_INPUT');}
    if(!shape(request,['query'],['cursor'])||!request.query||typeof request.query!=='object'||
       !Number.isInteger(request.query.limit)||request.query.limit<1||request.query.limit>w.maxPage||
       !query.run(actor,w.query,request.query).ok)return json(400,'SUBSCRIPTION_INPUT');
    if(clients.size>=32||[...clients].filter(c=>c.actor.id===actor.id&&c.actor.tenant===actor.tenant).length>=8)
      return json(503,'SUBSCRIPTION_LIMIT');
    const input=request.query, scope=stable([w.name,actor.tenant,actor.id,actor.role,input]);
    const previous=request.cursor!==undefined?unseal(scope,request.cursor):null;
    if(request.cursor!==undefined&&!previous)return json(400,'SUBSCRIPTION_CURSOR');
    if(previous&&store.snapshot(query,actor,w.query,input).head<previous.head)return json(409,'SUBSCRIPTION_CURSOR');
    const c={watch:w,headers,scope,actor,head:previous?.head??-1,last:previous?.last,res,input};
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'});
    clients.add(c);
    res.once('close',()=>clients.delete(c));
    try{deliver(c,true);}catch{closeClient(c);}
  };
  return Object.freeze({respond,committed:()=>void drain(),close(){
    if(!alive)return;
    alive=false;clearInterval(heartbeat);clearTimeout(retry);
    for(const c of clients)closeClient(c);
    broker.close();store.close();
  }});
}

function makeBroker(base,token,epoch) {
  const emitter=new EventEmitter();
  const onSignal=fn=>emitter.on('signal',fn);
  if(!base)return {onSignal,isReady:()=>true,onDisconnect(){},publish:async()=>{emitter.emit('signal');},close(){}};
  if(!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(base)||!hex(token))throw Error('Invalid Dapr broker reference profile');
  const stop=new AbortController(), headers={Authorization:'Bearer '+token};
  let ready=false;
  const add={...headers,'Content-Type':'application/json'};
  async function listen(){
    while(!stop.signal.aborted){
      try{
        const response=await fetch(base+'/watch',{headers,signal:stop.signal});
        if(!response.ok)throw Error('Dapr subscription unavailable');
        let pending='';
        for await(const part of response.body.pipeThrough(new TextDecoderStream())){
          pending+=part;
          if(pending.length>4096)throw Error('Invalid broker framing');
          let cut;
          while((cut=pending.indexOf('\n'))>=0){
            const item=JSON.parse(pending.slice(0,cut));pending=pending.slice(cut+1);
            if(item.ready){ready=true;emitter.emit('signal');}
            if(item.epoch===epoch&&Number.isSafeInteger(item.head)&&item.head>=0)emitter.emit('signal');
          }
        }
      }catch{/* unhealthy broker must not fall back to local push */}
      if(ready&&!stop.signal.aborted)emitter.emit('disconnect');
      ready=false;
      if(!stop.signal.aborted)await new Promise(r=>setTimeout(r,250));
    }
  }
  void listen();
  return {onSignal,isReady:()=>ready,onDisconnect:fn=>emitter.on('disconnect',fn),async publish(head){
    if(!ready)throw Error('Dapr subscriber unavailable');
    const r=await fetch(base+'/publish',{method:'POST',headers:add,body:JSON.stringify({epoch,head}),signal:AbortSignal.timeout(2000)});
    if(!r.ok)throw Error('Dapr publish failed');
  },close:()=>stop.abort()};
}
