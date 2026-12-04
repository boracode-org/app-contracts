import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
const style={'--background':'#f0efe7','--paper':'#fffdf7','--ink':'#1b2921','--accent':'#325742'}
const readable=x=>x.replaceAll('_',' ')
function Ops(){
 const [token,setToken]=useState(''),[rows,setRows]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
 async function rpc(path,body){
  const result=await fetch(path,{headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
  return result.json()
 }
 async function load(){
  const result=await rpc('/api/orders')
  if(!result.ok||!result.actions)throw Error('This credential does not have store operations access.')
  setRows(result)
 }
 async function run(fn){
  if(busy)return
  setBusy(true);setMessage('')
  try{await fn()}catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 return <div className="shop" style={style}><header className="shell"><a href="/">{__PAC_BRAND__}</a><span>Operations</span></header><main className="shell"><section className="panel"><p className="eyebrow">ORDER OPERATIONS</p><h1>Order desk</h1><p>Manage the durable order queue using your assigned staff role.</p>
 <form onSubmit={e=>{e.preventDefault();void run(load)}}><label>Staff credential <input type="password" autoComplete="off" required value={token} onChange={e=>{setToken(e.target.value);setRows(null)}}/></label><p><button className="primary" disabled={busy}>{rows?'Refresh orders':'Open order desk'}</button></p></form>
 {rows&&<><h2>Shared inventory</h2><ul>{Object.entries(rows.inventory).map(([sku,qty])=><li key={sku}>{readable(sku)}: {qty} available</li>)}</ul><h2>Orders</h2>
 {rows.orders.length?rows.orders.map(o=><article className="receipt-row" key={o.id}><div><strong>{o.lines.map(l=>l.name).join(', ')}</strong><p>{readable(o.status)} · revision {o.revision}</p></div><div>{Object.entries(rows.actions).filter(([,a])=>a.from.includes(o.status)).map(([action,a])=><button className="outline" key={action} disabled={busy} onClick={()=>void run(async()=>{const r=await rpc('/api/orders/'+o.id+'/actions/'+action,{key:crypto.randomUUID(),revision:o.revision});if(!r.ok)throw Error(r.code);await load();setMessage(a.label+' recorded.')})}>{a.label}</button>)}</div></article>):<p>No orders waiting.</p>}</>}
 <p role="status">{message}</p></section></main></div>
}
createRoot(document.getElementById('root')).render(<Ops/>)
