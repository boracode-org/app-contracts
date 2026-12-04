/* Dedicated Worker: Go decides capability; IDB is the only state host. */
importScripts('./wasm_exec.js');

const openStore = () => new Promise((resolve,reject) => {
  const req = indexedDB.open('pac-dapr-browser-v1',1);
  req.onupgradeneeded = () => req.result.createObjectStore('state');
  req.onsuccess = () => resolve(req.result);
  req.onerror = req.onblocked = () => reject(Error('storage unavailable'));
});

const ready = (async () => {
  const go = new Go();
  const blob = await fetch('./profile.wasm');
  const mod = await WebAssembly.instantiateStreaming(blob,go.importObject);
  void go.run(mod.instance);
  if (typeof self.pacDaprPlan !== 'function') throw Error('WASM ABI not registered');
  const db = await openStore();
  db.onversionchange = () => db.close();
  return db;
})();
// Avoid an unhandled startup rejection before the first client asks for health.
void ready.catch(() => {});

const fail = (status,errorCode) => ({status, body:JSON.stringify({errorCode})});
const respond = (status,body='') => ({status,body});
function storage(db,plan) {
  return new Promise((resolve,reject) => {
    const txn = db.transaction('state',plan.op==='get'?'readonly':'readwrite');
    const s = txn.objectStore('state');
    let result;
    if (plan.op === 'put') for (const {key,json} of plan.items) s.put(json,key);
    else if (plan.op === 'get') {
      const req = s.get(plan.key);
      req.onsuccess = () => { result = req.result; };
    }
    else if (plan.op === 'delete') s.delete(plan.key);
    else { txn.abort(); reject(Error('unsupported operation')); return; }
    txn.onabort = txn.onerror = () => reject(Error('transaction failed'));
    txn.oncomplete = () => resolve(result);
  });
}

self.onmessage = async ({data}) => {
  const {id,method,path,body=''} = data ?? {};
  const reply = (result) => self.postMessage({id,...result});
  if (!Number.isSafeInteger(id)||typeof method!=='string'||typeof path!=='string'||typeof body!=='string') {
    reply(fail(400,'PAC_INVALID_REQUEST'));
    return;
  }
  try {
    const db = await ready;
    const plan = JSON.parse(self.pacDaprPlan(method,path,body));
    if (!plan.op) { reply(respond(plan.status,plan.body)); return; }
    const result = await storage(db,plan);
    reply(plan.op==='get' && result!==undefined?respond(200,result):respond(204));
  } catch {
    reply(fail(503,'PAC_BROWSER_RUNTIME_UNAVAILABLE'));
  }
};
