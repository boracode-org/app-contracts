// Fetch-standard adapter. Route claims must come from the host's authentication, never JSON.
const path = /^\/queries\/([a-z][a-z0-9_]{0,31})$/;
const MAX_BODY = 16_384;
const response = (status, body, more = {}) => new Response(JSON.stringify(body), {
  status,
  headers: {'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',...more}
});

async function jsonBody(request) {
  if (!request.body || !/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('content-type') ?? ''))
    return {status:415,code:'QUERY_CONTENT_TYPE'};
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared)>MAX_BODY))
    return {status:413,code:'QUERY_BODY_SIZE'};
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
        return {status:413,code:'QUERY_BODY_SIZE'};
      }
      raw += utf8.decode(value,{stream:true});
    }
    return {value:JSON.parse(raw+utf8.decode())};
  } catch {
    return {status:400,code:'QUERY_INPUT'};
  } finally {
    reader.releaseLock();
  }
}
export function createQueryFetchHandler(engine, authenticate) {
  if (typeof engine?.run !== 'function' || typeof authenticate !== 'function')
    throw Error('Query engine and host authentication are required');
  return async request => {
    const url = new URL(request.url);
    const match = path.exec(url.pathname);
    if (!match) return response(404,{ok:false,code:'NOT_FOUND'});
    if (request.method !== 'POST') return response(405,{ok:false,code:'QUERY_METHOD'},{Allow:'POST'});
    let actor;
    try { actor = await authenticate(request); }
    catch { return response(503,{ok:false,code:'AUTH_UNAVAILABLE'}); }
    if (!actor) return response(401,{ok:false,code:'AUTH_REQUIRED'});
    if (url.search) return response(400,{ok:false,code:'QUERY_INPUT'});
    const parsed = await jsonBody(request);
    if (parsed.status) return response(parsed.status,{ok:false,code:parsed.code});
    const body = engine.run(actor,match[1],parsed.value);
    return response(body.ok ? 200 : body.code === 'QUERY_DENIED' ? 403 : 400,body);
  };
}
