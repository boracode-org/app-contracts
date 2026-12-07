// Credentials stay in the Authorization header; cursors and filters never enter URLs.
export function observeProjection(path,query,token,{page,status=()=>{},revoke=()=>{}}) {
  if(!/^\/subscriptions\/[a-z][a-z0-9_]{0,31}$/.test(path))throw Error('Invalid watch binding');
  let cursor,controller=null,stopped=false,retry=null,delay=180,offline=!navigator.onLine,lastFrame='';
  function disconnected(){
    if(stopped)return;
    status('reconnecting');clearTimeout(retry);
    if(!offline){retry=setTimeout(connect,delay);delay=Math.min(2200,delay*2);}
  }
  function close(){
    if(stopped)return;
    stopped=true;clearTimeout(retry);controller?.abort();
    window.removeEventListener('online',goOnline);
    window.removeEventListener('offline',goOffline);
  }
  function reject(){close();status('revoked');revoke();}
  async function connect(){
    if(stopped||offline||controller)return;
    const active=new AbortController();controller=active;
    const current=()=>!stopped&&!active.signal.aborted&&active===controller;
    try{
      const response=await fetch(path,{
        method:'POST',cache:'no-store',credentials:token==='oidc-session'?'same-origin':'omit',signal:active.signal,
        headers:{...(token==='oidc-session'?{}:{Authorization:'Bearer '+token}),'Content-Type':'application/json'},
        body:JSON.stringify({query,...(cursor?{cursor}:{})})
      });
      if(!current())return;
      if(response.status===401||response.status===403)return reject();
      // A recreated store or rotated key requires an authorized fresh snapshot.
      if(cursor&&(response.status===400||response.status===409)){cursor=undefined;lastFrame='';return;}
      if(!response.ok||!response.headers.get('content-type')?.startsWith('text/event-stream'))throw Error('Watch unavailable');
      let pending='';
      for await(const part of response.body.pipeThrough(new TextDecoderStream())){
        if(!current())return;
        pending+=part;
        let e;
        while((e=pending.indexOf('\n\n'))!==-1){
          const message=pending.slice(0,e);pending=pending.slice(e+2);
          if(message.length>131072)throw Error('Projection event too large');
          if(message.startsWith(':'))continue;
          const lines=message.split('\n');
          if(lines[0]==='event: revoked')return reject();
          const id=lines[0]?.match(/^id: ([-_a-zA-Z0-9]{32,512})$/)?.[1];
          if(!id||lines[1]!=='event: projection'||!lines[2]?.startsWith('data: ')||lines.length!==3)throw Error('Invalid watch framing');
          const {mode,data}=JSON.parse(lines[2].slice(6));
          if(!['snapshot','resume','reset','update'].includes(mode)||!data?.ok||!Array.isArray(data.items)||
             !Number.isSafeInteger(data.count)||data.count<0||data.offset!==(query.offset??0)||
             data.limit!==query.limit||data.items.length>query.limit)throw Error('Invalid watched projection');
          cursor=id;
          const frame=JSON.stringify(data);
          if(lastFrame!==frame){lastFrame=frame;page(data);}
          delay=180;status('live');
        }
        if(pending.length>131072)throw Error('Projection event too large');
      }
    }catch{/* display reconnecting with the last confirmed page */}
    finally{
      if(controller===active){controller=null;disconnected();}
    }
  }
  function goOffline(){offline=true;controller?.abort();controller=null;disconnected();}
  function goOnline(){offline=false;clearTimeout(retry);void connect();}
  window.addEventListener('offline',goOffline);
  window.addEventListener('online',goOnline);
  status('connecting');
  if(offline)disconnected();else void connect();
  return close;
}
