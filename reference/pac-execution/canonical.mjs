// RFC 8785 member order over the validated PAC I-JSON subset, without Node dependencies.
// The PAC wire parser must reject duplicate JSON member names before ordinary JSON decoding.
export function canonicalJson(value) {
 if(value===null || typeof value==='boolean')return JSON.stringify(value)
 if(typeof value==='number' && Number.isFinite(value))return JSON.stringify(value)
 if(typeof value==='string' && value.isWellFormed())return JSON.stringify(value)
 if(Array.isArray(value)){
  const parts=[]
  for(let i=0;i<value.length;i++){
   if(!Object.hasOwn(value,i))throw new TypeError('Sparse JSON array')
   parts.push(canonicalJson(value[i]))
  }
  return '['+parts.join(',')+']'
 }
 if(value && typeof value==='object' && [Object.prototype,null].includes(Object.getPrototypeOf(value))){
   return '{'+Object.keys(value).sort().map(k=>canonicalJson(k)+':'+canonicalJson(value[k])).join(',')+'}'
 }
 throw new TypeError('Not interoperable JSON')
}
export const fingerprint=r=>'jcs1:'+canonicalJson([r.operation,r.input])
export function comparableFingerprint(sign){
 if(typeof sign!=='string')return null
 if(sign.startsWith('jcs1:'))return sign
 try {
   const a=JSON.parse(sign)
   if(!Array.isArray(a)||a.length!==2||typeof a[0]!=='string')return null
   return fingerprint({operation:a[0],input:a[1]})
 }catch{return null}
}
