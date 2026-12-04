const worker = new Worker('./worker.js');
const pending = new Map();
const checks = [];
let sequence = 0;
const request = (method,path,body='') => new Promise((resolve,reject) => {
  const id=++sequence;
  pending.set(id,resolve);
  worker.postMessage({id,method,path,body});
  setTimeout(() => { if(pending.delete(id)) reject(Error('request timeout')); },5000);
});
worker.onmessage=({data})=>{const cb=pending.get(data.id);if(cb){pending.delete(data.id);cb(data);}};
worker.onerror=(event)=>{document.querySelector('#result').textContent=event.message;};
const check=(condition,name)=>{if(!condition)throw Error(name);checks.push(name);};
const get=(key)=>request('GET','/v1.0/state/local/'+key);
const write=(batch)=>request('POST','/v1.0/state/local',JSON.stringify(batch));
const run=async()=>{
 const start=performance.now();
 check((await request('GET','/v1.0/healthz')).status===204,'Go WASM Worker health 204');
 const healthMs = +(performance.now()-start).toFixed(2);
 if(location.search==='?write'){
   check((await get('task')).status===204,'missing state returns 204');
   check((await write([{key:'task',value:{scope:'PAC',status:'offline'}},{key:'null',value:null}])).status===204,'atomic two-record batch committed');
   const got=await get('task');
   check(got.status===200&&JSON.parse(got.body).status==='offline','read back round trip');
   check((await get('null')).body==='null','stored null differs from missing');
   check((await write([{key:'not-written',value:1},{key:'bad/key',value:2}])).status===400 && (await get('not-written')).status===204,'invalid batch leaves no partial writes');
   for(const [method,path] of [
    ['GET','/v1.0/state/postgres/test'],
    ['GET','/v1.0/secrets/local/secret'],
    ['POST','/v1.0/invoke/remote/method/execute'],
    ['POST','/v1.0/bindings/remote'],
    ['POST','/v1.0/publish/remote/topic'],
    ['GET','https://blocked.invalid/v1.0/healthz'],
   ]){
    const got=await request(method,path);
    check(got.status===403&&JSON.parse(got.body).errorCode==='PAC_CAPABILITY_NOT_BROWSER_LOCAL','denied '+path);
   }
 } else {
   check(location.search==='?reload','reload phase URL');
   const got=await get('task');
   check(got.status===200&&JSON.parse(got.body).scope==='PAC','state survives full document reload into fresh Worker');
   check((await request('DELETE','/v1.0/state/local/task')).status===204 && (await get('task')).status===204,'delete isolated test record');
 }
 return {mode:'dedicated-worker-go-wasm-indexeddb',phase:location.search,healthMs,checks,userAgent:navigator.userAgent};
};
window.result=null;
run().then(result=>{window.result=result;document.querySelector('#result').textContent=JSON.stringify(result,null,2);},err=>{window.result={error:String(err),checks};document.querySelector('#result').textContent=JSON.stringify(window.result,null,2);});
