// Proposed PAC identity boundary. Server-only; not an OAuth/OIDC client or a session store.
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

const id = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(x);
const base64 = x => typeof x === 'string' && /^[A-Za-z0-9_-]+$/.test(x);
const parse = x => JSON.parse(Buffer.from(x, 'base64url').toString('utf8'));
const trustedPath = /^\/(?:[a-z][a-z0-9_-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.:-]{0,95})*)?$/;

export function permittedReturnPath(value, allowedPaths) {
  return typeof value === 'string' && trustedPath.test(value) && allowedPaths.includes(value)
    ? value : null;
}

// issuer, audience, key and bindings are immutable trusted configuration. The browser
// cannot set role/tenant/id. `nonce` is supplied by the trusted login transaction.
export function bindIdentityVerifier({ issuer, audience, kid, jwk, bindings, now }) {
  if (!validIssuer(issuer) || !id(audience) || !id(kid) ||
      jwk.kty !== 'RSA' || jwk.kid !== kid || jwk.alg !== 'RS256' || jwk.use !== 'sig')
    throw Error('Invalid PAC identity configuration');
  const key = createPublicKey({ key: {kty: 'RSA', n: jwk.n, e: jwk.e}, format: 'jwk' });
  if (key.asymmetricKeyDetails.modulusLength < 2048) throw Error('Invalid PAC identity key');
  const actors = new Map();
  for (const { subject, id: actorId, tenant, role } of bindings) {
    if (!id(subject) || !id(actorId) || !id(tenant) || !id(role) || actors.has(subject))
      throw Error('Invalid PAC principal binding');
    actors.set(subject, Object.freeze({id: actorId, tenant, role}));
  }
  return (token, nonce) => {
    try {
      if (typeof token !== 'string' || token.length > 8192 || !base64(nonce)) return null;
      const parts = token.split('.');
      if (parts.length !== 3 || !parts.every(base64)) return null;
      const [header, payload, signature] = parts;
      const {alg, kid: keyId, ...rest} = parse(header);
      // This profile supports no optional JOSE parameters that can change verification.
      if (alg !== 'RS256' || keyId !== kid || Object.keys(rest).some(k => k !== 'typ') ||
          (rest.typ !== undefined && rest.typ !== 'JWT') ||
          !verify('RSA-SHA256', Buffer.from(header + '.' + payload), key, Buffer.from(signature,'base64url')))
        return null;
      const p = parse(payload);
      // This profile intentionally supports only an exact, single audience.
      const t = now(), audiences = Array.isArray(p.aud) ? p.aud : [p.aud];
      if (p.iss !== issuer || audiences.length !== 1 || audiences[0] !== audience ||
          (p.azp !== undefined && p.azp !== audience) || p.nonce !== nonce ||
          !Number.isSafeInteger(t) || !Number.isSafeInteger(p.exp) || p.exp <= t ||
          !Number.isSafeInteger(p.iat) || p.iat > t || p.iat >= p.exp ||
          (p.nbf !== undefined && (!Number.isSafeInteger(p.nbf) || p.nbf > t)))
        return null;
      return actors.get(p.sub) ?? null;
    } catch { return null; }
  };
}

function validIssuer(value) {
  try {
    const url=new URL(value);
    return url.protocol==='http:'&&url.hostname==='127.0.0.2'&&!!url.port&&
      !url.username&&!url.password&&!url.search&&!url.hash&&url.origin===value;
  } catch {return false;}
}
const newKey=()=>randomBytes(32).toString('base64url');
const cookieName='pac_loopback_session', proofName='pac_loopback_login';
const cookie=(name,value,age)=>name+'='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+age;
function readCookie(header,name) {
  const values=(header??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(name+'='));
  if(values.length!==1)return null;
  const value=values[0].slice(name.length+1);
  return /^[A-Za-z0-9_-]{43}$/.test(value)?value:null;
}

// Explicit localhost profile; fixed endpoints, fixed browser callback and no credential output.
// HTTPS/production cookie and provider discovery policy are intentionally outside this profile.
export function bindBrowserIdentity(source, appRoles, allowedPath) {
  const cfg=JSON.parse(source);
  if(!cfg.bindings?.length||cfg.bindings.length>64||!cfg.bindings.every(x=>Object.hasOwn(appRoles,x.role)))
    throw Error('Invalid browser identity roles');
  const verifyAssertion=bindIdentityVerifier({...cfg, now:()=>Math.floor(Date.now()/1000)});
  const transactions=new Map(), sessions=new Map();
  const ttl=60, sessionTtl=900;
  const lookup=(map,key)=>key&&map.get(key)?.expiry>Date.now()?map.get(key):null;
  function cleanup(map) {for(const [key,row] of map)if(row.expiry<=Date.now()) map.delete(key);}
  const sessionKey=headers=>readCookie(headers.get('cookie'),cookieName);
  function authenticate(headers) {return lookup(sessions,sessionKey(headers))?.actor??null;}
  function served(req,res,host) {
    const origin='http://'+host, callback=origin+'/auth/callback', url=new URL(req.url,origin);
    const reply=(status,value,extra={})=>res.writeHead(status,{
      'Content-Type':'application/json','Cache-Control':'no-store','Referrer-Policy':'no-referrer',...extra
    }).end(JSON.stringify(value));
    const deny=()=>reply(400,{ok:false,code:'LOGIN_DENIED'});
    if(origin!==url.origin)return deny();
    if(url.pathname==='/auth/session'&&req.method==='GET'&&!url.search)
      return reply(200,{enabled:true,authenticated:!!authenticate(new Headers(req.headers))});
    if(url.pathname==='/auth/logout'&&req.method==='POST'&&!url.search){
      if(req.headers.origin!==origin)return reply(403,{ok:false,code:'ORIGIN_DENIED'});
      sessions.delete(readCookie(req.headers.cookie,cookieName));
      transactions.delete(readCookie(req.headers.cookie,proofName));
      return reply(200,{ok:true},{'Set-Cookie':[cookie(cookieName,'',0),cookie(proofName,'',0)]});
    }
    if(url.pathname==='/auth/start'&&req.method==='GET'){
      cleanup(transactions);cleanup(sessions);
      const path=url.searchParams.get('return');
      if(transactions.size>=128||url.searchParams.getAll('return').length!==1||
         typeof path!=='string'||!trustedPath.test(path)||!allowedPath(path))return deny();
      transactions.delete(readCookie(req.headers.cookie,proofName));
      const state=newKey(), nonce=newKey(), pkce=newKey();
      transactions.set(state,{nonce,pkce,path,expiry:Date.now()+ttl*1000});
      const params=new URLSearchParams({client_id:cfg.audience,response_type:'code',scope:'openid',
        redirect_uri:callback,state,nonce,code_challenge:createHash('sha256').update(pkce).digest('base64url'),
        code_challenge_method:'S256'});
      return reply(303,{}, {Location:cfg.issuer+'/authorize?'+params,'Set-Cookie':cookie(proofName,state,ttl)});
    }
    if(url.pathname==='/auth/callback'&&req.method==='GET')return (async()=>{
      const state=url.searchParams.get('state'), code=url.searchParams.get('code');
      const tx=lookup(transactions,state);
      if(!tx||tx.used||state!==readCookie(req.headers.cookie,proofName)||url.searchParams.getAll('state').length!==1||
         url.searchParams.getAll('code').length!==1||!base64(code)||code.length>256)return deny();
      tx.used=true; // one-time consumption before contacting the issuer; logout can cancel it
      try {
        const replyToken=await fetch(cfg.issuer+'/token',{method:'POST',redirect:'error',
          signal:AbortSignal.timeout(3000),body:new URLSearchParams({grant_type:'authorization_code',
            client_id:cfg.audience,code,redirect_uri:callback,code_verifier:tx.pkce})});
        if(!replyToken.ok)return deny();
        const token=(await boundedJSON(replyToken)).id_token;
        const actor=verifyAssertion(token,tx.nonce);
        if(!actor||lookup(transactions,state)!==tx)return deny();
        cleanup(sessions);
        sessions.delete(readCookie(req.headers.cookie,cookieName));
        if(sessions.size>=256)return deny();
        const key=newKey();
        sessions.set(key,{actor,expiry:Date.now()+sessionTtl*1000});
        return reply(303,{}, {Location:tx.path,'Set-Cookie':[cookie(cookieName,key,sessionTtl),cookie(proofName,'',0)]});
      } catch {return deny();}
      finally{transactions.delete(state);}
    })();
    return reply(404,{ok:false,code:'NOT_FOUND'});
  }
  return {authenticate,served};
}

async function boundedJSON(response) {
  if(!response.headers.get('content-type')?.startsWith('application/json')||!response.body)
    throw Error('Unexpected provider response');
  const reader=response.body.getReader(), chunks=[];
  let length=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.length;
      if(length>16384){await reader.cancel();throw Error('Provider response too large');}
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {reader.releaseLock();}
}
