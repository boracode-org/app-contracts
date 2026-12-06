// Fetch-standard adapter. Route claims must come from the host's authentication, never JSON.
const readPath = /^\/queries\/([a-z][a-z0-9_]{0,31})$/;
const writePath = /^\/commands\/([a-z][a-z0-9_]{0,31})(\/(?:revision|pending|resolve))?$/;
const MAX_BODY = 16_384;
const response = (status, body, more = {}) => new Response(JSON.stringify(body), {
  status,
  headers: {'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',...more}
});

async function jsonBody(request, prefix) {
  if (!request.body || !/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('content-type') ?? ''))
    return {status:415,code:prefix+'_CONTENT_TYPE'};
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared)>MAX_BODY))
    return {status:413,code:prefix+'_BODY_SIZE'};
  const reader = request.body.getReader();
  const utf8 = new TextDecoder('utf-8',{fatal:true});
  let seen = 0, raw = '';
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      seen += value.byteLength;
      if (seen > MAX_BODY) {
        void reader.cancel().catch(() => {});
        return {status:413,code:prefix+'_BODY_SIZE'};
      }
      raw += utf8.decode(value,{stream:true});
    }
    return {value:JSON.parse(raw+utf8.decode())};
  } catch {
    return {status:400,code:prefix+'_INPUT'};
  } finally {
    reader.releaseLock();
  }
}
function createJSONHandler(engine, authenticate, write) {
  const prefix=write?'COMMAND':'QUERY', path=write?writePath:readPath;
  if (typeof engine?.run !== 'function' || typeof authenticate !== 'function')
    throw Error('Query engine and host authentication are required');
  return async request => {
    const url = new URL(request.url);
    const match = path.exec(url.pathname);
    if (!match) return response(404,{ok:false,code:'NOT_FOUND'});
    if (request.method !== 'POST') return response(405,{ok:false,code:prefix+'_METHOD'},{Allow:'POST'});
    let actor;
    try { actor = await authenticate(request); }
    catch { return response(503,{ok:false,code:'AUTH_UNAVAILABLE'}); }
    if (!actor) return response(401,{ok:false,code:'AUTH_REQUIRED'});
    if (url.search) return response(400,{ok:false,code:prefix+'_INPUT'});
    const parsed = await jsonBody(request,prefix);
    if (parsed.status) return response(parsed.status,{ok:false,code:parsed.code});
    const operation=write&&match[2]?match[2].slice(1):'run';
    const body=typeof engine[operation]==='function'
      ?engine[operation](actor,match[1],parsed.value):{ok:false,code:operation==='revision'?'COMMAND_UNAVAILABLE':'NOT_FOUND'};
    const statuses=write?{COMMAND_DENIED:403,COMMAND_INPUT:400,COMMAND_STALE:409,COMMAND_KEY_REUSED:409,COMMAND_TARGET_MISMATCH:409,COMMAND_UNAVAILABLE:503,NOT_FOUND:404}:
      {QUERY_DENIED:403,QUERY_INPUT:400};
    const status=body.ok?(write&&operation==='run'&&(body.job?.status==='pending'||body.effect?.dueAt!==undefined)?202:200):Object.hasOwn(statuses,body.code)?statuses[body.code]:write?422:400;
    return response(status,body);
  };
}

export const createQueryFetchHandler=(engine,hostAuthentication)=>createJSONHandler(engine,hostAuthentication,false);
export const createCommandFetchHandler=(engine,hostAuthentication)=>createJSONHandler(engine,hostAuthentication,true);
